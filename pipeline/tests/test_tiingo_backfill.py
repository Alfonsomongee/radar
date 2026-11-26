from __future__ import annotations

import json
from datetime import UTC, date, datetime
from pathlib import Path

import httpx
import pandas as pd
import pytest

from radar.config import TiingoLimits
from radar.ingest.tiingo_backfill import (
    BARS_DIR,
    STATE_PATH,
    BackfillState,
    Job,
    assess,
    coverage_markdown,
    coverage_report,
    load_name_aliases,
    load_series_aliases,
    load_state,
    plan_jobs,
    precheck,
    run_backfill,
    series_for,
)
from radar.normalize.cik import ResolvedInterval
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import BudgetState
from radar.providers.tiingo import (
    TiingoPrices,
    parse_prices_csv,
    parse_supported_tickers,
    tiingo_limiter,
    tiingo_symbol,
)
from radar.storage.parquet_store import DataStore

SUPPORTED = """ticker,exchange,assetType,priceCurrency,startDate,endDate
AAA,NYSE,Stock,USD,1990-01-02,2026-11-11
EMC,NYSE,Stock,USD,1988-12-16,2016-09-15
EMC,NYSE,ETF,USD,2023-05-15,2026-11-11
OLD,NYSE,Stock,USD,2010-01-04,2025-01-01
OLD,NASDAQ,Stock,USD,2025-06-02,2026-11-11
BRK-B,NYSE,Stock,USD,1996-05-09,2026-11-11
SPY,NYSE,ETF,USD,1993-01-29,2026-11-11
"""

HEADER = (
    "date,close,high,low,open,volume,adjClose,adjHigh,adjLow,adjOpen,adjVolume,divCash,splitFactor"
)
CSV = (
    HEADER
    + """
2020-08-27,500.04,509.94,495.33,508.57,38888096,1,1,1,1,1,0.0,1.0
2020-08-28,499.23,505.77,498.31,504.05,46907479,1,1,1,1,1,0.0,1.0
2020-08-31,129.04,131.0,126.0,127.58,225702700,1,1,1,1,1,0.0,4.0
2020-09-01,134.18,134.8,130.53,132.76,151948100,1,1,1,1,1,0.205,1.0
"""
)


def _iv(t: str, start: date, end: date | None, name: str | None = "AAA Corp") -> ResolvedInterval:
    return ResolvedInterval(t, start, end, "fja05680", "0000000001", name, "datasets")


def test_tiingo_symbol_uses_dash_for_share_classes() -> None:
    assert tiingo_symbol("BRK.B") == "BRK-B"


def test_prices_csv_maps_dividends_and_splits() -> None:
    s = parse_prices_csv(CSV, "AAA")
    assert list(s.bars.columns) == ["symbol", "date", "open", "high", "low", "close", "volume"]
    assert len(s.bars) == 4
    split = next(a for a in s.actions if a.kind == "split")
    div = next(a for a in s.actions if a.kind == "cash_dividend")
    assert (split.ex_date, split.ratio) == (date(2020, 8, 31), 4.0)
    assert (div.ex_date, div.cash_amount) == (date(2020, 9, 1), 0.205)


def test_precheck_detects_reused_ticker_without_spending_budget() -> None:
    lst = parse_supported_tickers(SUPPORTED)
    emc = Job("EMC", "stock", (_iv("EMC", date(2012, 1, 1), date(2016, 9, 6)),), 1)
    status, why = precheck(emc, lst)  # /prices would return the 2023 ETF (P7)
    assert status == "ticker_reused"
    assert "ETF" in why
    old = Job("OLD", "stock", (_iv("OLD", date(2012, 1, 1), date(2024, 12, 31)),), 1)
    status, why = precheck(old, lst)
    assert status == "ticker_reused"
    assert "outside" in why
    assert precheck(Job("ZZZ", "stock", (), 1), lst)[0] == "not_found"
    assert precheck(Job("SPY", "etf", (), 0), lst)[0] == "pending"


def test_plan_puts_spy_first_then_longest_members_then_etfs() -> None:
    table = [
        _iv("SHORT", date(2018, 1, 1), None),
        _iv("LONG", date(2000, 1, 1), None),
        _iv("GONE", date(2000, 1, 1), date(2011, 6, 30)),  # before the window
    ]
    jobs = plan_jobs(table, etfs=["SPY", "XLK"])
    assert [j.ticker for j in jobs] == ["SPY", "LONG", "SHORT", "XLK"]


def test_assess_flags_partial_series_and_name_mismatch() -> None:
    job = Job("AAA", "stock", (_iv("AAA", date(2012, 1, 1), date(2020, 9, 1)),), 1)
    bars = parse_prices_csv(CSV, "AAA").bars
    status, ivs = assess(job, bars, "AAA Corp", date(2026, 11, 12))
    assert status == "partial"  # series starts in 2020, interval in 2012
    assert ivs[0].first == date(2020, 8, 27)
    status, ivs = assess(job, bars, "Something Else Ltd", date(2026, 11, 12))
    assert status == "name_mismatch"


def test_assess_ticker_of_two_companies_valid_only_for_latest_cik() -> None:
    """AGN: Allergan Inc until 2015-03-16, Allergan plc after. Tiingo serves the latest."""
    old = ResolvedInterval("AAA", date(2012, 1, 1), date(2020, 3, 16), "fja05680",
                           "0000000001", "AAA Inc", "override")  # fmt: skip
    new = ResolvedInterval("AAA", date(2020, 3, 17), None, "split",
                           "0000000002", "AAA plc", "override")  # fmt: skip
    job = Job("AAA", "stock", (old, new), 1)
    bars = parse_prices_csv(CSV, "AAA").bars
    status, ivs = assess(job, bars, "AAA plc", date(2026, 11, 12))
    assert [i.status for i in ivs] == ["ticker_reused", "partial"]
    assert status == "partial"


# ------------------------------------------------------------------ run loop


class Clock:
    def __init__(self) -> None:
        self.t = datetime(2026, 11, 12, 15, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.t


def _client(handler: httpx.MockTransport, clock: Clock, state: BudgetState) -> TiingoPrices:
    lim = tiingo_limiter(
        TiingoLimits(
            max_requests_per_hour=6,  # 5 after the 10 % margin
            max_requests_per_day=1000,
            max_unique_symbols_per_month=500,
            reserved_symbols_per_month=25,
        ),
        state,
    )
    lim._clock = clock  # pyright: ignore[reportPrivateUsage]
    lim._sleep = lambda s: None  # pyright: ignore[reportPrivateUsage]
    fetcher = HttpFetcher(
        "tiingo", lim, client=httpx.Client(transport=handler), secrets=["tok"], backoff_max=0
    )
    return TiingoPrices("tok", fetcher)


def test_backfill_stops_at_hourly_budget_and_resumes(tmp_path: Path) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "Token tok"
        calls.append(request.url.path)
        if request.url.path.endswith("/prices"):
            assert request.url.params["format"] == "csv"
            return httpx.Response(200, text=CSV)
        return httpx.Response(200, json={"name": "AAA Corp"})

    store = DataStore(tmp_path)
    clock = Clock()
    lst = parse_supported_tickers(SUPPORTED + "BBB,NYSE,Stock,USD,1990-01-02,2026-11-11\n")
    jobs = [
        Job("SPY", "etf", (), 0),
        Job("AAA", "stock", (_iv("AAA", date(2020, 8, 27), date(2020, 9, 1)),), 2),
        Job("OLD", "stock", (_iv("OLD", date(2012, 1, 1), date(2024, 12, 31)),), 2),
        Job("BBB", "stock", (_iv("BBB", date(2020, 8, 27), None, "AAA Corp"),), 1),
    ]
    state = BackfillState()
    s1 = run_backfill(store, _client(httpx.MockTransport(handler), clock, state.budget),
                      state, jobs, lst, now=clock, log=lambda m: None)  # fmt: skip
    # SPY (1 call) + AAA (meta + prices) + OLD skipped + BBB meta+prices = 5 calls max
    assert s1.fetched == 3
    assert s1.skipped == 1
    assert state.symbols["OLD"].status == "ticker_reused"
    assert state.symbols["AAA"].status == "done"
    assert (tmp_path / BARS_DIR / "AAA.parquet").exists()
    saved = load_state(store)
    assert saved.symbols["SPY"].status == "done"
    assert saved.bytes_month["2026-11"] > 0
    assert sum(saved.budget.counts.values()) > 0
    df = pd.read_parquet(tmp_path / BARS_DIR / "AAA.parquet")
    assert df["split_factor"].max() == 4.0
    assert df["div_cash"].sum() == pytest.approx(0.205)
    # one more symbol would exceed the hour -> nothing left anyway; add one and resume
    jobs.append(Job("AAA2", "stock", (), 1))
    s2 = run_backfill(store, _client(httpx.MockTransport(handler), clock, saved.budget),
                      saved, jobs, lst, now=clock, log=lambda m: None)  # fmt: skip
    assert s2.fetched == 0
    assert saved.symbols["AAA2"].status == "not_found"
    assert len(calls) == 5
    assert "tok" not in (tmp_path / STATE_PATH).read_text(encoding="utf-8")


def test_backfill_budget_exhaustion_leaves_symbol_pending(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/prices"):
            return httpx.Response(200, text=CSV)
        return httpx.Response(200, json={"name": "AAA Corp"})

    clock = Clock()
    state = BackfillState()
    lst = parse_supported_tickers(SUPPORTED + "CCC,NYSE,Stock,USD,1990-01-02,2026-11-11\n")
    jobs = [Job(t, "stock", (_iv(t, date(2020, 8, 27), None),), 1) for t in ("AAA", "BRK.B")]
    jobs += [Job("CCC", "stock", (_iv("CCC", date(2020, 8, 27), None),), 1)]
    client = _client(httpx.MockTransport(handler), clock, state.budget)
    s = run_backfill(DataStore(tmp_path), client, state, jobs, lst, now=clock, log=lambda m: None)
    # 5 calls per hour: AAA (meta + prices), BRK.B (2), CCC meta -> its prices call is refused
    assert s.fetched == 2
    assert "hour" in s.stopped_by
    assert state.symbols["CCC"].status == "pending"
    assert s.remaining == 1


def test_coverage_report_by_year() -> None:
    table = [
        _iv("AAA", date(2012, 1, 1), None),
        _iv("BBB", date(2012, 1, 1), date(2012, 1, 3)),
    ]
    state = BackfillState.model_validate(
        {
            "symbols": {
                "AAA": {
                    "status": "done",
                    "intervals": [
                        {
                            "start": "2012-01-01",
                            "end": None,
                            "cik": "1",
                            "status": "ok",
                            "first": "2012-01-03",
                            "last": "2013-12-31",
                        }
                    ],
                },
                "BBB": {"status": "ticker_reused", "intervals": []},
            }
        }
    )
    cal = [date(2012, 1, 3), date(2012, 1, 4), date(2013, 1, 2)]
    rep = coverage_report(table, state, cal)
    assert rep["by_year"][2012] == {"mean": 0.75, "min": 0.5, "sessions": 2, "projected": 0.75}
    assert rep["by_year"][2013]["mean"] == 1.0
    assert rep["development_start_year"] == 2013
    assert "BBB 2012-01-01..2012-01-03" in rep["uncovered_intervals"]
    assert "2013" in coverage_markdown(rep)


def test_renamed_company_interval_covered_by_new_ticker_series() -> None:
    """ABC -> COR: Tiingo keeps the history under COR; same CIK, so ABC is covered."""
    old = ResolvedInterval("ABC", date(2012, 1, 1), date(2023, 8, 29), "fja05680",
                           "0000001140", "AmerisourceBergen", "massive")  # fmt: skip
    new = ResolvedInterval("COR", date(2023, 8, 30), None, "fja05680",
                           "0000001140", "Cencora", "datasets")  # fmt: skip
    state = BackfillState.model_validate({"symbols": {
        "ABC": {"status": "not_found", "intervals": [
            {"start": "2012-01-01", "end": "2023-08-29", "cik": "0000001140",
             "status": "missing"}]},
        "COR": {"status": "partial", "first": "1995-04-04", "last": "2026-11-11", "intervals": [
            {"start": "2023-08-30", "end": None, "cik": "0000001140", "status": "ok",
             "first": "2023-08-30", "last": "2026-11-11"}]},
    }})  # fmt: skip
    assert series_for(old, state) == ("COR", date(1995, 4, 4), date(2026, 11, 11))
    assert series_for(new, state) == ("COR", date(2023, 8, 30), date(2026, 11, 11))
    rep = coverage_report([old, new], state, [date(2013, 1, 2), date(2024, 1, 2)])
    assert rep["by_year"][2013]["mean"] == 1.0
    assert rep["aliased_intervals"] == ["ABC 2012-01-01 <- COR"]


def test_reviewed_name_alias_reopens_a_name_mismatch(tmp_path: Path) -> None:
    """VFC: Tiingo says 'VF Corp', EDGAR 'V.F. Corporation'; only the reviewed list joins them."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/prices"):
            return httpx.Response(200, text=CSV)
        return httpx.Response(200, json={"name": "Zeta Holdings"})

    job = Job("AAA", "stock", (_iv("AAA", date(2020, 8, 27), date(2020, 9, 1), "Alpha Corp"),), 1)
    lst = parse_supported_tickers(SUPPORTED)
    clock, state, store = Clock(), BackfillState(), DataStore(tmp_path)
    run_backfill(store, _client(httpx.MockTransport(handler), clock, state.budget), state,
                 [job], lst, now=clock, log=lambda m: None)  # fmt: skip
    assert state.symbols["AAA"].status == "name_mismatch"
    assert not (tmp_path / BARS_DIR / "AAA.parquet").exists()
    aliases = {"AAA": frozenset({"Zeta Holdings"})}
    rep = coverage_report([job.intervals[0]], state, [date(2020, 8, 27)], name_aliases=aliases)
    assert rep["by_year"][2020]["projected"] == 1.0  # reopened: still reachable
    run_backfill(store, _client(httpx.MockTransport(handler), clock, state.budget), state,
                 [job], lst, now=clock, log=lambda m: None, name_aliases=aliases)  # fmt: skip
    assert state.symbols["AAA"].status == "done"
    assert (tmp_path / BARS_DIR / "AAA.parquet").exists()


def test_name_aliases_file_requires_a_reason(tmp_path: Path) -> None:
    f = tmp_path / "a.csv"
    f.write_text("ticker,tiingo_name,reason\nvfc,VF Corp,abbreviated\n", encoding="utf-8")
    assert load_name_aliases(f) == {"VFC": frozenset({"VF Corp"})}
    f.write_text("ticker,tiingo_name,reason\nVFC,VF Corp,\n", encoding="utf-8")
    with pytest.raises(ValueError, match="reason"):
        load_name_aliases(f)
    assert load_name_aliases(tmp_path / "missing.csv") == {}


def test_versioned_name_aliases_are_valid() -> None:
    aliases = load_name_aliases()
    assert aliases["VFC"] == frozenset({"VF Corp"})
    assert "BBT" not in aliases  # 'Beacon Financial Corp' reused the ticker: not BB&T


def test_projection_counts_untried_tickers_and_same_cik_successors() -> None:
    """UTX was never listed in Tiingo; RTX (same CIK) is untried, so UTX stays reachable."""
    utx = ResolvedInterval("UTX", date(2012, 1, 1), date(2020, 4, 2), "fja05680",
                           "0000101829", "United Technologies", "datasets")  # fmt: skip
    rtx = ResolvedInterval("RTX", date(2020, 4, 3), None, "fja05680",
                           "0000101829", "RTX Corp", "datasets")  # fmt: skip
    gone = ResolvedInterval("GONE", date(2012, 1, 1), None, "fja05680",
                            "0000000009", "Gone Inc", "datasets")  # fmt: skip
    state = BackfillState.model_validate({"symbols": {
        "UTX": {"status": "not_found", "intervals": []},
        "GONE": {"status": "not_found", "intervals": []},
    }})  # fmt: skip
    rep = coverage_report([utx, rtx, gone], state, [date(2013, 1, 2)])
    y = rep["by_year"][2013]
    assert (y["mean"], y["projected"]) == (0.0, 0.5)
    assert rep["symbol_status"]["untried"] == 1
    assert "Máximo alcanzable" in coverage_markdown(rep)


def _bhge() -> ResolvedInterval:
    return ResolvedInterval("BHGE", date(1996, 1, 2), date(2017, 7, 4), "fja05680",
                            "0000808362", "Baker Hughes Inc", "datasets")  # fmt: skip


def test_series_alias_becomes_a_reviewed_job_and_serves_its_interval() -> None:
    """Baker Hughes Inc: Tiingo keeps it as BHI, a ticker no index interval asks for."""
    iv = _bhge()
    aliases = {("BHGE", date(1996, 1, 2)): "BHI"}
    jobs = plan_jobs([iv], etfs=[], series_aliases=aliases)
    bhi = next(j for j in jobs if j.ticker == "BHI")
    assert bhi.reviewed
    assert bhi.intervals == (iv,)
    # the name check is skipped for a reviewed job; dates are still validated
    bars = parse_prices_csv(CSV, "BHI").bars
    status, ivs = assess(bhi, bars, "Some Other Name", date(2026, 11, 12))
    assert ivs[0].status == "missing"  # not name_mismatch: 2020 bars, interval ends 2017
    assert status == "not_found"
    state = BackfillState.model_validate({"symbols": {"BHI": {
        "status": "partial", "first": "2012-01-03", "last": "2017-07-05",
        "intervals": [{"start": "1996-01-02", "end": "2017-07-04", "cik": "0000808362",
                       "status": "partial", "first": "2012-01-03",
                       "last": "2017-07-04"}]}}})  # fmt: skip
    # once downloaded the same-CIK rule also finds it, but unbounded (whole series)
    assert series_for(iv, state) == ("BHI", date(2012, 1, 3), date(2017, 7, 5))
    assert series_for(iv, state, aliases) == ("BHI", date(2012, 1, 3), date(2017, 7, 4))
    rep = coverage_report([iv], state, [date(2013, 1, 2)], series_aliases=aliases)
    assert rep["by_year"][2013]["mean"] == 1.0


def test_self_alias_accepts_a_continuous_series_bounded_to_the_interval() -> None:
    """FMC Technologies -> TechnipFMC kept FTI; the latest-CIK rule alone rejects the old part."""
    old = ResolvedInterval("FTI", date(2009, 6, 5), date(2017, 1, 16), "fja05680",
                           "0001135152", "FMC Technologies Inc", "override")  # fmt: skip
    state = BackfillState.model_validate({"symbols": {"FTI": {
        "status": "partial", "first": "2001-06-14", "last": "2026-11-13",
        "intervals": [{"start": "2009-06-05", "end": "2017-01-16", "cik": "0001135152",
                       "status": "ticker_reused"}]}}})  # fmt: skip
    assert series_for(old, state) is None
    hit = series_for(old, state, {("FTI", date(2009, 6, 5)): "FTI"})
    assert hit == ("FTI", date(2009, 6, 5), date(2017, 1, 16))
    # an alias still to download keeps the interval reachable in the projection
    rep = coverage_report([_bhge()], BackfillState(), [date(2013, 1, 2)],
                          series_aliases={("BHGE", date(1996, 1, 2)): "BHI"})  # fmt: skip
    assert rep["by_year"][2013]["projected"] == 1.0


def test_series_aliases_file_is_validated(tmp_path: Path) -> None:
    f = tmp_path / "s.csv"
    f.write_text("ticker,start,series,reason\nbhge,1996-01-02,bhi,renamed\n", encoding="utf-8")
    assert load_series_aliases(f) == {("BHGE", date(1996, 1, 2)): "BHI"}
    f.write_text("ticker,start,series,reason\nBHGE,1996-01-02,BHI,\n", encoding="utf-8")
    with pytest.raises(ValueError, match="reason"):
        load_series_aliases(f)
    versioned = load_series_aliases()
    assert versioned[("BHGE", date(1996, 1, 2))] == "BHI"
    assert versioned[("GPS", date(1996, 1, 2))] == "GAP"


# ------------------------------------------------------------------ storage


class FakeRemote:
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}

    def upload(self, path: str, data: bytes) -> None:
        self.files[path] = data

    def download(self, path: str) -> bytes | None:
        return self.files.get(path)


def test_data_store_mirrors_writes_and_reads_back_from_remote(tmp_path: Path) -> None:
    remote = FakeRemote()
    DataStore(tmp_path / "a", remote).write_bytes("state/x.json", b'{"a": 1}')
    assert remote.files["state/x.json"] == b'{"a": 1}'
    other = DataStore(tmp_path / "b", remote)  # e.g. a fresh GitHub Actions runner
    assert json.loads(other.read_bytes("state/x.json") or b"") == {"a": 1}
    assert (tmp_path / "b" / "state" / "x.json").exists()
    with pytest.raises(ValueError, match="escapes"):
        other.write_bytes("../evil", b"")


def test_state_is_read_fresh_from_remote_not_from_a_stale_local_copy(tmp_path: Path) -> None:
    remote = FakeRemote()
    local = DataStore(tmp_path, remote)
    local.write_bytes(STATE_PATH, b'{"symbols": {}}')  # stale local copy
    remote.files[STATE_PATH] = BackfillState(completed_notified=True).model_dump_json().encode()
    assert load_state(local).completed_notified  # the runner's newer state wins


def test_raw_store_mirrors_under_raw_prefix(tmp_path: Path) -> None:
    remote = FakeRemote()
    RawStore(tmp_path, remote).save("tiingo", "prices-AAA", {"a": 1}, b"x", ext="csv")
    (key,) = remote.files
    assert key.startswith("raw/tiingo/")
    assert key.endswith(".csv")
