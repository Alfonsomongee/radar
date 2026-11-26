from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

import httpx
import pytest

from radar.normalize.earnings import (
    EarningsEvent,
    events_from_8k,
    live_events,
    next_event,
    timing_of,
    usual_timing,
)
from radar.providers.finnhub import Finnhub
from radar.providers.http import HttpFetcher
from radar.providers.limits import LimitRule, RateLimiter


def test_timing_from_utc_acceptance_dst_aware() -> None:
    # 21:30Z in winter = 16:30 ET (amc); 20:30Z in summer = 16:30 ET
    assert timing_of(datetime(2026, 11, 2, 21, 30, tzinfo=UTC)) == (date(2026, 11, 2), "amc")
    assert timing_of(datetime(2026, 7, 30, 20, 30, tzinfo=UTC))[1] == "amc"
    assert timing_of(datetime(2026, 7, 30, 11, 0, tzinfo=UTC))[1] == "bmo"  # 07:00 ET
    assert timing_of(datetime(2026, 7, 30, 15, 0, tzinfo=UTC))[1] == "dmh"  # 11:00 ET
    # 01:00Z on the 3rd is still the 2nd in New York
    assert timing_of(datetime(2026, 11, 3, 1, 0, tzinfo=UTC)) == (date(2026, 11, 2), "amc")


def _f(acc: str, items: str = "2.02,9.01", form: str = "8-K") -> dict[str, Any]:
    return {"form": form, "items": items, "acceptanceDateTime": acc}


def test_events_from_8k_filters_and_dedupes() -> None:
    rows = [
        _f("2026-01-29T21:30:00.000Z"),
        _f("2026-02-05T21:30:00.000Z"),  # second 2.02 in the same quarter
        _f("2026-03-01T12:00:00.000Z", items="5.02"),
        _f("2026-04-30T11:00:00.000Z", form="10-Q"),
        _f("2026-04-30T11:00:00.000Z"),
    ]
    ev = events_from_8k("X", rows)
    assert [(e.report_date, e.timing) for e in ev] == [
        (date(2026, 1, 29), "amc"),
        (date(2026, 4, 30), "bmo"),
    ]


def _ev(d: str, t: str) -> EarningsEvent:
    return EarningsEvent("X", date.fromisoformat(d), t, "8k")  # type: ignore[arg-type]


def test_usual_timing_last_four_and_ties() -> None:
    h = [_ev("2025-01-30", "bmo"), _ev("2025-04-30", "amc"), _ev("2025-07-30", "amc"),
         _ev("2025-10-30", "amc"), _ev("2026-01-29", "bmo")]  # fmt: skip
    assert usual_timing(h, date(2026, 2, 1)) == "amc"
    assert usual_timing(h[:2], date(2026, 2, 1)) == "unknown"
    assert usual_timing([], date(2026, 2, 1)) == "unknown"


def test_live_events_fallback_to_usual_timing() -> None:
    rows = [
        {"symbol": "X", "date": "2026-11-20", "hour": ""},
        {"symbol": "Y", "date": "2026-11-21", "hour": "bmo"},
        {"symbol": "ZZ", "date": "2026-11-21", "hour": "amc"},
    ]
    hist = {"X": [_ev("2026-08-01", "amc")] * 3}
    ev = live_events(rows, {"X", "Y"}, hist)
    assert [(e.symbol, e.timing, e.source) for e in ev] == [
        ("X", "amc", "estimated"),
        ("Y", "bmo", "finnhub"),
    ]
    assert next_event(ev, date(2026, 11, 20)) == ev[1]


def test_finnhub_weekly_windows_with_recorded_response() -> None:
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.params["from"])
        return httpx.Response(200, json={"earningsCalendar": [
            {"symbol": "AAPL", "date": req.url.params["from"], "hour": "amc"}]})  # fmt: skip

    lim = RateLimiter("finnhub", [LimitRule(window="minute", limit=1000)])
    f = Finnhub("k", HttpFetcher("finnhub", lim, client=httpx.Client(
        transport=httpx.MockTransport(handler)), secrets=["k"]))  # fmt: skip
    rows = f.earnings(date(2026, 11, 2), date(2026, 11, 15))
    assert seen == ["2026-11-02", "2026-11-09"]
    assert len(rows) == 2


def test_coverage_by_year_counts_reports_inside_membership() -> None:
    from radar.normalize.earnings import Membership, coverage_by_year, coverage_markdown

    ev = [EarningsEvent("AAA", date(2013, m, 1), "amc", "8k") for m in (2, 5, 8, 11)]
    ev.append(EarningsEvent("AAA", date(2014, 2, 1), "bmo", "8k"))  # after it left the index
    rep = coverage_by_year(
        [
            Membership("AAA", "1", date(2012, 7, 1), date(2013, 12, 31)),
            Membership("BBB", "2", date(2013, 1, 1), None),  # no 8-K at all: blind
        ],
        {"1": ev},
        today=date(2013, 12, 31),
    )
    y13 = rep["by_year"][2013]
    assert y13["found"] == 4
    assert y13["expected"] == pytest.approx(8.0, abs=0.01)
    assert y13["timing"] == {"amc": 4}
    assert rep["by_year"][2012]["found"] == 0
    assert rep["blind_intervals"] == ["BBB 2 2013-01-01.."]
    assert "| 2013 | 4 | 8 | 50% |" in coverage_markdown(rep)
