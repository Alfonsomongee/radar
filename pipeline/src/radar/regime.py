"""Market regime R1-R3 and the four states (STRATEGY §6). Pure functions."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from radar.strategy.params import StrategyParams

State = Literal["STRESS", "DEFENSIVE", "NEUTRAL", "RISK_ON"]


def _ok(x: float | None) -> bool:
    return x is not None and math.isfinite(x)


def vix_ratio5(
    p: StrategyParams, vix: Sequence[float | None], vix3m: Sequence[float | None]
) -> float | None:  # rule: R3
    """Mean of daily VIX/VIX3M ratios over the 5 most recent sessions with both values
    inside the last 10 sessions (inputs aligned to sessions, last = t); 3-4 are averaged;
    fewer than 3 -> N/A. Never looks further back."""
    r3 = p.regime.R3
    n = r3.valid_lookback_sessions
    pairs = [
        a / b
        for a, b in zip(list(vix)[-n:], list(vix3m)[-n:], strict=True)
        if a is not None and b is not None and _ok(a) and _ok(b) and b != 0
    ]
    use = pairs[-r3.smoothing_sessions :]
    if len(use) < r3.min_valid_sessions:
        return None
    return sum(use) / len(use)


@dataclass(frozen=True)
class Regime:
    state: State
    r1: bool
    breadth: float
    vix_ratio: float | None
    max_positions: int
    risk_per_trade: float
    gross_exposure: float
    max_new_per_week: int


def classify_regime(
    p: StrategyParams, r1: bool, breadth: float, vix_ratio: float | None
) -> Regime:  # rule: R1 R2 R3
    s = p.regime.states
    if (
        not r1
        and breadth < s.STRESS.breadth_lt
        and vix_ratio is not None
        and (vix_ratio > s.STRESS.vix_ratio_gt)
    ):
        st: State = "STRESS"
        lim = s.STRESS
    elif not r1 or breadth < s.DEFENSIVE.breadth_lt:
        st, lim = "DEFENSIVE", s.DEFENSIVE
    elif breadth < s.NEUTRAL.breadth_lt:
        st, lim = "NEUTRAL", s.NEUTRAL
    else:
        st, lim = "RISK_ON", s.RISK_ON
    return Regime(st, r1, breadth, vix_ratio, lim.max_positions, lim.risk_per_trade,
                  lim.gross_exposure, lim.max_new_per_week)  # fmt: skip
