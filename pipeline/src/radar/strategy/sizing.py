"""Layer 4b - position size and portfolio limits M1-M10 (STRATEGY §7). Pure functions.

Money: capital is in EUR (M1); prices, stops and R are in USD; ``eurusd`` is USD per EUR.
Exposure, sector notional and open risk are measured in EUR against the capital.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field

import numpy as np
import numpy.typing as npt

from radar.regime import Regime
from radar.strategy.params import StrategyParams

Arr = npt.NDArray[np.float64]


def risk_per_trade(p: StrategyParams, regime: Regime, burn_in: bool) -> float:  # rule: M2
    """Regime risk, capped at the burn-in maximum while ``burn_in`` (settings.rodaje_until)."""
    r = regime.risk_per_trade
    return min(r, p.portfolio.M2.burn_in_max_risk) if burn_in else r


def target_weight(regime: Regime) -> float:  # rule: M3
    return 0.0 if regime.max_positions == 0 else regime.gross_exposure / regime.max_positions


def shares(
    capital_eur: float, risk: float, weight: float, eurusd: float, r_usd: float, trigger: float
) -> int:  # rule: M4
    """floor(min(C*risk*FX/R, C*w*FX/P_trigger)); 0 means the signal is not traded."""
    if r_usd <= 0 or trigger <= 0 or capital_eur <= 0:
        return 0
    by_risk = capital_eur * risk * eurusd / r_usd
    by_weight = capital_eur * weight * eurusd / trigger
    return max(0, math.floor(min(by_risk, by_weight) + 1e-9))


def correlation(a: Arr, b: Arr, window: int, min_common: int) -> float | None:  # rule: M8
    """Pearson correlation over the last ``window`` aligned daily TR returns.

    Uses the sessions where both returns exist; with fewer than ``min_common`` of them the
    correlation is N/A and M8 does not apply (ADR-0004 §9)."""
    n = min(len(a), len(b), window)
    x, y = np.asarray(a, dtype=np.float64)[-n:], np.asarray(b, dtype=np.float64)[-n:]
    ok = np.isfinite(x) & np.isfinite(y)
    if n == 0 or int(ok.sum()) < min_common:
        return None
    x, y = x[ok], y[ok]
    sx, sy = float(np.std(x)), float(np.std(y))
    if sx == 0 or sy == 0:
        return None
    return float(np.mean((x - x.mean()) * (y - y.mean())) / (sx * sy))


def drawdown(equity_eur: Sequence[float]) -> float:  # rule: M10
    """Drawdown of the last value from the running maximum (daily closes, EUR)."""
    peak = max(equity_eur)
    return 0.0 if peak <= 0 else 1.0 - equity_eur[-1] / peak


@dataclass(frozen=True)
class Holding:
    """An open position or a pending/accepted entry (USD prices)."""

    symbol: str
    sector: str
    shares: float
    price: float  # market price (positions) or trigger (pending entries)
    stop: float
    returns: Arr | None = None  # daily TR returns aligned to sessions, for M8


@dataclass(frozen=True)
class Candidate:
    symbol: str
    sector: str
    conviction: float
    trigger: float
    stop0: float
    atr14: float
    returns: Arr | None = None

    @property
    def r(self) -> float:
        return self.trigger - self.stop0


@dataclass(frozen=True)
class Decision:
    symbol: str
    accepted: bool
    shares: int
    reasons: tuple[str, ...]  # failed rules, empty if accepted


@dataclass
class Book:
    capital_eur: float
    eurusd: float
    holdings: list[Holding] = field(default_factory=lambda: list[Holding]())

    def notional_eur(self, sector: str | None = None) -> float:
        return (
            sum(h.shares * h.price for h in self.holdings if sector is None or h.sector == sector)
            / self.eurusd
        )

    def open_risk_eur(self) -> float:  # rule: M7
        return sum(max(0.0, h.price - h.stop) * h.shares for h in self.holdings) / self.eurusd


def priority(cands: Sequence[Candidate]) -> list[Candidate]:
    """ConvictionScore descending; ties broken by lower R/ATR14."""
    return sorted(cands, key=lambda c: (-c.conviction, c.r / c.atr14 if c.atr14 > 0 else math.inf))


def allocate(
    p: StrategyParams,
    regime: Regime,
    book: Book,
    candidates: Sequence[Candidate],
    *,
    burn_in: bool,
    equity_history_eur: Sequence[float],
) -> list[Decision]:
    """Applies M2-M10 to the candidates in priority order; accepted entries are added to
    a copy of the book so later candidates see them (M5-M9)."""
    pf = p.portfolio
    work = Book(book.capital_eur, book.eurusd, list(book.holdings))
    risk = risk_per_trade(p, regime, burn_in)
    weight = target_weight(regime)
    dd_stop = bool(equity_history_eur) and drawdown(equity_history_eur) >= pf.M10.max_drawdown
    new = 0
    out: list[Decision] = []
    for c in priority(candidates):
        reasons: list[str] = []
        n = shares(work.capital_eur, risk, weight, work.eurusd, c.r, c.trigger)
        if dd_stop:
            reasons.append("M10")
        if regime.max_new_per_week == 0 or new >= regime.max_new_per_week:
            reasons.append("M9")
        if n == 0:
            reasons.append("M4")
        cost_eur = n * c.trigger / work.eurusd
        cap = work.capital_eur
        if len(work.holdings) + 1 > regime.max_positions or (
            work.notional_eur() + cost_eur > regime.gross_exposure * cap + 1e-9
        ):
            reasons.append("M5")
        in_sector = sum(1 for h in work.holdings if h.sector == c.sector)
        if in_sector + 1 > pf.M6.max_positions_per_sector or (
            work.notional_eur(c.sector) + cost_eur > pf.M6.max_sector_notional * cap + 1e-9
        ):
            reasons.append("M6")
        if work.open_risk_eur() + n * c.r / work.eurusd > pf.M7.max_open_risk * cap + 1e-9:
            reasons.append("M7")
        if c.returns is not None:
            for h in work.holdings:
                if h.returns is None:
                    continue
                rho = correlation(
                    c.returns, h.returns, pf.M8.corr_window_sessions, pf.M8.min_common_sessions
                )
                if rho is not None and rho > pf.M8.max_corr:
                    reasons.append("M8")
                    break
        if reasons:
            out.append(Decision(c.symbol, False, n, tuple(reasons)))
            continue
        work.holdings.append(Holding(c.symbol, c.sector, n, c.trigger, c.stop0, c.returns))
        new += 1
        out.append(Decision(c.symbol, True, n, ()))
    return out
