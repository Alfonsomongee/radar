"""Rows of filings, fundamentals and metrics_snapshot (SPEC §5, ROADMAP Phase 2)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any

from radar.normalize.xbrl import PointInTime, accepted_index, facts_frame
from radar.publish_fundamentals import (
    filing_url,
    filings_rows,
    metrics_snapshot_rows,
    quarterly_rows,
)
from radar.strategy.eligibility import RuleResult


def _f(start: str | None, end: str, val: float, accn: str, form: str, filed: str) -> dict[str, Any]:
    d: dict[str, Any] = {"end": end, "val": val, "accn": accn, "form": form, "filed": filed}
    if start:
        d["start"] = start
    return d


FACTS: dict[str, Any] = {
    "facts": {
        "us-gaap": {
            "Revenues": {
                "units": {
                    "USD": [
                        _f("2025-01-01", "2025-03-31", 100, "a1", "10-Q", "2025-05-01"),
                        _f("2025-04-01", "2025-06-30", 110, "a2", "10-Q", "2025-08-01"),
                        # restated in the next 10-Q: the later version wins as of t
                        _f("2025-04-01", "2025-06-30", 112, "a3", "10-Q", "2025-11-01"),
                    ]
                }
            },
            "NetCashProvidedByUsedInOperatingActivities": {
                "units": {
                    "USD": [
                        _f("2025-01-01", "2025-03-31", 20, "a1", "10-Q", "2025-05-01"),
                        _f(
                            "2025-01-01", "2025-06-30", 50, "a2", "10-Q", "2025-08-01"
                        ),  # YTD -> Q2 = 30
                    ]
                }
            },
            "Assets": {"units": {"USD": [_f(None, "2025-06-30", 900, "a2", "10-Q", "2025-08-01")]}},
        }
    }
}
FILINGS = [
    {
        "accessionNumber": "a1",
        "form": "10-Q",
        "filingDate": "2025-05-01",
        "acceptanceDateTime": "2025-04-30T21:00:00.000Z",
        "reportDate": "2025-03-31",
        "items": "",
    },
    {
        "accessionNumber": "a2",
        "form": "10-Q",
        "filingDate": "2025-08-01",
        "acceptanceDateTime": "2025-07-31T21:00:00.000Z",
        "reportDate": "2025-06-30",
        "items": "",
    },
    {
        "accessionNumber": "a3",
        "form": "10-Q",
        "filingDate": "2025-11-01",
        "acceptanceDateTime": "2025-10-31T21:00:00.000Z",
        "reportDate": "2025-09-30",
        "items": "",
    },
    {
        "accessionNumber": "e1",
        "form": "8-K",
        "filingDate": "2025-07-30",
        "acceptanceDateTime": "2025-07-30T20:05:00.000Z",
        "reportDate": "2025-07-30",
        "items": "2.02,9.01",
    },
    {
        "accessionNumber": "o1",
        "form": "8-K",
        "filingDate": "2025-06-01",
        "acceptanceDateTime": "2025-06-01T20:05:00.000Z",
        "reportDate": "2025-06-01",
        "items": "5.02",
    },
    {
        "accessionNumber": "old",
        "form": "10-K",
        "filingDate": "2019-02-01",
        "acceptanceDateTime": "2019-02-01T20:05:00.000Z",
        "reportDate": "2018-12-31",
        "items": "",
    },
    {
        "accessionNumber": "fut",
        "form": "10-K",
        "filingDate": "2026-02-01",
        "acceptanceDateTime": "2026-02-01T20:05:00.000Z",
        "reportDate": "2025-12-31",
        "items": "",
    },
]
T = date(2025, 12, 1)


def test_filing_url_uses_the_edgar_archive_folder() -> None:
    assert filing_url("0000320193", "0000320193-25-000079") == (
        "https://www.sec.gov/Archives/edgar/data/320193/000032019325000079/"
    )


def test_filings_keep_periodic_and_material_8k_known_at_t() -> None:
    rows = filings_rows(
        {"AAA": ("0000000001", "45"), "BBB": (None, None)}, {"0000000001": FILINGS}, T
    )
    assert [r["accession_no"] for r in rows] == ["a1", "a2", "a3", "e1", "o1"]  # not old/future
    assert rows[0]["period_end"] == "2025-03-31"
    assert rows[0]["accepted_at"].startswith("2025-04-30T21:00:00")
    assert rows[0]["items"] is None
    assert rows[3]["items"] == "2.02,9.01"
    assert rows[4]["items"] == "5.02"  # officer change: an event worth showing


def test_filings_skip_routine_8k_and_keep_late_notices() -> None:
    extra = [
        {"accessionNumber": "r1", "form": "8-K", "filingDate": "2025-09-01",
         "acceptanceDateTime": "2025-09-01T20:00:00.000Z", "reportDate": None,
         "items": "7.01,9.01"},
        {"accessionNumber": "n1", "form": "NT 10-K", "filingDate": "2025-09-02",
         "acceptanceDateTime": "2025-09-02T20:00:00.000Z", "reportDate": None, "items": ""},
    ]  # fmt: skip
    rows = filings_rows({"AAA": ("1", None)}, {"1": extra}, T)
    assert [r["accession_no"] for r in rows] == ["n1"]


def test_dual_class_symbols_get_their_own_rows() -> None:
    rows = filings_rows({"GOOGL": ("1", None), "GOOG": ("1", None)}, {"1": FILINGS[:1]}, T)
    assert sorted(r["symbol"] for r in rows) == ["GOOG", "GOOGL"]


def test_quarterly_rows_point_in_time_with_latest_acceptance() -> None:
    snap = PointInTime(facts_frame(FACTS, accepted_index(FILINGS))).as_of(T)
    acc = {"AAA": {r["accessionNumber"]: r["acceptanceDateTime"] for r in FILINGS}}
    rows = {r["period_end"]: r for r in quarterly_rows({"AAA": snap}, acc)}
    q2 = rows["2025-06-30"]
    assert q2["data"]["flows"] == {"revenue": 112.0, "cfo": 30.0}
    assert q2["data"]["balance"] == {"total_assets": 900.0}
    assert q2["data"]["derived"] == ["cfo"]  # Q2 CFO = YTD6 - Q1
    assert q2["accepted_at"].startswith("2025-10-31T21:00:00")  # restated revenue came from a3
    assert rows["2025-03-31"]["data"]["flows"] == {"revenue": 100.0, "cfo": 20.0}
    # Known only before the restatement: the original value and acceptance.
    early = PointInTime(facts_frame(FACTS, accepted_index(FILINGS))).as_of(date(2025, 9, 1))
    r2 = {r["period_end"]: r for r in quarterly_rows({"AAA": early}, acc)}["2025-06-30"]
    assert r2["data"]["flows"]["revenue"] == 110.0
    assert r2["accepted_at"].startswith("2025-07-31T21:00:00")


@dataclass
class _Elig:
    symbol: str
    eligible: bool
    rules: dict[str, RuleResult]


def test_metrics_snapshot_status_and_detail() -> None:
    elig = [
        _Elig("OK", True, {"G1": RuleResult(True, "ok")}),
        _Elig("EX", False, {"G1": RuleResult(True, "ok"), "G3": RuleResult(False, "ebit=-1")}),
        _Elig("ND", False, {"G2": RuleResult(False, "N/A: no filing")}),
    ]
    rows = metrics_snapshot_rows(
        T,
        {"OK": {"roic_ttm": 0.2, "bad": float("nan")}},
        elig,
        {"EX": ["accounting_identity"]},
        {"OK": True, "EX": True, "ND": False},
    )
    by = {r["symbol"]: r for r in rows}
    assert by["OK"]["quality_status"] == "eligible"
    assert by["OK"]["metrics"] == {"roic_ttm": 0.2, "bad": None}
    assert by["EX"]["quality_status"] == "excluded"
    assert by["EX"]["quality_detail"]["failed"] == ["G3"]
    assert by["EX"]["quality_detail"]["dq_flags"] == ["accounting_identity"]
    assert by["ND"]["quality_status"] == "no_data"
