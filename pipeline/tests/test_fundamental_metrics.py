from __future__ import annotations

from datetime import date

import pytest

from radar.config import load_settings, load_strategy_params
from radar.features.fundamentals import (
    FundamentalView,
    Period,
    accruals,
    beneish,
    beneish_penalty,
    coverage,
    diluted_shares_cagr,
    enterprise_value,
    fcf_yield,
    interest_ttm,
    piotroski,
    roic,
    shareholder_yield,
    total_debt,
)
from radar.strategy.params import StrategyParams


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


def _fy(end: int, flows: dict[str, float], bal: dict[str, float]) -> Period:
    return Period(end=date(end, 12, 31), flows=flows, balance=bal)


def _view(fys: list[Period], ttm: Period | None = None, **kw: object) -> FundamentalView:
    return FundamentalView(
        as_of=date(2026, 3, 1),
        ttm=ttm,
        ttm_prev_balance=kw.get("prev", {}),  # type: ignore[arg-type]
        ttm_3y=None,
        ttm_3y_prev_balance={},
        fiscal_years=fys,
        last_filing=date(2026, 2, 20),
        shares_outstanding=kw.get("shares", 100.0),  # type: ignore[arg-type]
        diluted_shares_fy=kw.get("diluted", {}),  # type: ignore[arg-type]
    )


def test_f1_roic_tax_bounds_and_negative_capital(p: StrategyParams) -> None:
    # t = 30/100 = 30 % -> NOPAT = 70; IC avg = (400 + 600)/2 = 500 -> 14 %
    assert roic(p, 100, 100, 30, 400, 600) == pytest.approx(0.14)
    # tax rate 50 % is capped at 35 %
    assert roic(p, 100, 100, 50, 500, 500) == pytest.approx(0.13)
    # pre-tax <= 0 -> 21 %
    assert roic(p, 100, -5, 0, None, 790) == pytest.approx(0.1)
    # average IC <= 0 -> +-100 %
    assert roic(p, 10, 10, 2, -50, -10) == 1.0
    assert roic(p, -10, -10, 0, -50, -10) == -1.0
    # bounded to [-100 %, 100 %]
    assert roic(p, 1000, 1000, 0, 10, 10) == 1.0


def test_total_debt_variants() -> None:
    assert total_debt({"long_term_debt_total": 100, "commercial_paper": 5}) == 105
    assert total_debt({"debt_current": 7, "long_term_debt_noncurrent": 90}) == 97
    assert (
        total_debt(
            {"long_term_debt_current": 3, "commercial_paper": 2, "long_term_debt_noncurrent": 50}
        )
        == 55
    )
    assert total_debt({"total_assets": 1}) is None


def _piotroski_years(shares1: float = 100.0) -> list[Period]:
    y1 = _fy(
        2024,
        {"net_income": 8, "cfo": 9, "revenue": 100, "cost_of_revenue": 60},
        {"total_assets": 100, "long_term_debt_noncurrent": 30, "current_assets": 40,
         "current_liabilities": 30, "shares_outstanding": shares1},
    )  # fmt: skip
    y0 = _fy(
        2025,
        {"net_income": 12, "cfo": 15, "revenue": 120, "cost_of_revenue": 66},
        {"total_assets": 100, "long_term_debt_noncurrent": 20, "current_assets": 45,
         "current_liabilities": 30, "shares_outstanding": 100.0},
    )  # fmt: skip
    return [y1, y0]


def test_f8_piotroski_all_nine(p: StrategyParams) -> None:
    assert piotroski(p, _view(_piotroski_years())) == 9.0


def test_f8_piotroski_scaled_down_with_missing_conditions(p: StrategyParams) -> None:
    years = _piotroski_years()
    # remove current assets/liabilities and gross margin inputs -> 7 computable
    for y in years:
        y.balance.pop("current_assets")
        y.flows.pop("cost_of_revenue")
    # 6 of 7 met (shares grew is false? no: equal -> met). Make one fail: more shares
    years[1].balance["shares_outstanding"] = 120.0
    assert piotroski(p, _view(years)) == float(9 * 6 // 7)  # floor(7.71) = 7
    years[1].flows.pop("cfo")  # 4 computable left -> N/A
    assert piotroski(p, _view(years)) is None


def test_f9_accruals_and_f10_coverage(p: StrategyParams) -> None:
    ttm = Period(
        end=date(2025, 12, 31),
        flows={"net_income": 10, "cfo": 14, "operating_income": 20, "interest_expense": 0.05,
               "revenue": 100},
        balance={"total_assets": 120},
    )  # fmt: skip
    v = _view([], ttm, prev={"total_assets": 80})
    assert accruals(v) == pytest.approx((10 - 14) / 100)
    assert coverage(p, v) == 50.0  # interest <= 0.1 % of revenue -> treated as ~0
    ttm.flows["interest_expense"] = 4
    assert coverage(p, v) == 5.0
    ttm.flows["interest_expense"] = 0.2
    assert coverage(p, v) == 50.0  # capped


def test_f10_interest_cascade_to_cash_flow(p: StrategyParams) -> None:  # rule: F10 (ADR-0004)
    ttm = Period(end=date(2025, 12, 31),
                 flows={"operating_income": 20, "revenue": 100, "interest_paid": 2},
                 balance={})  # fmt: skip
    v = _view([], ttm)
    assert interest_ttm(v) == 2
    assert coverage(p, v) == 10.0  # falls back to InterestPaidNet / InterestPaid
    ttm.flows["interest_expense"] = 4
    assert coverage(p, v) == 5.0  # the income statement wins when present
    ttm.flows.pop("interest_expense")
    ttm.flows.pop("interest_paid")
    assert coverage(p, v) is None  # N/A -> N8 in Safety, G4 cascade by leverage


def test_ev_and_value_yields(p: StrategyParams) -> None:
    ttm = Period(
        end=date(2025, 12, 31),
        flows={"cfo": 30, "capex": 10, "operating_income": 25, "dividends_paid": 4,
               "share_repurchases": 6, "share_issuance": 2},
        balance={"long_term_debt_total": 50, "cash_and_equivalents": 20,
                 "short_term_investments": 10, "minority_interest": 5},
    )  # fmt: skip
    v = _view([], ttm, shares=10.0)
    assert enterprise_value(10.0, v) == pytest.approx(100 + 50 + 5 - 30)
    assert fcf_yield(10.0, v) == pytest.approx(20 / 125)
    assert shareholder_yield(10.0, v) == pytest.approx(8 / 100)
    ttm.balance["cash_and_equivalents"] = 500  # EV = 100 + 50 + 5 - 510 <= 0 -> N/A
    assert fcf_yield(10.0, v) is None


def test_beneish_na_without_cost_of_revenue_and_penalty_bands(p: StrategyParams) -> None:
    def year(y: int, rev: float) -> Period:
        return _fy(
            y,
            {"revenue": rev, "sga_expense": 10, "depreciation": 5, "income_continuing_ops": 8,
             "cfo": 9},
            {"receivables": 10, "current_assets": 40, "ppe_net": 30, "total_assets": 100,
             "current_liabilities": 20, "long_term_debt_noncurrent": 10},
        )  # fmt: skip

    assert beneish(p, _view([year(2024, 100), year(2025, 110)])) is None
    assert beneish_penalty(p, None) == 0.0
    assert beneish_penalty(p, -1.78) == -8.0
    assert beneish_penalty(p, -2.0) == -3.0
    assert beneish_penalty(p, -2.22) == -3.0
    assert beneish_penalty(p, -2.5) == 0.0


def test_beneish_neutral_company_is_intercept_plus_coefficients(p: StrategyParams) -> None:
    def year(y: int) -> Period:
        return _fy(
            y,
            {"revenue": 100, "cost_of_revenue": 60, "sga_expense": 10, "depreciation": 5,
             "income_continuing_ops": 8, "cfo": 8},
            {"receivables": 10, "current_assets": 40, "ppe_net": 30, "total_assets": 100,
             "current_liabilities": 20, "long_term_debt_noncurrent": 10},
        )  # fmt: skip

    m = beneish(p, _view([year(2024), year(2025)]))
    b = p.scores.beneish
    c = b.coefficients
    expected = b.intercept + c.DSRI + c.GMI + c.AQI + c.SGI + c.DEPI + c.SGAI + c.LVGI  # TATA=0
    assert m == pytest.approx(expected)


def test_g6_diluted_share_cagr() -> None:
    v = _view([], diluted={date(2022, 12, 31): 100.0, date(2023, 12, 31): 101.0,
                           date(2024, 12, 31): 103.0, date(2025, 12, 31): 115.7625})  # fmt: skip
    assert diluted_shares_cagr(v) == pytest.approx(0.05)
