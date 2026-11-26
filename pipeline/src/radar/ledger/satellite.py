"""Daily EUR value of the real satellite (STRATEGY M1, M10). Pure.

M10 stops new entries when the satellite (EUR, daily close) is ≥ 15 % below its peak. By
design (2026-11-15), the satellite is the **real** portfolio: the executions recorded in
``positions``/``fills``, not the model portfolio. Its value on day ``d`` is

    capital_eur + realised P&L (EUR) + open positions at the close of ``d`` (EUR) - their cost

with every buy and sell converted at the EURUSD of its own fill and open positions at the
EURUSD of ``d``. ``capital_eur`` (``settings``) is the base the P&L is added to.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any


def _day(x: Any) -> date:
    return x if isinstance(x, date) else date.fromisoformat(str(x)[:10])


def satellite_equity_eur(
    capital_eur: float,
    positions: Sequence[Mapping[str, Any]],
    fills: Sequence[Mapping[str, Any]],
    closes: Mapping[str, Mapping[date, float]],  # symbol -> close (USD) by session
    eurusd: Mapping[date, float],
    days: Sequence[date],
) -> list[float]:
    """Satellite value on each of ``days`` (ascending); [] without fills."""
    sym = {str(p["id"]): str(p["symbol"]) for p in positions}
    fl = sorted((f for f in fills if str(f["position_id"]) in sym), key=lambda f: str(f["ts"]))
    if not fl:
        return []
    first = _day(fl[0]["ts"])
    out: list[float] = []
    last_fx: float | None = None
    last_px: dict[str, float] = {}
    for d in [x for x in days if x >= first]:
        last_fx = eurusd.get(d, last_fx)
        cash = 0.0  # EUR flows of the fills up to d
        qty: dict[str, float] = {}
        for f in fl:
            if _day(f["ts"]) > d:
                break
            s, q, px = sym[str(f["position_id"])], float(f["qty"]), float(f["price"])
            fx, fee = float(f["eurusd"]), float(f.get("fees") or 0.0)
            sign = 1.0 if f["side"] == "buy" else -1.0
            cash += (-sign * q * px - fee) / fx
            qty[s] = qty.get(s, 0.0) + sign * q
        value = 0.0
        for s, q in qty.items():
            c = closes.get(s, {}).get(d)
            if c is not None:
                last_px[s] = c
            if abs(q) > 1e-9 and s in last_px and last_fx:
                value += q * last_px[s] / last_fx
        out.append(capital_eur + cash + value)
    return out
