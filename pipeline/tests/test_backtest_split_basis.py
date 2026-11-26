"""Backtest market cap on one split basis (STRATEGY F5-F7; ADR-0002 §2.3 data layer).

The Tiingo series is derived once with all its splits, so at ``t`` the price is on the basis
of the series' last day. The shares must use that same basis: with the basis of ``t`` a
company that splits after ``t`` (NVDA: 4:1 in 2021, 10:1 in 2024) would show a market cap
40x too small in 2019 and look extremely cheap, a look-ahead that favours future winners.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pandas as pd
import pytest

from radar.backtest.data import HistoricalData
from radar.features.fundamentals import market_cap
from radar.ingest.fundamentals import FACTS_DIR
from radar.ingest.tiingo_backfill import BARS_DIR, BackfillState
from radar.normalize.cik import ResolvedInterval
from radar.storage.parquet_store import DataStore

GOLDEN = Path(__file__).parent / "fixtures" / "golden"
CIK = "0001045810"
SPLITS = {date(2021, 7, 20): 4.0, date(2024, 6, 10): 10.0}


def _raw_bars() -> pd.DataFrame:
    days = [d.date() for d in pd.bdate_range("2018-01-02", "2024-12-31")]

    def px(d: date) -> float:  # constant 160 on the basis of each day (raw, unadjusted)
        return (
            160.0
            / (4.0 if d >= date(2021, 7, 20) else 1.0)
            / (10.0 if d >= date(2024, 6, 10) else 1.0)
        )

    return pd.DataFrame({
        "symbol": "NVDA", "date": days, "open": [px(d) for d in days],
        "high": [px(d) for d in days], "low": [px(d) for d in days],
        "close": [px(d) for d in days], "volume": 1e7,
        "split_factor": [SPLITS.get(d, 1.0) for d in days], "div_cash": 0.0,
    })  # fmt: skip


@pytest.fixture
def hd(tmp_path: Path) -> HistoricalData:
    store = DataStore(tmp_path)
    store.write_parquet(f"{BARS_DIR}/NVDA.parquet", _raw_bars())
    store.write_parquet(f"{FACTS_DIR}/{CIK}.parquet", pd.read_csv(GOLDEN / "NVDA_facts.csv.gz"))
    iv = ResolvedInterval("NVDA", date(2012, 1, 1), None, "x", CIK, "NVIDIA Corp", "datasets")
    state = BackfillState.model_validate({"symbols": {"NVDA": {"status": "done", "intervals": [
        {"start": "2012-01-01", "end": None, "cik": CIK, "status": "ok",
         "first": "2018-01-02", "last": "2024-12-31"}]}}})  # fmt: skip
    return HistoricalData(store, [iv], state, {"NVDA": "Information Technology"})


def test_market_cap_uses_the_price_series_split_basis(hd: HistoricalData) -> None:
    t = date(2019, 6, 28)
    inp = hd.inputs_at(t, ())
    close = float(inp.prices["NVDA"]["close"].iloc[-1])
    assert close == pytest.approx(4.0)  # 160 / 40: the series carries the later splits
    v = inp.views["NVDA"]
    assert v is not None
    cap = market_cap(close, v)
    assert cap is not None
    # NVDA had ~610 M shares in mid-2019 at ~160 USD: ~100 B USD, not ~2.4 B
    assert 80e9 < cap < 120e9


def test_x5_reference_view_uses_the_same_basis(hd: HistoricalData) -> None:
    t = date(2021, 9, 30)
    now = hd.inputs_at(t, ()).views["NVDA"]  # also binds the series, as the engine does
    assert now is not None
    assert now.ttm is not None
    then = hd.view_then_fn(t)("NVDA", now.ttm.end)
    assert then is not None
    assert then.shares_outstanding is not None
    # a 2020 view: ~617 M raw shares x 40 (both later splits), as the price series
    assert 22e9 < then.shares_outstanding < 27e9
    assert then.ttm is not None
    assert then.ttm.end == date(2020, 7, 26)  # Q2 FY2021: 4 fiscal quarters before 2021-08-01


def test_reference_view_is_the_first_publication_not_the_comparative() -> None:
    """X5 roic_lookback_basis: fiscal_quarters_as_first_reported. The Q2 FY2022 10-Q (Aug 2021)
    repeats Q2 FY2021 as a comparative; dating it by that copy returned no view at all."""
    from radar.normalize.xbrl import PointInTime
    from radar.weekly_io import reference_view

    f = pd.read_csv(GOLDEN / "NVDA_facts.csv.gz")
    for c in ("start", "end", "available_date"):
        f[c] = [None if pd.isna(x) else pd.Timestamp(x).date() for x in f[c]]
    pit = PointInTime(f)
    first = pit.first_available("revenue", date(2020, 7, 26))
    assert first is not None
    assert date(2020, 8, 19) <= first <= date(2020, 8, 21)
    v = reference_view(pit, date(2021, 9, 30), date(2021, 8, 1), lambda d: 1.0)
    assert v is not None
    assert v.ttm is not None
    assert v.ttm.end == date(2020, 7, 26)
    # not visible before it was published
    assert reference_view(pit, first, date(2021, 8, 1), lambda d: 1.0) is None


def test_snapshot_cache_returns_the_same_facts_as_a_fresh_build() -> None:
    from radar.normalize.fundamentals_view import build_view
    from radar.normalize.xbrl import PointInTime, Snapshot

    f = pd.read_csv(GOLDEN / "NVDA_facts.csv.gz")
    for c in ("start", "end", "available_date"):
        f[c] = [None if pd.isna(x) else pd.Timestamp(x).date() for x in f[c]]
    pit = PointInTime(f)
    for t in (date(2016, 3, 4), date(2019, 6, 28), date(2019, 7, 5), date(2024, 6, 14)):
        fresh = Snapshot(pit.facts[pit.facts["available_date"] < t])
        assert build_view(pit.as_of(t), t) == build_view(fresh, t)
    # same known facts -> the same snapshot object, rebuilt only after a new filing
    assert pit.as_of(date(2019, 7, 1)) is pit.as_of(date(2019, 7, 2))
