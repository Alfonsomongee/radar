"""Watchlist (STRATEGY §5.6, informative): C1-C4 met, setup P1-P4 incomplete.

For each failing P rule it gives the value and the distance to the threshold, e.g.
``P1: D50 = +1,9, necesita ≤ +0,5``. It never generates orders. Pure.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from radar.strategy.params import StrategyParams
from radar.strategy.setup_a import Check


@dataclass(frozen=True)
class Gap:
    rule: str
    value: float | None
    target: str  # e.g. "≤ +0,5"
    distance: float | None  # how far the value is from passing (>= 0), None if N/A

    def text(self) -> str:
        names = {"P1": "D50", "P2": "máx. D50 (20 sesiones)", "P3": "mín. RSI (5 sesiones)",
                 "P4": "V5/V50"}  # fmt: skip
        v = "N/A" if self.value is None else _es(self.value, signed=self.rule in ("P1", "P2"))
        return f"{self.rule}: {names.get(self.rule, self.rule)} = {v}, necesita {self.target}"


def _es(x: float, signed: bool = False) -> str:
    s = f"{x:+.1f}" if signed else f"{x:.2f}" if abs(x) < 10 else f"{x:.1f}"
    return s.replace(".", ",")


def gaps(p: StrategyParams, checks: Sequence[Check]) -> list[Gap]:
    out: list[Gap] = []
    s = p.setup
    for c in checks:
        if c.passed:
            continue
        v = c.value
        if c.rule == "P1":
            lo, hi = s.P1.d50_range
            d = None if v is None else (v - hi if v > hi else lo - v)
            out.append(Gap("P1", v, f"entre {_es(lo, True)} y {_es(hi, True)}", d))
        elif c.rule == "P2":
            thr = s.P2.min_max_d50
            out.append(Gap("P2", v, f"≥ {_es(thr, True)}", None if v is None else thr - v))
        elif c.rule == "P3":
            lo, hi = s.P3.min_rsi_range
            d = None if v is None else (v - hi if v > hi else lo - v)
            out.append(Gap("P3", v, f"entre {lo:g} y {hi:g}", d))
        elif c.rule == "P4":
            r = s.P4.max_ratio
            out.append(Gap("P4", v, f"≤ {_es(r)}", None if v is None else v - r))
    return out


def on_watchlist(selection: Sequence[Check], setup: Sequence[Check]) -> bool:
    """C1-C4 all met and at least one P rule failing."""
    return all(c.passed for c in selection) and not all(c.passed for c in setup)
