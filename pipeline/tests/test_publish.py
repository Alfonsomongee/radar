"""Publication to Postgres (SPEC §5): last 3 years, idempotent batches."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pandas as pd

from radar.normalize.cik import ResolvedInterval
from radar.publish import publish_fx, publish_macro, publish_prices, publish_reference


class FakeWriter:
    def __init__(self) -> None:
        self.calls: list[tuple[str, list[dict[str, Any]], str]] = []

    def upsert(self, table: str, rows: list[dict[str, Any]], on_conflict: str) -> None:
        self.calls.append((table, rows, on_conflict))


def test_prices_only_last_three_years_and_json_safe() -> None:
    as_of = date(2026, 11, 13)
    days = [as_of - timedelta(days=k) for k in (0, 1, 1200)]
    tr = [1.6, float("nan"), 1.0]
    df = pd.DataFrame({"date": days, "open": 1.0, "high": 2.0, "low": 0.5, "close": 1.5,
                       "tr_close": tr, "volume": [1e6, 2e6, 3e6]})  # fmt: skip
    w = FakeWriter()
    assert publish_prices(w, {"AAA": df}, as_of) == 2
    table, rows, key = w.calls[0]
    assert (table, key) == ("prices_daily", "symbol,date")
    assert rows[0]["date"] == "2026-11-13"
    assert rows[1]["close_tr"] is None  # NaN -> null
    assert isinstance(rows[0]["volume"], int)


def test_fx_and_reference_tables() -> None:
    w = FakeWriter()
    fx = pd.DataFrame({"date": [date(2026, 11, 12), date(2020, 1, 2)], "eurusd": [1.16, 1.12]})
    assert publish_fx(w, fx, date(2026, 11, 13)) == 1
    t = [ResolvedInterval("AAA", date(2012, 1, 3), None, "x", "0000000001", "A", "override")]
    n_t, n_h = publish_reference(w, t, {"AAA": {"cik": "0000000001", "gics_sector": "Energy"}})
    assert (n_t, n_h) == (1, 1)
    assert w.calls[-1][1][0]["end_date"] is None


def test_macro_long_format_skips_gaps_and_old_rows() -> None:
    w = FakeWriter()
    df = pd.DataFrame(
        {
            "date": [date(2026, 11, 12), date(2026, 11, 11), date(2020, 1, 2)],
            "T10Y2Y": [0.5, float("nan"), 1.0],
            "VIXCLS": [15.0, 16.0, 30.0],
        }
    )
    assert publish_macro(w, df, date(2026, 11, 13)) == 3
    table, rows, key = w.calls[0]
    assert (table, key) == ("macro_daily", "series,date")
    assert {r["series"] for r in rows} == {"T10Y2Y", "VIXCLS"}


def test_retry_transport_reconnects_after_a_dropped_connection() -> None:
    import httpx

    from radar.publish import retry_transport

    calls, reconnects, waits = [], [], []

    def call() -> str:
        calls.append(1)
        if len(calls) < 3:
            raise httpx.RemoteProtocolError("Server disconnected")
        return "ok"

    assert retry_transport(call, lambda: reconnects.append(1), waits.append) == "ok"
    assert len(calls) == 3
    assert len(reconnects) == 2
    assert waits == [2.0, 5.0]


def test_retry_transport_gives_up_and_does_not_retry_other_errors() -> None:
    import httpx
    import pytest

    from radar.publish import retry_transport

    def down() -> None:
        raise httpx.ConnectError("refused")

    with pytest.raises(httpx.ConnectError):
        retry_transport(down, lambda: None, lambda _: None, waits=(0.0, 0.0))

    n: list[int] = []

    def bad() -> None:
        n.append(1)
        raise ValueError("not a network error")

    with pytest.raises(ValueError, match="network"):
        retry_transport(bad, lambda: None, lambda _: None)
    assert n == [1]
