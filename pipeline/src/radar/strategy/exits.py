"""Exits X4-X8 and their precedence (STRATEGY §8). Pure functions.

X1-X3 (broker stop, Chandelier, breakeven) live in ``radar.strategy.stops``.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import Literal

from radar.strategy.params import StrategyParams

Timing = Literal["bmo", "amc", "dmh", "unknown"]
PRECEDENCE = ("X1", "X2", "X5", "X4", "X7", "X6", "X8")


def first_exit(triggered: Sequence[str]) -> str | None:
    """X1/X2 > X5 > X4 > X7 > X6 > X8."""
    for rule in PRECEDENCE:
        if rule in triggered:
            return rule
    return None


# ---------------------------------------------------------------------------- X4


def x4_sell_session(
    p: StrategyParams, sessions: Sequence[date], report_date: date, timing: Timing
) -> date | None:  # rule: X4
    """Session at whose open half is sold: the last session that opens before the
    publication. After the close or during the session -> the report session itself;
    before the open (and unknown, assumed ``bmo``) -> the previous session."""
    t = p.exits.X4.unknown_timing_assumption if timing == "unknown" else timing
    if t == "bmo":
        before = [s for s in sessions if s < report_date]
        return before[-1] if before else None
    on_or_before = [s for s in sessions if s <= report_date]
    return on_or_before[-1] if on_or_before else None


def x4_sell_half(p: StrategyParams, close_prev: float, fill: float, r: float) -> bool:  # rule: X4
    """Unrealised gain at the last complete session before the sale, in R: < +1R -> sell."""
    if r <= 0:
        return True
    return (close_prev - fill) / r < p.exits.X4.min_r_to_hold


def x4_shares_to_sell(p: StrategyParams, shares: int) -> int:  # rule: X4
    return int(shares * p.exits.X4.sell_fraction)


# ---------------------------------------------------------------------------- X5


@dataclass(frozen=True)
class X5Input:
    new_filing_since_last_review: bool
    fund_rank: float | None
    roic_ttm: float | None
    roic_ttm_4q_ago_first_reported: float | None
    fscore: float | None
    fscore_at_entry: float | None
    accruals: float | None
    accruals_sector_p90: float | None
    net_income_ttm_rising: bool | None
    beneish_m: float | None


def x5_triggers(p: StrategyParams, x: X5Input) -> list[str]:  # rule: X5
    """Secondary triggers met (N/A inputs never trigger)."""
    q = p.exits.X5
    out: list[str] = []
    if (
        x.roic_ttm is not None
        and x.roic_ttm_4q_ago_first_reported is not None
        and x.roic_ttm < x.roic_ttm_4q_ago_first_reported - q.roic_drop_pp
    ):
        out.append("roic")
    if (
        x.fscore is not None
        and x.fscore_at_entry is not None
        and x.fscore <= x.fscore_at_entry - q.fscore_drop
    ):
        out.append("fscore")
    if (
        x.accruals is not None
        and x.accruals_sector_p90 is not None
        and x.accruals > x.accruals_sector_p90
        and x.net_income_ttm_rising is True
    ):
        out.append("accruals")
    if x.beneish_m is not None and x.beneish_m >= p.universe.G7.beneish_alert:
        out.append("beneish")
    return out


def x5_exit(p: StrategyParams, x: X5Input) -> bool:  # rule: X5
    """Only at the first weekly review after a new 10-Q/10-K."""
    if not x.new_filing_since_last_review:
        return False
    q = p.exits.X5
    if x.fund_rank is not None and x.fund_rank < q.max_fund_rank:
        return True
    return len(x5_triggers(p, x)) >= q.min_triggers


# ---------------------------------------------------------------------------- X6-X8


def x6_exit(p: StrategyParams, conv_ranks: Sequence[float | None]) -> bool:  # rule: X6
    """ConvRank < 40 in the last two consecutive ``t`` (last = current). An open
    position without a rank counts as below the threshold."""
    q = p.exits.X6
    last = list(conv_ranks)[-q.consecutive_weeks :]
    if len(last) < q.consecutive_weeks:
        return False
    return all(r is None or r < q.max_conv_rank for r in last)


def x7_exit(
    p: StrategyParams, weekly_closes: Sequence[float], sma200: Sequence[float]
) -> bool:  # rule: X7
    """Weekly close (close at ``t``) < daily SMA200 at ``t``, in two consecutive ``t``."""
    n = p.exits.X7.consecutive_weeks
    c, s = list(weekly_closes)[-n:], list(sma200)[-n:]
    if len(c) < n or len(s) < n:
        return False
    return all(a < b for a, b in zip(c, s, strict=True))


def x8a_exit(p: StrategyParams, sessions_held: int, mfe_r: float) -> bool:  # rule: X8
    q = p.exits.X8
    return sessions_held >= q.time_stop_sessions and mfe_r < q.time_stop_min_mfe_r


def x8b_requalify_due(p: StrategyParams, signal_t: date, t: date) -> bool:  # rule: X8
    """True at the weekly review 52 weeks after the signal week and, with
    ``requalify_repeats``, every 52 weeks after that (ADR-0004 §7)."""
    weeks, every = (t - signal_t).days // 7, p.exits.X8.requalify_weeks
    if p.exits.X8.requalify_repeats:
        return weeks > 0 and weeks % every == 0
    return weeks == every


def x8b_exit(p: StrategyParams, c2_c4_met: bool, conv_rank: float | None) -> bool:  # rule: X8
    ok = c2_c4_met and conv_rank is not None and conv_rank >= p.exits.X8.requalify_min_conv_rank
    return not ok
