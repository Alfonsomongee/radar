"""Weekly cross-section assembly (smoke test with synthetic prices, no network)."""

from __future__ import annotations

from datetime import date

import numpy as np
import pandas as pd

from radar.config import load_settings, load_strategy_params
from radar.weekly import compute_week, future_sessions, price_features

P = load_strategy_params(load_settings().strategy_path)


def _series(n: int = 300, drift: float = 0.35) -> pd.DataFrame:
    c = 100 * np.exp(np.linspace(0, drift, n))
    d = pd.bdate_range("2025-09-01", periods=n)
    return pd.DataFrame({"date": [x.date() for x in d], "open": c, "high": c * 1.01,
                         "low": c * 0.99, "close": c, "volume": 1e6, "tr_close": c})  # fmt: skip


def test_price_features_uptrend() -> None:
    f = price_features(P, _series())
    assert f.ma_state == 1.0
    assert f.above_sma200
    assert f.adv50 is not None
    assert f.f11 is not None
    assert f.f11 > 0


def test_compute_week_without_fundamentals_has_no_eligible_and_no_signals() -> None:
    prices = {"AAA": _series(), "BBB": _series(drift=-0.2), "SPY": _series()}
    t = prices["SPY"]["date"].iloc[-1]
    members = {"AAA": ("1", "Industrials"), "BBB": ("2", "Energy")}
    r = compute_week(P, t, prices, {"AAA": None, "BBB": None}, members,
                     ([20.0] * 10, [22.0] * 10), {}, {}, future_sessions(t))  # fmt: skip
    assert r.regime.r1
    assert r.regime.breadth == 0.5
    assert r.eligible == []  # G2/G3 fail without filings
    assert not r.signals
    assert not r.eligibility[0].rules["G2"].passed


def test_future_sessions_skip_weekends() -> None:
    fs = future_sessions(date(2026, 11, 13), 3)
    assert fs == [date(2026, 11, 16), date(2026, 11, 17), date(2026, 11, 18)]
