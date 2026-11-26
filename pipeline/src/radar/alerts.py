"""Daily context alerts (PROPUESTA_MEJORAS A2, A3, B1). Pure; never orders, never rules.

* **Setup reached**: a watch-list name (C1-C3 fixed at the last weekly run) whose daily close
  now meets C4 and P1-P4, and did not the session before. It only *describes* the rules: the
  strategy is weekly, so a signal can only come from Friday's run (STRATEGY §5).
* **Your holdings**: earnings within a few sessions and new material 8-Ks (EVENT_ITEMS) or
  late-filing notices of the stocks you hold in Patrimonio or in the radar.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any

import pandas as pd

from radar.features.indicators import atr, d50, rsi, sma
from radar.strategy.params import StrategyParams
from radar.strategy.setup_a import c4, setup_checks


def setup_missing(p: StrategyParams, d: pd.DataFrame) -> list[str] | None:
    """Failing rules among C4 and P1-P4 on the last row of ``d`` (operating series up to t);
    None if the history is too short to tell."""
    if len(d) < p.factors.F14.sma_slow + p.selection.C4.slope_lookback_sessions:
        return None
    c = d["close"].to_numpy(dtype=float)
    h, lo = d["high"].to_numpy(dtype=float), d["low"].to_numpy(dtype=float)
    vol = d["volume"].to_numpy(dtype=float)
    s50, s200 = sma(c, p.factors.F14.sma_fast), sma(c, p.factors.F14.sma_slow)
    a = atr(h, lo, c, p.indicators.atr_period)
    checks = [
        c4(p, c, s50, s200),
        *setup_checks(p, d50(c, s50, a), rsi(c, p.indicators.rsi_period), vol),
    ]
    return [x.rule for x in checks if not x.passed]


def entered_setup(p: StrategyParams, d: pd.DataFrame) -> bool:
    """C4 and P1-P4 met at the last session and not at the one before."""
    now = setup_missing(p, d)
    before = setup_missing(p, d.iloc[:-1])
    return now == [] and before is not None and before != []


def holdings(txs: Iterable[Mapping[str, Any]]) -> dict[str, float]:
    """Net quantity per instrument id from Patrimonio transactions (sells are negative;
    the counter leg of a swap counts for its own instrument). Rows under review are skipped."""
    out: dict[str, float] = {}
    for t in txs:
        if t.get("status") not in (None, "ok"):
            continue
        for k, q in (("instrument_id", "quantity"), ("counter_instrument_id", "counter_quantity")):
            if t.get(k) and t.get(q) is not None:
                out[str(t[k])] = out.get(str(t[k]), 0.0) + float(t[q])
    return out


def held_stocks(
    txs: Iterable[Mapping[str, Any]], instruments: Iterable[Mapping[str, Any]]
) -> list[str]:
    """Tickers of the stocks (``kind = accion``) you hold now."""
    q = holdings(txs)
    held = {str(i["id"]) for i in instruments if q.get(str(i["id"]), 0) > 1e-9}
    return sorted(
        str(i["ticker"])
        for i in instruments
        if i.get("kind") == "accion" and i.get("ticker") and str(i["id"]) in held
    )


@dataclass(frozen=True)
class EarningsSoon:
    symbol: str
    day: date
    time: str | None


def earnings_soon(
    symbols: Iterable[str], calendar: Iterable[Mapping[str, Any]], today: date,
    sessions: Sequence[date], n: int = 5,
) -> list[EarningsSoon]:  # fmt: skip
    """Earnings of ``symbols`` from today up to the n-th next session (inclusive)."""
    nxt = [s for s in sessions if s > today][:n]
    if not nxt:
        return []
    last, want = nxt[-1], set(symbols)
    out: dict[tuple[str, date], str | None] = {}
    for r in calendar:
        d = pd.Timestamp(r["date"]).date()
        if r.get("symbol") in want and today <= d <= last:
            out[(str(r["symbol"]), d)] = r.get("time")
    return [
        EarningsSoon(s, d, t) for (s, d), t in sorted(out.items(), key=lambda x: (x[0][1], x[0][0]))
    ]


def new_filings(rows: Iterable[Mapping[str, Any]], known: set[str]) -> list[dict[str, Any]]:
    """Material 8-Ks (rows with items) and NT 10-K/10-Q not yet in ``filings``."""
    return [
        dict(r)
        for r in rows
        if str(r["accession_no"]) not in known
        and (r.get("items") or str(r.get("form", "")).startswith("NT "))
    ]
