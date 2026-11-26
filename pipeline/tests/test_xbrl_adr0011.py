"""ADR-0011: derived quarters from pieces of the same version; ``mixed_tags`` dq warning."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

from radar.dq import DqReport, check_statements
from radar.normalize.fundamentals_view import build_view
from radar.normalize.xbrl import PointInTime, facts_frame

NC = "NetCashProvidedByUsedInOperatingActivities"
NCC = "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"


def _f(start: str | None, end: str, val: float, accn: str, form: str, filed: str) -> dict[str, Any]:
    d: dict[str, Any] = {"end": end, "val": val, "accn": accn, "form": form, "filed": filed}
    if start:
        d["start"] = start
    return d


def _pit(tags: dict[str, list[dict[str, Any]]]) -> PointInTime:
    cf = {"facts": {"us-gaap": {t: {"units": {"USD": v}} for t, v in tags.items()}}}
    return PointInTime(facts_frame(cf, {}))


# BDX, CFO of FY2025 (Oct-Sep), millions. The FY2026 10-Qs restate the FY2025 year-to-date
# comparatives without the businesses moved to discontinued operations; the 10-K is not.
BDX = {
    NCC: [
        _f("2024-10-01", "2024-12-31", 693, "q1", "10-Q", "2025-02-06"),
        _f("2024-10-01", "2025-03-31", 857, "q2", "10-Q", "2025-05-01"),
        _f("2024-10-01", "2025-06-30", 2076, "q3", "10-Q", "2025-08-07"),
        _f("2024-10-01", "2025-09-30", 3430, "k25", "10-K", "2025-11-25"),
        _f("2024-10-01", "2025-03-31", 489, "q2b", "10-Q", "2026-05-07"),  # restated
        _f("2024-10-01", "2025-06-30", 1578, "q3b", "10-Q", "2026-08-06"),  # restated
    ]
}


def test_adr0011_q4_nets_the_annual_against_the_9m_known_then() -> None:
    q = _pit(BDX).as_of(date(2026, 9, 1)).quarters("cfo")
    q4 = q[date(2025, 9, 30)]
    assert q4.val == pytest.approx(3430 - 2076)  # not 3430 - 1578 (restated)
    assert q4.derived
    assert q4.available_date == date(2025, 11, 25)


def test_adr0011_restated_pieces_pair_with_each_other() -> None:
    q = _pit(BDX).as_of(date(2026, 9, 1)).quarters("cfo")
    assert q[date(2025, 6, 30)].val == pytest.approx(1578 - 489)  # both restated
    assert q[date(2025, 6, 30)].available_date == date(2026, 8, 6)


def test_adr0011_before_any_restatement_nothing_changes() -> None:
    q = _pit(BDX).as_of(date(2026, 1, 1)).quarters("cfo")
    assert [round(q[e].val) for e in sorted(q)] == [693, 857 - 693, 2076 - 857, 3430 - 2076]


def test_adr0011_restated_9m_alone_uses_the_latest_6m_known_then() -> None:
    # 9M restated before the 6M is: the 6M original is the version known then. A later
    # restatement of the earlier piece alone does not change it (ADR-0011 §1: "no después").
    tags = {NC: [
        _f("2025-01-01", "2025-06-30", 50, "q2", "10-Q", "2025-08-01"),
        _f("2025-01-01", "2025-09-30", 90, "q3", "10-Q", "2025-11-01"),
        _f("2025-01-01", "2025-09-30", 80, "q3b", "10-Q", "2026-11-01"),
        _f("2025-01-01", "2025-06-30", 45, "q2b", "10-Q", "2027-01-01"),
    ]}  # fmt: skip
    q = _pit(tags).as_of(date(2026, 12, 1)).quarters("cfo")
    assert q[date(2025, 9, 30)].val == pytest.approx(80 - 50)
    q = _pit(tags).as_of(date(2027, 2, 1)).quarters("cfo")
    assert q[date(2025, 9, 30)].val == pytest.approx(80 - 50)


Q23 = [("2023-01-01", "2023-03-31", "2023-05-01"), ("2023-04-01", "2023-06-30", "2023-08-01"),
       ("2023-07-01", "2023-09-30", "2023-11-01")]  # fmt: skip


def _company(cfo: dict[str, list[dict[str, Any]]]) -> dict[str, list[dict[str, Any]]]:
    rev = [_f(a, b, 100, f"q{i}", "10-Q", f) for i, (a, b, f) in enumerate(Q23)]
    rev.append(_f("2023-01-01", "2023-12-31", 400, "k", "10-K", "2024-02-15"))
    return {"Revenues": rev, "Assets": [_f(None, "2023-12-31", 1000, "k", "10-K", "2024-02-15")],
            **cfo}  # fmt: skip


def test_adr0011_mixed_tags_warning() -> None:
    cross = {
        NCC: [_f("2023-01-01", "2023-03-31", 10, "q0", "10-Q", "2023-05-01")],
        NC: [
            _f("2023-01-01", "2023-06-30", 25, "q1", "10-Q", "2023-08-01"),
            _f("2023-01-01", "2023-09-30", 40, "q2", "10-Q", "2023-11-01"),
            _f("2023-01-01", "2023-12-31", 60, "k", "10-K", "2024-02-15"),
        ],
    }
    t = date(2024, 3, 1)
    v = build_view(_pit(_company(cross)).as_of(t), t)
    assert v.ttm is not None
    assert v.ttm.f("cfo") == pytest.approx(60)
    assert v.ttm.mixed_tags == ("cfo",)
    rep = DqReport(t)
    check_statements(rep, {"XYZ": v})
    warn = [i for i in rep.issues if i.check == "mixed_tags"]
    assert len(warn) == 1
    assert "XYZ" in warn[0].detail


def test_adr0011_no_warning_with_a_single_tag() -> None:
    same = {NC: [
        _f("2023-01-01", "2023-03-31", 10, "q0", "10-Q", "2023-05-01"),
        _f("2023-01-01", "2023-06-30", 25, "q1", "10-Q", "2023-08-01"),
        _f("2023-01-01", "2023-09-30", 40, "q2", "10-Q", "2023-11-01"),
        _f("2023-01-01", "2023-12-31", 60, "k", "10-K", "2024-02-15"),
    ]}  # fmt: skip
    t = date(2024, 3, 1)
    v = build_view(_pit(_company(same)).as_of(t), t)
    assert v.ttm is not None
    assert v.ttm.mixed_tags == ()
