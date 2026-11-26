from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

from radar.config import load_settings, load_strategy_params
from radar.regime import classify_regime, vix_ratio5
from radar.strategy.orders import Bar, simulate_entry
from radar.strategy.params import StrategyParams
from radar.strategy.setup_a import c1, c4, p1, p2, p3, p4
from radar.strategy.stops import (
    breakeven_reached,
    chandelier_k,
    chandelier_update,
    initial_stop,
    limit_price,
    trigger_price,
)
from radar.strategy.vetoes import add_months, v1, v2, v3, v6


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


# ------------------------------------------------------------------ regime


def test_r3_vix_ratio_uses_last_5_valid_of_10_and_needs_3(p: StrategyParams) -> None:
    vix = [None] * 4 + [20.0] * 6
    v3m = [20.0] * 9 + [10.0]
    assert vix_ratio5(p, vix, v3m) == pytest.approx((1 + 1 + 1 + 1 + 2) / 5)
    assert vix_ratio5(p, [None] * 8 + [20.0, 20.0], [20.0] * 10) is None


@pytest.mark.parametrize(
    ("r1", "breadth", "vix", "state"),
    [
        (False, 0.20, 1.10, "STRESS"),
        (False, 0.20, None, "DEFENSIVE"),  # R3 N/A: stress condition not met
        (False, 0.70, 1.20, "DEFENSIVE"),
        (True, 0.39, None, "DEFENSIVE"),
        (True, 0.40, None, "NEUTRAL"),
        (True, 0.5999, None, "NEUTRAL"),
        (True, 0.60, None, "RISK_ON"),
    ],
)
def test_regime_states(
    p: StrategyParams, r1: bool, breadth: float, vix: float | None, state: str
) -> None:
    assert classify_regime(p, r1, breadth, vix).state == state


# ------------------------------------------------------------------ selection / setup


def test_c1_threshold_depends_on_regime(p: StrategyParams) -> None:
    assert c1(p, 80.0, defensive=False).passed
    assert not c1(p, 85.0, defensive=True).passed
    assert not c1(p, None, defensive=False).passed


def test_c4_trend_structure(p: StrategyParams) -> None:
    n = 30
    close = np.full(n, 110.0)
    fast = np.full(n, 105.0)
    slow = np.linspace(90, 100, n)
    assert c4(p, close, fast, slow).passed
    assert not c4(p, close, fast, slow[::-1].copy()).passed  # SMA200 falling


def test_p1_p2_p3_p4(p: StrategyParams) -> None:
    d50 = np.array([0.0] * 5 + [1.6] + [0.5] * 14 + [0.4])
    assert p1(p, d50).passed
    assert p2(p, d50).passed
    assert not p2(p, np.array([1.0] * 21)).passed
    rsi = np.array([60, 55, 49, 45, 47, 52.0])
    assert p3(p, rsi).passed
    assert not p3(p, np.array([60, 34.9, 45, 47, 52.0])).passed
    vol = np.array([100.0] * 45 + [80.0] * 5)
    assert p4(p, vol).passed  # 80 / 98 = 0.816
    assert not p4(p, np.array([100.0] * 50)).passed


# ------------------------------------------------------------------ stops / orders


def test_e1_e2_k1_k2(p: StrategyParams) -> None:
    high = np.array([10.0, 11.0, 10.5])
    trig = trigger_price(p, high, atr14_t=1.0)
    assert trig == pytest.approx(11.1)
    assert limit_price(p, trig, 1.0) == pytest.approx(11.6)
    low = np.array([9.0] * 10)
    assert initial_stop(p, low, trig, 1.0) == pytest.approx(8.5)  # K1
    assert initial_stop(p, np.array([10.9] * 10), trig, 1.0) == pytest.approx(11.1 - 1.5)  # K2


def test_x2_chandelier_never_decreases_and_x3(p: StrategyParams) -> None:
    assert chandelier_k(p, stress=False, d50_s=1.0) == 3.0
    assert chandelier_k(p, stress=True, d50_s=1.0) == 2.0
    assert chandelier_k(p, stress=False, d50_s=3.1) == 2.0
    assert chandelier_update(p, 95.0, 100.0, 2.0, 3.0, None) == 95.0
    assert chandelier_update(p, 90.0, 100.0, 2.0, 3.0, 96.0) == 96.0
    assert breakeven_reached(p, 115.0, 100.0, 10.0)
    assert not breakeven_reached(p, 114.9, 100.0, 10.0)


def _bars(rows: list[tuple[float, float, float, float]]) -> list[Bar]:
    d0 = date(2026, 11, 16)
    return [Bar(d0 + timedelta(days=i), *r) for i, r in enumerate(rows)]


def test_e3_e4_fill_at_open_or_trigger() -> None:
    out = simulate_entry(
        _bars([(10.0, 10.5, 9.9, 10.2), (10.6, 11.3, 10.5, 11.0)]), 11.1, 11.6, 9.0
    )
    assert (out.status, out.fill_price) == ("FILLED", 11.1)
    out = simulate_entry(_bars([(11.4, 11.9, 11.3, 11.8)]), 11.1, 11.6, 9.0)
    assert out.fill_price == 11.4  # open between trigger and limit


def test_e4_gap_over_limit_then_pullback_or_gapped_over() -> None:
    gap = (12.0, 12.5, 11.9, 12.2)
    out = simulate_entry(_bars([gap, (12.1, 12.2, 11.5, 11.7)]), 11.1, 11.6, 9.0)
    assert (out.status, out.fill_price) == ("FILLED", 11.6)
    out = simulate_entry(_bars([gap, (11.5, 12.0, 11.4, 11.8)]), 11.1, 11.6, 9.0)
    assert out.fill_price == 11.5  # opens below the limit on a later day
    out = simulate_entry(_bars([gap, (12.1, 12.4, 11.9, 12.3)]), 11.1, 11.6, 9.0)
    assert out.status == "GAPPED_OVER"


def test_e5_invalidation_and_e6_expiry() -> None:
    assert simulate_entry(_bars([(10.0, 10.2, 8.5, 8.8)]), 11.1, 11.6, 9.0).status == "INVALIDATED"
    assert simulate_entry(_bars([(10.0, 10.2, 9.5, 9.8)] * 5), 11.1, 11.6, 9.0).status == "EXPIRED"


@given(
    st.lists(
        st.tuples(st.floats(5, 20), st.floats(0, 2), st.floats(0, 2), st.floats(0, 1)),
        min_size=1, max_size=5,
    )
)  # fmt: skip
def test_fill_never_above_limit(rows: list[tuple[float, float, float, float]]) -> None:
    bars = [(o, o + up, o - dn, o - dn + c * (up + dn)) for o, up, dn, c in rows]
    out = simulate_entry(_bars(bars), 11.1, 11.6, 6.0)
    if out.fill_price is not None:
        assert out.fill_price <= 11.6 + 1e-12


# ------------------------------------------------------------------ vetoes


def test_v1_earnings_window_and_unknown_date(p: StrategyParams) -> None:
    t = date(2026, 11, 13)
    sess = [t + timedelta(days=i) for i in range(1, 15)]
    assert v1(p, t, sess, date(2026, 11, 20), None)
    assert not v1(p, t, sess, sess[10], None)
    assert v1(p, t, sess, None, t - timedelta(days=81))
    assert not v1(p, t, sess, None, t - timedelta(days=80))


def test_v2_wide_stop(p: StrategyParams) -> None:
    assert v2(p, r=3.1, atr14=1.0, trigger=100.0)
    assert v2(p, r=10.5, atr14=5.0, trigger=100.0)
    assert not v2(p, r=3.0, atr14=1.0, trigger=100.0)


def test_v3_gap_down(p: StrategyParams) -> None:
    o = np.array([100.0] * 12)
    lo = np.array([99.0] * 12)
    a = np.array([1.0] * 12)
    assert not v3(p, o, lo, a)
    o[-3] = 96.9
    assert v3(p, o, lo, a)


def test_v6_two_months_date_to_date(p: StrategyParams) -> None:
    sale = date(2026, 12, 31)
    assert add_months(sale, 2) == date(2027, 2, 28)
    assert v6(p, date(2027, 2, 28), sale)
    assert not v6(p, date(2027, 3, 1), sale)
    assert not v6(p, date(2027, 1, 5), None)


# ------------------------------------------------------------------ watchlist


def test_watchlist_gaps_text(p: StrategyParams) -> None:
    from radar.strategy.setup_a import Check
    from radar.strategy.watchlist import gaps, on_watchlist

    sel = [Check(r, True, 1.0, "") for r in ("C1", "C2", "C3", "C4")]
    setup = [
        Check("P1", False, 1.9, ""),
        Check("P2", True, 2.0, ""),
        Check("P3", False, 55.0, ""),
        Check("P4", False, None, "N/A"),
    ]
    assert on_watchlist(sel, setup)
    g = gaps(p, setup)
    assert [x.rule for x in g] == ["P1", "P3", "P4"]
    assert g[0].text() == "P1: D50 = +1,9, necesita entre -1,5 y +0,5"
    assert g[0].distance == pytest.approx(1.4)
    assert g[1].distance == pytest.approx(5.0)
    assert g[2].distance is None
    assert not on_watchlist(sel, [Check("P1", True, 0.0, "")])
