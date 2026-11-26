"""Build the :class:`FundamentalView` of one company as of ``t`` from an XBRL snapshot.

Share counts are put on the split basis of ``t`` with ``split_factor(d)`` = product of
the split ratios with ex-date in (d, t] (STRATEGY F5-F7 "acciones ... ajustadas por los
splits posteriores a ese informe"; also F8 condition 7 and G6). ``d`` is the date the value
became available (its filing), not the period end: a later report restates earlier periods
on the post-split basis, and adjusting it again would count the split twice.

Diluted shares are a weighted average, not a flow: the TTM value is the latest quarter as
reported (never a sum of quarters or a YTD difference).

Data definitions of ADR-0005 (DATA §5.5), applied here and recorded in
``Period.sources``:

1. EBIT cascade when ``OperatingIncomeLoss`` is missing: pretax income + interest
   expense, else revenue - ``CostsAndExpenses``; else N/A. On a TTM both inputs must be
   4-quarter TTMs (an annual-carry interest does not feed EBIT).
2. Annual carry, TTM only and only for interest_expense, depreciation (d_and_a) and the
   debt components: the latest 10-K value (flows) or the latest balance sheet with debt
   (instants) whose period ended at most 15 months before ``as_of``.
3. Debt = 0 (``assumed_zero``) only if no filing of the last 3 years reports a debt tag,
   interest expense and interest paid are absent or <= 0.1 % of revenue, and total
   assets and equity are reported.
3b. Debt = 0 (``reported_zero``) when the debt tags published in the last 3 years are
   all 0: a reported zero is a data point (TPL, LULU), not an assumption.

ADR-0014: without shares outstanding on the cover page (several share classes, reported
with a dimension that ``companyfacts`` drops), the latest reported quarter of the basic
weighted average shares, split-adjusted from its filing (``basic_weighted_average``).
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date

from radar.features.fundamentals import FundamentalView, Period, total_debt
from radar.normalize.xbrl import (
    BASIC_SHARES,
    DEBT_EVIDENCE_TAGS,
    DEBT_FIELDS,
    FLOW_TAGS,
    INSTANT_TAGS,
    Snapshot,
    Value,
)

SHARE_FIELDS = {"shares_outstanding"}
CARRY_FLOWS = ("interest_expense", "depreciation")
CARRY_MAX_MONTHS = 15  # ADR-0005 §2
ZERO_DEBT_LOOKBACK_YEARS = 3  # ADR-0005 §3
ZERO_DEBT_INTEREST_MAX = 0.001  # ADR-0005 §3: interest <= 0.1 % of revenue counts as none

EBIT_PRETAX = "pretax_plus_interest"
EBIT_COSTS = "revenue_minus_costs"
ANNUAL_CARRY = "annual_carry"
ASSUMED_ZERO = "assumed_zero"
REPORTED_ZERO = "reported_zero"
BASIC_WEIGHTED_AVERAGE = "basic_weighted_average"  # ADR-0014


def _near(target: date, candidates: list[date], tol_days: int) -> date | None:
    best = min(candidates, key=lambda d: abs((d - target).days), default=None)
    return best if best is not None and abs((best - target).days) <= tol_days else None


def months_before(d: date, months: int) -> date:
    y, m = divmod(d.year * 12 + d.month - 1 - months, 12)
    return date(y, m + 1, min(d.day, 28))


def apply_ebit_cascade(flows: dict[str, float], sources: dict[str, str]) -> None:
    """ADR-0005 §1: fill ``operating_income`` in place when the tag is missing."""
    if "operating_income" in flows:
        return
    pretax, interest = flows.get("pretax_income"), flows.get("interest_expense")
    if pretax is not None and interest is not None:
        flows["operating_income"] = pretax + interest
        sources["operating_income"] = EBIT_PRETAX
        return
    rev, costs = flows.get("revenue"), flows.get("costs_and_expenses")
    if rev is not None and costs is not None:
        flows["operating_income"] = rev - costs
        sources["operating_income"] = EBIT_COSTS


def _interest_negligible(interest: float | None, revenue: float | None) -> bool:
    if interest is None:
        return True
    if revenue is None or revenue <= 0:
        return False
    return abs(interest) <= ZERO_DEBT_INTEREST_MAX * revenue


def quarterly_eps(snap: Snapshot, sf: Callable[[date], float]) -> dict[date, float]:
    from radar.context import quarterly_eps as eps  # the SUE context measure (ADR-0009 A2)

    return eps(snap, sf)


def build_view(
    snap: Snapshot, as_of: date, split_factor: Callable[[date], float] | None = None
) -> FundamentalView:
    sf = split_factor or (lambda d: 1.0)
    instants: dict[str, dict[date, Value]] = {f: snap.instants(f) for f in INSTANT_TAGS}
    quarters = {f: snap.quarters(f) for f in FLOW_TAGS}
    annuals = {f: snap.annuals(f) for f in FLOW_TAGS}

    def balance_at(d: date | None) -> dict[str, float]:
        if d is None:
            return {}
        out: dict[str, float] = {}
        for f, vals in instants.items():
            if d in vals:
                x = vals[d]
                out[f] = x.val * sf(x.available_date) if f in SHARE_FIELDS else x.val
        return out

    # Latest complete TTM: the latest quarter end with a TTM of operating income/revenue.
    q_ends = sorted(set(quarters["revenue"]) | set(quarters["operating_income"]))
    ttm_end = next(
        (
            e
            for e in reversed(q_ends)
            if snap.ttm_at("revenue", e) is not None
            or snap.ttm_at("operating_income", e) is not None
        ),
        None,
    )

    def ttm_period(end: date | None) -> Period | None:
        if end is None:
            return None
        flows = {
            f: x
            for f in FLOW_TAGS
            if f != "diluted_shares" and (x := snap.ttm_at(f, end)) is not None
        }
        dq = quarters["diluted_shares"].get(end)
        if dq is not None and not dq.derived and dq.val > 0:
            flows["diluted_shares"] = dq.val * sf(dq.available_date)

        def last4(f: str) -> list[Value]:
            return [quarters[f][e] for e in sorted(quarters[f]) if e <= end][-4:]

        mixed = tuple(f for f in flows if any("|" in q.tag for q in last4(f)))
        p = Period(end=end, flows=flows, balance=balance_at(end), mixed_tags=mixed)
        apply_ebit_cascade(p.flows, p.sources)
        return p

    all_bal_dates = sorted({d for vals in instants.values() for d in vals})

    def prev_balance(end: date | None) -> dict[str, float]:
        if end is None:
            return {}
        return balance_at(_near(date(end.year - 1, end.month, min(end.day, 28)), all_bal_dates, 20))

    ttm = ttm_period(ttm_end)
    ttm_prev = prev_balance(ttm_end)
    ttm_3y_end = (
        _near(date(ttm_end.year - 3, ttm_end.month, min(ttm_end.day, 28)), q_ends, 20)
        if ttm_end
        else None
    )
    fy_ends = sorted(
        set(annuals["revenue"]) | set(annuals["operating_income"]) | set(annuals["net_income"])
    )
    fys: list[Period] = []
    for e in fy_ends:
        fy = Period(
            end=e,
            flows={f: v.val for f in FLOW_TAGS if (v := annuals[f].get(e)) is not None},
            balance=balance_at(e),
        )
        apply_ebit_cascade(fy.flows, fy.sources)
        fys.append(fy)

    zero_cutoff = months_before(as_of, 12 * ZERO_DEBT_LOOKBACK_YEARS)
    if ttm is not None:
        _annual_carry(ttm, annuals, instants, months_before(as_of, CARRY_MAX_MONTHS))
        zero = None
        if total_debt(ttm.balance) is None:
            if _reported_zero(snap, zero_cutoff):
                zero = REPORTED_ZERO
            elif _debt_free(snap, ttm, annuals, zero_cutoff):
                zero = ASSUMED_ZERO
        if zero is not None:
            for bal, src in [(ttm.balance, ttm.sources), (ttm_prev, None)] + [
                (fy.balance, fy.sources) for fy in fys if fy.end >= zero_cutoff
            ]:
                _set_zero_debt(bal, src, zero)

    diluted = {
        e: v.val * sf(v.available_date) for e, v in annuals["diluted_shares"].items() if v.val > 0
    }
    so = snap.latest_instant("shares_outstanding")
    if so is None:  # ADR-0014
        so = snap.latest_reported_quarter(BASIC_SHARES)
        if so is not None and ttm is not None:
            ttm.sources["shares_outstanding"] = BASIC_WEIGHTED_AVERAGE
    all_dates = [v.available_date for vals in instants.values() for v in vals.values()]
    all_dates += [v.available_date for vals in quarters.values() for v in vals.values()]
    return FundamentalView(
        as_of=as_of,
        ttm=ttm,
        ttm_prev_balance=ttm_prev,
        ttm_3y=ttm_period(ttm_3y_end),
        ttm_3y_prev_balance=prev_balance(ttm_3y_end),
        fiscal_years=fys,
        last_filing=max(all_dates) if all_dates else None,
        shares_outstanding=so.val * sf(so.available_date) if so else None,
        diluted_shares_fy=diluted,
        net_income_q={e: v.val for e, v in quarters["net_income"].items()},
        eps_q=quarterly_eps(snap, sf),
        equity={e: v.val for e, v in instants["total_equity"].items()},
    )


def _annual_carry(
    ttm: Period,
    annuals: dict[str, dict[date, Value]],
    instants: dict[str, dict[date, Value]],
    cutoff: date,
) -> None:
    """ADR-0005 §2: latest 10-K flow / latest balance with debt, period end >= cutoff."""
    for f in CARRY_FLOWS:
        if f in ttm.flows:
            continue
        recent = [e for e in annuals[f] if cutoff <= e <= ttm.end]
        if recent:
            ttm.flows[f] = annuals[f][max(recent)].val
            ttm.sources[f] = ANNUAL_CARRY
    if total_debt(ttm.balance) is not None:
        return
    dates = sorted(
        {e for f in DEBT_FIELDS for e in instants[f] if cutoff <= e <= ttm.end}, reverse=True
    )
    for d in dates:
        comp = {f: instants[f][d].val for f in DEBT_FIELDS if d in instants[f]}
        if total_debt(comp) is not None:
            for f in DEBT_FIELDS:
                ttm.balance.pop(f, None)
            ttm.balance.update(comp)
            ttm.sources["total_debt"] = ANNUAL_CARRY
            return


def _debt_tags() -> list[str]:
    return [t for f in DEBT_FIELDS for t in INSTANT_TAGS[f]] + DEBT_EVIDENCE_TAGS


def _reported_zero(snap: Snapshot, cutoff: date) -> bool:
    """ADR-0005 §3b: debt tags published since ``cutoff``, every value equal to 0."""
    vals = snap.values_since(_debt_tags(), cutoff)
    return bool(vals) and all(v == 0 for v in vals)


def _debt_free(
    snap: Snapshot, ttm: Period, annuals: dict[str, dict[date, Value]], cutoff: date
) -> bool:
    """ADR-0005 §3: the three conditions for debt = 0."""
    if snap.reported_since(_debt_tags(), cutoff):
        return False
    if "total_assets" not in ttm.balance or "total_equity" not in ttm.balance:
        return False
    rev = ttm.flows.get("revenue")
    for f in ("interest_expense", "interest_paid"):
        if not _interest_negligible(ttm.flows.get(f), rev):
            return False
        for e, v in annuals[f].items():
            r = annuals["revenue"].get(e)
            if e >= cutoff and not _interest_negligible(v.val, r.val if r else None):
                return False
    return True


def _set_zero_debt(
    bal: dict[str, float], sources: dict[str, str] | None, source: str = ASSUMED_ZERO
) -> None:
    if total_debt(bal) is not None or "total_assets" not in bal or "total_equity" not in bal:
        return
    bal["debt_current"] = 0.0
    bal["long_term_debt_noncurrent"] = 0.0
    if sources is not None:
        sources["total_debt"] = source
