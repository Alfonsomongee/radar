"""Resumable Tiingo history download for the backtest (ADR-0002 §2.3, DATA §1).

Each run downloads as many symbols as the persistent budget allows and stops before
any limit (hour, day, unique symbols/month, bytes/month). State, bars and the raw
responses live in the data store (local + Supabase Storage), so the job can run hourly
in GitHub Actions and resume anywhere.

For every symbol, before spending budget:

* ``supported_tickers`` must list it; ``/prices`` returns the most recent listing of a
  ticker, so if that listing does not overlap any of the symbol's index intervals the
  symbol is ``ticker_reused`` and is not requested (P7: EMC);
* the metadata name must match the EDGAR name of the interval's CIK; otherwise the
  series belongs to another company (``name_mismatch``) and it is not stored as valid.
  Renamed companies the loose match cannot see (``VF Corp`` / ``V.F. Corporation``) are
  accepted only through the reviewed list ``config/tiingo_name_aliases.csv``
  (``ticker,tiingo_name,reason``); a ``name_mismatch`` whose Tiingo name is listed there
  goes back to ``pending`` on the next run.
* An index interval whose company Tiingo keeps under ANOTHER ticker (Baker Hughes Inc ->
  ``BHI``, Gap -> ``GAP``) is mapped through the reviewed list
  ``config/tiingo_series_aliases.csv`` (``ticker,start,series,reason``): the series ticker
  is downloaded as a reviewed job (dates validated, no name check) and :func:`series_for`
  serves it for that interval only. ``series`` may be the interval's own ticker, to accept
  a continuous series the latest-CIK rule would reject (FMC Technologies -> TechnipFMC).

Coverage per date (members with a valid series / members) is computed by
:func:`coverage_report` and fixes the start of the development period (VALIDATION §2).
"""

from __future__ import annotations

import csv
import json
from collections.abc import Callable, Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal

import pandas as pd
from pydantic import BaseModel, Field

from radar.config import PIPELINE_ROOT
from radar.normalize.cik import ResolvedInterval, names_match
from radar.providers.base import BudgetExhaustedError, NotFoundError, ProviderError
from radar.providers.limits import BudgetState
from radar.providers.tiingo import Listing, TiingoPrices, tiingo_symbol
from radar.storage.parquet_store import DataStore

HISTORY_START = date(2012, 1, 1)  # ADR-0002 §2.3
DEV_END = date(2018, 12, 31)  # VALIDATION §2: end of the development period (priority)
ETFS = ["SPY", "RSP", "XLK", "XLV", "XLY", "XLP", "XLI", "XLE", "XLU", "XLB", "XLC", "XLF", "XLRE"]
MAX_BYTES_PER_MONTH = 1_000_000_000  # Starter plan: 1 GB/month
BYTES_MARGIN = 0.10
MAX_ATTEMPTS = 3
STATE_PATH = "state/tiingo_backfill.json"
NAME_ALIASES = PIPELINE_ROOT / "config" / "tiingo_name_aliases.csv"
SERIES_ALIASES = PIPELINE_ROOT / "config" / "tiingo_series_aliases.csv"
SeriesAliases = Mapping[tuple[str, date], str]  # (index ticker, interval start) -> series
BARS_DIR = "normalized/tiingo"

SymbolStatus = Literal[
    "pending", "done", "partial", "not_found", "ticker_reused", "name_mismatch", "error"
]
IntervalStatus = Literal["ok", "partial", "missing", "name_mismatch", "ticker_reused", "pending"]


class IntervalResult(BaseModel):
    start: date
    end: date | None
    cik: str | None
    status: IntervalStatus = "pending"
    first: date | None = None  # first bar inside the interval
    last: date | None = None


class SymbolState(BaseModel):
    status: SymbolStatus = "pending"
    kind: Literal["stock", "etf"] = "stock"
    attempts: int = 0
    rows: int = 0
    first: date | None = None
    last: date | None = None
    nbytes: int = 0
    tiingo_name: str | None = None
    expected_name: str | None = None
    fetched_at: datetime | None = None
    detail: str = ""
    intervals: list[IntervalResult] = Field(default_factory=list)


class BackfillState(BaseModel):
    budget: BudgetState = Field(default_factory=BudgetState)
    bytes_month: dict[str, int] = Field(default_factory=dict)
    symbols: dict[str, SymbolState] = Field(default_factory=dict)
    completed_notified: bool = False


@dataclass(frozen=True)
class Job:
    ticker: str
    kind: Literal["stock", "etf"]
    intervals: tuple[ResolvedInterval, ...]
    priority: int  # days in the index during the development window (ETFs: special)
    reviewed: bool = False  # a series alias: dates validated, names not compared


def _days_in(iv: ResolvedInterval, lo: date, hi: date) -> int:
    a, b = max(iv.start, lo), min(iv.end or hi, hi)
    return max((b - a).days + 1, 0)


def plan_jobs(
    table: Iterable[ResolvedInterval],
    etfs: Iterable[str] = ETFS,
    series_aliases: SeriesAliases | None = None,
) -> list[Job]:
    """Symbols to download, highest priority first: SPY (session calendar), then stocks by
    days in the index during the development window, then the other ETFs. A series alias
    whose ticker is not in the universe becomes a reviewed job for its intervals."""
    by_t: dict[str, list[ResolvedInterval]] = {}
    for iv in table:
        if iv.end is None or iv.end >= HISTORY_START:
            by_t.setdefault(iv.ticker, []).append(iv)
    stocks = [
        Job(t, "stock", tuple(ivs), sum(_days_in(i, HISTORY_START, DEV_END) for i in ivs))
        for t, ivs in by_t.items()
    ]
    extra: dict[str, list[ResolvedInterval]] = {}
    for (t, start), series in (series_aliases or {}).items():
        if series in by_t:
            continue  # its own job already downloads it
        extra.setdefault(series, []).extend(i for i in by_t.get(t, []) if i.start == start)
    stocks += [
        Job(t, "stock", tuple(ivs), sum(_days_in(i, HISTORY_START, DEV_END) for i in ivs), True)
        for t, ivs in extra.items()
        if ivs
    ]
    stocks.sort(key=lambda j: (-j.priority, j.ticker))
    etf_jobs = [Job(e, "etf", (), 0) for e in etfs if e not in by_t]
    spy = [j for j in etf_jobs if j.ticker == "SPY"]
    return spy + stocks + [j for j in etf_jobs if j.ticker != "SPY"]


def current_listing(listings: list[Listing]) -> Listing | None:
    """The listing ``/prices`` returns for a ticker: the most recent one (P7)."""
    return max(listings, key=lambda li: li.start or date.min) if listings else None


def precheck(job: Job, listings: dict[str, list[Listing]]) -> tuple[SymbolStatus, str]:
    """Decide without spending budget whether ``/prices`` can return the right series."""
    wanted = "ETF" if job.kind == "etf" else "Stock"
    all_ = listings.get(tiingo_symbol(job.ticker), [])
    cur = current_listing(all_)
    if cur is None:
        return "not_found", "not in supported_tickers"
    if cur.asset_type != wanted:
        if any(li.asset_type == wanted for li in all_):
            return "ticker_reused", f"ticker now used by a {cur.asset_type} since {cur.start}"
        return "not_found", f"listed only as {cur.asset_type}"
    if job.kind == "etf":
        return "pending", ""
    lo, hi = cur.start or date.min, cur.end or date.max
    if not any(iv.start <= hi and (iv.end or date.max) >= lo for iv in job.intervals):
        return "ticker_reused", f"current listing {cur.start}..{cur.end} outside the intervals"
    return "pending", ""


def load_series_aliases(path: Path = SERIES_ALIASES) -> dict[tuple[str, date], str]:
    """Reviewed series per index interval (``ticker,start,series,reason``)."""
    if not path.exists():
        return {}
    out: dict[tuple[str, date], str] = {}
    with path.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            t, s = (r.get("ticker") or "").strip().upper(), (r.get("series") or "").strip().upper()
            start, why = (r.get("start") or "").strip(), (r.get("reason") or "").strip()
            if not (t and s and start and why):
                raise ValueError(f"{path.name}: ticker, start, series y reason obligatorios: {r}")
            out[(t, date.fromisoformat(start))] = s
    return out


def load_name_aliases(path: Path = NAME_ALIASES) -> dict[str, frozenset[str]]:
    """Reviewed Tiingo names per ticker (``ticker,tiingo_name,reason``)."""
    if not path.exists():
        return {}
    out: dict[str, set[str]] = {}
    with path.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            t, n = (r.get("ticker") or "").strip().upper(), (r.get("tiingo_name") or "").strip()
            if not t or not n or not (r.get("reason") or "").strip():
                raise ValueError(f"{path.name}: ticker, tiingo_name y reason obligatorios: {r}")
            out.setdefault(t, set()).add(n)
    return {t: frozenset(v) for t, v in out.items()}


def _same_company(expected: str, tiingo_name: str, accepted: Collection[str]) -> bool:
    return tiingo_name in accepted or names_match(expected, tiingo_name)


def assess(
    job: Job,
    bars: pd.DataFrame,
    tiingo_name: str | None,
    today: date,
    accepted: Collection[str] = (),
) -> tuple[SymbolStatus, list[IntervalResult]]:
    """Per-interval validity of a downloaded series (pure). ``accepted``: the reviewed
    Tiingo names of this ticker (``config/tiingo_name_aliases.csv``)."""
    dates = sorted(bars["date"]) if not bars.empty else []
    # Tiingo serves the most recent listing of a ticker: when the ticker belonged to
    # several companies (CIKs), the series is only valid for the latest one. Names alone
    # cannot tell them apart (Allergan Inc vs Allergan plc).
    latest_cik = max(job.intervals, key=lambda i: i.start).cik if job.intervals else None
    out: list[IntervalResult] = []
    for iv in job.intervals:
        r = IntervalResult(start=iv.start, end=iv.end, cik=iv.cik)
        if not (iv.end is None or iv.end >= HISTORY_START):
            continue
        lo, hi = max(iv.start, HISTORY_START), iv.end or today
        inside = [d for d in dates if lo <= d <= hi]
        if job.kind != "etf" and iv.cik != latest_cik:
            r.status = "ticker_reused"
        elif (
            not job.reviewed
            and iv.name
            and tiingo_name
            and not _same_company(iv.name, tiingo_name, accepted)
        ):
            r.status = "name_mismatch"
        elif not inside:
            r.status = "missing"
        else:
            r.first, r.last = inside[0], inside[-1]
            # a series that starts > 7 days after the interval starts (e.g. Tiingo's
            # 2016-01-04 cut-off) or ends > 7 days before it ends is partial
            late = (inside[0] - lo).days > 7
            early = (hi - inside[-1]).days > 7
            r.status = "partial" if late or early else "ok"
        out.append(r)
    sts = {r.status for r in out}
    if job.kind == "etf":
        return ("done" if dates else "not_found"), out
    if sts <= {"name_mismatch"}:
        return "name_mismatch", out
    if sts <= {"ticker_reused"}:
        return "ticker_reused", out
    if sts <= {"ok"}:
        return "done", out
    if "ok" in sts or "partial" in sts:
        return "partial", out
    return "not_found", out


@dataclass
class RunSummary:
    fetched: int = 0
    skipped: int = 0
    stopped_by: str = ""
    remaining: int = 0


def run_backfill(
    store: DataStore,
    client: TiingoPrices,
    state: BackfillState,
    jobs: list[Job],
    listings: dict[str, list[Listing]],
    *,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
    max_symbols: int | None = None,
    log: Callable[[str], None] = print,
    name_aliases: Mapping[str, Collection[str]] | None = None,
) -> RunSummary:
    summary = RunSummary()
    month = now().strftime("%Y-%m")
    byte_cap = int(MAX_BYTES_PER_MONTH * (1 - BYTES_MARGIN))

    def save() -> None:
        state.budget = client.limiter.state
        store.write_bytes(STATE_PATH, state.model_dump_json(indent=1).encode())

    aliases = name_aliases or {}
    for job in jobs:
        st = state.symbols.setdefault(job.ticker, SymbolState(kind=job.kind))
        st.expected_name = next((i.name for i in job.intervals if i.name), None)
        accepted = aliases.get(job.ticker, ())
        if st.status == "name_mismatch" and st.tiingo_name in accepted:
            log(f"  {job.ticker}: nombre {st.tiingo_name!r} aceptado por la lista revisada")
            st.status, st.attempts, st.detail, st.intervals = "pending", 0, "", []
        if st.status not in ("pending", "error") or st.attempts >= MAX_ATTEMPTS:
            continue
        if max_symbols is not None and summary.fetched >= max_symbols:
            summary.stopped_by = "max_symbols"
            break
        pre, why = precheck(job, listings)
        if pre != "pending":
            st.status, st.detail = pre, why
            st.intervals = [
                IntervalResult(start=i.start, end=i.end, cik=i.cik, status="ticker_reused")
                if pre == "ticker_reused"
                else IntervalResult(start=i.start, end=i.end, cik=i.cik, status="missing")
                for i in job.intervals
            ]
            summary.skipped += 1
            save()
            continue
        if state.bytes_month.get(month, 0) >= byte_cap:
            summary.stopped_by = "bytes_month"
            break
        try:
            meta: dict[str, Any] = {} if job.kind == "etf" else client.meta(job.ticker)
            name = meta.get("name")
            # The ticker may have belonged to several companies inside the window
            # (DOW): skip only if the Tiingo name matches none of them.
            expected = {i.name for i in job.intervals if i.name}
            if (
                job.kind == "stock"
                and not job.reviewed
                and name
                and expected
                and not any(_same_company(n, name, accepted) for n in expected)
            ):
                st.status, st.tiingo_name = "name_mismatch", name
                st.detail = f"tiingo name {name!r} not in {sorted(expected)}"
                st.intervals = [
                    IntervalResult(start=i.start, end=i.end, cik=i.cik, status="name_mismatch")
                    for i in job.intervals
                ]
                summary.skipped += 1
                save()
                continue
            series = client.history(job.ticker, HISTORY_START, now().date())
        except BudgetExhaustedError as exc:
            summary.stopped_by = str(exc)
            break
        except NotFoundError:
            st.status, st.detail = "not_found", "HTTP 404"
            save()
            continue
        except ProviderError as exc:
            st.status, st.attempts, st.detail = "error", st.attempts + 1, str(exc)[:300]
            log(f"  {job.ticker}: {st.detail}")
            save()
            continue
        bars = series.bars
        st.tiingo_name = name if job.kind == "stock" else None
        st.status, st.intervals = assess(job, bars, st.tiingo_name, now().date(), accepted)
        st.rows, st.nbytes, st.fetched_at = len(bars), series.nbytes, now()
        st.first = bars["date"].min() if not bars.empty else None
        st.last = bars["date"].max() if not bars.empty else None
        st.detail = ""
        state.bytes_month[month] = state.bytes_month.get(month, 0) + series.nbytes
        if not bars.empty:
            store.write_parquet(f"{BARS_DIR}/{job.ticker}.parquet", with_actions(series))
        summary.fetched += 1
        save()
        log(f"  {job.ticker}: {st.status} {st.rows} filas {st.first}..{st.last}")
    summary.remaining = sum(
        1 for s in state.symbols.values() if s.status in ("pending", "error")
    ) + sum(1 for j in jobs if j.ticker not in state.symbols)
    save()
    return summary


def with_actions(series: Any) -> pd.DataFrame:
    """Bars plus ``div_cash`` and ``split_factor`` columns (one file per symbol)."""
    df = series.bars.copy()
    div = {a.ex_date: a.cash_amount for a in series.actions if a.kind == "cash_dividend"}
    spl = {a.ex_date: a.ratio for a in series.actions if a.kind == "split"}
    df["div_cash"] = [div.get(d, 0.0) for d in df["date"]]
    df["split_factor"] = [spl.get(d, 1.0) for d in df["date"]]
    return df


def load_state(store: DataStore) -> BackfillState:
    raw = store.read_bytes(STATE_PATH, fresh=True)
    return BackfillState.model_validate(json.loads(raw)) if raw else BackfillState()


# ------------------------------------------------------------------- coverage


def series_for(
    iv: ResolvedInterval, state: BackfillState, aliases: SeriesAliases | None = None
) -> tuple[str, date, date] | None:
    """Series (ticker, first, last) valid for a ticker interval.

    A reviewed alias first (``config/tiingo_series_aliases.csv``), bounded to the interval;
    then its own ticker if the interval was validated (``ok``/``partial``); otherwise the
    series of another ticker validated for the same CIK (a renamed company: ABC ->
    COR keeps its history under the new ticker in Tiingo). None if there is none."""
    alias = (aliases or {}).get((iv.ticker, iv.start))
    if alias is not None:
        st = state.symbols.get(alias)
        if st is not None and st.first is not None and st.last is not None:
            ok = [r for r in st.intervals if r.start == iv.start and r.status in ("ok", "partial")]
            hit = next((r for r in ok if r.first and r.last), None)
            if hit is not None and hit.first is not None and hit.last is not None:
                return alias, hit.first, hit.last
            if st.status in ("done", "partial"):
                lo = max(st.first, iv.start)
                hi = min(st.last, iv.end) if iv.end else st.last
                if lo <= hi:
                    return alias, lo, hi
    own = state.symbols.get(iv.ticker)
    if own is not None:
        for r in own.intervals:
            if r.start == iv.start and r.status in ("ok", "partial") and r.first and r.last:
                return iv.ticker, r.first, r.last
    if not iv.cik:
        return None
    for t, st in sorted(state.symbols.items()):
        if t == iv.ticker or st.first is None or st.last is None:
            continue
        if any(r.cik == iv.cik and r.status in ("ok", "partial") for r in st.intervals):
            return t, st.first, st.last
    return None


def coverage_report(
    table: Iterable[ResolvedInterval],
    state: BackfillState,
    calendar: list[date],
    threshold: float = 0.90,
    name_aliases: Mapping[str, Collection[str]] | None = None,
    series_aliases: SeriesAliases | None = None,
) -> dict[str, Any]:
    """% of index members with a valid series on each session, by year (VALIDATION §2).

    A member counts as covered on ``d`` if :func:`series_for` finds a valid series for
    its interval with ``first <= d <= last``. The year's coverage is
    the mean of its sessions; the minimum is reported too. The development period starts
    on the first year whose mean coverage is >= ``threshold``.

    Tickers never attempted (absent from ``state``) are counted as ``untried``, and
    ``projected`` is an upper bound: the mean coverage if every interval still open turned
    out valid over its whole span. Open: its ticker is untried, pending or in error, or is
    a ``name_mismatch`` now accepted by ``name_aliases``, or another ticker of the same
    CIK is (a renamed company, covered through :func:`series_for`).
    """
    ivs = [i for i in table if i.end is None or i.end >= HISTORY_START]
    valid = {
        (i.ticker, i.start): w
        for i in ivs
        if (w := series_for(i, state, series_aliases)) is not None
    }
    untried = {i.ticker for i in ivs if i.ticker not in state.symbols}
    aliases = name_aliases or {}
    open_t = untried | {
        t
        for t, st in state.symbols.items()
        if st.status in ("pending", "error")
        or (st.status == "name_mismatch" and st.tiingo_name in aliases.get(t, ()))
    }
    open_cik = {i.cik for i in ivs if i.cik and i.ticker in open_t}
    salias = series_aliases or {}
    open_alias = {
        k for k, a in salias.items()
        if a not in state.symbols or state.symbols[a].status in ("pending", "error")
    }  # fmt: skip
    reachable = {
        (i.ticker, i.start)
        for i in ivs
        if (i.ticker, i.start) not in valid
        and (i.ticker in open_t or i.cik in open_cik or (i.ticker, i.start) in open_alias)
    }
    years: dict[int, list[float]] = {}
    upper: dict[int, list[float]] = {}
    for d in calendar:
        members = [i for i in ivs if i.start <= d and (i.end is None or d <= i.end)]
        if not members:
            continue
        cov = sum(
            1
            for i in members
            if (w := valid.get((i.ticker, i.start))) is not None and w[1] <= d <= w[2]
        )
        extra = sum(1 for i in members if (i.ticker, i.start) in reachable)
        years.setdefault(d.year, []).append(cov / len(members))
        upper.setdefault(d.year, []).append((cov + extra) / len(members))
    by_year = {
        y: {
            "mean": round(sum(v) / len(v), 4),
            "min": round(min(v), 4),
            "sessions": len(v),
            "projected": round(sum(upper[y]) / len(upper[y]), 4),
        }
        for y, v in sorted(years.items())
    }
    first_ok = next((y for y, m in by_year.items() if m["mean"] >= threshold), None)
    counts: dict[str, int] = {}
    for s in state.symbols.values():
        counts[s.status] = counts.get(s.status, 0) + 1
    if untried:
        counts["untried"] = len(untried)
    return {
        "threshold": threshold,
        "by_year": by_year,
        "development_start_year": first_ok,
        "symbol_status": counts,
        "aliased_intervals": sorted(
            f"{i.ticker} {i.start} <- {w[0]}"
            for i in ivs
            if (w := valid.get((i.ticker, i.start))) is not None and w[0] != i.ticker
        ),
        "uncovered_intervals": sorted(
            f"{i.ticker} {i.start}..{i.end or ''}" for i in ivs if (i.ticker, i.start) not in valid
        ),
    }


def coverage_markdown(rep: dict[str, Any]) -> str:
    lines = [
        "# Cobertura del histórico de precios (Tiingo)",
        "",
        f"Umbral: {rep['threshold']:.0%} de los miembros del índice con serie válida "
        "(VALIDATION §2). Cobertura del año = media de sus sesiones.",
        "",
        "| Año | Media | Mínimo | Sesiones | Máximo alcanzable |",
        "|---|---|---|---|---|",
    ]
    for y, m in rep["by_year"].items():
        lines.append(
            f"| {y} | {m['mean']:.1%} | {m['min']:.1%} | {m['sessions']} "
            f"| {m.get('projected', m['mean']):.1%} |"
        )
    lines += [
        "",
        f"**Primer año con cobertura ≥ {rep['threshold']:.0%}: "
        f"{rep['development_start_year'] or 'ninguno'}**",
        "",
        "Máximo alcanzable: la cobertura si todos los símbolos aún no intentados (`untried`) "
        "se descargan con una serie válida en todo su intervalo; es una cota superior.",
        "",
        "Estado de los símbolos: "
        + ", ".join(f"{k}: {v}" for k, v in sorted(rep["symbol_status"].items())),
        "",
        f"Intervalos sin serie válida: {len(rep['uncovered_intervals'])}",
    ]
    return "\n".join(lines) + "\n"
