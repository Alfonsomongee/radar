"""ADR-0015: weekly context (funnel stage, MAX, 52-week high, SUE, short interest, forensic
alarms). Context only: none of it changes a rule, so nothing here touches strategy/."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import httpx
import numpy as np
import pandas as pd
import pytest

from radar.context import (
    Stage,
    context_rows,
    funnel_counts,
    funnel_stage,
    max_daily_return,
    near_high52,
    percentiles,
    quarterly_eps,
    sue,
)
from radar.ingest.context import forensic_rows, short_interest_rows, update_short_interest
from radar.normalize.xbrl import PointInTime, facts_frame
from radar.providers.edgar import FORENSIC_QUERIES, parse_full_text_hits
from radar.providers.finra import FinraShortInterest, finra_symbol, latest_before, parse_records
from radar.storage.parquet_store import DataStore
from radar.strategy.eligibility import EligibilityResult, RuleResult
from radar.strategy.setup_a import Check

FIX = Path(__file__).parent / "fixtures"
DILUTED = "WeightedAverageNumberOfDilutedSharesOutstanding"


def _elig(**failed: bool) -> EligibilityResult:
    rules = {f"G{i}": RuleResult(not failed.get(f"G{i}", False), "") for i in range(1, 8)}
    return EligibilityResult("X", rules)


def _checks(
    c_fail: tuple[str, ...] = (), p_fail: tuple[str, ...] = ()
) -> tuple[list[Check], list[Check]]:
    sel = [Check(f"C{i}", f"C{i}" not in c_fail, float(i), "") for i in range(1, 5)]
    setup = [
        Check(f"P{i}", f"P{i}" not in p_fail, 1.9 if i == 1 else None, "") for i in range(1, 5)
    ]
    return sel, setup


# ------------------------------------------------------------------ funnel


def test_funnel_stops_at_first_failing_layer() -> None:
    assert funnel_stage(_elig(G3=True, G5=True), None) == Stage("G", ["G3", "G5"], {})
    st = funnel_stage(_elig(), _checks(c_fail=("C1", "C4")))
    assert (st.stage, st.failed, st.values) == ("C", ["C1", "C4"], {"C1": 1.0, "C4": 4.0})
    st = funnel_stage(_elig(), _checks(p_fail=("P1",)))
    assert (st.stage, st.failed, st.values) == ("P", ["P1"], {"P1": 1.9})
    assert funnel_stage(_elig(), _checks(), ["V2", "V1"]).stage == "V"
    assert funnel_stage(_elig(), _checks(), ["V2", "V1"]).failed == ["V1", "V2"]
    assert funnel_stage(_elig(), _checks()) == Stage("S", [], {})
    assert funnel_stage(_elig(), None).stage == "C"  # eligible without prices


def test_funnel_counts_reached_and_failed_rules() -> None:
    stages = {"A": Stage("G", ["G2"], {}), "B": Stage("C", ["C1", "C3"], {}),
              "C": Stage("C", ["C1"], {}), "D": Stage("P", ["P4"], {}),
              "E": Stage("S", [], {})}  # fmt: skip
    fc = funnel_counts(stages)
    assert fc["reached"] == {"G": 5, "C": 4, "P": 2, "V": 1, "S": 1}
    assert fc["failed_by_rule"]["C"] == {"C1": 2, "C3": 1}
    assert fc["failed_by_rule"]["G"] == {"G2": 1}


def test_stage_json_drops_non_finite() -> None:
    assert Stage("P", ["P1"], {"P1": float("nan")}).to_json()["values"] == {"P1": None}


# ------------------------------------------------------------------ price context


def test_max_daily_return_last_21_sessions() -> None:
    c = np.full(40, 100.0)
    c[25] = 110.0  # +10 % on session 25, then back
    assert max_daily_return(c) == pytest.approx(0.10)
    c2 = c.copy()
    c2[10] = 150.0  # older than 21 sessions: ignored
    assert max_daily_return(c2) == pytest.approx(0.10)
    assert max_daily_return(c[:15]) is None


def test_near_high52() -> None:
    high = np.linspace(50, 100, 260)
    close = high * 0.9
    assert near_high52(high, close) == pytest.approx(0.9)
    assert near_high52(high[:150], close[:150]) is None  # under 200 sessions


# ------------------------------------------------------------------ SUE


def test_sue_standardizes_latest_seasonal_difference() -> None:
    ends = pd.date_range("2023-03-31", periods=12, freq="QE").date
    # EPS grows 0.10 a quarter -> every seasonal difference is 0.40, except the last (0.80)
    eps = {e: 1.0 + 0.1 * i for i, e in enumerate(ends)}
    eps[ends[-1]] += 0.4
    diffs = [0.4] * 7 + [0.8]
    expected = 0.8 / float(np.std(diffs, ddof=1))
    assert sue(eps) == pytest.approx(expected)


def test_sue_needs_six_differences_and_a_year_ago_quarter() -> None:
    ends = list(pd.date_range("2024-03-31", periods=9, freq="QE").date)
    eps = {e: float(i) + (0.3 if i % 2 else 0.0) for i, e in enumerate(ends)}
    assert sue(eps) is None  # only 5 seasonal differences
    eps = {
        e: float(i) for i, e in enumerate(pd.date_range("2022-03-31", periods=12, freq="QE").date)
    }
    assert sue(eps) is None  # constant differences: sigma 0
    gap = {k: v for k, v in eps.items() if k != date(2024, 12, 31)}
    gap[date(2025, 12, 31)] = 20.0  # latest quarter without its year-ago figure
    assert sue(gap) is None


def _f(start: str | None, end: str, val: float, form: str, filed: str) -> dict[str, Any]:
    return {"start": start, "end": end, "val": val, "accn": f"{form}-{end}", "form": form,
            "filed": filed}  # fmt: skip


def test_quarterly_eps_split_adjusted_and_q4_from_annual_shares() -> None:
    ni = [_f("2025-01-01", "2025-03-31", 100, "10-Q", "2025-05-01"),
          _f("2025-04-01", "2025-06-30", 120, "10-Q", "2025-08-01"),
          _f("2025-07-01", "2025-09-30", 130, "10-Q", "2025-11-01"),
          _f("2025-01-01", "2025-12-31", 500, "10-K", "2026-02-15")]  # fmt: skip
    sh = [
        _f("2025-01-01", "2025-03-31", 100, "10-Q", "2025-05-01"),
        _f("2025-04-01", "2025-06-30", 100, "10-Q", "2025-08-01"),
        _f("2025-07-01", "2025-09-30", 100, "10-Q", "2025-11-01"),
        _f("2025-01-01", "2025-09-30", 100, "10-Q", "2025-11-01"),  # YTD, not a quarter
        _f("2025-01-01", "2025-12-31", 200, "10-K", "2026-02-15"),
    ]  # fmt: skip  (after a split)
    cf = {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": ni}},
                                DILUTED: {"units": {"shares": sh}}}}}  # fmt: skip
    snap = PointInTime(facts_frame(cf, {})).as_of(date(2026, 3, 1))

    def sf(d: date) -> float:  # 2:1 split with ex-date 2026-01-10
        return 2.0 if d < date(2026, 1, 10) else 1.0

    eps = quarterly_eps(snap, sf)
    assert eps[date(2025, 3, 31)] == pytest.approx(0.5)  # 100 / (100 x 2)
    assert eps[date(2025, 9, 30)] == pytest.approx(0.65)
    assert eps[date(2025, 12, 31)] == pytest.approx(150 / 200)  # Q4 = 500 - 350, FY shares


# ------------------------------------------------------------------ percentiles and flags


def test_percentiles_and_context_flags() -> None:
    m = {f"S{i}": i / 100 for i in range(20)} | {"NA": None}
    p = percentiles(m)
    assert "NA" not in p
    assert p["S0"] == pytest.approx(2.5)
    assert p["S19"] == pytest.approx(97.5)
    short = {f"S{i}": {"si_pct": i / 200, "days_to_cover": 1.0 + i, "settlement_date": "2026-10-30"}
             for i in range(20)}  # fmt: skip
    short["S3"]["si_pct"] = 16.2  # share count of another class: not shown
    rows = context_rows(m, {"S0": 0.95}, {"S1": 2.1}, short)
    assert rows["S19"]["flags"] == ["lottery", "crowded_short"]
    assert rows["S18"]["flags"] == ["lottery", "crowded_short"]  # 92.5th percentile
    assert rows["S17"]["flags"] == []  # 87.5th
    assert rows["S3"]["si_pct"] is None
    assert rows["S4"]["si_pct"] == pytest.approx(0.02)
    assert rows["S5"]["flags"] == []
    assert rows["S0"]["near_high52"] == 0.95
    assert rows["S1"]["sue"] == 2.1
    assert rows["NA"]["max21"] is None


# ------------------------------------------------------------------ FINRA (R8)


def test_finra_parse_fixture_maps_class_symbols() -> None:
    recs = json.loads((FIX / "finra" / "short_interest_2026-10-30.json").read_text())
    rows = parse_records(recs, ["AAPL", "BRK.B", "BF.B", "MSFT", "ZZZ"])
    by = {r["symbol"]: r for r in rows}
    assert set(by) == {"AAPL", "BRK.B", "BF.B", "MSFT"}
    assert by["BRK.B"]["short_qty"] == 15232424
    assert by["BF.B"]["days_to_cover"] == 12.99
    assert finra_symbol("BRK.B") == "BRKB"


def test_finra_latest_before_is_point_in_time() -> None:
    rows = [{"symbol": "A", "settlement_date": "2026-10-15", "short_qty": 1.0},
            {"symbol": "A", "settlement_date": "2026-10-30", "short_qty": 2.0}]  # fmt: skip
    assert latest_before(rows, date(2026, 11, 7))["A"]["short_qty"] == 1.0  # 10/30 not public yet
    assert latest_before(rows, date(2026, 11, 14))["A"]["short_qty"] == 2.0


def test_finra_client_pages_and_finds_dates(tmp_path: Path) -> None:
    seen: list[dict[str, Any]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        body = json.loads(req.content)
        seen.append(body)
        if "dateRangeFilters" in body:
            dates = [{"symbolCode": "AAPL", "settlementDate": "2026-10-30"},
                     {"symbolCode": "AAPL", "settlementDate": "2026-10-15"}]  # fmt: skip
            return httpx.Response(200, json=dates)
        off = body["offset"]
        day = body["compareFilters"][0]["fieldValue"]
        recs = [{"symbolCode": "AAPL", "settlementDate": day,
                 "currentShortPositionQuantity": 10 + off}]  # fmt: skip
        return httpx.Response(200, json=recs, headers={"record-total": "2"})

    finra = FinraShortInterest(httpx.Client(transport=httpx.MockTransport(handler)))
    assert finra.settlement_dates(date(2026, 10, 1), date(2026, 11, 16)) == [
        "2026-10-15",
        "2026-10-30",
    ]
    store = DataStore(tmp_path)
    rows = update_short_interest(store, finra, ["AAPL"], date(2026, 10, 1), date(2026, 11, 16))
    assert len(rows) == 4  # two dates x two pages
    assert [b["offset"] for b in seen if "offset" in b] == [0, 1, 0, 1]
    out = short_interest_rows(
        store.read_parquet("normalized/short_interest.parquet"), date(2026, 10, 1)
    )
    assert len(out) == 2  # one row per (symbol, settlement date): the last page wins
    assert {r["short_qty"] for r in out} == {11.0}


# ------------------------------------------------------------------ EDGAR full text (R9)


def test_full_text_hits_fixture() -> None:
    d = json.loads((FIX / "edgar_fts" / "adm_not_effective.json").read_text())
    rows = parse_full_text_hits(d, "material_weakness", "x")
    assert rows == [{"cik": "0000007084", "kind": "material_weakness", "phrase": "x",
                     "accession_no": "0000007084-24-000051", "document": "adm-20231231.htm",
                     "form": "10-K/A", "file_date": "2024-11-18"}]  # fmt: skip
    hits = pd.DataFrame(rows)
    out = forensic_rows(hits, {"0000007084": ["ADM"]})
    assert out[0]["symbol"] == "ADM"
    assert out[0]["kind"] == "material_weakness"


def test_forensic_phrases_are_negative_conclusions_only() -> None:
    # ADR-0015: the generic words are boilerplate in risk factors; only exact conclusions
    phrases = [p for ps, _ in FORENSIC_QUERIES.values() for p in ps]
    assert all(p.startswith('"') and p.endswith('"') for p in phrases)
    assert '"material weakness"' not in phrases
    assert '"going concern"' not in phrases
