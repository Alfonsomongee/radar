"""Backtest engine (VALIDATION §3): week ends, accounting with costs, and an end-to-end run on
the live weekly/daily code with an injected signal."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date, timedelta
from typing import Any

import pandas as pd
import pytest

import radar.backtest.engine as engine
from radar.backtest.engine import Costs, account, metrics, run_backtest, week_ends
from radar.config import load_settings, load_strategy_params
from radar.ledger.state import signal_id, valid_until
from radar.normalize.prices import derive_series
from radar.strategy.params import StrategyParams
from radar.weekly_io import WeekInputs


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


def test_week_ends_take_the_last_session_of_each_week() -> None:
    days = [date(2016, 1, 4) + timedelta(days=i) for i in range(14)]
    sessions = [d for d in days if d.weekday() < 5 and d != date(2016, 1, 15)]  # Fri holiday
    assert week_ends(sessions, date(2016, 1, 4), date(2016, 1, 17)) == [
        date(2016, 1, 8), date(2016, 1, 14)]  # fmt: skip


def _sig(sym: str, t: date, shares: int | None, blocked: str | None = None) -> dict[str, Any]:
    return {"id": f"s-{sym}", "symbol": sym, "as_of": t.isoformat(), "blocked_by": blocked,
            "theo_shares": shares, "r_usd": 5.0}  # fmt: skip


def _ev(sym: str, kind: str, d: date, price: float, **detail: Any) -> dict[str, Any]:
    return {"signal_id": f"s-{sym}", "type": kind, "ts": f"{d.isoformat()}T21:00:00Z",
            "price": price, "detail": detail}  # fmt: skip


CAL = [date(2016, 3, 1) + timedelta(days=i) for i in range(10)]


def test_account_costs_partial_sale_and_stop() -> None:
    sigs = [_sig("AAA", CAL[0], 100), _sig("BBB", CAL[0], 50, blocked="V2")]
    evs = [
        _ev("AAA", "TRIGGERED", CAL[1], 100.0),
        _ev("AAA", "EARNINGS_REDUCE", CAL[3], 104.0, sold_fraction=0.5),
        _ev("AAA", "STOPPED", CAL[5], 99.0),
        _ev("AAA", "CLOSED", CAL[5], 99.0, rule="X1"),
    ]
    closes = {"AAA": {d: 100.0 + i for i, d in enumerate(CAL)}}
    eq, trades = account(sigs, evs, lambda s: closes.get(s, {}), CAL, 10_000.0, Costs())
    assert len(trades) == 1  # the blocked shadow is not traded
    tr = trades[0]
    buy = 100.0 * (1 + 7e-4)
    half = 50 * 104.0 * (1 - 7e-4)
    rest = 50 * 99.0 * (1 - 12e-4)  # stop: 10 bp slippage + 2 bp half spread
    assert tr.pnl_usd == pytest.approx(half + rest - 100 * buy - 3 * 1.0)
    assert tr.exit_rule == "X1"
    assert tr.r_multiple == pytest.approx(tr.pnl_usd / (5.0 * 100))
    assert eq[CAL[0]] == pytest.approx(10_000.0)
    assert eq[CAL[1]] == pytest.approx(10_000.0 - 100 * buy - 1 + 100 * 101.0)
    assert eq[CAL[-1]] == pytest.approx(10_000.0 + tr.pnl_usd)


def test_account_marks_open_trades_to_the_last_close() -> None:
    sigs = [_sig("AAA", CAL[0], 10)]
    evs = [_ev("AAA", "TRIGGERED", CAL[1], 100.0)]
    closes = {"AAA": dict.fromkeys(CAL, 110.0)}
    eq, trades = account(sigs, evs, lambda s: closes[s], CAL, 1_000.0, Costs(0, 0, 0, 0))
    assert trades[0].exit_date is None
    assert trades[0].pnl_usd == pytest.approx(100.0)
    assert eq[CAL[-1]] == pytest.approx(1_100.0)


# ---------------------------------------------------------------- end to end


def _series(
    sym: str, days: Sequence[date], path: Sequence[tuple[float, float, float, float]]
) -> Any:
    bars = pd.DataFrame({"symbol": sym, "date": list(days), "open": [x[0] for x in path],
                         "high": [x[1] for x in path], "low": [x[2] for x in path],
                         "close": [x[3] for x in path], "volume": 1e6})  # fmt: skip
    return derive_series(bars, [])


def test_run_backtest_fills_and_stops_an_injected_signal(
    p: StrategyParams, monkeypatch: pytest.MonkeyPatch
) -> None:
    days = [d.date() for d in pd.bdate_range("2015-01-01", "2016-03-31")]
    flat = [(100.0, 101.0, 99.0, 100.0)] * len(days)
    spy = _series("SPY", days, flat)
    weeks = week_ends(days, date(2016, 2, 1), date(2016, 3, 31))
    t0 = weeks[0]
    after = [d for d in days if d > t0]
    path = list(flat)
    i1 = days.index(after[0])
    path[i1] = (100.5, 102.0, 100.0, 101.5)  # triggers at 101
    i2 = days.index(after[6])
    path[i2] = (96.0, 96.0, 90.0, 91.0)  # gap below the 95 stop: filled at the open
    xyz = _series("XYZ", days, path)
    full = {"SPY": spy, "XYZ": xyz}
    sid = signal_id(p.version, t0, "XYZ")

    def inputs_at(t: date, extra: Sequence[str]) -> WeekInputs:
        pr = {s: d[[x <= t for x in d["date"]]].reset_index(drop=True) for s, d in full.items()}
        return WeekInputs(t, pr, {}, {}, ([], []), {}, {})

    real_weekly = engine.weekly_ledger

    def weekly(p_: Any, res: Any, inp: Any, led: Any, **kw: Any) -> Any:
        out = real_weekly(p_, res, inp, led, **kw)
        if res.t == t0:
            led.insert_new("signals", [{
                "id": sid, "symbol": "XYZ", "as_of": t0.isoformat(), "blocked_by": None,
                "trigger_price": 101.0, "limit_price": 103.0, "stop0": 95.0, "r_usd": 6.0,
                "atr": 2.0, "theo_shares": 100, "valid_until": valid_until(t0).isoformat(),
            }], "id")  # fmt: skip
        return out

    monkeypatch.setattr(engine, "weekly_ledger", weekly)
    res = run_backtest(p, weeks, days[-1], days, inputs_at, full.get, lambda _: 1.1,
                       capital_usd=100_000.0)  # fmt: skip
    kinds = [e["type"] for e in res.events if e["signal_id"] == sid]
    assert kinds[0] == "TRIGGERED"
    assert "CLOSED" in kinds
    [tr] = res.trades
    assert tr.entry_price == pytest.approx(101.0)
    assert tr.exit_price == pytest.approx(96.0 * (1 - 12e-4))
    assert tr.exit_rule == "X1"
    assert res.equity_usd[days[-1]] == pytest.approx(100_000.0 + tr.pnl_usd)
    m = metrics(res, dict.fromkeys(days, 100.0))
    assert m["closed_trades"] == 1
    assert m["max_drawdown"] < 0
    assert len(res.weekly_returns()) == len(weeks) - 1


def test_cli_refuses_the_test_period_and_mixed_ranges() -> None:
    import typer

    from radar.cli import backtest_period

    assert backtest_period(date(2014, 1, 1), date(2018, 12, 31)) == "development"
    assert backtest_period(date(2019, 1, 1), date(2021, 12, 31)) == "validation"
    for a, b in [(date(2021, 6, 1), date(2022, 3, 1)), (date(2023, 1, 1), date(2023, 6, 1)),
                 (date(2018, 6, 1), date(2019, 6, 1))]:  # fmt: skip
        with pytest.raises(typer.BadParameter):
            backtest_period(a, b)


def test_m10_satellite_equity_from_real_fills() -> None:
    from radar.ledger.satellite import satellite_equity_eur

    d = [date(2026, 1, 5) + timedelta(days=i) for i in range(4)]
    pos = [{"id": "p1", "symbol": "AAA"}]
    fills = [
        {"position_id": "p1", "ts": f"{d[0]}T15:00:00Z", "side": "buy", "qty": 10, "price": 100.0,
         "fees": 1.0, "eurusd": 1.0},
        {"position_id": "p1", "ts": f"{d[2]}T15:00:00Z", "side": "sell", "qty": 10, "price": 80.0,
         "fees": 1.0, "eurusd": 1.0},
    ]  # fmt: skip
    closes = {"AAA": {d[0]: 100.0, d[1]: 90.0, d[2]: 80.0, d[3]: 85.0}}
    eq = satellite_equity_eur(1_000.0, pos, fills, closes, dict.fromkeys(d, 1.0), d)
    assert eq == pytest.approx([999.0, 899.0, 798.0, 798.0])
    assert satellite_equity_eur(1_000.0, pos, [], closes, {}, d) == []


def test_m10_blocks_new_entries_after_a_15pct_drawdown(p: StrategyParams) -> None:
    from radar.regime import Regime
    from radar.strategy.sizing import Book, Candidate, allocate

    r = Regime("RISK_ON", True, 0.6, 0.9, 8, 0.01, 1.0, 3)
    c = [Candidate("AAA", "Industrials", 90.0, 100.0, 95.0, 2.0)]
    ok = allocate(p, r, Book(10_000.0, 1.1, []), c, burn_in=False,
                  equity_history_eur=[10_000.0, 9_000.0])  # fmt: skip
    hit = allocate(p, r, Book(10_000.0, 1.1, []), c, burn_in=False,
                   equity_history_eur=[10_000.0, 8_400.0])  # fmt: skip
    assert "M10" not in ok[0].reasons
    assert "M10" in hit[0].reasons
