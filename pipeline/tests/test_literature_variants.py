"""Literature variants of the ablation (ADR-0009 A1-A3, ADR-0017 A5-A8). Synthetic data."""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest

from radar.backtest.models import LITERATURE, MODELS, model
from radar.config import load_settings, load_strategy_params
from radar.features.fundamentals import FundamentalView, Period
from radar.features.literature import (
    abr,
    cop_assets,
    droe,
    info_discreteness,
    monthly_factors,
    monthly_returns,
    residual_momentum,
    sue,
)
from radar.normalize.earnings import EarningsEvent
from radar.scoring import LITERATURE_VARIANTS, compute_scores
from radar.strategy.params import StrategyParams
from radar.weekly import LIVE, literature_metrics, market_closes


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


def _view(
    flows: dict[str, float], bal: dict[str, float], prev: dict[str, float]
) -> FundamentalView:
    return FundamentalView(
        as_of=date(2020, 1, 1), ttm=Period(end=date(2019, 12, 31), flows=flows, balance=bal),
        ttm_prev_balance=prev, ttm_3y=None, ttm_3y_prev_balance={}, fiscal_years=[],
        last_filing=None, shares_outstanding=None,
    )  # fmt: skip


# ---------------------------------------------------------------- A3


def test_a3_cop_adds_back_da_and_rd_and_working_capital() -> None:
    flows = {"operating_income": 100.0, "depreciation": 20.0, "research_development": 10.0}
    bal = {"total_assets": 1100.0, "receivables": 60.0, "inventory": 40.0, "accounts_payable": 35.0,
           "accrued_liabilities": 12.0, "deferred_revenue_current": 8.0}  # fmt: skip
    prev = {"total_assets": 900.0, "receivables": 50.0, "inventory": 45.0, "accounts_payable": 30.0,
            "accrued_liabilities": 10.0, "deferred_revenue_current": 8.0}  # fmt: skip
    # 130 - 10 (receivables up) + 5 (inventory down) + 5 (payables) + 2 (accrued) + 0
    assert cop_assets(_view(flows, bal, prev)) == pytest.approx(132.0 / 1000.0)


def test_a3_missing_changes_and_rd_count_as_zero() -> None:  # ADR-0017, question 1
    flows = {"operating_income": 100.0, "depreciation": 20.0}
    bal = {"total_assets": 1000.0, "receivables": 70.0, "prepaid_expenses": 5.0}
    prev = {"total_assets": 1000.0, "receivables": 50.0}  # prepaid of last year unknown
    assert cop_assets(_view(flows, bal, prev)) == pytest.approx((120.0 - 20.0) / 1000.0)


def test_a3_needs_ebit_and_depreciation() -> None:
    assert cop_assets(_view({"operating_income": 100.0}, {"total_assets": 1.0}, {})) is None


# ---------------------------------------------------------------- A6


def _quarters(start: date, n: int) -> list[date]:
    return [start + timedelta(days=91 * i) for i in range(n)]


def test_a6_droe_is_change_on_lagged_equity() -> None:
    ends = _quarters(date(2018, 3, 31), 6)
    ni = dict(zip(ends, [10.0, 10.0, 10.0, 10.0, 12.0, 15.0], strict=True))
    eq = dict(zip(ends, [100.0, 100.0, 100.0, 100.0, 120.0, 100.0], strict=True))
    t = ends[-1] + timedelta(days=40)
    # last: 15 / equity of the previous quarter (120) - year-ago 10 / 100
    assert droe(ni, eq, t) == pytest.approx(15 / 120 - 10 / 100)


def test_a6_droe_na_when_stale_negative_equity_or_no_year_ago() -> None:
    ends = _quarters(date(2018, 3, 31), 6)
    ni = dict.fromkeys(ends, 10.0)
    eq = dict.fromkeys(ends, 100.0)
    assert droe(ni, eq, ends[-1] + timedelta(days=200)) is None  # older than 183 days
    assert droe(ni, eq | {ends[4]: -5.0}, ends[-1] + timedelta(days=30)) is None  # lagged
    assert droe({ends[-1]: 1.0}, eq, ends[-1] + timedelta(days=30)) is None


# ---------------------------------------------------------------- A5


def _sessions(n: int, start: date = date(2021, 1, 4)) -> list[date]:
    return [d.date() for d in pd.bdate_range(start, periods=n)]


def test_a5_abr_window_and_timing() -> None:
    days = _sessions(30)
    px = np.full(30, 100.0)
    px[10:] = 110.0  # +10 % on session 10, market flat
    mkt = dict.fromkeys(days, 400.0)
    bmo = [EarningsEvent("X", days[10], "bmo", "8k")]
    amc = [EarningsEvent("X", days[9], "amc", "8k")]  # day 0 = session 10 too
    late = [EarningsEvent("X", days[14], "bmo", "8k")]  # reaction outside [-2, +1]
    assert abr(days, px, mkt, bmo, days[20]) == pytest.approx(0.10)
    assert abr(days, px, mkt, amc, days[20]) == pytest.approx(0.10)
    assert abr(days, px, mkt, late, days[20]) == pytest.approx(0.0)


def test_a5_abr_subtracts_market_and_waits_for_day_plus_one() -> None:
    days = _sessions(30)
    px = np.full(30, 100.0)
    px[10:] = 110.0
    mkt = {d: (400.0 if i < 10 else 404.0) for i, d in enumerate(days)}  # market +1 % that day
    old, new = EarningsEvent("X", days[5], "bmo", "8k"), EarningsEvent("X", days[10], "bmo", "8k")
    assert abr(days, px, mkt, [new], days[20]) == pytest.approx(0.09)
    # at day 0 the window is not closed: the previous announcement is used
    assert abr(days, px, mkt, [old, new], days[10]) == pytest.approx(0.0)
    assert abr(days, px, mkt, [old], days[5] + timedelta(days=200)) is None  # stale
    assert abr(days, px, mkt, [EarningsEvent("X", days[1], "bmo", "8k")], days[20]) is None


# ---------------------------------------------------------------- A8


def test_a8_id_sign_and_continuity() -> None:
    up = 100.0 * np.cumprod(np.full(300, 1.001))
    assert info_discreteness(up, 21, 252) == pytest.approx(-1.0)  # every day up: continuous
    jump = np.full(300, 100.0)
    jump[150:] = 130.0  # one up day among 231: zero days only count in the denominator
    assert info_discreteness(jump, 21, 252) == pytest.approx(-1 / 231)
    assert info_discreteness(up[:200], 21, 252) is None


# ---------------------------------------------------------------- A1


def test_a1_monthly_returns_and_factors() -> None:
    d = [date(2020, 1, 31), date(2020, 2, 28), date(2020, 3, 31), date(2020, 4, 15)]
    r = monthly_returns(d, [100.0, 110.0, 99.0, 50.0], before=date(2020, 4, 20))
    assert r == {date(2020, 2, 1): pytest.approx(0.10), date(2020, 3, 1): pytest.approx(-0.10)}
    f = monthly_factors([(date(2020, 1, 2), 0.01, 0.0, 0.0, 0.0),
                         (date(2020, 1, 3), 0.01, 0.0, 0.0, 0.0)])  # fmt: skip
    assert f[date(2020, 1, 1)][0] == pytest.approx(0.0201)


def test_a1_residual_momentum_positive_with_positive_recent_residuals() -> None:
    rng = np.random.default_rng(1)
    months = [date(2015 + i // 12, i % 12 + 1, 1) for i in range(40)]
    fac = {m: (float(rng.normal(0.01, 0.04)), float(rng.normal(0, 0.02)),
               float(rng.normal(0, 0.02)), 0.001) for m in months}  # fmt: skip
    noise = rng.normal(0, 0.01, 40)
    noise[-12:-1] += 0.02  # months t-12 .. t-2 beat the factor model
    stock = {m: 0.001 + 1.1 * fac[m][0] + float(noise[i]) for i, m in enumerate(months)}
    assert (residual_momentum(stock, fac) or 0.0) > 2.0
    assert residual_momentum(dict(list(stock.items())[:20]), fac) is None  # < 24 months


# ---------------------------------------------------------------- scores


def _universe(n: int = 40) -> tuple[dict[str, dict[str, float | None]], dict[str, str]]:
    rng = np.random.default_rng(7)
    keys = ("roic_ttm", "roic_5y_mean", "gp_assets", "delta_gp_assets", "om_ttm", "om_std_5y",
            "fcf_assets", "cfo_to_ni", "fcf_margin", "F5", "F6", "F7", "F8", "F9", "F10", "F11",
            "F12", "beta", "r2", "ma_state", "resid_mom", "sue", "abr", "droe", "cop_assets",
            "id")  # fmt: skip
    raw: dict[str, dict[str, float | None]] = {
        f"S{i}": {k: float(rng.normal()) for k in keys} for i in range(n)
    }
    return raw, {s: ("A" if i % 2 else "B") for i, s in enumerate(raw)}


def _conv(p: StrategyParams, raw: dict[str, dict[str, float | None]], sec: dict[str, str],
          lit: str | None) -> dict[str, float | None]:  # fmt: skip
    return {r.symbol: r.conviction for r in compute_scores(p, raw, sec, lit)}


def test_live_score_ignores_literature_metrics(p: StrategyParams) -> None:
    raw, sec = _universe()
    base = _conv(p, raw, sec, None)
    for s in raw:
        for k in ("resid_mom", "sue", "abr", "droe", "cop_assets", "id"):
            raw[s][k] = -raw[s][k]  # type: ignore[operator]
    assert _conv(p, raw, sec, None) == base


@pytest.mark.parametrize(("lit", "used", "unused"), [
    ("A1", "resid_mom", "F11"), ("A2", "sue", "droe"), ("A5", "abr", "sue"),
    ("A6", "droe", "abr"), ("A3", "cop_assets", "gp_assets"), ("A3", "cop_assets", "F9"),
    ("A7", "roic_ttm", "om_ttm"), ("A8", "id", "r2"),
])  # fmt: skip
def test_variant_uses_its_measure_and_drops_the_replaced_one(
    p: StrategyParams, lit: str, used: str, unused: str
) -> None:
    raw, sec = _universe()
    base = _conv(p, raw, sec, lit)
    flipped = {s: {**v, unused: -(v[unused] or 0.0)} for s, v in raw.items()}
    assert _conv(p, flipped, sec, lit) == base  # the replaced input no longer matters
    moved = {s: {**v, used: -(v[used] or 0.0)} for s, v in raw.items()}
    assert _conv(p, moved, sec, lit) != base


def test_a8_low_id_scores_higher(p: StrategyParams) -> None:
    raw, sec = _universe()
    for v in raw.values():
        v.update(beta=0.0, ma_state=0.0, r2=0.0)
    raw["S0"]["id"], raw["S1"]["id"] = -0.5, 0.5
    z = {r.symbol: r.z["trend"] for r in compute_scores(p, raw, sec, "A8")}
    assert (z["S0"] or 0.0) > (z["S1"] or 0.0)


def test_unknown_variant_rejected(p: StrategyParams) -> None:
    raw, sec = _universe()
    with pytest.raises(ValueError, match="A4"):
        compute_scores(p, raw, sec, "A4")  # withdrawn by ADR-0017 §3


# ---------------------------------------------------------------- models and wiring


def test_models_register_each_variant_once() -> None:
    assert [m.removeprefix("M6-") for m in LITERATURE] == list(LITERATURE_VARIANTS)
    assert set(LITERATURE) <= set(MODELS)
    for m in LITERATURE:
        v = model(m).variant
        assert v.literature == m.removeprefix("M6-")
        assert not v.fixed_regime  # only the score changes
        assert not v.skip_setup
        assert not v.market_open
    assert LIVE.literature is None
    with pytest.raises(ValueError, match="modelo desconocido"):
        model("M6-A4")


def test_literature_metrics_from_prices(p: StrategyParams) -> None:
    days = _sessions(300)
    px = 100.0 * np.cumprod(np.full(300, 1.001))
    d = pd.DataFrame({"date": days, "tr_close": px})
    mkt = market_closes(d)
    assert literature_metrics(p, "A8", days[-1], d, None, (), mkt, None)["id"] == pytest.approx(-1)
    ev = [EarningsEvent("X", days[-20], "bmo", "8k")]
    assert literature_metrics(p, "A5", days[-1], d, None, ev, mkt, None)["abr"] == pytest.approx(0)
    assert literature_metrics(p, "A2", days[-1], d, None, (), mkt, None) == {"sue": None}
    with pytest.raises(ValueError, match="Fama-French"):
        literature_metrics(p, "A1", days[-1], d, None, (), mkt, None)


def test_a2_sue_matches_context_definition() -> None:
    ends = _quarters(date(2017, 3, 31), 12)
    eps = {e: 1.0 + 0.1 * i for i, e in enumerate(ends)}
    eps[ends[-1]] = 3.0
    from radar.context import sue as context_sue

    assert sue(eps) == context_sue(eps)
