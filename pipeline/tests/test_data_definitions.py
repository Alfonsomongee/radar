"""ADR-0005 data definitions: EBIT cascade, annual carry, assumed-zero debt (DATA §5.5)."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

from radar.dq import DqReport, count_sources
from radar.features.fundamentals import FundamentalView, total_debt
from radar.normalize.fundamentals_view import build_view
from radar.normalize.xbrl import FLOW_TAGS, PointInTime, facts_frame

Facts = dict[str, list[dict[str, Any]]]
QUARTERS_2025 = [
    ("2025-01-01", "2025-03-31", "2025-05-01"),
    ("2025-04-01", "2025-06-30", "2025-08-01"),
    ("2025-07-01", "2025-09-30", "2025-11-01"),
]
PRETAX = FLOW_TAGS["pretax_income"][0]
FY_2025 = ("2025-01-01", "2025-12-31", "2026-02-15")


def _f(start: str | None, end: str, val: float, form: str, filed: str) -> dict[str, Any]:
    return {"start": start, "end": end, "val": val, "accn": f"{form}-{end}", "form": form,
            "filed": filed}  # fmt: skip


def _year(q: float, *, quarterly: bool = True) -> list[dict[str, Any]]:
    """Four quarters of ``q`` in 2025: three 10-Q quarters (if ``quarterly``) + the 10-K."""
    out = [_f(a, b, q, "10-Q", f) for a, b, f in QUARTERS_2025] if quarterly else []
    return [*out, _f(FY_2025[0], FY_2025[1], 4 * q, "10-K", FY_2025[2])]


def _bal(end: str, val: float, filed: str = "2026-02-15") -> list[dict[str, Any]]:
    return [_f(None, end, val, "10-K" if end.endswith("12-31") else "10-Q", filed)]


def _view(tags: Facts, as_of: date = date(2026, 3, 1)) -> FundamentalView:
    cf = {"facts": {"us-gaap": {t: {"units": {"USD": v}} for t, v in tags.items()}}}
    return build_view(PointInTime(facts_frame(cf, {})).as_of(as_of), as_of)


BASE: Facts = {
    "Revenues": _year(100),
    "Assets": _bal("2025-12-31", 1000),
    "StockholdersEquity": _bal("2025-12-31", 600),
    "CashAndCashEquivalentsAtCarryingValue": _bal("2025-12-31", 50),
}


# ---------------------------------------------------------------- §1 EBIT cascade


def test_ebit_from_pretax_plus_interest() -> None:
    v = _view(BASE | {PRETAX: _year(10), "InterestExpense": _year(2)})
    assert v.ttm is not None
    assert v.ttm.f("operating_income") == pytest.approx(48)
    assert v.ttm.sources["operating_income"] == "pretax_plus_interest"
    fy = v.fiscal_years[-1]
    assert fy.f("operating_income") == pytest.approx(48)
    assert fy.sources["operating_income"] == "pretax_plus_interest"


def test_ebit_from_revenue_minus_costs_and_expenses() -> None:
    v = _view(BASE | {"CostsAndExpenses": _year(70)})
    assert v.ttm is not None
    assert v.ttm.f("operating_income") == pytest.approx(120)
    assert v.ttm.sources["operating_income"] == "revenue_minus_costs"


def test_operating_income_tag_wins_and_has_no_source() -> None:
    v = _view(BASE | {"OperatingIncomeLoss": _year(25), "CostsAndExpenses": _year(70)})
    assert v.ttm is not None
    assert v.ttm.f("operating_income") == pytest.approx(100)
    assert "operating_income" not in v.ttm.sources


def test_ebit_is_na_when_interest_is_only_annual() -> None:
    """EBIT keeps requiring a 4-quarter TTM: an annual-carry interest does not feed it."""
    v = _view(BASE | {PRETAX: _year(10), "InterestExpense": _year(2, quarterly=False)})
    assert v.ttm is not None
    assert v.ttm.f("operating_income") is None
    assert v.ttm.f("interest_expense") == pytest.approx(8)
    assert v.ttm.sources["interest_expense"] == "annual_carry"


# ---------------------------------------------------------------- §2 annual carry


def test_annual_carry_of_interest_and_d_and_a() -> None:
    da = "DepreciationDepletionAndAmortization"
    v = _view(BASE | {"InterestExpense": _year(3, quarterly=False), da: _year(5, quarterly=False)})
    assert v.ttm is not None
    assert v.ttm.f("interest_expense") == pytest.approx(12)
    assert v.ttm.f("depreciation") == pytest.approx(20)
    assert v.ttm.sources == {"interest_expense": "annual_carry", "depreciation": "annual_carry"}


def test_annual_carry_not_older_than_15_months() -> None:
    """FY ending 2025-12-31 seen on 2027-06-01: 17 months, too old."""
    v = _view(BASE | {"InterestExpense": _year(3, quarterly=False)}, as_of=date(2027, 6, 1))
    assert v.ttm is not None
    assert v.ttm.f("interest_expense") is None


def test_annual_carry_never_applies_to_cfo_or_revenue() -> None:
    v = _view(BASE | {"NetCashProvidedByUsedInOperatingActivities": _year(20, quarterly=False)})
    assert v.ttm is not None
    assert v.ttm.f("cfo") is None


def test_annual_carry_of_debt_from_last_balance_with_debt() -> None:
    tags = BASE | {
        "Revenues": [*_year(100), _f("2026-01-01", "2026-03-31", 100, "10-Q", "2026-05-01")],
        "Assets": [*_bal("2025-12-31", 1000), *_bal("2026-03-31", 1010, "2026-05-01")],
        "LongTermDebt": _bal("2025-12-31", 500),
    }
    v = _view(tags, as_of=date(2026, 6, 1))
    assert v.ttm is not None
    assert v.ttm.end == date(2026, 3, 31)
    assert total_debt(v.ttm.balance) == pytest.approx(500)
    assert v.ttm.sources["total_debt"] == "annual_carry"


# ---------------------------------------------------------------- §3 assumed zero


def test_assumed_zero_debt_when_no_debt_tag_and_no_interest() -> None:
    v = _view(BASE)
    assert v.ttm is not None
    assert total_debt(v.ttm.balance) == 0
    assert v.ttm.sources["total_debt"] == "assumed_zero"
    assert total_debt(v.fiscal_years[-1].balance) == 0


def test_assumed_zero_accepts_negligible_interest() -> None:
    v = _view(BASE | {"InterestPaidNet": _year(0.05)})  # 0.05 % of revenue
    assert v.ttm is not None
    assert v.ttm.sources.get("total_debt") == "assumed_zero"


def test_no_assumed_zero_if_a_debt_tag_appears_in_the_last_3_years() -> None:
    v = _view(BASE | {"DebtInstrumentFaceAmount": _bal("2024-06-30", 300, "2024-08-01")})
    assert v.ttm is not None
    assert total_debt(v.ttm.balance) is None


def test_no_assumed_zero_with_material_interest() -> None:
    v = _view(BASE | {"InterestPaidNet": _year(1)})  # 1 % of revenue
    assert v.ttm is not None
    assert total_debt(v.ttm.balance) is None


def test_no_assumed_zero_without_equity() -> None:
    tags = {k: x for k, x in BASE.items() if k != "StockholdersEquity"}
    v = _view(tags)
    assert v.ttm is not None
    assert total_debt(v.ttm.balance) is None


# ---------------------------------------------------------------- §3b reported zero


def test_reported_zero_debt_when_every_debt_tag_is_zero() -> None:
    # TPL-like: only LinesOfCreditCurrent = 0; material interest does not matter
    v = _view(BASE | {"LinesOfCreditCurrent": _bal("2025-12-31", 0), "InterestPaidNet": _year(1)})
    assert v.ttm is not None
    assert total_debt(v.ttm.balance) == 0
    assert v.ttm.sources["total_debt"] == "reported_zero"
    assert total_debt(v.fiscal_years[-1].balance) == 0


def test_reported_zero_with_short_term_borrowings_zero() -> None:
    # LULU-like: ShortTermBorrowings = 0 on the TTM balance, no long-term debt tag
    v = _view(BASE | {"ShortTermBorrowings": _bal("2025-12-31", 0)})
    assert v.ttm is not None
    assert total_debt(v.ttm.balance) == 0
    assert v.ttm.sources["total_debt"] == "reported_zero"


def test_no_reported_zero_if_any_debt_value_is_positive() -> None:
    v = _view(BASE | {"LineOfCredit": _bal("2025-12-31", 0),
                      "SeniorNotes": _bal("2024-06-30", 500, "2024-08-01")})  # fmt: skip
    assert v.ttm is not None
    assert total_debt(v.ttm.balance) is None


def test_dq_counts_sources_per_run() -> None:
    rep = DqReport(date(2026, 3, 1))
    count_sources(rep, {
        "A": {"interest_expense": "annual_carry", "total_debt": "annual_carry"},
        "B": {"total_debt": "assumed_zero", "operating_income": "pretax_plus_interest"},
        "C": {},
        "D": {"total_debt": "reported_zero"},
    })  # fmt: skip
    assert rep.stats["annual_carry"] == 2
    assert rep.stats["annual_carry_companies"] == 1
    assert rep.stats["assumed_zero_debt"] == 1
    assert rep.stats["reported_zero_debt"] == 1
    assert rep.stats["ebit_pretax_plus_interest"] == 1
    assert rep.to_json()["stats"]["annual_carry_total_debt"] == 1
