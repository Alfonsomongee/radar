"""ADR-0010: quarters derived across the tags of a field, and the historical XBRL tags."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

from radar.ingest.fundamentals import USED_TAGS
from radar.normalize.xbrl import GOODS_SERVICES, PointInTime, facts_frame


def _f(start: str | None, end: str, val: float, accn: str, form: str, filed: str) -> dict[str, Any]:
    d: dict[str, Any] = {"end": end, "val": val, "accn": accn, "form": form, "filed": filed}
    if start:
        d["start"] = start
    return d


def _snap(tags: dict[str, list[dict[str, Any]]], as_of: date) -> Any:
    cf = {"facts": {"us-gaap": {t: {"units": {"USD": v}} for t, v in tags.items()}}}
    return PointInTime(facts_frame(cf, {})).as_of(as_of)


# Apple FY2017 (starts 2016-09-25), CFO in millions: the 3-month YTD of Q1 was tagged
# ...ContinuingOperations, the 6-month YTD of Q2 only NetCashProvidedByUsedInOperatingActivities.
AAPL_CFO = {
    "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations": [
        _f("2016-09-25", "2016-12-31", 27060, "q1", "10-Q", "2017-02-01"),
    ],
    "NetCashProvidedByUsedInOperatingActivities": [
        _f("2016-09-25", "2017-04-01", 39579, "q2", "10-Q", "2017-05-03"),
    ],
}


def test_adr0010_quarter_derived_across_tags() -> None:
    q = _snap(AAPL_CFO, date(2017, 6, 30)).quarters("cfo")
    v = q[date(2017, 4, 1)]
    assert v.val == pytest.approx(39579 - 27060)
    assert v.derived
    assert v.start == date(2017, 1, 1)
    assert v.available_date == date(2017, 5, 3)  # the later of its two pieces (D4)
    assert v.tag == (
        "NetCashProvidedByUsedInOperatingActivities|"
        "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"
    )


def test_adr0010_quarter_not_derived_before_both_pieces_are_known() -> None:
    q = _snap(AAPL_CFO, date(2017, 5, 3)).quarters("cfo")
    assert date(2017, 4, 1) not in q


def test_adr0010_first_tag_wins_for_the_same_period() -> None:
    tags = {
        "NetCashProvidedByUsedInOperatingActivities": [
            _f("2023-01-01", "2023-06-30", 250, "q2", "10-Q", "2023-08-01"),
        ],
        "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations": [
            _f("2023-01-01", "2023-03-31", 100, "q1", "10-Q", "2023-05-01"),
            _f("2023-01-01", "2023-06-30", 999, "q2", "10-Q", "2023-08-01"),
        ],
    }
    q = _snap(tags, date(2023, 9, 1)).quarters("cfo")
    assert q[date(2023, 6, 30)].val == pytest.approx(150)


NI_YEAR = [
    _f("2015-01-01", "2015-03-31", 10, "q1", "10-Q", "2015-05-01"),
    _f("2015-04-01", "2015-06-30", 11, "q2", "10-Q", "2015-08-01"),
    _f("2015-07-01", "2015-09-30", 12, "q3", "10-Q", "2015-11-01"),
    _f("2015-01-01", "2015-12-31", 50, "k", "10-K", "2016-02-15"),
]


def test_adr0010_profit_loss_used_without_noncontrolling_interest() -> None:
    snap = _snap({"ProfitLoss": NI_YEAR}, date(2016, 3, 1))
    assert snap.ttm("net_income") == pytest.approx(50)
    assert snap.annuals("net_income")[date(2015, 12, 31)].tag == "ProfitLoss"


def test_adr0010_profit_loss_used_when_noncontrolling_interest_is_zero() -> None:
    nci = [_f(a["start"], a["end"], 0, a["accn"], a["form"], a["filed"]) for a in NI_YEAR]
    snap = _snap({"ProfitLoss": NI_YEAR, "NetIncomeLossAttributableToNoncontrollingInterest": nci},
                 date(2016, 3, 1))  # fmt: skip
    assert snap.ttm("net_income") == pytest.approx(50)


def test_adr0010_profit_loss_rejected_with_noncontrolling_interest() -> None:
    nci = [_f(a["start"], a["end"], 1, a["accn"], a["form"], a["filed"]) for a in NI_YEAR]
    snap = _snap({"ProfitLoss": NI_YEAR, "NetIncomeLossAttributableToNoncontrollingInterest": nci},
                 date(2016, 3, 1))  # fmt: skip
    assert snap.ttm("net_income") is None
    assert snap.annuals("net_income") == {}


def test_adr0010_net_income_loss_still_first() -> None:
    other = [_f(a["start"], a["end"], 999, a["accn"], a["form"], a["filed"]) for a in NI_YEAR]
    snap = _snap({"NetIncomeLoss": NI_YEAR, "ProfitLoss": other,
                  "NetIncomeLossAvailableToCommonStockholdersBasic": other},
                 date(2016, 3, 1))  # fmt: skip
    assert snap.ttm("net_income") == pytest.approx(50)


def test_adr0010_available_to_common_before_profit_loss() -> None:
    other = [_f(a["start"], a["end"], 999, a["accn"], a["form"], a["filed"]) for a in NI_YEAR]
    snap = _snap({"NetIncomeLossAvailableToCommonStockholdersBasic": NI_YEAR, "ProfitLoss": other},
                 date(2016, 3, 1))  # fmt: skip
    assert snap.ttm("net_income") == pytest.approx(50)


def test_adr0010_goods_plus_services_revenue() -> None:
    goods = [_f(a["start"], a["end"], 10 * a["val"], a["accn"], a["form"], a["filed"])
             for a in NI_YEAR]  # fmt: skip
    services = [_f(a["start"], a["end"], a["val"], a["accn"], a["form"], a["filed"])
                for a in NI_YEAR]  # fmt: skip
    snap = _snap({"SalesRevenueGoodsNet": goods, "SalesRevenueServicesNet": services},
                 date(2016, 3, 1))  # fmt: skip
    assert snap.ttm("revenue") == pytest.approx(550)
    assert snap.annuals("revenue")[date(2015, 12, 31)].tag == GOODS_SERVICES


def test_adr0010_goods_alone_and_older_tags_first() -> None:
    goods = [_f(a["start"], a["end"], 10 * a["val"], a["accn"], a["form"], a["filed"])
             for a in NI_YEAR]  # fmt: skip
    assert _snap({"SalesRevenueGoodsNet": goods}, date(2016, 3, 1)).ttm("revenue") == 500
    snap = _snap({"SalesRevenueNet": NI_YEAR, "SalesRevenueGoodsNet": goods}, date(2016, 3, 1))
    assert snap.ttm("revenue") == pytest.approx(50)


def test_adr0010_utility_and_financial_revenue_tags() -> None:
    for tag in ("RegulatedAndUnregulatedOperatingRevenue", "ElectricUtilityRevenue",
                "RevenuesNetOfInterestExpense"):  # fmt: skip
        assert _snap({tag: NI_YEAR}, date(2016, 3, 1)).ttm("revenue") == pytest.approx(50)


def test_adr0010_component_tags_are_downloaded() -> None:
    assert {"SalesRevenueGoodsNet", "SalesRevenueServicesNet", "ProfitLoss",
            "NetIncomeLossAttributableToNoncontrollingInterest",
            "NetIncomeLossAvailableToCommonStockholdersBasic"} <= USED_TAGS  # fmt: skip
