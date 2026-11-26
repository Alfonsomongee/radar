"""Vetoes V1-V6 (STRATEGY §5.3). Pure; any veto discards the signal."""

from __future__ import annotations

import calendar
import math
from collections.abc import Sequence
from datetime import date

import numpy as np
import numpy.typing as npt

from radar.strategy.params import StrategyParams

Arr = npt.NDArray[np.float64]


def add_months(d: date, months: int) -> date:
    m = d.month - 1 + months
    y, m = d.year + m // 12, m % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def v1(
    p: StrategyParams,
    t: date,
    next_sessions: Sequence[date],
    next_earnings: date | None,
    last_earnings: date | None,
) -> bool:  # rule: V1
    """Earnings expected in the next N sessions after t; with an unknown date, imminent if
    the last results are more than ``unknown_date_days_since_last`` calendar days old."""
    v = p.vetoes.V1
    window = list(next_sessions)[: v.earnings_lookahead_sessions]
    if next_earnings is not None:
        return bool(window) and t < next_earnings <= window[-1]
    if last_earnings is None:
        return True
    return (t - last_earnings).days > v.unknown_date_days_since_last


def v2(p: StrategyParams, r: float, atr14: float, trigger: float) -> bool:  # rule: V2
    v = p.vetoes.V2
    return r > v.max_r_atr * atr14 or r / trigger > v.max_r_pct


def v3(p: StrategyParams, open_: Arr, low: Arr, atr14: Arr) -> bool:  # rule: V3
    """Gap down (open < previous low - 2 * ATR14) in the last N sessions. ATR14 of the
    previous session: the one known before that open."""
    v = p.vetoes.V3
    n = v.lookback_sessions
    for i in range(max(len(open_) - n, 1), len(open_)):
        a = float(atr14[i - 1])
        if math.isfinite(a) and float(open_[i]) < float(low[i - 1]) - v.gap_atr * a:
            return True
    return False


def v4(dq_flags: Sequence[str]) -> bool:  # rule: V4
    return bool(dq_flags)


def v5(symbol: str, open_or_pending: set[str]) -> bool:  # rule: V5
    return symbol in open_or_pending


def v6(p: StrategyParams, t: date, last_loss_sale: date | None) -> bool:  # rule: V6
    """Loss sale of the same ticker in the last two months, date to date (LIRPF 33.5.f)."""
    v = p.vetoes.V6
    if not v.enabled or last_loss_sale is None:
        return False
    return t <= add_months(last_loss_sale, v.months)


def any_gap_down(p: StrategyParams, open_: Arr, low: Arr, atr14: Arr) -> bool:
    return v3(p, np.asarray(open_), np.asarray(low), np.asarray(atr14))
