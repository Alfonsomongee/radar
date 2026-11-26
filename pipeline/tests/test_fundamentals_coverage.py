from __future__ import annotations

from datetime import date

from radar.backtest.fundamentals_coverage import (
    Member,
    check_dates,
    classify,
    coverage,
    coverage_markdown,
)
from radar.features.fundamentals import FundamentalView, Period

FULL = {"revenue": 10.0, "operating_income": 2.0, "net_income": 1.0, "cfo": 1.5}


def view(flows: dict[str, float] | None) -> FundamentalView:
    ttm = None if flows is None else Period(end=date(2015, 3, 31), flows=flows,
                                            balance={"total_assets": 50.0})  # fmt: skip
    return FundamentalView(as_of=date(2015, 6, 30), ttm=ttm, ttm_prev_balance={}, ttm_3y=None,
                           ttm_3y_prev_balance={}, fiscal_years=[], last_filing=None,
                           shares_outstanding=None, diluted_shares_fy={})  # fmt: skip


def test_classify_statuses() -> None:
    assert classify(None) == ("no_facts", [])
    assert classify(view(None)) == ("no_ttm", [])
    assert classify(view(FULL)) == ("ok", [])
    no_cfo = {k: v for k, v in FULL.items() if k != "cfo"}
    assert classify(view(no_cfo)) == ("incomplete", ["cfo"])


def test_coverage_counts_only_members_on_each_date() -> None:
    members = [
        Member("AAA", "1", date(2012, 1, 1), None),
        Member("BBB", "2", date(2012, 1, 1), date(2014, 12, 31)),  # left before 2015
        Member("CCC", "3", date(2015, 1, 1), None),
    ]
    views = {"1": view(FULL), "2": view({"revenue": 1.0}), "3": None}
    rep = coverage(members, lambda cik, d: views[cik], check_dates(2014, date(2015, 12, 31)))
    assert rep["by_year"][2014]["members"] == 2
    assert rep["by_year"][2014]["incomplete"] == 1
    assert rep["by_year"][2015] == {"date": "2015-06-30", "members": 2, "ok": 1,
                                        "incomplete": 0, "no_ttm": 0, "no_facts": 1,
                                        "ok_ratio": 0.5}  # fmt: skip
    assert rep["missing_fields"]["cfo"] == 1
    assert "| 2015 | 2 | 1 | 0 | 0 | 1 | 50.0% |" in coverage_markdown(rep)


def test_check_dates_stop_at_today() -> None:
    assert check_dates(2025, date(2026, 6, 29)) == [date(2025, 6, 30)]
