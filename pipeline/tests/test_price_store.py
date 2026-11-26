"""Parquet price store: initial load, incremental update and fallback order (DATA §1)."""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path

import pandas as pd
import pytest

from radar.ingest.prices import (
    ACTIONS_DIR,
    PRICES_DIR,
    live_symbols,
    load_derived,
    merge_bars,
    update_prices,
)
from radar.normalize.cik import ResolvedInterval
from radar.providers.base import BAR_COLUMNS, CorporateAction, ProviderError, empty_bars
from radar.storage.parquet_store import DataStore

D0 = date(2026, 11, 2)
SESSIONS = [D0 + timedelta(days=k) for k in (0, 1, 2, 3, 4, 7, 8, 9)]


class FakeProvider:
    def __init__(self, name: str, have: dict[str, list[date]], fail: bool = False) -> None:
        self.name = name
        self.have = have
        self.fail = fail
        self.calls: list[tuple[tuple[str, ...], date, date]] = []

    def daily_bars(self, symbols: list[str], start: date, end: date) -> pd.DataFrame:
        self.calls.append((tuple(symbols), start, end))
        if self.fail:
            raise ProviderError(f"{self.name} down")
        rows = [{"symbol": s, "date": d, "open": 10.0, "high": 11.0, "low": 9.0, "close": 10.0,
                 "volume": 100.0}
                for s in symbols for d in self.have.get(s, []) if start <= d <= end]  # fmt: skip
        return pd.DataFrame(rows, columns=BAR_COLUMNS) if rows else empty_bars()

    def corporate_actions(
        self, symbols: list[str], start: date, end: date
    ) -> list[CorporateAction]:
        d = D0 + timedelta(days=2)
        if "AAA" in symbols and start <= d <= end:
            return [CorporateAction(symbol="AAA", kind="split", ex_date=d, ratio=2.0,
                                    source=self.name)]  # fmt: skip
        return []


@pytest.fixture
def store(tmp_path: Path) -> DataStore:
    return DataStore(tmp_path)


def test_initial_then_incremental_fetches_only_new_sessions(store: DataStore) -> None:
    alp = FakeProvider("alpaca", {"AAA": SESSIONS[:5], "SPY": SESSIONS[:5]})
    s = update_prices(store, [alp], ["AAA", "SPY"], SESSIONS[4], start=D0)
    assert s.updated == 2
    assert s.missing_latest == []
    alp.have = {"AAA": SESSIONS, "SPY": SESSIONS}
    s = update_prices(store, [alp], ["AAA", "SPY"], SESSIONS[-1], start=D0)
    assert alp.calls[-1][1] == SESSIONS[4] + timedelta(days=1)  # from the day after
    assert s.new_bars == 6
    df = store.read_parquet(f"{PRICES_DIR}/AAA.parquet")
    assert df is not None
    assert len(df) == len(SESSIONS)
    acts = store.read_parquet(f"{ACTIONS_DIR}/AAA.parquet")
    assert acts is not None
    assert len(acts) == 1  # the split is not duplicated on the second run


def test_fallback_order_alpaca_massive_yfinance(store: DataStore) -> None:
    alp = FakeProvider("alpaca", {"SPY": SESSIONS, "AAA": SESSIONS[:-1]})  # AAA lacks last
    mas = FakeProvider("massive", {}, fail=True)
    yf = FakeProvider("yfinance", {"AAA": SESSIONS})
    s = update_prices(store, [alp, mas, yf], ["AAA", "SPY"], SESSIONS[-1], start=D0)
    assert s.fallback_symbols == {"AAA": "yfinance"}
    assert s.by_source == {"alpaca": 1, "yfinance": 1}
    assert s.fallback_share(2) == 0.5
    assert s.missing_latest == []
    assert "AAA" not in s.errors


def test_symbol_without_latest_session_is_reported(store: DataStore) -> None:
    alp = FakeProvider("alpaca", {"SPY": SESSIONS, "OLD": SESSIONS[:3]})
    s = update_prices(store, [alp], ["OLD", "SPY"], SESSIONS[-1], start=D0)
    assert s.missing_latest == ["OLD"]


def test_load_derived_applies_stored_split(store: DataStore) -> None:
    alp = FakeProvider("alpaca", {"AAA": SESSIONS[:5]})
    update_prices(store, [alp], ["AAA"], SESSIONS[4], start=D0)
    d = load_derived(store, "AAA")
    assert d is not None
    assert len(d) == 5
    assert "tr_close" in d.columns


def test_merge_bars_replaces_refetched_session() -> None:
    old = pd.DataFrame({"date": [D0, D0 + timedelta(days=1)], "close": [1.0, 2.0]})
    new = pd.DataFrame({"date": [D0 + timedelta(days=1)], "close": [2.5]})
    assert list(merge_bars(old, new)["close"]) == [1.0, 2.5]


def test_live_symbols_are_open_intervals_plus_market_etfs() -> None:
    t = [ResolvedInterval("AAA", D0, None, "x", "1", "A", "override"),
         ResolvedInterval("OLD", D0, D0, "x", "2", "O", "override")]  # fmt: skip
    from radar.ingest.prices import MARKET_SYMBOLS

    assert live_symbols(t) == {"AAA": "1"} | dict.fromkeys(MARKET_SYMBOLS)


def test_last_closed_end_waits_for_sip_delay() -> None:
    from datetime import UTC, datetime

    from radar.ingest.prices import last_closed_end

    assert last_closed_end(datetime(2026, 11, 12, 19, 0, tzinfo=UTC)) == date(
        2026, 11, 11
    )  # 14:00 ET
    assert last_closed_end(datetime(2026, 11, 12, 21, 30, tzinfo=UTC)) == date(2026, 11, 12)


def test_massive_fallback_is_capped(store: DataStore) -> None:
    syms = [f"S{i:02d}" for i in range(25)]
    alp = FakeProvider("alpaca", {"SPY": SESSIONS})
    mas = FakeProvider("massive", dict.fromkeys(syms, SESSIONS))
    s = update_prices(store, [alp, mas], [*syms, "SPY"], SESSIONS[-1], start=D0)
    assert len(mas.calls) == 20
    assert len(s.missing_latest) == 5
