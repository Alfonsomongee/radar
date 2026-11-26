"""Weekly cross-section: eligibility, scores, regime, selection, setup and vetoes.

The rules live in ``strategy/``, ``features/`` and ``scoring.py`` (pure); this module only
assembles their inputs for one session ``t`` (the last close of the week) and collects
the outputs. Inputs are already point in time: price series end at ``t`` and the XBRL
snapshot only holds facts available before ``t`` (DATA §4).
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date

import numpy as np
import pandas as pd

from radar.features.fundamentals import FundamentalView, raw_metrics
from radar.features.indicators import (
    adv,
    atr,
    breadth,
    d50,
    log_regression,
    ma_state,
    momentum,
    rsi,
    sma,
)
from radar.features.literature import (
    abr,
    cop_assets,
    droe,
    info_discreteness,
    monthly_returns,
    residual_momentum,
    sue,
)
from radar.normalize.earnings import EarningsEvent, last_event, next_event
from radar.normalize.symbols import secondary_classes
from radar.regime import Regime, classify_regime, vix_ratio5
from radar.scoring import ScoreRow, compute_scores
from radar.strategy.eligibility import EligibilityInput, EligibilityResult, evaluate
from radar.strategy.params import StrategyParams
from radar.strategy.setup_a import Check, c1, c2, c3, c4, setup_checks
from radar.strategy.stops import initial_stop, limit_price, risk_per_share, trigger_price
from radar.strategy.vetoes import v1, v2, v3, v4
from radar.strategy.watchlist import Gap, gaps, on_watchlist


@dataclass(frozen=True)
class Variant:
    """Ablation hooks (ADR-0013); the default changes nothing (live = M6).

    * ``fixed_regime``: every regime effect off, the RISK_ON limits always (M3-M5);
    * ``skip_setup``: setup rules treated as passed (M4: P4; M3: P1-P4);
    * ``market_open``: entry at the next open instead of the stop-limit (M3): no V2/V3, the
      signal carries the K1 stop and K2 is applied to the fill price;
    * ``literature``: one literature variant of the conviction score (ADR-0009 A1-A3,
      ADR-0017 A5-A8), see ``radar.scoring.LITERATURE_VARIANTS``.
    """

    fixed_regime: bool = False
    skip_setup: frozenset[str] = frozenset()
    market_open: bool = False
    literature: str | None = None


LIVE = Variant()


@dataclass(frozen=True)
class PriceFeatures:
    sessions: int
    close: float
    adv50: float | None
    atr14: float | None
    f11: float | None
    f12: float | None
    beta: float | None
    r2: float | None
    ma_state: float | None
    above_sma200: bool | None


@dataclass
class Candidate:
    symbol: str
    selection: list[Check]
    setup: list[Check]
    vetoes: list[str]
    trigger: float | None = None
    limit: float | None = None
    stop0: float | None = None
    r: float | None = None
    atr14: float | None = None
    gaps: list[Gap] = field(default_factory=lambda: list[Gap]())
    entry_mode: str = "stop_limit"  # "open" for M3 (ADR-0013)

    @property
    def is_signal(self) -> bool:
        return (all(c.passed for c in self.selection) and all(c.passed for c in self.setup)
                and not self.vetoes)  # fmt: skip


@dataclass
class WeekResult:
    t: date
    regime: Regime
    eligibility: list[EligibilityResult]
    scores: list[ScoreRow]
    candidates: list[Candidate]
    na_blocks: dict[str, list[str]]
    inputs: dict[str, EligibilityInput]
    raw: dict[str, dict[str, float | None]] = field(
        default_factory=lambda: dict[str, dict[str, float | None]]()
    )  # raw metrics F1-F14 and inputs per member (for the ledger and scores_weekly)
    checks: dict[str, tuple[list[Check], list[Check]]] = field(
        default_factory=lambda: dict[str, tuple[list[Check], list[Check]]]()
    )  # selection (C1-C4) and setup (P1-P4) of every eligible member, for the funnel (context)

    @property
    def eligible(self) -> list[str]:
        return [e.symbol for e in self.eligibility if e.eligible]

    @property
    def signals(self) -> list[Candidate]:
        return [c for c in self.candidates if c.is_signal]

    @property
    def watchlist(self) -> list[Candidate]:
        return [c for c in self.candidates if on_watchlist(c.selection, c.setup)]


def _f(x: float) -> float | None:
    return x if math.isfinite(x) else None


def price_features(p: StrategyParams, d: pd.DataFrame) -> PriceFeatures:
    """``d``: derived series up to ``t`` (operating OHLCV and ``tr_close``)."""
    c = d["close"].to_numpy(dtype=float)
    h, lo = d["high"].to_numpy(dtype=float), d["low"].to_numpy(dtype=float)
    v, tr = d["volume"].to_numpy(dtype=float), d["tr_close"].to_numpy(dtype=float)
    f = p.factors
    s50, s200 = sma(c, f.F14.sma_fast), sma(c, f.F14.sma_slow)
    reg = log_regression(tr, f.F13.window_sessions, f.F13.annualization)
    a = atr(h, lo, c, p.indicators.atr_period)
    return PriceFeatures(
        sessions=len(c),
        close=float(c[-1]),
        adv50=_f(float(adv(c, v, 50)[-1])),
        atr14=_f(float(a[-1])),
        f11=momentum(tr, f.F11.skip_sessions, f.F11.lookback_sessions),
        f12=momentum(tr, f.F12.skip_sessions, f.F12.lookback_sessions),
        beta=None if reg is None else reg[0],
        r2=None if reg is None else reg[1],
        ma_state=ma_state(float(c[-1]), float(s50[-1]), float(s200[-1]), f.F14.pullback_value),
        above_sma200=None if not math.isfinite(s200[-1]) else bool(c[-1] > s200[-1]),
    )


def compute_week(
    p: StrategyParams,
    t: date,
    prices: Mapping[str, pd.DataFrame],
    views: Mapping[str, FundamentalView | None],
    members: Mapping[str, tuple[str | None, str | None]],  # symbol -> (cik, GICS sector)
    vix: tuple[Sequence[float | None], Sequence[float | None]],
    dq_flags: Mapping[str, Sequence[str]],
    earnings: Mapping[str, Sequence[EarningsEvent]],
    next_sessions: Sequence[date],
    variant: Variant = LIVE,
    ff3_monthly: Mapping[date, tuple[float, float, float, float]] | None = None,
) -> WeekResult:
    """``ff3_monthly``: month -> (mkt_rf, smb, hml, rf), needed only by variant A1."""
    feats = {s: price_features(p, prices[s]) for s in members if s in prices}
    adv50 = {s: f.adv50 or 0.0 for s, f in feats.items()}
    cik_of = {s: c for s, (c, _) in members.items() if c and s in feats}
    secondary = secondary_classes(cik_of, adv50)

    raw: dict[str, dict[str, float | None]] = {}
    inputs: dict[str, EligibilityInput] = {}
    for s, (_cik, sector) in members.items():
        f = feats.get(s)
        v = views.get(s)
        m = raw_metrics(p, v, f.close if f else None) if v is not None else {}
        days = (t - v.last_filing).days if v is not None and v.last_filing else None
        inputs[s] = EligibilityInput(
            symbol=s, gics_sector=sector, is_member=True, is_primary_class=s not in secondary,
            history_sessions=f.sessions if f else 0, adv50=f.adv50 if f else None,
            fiscal_years=len(v.fiscal_years) if v is not None else 0,
            days_since_last_filing=days, dq_flags=tuple(dq_flags.get(s, ())), metrics=m,
        )  # fmt: skip
        raw[s] = dict(m)
        if f:
            raw[s].update(F11=f.f11, F12=f.f12, beta=f.beta, r2=f.r2, ma_state=f.ma_state)
    elig = evaluate(p, list(inputs.values()))
    eligible = [e.symbol for e in elig if e.eligible]
    if variant.literature is not None:
        mkt = market_closes(prices.get("SPY")) if variant.literature == "A5" else {}
        for s in eligible:
            raw[s].update(literature_metrics(p, variant.literature, t, prices[s], views.get(s),
                                             earnings.get(s, ()), mkt, ff3_monthly))  # fmt: skip

    sectors = {s: members[s][1] or "" for s in eligible}
    scores = compute_scores(p, {s: raw[s] for s in eligible}, sectors, variant.literature)
    na_blocks = {r.symbol: [k for k, z in r.z.items() if z is None] for r in scores
                 if any(z is None for z in r.z.values())}  # fmt: skip

    spy = prices.get("SPY")
    r1 = False
    if spy is not None and len(spy) >= 200:
        sc = spy["close"].to_numpy(dtype=float)
        r1 = bool(sc[-1] > sma(sc, 200)[-1])  # rule: R1
    above = [f.above_sma200 for f in feats.values() if f.above_sma200 is not None]
    br = breadth([1.0 if a else 0.0 for a in above], [0.5] * len(above)) or 0.0  # rule: R2
    reg = classify_regime(p, r1, br, vix_ratio5(p, vix[0], vix[1]))
    if variant.fixed_regime:  # ADR-0013: no regime effect at all
        lim = p.regime.states.RISK_ON
        reg = Regime("RISK_ON", reg.r1, reg.breadth, reg.vix_ratio, lim.max_positions,
                     lim.risk_per_trade, lim.gross_exposure, lim.max_new_per_week)  # fmt: skip

    cands: list[Candidate] = []
    checks: dict[str, tuple[list[Check], list[Check]]] = {}
    by = {r.symbol: r for r in scores}
    for s in eligible:
        r, d = by[s], prices[s]
        c = d["close"].to_numpy(dtype=float)
        h, lo = d["high"].to_numpy(dtype=float), d["low"].to_numpy(dtype=float)
        o, vol = d["open"].to_numpy(dtype=float), d["volume"].to_numpy(dtype=float)
        a = atr(h, lo, c, p.indicators.atr_period)
        s50, s200 = sma(c, p.factors.F14.sma_fast), sma(c, p.factors.F14.sma_slow)
        sel = [c1(p, r.conv_rank, reg.state == "DEFENSIVE"), c2(p, r.fund_rank),
               c3(p, r.mom_rank), c4(p, c, s50, s200)]  # fmt: skip
        setup = [
            x if x.rule not in variant.skip_setup else Check(x.rule, True, x.value, "ablación")
            for x in setup_checks(p, d50(c, s50, a), rsi(c, p.indicators.rsi_period), vol)
        ]
        cand = Candidate(
            s, sel, setup, [], entry_mode="open" if variant.market_open else "stop_limit"
        )
        checks[s] = (sel, setup)
        if not all(x.passed for x in sel):
            continue
        at = float(a[-1])
        # M3: the fill is the next open, unknown at t; the close of t sizes the order and the
        # K2 floor is applied again to the fill (ledger.state.replay)
        trig = float(c[-1]) if variant.market_open else trigger_price(p, h, at)
        stop = initial_stop(p, lo, trig, at)
        cand.trigger, cand.limit, cand.stop0, cand.atr14 = trig, limit_price(p, trig, at), stop, at
        cand.r = risk_per_share(trig, stop)
        if variant.market_open:  # store K1 alone: K2 depends on the fill (the next open)
            k1 = p.initial_stop.K1
            cand.stop0 = float(np.min(lo[-k1.low_lookback_sessions :])) - k1.atr_buffer * at
            cand.limit = math.inf
        ev = earnings.get(s, ())
        nxt, last = next_event(ev, t), last_event(ev, t)
        if v1(p, t, next_sessions, nxt.report_date if nxt else None,
              last.report_date if last else None):  # fmt: skip
            cand.vetoes.append("V1")
        if not variant.market_open and v2(p, cand.r, at, trig):
            cand.vetoes.append("V2")
        if not variant.market_open and v3(p, o, lo, a):
            cand.vetoes.append("V3")
        if v4(dq_flags.get(s, ())):
            cand.vetoes.append("V4")
        cand.gaps = gaps(p, setup)
        cands.append(cand)
    return WeekResult(t, reg, elig, scores, cands, na_blocks, inputs, raw, checks)


def _dates(d: pd.DataFrame) -> list[date]:
    return [x if isinstance(x, date) else pd.Timestamp(x).date() for x in d["date"]]


def market_closes(spy: pd.DataFrame | None) -> dict[date, float]:
    """SPY total-return close by date (market return of variant A5)."""
    if spy is None:
        return {}
    return dict(zip(_dates(spy), spy["tr_close"].to_numpy(dtype=float).tolist(), strict=True))


def literature_metrics(
    p: StrategyParams,
    lit: str,
    t: date,
    d: pd.DataFrame,
    v: FundamentalView | None,
    events: Sequence[EarningsEvent],
    market: Mapping[date, float],
    ff3_monthly: Mapping[date, tuple[float, float, float, float]] | None,
) -> dict[str, float | None]:
    """The raw measure a literature variant adds (ADR-0009, ADR-0017); N/A when missing.
    ``d``: derived price series of the member up to ``t``."""
    dates = _dates(d)
    tr = d["tr_close"].to_numpy(dtype=float)
    f11 = p.factors.F11
    if lit == "A1":
        if ff3_monthly is None:
            raise ValueError("la variante A1 necesita los factores de Fama-French")
        return {"resid_mom": residual_momentum(monthly_returns(dates, tr, t), ff3_monthly)}
    if lit == "A2":
        return {"sue": None if v is None else sue(v.eps_q)}
    if lit == "A3":
        return {"cop_assets": None if v is None else cop_assets(v)}
    if lit == "A5":
        return {"abr": abr(dates, tr, market, events, t) if market else None}
    if lit == "A6":
        return {"droe": None if v is None else droe(v.net_income_q, v.equity, t)}
    if lit == "A8":
        return {"id": info_discreteness(tr, f11.skip_sessions, f11.lookback_sessions)}
    return {}  # A7 only reweights existing metrics


def future_sessions(t: date, n: int = 15) -> list[date]:
    """Business days after ``t`` (approximation for V1: NYSE holidays are not removed,
    which makes the 10-session window at most a day or two shorter)."""
    return [x.date() for x in pd.bdate_range(t, periods=n + 1)[1:]]


def as_arrays(xs: Sequence[float | None]) -> np.ndarray:
    return np.array([np.nan if x is None else x for x in xs], dtype=float)
