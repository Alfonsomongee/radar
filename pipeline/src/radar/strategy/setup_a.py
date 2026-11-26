"""Selection C1-C4 and pullback setup P1-P4 (STRATEGY §5.1-5.2, §5.6). Pure functions.

Price arrays are the operating series up to ``t`` inclusive (last element = ``t``).
Each rule returns a :class:`Check` with the value used and the threshold, so the
watchlist can show the distance to the threshold.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from radar.strategy.params import StrategyParams

Arr = npt.NDArray[np.float64]


@dataclass(frozen=True)
class Check:
    rule: str
    passed: bool
    value: float | None
    detail: str


def _fin(x: float) -> bool:
    return math.isfinite(x)


def c1(p: StrategyParams, conv_rank: float | None, defensive: bool) -> Check:  # rule: C1
    thr = p.selection.C1.min_conv_rank_defensive if defensive else p.selection.C1.min_conv_rank
    if conv_rank is None:  # ConvRank is N/A when any block is N/A
        return Check("C1", False, None, "ConvRank N/A")
    return Check("C1", conv_rank >= thr, conv_rank, f">= {thr:g}")


def c2(p: StrategyParams, fund_rank: float | None) -> Check:  # rule: C2
    thr = p.selection.C2.min_fund_rank
    ok = fund_rank is not None and fund_rank >= thr
    return Check("C2", ok, fund_rank, f">= {thr:g}")


def c3(p: StrategyParams, mom_rank: float | None) -> Check:  # rule: C3
    thr = p.selection.C3.min_mom_rank
    ok = mom_rank is not None and mom_rank >= thr
    return Check("C3", ok, mom_rank, f">= {thr:g}")


def c4(p: StrategyParams, close: Arr, sma_fast: Arr, sma_slow: Arr) -> Check:  # rule: C4
    lb = p.selection.C4.slope_lookback_sessions
    if len(close) <= lb:
        return Check("C4", False, None, "history")
    c, f, s, s_prev = (
        float(close[-1]),
        float(sma_fast[-1]),
        float(sma_slow[-1]),
        float(sma_slow[-1 - lb]),
    )
    if not all(_fin(x) for x in (c, f, s, s_prev)):
        return Check("C4", False, None, "N/A")
    ok = c > s and f > s and s > s_prev
    return Check("C4", ok, c, f"C>{s:.2f}, SMA50 {f:.2f}>SMA200, SMA200 rising from {s_prev:.2f}")


def p1(p: StrategyParams, d50: Arr) -> Check:  # rule: P1
    lo, hi = p.setup.P1.d50_range
    v = float(d50[-1])
    return Check("P1", _fin(v) and lo <= v <= hi, v if _fin(v) else None, f"in [{lo:g}, {hi:g}]")


def p2(p: StrategyParams, d50: Arr) -> Check:  # rule: P2
    n, thr = p.setup.P2.lookback_sessions, p.setup.P2.min_max_d50
    win = d50[-1 - n : -1]  # the n sessions before t
    if len(win) < n or not np.all(np.isfinite(win)):
        return Check("P2", False, None, "N/A")
    v = float(np.max(win))
    return Check("P2", v >= thr, v, f"max D50 >= {thr:g}")


def p3(p: StrategyParams, rsi: Arr) -> Check:  # rule: P3
    n = p.setup.P3.lookback_sessions
    lo, hi = p.setup.P3.min_rsi_range
    win = rsi[-n:]
    if len(win) < n or not np.all(np.isfinite(win)):
        return Check("P3", False, None, "N/A")
    v = float(np.min(win))
    return Check("P3", lo <= v <= hi, v, f"min RSI in [{lo:g}, {hi:g}]")


def p4(p: StrategyParams, volume: Arr) -> Check:  # rule: P4
    a, b, r = p.setup.P4.short_window, p.setup.P4.long_window, p.setup.P4.max_ratio
    if len(volume) < b:
        return Check("P4", False, None, "history")
    short, long_ = float(np.mean(volume[-a:])), float(np.mean(volume[-b:]))
    if long_ <= 0:
        return Check("P4", False, None, "N/A")
    v = short / long_
    return Check("P4", v <= r, v, f"V5/V50 <= {r:g}")


def setup_checks(p: StrategyParams, d50: Arr, rsi: Arr, volume: Arr) -> list[Check]:
    return [p1(p, d50), p2(p, d50), p3(p, rsi), p4(p, volume)]
