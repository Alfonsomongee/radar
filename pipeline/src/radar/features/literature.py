"""Raw measures of the literature variants of the ablation (ADR-0009 A1-A3, ADR-0017 A5-A8).

None of these enters the live strategy: they only feed the ``M6-A*`` models of the backtest
(``radar.backtest.models``). Pure functions: no network, no disk, no clock; every input is
already restricted to what was known at ``t``. Missing inputs give ``None`` (N/A, rule N8),
except where an ADR fixes otherwise (A3 working-capital changes, ADR-0017 question 1).
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Mapping, Sequence
from datetime import date

import numpy as np
import numpy.typing as npt

from radar.features.fundamentals import FundamentalView, Num, _avg, _div  # pyright: ignore[reportPrivateUsage]
from radar.normalize.earnings import EarningsEvent

STALE_DAYS = 183  # ADR-0017 A5/A6: earnings information older than ~6 months is N/A
YEAR_AGO = (350, 380)  # days between a fiscal quarter and the same quarter a year before
PREV_QUARTER = (80, 120)  # days between consecutive fiscal quarter ends (52/53-week years)


# ---------------------------------------------------------------- A3 (ADR-0009, ADR-0017 §2)

# Working-capital pieces of cash-based operating profitability and their sign (Ball, Gerakos,
# Linnainmaa and Nikolaev, 2016, as replicated by Hou, Xue and Zhang, Appendix A.4.18).
COP_CHANGES: tuple[tuple[str, float], ...] = (
    ("receivables", -1.0),
    ("inventory", -1.0),
    ("prepaid_expenses", -1.0),
    ("deferred_revenue_current", 1.0),
    ("deferred_revenue_noncurrent", 1.0),
    ("accounts_payable", 1.0),
    ("accrued_liabilities", 1.0),
)


def cop_assets(v: FundamentalView) -> Num:  # rule: A3
    """Cash-based operating profitability TTM / AvgAssets.

    Base = EBIT + depreciation and amortisation + R&D (0 if not reported): the Compustat
    construction REVT - COGS - (XSGA - XRD) of the source, where COGS and XSGA exclude D&A and
    XSGA includes R&D (ADR-0017 §2; SG&A has its standard tag in only about half the universe).
    Annual balance changes (latest balance vs four quarters before); a change that cannot be
    computed counts as 0, as in the source (ADR-0017, question 1)."""
    t = v.ttm
    if t is None:
        return None
    ebit, da = t.f("operating_income"), t.f("depreciation")
    if ebit is None or da is None:
        return None
    base = ebit + da + (t.f("research_development") or 0.0)
    now, prev = t.balance, v.ttm_prev_balance
    for name, sign in COP_CHANGES:
        a, b = now.get(name), prev.get(name)
        if a is not None and b is not None:
            base += sign * (a - b)
    return _div(base, _avg(prev.get("total_assets"), t.b("total_assets")))


# ---------------------------------------------------------------- A2 (ADR-0009)


def sue(eps: Mapping[date, float], quarters: int = 8, min_quarters: int = 6) -> float | None:
    """ADR-0009 A2: (EPS_q - EPS_q-4) / sd(EPS_q - EPS_q-4) over the last ``quarters``
    seasonal differences (at least ``min_quarters``). Same definition as the context measure
    (``radar.context.sue``), which this delegates to."""
    from radar.context import sue as context_sue

    return context_sue(eps, quarters, min_quarters)


# ---------------------------------------------------------------- A6 (ADR-0017)


def _match(target: date, ends: Sequence[date], rng: tuple[int, int]) -> date | None:
    """Latest of ``ends`` that lies between ``rng`` days before ``target``."""
    hits = [e for e in ends if rng[0] <= (target - e).days <= rng[1]]
    return hits[-1] if hits else None


def droe(
    net_income_q: Mapping[date, float], equity: Mapping[date, float], t: date
) -> float | None:  # rule: A6
    """ADR-0017 A6: Roe_q - Roe_q-4, Roe_q = quarterly net income / book equity at the end of
    the previous fiscal quarter. N/A when the latest quarter ended more than 183 days before
    ``t``, without the year-ago quarter, or when either lagged equity is <= 0."""
    ends = sorted(e for e in net_income_q if e <= t)
    if not ends or (t - ends[-1]).days > STALE_DAYS:
        return None
    eq_ends = sorted(equity)

    def roe(e: date) -> float | None:
        lag = _match(e, eq_ends, PREV_QUARTER)
        if lag is None or equity[lag] <= 0:
            return None
        return net_income_q[e] / equity[lag]

    last = ends[-1]
    ago = _match(last, ends, YEAR_AGO)
    if ago is None:
        return None
    a, b = roe(last), roe(ago)
    return None if a is None or b is None else a - b


# ---------------------------------------------------------------- A5 (ADR-0017)


def abr(
    dates: Sequence[date],
    tr_close: npt.ArrayLike,
    market: Mapping[date, float],
    events: Sequence[EarningsEvent],
    t: date,
    window: tuple[int, int] = (-2, 1),
) -> float | None:  # rule: A5
    """ADR-0017 A5: sum over days d in [-2, +1] of (r_d - r_market,d), simple daily total
    returns around the latest quarterly announcement known at ``t``.

    Day 0 is the announcement session for ``bmo``/``dmh``/``unknown`` and the next session for
    ``amc``. The measure exists from the session after day +1 (it must be <= ``t``). The age
    limit (183 days) is counted from the announcement date: the 8-K does not state the fiscal
    quarter (ADR-0017 A5, operational detail). ``market``: SPY total-return close by date."""
    px = np.asarray(tr_close, dtype=float)
    if len(dates) != len(px) or not len(dates):
        return None
    for ev in sorted(events, key=lambda e: e.report_date, reverse=True):
        if ev.report_date > t:
            continue
        if (t - ev.report_date).days > STALE_DAYS:
            return None
        i0 = next((i for i, d in enumerate(dates) if (d > ev.report_date if ev.timing == "amc"
                                                      else d >= ev.report_date)), None)  # fmt: skip
        if i0 is None:
            continue  # announced after the last session of the series
        lo, hi = i0 + window[0], i0 + window[1]
        if hi >= len(dates) or dates[hi] > t:
            continue  # day +1 not closed yet at t: the previous announcement counts
        if lo - 1 < 0:
            return None
        total = 0.0
        for i in range(lo, hi + 1):
            d, d_prev = dates[i], dates[i - 1]
            m, m_prev = market.get(d), market.get(d_prev)
            if m is None or m_prev is None or m_prev <= 0 or px[i - 1] <= 0:
                return None
            r = px[i] / px[i - 1] - 1.0
            if not math.isfinite(r):
                return None
            total += r - (m / m_prev - 1.0)
        return total
    return None


# ---------------------------------------------------------------- A8 (ADR-0017)


def info_discreteness(tr_close: npt.ArrayLike, skip: int, lookback: int) -> float | None:
    """ADR-0017 A8 (Da, Gurun and Warachka, 2014): ID = sgn(PRET) * (%negative days -
    %positive days), with PRET and the daily returns over the window of F11
    (P_{t-skip} / P_{t-lookback} - 1). Zero-return days count in the denominator only."""
    p = np.asarray(tr_close, dtype=float)
    if len(p) <= lookback:
        return None
    seg = p[len(p) - 1 - lookback : len(p) - skip]
    if not np.all(np.isfinite(seg)) or np.any(seg <= 0):
        return None
    r = seg[1:] / seg[:-1] - 1.0
    if not r.size:
        return None
    pret = float(seg[-1] / seg[0] - 1.0)
    neg, pos = float(np.mean(r < 0)), float(np.mean(r > 0))
    return float(np.sign(pret)) * (neg - pos)


# ---------------------------------------------------------------- A1 (ADR-0009)


def monthly_returns(dates: Sequence[date], close: npt.ArrayLike, before: date) -> dict[date, float]:
    """Simple returns of the complete calendar months before the month of ``before``, keyed
    by the first day of each month (from consecutive month-end closes)."""
    px = np.asarray(close, dtype=float)
    last: dict[date, float] = {}
    for d, c in zip(dates, px, strict=True):
        m = date(d.year, d.month, 1)
        if m >= date(before.year, before.month, 1):
            break
        if math.isfinite(c) and c > 0:
            last[m] = float(c)
    ms = sorted(last)
    return {b: last[b] / last[a] - 1.0 for a, b in itertools.pairwise(ms)
            if (b.year * 12 + b.month) - (a.year * 12 + a.month) == 1}  # fmt: skip


def residual_momentum(
    stock: Mapping[date, float],
    factors: Mapping[date, tuple[float, float, float, float]],
    window: int = 36,
    min_obs: int = 24,
    first: int = 12,
    last: int = 2,
) -> float | None:  # rule: A1
    """ADR-0009 A1 (Blitz, Huij and Martens, 2011): OLS of the monthly excess return on the
    three Fama-French factors over the last ``window`` complete months (at least ``min_obs``);
    the residuals of months t-``first`` .. t-``last`` (t-1 = the latest complete month, skipped)
    are summed and divided by their standard deviation. ``factors``: month -> (mkt_rf, smb,
    hml, rf)."""
    months = sorted(m for m in stock if m in factors)[-window:]
    if len(months) < min_obs:
        return None
    y = np.array([stock[m] - factors[m][3] for m in months])
    x = np.array([[1.0, *factors[m][:3]] for m in months])
    coef, *_ = np.linalg.lstsq(x, y, rcond=None)
    res = y - x @ coef
    latest = months[-1]
    idx = {m: i for i, m in enumerate(months)}

    def back(k: int) -> date:  # month k months before the latest complete month (t-1)
        n = latest.year * 12 + (latest.month - 1) - (k - 1)
        return date(n // 12, n % 12 + 1, 1)

    sel = [res[idx[m]] for k in range(first, last - 1, -1) if (m := back(k)) in idx]
    if len(sel) < first - last + 1:
        return None
    sd = float(np.std(sel, ddof=1))
    return float(np.sum(sel)) / sd if sd > 0 else None


def monthly_factors(
    daily: Sequence[tuple[date, float, float, float, float]],
) -> dict[date, tuple[float, float, float, float]]:
    """Daily (date, mkt_rf, smb, hml, rf) of the French library compounded to calendar months:
    prod(1 + f) - 1 per factor and month, keyed by the first day of the month."""
    acc: dict[date, list[float]] = {}
    for d, *f in daily:
        m = date(d.year, d.month, 1)
        a = acc.setdefault(m, [1.0, 1.0, 1.0, 1.0])
        for i, x in enumerate(f):
            if math.isfinite(x):
                a[i] *= 1.0 + x
    return {m: (a[0] - 1.0, a[1] - 1.0, a[2] - 1.0, a[3] - 1.0) for m, a in sorted(acc.items())}
