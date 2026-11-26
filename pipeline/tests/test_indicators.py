from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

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

G = json.loads((Path(__file__).parent / "fixtures" / "talib" / "golden.json").read_text("utf-8"))
H, L, C = (np.array(G[k], dtype=float) for k in ("high", "low", "close"))


def _cmp(ours: np.ndarray, ref: list[float | None]) -> None:
    r = np.array([np.nan if x is None else x for x in ref])
    assert np.array_equal(np.isnan(ours), np.isnan(r))
    np.testing.assert_allclose(ours[~np.isnan(r)], r[~np.isnan(r)], rtol=1e-9, atol=1e-9)


def test_sma_matches_talib() -> None:
    _cmp(sma(C, 50), G["SMA50"])
    _cmp(sma(C, 200), G["SMA200"])


def test_atr_matches_talib_wilder_seed() -> None:
    _cmp(atr(H, L, C, 14), G["ATR14"])
    _cmp(atr(H, L, C, 22), G["ATR22"])


def test_rsi_matches_talib() -> None:
    _cmp(rsi(C, 14), G["RSI14"])


def test_rsi_edge_cases() -> None:
    assert rsi(np.arange(1.0, 30.0), 14)[-1] == 100.0
    assert rsi(np.full(30, 5.0), 14)[-1] == 50.0


def test_d50_and_adv() -> None:
    c = np.array([10.0, 11.0, 12.0])
    out = d50(c, np.array([np.nan, 10.0, 10.0]), np.array([1.0, 0.0, 2.0]))
    assert np.isnan(out[0]) and np.isnan(out[1])  # noqa: PT018
    assert out[2] == 1.0
    assert adv([10.0, 20.0], [1.0, 3.0], 2)[-1] == pytest.approx(35.0)


def test_f11_f12_momentum_skips_last_month() -> None:
    p = np.arange(1.0, 300.0)  # p[-1] = 299 (t)
    assert momentum(p, 21, 252) == pytest.approx(p[-22] / p[-253] - 1)
    assert momentum(p[:200], 21, 252) is None


def test_f13_log_regression_exact_exponential() -> None:
    p = 50 * np.exp(0.001 * np.arange(200))
    out = log_regression(p, 126, 252)
    assert out is not None
    beta, r2 = out
    assert beta == pytest.approx(0.252)
    assert r2 == pytest.approx(1.0)


@pytest.mark.parametrize(
    ("c", "f", "s", "want"),
    [(110, 105, 100, 1.0), (101, 99, 100, 0.5), (100, 105, 100, 0.0), (95, 90, 100, 0.0),
     (102, 105, 100, 0.5),  # pullback in uptrend: SMA200 < C <= SMA50 (ADR-0004)
     (105, 105, 100, 0.5), (float("nan"), 105, 100, None)],
)  # fmt: skip
def test_f14_ma_state(c: float, f: float, s: float, want: float | None) -> None:
    assert ma_state(c, f, s, 0.5) == want


def test_breadth() -> None:
    assert breadth([10, 9, 11, float("nan")], [9.5, 9.5, 10, 1]) == pytest.approx(2 / 3)


@given(st.lists(st.floats(1, 1000), min_size=30, max_size=80))
def test_rsi_is_bounded(prices: list[float]) -> None:
    r = rsi(prices, 14)
    r = r[~np.isnan(r)]
    assert np.all((r >= 0) & (r <= 100))
