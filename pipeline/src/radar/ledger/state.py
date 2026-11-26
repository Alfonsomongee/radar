"""Signal state machine (SPEC §4.3; STRATEGY §5.4, §8). Pure: no I/O, no clock.

The event list of a signal is a deterministic function of its immutable record, the
bars after ``t`` and the weekly exit decisions already recorded. :func:`replay`
rebuilds it from scratch every day and the caller appends only the events it has not
stored yet (ids are deterministic, so a re-run inserts nothing new).

Within a session the order is: open (weekly exit due -> close everything; X4 -> sell
half), intraday (broker stop X1), close (breakeven X3, Chandelier X2 and broker update).
On the fill session the stop is checked against that session's low: the intraday order
of the fill and the low is unknown, and the conservative reading is that both happened.

R is always the planned K3 risk (P_trigger - Stop_0); the realised risk of a worse fill
(E7) is recorded in the TRIGGERED event.
"""

from __future__ import annotations

import dataclasses
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Literal

from radar.strategy.exits import Timing, x4_sell_half, x4_sell_session
from radar.strategy.orders import Bar, realized_risk, simulate_entry
from radar.strategy.params import StrategyParams
from radar.strategy.stops import (
    breakeven_reached,
    broker_update_needed,
    chandelier_k,
    chandelier_update,
)

EventType = Literal[
    "TRIGGERED", "INVALIDATED", "EXPIRED", "GAPPED_OVER",
    "BE", "STOP_RAISED", "STOPPED", "EARNINGS_REDUCE",
    "FUND_EXIT", "CONVICTION_EXIT", "TREND_EXIT", "TIME_EXIT", "CLOSED",
]  # fmt: skip
Status = Literal["PENDING", "TRIGGERED", "INVALIDATED", "EXPIRED", "GAPPED_OVER", "CLOSED"]
WEEKLY_EXITS: dict[str, EventType] = {"X5": "FUND_EXIT", "X6": "CONVICTION_EXIT",
                                      "X7": "TREND_EXIT", "X8": "TIME_EXIT"}  # fmt: skip
NAMESPACE = uuid.UUID("6f1c2a52-58a4-4c1e-9a43-2f0b8f3e6d11")


def signal_id(strategy_version: str, t: date, symbol: str) -> str:
    """Deterministic: re-running the same week cannot create a second signal."""
    return str(uuid.uuid5(NAMESPACE, f"{strategy_version}|{t.isoformat()}|{symbol}"))


def valid_until(t: date) -> date:
    """Last calendar day of the execution week: the Friday of the week after ``t``."""
    return t + timedelta(days=(4 - t.weekday()) % 7 + 7)


@dataclass(frozen=True)
class SignalRef:
    id: str
    symbol: str
    t: date
    trigger: float
    limit: float
    stop0: float
    atr14: float
    entry_mode: str = "stop_limit"  # "open": M3 of the ablation, fill at the next open (ADR-0013)

    @property
    def r(self) -> float:  # rule: K3
        return self.trigger - self.stop0

    @property
    def valid_until(self) -> date:
        return valid_until(self.t)


@dataclass(frozen=True)
class Event:
    signal_id: str
    type: EventType
    day: date
    price: float | None = None
    detail: dict[str, Any] = field(default_factory=lambda: dict[str, Any]())

    @property
    def id(self) -> str:
        return str(uuid.uuid5(NAMESPACE, f"{self.signal_id}|{self.type}|{self.day.isoformat()}"))


@dataclass(frozen=True)
class SessionInd:
    """Indicators of one session ``s`` (computed on the full series up to ``s``)."""

    atr14: float
    atr22: float
    d50: float


@dataclass(frozen=True)
class Earnings:
    report_date: date
    timing: Timing


@dataclass
class State:
    status: Status = "PENDING"
    fill_date: date | None = None
    fill_price: float | None = None
    broker_stop: float | None = None
    system_stop: float | None = None
    breakeven: float | None = None
    fraction: float = 1.0
    highest: float | None = None
    sessions_held: int = 0
    mfe_r: float = 0.0
    exit_price: float | None = None
    exit_date: date | None = None
    exit_rule: str | None = None


def replay(
    p: StrategyParams,
    sig: SignalRef,
    bars: Sequence[Bar],
    ind: Mapping[date, SessionInd],
    *,
    stress: Callable[[date], bool] = lambda _: False,
    earnings: Sequence[Earnings] = (),
    weekly_exits: Sequence[Event] = (),
    sessions: Sequence[date] = (),
) -> tuple[list[Event], State]:
    """All events of ``sig`` given the bars after ``t`` (ascending, up to today).

    ``weekly_exits``: FUND/CONVICTION/TREND/TIME_EXIT events recorded by the weekly
    review on day ``t'``; the position is closed at the open of the next session.
    ``sessions``: trading calendar (past and known future) for X4.
    """
    bars = [b for b in bars if b.date > sig.t]
    st = State()
    ev: list[Event] = []

    def add(kind: EventType, day: date, price: float | None, **detail: Any) -> None:
        ev.append(Event(sig.id, kind, day, price, dict(detail)))

    # ---------------------------------------------------------------- entry (E3-E7)
    if sig.entry_mode == "open":  # ADR-0013 M3: market order at the next open, K2 on the fill
        if not bars:
            return ev, st
        o = bars[0].open
        stop0 = min(sig.stop0, o - p.initial_stop.K2.min_r_atr * sig.atr14)
        sig = dataclasses.replace(sig, trigger=o, limit=o, stop0=stop0, entry_mode="filled_open")
        bars = list(bars)
    week = [b for b in bars if b.date <= sig.valid_until]
    out = simulate_entry(week, sig.trigger, sig.limit, sig.stop0)
    complete = bool(bars) and bars[-1].date >= sig.valid_until
    if out.status == "INVALIDATED":
        day = next(b.date for b in week if b.close < sig.stop0)
        add("INVALIDATED", day, None)
        st.status = "INVALIDATED"
        return ev, st
    if out.status != "FILLED" or out.fill_date is None or out.fill_price is None:
        if complete and out.status in ("EXPIRED", "GAPPED_OVER"):
            kind: Literal["EXPIRED", "GAPPED_OVER"] = (
                "EXPIRED" if out.status == "EXPIRED" else "GAPPED_OVER"
            )
            add(kind, max(b.date for b in week) if week else sig.valid_until, None)
            st.status = kind
        return ev, st
    fill, fill_date, r = out.fill_price, out.fill_date, sig.r
    add("TRIGGERED", fill_date, fill, realized_risk=realized_risk(fill, sig.stop0),
        triggered_on=out.triggered_on.isoformat() if out.triggered_on else None)  # fmt: skip
    st.status, st.fill_date, st.fill_price = "TRIGGERED", fill_date, fill
    st.broker_stop = st.system_stop = sig.stop0
    broker, system = sig.stop0, sig.stop0

    # ---------------------------------------------------------------- position (X1-X4)
    x4_days = {
        d: e
        for e in earnings
        if (d := x4_sell_session(p, sessions, e.report_date, e.timing)) is not None
        and d > fill_date
    }
    due = sorted(weekly_exits, key=lambda e: e.day)
    prev_close: float | None = None
    for b in bars:
        if b.date < fill_date:
            continue
        first = b.date == fill_date
        if not first:
            st.sessions_held += 1
            # open: weekly exit decided at a review before this session
            pend = next((e for e in due if e.day < b.date), None)
            if pend is not None:
                add("CLOSED", b.date, b.open, rule=pend.type, fraction=st.fraction)
                _close(st, b.date, b.open, pend.type)
                break
            x4 = x4_days.get(b.date)
            if (
                x4 is not None
                and st.fraction == 1.0
                and prev_close is not None
                and x4_sell_half(p, prev_close, fill, r)  # rule: X4
            ):
                add("EARNINGS_REDUCE", b.date, b.open,
                    report_date=x4.report_date.isoformat(),
                    sold_fraction=p.exits.X4.sell_fraction)  # fmt: skip
                st.fraction -= st.fraction * p.exits.X4.sell_fraction
        # intraday: broker stop (X1)
        stop = broker
        if b.low <= stop:
            px = min(b.open, stop) if not first else stop
            add("STOPPED", b.date, px, stop=stop, fraction=st.fraction)
            add("CLOSED", b.date, px, rule="X1", fraction=st.fraction)
            _close(st, b.date, px, "X1")
            break
        # close: MFE, breakeven (X3), Chandelier (X2), broker update
        st.highest = b.high if st.highest is None else max(st.highest, b.high)
        st.mfe_r = max(st.mfe_r, (st.highest - fill) / r) if r > 0 else st.mfe_r
        i = ind.get(b.date)
        if st.breakeven is None and breakeven_reached(p, b.close, fill, r):
            st.breakeven = fill
            add("BE", b.date, fill)
        if i is not None:
            k = chandelier_k(p, stress(b.date), i.d50)
            system = chandelier_update(p, system, st.highest, i.atr22, k, st.breakeven)
            st.system_stop = system
            if broker_update_needed(p, system, stop, i.atr14):
                broker = st.broker_stop = system
                add("STOP_RAISED", b.date, system, previous=stop, k=k)
        prev_close = b.close
    return ev, st


def _close(st: State, day: date, price: float, rule: str) -> None:
    st.status, st.exit_date, st.exit_price, st.exit_rule = "CLOSED", day, price, rule


def x4_alert_due(
    p: StrategyParams,
    st: State,
    r: float,
    close_today: float,
    next_session: date | None,
    sessions: Sequence[date],
    earnings: Sequence[Earnings],
) -> Earnings | None:
    """Daily notice "venta de la mitad mañana" (SPEC §4.3): the next session is the X4
    sell session of a report and today's gain is below +1R."""
    if st.status != "TRIGGERED" or st.fill_price is None or next_session is None:
        return None
    if st.fraction < 1.0:
        return None
    for e in earnings:
        if x4_sell_session(p, sessions, e.report_date, e.timing) == next_session:
            return e if x4_sell_half(p, close_today, st.fill_price, r) else None
    return None
