"""Weekly context per member: where it stopped in the funnel and measures from the literature.

Nothing here enters a rule of the strategy (ADR-0009 «fuera de este registro», ADR-0015):
it is published in ``scores_weekly.funnel`` and ``scores_weekly.context`` for the web, the
report and the live IC panel. Pure functions: no network, no disk, no clock.

* **Funnel stage**: the first layer that stops the member (G eligibility, C selection,
  P setup, V vetoes) with the failed rules and their values; ``S`` when it is a signal
  candidate (the regime limits of the ledger may still turn it into a shadow).
* **MAX** (Bali, Cakici and Whitelaw, 2011): largest daily return of the last 21 sessions.
  The «lottery» warning is the top decile of the universe that week.
* **Near 52-week high** (George and Hwang, 2004): close / highest high of 252 sessions.
* **SUE** (ADR-0009 A2 definition): (EPS_q - EPS_q-4) / standard deviation of that
  difference over the last 8 quarters (minimum 6), EPS = net income / diluted shares of
  the quarter, split-adjusted from the date each figure was published, as known at ``t``.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any

import numpy as np

from radar.normalize.xbrl import Snapshot
from radar.strategy.eligibility import EligibilityResult
from radar.strategy.setup_a import Check

STAGES = ("G", "C", "P", "V", "S")  # order of the funnel


@dataclass(frozen=True)
class Stage:
    stage: str  # one of STAGES
    failed: list[str]
    values: dict[str, float | None]

    def to_json(self) -> dict[str, Any]:
        return {"stage": self.stage, "failed": self.failed,
                "values": {k: _num(v) for k, v in self.values.items()}}  # fmt: skip


def _num(x: float | None) -> float | None:
    return None if x is None or not math.isfinite(x) else float(x)


def funnel_stage(
    e: EligibilityResult,
    checks: tuple[Sequence[Check], Sequence[Check]] | None,
    vetoes: Sequence[str] = (),
) -> Stage:
    """First layer that stops the member. ``checks``: (C1-C4, P1-P4) when eligible;
    ``vetoes``: V rules of its candidate (only evaluated once C1-C4 pass)."""
    if not e.eligible:
        return Stage("G", sorted(k for k, r in e.rules.items() if not r.passed), {})
    if checks is None:  # eligible but without prices for the week
        return Stage("C", [], {})
    sel, setup = checks
    for name, layer in (("C", sel), ("P", setup)):
        bad = [c for c in layer if not c.passed]
        if bad:
            return Stage(name, [c.rule for c in bad], {c.rule: c.value for c in bad})
    if vetoes:
        return Stage("V", sorted(vetoes), {})
    return Stage("S", [], {})


def funnel_counts(stages: Mapping[str, Stage]) -> dict[str, Any]:
    """How many members reach each layer and how many fail each rule inside it."""
    reached = dict.fromkeys(STAGES, 0)
    rules: dict[str, dict[str, int]] = {s: {} for s in STAGES[:-1]}
    for st in stages.values():
        i = STAGES.index(st.stage)
        for s in STAGES[: i + 1]:
            reached[s] += 1
        for r in st.failed:
            rules[st.stage][r] = rules[st.stage].get(r, 0) + 1
    return {"reached": reached, "failed_by_rule": rules}


def max_daily_return(close: np.ndarray, n: int = 21) -> float | None:
    """Largest simple daily return among the last ``n`` sessions."""
    if len(close) < n + 1:
        return None
    r = close[-n:] / close[-n - 1 : -1] - 1.0
    r = r[np.isfinite(r)]
    return float(r.max()) if r.size else None


def near_high52(
    high: np.ndarray, close: np.ndarray, window: int = 252, min_obs: int = 200
) -> float | None:
    """Last close over the highest high of the last ``window`` sessions (1 = at the high)."""
    h = high[-window:]
    if len(h) < min_obs or not math.isfinite(close[-1]):
        return None
    top = float(np.nanmax(h))
    return float(close[-1]) / top if top > 0 else None


def quarterly_eps(snap: Snapshot, sf: Callable[[date], float]) -> dict[date, float]:
    """Diluted EPS by fiscal quarter end, on the split basis of ``t``. Shares: the reported
    3-month weighted average of the quarter; for a fourth quarter without one (only the
    10-K year), the fiscal-year average. Quarters without positive shares are dropped."""
    ni = snap.quarters("net_income")
    q_sh = {e: v for e, v in snap.quarters("diluted_shares").items() if not v.derived}
    fy_sh = snap.annuals("diluted_shares")
    out: dict[date, float] = {}
    for end, v in ni.items():
        sh = q_sh.get(end) or fy_sh.get(end)
        if sh is None or sh.val <= 0:
            continue
        shares = sh.val * sf(sh.available_date)
        if shares > 0:
            out[end] = v.val / shares
    return out


def sue(eps: Mapping[date, float], quarters: int = 8, min_quarters: int = 6) -> float | None:
    """ADR-0009 A2: (EPS_q - EPS_q-4) / sd(EPS_q - EPS_q-4) over the last ``quarters``
    seasonal differences (at least ``min_quarters``). The year-ago quarter is the one that
    ended 350-380 days before; quarters without it are skipped."""
    ends = sorted(eps)
    diffs: list[float] = []
    for e in ends:
        prev = [p for p in ends if 350 <= (e - p).days <= 380]
        if prev:
            diffs.append(eps[e] - eps[prev[-1]])
    if not ends or not diffs:
        return None
    last = ends[-1]
    if not any(350 <= (last - p).days <= 380 for p in ends):
        return None  # the latest quarter has no year-ago figure
    window = diffs[-quarters:]
    if len(window) < min_quarters:
        return None
    sd = float(np.std(window, ddof=1))
    return window[-1] / sd if sd > 0 else None


def percentiles(values: Mapping[str, float | None]) -> dict[str, float]:
    """Percentile rank (0-100, ties averaged) of each non-null value among the others."""
    xs = {k: v for k, v in values.items() if v is not None and math.isfinite(v)}
    n = len(xs)
    if n == 0:
        return {}
    order = sorted(xs.values())
    out: dict[str, float] = {}
    for k, v in xs.items():
        below = sum(1 for x in order if x < v)
        equal = sum(1 for x in order if x == v)
        out[k] = 100.0 * (below + 0.5 * equal) / n
    return out


LOTTERY_PCT = 90.0  # top decile of MAX in the universe (Bali, Cakici and Whitelaw, 2011)
# Top decile of days to cover = short interest / average daily volume (Hong, Li, Ni, Scheinkman
# and Yan, 2015): it needs no share count, which is wrong for several share classes (BRK.B,
# FOX/FOXA gave ratios of 16 and millions on 2026-11-11).
CROWDED_SHORT_PCT = 90.0
MAX_PLAUSIBLE_SI = 1.0  # short interest above 100 % of the shares: mismatched share count


def context_rows(
    max21: Mapping[str, float | None],
    high52: Mapping[str, float | None],
    sue_q: Mapping[str, float | None],
    short: Mapping[str, Mapping[str, Any]],
) -> dict[str, dict[str, Any]]:
    """``scores_weekly.context`` per member: the measures, their universe percentiles and
    the two warnings. ``short``: symbol -> {si_pct, days_to_cover, settlement_date}."""
    p_max = percentiles(max21)
    p_dtc = percentiles({s: v.get("days_to_cover") for s, v in short.items()})
    out: dict[str, dict[str, Any]] = {}
    for s in max21.keys() | high52.keys() | sue_q.keys() | short.keys():
        si = short.get(s, {})
        pct = _num(si.get("si_pct"))
        row: dict[str, Any] = {
            "max21": _num(max21.get(s)), "max21_pct": p_max.get(s),
            "near_high52": _num(high52.get(s)), "sue": _num(sue_q.get(s)),
            "si_pct": pct if pct is not None and pct <= MAX_PLAUSIBLE_SI else None,
            "days_to_cover": _num(si.get("days_to_cover")), "dtc_pct": p_dtc.get(s),
            "si_date": si.get("settlement_date"),
        }  # fmt: skip
        flags: list[str] = []
        if (row["max21_pct"] or 0) >= LOTTERY_PCT:
            flags.append("lottery")
        if (row["dtc_pct"] or 0) >= CROWDED_SHORT_PCT:
            flags.append("crowded_short")
        row["flags"] = flags
        out[s] = row
    return out
