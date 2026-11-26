"""Initial stop K1-K3, Chandelier stop X2 and breakeven X3 (STRATEGY §5.5, §8). Pure."""

from __future__ import annotations

import numpy as np
import numpy.typing as npt

from radar.strategy.params import StrategyParams

Arr = npt.NDArray[np.float64]


def trigger_price(p: StrategyParams, high: Arr, atr14_t: float) -> float:  # rule: E1
    n = p.entry.E1.high_lookback_sessions
    return float(np.max(high[-n:])) + p.entry.E1.trigger_atr_buffer * atr14_t


def limit_price(p: StrategyParams, trigger: float, atr14_t: float) -> float:  # rule: E2
    return trigger + p.entry.E2.limit_atr_buffer * atr14_t


def initial_stop(p: StrategyParams, low: Arr, trigger: float, atr14_t: float) -> float:
    k1, k2 = p.initial_stop.K1, p.initial_stop.K2
    stop = float(np.min(low[-k1.low_lookback_sessions :])) - k1.atr_buffer * atr14_t  # rule: K1
    if trigger - stop < k2.min_r_atr * atr14_t:  # rule: K2
        stop = trigger - k2.min_r_atr * atr14_t
    return stop


def risk_per_share(trigger: float, stop0: float) -> float:  # rule: K3
    return trigger - stop0


def chandelier_k(p: StrategyParams, stress: bool, d50_s: float) -> float:  # rule: X2
    x2 = p.exits.X2
    return x2.k_tight if stress or d50_s > x2.extension_d50 else x2.k


def breakeven_reached(p: StrategyParams, close_s: float, fill: float, r: float) -> bool:  # rule: X3
    return close_s >= fill + p.exits.X3.breakeven_r * r


def chandelier_update(
    p: StrategyParams,
    prev_stop: float,
    highest_since_entry: float,
    atr22_s: float,
    k: float,
    breakeven: float | None,
) -> float:  # rule: X2
    """Stop_s = max(Stop_{s-1}; HHE_s - k * ATR22_s; BE if applicable). Never decreases."""
    cands = [prev_stop, highest_since_entry - k * atr22_s]
    if breakeven is not None:
        cands.append(breakeven)
    return max(cands)


def broker_update_needed(
    p: StrategyParams, new_stop: float, broker_stop: float, atr14: float
) -> bool:
    return new_stop - broker_stop >= p.exits.X2.broker_update_min_atr14 * atr14
