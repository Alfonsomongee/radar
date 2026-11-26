"""Earnings dates and timing (ADR-0002 §2.5) for V1 and X4.

* History (backtest): 8-K filings whose ``items`` contain ``2.02``. ``acceptanceDateTime``
  (UTC) is converted to US/Eastern: before 09:30 -> ``bmo``; from 16:00 -> ``amc``;
  otherwise ``dmh``. The report date is the Eastern date of acceptance. Only the first
  2.02 filing of each quarter is kept: later 2.02 filings within ``DEDUPE_DAYS`` of a kept
  one (amended or supplementary releases) are dropped.
* Live: Finnhub ``hour``; when empty, the company's usual timing over its last 4 8-K
  2.02 filings, marked ``estimated``; if still unknown, X4 assumes ``bmo`` (STRATEGY).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Any, Literal
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
OPEN, CLOSE = time(9, 30), time(16, 0)
DEDUPE_DAYS = 30
USUAL_LOOKBACK = 4

Timing = Literal["bmo", "amc", "dmh", "unknown"]
Source = Literal["8k", "finnhub", "estimated"]


@dataclass(frozen=True)
class EarningsEvent:
    symbol: str
    report_date: date
    timing: Timing
    source: Source


def parse_acceptance(value: str) -> datetime:
    """EDGAR ``acceptanceDateTime`` (``2026-11-02T21:30:23.000Z``) -> aware UTC datetime."""
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def timing_of(accepted_utc: datetime) -> tuple[date, Timing]:
    et = accepted_utc.astimezone(ET)
    t = et.time()
    if t < OPEN:
        return et.date(), "bmo"
    if t >= CLOSE:
        return et.date(), "amc"
    return et.date(), "dmh"


def events_from_8k(symbol: str, filings: Iterable[Mapping[str, Any]]) -> list[EarningsEvent]:
    hits: list[tuple[date, Timing]] = []
    for f in filings:
        if f.get("form") != "8-K" or "2.02" not in str(f.get("items") or "").split(","):
            continue
        acc = f.get("acceptanceDateTime")
        if not acc:
            continue
        hits.append(timing_of(parse_acceptance(str(acc))))
    hits.sort()
    out: list[EarningsEvent] = []
    for d, tm in hits:
        if out and (d - out[-1].report_date).days < DEDUPE_DAYS:
            continue
        out.append(EarningsEvent(symbol, d, tm, "8k"))
    return out


def usual_timing(history: Sequence[EarningsEvent], before: date) -> Timing:
    """Most frequent timing in the last 4 8-K events before ``before``; ties -> unknown."""
    prior: list[Timing] = [e.timing for e in history if e.report_date < before]
    last = prior[-USUAL_LOOKBACK:]
    if not last:
        return "unknown"
    common = Counter[Timing](last).most_common()
    if len(common) > 1 and common[0][1] == common[1][1]:
        return "unknown"
    return common[0][0]


def live_events(
    rows: Iterable[Mapping[str, Any]],
    members: set[str],
    history: Mapping[str, Sequence[EarningsEvent]],
) -> list[EarningsEvent]:
    """Finnhub rows for index members; empty ``hour`` falls back to the 8-K usual timing."""
    out: list[EarningsEvent] = []
    for r in rows:
        sym = str(r.get("symbol") or "")
        if sym not in members or not r.get("date"):
            continue
        d = date.fromisoformat(str(r["date"]))
        hour = str(r.get("hour") or "").lower()
        if hour in ("bmo", "amc", "dmh"):
            out.append(EarningsEvent(sym, d, hour, "finnhub"))  # type: ignore[arg-type]
        else:
            out.append(EarningsEvent(sym, d, usual_timing(history.get(sym, ()), d), "estimated"))
    return out


def next_event(events: Sequence[EarningsEvent], after: date) -> EarningsEvent | None:
    """First known report strictly after ``after`` (input for V1)."""
    fut = sorted((e for e in events if e.report_date > after), key=lambda e: e.report_date)
    return fut[0] if fut else None


def last_event(events: Sequence[EarningsEvent], on_or_before: date) -> EarningsEvent | None:
    past = [e for e in events if e.report_date <= on_or_before]
    return max(past, key=lambda e: e.report_date) if past else None


@dataclass(frozen=True)
class Membership:
    """Index membership of a company (``cik``) from ``start`` to ``end`` (None = today)."""

    ticker: str
    cik: str
    start: date
    end: date | None


def coverage_by_year(
    members: Iterable[Membership],
    events: Mapping[str, Sequence[EarningsEvent]],
    today: date,
    first_year: int = 2012,
    min_days: int = 120,
) -> dict[str, Any]:
    """8-K Item 2.02 coverage of the historical universe (ROADMAP Phase 4, ADR-0002 §2.5).

    For each year: reports found while the company was in the index over the ~4 per year
    expected (pro rata of the days of membership), and the timing mix. Intervals of at
    least ``min_days`` days with no report at all are listed: X4 and V1 would be blind there.
    """
    found: dict[int, int] = {}
    expected: dict[int, float] = {}
    mix: dict[int, Counter[str]] = {}
    blind: list[str] = []
    for m in members:
        lo = max(m.start, date(first_year, 1, 1))
        hi = min(m.end or today, today)
        if hi < lo:
            continue
        evs = [e for e in events.get(m.cik, ()) if lo <= e.report_date <= hi]
        if (hi - lo).days + 1 >= min_days and not evs:
            blind.append(f"{m.ticker} {m.cik} {m.start}..{m.end or ''}")
        for y in range(lo.year, hi.year + 1):
            a, b = max(lo, date(y, 1, 1)), min(hi, date(y, 12, 31))
            expected[y] = expected.get(y, 0.0) + 4 * ((b - a).days + 1) / 365.25
            ys = [e for e in evs if e.report_date.year == y]
            found[y] = found.get(y, 0) + len(ys)
            mix.setdefault(y, Counter()).update(e.timing for e in ys)
    by_year = {
        y: {
            "found": found.get(y, 0),
            "expected": round(expected[y], 1),
            "ratio": round(found.get(y, 0) / expected[y], 4) if expected[y] else None,
            "timing": dict(sorted(mix.get(y, Counter()).items())),
        }
        for y in sorted(expected)
    }
    return {"by_year": by_year, "blind_intervals": sorted(blind)}


def coverage_markdown(rep: Mapping[str, Any]) -> str:
    lines = [
        "# Cobertura de fechas de resultados (8-K Item 2.02)",
        "",
        "Resultados encontrados mientras la empresa estaba en el índice frente a los ~4 "
        "esperados por año (a prorrata de los días en el índice). Hora según "
        "`acceptanceDateTime` en hora del este (ADR-0002 §2.5).",
        "",
        "| Año | Encontrados | Esperados | Ratio | bmo | amc | dmh |",
        "|---|---|---|---|---|---|---|",
    ]
    for y, r in rep["by_year"].items():
        t = r["timing"]
        ratio = "—" if r["ratio"] is None else f"{r['ratio']:.0%}"
        lines.append(
            f"| {y} | {r['found']} | {r['expected']:.0f} | {ratio} | {t.get('bmo', 0)} "
            f"| {t.get('amc', 0)} | {t.get('dmh', 0)} |"
        )
    blind = rep["blind_intervals"]
    lines += ["", f"Intervalos sin ningún 8-K Item 2.02 (≥ 120 días en el índice): {len(blind)}"]
    lines += [f"- {b}" for b in blind]
    return "\n".join(lines) + "\n"
