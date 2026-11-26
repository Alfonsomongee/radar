"""ADR-0014: basic weighted average shares when the cover page gives no shares outstanding.

Companies with several share classes report ``EntityCommonStockSharesOutstanding`` per
class (with an XBRL dimension) and ``companyfacts`` drops dimensioned facts, so market cap
(STRATEGY F5-F7) had no share count. The fallback is the latest ~3-month quarter of
``WeightedAverageNumberOfSharesOutstandingBasic`` known before ``t``, split-adjusted.
"""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

from radar.dq import DqReport, count_sources
from radar.features.fundamentals import FundamentalView
from radar.normalize.fundamentals_view import BASIC_WEIGHTED_AVERAGE, build_view
from radar.normalize.xbrl import PointInTime, facts_frame

BASIC = "WeightedAverageNumberOfSharesOutstandingBasic"


def _f(start: str | None, end: str, val: float, form: str, filed: str) -> dict[str, Any]:
    return {"start": start, "end": end, "val": val, "accn": f"{form}-{end}", "form": form,
            "filed": filed}  # fmt: skip


USD = {
    "Revenues": [
        _f("2025-01-01", "2025-03-31", 100, "10-Q", "2025-05-01"),
        _f("2025-04-01", "2025-06-30", 100, "10-Q", "2025-08-01"),
        _f("2025-07-01", "2025-09-30", 100, "10-Q", "2025-11-01"),
        _f("2025-01-01", "2025-12-31", 400, "10-K", "2026-02-15"),
    ],
    "Assets": [_f(None, "2025-12-31", 1000, "10-K", "2026-02-15")],
}
BASIC_FACTS = [
    _f("2025-01-01", "2025-03-31", 100e6, "10-Q", "2025-05-01"),
    _f("2025-04-01", "2025-06-30", 101e6, "10-Q", "2025-08-01"),
    _f("2025-07-01", "2025-09-30", 102e6, "10-Q", "2025-11-01"),
    _f("2025-01-01", "2025-06-30", 100.5e6, "10-Q", "2025-08-01"),  # year to date
    _f("2025-01-01", "2025-12-31", 101e6, "10-K", "2026-02-15"),  # fiscal year
]


def _view(
    shares: dict[str, list[dict[str, Any]]],
    as_of: date = date(2026, 3, 1),
    split_factor: Any = None,
) -> FundamentalView:
    gaap: dict[str, Any] = {t: {"units": {"USD": v}} for t, v in USD.items()}
    gaap |= {t: {"units": {"shares": v}} for t, v in shares.items()}
    cf = {"facts": {"us-gaap": gaap}}
    return build_view(PointInTime(facts_frame(cf, {})).as_of(as_of), as_of, split_factor)


def test_f5_fallback_uses_latest_quarter_of_basic_average() -> None:  # rule: F5
    v = _view({BASIC: BASIC_FACTS})
    # After the 10-K only the year and the YTD are newer: the latest 3-month quarter is Q3.
    assert v.shares_outstanding == pytest.approx(102e6)
    assert v.ttm is not None
    assert v.ttm.sources["shares_outstanding"] == BASIC_WEIGHTED_AVERAGE


def test_f5_cover_page_shares_win_over_fallback() -> None:  # rule: F5
    cover = [_f(None, "2025-12-31", 99e6, "10-K", "2026-02-15")]
    v = _view({BASIC: BASIC_FACTS, "CommonStockSharesOutstanding": cover})
    assert v.shares_outstanding == pytest.approx(99e6)
    assert v.ttm is not None
    assert "shares_outstanding" not in v.ttm.sources


def test_f5_fallback_is_point_in_time() -> None:  # rule: F5
    # Q3 is filed on 2025-11-01: on 2025-10-15 only Q1 and Q2 are known.
    v = _view({BASIC: BASIC_FACTS}, as_of=date(2025, 10, 15))
    assert v.shares_outstanding == pytest.approx(101e6)


def test_f5_fallback_is_split_adjusted_from_its_filing() -> None:  # rule: F5
    def sf(d: date) -> float:  # 2:1 split with ex-date 2026-01-10
        return 2.0 if d < date(2026, 1, 10) else 1.0

    v = _view({BASIC: BASIC_FACTS}, split_factor=sf)
    assert v.shares_outstanding == pytest.approx(204e6)


def test_f5_no_fallback_without_basic_quarters() -> None:  # rule: F5
    annual_only = [BASIC_FACTS[-1]]
    v = _view({BASIC: annual_only})
    assert v.shares_outstanding is None
    assert v.ttm is not None
    assert "shares_outstanding" not in v.ttm.sources


def test_dq_counts_basic_average_fallback() -> None:
    rep = DqReport(date(2026, 3, 1))
    count_sources(rep, {
        "META": {"shares_outstanding": BASIC_WEIGHTED_AVERAGE},
        "ABNB": {"shares_outstanding": BASIC_WEIGHTED_AVERAGE},
        "AAPL": {},
    })  # fmt: skip
    assert rep.stats["shares_basic_weighted_average"] == 2
