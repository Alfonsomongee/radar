"""Signal state machine (SPEC §4.3): one test per transition."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from radar.ledger.state import (
    Earnings,
    Event,
    SessionInd,
    SignalRef,
    replay,
    signal_id,
    valid_until,
    x4_alert_due,
)
from radar.strategy.orders import Bar
from radar.strategy.params import StrategyParams

T = date(2026, 11, 6)  # Friday
SIG = SignalRef(id=signal_id("A-1.0", T, "XYZ"), symbol="XYZ", t=T, trigger=100.0,
                limit=102.0, stop0=95.0, atr14=2.0)  # fmt: skip


def sessions(n: int, start: date = date(2026, 11, 9)) -> list[date]:
    out, d = [], start
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


Row = tuple[float, float, float, float]


def bars(rows: list[Row], start: date = date(2026, 11, 9)) -> list[Bar]:
    return [Bar(d, *r) for d, r in zip(sessions(len(rows), start), rows, strict=True)]


QUIET = (98.0, 99.0, 97.0, 98.0)
FILL_DAY = (99.0, 101.0, 98.0, 100.5)


def kinds(ev: list[Event]) -> list[str]:
    return [e.type for e in ev]


def test_signal_id_is_deterministic_and_valid_until_is_next_friday() -> None:
    assert signal_id("A-1.0", T, "XYZ") == SIG.id
    assert signal_id("A-1.0", T, "ABC") != SIG.id
    assert valid_until(T) == date(2026, 11, 13)
    assert valid_until(date(2026, 11, 5)) == date(2026, 11, 13)  # Thursday t (holiday Friday)


def test_pending_until_the_week_is_complete(params: StrategyParams) -> None:
    ev, st = replay(params, SIG, bars([QUIET, QUIET]), {})
    assert ev == []
    assert st.status == "PENDING"


def test_pending_to_expired_e6(params: StrategyParams) -> None:
    ev, st = replay(params, SIG, bars([QUIET] * 5), {})
    assert kinds(ev) == ["EXPIRED"]
    assert ev[0].day == date(2026, 11, 13)
    assert st.status == "EXPIRED"


def test_pending_to_invalidated_e5(params: StrategyParams) -> None:
    ev, st = replay(params, SIG, bars([QUIET, (97, 98, 93, 94)]), {})
    assert kinds(ev) == ["INVALIDATED"]
    assert ev[0].day == date(2026, 11, 10)
    assert st.status == "INVALIDATED"


def test_pending_to_gapped_over_e4(params: StrategyParams) -> None:
    ev, st = replay(params, SIG, bars([(105, 108, 103, 106)] * 5), {})
    assert kinds(ev) == ["GAPPED_OVER"]
    assert st.status == "GAPPED_OVER"


def test_pending_to_triggered_e3_e4(params: StrategyParams) -> None:
    ev, st = replay(params, SIG, bars([QUIET, FILL_DAY]), {})
    assert kinds(ev) == ["TRIGGERED"]
    assert ev[0].price == pytest.approx(100.0)
    assert ev[0].detail["realized_risk"] == pytest.approx(5.0)
    assert st.status == "TRIGGERED"
    assert st.broker_stop == pytest.approx(95.0)


def test_triggered_to_stopped_x1(params: StrategyParams) -> None:
    ev, st = replay(params, SIG, bars([FILL_DAY, (96, 97, 94, 94.5)]), {})
    assert kinds(ev) == ["TRIGGERED", "STOPPED", "CLOSED"]
    assert ev[1].price == pytest.approx(95.0)
    assert st.status == "CLOSED"
    assert st.exit_rule == "X1"


def test_stop_gap_fills_at_the_open(params: StrategyParams) -> None:
    ev, _ = replay(params, SIG, bars([FILL_DAY, (90, 91, 89, 90)]), {})
    assert ev[1].price == pytest.approx(90.0)


def test_breakeven_x3_and_chandelier_raise_x2(params: StrategyParams) -> None:
    b = bars([FILL_DAY, (104, 108, 103, 108)])
    ind = {x.date: SessionInd(atr14=2.0, atr22=2.0, d50=1.0) for x in b}
    ev, st = replay(params, SIG, b, ind)
    # fill day: HHE 101 - 3 * 2 = 95 = Stop_0, no raise; next day close 108 >= 107.5
    assert kinds(ev) == ["TRIGGERED", "BE", "STOP_RAISED"]
    assert st.breakeven == pytest.approx(100.0)
    assert st.broker_stop == pytest.approx(102.0)  # 108 - 3 * 2


def test_stop_never_moves_down(params: StrategyParams) -> None:
    b = bars([FILL_DAY, (104, 108, 103, 106), (105, 106, 104, 105)])
    ind = {x.date: SessionInd(atr14=2.0, atr22=4.0, d50=1.0) for x in b}
    _, st = replay(params, SIG, b, ind)
    assert st.system_stop == pytest.approx(max(95.0, 108 - 12))


def test_weekly_exit_closes_at_next_open(params: StrategyParams) -> None:
    b = bars([FILL_DAY, (101, 102, 100, 101), (100.5, 101, 99, 100)])
    review = Event(SIG.id, "TREND_EXIT", b[1].date)
    ev, st = replay(params, SIG, b, {}, weekly_exits=[review])
    assert kinds(ev) == ["TRIGGERED", "CLOSED"]
    assert ev[-1].day == b[2].date
    assert ev[-1].price == pytest.approx(100.5)
    assert st.exit_rule == "TREND_EXIT"


def test_earnings_reduce_x4_sells_half_below_one_r(params: StrategyParams) -> None:
    b = bars([FILL_DAY, (101, 102, 100, 101), (101, 103, 100, 102)])
    cal = [x.date for x in b] + sessions(5, b[-1].date + timedelta(days=1))
    rep = Earnings(report_date=b[2].date, timing="amc")  # sold at the open of b[2]
    ev, st = replay(params, SIG, b, {}, earnings=[rep], sessions=cal)
    assert kinds(ev) == ["TRIGGERED", "EARNINGS_REDUCE"]
    assert ev[1].price == pytest.approx(101.0)
    assert st.fraction == pytest.approx(0.5)


def test_earnings_hold_when_gain_at_least_one_r(params: StrategyParams) -> None:
    b = bars([FILL_DAY, (104, 106, 104, 105.5), (105, 106, 104, 105)])
    cal = [x.date for x in b]
    rep = Earnings(report_date=b[2].date, timing="dmh")
    ev, _ = replay(params, SIG, b, {}, earnings=[rep], sessions=cal)
    assert "EARNINGS_REDUCE" not in kinds(ev)


def test_x4_alert_the_day_before(params: StrategyParams) -> None:
    b = bars([FILL_DAY, (101, 102, 100, 101)])
    cal = [x.date for x in b] + sessions(3, b[-1].date + timedelta(days=1))
    _, st = replay(params, SIG, b, {})
    rep = Earnings(report_date=cal[3], timing="bmo")  # sell at the open of cal[2]
    assert x4_alert_due(params, st, SIG.r, 101.0, cal[2], cal, [rep]) == rep
    assert x4_alert_due(params, st, SIG.r, 106.0, cal[2], cal, [rep]) is None


def test_replay_is_idempotent(params: StrategyParams) -> None:
    b = bars([FILL_DAY, (104, 108, 103, 108), (96, 97, 90, 91)])
    ind = {x.date: SessionInd(2.0, 2.0, 1.0) for x in b}
    a, _ = replay(params, SIG, b, ind)
    c, _ = replay(params, SIG, b, ind)
    assert [e.id for e in a] == [e.id for e in c]
    assert len({e.id for e in a}) == len(a)
