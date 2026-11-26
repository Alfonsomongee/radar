"""ADR-0013: the ablation models M1-M6-eq."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

import pandas as pd
import pytest

import radar.backtest.rebalance as rb
from radar.backtest.engine import Costs
from radar.backtest.models import MODELS, model, params_for
from radar.config import load_settings, load_strategy_params
from radar.ledger.state import SignalRef, replay
from radar.normalize.prices import derive_series
from radar.scoring import ScoreRow, phi
from radar.strategy.orders import Bar
from radar.strategy.params import StrategyParams
from radar.weekly import Variant, compute_week, future_sessions
from radar.weekly_io import WeekInputs


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


def test_registry_matches_adr0013() -> None:
    assert MODELS[:7] == ("M1", "M2", "M3", "M4", "M5", "M6", "M6-eq")
    # literature variants of M6 (ADR-0009 A1-A3, ADR-0017 A5-A8; A4 withdrawn)
    assert MODELS[7:] == ("M6-A1", "M6-A2", "M6-A3", "M6-A5", "M6-A6", "M6-A7", "M6-A8")
    assert model("M6").variant == Variant()
    assert model("M5").variant == Variant(fixed_regime=True)
    assert model("M4").variant.skip_setup == frozenset({"P4"})
    m3 = model("M3").variant
    assert m3.market_open
    assert m3.fixed_regime
    assert m3.skip_setup == {"P1", "P2", "P3", "P4"}
    assert model("M1").kind == model("M2").kind == "rebalance"
    with pytest.raises(ValueError, match="desconocido"):
        model("M7")


def test_m6_eq_weights(p: StrategyParams) -> None:
    q = params_for(p, model("M6-eq")).scores
    assert q.conviction_weights.model_dump() == dict.fromkeys(
        ("quality", "value", "safety", "momentum", "trend"), 0.2)  # fmt: skip
    fw = q.fundamental_weights
    assert (fw.quality, fw.value, fw.safety) == (0.2, 0.2, 0.2)  # / 0.6 = 1/3 each
    assert params_for(p, model("M6")) is p


def test_fixed_regime_is_risk_on(p: StrategyParams) -> None:
    d = pd.bdate_range("2015-01-01", periods=300)
    bars = pd.DataFrame({"symbol": "SPY", "date": [x.date() for x in d], "open": 100.0,
                         "high": 101.0, "low": 99.0, "close": 100.0, "volume": 1e6})  # fmt: skip
    spy = derive_series(bars, [])
    t = spy["date"].iloc[-1]
    args = (p, t, {"SPY": spy}, {}, {}, ([], []), {}, {}, future_sessions(t))
    assert compute_week(*args).regime.state == "DEFENSIVE"  # SPY not above its SMA200
    fixed = compute_week(*args, Variant(fixed_regime=True)).regime
    lim = p.regime.states.RISK_ON
    assert (fixed.state, fixed.max_positions, fixed.max_new_per_week) == (
        "RISK_ON", lim.max_positions, lim.max_new_per_week)  # fmt: skip


def test_m3_fills_at_the_next_open_with_k2_on_the_fill(p: StrategyParams) -> None:
    t = date(2016, 3, 4)
    sig = SignalRef("s", "X", t, trigger=100.0, limit=float("inf"), stop0=95.0, atr14=2.0,
                    entry_mode="open")  # fmt: skip
    bars = [Bar(t + timedelta(days=3), 98.0, 99.0, 97.5, 98.5),
            Bar(t + timedelta(days=4), 98.5, 99.5, 98.0, 99.0)]  # fmt: skip
    ev, st = replay(p, sig, bars, {})
    assert ev[0].type == "TRIGGERED"
    assert ev[0].price == 98.0
    k2 = p.initial_stop.K2.min_r_atr
    assert st.broker_stop == pytest.approx(min(95.0, 98.0 - k2 * 2.0))


def test_pick_orders_by_score_then_ticker() -> None:
    rows = [ScoreRow("B", {"quality": 1.0}, None, None, 0), ScoreRow("A", {"quality": 1.0}, None,
            None, 0), ScoreRow("C", {"quality": 2.0}, None, None, 0),
            ScoreRow("D", {"quality": None}, None, None, 0)]  # fmt: skip
    assert rb.pick(rows, rb.score_m1, 3) == ["C", "A", "B"]
    r = ScoreRow("A", {"quality": 0.5, "momentum": -0.5}, None, None, 0)
    assert rb.score_m2(r) == pytest.approx(0.5 * phi(0.5) + 0.5 * phi(-0.5))


@dataclass
class _Res:
    scores: list[ScoreRow]
    eligible: list[str] = field(default_factory=lambda: ["A", "B"])

    @dataclass
    class _R:
        state: str = "RISK_ON"

    regime: Any = field(default_factory=_R)


def test_m1_rebalances_monthly_to_equal_weights(
    p: StrategyParams, monkeypatch: pytest.MonkeyPatch
) -> None:
    days = [d.date() for d in pd.bdate_range("2016-01-04", "2016-03-31")]
    px = {"A": 100.0, "B": 50.0}
    full = {s: derive_series(pd.DataFrame({"symbol": s, "date": days, "open": v, "high": v,
                                           "low": v, "close": v, "volume": 1e6}), [])
            for s, v in px.items()}  # fmt: skip
    weeks = rb.month_starts([days[4], days[9], days[24]]) | {days[9]}
    weeks_l = sorted(weeks)
    scores = [ScoreRow("A", {"quality": 2.0}, None, None, 0),
              ScoreRow("B", {"quality": 1.0}, None, None, 0)]  # fmt: skip
    monkeypatch.setattr(rb, "compute_week", lambda *a, **k: _Res(scores))
    monkeypatch.setattr(rb, "TOP_N", 12)

    def inputs_at(t: date, _: Any) -> WeekInputs:
        return WeekInputs(t, {}, {}, {}, ([], []), {}, {})

    res = rb.run_rebalance(p, weeks_l, days[-1], days, inputs_at, full.get, lambda _: 1.0,
                           rb.score_m1, capital_usd=10_000.0, costs=Costs(0, 0, 0, 0))  # fmt: skip
    first_trade = next(d for d in days if d > weeks_l[0])
    assert res.invested_usd[first_trade] == pytest.approx(10_000.0)
    assert res.equity_usd[days[-1]] == pytest.approx(10_000.0)  # flat prices, no costs
    assert len(res.signals) == 2  # January and February first weeks (the 3rd is mid-month)
    assert res.signals[0]["targets"] == ["A", "B"]


def test_overrides_perturb_and_validate(p: StrategyParams) -> None:
    from radar.backtest.models import with_overrides

    k = p.exits.X2.k
    q = with_overrides(p, [f"exits.X2.k={k * 1.2}"])
    assert q.exits.X2.k == pytest.approx(k * 1.2)
    assert p.exits.X2.k == k
    with pytest.raises(ValueError, match="desconocida"):
        with_overrides(p, ["exits.X2.nope=1"])
    with pytest.raises(ValueError, match="conviction_weights"):
        with_overrides(p, ["scores.conviction_weights.quality=0.9"])  # weights no longer sum 1
