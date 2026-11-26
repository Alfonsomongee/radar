from __future__ import annotations

from datetime import date
from pathlib import Path
from typing import Any

import pytest

from radar.normalize.xbrl import PointInTime, accepted_index, facts_frame


def _f(start: str | None, end: str, val: float, accn: str, form: str, filed: str) -> dict[str, Any]:
    d: dict[str, Any] = {"end": end, "val": val, "accn": accn, "form": form, "filed": filed}
    if start:
        d["start"] = start
    return d


# Fiscal year 2023 = calendar 2023. Cash flow only YTD (DATA §5.2).
CFO = [
    _f("2023-01-01", "2023-03-31", 100, "q1", "10-Q", "2023-05-01"),
    _f("2023-01-01", "2023-06-30", 250, "q2", "10-Q", "2023-08-01"),
    _f("2023-01-01", "2023-09-30", 330, "q3", "10-Q", "2023-11-01"),
    _f("2023-01-01", "2023-12-31", 500, "k23", "10-K", "2024-02-20"),
    _f("2024-01-01", "2024-03-31", 120, "q124", "10-Q", "2024-05-01"),
]
REV_3M = [
    _f("2023-01-01", "2023-03-31", 1000, "q1", "10-Q", "2023-05-01"),
    _f("2023-04-01", "2023-06-30", 1100, "q2", "10-Q", "2023-08-01"),
    _f("2023-07-01", "2023-09-30", 1200, "q3", "10-Q", "2023-11-01"),
    _f("2023-01-01", "2023-12-31", 4600, "k23", "10-K", "2024-02-20"),
    _f("2024-01-01", "2024-03-31", 1250, "q124", "10-Q", "2024-05-01"),
]
COMPANYFACTS: dict[str, Any] = {
    "facts": {
        "us-gaap": {
            "NetCashProvidedByUsedInOperatingActivities": {"units": {"USD": CFO}},
            "RevenueFromContractWithCustomerExcludingAssessedTax": {"units": {"USD": REV_3M}},
            # lower-priority tag with a conflicting value: must be ignored
            "Revenues": {
                "units": {"USD": [_f("2023-01-01", "2023-03-31", 9, "q1", "10-Q", "2023-05-01")]}
            },
            "Assets": {
                "units": {
                    "USD": [
                        _f(None, "2023-12-31", 9000, "k23", "10-K", "2024-02-20"),
                        # restated in the next 10-K
                        _f(None, "2023-12-31", 8800, "k24", "10-K", "2025-02-20"),
                        _f(None, "2024-12-31", 9500, "k24", "10-K", "2025-02-20"),
                    ]
                }
            },
            "NetIncomeLoss": {
                "units": {"USD": [_f("2023-01-01", "2023-03-31", 5, "x", "8-K", "2023-04-20")]}
            },
        }
    }
}
FILINGS = [
    {"accessionNumber": "q1", "acceptanceDateTime": "2023-04-28T21:05:00.000Z"},  # 17:05 ET
    {"accessionNumber": "k23", "acceptanceDateTime": "2024-02-20T11:00:00.000Z"},
]


def _pit() -> PointInTime:
    return PointInTime(facts_frame(COMPANYFACTS, accepted_index(FILINGS)))


def test_only_periodic_reports_are_used() -> None:
    df = facts_frame(COMPANYFACTS, {})
    assert "8-K" not in set(df["form"])


def test_accepted_at_decides_availability_next_session() -> None:
    pit = _pit()
    # q1 accepted 2023-04-28 17:05 ET (filed date says 2023-05-01)
    assert pit.as_of(date(2023, 4, 28)).quarters("revenue") == {}
    q = pit.as_of(date(2023, 5, 1)).quarters("revenue")
    assert q[date(2023, 3, 31)].val == 1000
    # without acceptance time, the filed date is used (q2 filed 2023-08-01)
    assert date(2023, 6, 30) not in pit.as_of(date(2023, 8, 1)).quarters("revenue")
    assert date(2023, 6, 30) in pit.as_of(date(2023, 8, 2)).quarters("revenue")


def test_cash_flow_quarters_by_difference_and_q4_from_annual() -> None:
    snap = _pit().as_of(date(2024, 6, 1))
    q = snap.quarters("cfo")
    assert [q[d].val for d in sorted(q)] == [100, 150, 80, 170, 120]
    assert q[date(2023, 12, 31)].derived
    assert snap.ttm("cfo") == pytest.approx(150 + 80 + 170 + 120)


def test_revenue_q4_derived_and_tag_preference() -> None:
    snap = _pit().as_of(date(2024, 6, 1))
    q = snap.quarters("revenue")
    assert q[date(2023, 3, 31)].val == 1000  # not the conflicting "Revenues" value
    assert q[date(2023, 12, 31)].val == pytest.approx(4600 - 1000 - 1100 - 1200)
    assert snap.annuals("revenue")[date(2023, 12, 31)].val == 4600
    assert snap.ttm_at("revenue", date(2023, 12, 31)) == pytest.approx(4600)


def test_restatement_counts_only_from_its_own_acceptance() -> None:
    pit = _pit()
    before = pit.as_of(date(2025, 2, 20)).instants("total_assets")[date(2023, 12, 31)]
    after = pit.as_of(date(2025, 2, 21)).instants("total_assets")[date(2023, 12, 31)]
    assert (before.val, before.is_restatement) == (9000, False)
    assert (after.val, after.is_restatement) == (8800, True)
    latest = pit.as_of(date(2025, 2, 21)).latest_instant("total_assets")
    assert latest is not None
    assert latest.end == date(2024, 12, 31)


def test_ttm_needs_four_contiguous_quarters() -> None:
    snap = _pit().as_of(date(2023, 12, 1))
    assert snap.ttm("revenue") is None


def _pit_of(tags: dict[str, list[dict[str, Any]]]) -> PointInTime:
    cf = {"facts": {"us-gaap": {t: {"units": {"USD": v}} for t, v in tags.items()}}}
    return PointInTime(facts_frame(cf, {}))


def test_52_53_week_calendar_with_16_week_quarter() -> None:
    """COST-style fiscal year: 12/12/12/16-week quarters, cash flow only YTD (24/36 weeks)."""
    cfo = [
        _f("2024-09-02", "2024-11-24", 10, "a", "10-Q", "2024-12-20"),  # 84 days
        _f("2024-09-02", "2025-02-16", 25, "b", "10-Q", "2025-03-10"),  # 168 days
        _f("2024-09-02", "2025-05-11", 40, "c", "10-Q", "2025-06-01"),  # 252 days
        _f("2024-09-02", "2025-08-31", 70, "k", "10-K", "2025-10-08"),  # 364 days
    ]
    snap = _pit_of({"NetCashProvidedByUsedInOperatingActivities": cfo}).as_of(date(2025, 11, 1))
    q = snap.quarters("cfo")
    assert [q[d].val for d in sorted(q)] == [10, 15, 15, 30]
    assert (date(2025, 8, 31) - date(2025, 5, 11)).days == 112  # the 16-week Q4
    assert snap.ttm("cfo") == pytest.approx(70)


def test_ttm_rejects_four_quarters_spanning_more_than_a_year() -> None:
    rev = [
        _f("2023-01-01", "2023-03-31", 1, "a", "10-Q", "2023-05-01"),
        _f("2023-04-01", "2023-07-31", 1, "b", "10-Q", "2023-09-01"),  # 122 days: not a quarter
        _f("2023-08-01", "2023-10-31", 1, "c", "10-Q", "2023-12-01"),
        _f("2023-11-01", "2024-01-31", 1, "d", "10-Q", "2024-03-01"),
    ]
    snap = _pit_of({"Revenues": rev}).as_of(date(2024, 6, 1))
    assert snap.ttm("revenue") is None


def test_debt_and_d_and_a_tag_alternatives() -> None:
    """Phase 2 cases: convertible notes as the only debt (DASH, DDOG), D&A reported as
    DepreciationAmortizationAndAccretionNet (WMT), interest expense classified as
    operating (GD)."""
    snap = _pit_of({
        "ConvertibleLongTermNotesPayable": [_f(None, "2025-12-31", 500, "k", "10-K", "2026-02-01")],
        "NotesPayableCurrent": [_f(None, "2025-12-31", 50, "k", "10-K", "2026-02-01")],
        "DepreciationAmortizationAndAccretionNet": [
            _f("2025-01-01", "2025-12-31", 80, "k", "10-K", "2026-02-01")],
        "InterestExpenseOperating": [_f("2025-01-01", "2025-12-31", 9, "k", "10-K", "2026-02-01")],
    }).as_of(date(2026, 3, 1))  # fmt: skip
    assert snap.instants("long_term_debt_noncurrent")[date(2025, 12, 31)].val == 500
    assert snap.instants("long_term_debt_current")[date(2025, 12, 31)].val == 50
    assert snap.annuals("depreciation")[date(2025, 12, 31)].val == 80
    assert snap.annuals("interest_expense")[date(2025, 12, 31)].val == 9


def test_refresh_only_when_a_new_periodic_filing_appears(tmp_path: Path) -> None:
    from radar.ingest.fundamentals import (
        FACTS_DIR,
        latest_periodic,
        recent_rows,
        update_fundamentals,
    )
    from radar.storage.parquet_store import DataStore

    rows = [
        {"accessionNumber": "a1", "form": "10-Q", "acceptanceDateTime": "2026-05-01T20:00:00Z"},
        {"accessionNumber": "a2", "form": "8-K", "acceptanceDateTime": "2026-07-30T20:00:00Z"},
        {"accessionNumber": "a3", "form": "10-Q", "acceptanceDateTime": "2026-07-31T20:00:00Z"},
    ]
    assert latest_periodic(rows) == "a3"
    sub = {"filings": {"recent": {k: [r[k] for r in rows] for k in rows[0]}}}
    assert recent_rows(sub)[2]["accessionNumber"] == "a3"

    class FakeEdgar:
        def __init__(self) -> None:
            self.facts_calls = 0
            self._headers: dict[str, str] = {}
            outer = self

            class F:
                def get_json(self, url: str, **_: object) -> object:
                    outer.facts_calls += 1
                    return {"facts": {}}

            self._f = F()

        def submissions(self, cik: str) -> object:
            return sub

    store = DataStore(tmp_path)
    e = FakeEdgar()
    r = update_fundamentals(store, e, ["0000000001"])  # type: ignore[arg-type]
    assert r.refreshed == ["0000000001"]
    assert store.read_parquet(f"{FACTS_DIR}/0000000001.parquet") is not None
    r = update_fundamentals(store, e, ["0000000001"])  # type: ignore[arg-type]
    assert r.refreshed == []
    rows.append({"accessionNumber": "a4", "form": "10-K",
                 "acceptanceDateTime": "2026-11-01T20:00:00Z"})  # fmt: skip
    sub["filings"]["recent"] = {k: [x[k] for x in rows] for k in rows[0]}
    r = update_fundamentals(store, e, ["0000000001"])  # type: ignore[arg-type]
    assert r.refreshed == ["0000000001"]


def test_successor_cik_inherits_predecessor_facts(tmp_path: Path) -> None:
    """XOM 2026: the holding company (new CIK) reports from Q2 2026; the history stays
    under the old CIK and is merged in (config/cik_predecessors.csv)."""
    from radar.ingest.fundamentals import FACTS_DIR, FILINGS_DIR, update_fundamentals
    from radar.storage.parquet_store import DataStore

    def sub(acc: str) -> dict[str, Any]:
        r = {"accessionNumber": [acc], "form": ["10-Q"],
             "acceptanceDateTime": ["2026-08-03T20:00:00Z"]}  # fmt: skip
        return {"filings": {"recent": r}}

    def facts(end: str, val: float) -> dict[str, Any]:
        v = [{"start": None, "end": end, "val": val, "accn": "x", "form": "10-Q",
              "filed": "2026-08-03"}]  # fmt: skip
        return {"facts": {"us-gaap": {"Assets": {"units": {"USD": v}}}}}

    class FakeEdgar:
        def __init__(self) -> None:
            self._headers: dict[str, str] = {}

        class _F:
            def get_json(self, url: str, **_: object) -> object:
                return facts("2025-12-31", 1) if "0000000001" in url else facts("2026-06-30", 2)

        _f = _F()

        def submissions(self, cik: str) -> object:
            return sub("old" if cik == "0000000001" else "new")

    store = DataStore(tmp_path)
    update_fundamentals(store, FakeEdgar(), ["0000000002"],  # type: ignore[arg-type]
                        predecessors={"0000000002": ["0000000001"]})  # fmt: skip
    f = store.read_parquet(f"{FACTS_DIR}/0000000002.parquet")
    assert f is not None
    assert sorted(str(x) for x in f["end"]) == ["2025-12-31", "2026-06-30"]
    fil = store.read_parquet(f"{FILINGS_DIR}/0000000002.parquet")
    assert fil is not None
    assert sorted(fil["accessionNumber"]) == ["new", "old"]
