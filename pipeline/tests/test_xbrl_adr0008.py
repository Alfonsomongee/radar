"""ADR-0008: pretax income split domestic/foreign, short-term investments tag, temporary equity."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

from radar.dq import identity_gap
from radar.ingest.fundamentals import USED_TAGS
from radar.normalize.xbrl import FLOW_TAGS, PRETAX_SPLIT, PointInTime, facts_frame

DOM = "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"
FOR = "IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign"
TOTAL = FLOW_TAGS["pretax_income"][0]


def _f(start: str | None, end: str, val: float, accn: str, form: str, filed: str) -> dict[str, Any]:
    d: dict[str, Any] = {"end": end, "val": val, "accn": accn, "form": form, "filed": filed}
    if start:
        d["start"] = start
    return d


def _snap(tags: dict[str, list[dict[str, Any]]], as_of: date = date(2026, 3, 1)) -> Any:
    cf = {"facts": {"us-gaap": {t: {"units": {"USD": v}} for t, v in tags.items()}}}
    return PointInTime(facts_frame(cf, {})).as_of(as_of)


FY = ("2025-01-01", "2025-12-31")


def _year(val: float) -> list[dict[str, Any]]:
    return [_f(*FY, val, "k", "10-K", "2026-02-15")]


def test_adr0008_pretax_is_domestic_plus_foreign() -> None:
    # MCD FY2025-style: only split pretax income (millions)
    a = _snap({DOM: _year(3291), FOR: _year(7606)}).annuals("pretax_income")
    v = a[date(2025, 12, 31)]
    assert v.val == pytest.approx(3291 + 7606)
    assert v.tag == PRETAX_SPLIT


def test_adr0008_pretax_split_needs_both_parts() -> None:
    assert _snap({DOM: _year(3291)}).annuals("pretax_income") == {}


def test_adr0008_pretax_total_tag_still_first() -> None:
    a = _snap({TOTAL: _year(10000), DOM: _year(3291), FOR: _year(7606)}).annuals("pretax_income")
    assert a[date(2025, 12, 31)].val == 10000


def test_adr0008_short_term_investments_maturities_tag() -> None:
    tag = "AvailableForSaleSecuritiesDebtMaturitiesWithinOneYearFairValue"
    inst = _snap({tag: [_f(None, "2025-12-31", 39520, "k", "10-K", "2026-02-15")]}).instants(
        "short_term_investments"
    )
    assert inst[date(2025, 12, 31)].val == 39520


def test_adr0008_identity_counts_temporary_equity() -> None:
    bal = {"total_assets": 100.0, "total_liabilities": 60.0, "total_equity": 30.0}
    gap = identity_gap(bal)
    assert gap == pytest.approx(0.10)  # flagged today (> 1 %)
    assert identity_gap(bal | {"temporary_equity": 10.0}) == pytest.approx(0.0)
    both = bal | {"minority_interest": 4.0, "temporary_equity": 6.0}
    assert identity_gap(both) == pytest.approx(0.0)


def test_adr0008_component_tags_are_downloaded() -> None:
    assert {DOM, FOR, "AvailableForSaleSecuritiesDebtMaturitiesWithinOneYearFairValue",
            "TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests",
            "RedeemableNoncontrollingInterestEquityCarryingAmount"} <= USED_TAGS  # fmt: skip
