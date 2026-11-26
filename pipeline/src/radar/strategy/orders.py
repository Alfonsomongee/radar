"""Entry order lifecycle and execution model E3-E7 (STRATEGY §5.4). Pure.

The same function is the live state machine and the backtest fill model.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Literal

OrderStatus = Literal["FILLED", "INVALIDATED", "EXPIRED", "GAPPED_OVER"]


@dataclass(frozen=True)
class Bar:
    date: date
    open: float
    high: float
    low: float
    close: float


@dataclass(frozen=True)
class OrderOutcome:
    status: OrderStatus
    fill_date: date | None = None
    fill_price: float | None = None
    triggered_on: date | None = None


def simulate_entry(week: list[Bar], trigger: float, limit: float, stop0: float) -> OrderOutcome:
    """Bars of the execution week (the sessions after ``t``, at most 5)."""
    triggered: date | None = None
    for b in week:
        if triggered is None:
            if b.high >= trigger:  # rule: E3
                triggered = b.date
                if b.open <= limit:  # rule: E4
                    return OrderOutcome("FILLED", b.date, max(b.open, trigger), triggered)
                if b.low <= limit:
                    return OrderOutcome("FILLED", b.date, limit, triggered)
                continue
            if b.close < stop0:  # rule: E5 (only before activation)
                return OrderOutcome("INVALIDATED")
        else:  # activated: limit order at P_limit until the end of the week (E3, E4)
            if b.low <= limit:
                return OrderOutcome("FILLED", b.date, min(b.open, limit), triggered)
    if triggered is not None:
        return OrderOutcome("GAPPED_OVER", triggered_on=triggered)  # rule: E4
    return OrderOutcome("EXPIRED")  # rule: E6


def realized_risk(fill_price: float, stop0: float) -> float:  # rule: E7
    """Actual risk per share when the fill is worse than P_trigger; Stop_0 never moves."""
    return fill_price - stop0
