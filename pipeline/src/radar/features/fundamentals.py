"""Raw fundamental metrics F1-F10, Piotroski, Beneish, EV (STRATEGY §2.3, §4.2-4.3).

Pure functions on a :class:`FundamentalView` already restricted to ``as_of`` (built by
``radar.normalize.fundamentals_view``). No I/O, no clock. Missing inputs give ``None``
(N/A); nothing is imputed (DATA §5.5). Numbers come from the strategy YAML.
"""

from __future__ import annotations

import math
import statistics
from dataclasses import dataclass, field
from datetime import date

from radar.strategy.params import StrategyParams

Num = float | None


@dataclass(frozen=True)
class Period:
    """One fiscal year (flows over the year, balance at its end) or a TTM window."""

    end: date
    flows: dict[str, float] = field(default_factory=lambda: dict[str, float]())
    balance: dict[str, float] = field(default_factory=lambda: dict[str, float]())
    # Non-default origin of a value (ADR-0005): operating_income -> "pretax_plus_interest"
    # | "revenue_minus_costs"; interest_expense, depreciation, total_debt -> "annual_carry";
    # total_debt -> "assumed_zero". Fields absent here come straight from their tags.
    sources: dict[str, str] = field(default_factory=lambda: dict[str, str]())
    # TTM flows with a quarter derived from two different tags (ADR-0011 §2, dq warning).
    mixed_tags: tuple[str, ...] = ()

    def f(self, name: str) -> Num:
        return self.flows.get(name)

    def b(self, name: str) -> Num:
        return self.balance.get(name)


@dataclass(frozen=True)
class FundamentalView:
    as_of: date
    ttm: Period | None  # flows: TTM sums; balance: latest balance sheet
    ttm_prev_balance: dict[str, float]  # balance 4 quarters before the latest one
    ttm_3y: Period | None  # TTM ending ~3 years before ``ttm`` (F2 ΔGP/A)
    ttm_3y_prev_balance: dict[str, float]
    fiscal_years: list[Period]  # ascending by end; FY0 = last
    last_filing: date | None
    shares_outstanding: Num  # latest report, already adjusted for later splits
    diluted_shares_fy: dict[date, float] = field(default_factory=lambda: dict[date, float]())
    # Ablation inputs only (ADR-0009 A2, ADR-0017 A6), never read by a live rule: quarterly
    # net income and diluted EPS by fiscal quarter end, book equity by balance date.
    net_income_q: dict[date, float] = field(default_factory=lambda: dict[date, float]())
    eps_q: dict[date, float] = field(default_factory=lambda: dict[date, float]())
    equity: dict[date, float] = field(default_factory=lambda: dict[date, float]())


# ---------------------------------------------------------------- helpers


def _div(a: Num, b: Num) -> Num:
    if a is None or b is None or b == 0:
        return None
    return a / b


def _avg(a: Num, b: Num) -> Num:
    """Average of start and end; if the start is missing, the end (STRATEGY F1)."""
    if b is None:
        return None
    return b if a is None else (a + b) / 2


def total_debt(bal: dict[str, float]) -> Num:
    """DATA §5.3: LongTermDebt + ShortTermBorrowings + CommercialPaper (those present);
    otherwise the non-current debt plus the current debt, where current debt is
    DebtCurrent or, if absent, current maturities + short-term borrowings + commercial
    paper (HD-style filings, Phase 2)."""
    if "long_term_debt_total" in bal:
        return sum(
            bal.get(k, 0.0)
            for k in ("long_term_debt_total", "short_term_borrowings", "commercial_paper")
        )
    if "long_term_debt_noncurrent" not in bal and "debt_current" not in bal:
        return None
    if "debt_current" in bal:
        current = bal["debt_current"]
    else:
        current = sum(
            bal.get(k, 0.0)
            for k in ("long_term_debt_current", "short_term_borrowings", "commercial_paper")
        )
    return current + bal.get("long_term_debt_noncurrent", 0.0)


def long_term_debt(bal: dict[str, float]) -> Num:
    if "long_term_debt_noncurrent" in bal:
        return bal["long_term_debt_noncurrent"]
    if "long_term_debt_total" in bal:
        return bal["long_term_debt_total"] - bal.get("long_term_debt_current", 0.0)
    return None


def cash_like(bal: dict[str, float]) -> Num:
    c = bal.get("cash_and_equivalents")
    return None if c is None else c + bal.get("short_term_investments", 0.0)


def invested_capital(bal: dict[str, float]) -> Num:
    debt, eq, cash = total_debt(bal), bal.get("total_equity"), cash_like(bal)
    if debt is None or eq is None or cash is None:
        return None
    return debt + eq - cash


# ---------------------------------------------------------------- F1 ROIC


def roic(
    p: StrategyParams, ebit: Num, pretax: Num, tax: Num, ic_start: Num, ic_end: Num
) -> Num:  # rule: F1
    f1 = p.factors.F1
    if ebit is None:
        return None
    rate = _div(tax, pretax)
    if pretax is None or pretax <= 0 or rate is None:
        rate = f1.tax_rate_fallback
    lo, hi = f1.tax_rate_bounds
    nopat = ebit * (1 - min(max(rate, lo), hi))
    ic = _avg(ic_start, ic_end)
    if ic is None:
        return None
    if ic <= 0:
        return f1.roic_negative_ic_value if nopat > 0 else f1.roic_negative_ic_negative_nopat_value
    rlo, rhi = f1.roic_bounds
    return min(max(nopat / ic, rlo), rhi)


def roic_ttm(p: StrategyParams, v: FundamentalView) -> Num:
    if v.ttm is None:
        return None
    t = v.ttm
    return roic(
        p,
        t.f("operating_income"),
        t.f("pretax_income"),
        t.f("income_tax"),
        invested_capital(v.ttm_prev_balance),
        invested_capital(t.balance),
    )


def roic_fy_mean(p: StrategyParams, v: FundamentalView) -> Num:
    years = p.factors.F1.years
    fys = v.fiscal_years
    if len(fys) < years:
        return None
    vals: list[float] = []
    for i in range(len(fys) - years, len(fys)):
        cur = fys[i]
        prev_ic = invested_capital(fys[i - 1].balance) if i > 0 else None
        r = roic(
            p,
            cur.f("operating_income"),
            cur.f("pretax_income"),
            cur.f("income_tax"),
            prev_ic,
            invested_capital(cur.balance),
        )
        if r is None:
            return None
        vals.append(r)
    return statistics.fmean(vals)


# ---------------------------------------------------------------- F2 GP/A


def gp_assets(t: Period | None, prev_balance: dict[str, float]) -> Num:  # rule: F2
    if t is None:
        return None
    rev, cogs = t.f("revenue"), t.f("cost_of_revenue")
    if rev is None or cogs is None:
        return None
    return _div(rev - cogs, _avg(prev_balance.get("total_assets"), t.b("total_assets")))


def delta_gp_assets(v: FundamentalView) -> Num:
    now, then = gp_assets(v.ttm, v.ttm_prev_balance), gp_assets(v.ttm_3y, v.ttm_3y_prev_balance)
    return None if now is None or then is None else now - then


# ---------------------------------------------------------------- F3 margin


def om_ttm(v: FundamentalView) -> Num:  # rule: F3
    return None if v.ttm is None else _div(v.ttm.f("operating_income"), v.ttm.f("revenue"))


def om_std_fy(p: StrategyParams, v: FundamentalView) -> Num:
    """Standard deviation of the annual operating margin of the last N FY (MarginScore
    uses its negative). STRATEGY F3 does not fix ddof; with the same N for every company
    the robust z-score is scale invariant, so population vs sample gives identical z."""
    years = p.factors.F3.years
    fys = v.fiscal_years[-years:]
    if len(fys) < years:
        return None
    oms = [_div(fy.f("operating_income"), fy.f("revenue")) for fy in fys]
    if any(o is None for o in oms):
        return None
    return statistics.pstdev([o for o in oms if o is not None])


# ---------------------------------------------------------------- F4 FCF


def fcf(t: Period | None) -> Num:
    if t is None:
        return None
    cfo, capex = t.f("cfo"), t.f("capex")
    return None if cfo is None or capex is None else cfo - capex


def fcf_assets(v: FundamentalView) -> Num:  # rule: F4
    if v.ttm is None:
        return None
    return _div(fcf(v.ttm), _avg(v.ttm_prev_balance.get("total_assets"), v.ttm.b("total_assets")))


def cfo_to_ni(p: StrategyParams, v: FundamentalView) -> Num:
    if v.ttm is None:
        return None
    ni = v.ttm.f("net_income")
    if ni is None or ni <= 0:
        return None
    r = _div(v.ttm.f("cfo"), ni)
    return None if r is None else min(r, p.factors.F4.cfo_to_ni_cap)


def fcf_margin(v: FundamentalView) -> Num:
    return None if v.ttm is None else _div(fcf(v.ttm), v.ttm.f("revenue"))


# ---------------------------------------------------------------- F5-F7, EV


def market_cap(price: Num, v: FundamentalView) -> Num:
    if price is None or v.shares_outstanding is None:
        return None
    return price * v.shares_outstanding


def enterprise_value(price: Num, v: FundamentalView) -> Num:
    cap = market_cap(price, v)
    if cap is None or v.ttm is None:
        return None
    bal = v.ttm.balance
    debt, cash = total_debt(bal), cash_like(bal)
    if debt is None or cash is None:
        return None
    return cap + debt + bal.get("minority_interest", 0.0) + bal.get("preferred_equity", 0.0) - cash


def fcf_yield(price: Num, v: FundamentalView) -> Num:  # rule: F5
    ev = enterprise_value(price, v)
    return None if ev is None or ev <= 0 else _div(fcf(v.ttm), ev)


def ebit_yield(price: Num, v: FundamentalView) -> Num:  # rule: F6
    ev = enterprise_value(price, v)
    if ev is None or ev <= 0 or v.ttm is None:
        return None
    return _div(v.ttm.f("operating_income"), ev)


def shareholder_yield(price: Num, v: FundamentalView) -> Num:  # rule: F7
    """(dividends + buybacks - issuance)_TTM / market cap. A missing component counts
    as 0 only if at least one of the three is reported."""
    if v.ttm is None:
        return None
    parts = [v.ttm.f(k) for k in ("dividends_paid", "share_repurchases", "share_issuance")]
    if all(x is None for x in parts):
        return None
    d, r, i = (x or 0.0 for x in parts)
    return _div(d + r - i, market_cap(price, v))


# ---------------------------------------------------------------- F8 Piotroski


def piotroski(p: StrategyParams, v: FundamentalView) -> Num:  # rule: F8
    fys = v.fiscal_years
    if len(fys) < 2:
        return None
    y0, y1 = fys[-1], fys[-2]
    ym2 = fys[-3] if len(fys) >= 3 else None

    def avg_assets(cur: Period, prev: Period | None) -> Num:
        return _avg(prev.b("total_assets") if prev else None, cur.b("total_assets"))

    a0, a1 = avg_assets(y0, y1), avg_assets(y1, ym2)
    roa0, roa1 = _div(y0.f("net_income"), a0), _div(y1.f("net_income"), a1)

    def gt(a: Num, b: Num) -> bool | None:
        return None if a is None or b is None else a > b

    def gm(y: Period) -> Num:
        r, c = y.f("revenue"), y.f("cost_of_revenue")
        return None if r is None or c is None else _div(r - c, r)

    ltd0, ltd1 = long_term_debt(y0.balance), long_term_debt(y1.balance)
    if ltd0 == 0 and ltd1 == 0:
        c5: bool | None = True
    else:
        lev0, lev1 = _div(ltd0, a0), _div(ltd1, a1)
        c5 = None if lev0 is None or lev1 is None else lev0 < lev1
    cr0 = _div(y0.b("current_assets"), y0.b("current_liabilities"))
    cr1 = _div(y1.b("current_assets"), y1.b("current_liabilities"))
    sh0, sh1 = y0.b("shares_outstanding"), y1.b("shares_outstanding")
    conds: list[bool | None] = [
        gt(roa0, 0.0),
        gt(y0.f("cfo"), 0.0),
        gt(roa0, roa1),
        gt(_div(y0.f("cfo"), a0), roa0),
        c5,
        gt(cr0, cr1),
        None if sh0 is None or sh1 is None else sh0 <= sh1,
        gt(gm(y0), gm(y1)),
        gt(_div(y0.f("revenue"), a0), _div(y1.f("revenue"), a1)),
    ]
    known = [c for c in conds if c is not None]
    if len(known) < p.factors.F8.min_computable_conditions:
        return None
    met = sum(1 for c in known if c)
    return float(met if len(known) == 9 else math.floor(9 * met / len(known)))


# ---------------------------------------------------------------- F9, F10


def accruals(v: FundamentalView) -> Num:  # rule: F9
    if v.ttm is None:
        return None
    ni, cfo = v.ttm.f("net_income"), v.ttm.f("cfo")
    if ni is None or cfo is None:
        return None
    return _div(ni - cfo, _avg(v.ttm_prev_balance.get("total_assets"), v.ttm.b("total_assets")))


def interest_near_zero(p: StrategyParams, interest: Num, revenue: Num) -> bool:
    if interest is None or revenue is None or revenue <= 0:
        return False
    return abs(interest) <= p.universe.G4.interest_near_zero_pct_of_revenue * revenue


def interest_ttm(v: FundamentalView) -> Num:  # rule: F10, G4 (ADR-0004 §3)
    """Interest expense TTM; if not reported, interest paid from the cash-flow statement."""
    if v.ttm is None:
        return None
    ie = v.ttm.f("interest_expense")
    return ie if ie is not None else v.ttm.f("interest_paid")


def coverage(p: StrategyParams, v: FundamentalView) -> Num:  # rule: F10
    if v.ttm is None:
        return None
    cap = p.factors.F10.coverage_cap
    ebit, intr, rev = v.ttm.f("operating_income"), interest_ttm(v), v.ttm.f("revenue")
    if ebit is None:
        return None
    if interest_near_zero(p, intr, rev):
        return cap
    r = _div(ebit, intr)
    return None if r is None else min(r, cap)


# ---------------------------------------------------------------- Beneish


def beneish(p: StrategyParams, v: FundamentalView) -> Num:  # rule: Beneish (STRATEGY §4.3)
    fys = v.fiscal_years
    if len(fys) < 2:
        return None
    y0, y1 = fys[-1], fys[-2]

    def ratio(a: Num, b: Num) -> Num:
        return _div(a, b)

    def gm(y: Period) -> Num:
        r, c = y.f("revenue"), y.f("cost_of_revenue")
        return None if r is None or c is None else _div(r - c, r)

    def aq(y: Period) -> Num:
        ca, ppe, ta = y.b("current_assets"), y.b("ppe_net"), y.b("total_assets")
        if ca is None or ppe is None or ta is None:
            return None
        r = _div(ca + ppe + y.balance.get("short_term_investments", 0.0), ta)
        return None if r is None else 1 - r

    def dep(y: Period) -> Num:
        d, ppe = y.f("depreciation"), y.b("ppe_net")
        return None if d is None or ppe is None else _div(d, d + ppe)

    def lev(y: Period) -> Num:
        cl, ltd, ta = y.b("current_liabilities"), long_term_debt(y.balance), y.b("total_assets")
        return None if cl is None or ltd is None else _div(cl + ltd, ta)

    ico, cfo0 = y0.f("income_continuing_ops"), y0.f("cfo")
    idx: dict[str, Num] = {
        "DSRI": ratio(
            _div(y0.b("receivables"), y0.f("revenue")), _div(y1.b("receivables"), y1.f("revenue"))
        ),
        "GMI": ratio(gm(y1), gm(y0)),
        "AQI": ratio(aq(y0), aq(y1)),
        "SGI": ratio(y0.f("revenue"), y1.f("revenue")),
        "DEPI": ratio(dep(y1), dep(y0)),
        "SGAI": ratio(
            _div(y0.f("sga_expense"), y0.f("revenue")), _div(y1.f("sga_expense"), y1.f("revenue"))
        ),
        "TATA": None if ico is None or cfo0 is None else _div(ico - cfo0, y0.b("total_assets")),
        "LVGI": ratio(lev(y0), lev(y1)),
    }
    if any(x is None for x in idx.values()):
        return None
    b = p.scores.beneish
    coef = b.coefficients.model_dump()
    return b.intercept + sum(coef[k] * (idx[k] or 0.0) for k in idx)


def beneish_penalty(p: StrategyParams, m: Num) -> float:
    b = p.scores.beneish
    if m is None:
        return 0.0
    if m >= b.alert_threshold:
        return float(b.penalty_alert)
    if m >= b.grey_lower:
        return float(b.penalty_grey)
    return 0.0


# ---------------------------------------------------------------- G4, G6 inputs


def net_debt_to_ebitda(v: FundamentalView) -> Num:
    if v.ttm is None:
        return None
    debt, cash = total_debt(v.ttm.balance), cash_like(v.ttm.balance)
    ebit, da = v.ttm.f("operating_income"), v.ttm.f("depreciation")
    if debt is None or cash is None or ebit is None or da is None:
        return None
    nd = debt - cash
    if nd <= 0:
        return nd  # net cash: G4 passes regardless of EBITDA
    return _div(nd, ebit + da) if ebit + da > 0 else math.inf


def diluted_shares_cagr(v: FundamentalView, years: int = 3) -> Num:
    """CAGR of FY diluted weighted shares over ``years`` (G6)."""
    ends = sorted(v.diluted_shares_fy)
    if len(ends) < years + 1:
        return None
    a, b = v.diluted_shares_fy[ends[-1 - years]], v.diluted_shares_fy[ends[-1]]
    if a <= 0 or b <= 0:
        return None
    return (b / a) ** (1 / years) - 1


def raw_metrics(p: StrategyParams, v: FundamentalView, price: Num) -> dict[str, Num]:
    """All raw fundamental inputs of the conviction blocks and eligibility rules."""
    return {
        "roic_ttm": roic_ttm(p, v),
        "roic_5y_mean": roic_fy_mean(p, v),
        "gp_assets": gp_assets(v.ttm, v.ttm_prev_balance),
        "delta_gp_assets": delta_gp_assets(v),
        "om_ttm": om_ttm(v),
        "om_std_5y": om_std_fy(p, v),
        "fcf_assets": fcf_assets(v),
        "cfo_to_ni": cfo_to_ni(p, v),
        "fcf_margin": fcf_margin(v),
        "F5": fcf_yield(price, v),
        "F6": ebit_yield(price, v),
        "F7": shareholder_yield(price, v),
        "F8": piotroski(p, v),
        "F9": accruals(v),
        "F10": coverage(p, v),
        "beneish_m": beneish(p, v),
        "net_debt_to_ebitda": net_debt_to_ebitda(v),
        "total_debt": total_debt(v.ttm.balance) if v.ttm else None,  # dq (ADR-0004 §5)
        "interest_reported": None if v.ttm is None else float(interest_ttm(v) is not None),
        "diluted_shares_cagr_3y": diluted_shares_cagr(v),
        "ebit_ttm": v.ttm.f("operating_income") if v.ttm else None,
        "cfo_ttm": v.ttm.f("cfo") if v.ttm else None,
        "market_cap": market_cap(price, v),
    }
