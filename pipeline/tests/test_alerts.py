from __future__ import annotations

from datetime import date

import numpy as np
import pandas as pd

from radar.alerts import (
    earnings_soon,
    entered_setup,
    held_stocks,
    holdings,
    new_filings,
    setup_missing,
)
from radar.notify.messages import context_alerts
from radar.strategy.params import StrategyParams


def _pullback(n_down: int, down: float = 0.01, n_up: int = 300) -> pd.DataFrame:
    """A steady uptrend with small waves, then ``n_down`` falling sessions on lower volume."""
    up = 100 * np.exp(np.cumsum(np.full(n_up, 0.003))) * (1 + 0.012 * np.sin(np.arange(n_up)))
    c = np.concatenate([up, up[-1] * np.exp(-np.cumsum(np.full(n_down, down)))])
    vol = np.concatenate([np.full(n_up, 1e6), np.full(n_down, 6e5)])
    d = pd.bdate_range("2025-01-01", periods=len(c))
    return pd.DataFrame({"date": [x.date() for x in d], "open": c, "high": c * 1.01,
                         "low": c * 0.99, "close": c, "volume": vol, "tr_close": c})  # fmt: skip


def test_a2_setup_reached_only_on_the_session_it_enters(params: StrategyParams) -> None:
    d = _pullback(5)
    assert setup_missing(params, d) == []
    assert setup_missing(params, d.iloc[:-1]) == ["P1"]
    assert entered_setup(params, d)
    # Still in the zone the next session: no second alert.
    assert setup_missing(params, _pullback(6, 0.01)) == []
    assert not entered_setup(params, _pullback(7, 0.008))


def test_a2_no_setup_in_a_plain_uptrend_or_short_history(params: StrategyParams) -> None:
    d = _pullback(0)
    assert "P1" in (setup_missing(params, d) or [])
    assert not entered_setup(params, d)
    assert setup_missing(params, d.iloc[:100]) is None


def test_holdings_net_buys_sells_and_swaps() -> None:
    txs = [
        {"instrument_id": "nvda", "quantity": 3, "status": "ok", "counter_instrument_id": "eur",
         "counter_quantity": -300},
        {"instrument_id": "nvda", "quantity": -1, "status": "ok"},
        {"instrument_id": "aapl", "quantity": 2, "status": "pending_review"},
        {"instrument_id": "msft", "quantity": 1, "status": "ok"},
        {"instrument_id": "msft", "quantity": -1, "status": "ok"},
    ]  # fmt: skip
    assert holdings(txs) == {"nvda": 2.0, "eur": -300.0, "msft": 0.0}
    ins = [{"id": "nvda", "kind": "accion", "ticker": "NVDA"},
           {"id": "msft", "kind": "accion", "ticker": "MSFT"},
           {"id": "eur", "kind": "efectivo", "ticker": "EUR"}]  # fmt: skip
    assert held_stocks(txs, ins) == ["NVDA"]


def test_a3_earnings_within_five_sessions() -> None:
    sess = [date(2026, 11, d) for d in (13, 16, 17, 18, 19, 20, 23, 24)]
    cal = [{"symbol": "NVDA", "date": "2026-11-17", "time": "amc"},
           {"symbol": "NVDA", "date": "2026-11-24", "time": None},
           {"symbol": "AAPL", "date": "2026-11-16", "time": "bmo"}]  # fmt: skip
    got = earnings_soon(["NVDA"], cal, date(2026, 11, 14), sess)
    assert [(e.symbol, e.day, e.time) for e in got] == [("NVDA", date(2026, 11, 17), "amc")]
    assert earnings_soon(["NVDA"], cal, date(2026, 11, 30), sess) == []


def test_b1_only_new_material_filings() -> None:
    rows = [{"accession_no": "a", "form": "8-K", "items": "5.02"},
            {"accession_no": "b", "form": "8-K", "items": "5.02"},
            {"accession_no": "c", "form": "10-Q", "items": None},
            {"accession_no": "d", "form": "NT 10-K", "items": None}]  # fmt: skip
    assert [r["accession_no"] for r in new_filings(rows, {"a"})] == ["b", "d"]


def test_context_message_in_spanish() -> None:
    txt = context_alerts(
        ["CVX"],
        [("NVDA", date(2026, 11, 17), "amc")],
        [{"symbol": "NVDA", "form": "8-K", "items": "5.02,9.01", "filed_at": "2026-11-12",
          "url": "https://www.sec.gov/x/"},
         {"symbol": "XYZ", "form": "NT 10-Q", "items": None, "filed_at": "2026-11-13"}],
    )  # fmt: skip
    assert txt is not None
    assert "NVDA: resultados el 2026-11-17 (tras el cierre)" in txt
    assert "NVDA: 8-K: cambio de consejeros o directivos (2026-11-12) https://www.sec.gov/x/" in txt
    assert "XYZ: aviso de presentación tardía del 10-Q" in txt
    assert "CVX" in txt
    assert "viernes" in txt
    assert context_alerts([], [], []) is None
