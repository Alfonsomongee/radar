"""Pure scoring of the LIBRE profile (docs/ANALYZER.md §4) and the crypto calendar contract (§4.3).

Reference implementation of the aggregation rules, used by hand-made tests; the TypeScript engine
of P3 must reproduce the same fixtures. No network, no disk, no clock.

Contract of the denominator: it depends ONLY on the asset class (100 for S&P 500 companies, 85
for the rest, because ``fundamentales`` does not apply). A missing datum scores 0 points over that
same denominator and is listed as "sin dato"; it never shrinks the denominator.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Literal

from radar.wealth.analyzer_params import AnalyzerParams, FlagRule, Libre, LinearRule, Thresholds

Value = float | bool | None  # None = no datum

LibreVerdict = Literal["MANTENER", "VIGILAR", "REDUCIR", "VENDER"]


def rule_points(rule: LinearRule | FlagRule, value: Value) -> float | None:
    """Points of one rule. ``None`` means "sin dato" (the caller adds 0 and lists it)."""
    if value is None:
        return None
    if isinstance(rule, FlagRule):
        return rule.points if bool(value) else 0.0
    x = float(value)
    frac = (x - rule.lo) / (rule.hi - rule.lo)  # hi < lo => descending rule
    return rule.points * min(1.0, max(0.0, frac))


@dataclass(frozen=True)
class LibreScore:
    points: float
    denominator: float
    score: float
    by_component: dict[str, float]
    no_data: tuple[str, ...] = field(default_factory=tuple)  # "component.rule"


def libre_score(
    libre: Libre, values: Mapping[str, Mapping[str, Value]], *, sp500: bool
) -> LibreScore:
    """Score 0-100. ``values[component][rule]``; absent/None = sin dato (0 points)."""
    total = 0.0
    denominator = 0.0
    by_component: dict[str, float] = {}
    no_data: list[str] = []
    for cname, comp in libre.components.items():
        if comp.applies_to == "sp500" and not sp500:
            continue  # the only thing that may shrink the denominator
        denominator += comp.max_points
        got = 0.0
        for rname, rule in comp.rules.items():
            p = rule_points(rule, values.get(cname, {}).get(rname))
            if p is None:
                no_data.append(f"{cname}.{rname}")
            else:
                got += p
        by_component[cname] = got
        total += got
    return LibreScore(total, denominator, 100.0 * total / denominator, by_component, tuple(no_data))


def libre_verdict(score: float, ruptura_points: float, t: Thresholds) -> LibreVerdict:
    if score < t.vigilar_min:
        return "MANTENER"
    if score < t.reducir_min:
        return "VIGILAR"
    if score < t.vender_min:
        return "REDUCIR"
    # Exhaustion without a confirmed break stays at REDUCIR.
    return "VENDER" if ruptura_points >= t.vender_requires_ruptura_points else "REDUCIR"


# --- Calendar contract (ANALYZER.md §4.3) ----------------------------------------------------


def equivalent_window(sessions: int, params: AnalyzerParams, *, crypto: bool) -> int:
    """Length, in daily bars, that covers the same economic horizon as ``sessions`` stock sessions.

    Stocks: unchanged. Crypto (24/7): round-half-up(sessions * 365 / 252). Weekly indicators are
    NOT passed through this function: 52 weeks a year in both markets.
    """
    if not crypto:
        return sessions
    c = params.calendar
    return math.floor(sessions * c.crypto_days_per_year / c.stock_sessions_per_year + 0.5)


def count_per_original_window(count: float, sessions: int, window: int) -> float:
    """Rescale a count taken over ``window`` daily bars to the original ``sessions`` window.

    Used by ``distribution_days`` for crypto: 3-7 days in 25 sessions is not the same as 3-7 days
    in 36 natural days, so the count is normalised to the 25-bar scale the thresholds were set on.
    """
    return count * sessions / window
