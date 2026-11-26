"""Live price store: initial download and incremental update (DATA §1, §3, §5.6).

* One Parquet file per symbol under ``normalized/prices/{SYMBOL}.parquet`` with the
  unadjusted bars and the ``source`` of each bar. Corporate actions go to
  ``normalized/actions/{SYMBOL}.parquet``. The operating and TR series are derived when
  reading (``load_derived``), never stored adjusted.
  Files are keyed by symbol, not by CIK, because share classes (GOOGL/GOOG) share a CIK.
* Fallback order per symbol: Alpaca (SIP) -> Massive -> yfinance. A symbol goes to the
  next provider when the previous one fails or returns no bar for the latest session.
  The run summary records how many symbols used each fallback (``runs.sources``).
* Incremental: each symbol is fetched from the day after its last stored bar. Symbols
  with the same start date are fetched together (Alpaca is multi-symbol).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pandas as pd

from radar.ingest.universe import read_table
from radar.normalize.cik import ResolvedInterval
from radar.normalize.prices import derive_series
from radar.providers.base import BAR_COLUMNS, CorporateAction, PriceProvider, ProviderError
from radar.storage.parquet_store import DataStore

PRICES_DIR = "normalized/prices"
ACTIONS_DIR = "normalized/actions"
LIVE_START = date(2016, 1, 4)  # Alpaca free history starts here (ADR-0002 P3)
# SPY: regime R1 (STRATEGY §1); RSP and the 11 sector SPDRs: outcomes and /regimen
# (SPEC §4.2 step 2, STRATEGY §11)
MARKET_SYMBOLS = ("SPY", "RSP", "XLK", "XLV", "XLY", "XLP", "XLI", "XLE", "XLU", "XLB", "XLC",
                  "XLF", "XLRE")  # fmt: skip
ACTION_COLUMNS = ["symbol", "kind", "ex_date", "ratio", "cash_amount", "source"]
BATCH = 100
NY = ZoneInfo("America/New_York")
SIP_READY = time(16, 20)  # Alpaca free plan: SIP only >= 15 min old (ADR-0002 P1)
# Massive allows ~4 calls/min: only worth it for a handful of symbols per run
FALLBACK_CAP = {"massive": 20}


def last_closed_end(now: datetime) -> date:
    """End date for daily bars: today once the session closed (+ SIP delay), else yesterday."""
    ny = now.astimezone(NY)
    return ny.date() if ny.time() >= SIP_READY else ny.date() - timedelta(days=1)


def live_symbols(table: Iterable[ResolvedInterval] | None = None) -> dict[str, str | None]:
    """Current index members (open intervals) -> CIK, plus the market symbols."""
    rows = read_table() if table is None else table
    out: dict[str, str | None] = {r.ticker: r.cik for r in rows if r.end is None}
    for s in MARKET_SYMBOLS:
        out.setdefault(s, None)
    return dict(sorted(out.items()))


def merge_bars(old: pd.DataFrame | None, new: pd.DataFrame) -> pd.DataFrame:
    """Append ``new`` to ``old``; a re-fetched session replaces the stored one."""
    out = new if old is None or old.empty else pd.concat([old, new], ignore_index=True)
    out = out.drop_duplicates(["date"], keep="last").sort_values("date", ignore_index=True)
    return out.reset_index(drop=True)


def actions_frame(actions: Sequence[CorporateAction]) -> pd.DataFrame:
    rows = [a.model_dump() for a in actions]
    return pd.DataFrame(rows, columns=ACTION_COLUMNS)


def merge_actions(old: pd.DataFrame | None, new: pd.DataFrame) -> pd.DataFrame:
    parts = [x for x in (old, new) if x is not None and not x.empty]
    if not parts:
        return pd.DataFrame(columns=ACTION_COLUMNS)
    out = pd.concat(parts, ignore_index=True)
    return out.drop_duplicates(["kind", "ex_date"], keep="first").sort_values(
        ["ex_date", "kind"], ignore_index=True
    )


def frame_to_actions(df: pd.DataFrame | None) -> list[CorporateAction]:
    if df is None or df.empty:
        return []
    out: list[CorporateAction] = []
    for r in df.to_dict("records"):
        ratio, cash = r.get("ratio"), r.get("cash_amount")
        out.append(CorporateAction(
            symbol=str(r["symbol"]), kind=r["kind"], ex_date=pd.Timestamp(r["ex_date"]).date(),
            ratio=None if ratio is None or pd.isna(ratio) else float(ratio),
            cash_amount=None if cash is None or pd.isna(cash) else float(cash),
            source=str(r["source"]),
        ))  # fmt: skip
    return out


@dataclass
class PriceRunSummary:
    end: date
    latest_session: date | None = None
    updated: int = 0
    new_bars: int = 0
    by_source: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    fallback_symbols: dict[str, str] = field(default_factory=dict)
    missing_latest: list[str] = field(default_factory=list)
    errors: dict[str, str] = field(default_factory=dict)

    def fallback_share(self, n_symbols: int) -> float:
        return len(self.fallback_symbols) / n_symbols if n_symbols else 0.0


def _last_date(df: pd.DataFrame | None) -> date | None:
    if df is None or df.empty:
        return None
    return pd.Timestamp(df["date"].max()).date()


def update_prices(
    store: DataStore,
    providers: Sequence[PriceProvider],
    symbols: Sequence[str],
    end: date,
    *,
    start: date = LIVE_START,
    log: Callable[[str], None] = lambda _: None,
) -> PriceRunSummary:
    """Fetch new bars and actions for ``symbols`` up to ``end`` and store them."""
    if not providers:
        raise ValueError("at least one price provider is required")
    summ = PriceRunSummary(end=end)
    stored: dict[str, pd.DataFrame | None] = {
        s: store.read_parquet(f"{PRICES_DIR}/{s}.parquet") for s in symbols
    }
    groups: dict[date, list[str]] = defaultdict(list)
    for s in symbols:
        last = _last_date(stored[s])
        frm = start if last is None else last + timedelta(days=1)
        if frm <= end:
            groups[frm].append(s)

    fetched: dict[str, tuple[pd.DataFrame, list[CorporateAction], str]] = {}
    for frm, syms in sorted(groups.items()):
        pending = list(syms)
        for prov in providers:
            if not pending:
                break
            cap = FALLBACK_CAP.get(prov.name)
            now_syms = pending if cap is None else pending[:cap]
            got = _fetch(prov, now_syms, frm, end, summ, log)
            for s, val in got.items():
                fetched[s] = val
            # a symbol stays pending while it has no bar for the latest known session
            latest = max((v[0]["date"].max() for v in fetched.values() if not v[0].empty),
                         default=None)  # fmt: skip
            if latest is not None:
                summ.latest_session = max(summ.latest_session or latest, latest)
            pending = [s for s in pending if s not in fetched or fetched[s][0].empty
                       or (summ.latest_session is not None
                           and fetched[s][0]["date"].max() < summ.latest_session)]  # fmt: skip
            if pending and prov is not providers[-1]:
                log(f"  {prov.name}: {len(pending)} sin la última sesión -> respaldo")

    for s, (bars, acts, src) in fetched.items():
        if bars.empty:
            continue
        bars = bars.assign(source=src)
        merged = merge_bars(stored[s], bars)
        store.write_parquet(f"{PRICES_DIR}/{s}.parquet", merged)
        old_a = store.read_parquet(f"{ACTIONS_DIR}/{s}.parquet")
        store.write_parquet(f"{ACTIONS_DIR}/{s}.parquet", merge_actions(old_a, actions_frame(acts)))
        summ.updated += 1
        summ.new_bars += len(bars)
        summ.by_source[src] += 1
        if src != providers[0].name:
            summ.fallback_symbols[s] = src
    for s in symbols:
        last = _last_date(store.read_parquet(f"{PRICES_DIR}/{s}.parquet"))
        if summ.latest_session is not None and (last is None or last < summ.latest_session):
            summ.missing_latest.append(s)
    return summ


def _fetch(
    prov: PriceProvider,
    syms: list[str],
    frm: date,
    end: date,
    summ: PriceRunSummary,
    log: Callable[[str], None],
) -> dict[str, tuple[pd.DataFrame, list[CorporateAction], str]]:
    out: dict[str, tuple[pd.DataFrame, list[CorporateAction], str]] = {}
    step = BATCH if prov.name == "alpaca" else 1
    for i in range(0, len(syms), step):
        chunk = syms[i : i + step]
        try:
            bars = prov.daily_bars(chunk, frm, end)
            acts = prov.corporate_actions(chunk, frm, end)
        except ProviderError as exc:
            for s in chunk:
                summ.errors[s] = f"{prov.name}: {exc}"
            log(f"  {prov.name} {chunk[0]}…: {exc}")
            continue
        by_sym = {str(k): g[BAR_COLUMNS].reset_index(drop=True)
                  for k, g in bars.groupby("symbol")}  # fmt: skip
        for s in chunk:
            b = by_sym.get(s)
            if b is not None and not b.empty:
                out[s] = (b, [a for a in acts if a.symbol == s], prov.name)
                summ.errors.pop(s, None)
    return out


def load_derived(store: DataStore, symbol: str) -> pd.DataFrame | None:
    """Operating OHLCV and TR close from the stored unadjusted bars and actions."""
    bars = store.read_parquet(f"{PRICES_DIR}/{symbol}.parquet")
    if bars is None or bars.empty:
        return None
    acts = frame_to_actions(store.read_parquet(f"{ACTIONS_DIR}/{symbol}.parquet"))
    b = bars[BAR_COLUMNS].copy()
    b["date"] = [pd.Timestamp(d).date() for d in b["date"]]
    return derive_series(b, acts)
