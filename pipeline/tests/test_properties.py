"""Property tests (ROADMAP Phase 3) and the synthetic reference week."""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from radar.config import load_settings, load_strategy_params
from radar.features.indicators import atr, d50, rsi, sma, weekly_bars
from radar.scoring import percent_ranks
from radar.strategy.orders import Bar, realized_risk, simulate_entry
from radar.strategy.params import StrategyParams
from radar.strategy.setup_a import c4, setup_checks
from radar.strategy.sizing import shares
from radar.strategy.stops import initial_stop, limit_price, trigger_price
from radar.strategy.vetoes import v2

P = load_strategy_params(load_settings().strategy_path)

prices = st.lists(st.floats(1.0, 1000.0), min_size=30, max_size=80)


@settings(max_examples=50)
@given(prices, st.integers(0, 29))
def test_indicators_never_see_the_future(close: list[float], cut: int) -> None:
    """Value at index i is the same whether or not later sessions exist (point-in-time)."""
    c = np.array(close)
    h, lo = c * 1.01, c * 0.99
    i = len(c) - 1 - cut
    for full, part in (
        (sma(c, 20), sma(c[: i + 1], 20)),
        (atr(h, lo, c, 14), atr(h[: i + 1], lo[: i + 1], c[: i + 1], 14)),
        (rsi(c, 14), rsi(c[: i + 1], 14)),
    ):
        a, b = full[i], part[i]
        assert (np.isnan(a) and np.isnan(b)) or a == pytest.approx(b)


@given(
    st.lists(st.floats(10, 200), min_size=12, max_size=12),
    st.floats(0.01, 20),
)
def test_k1_k2_stop_always_below_trigger(lows: list[float], atr14: float) -> None:
    low = np.array(lows)
    trig = trigger_price(P, low * 1.05, atr14)
    stop = initial_stop(P, low, trig, atr14)
    assert stop < trig
    assert trig - stop >= P.initial_stop.K2.min_r_atr * atr14 - 1e-9  # rule: K2


@given(
    st.floats(1_000, 1_000_000),
    st.floats(0.001, 0.01),
    st.floats(0.8, 1.6),
    st.floats(0.01, 50),
    st.floats(1, 2000),
)
def test_m4_size_never_exceeds_weight_or_risk(
    cap: float, risk: float, fx: float, r: float, trig: float
) -> None:
    w = 1 / 12
    n = shares(cap, risk, w, fx, r, trig)
    assert n >= 0
    assert n * trig <= cap * w * fx + 1e-6
    assert n * r <= cap * risk * fx + 1e-6


@given(st.dictionaries(st.text(min_size=1, max_size=4), st.one_of(st.none(), st.floats(-1e6, 1e6))))
def test_ranks_in_0_100(values: dict[str, float | None]) -> None:
    for k, v in percent_ranks(values).items():
        if values[k] is None:
            assert v is None
        else:
            assert v is not None
            assert 0.0 <= v <= 100.0


def test_weekly_bars_resample_by_nyse_week() -> None:
    d0 = date(2026, 11, 2)  # Monday
    sess = [d0 + timedelta(days=k) for k in (0, 1, 2, 3, 4, 7, 8, 9, 10)]  # 2nd week: 4 days
    o = np.arange(9.0) + 10
    bars = weekly_bars(sess, o, o + 1, o - 1, o + 0.5, np.ones(9))
    assert bars[0] == (date(2026, 11, 6), 10.0, 15.0, 9.0, 14.5, 5.0)
    assert bars[1] == (date(2026, 11, 12), 15.0, 19.0, 14.0, 18.5, 4.0)


# --------------------------------------------------------------- synthetic week


def _synthetic_series() -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """260 sessions: steady uptrend, a run-up 2 weeks ago, then a quiet pullback to SMA50."""
    n = 260
    c = 100 * np.exp(np.linspace(0, 0.35, n))  # ~+35 % over a year, SMA50 > SMA200 rising
    c[-25:-10] *= np.linspace(1.0, 1.08, 15)  # extension: D50 well above +1.5
    c[-10:] = c[-11] * np.linspace(1.0, 0.93, 10)  # pullback towards SMA50
    h, lo = c * 1.008, c * 0.992
    vol = np.full(n, 1_000_000.0)
    vol[-5:] = 700_000.0  # drying volume (P4)
    o = np.concatenate([[c[0]], c[:-1]])
    return o, h, lo, c, vol


def test_synthetic_reference_week_signal() -> None:
    p: StrategyParams = P
    _o, h, lo, c, vol = _synthetic_series()
    s50, s200, a14 = sma(c, 50), sma(c, 200), atr(h, lo, c, 14)
    d = d50(c, s50, a14)
    sel = c4(p, c, s50, s200)
    setup = setup_checks(p, d, rsi(c, 14), vol)
    assert sel.passed
    assert [x.rule for x in setup if not x.passed] == []

    atr_t = float(a14[-1])
    trig = trigger_price(p, h, atr_t)
    lim = limit_price(p, trig, atr_t)
    stop0 = initial_stop(p, lo, trig, atr_t)
    assert trig == pytest.approx(max(h[-1], h[-2]) + 0.1 * atr_t)
    assert lim == pytest.approx(trig + 0.5 * atr_t)
    assert stop0 == pytest.approx(min(min(lo[-10:]) - 0.5 * atr_t, trig - 1.5 * atr_t))
    assert not v2(p, trig - stop0, atr_t, trig)

    # Execution week: quiet Monday, Tuesday trades through the trigger from below
    t = date(2026, 11, 13)
    week = [
        Bar(t + timedelta(days=3), c[-1], c[-1] * 1.002, c[-1] * 0.995, c[-1]),
        Bar(t + timedelta(days=4), c[-1], trig + 0.2 * atr_t, c[-1] * 0.998, trig),
    ]
    out = simulate_entry(week, trig, lim, stop0)
    assert out.status == "FILLED"
    assert out.fill_price == pytest.approx(trig)
    assert out.fill_date == t + timedelta(days=4)
    assert realized_risk(out.fill_price or 0.0, stop0) == pytest.approx(trig - stop0)
