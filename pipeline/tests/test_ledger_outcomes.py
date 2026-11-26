"""Signal outcomes: horizons, USD/EUR returns, benchmarks and MFE/MAE in R (STRATEGY §11)."""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd
import pytest

from radar.ledger.outcomes import SECTOR_ETF, compute_outcomes


def series(n: int, start: float, step: float, div_at: int | None = None) -> pd.DataFrame:
    d0 = date(2026, 1, 5)
    days = [d0 + timedelta(days=i) for i in range(n)]
    close = [start + step * i for i in range(n)]
    tr = list(close)
    if div_at is not None:  # TR 1 % above the price from the ex-date on
        tr = [c * (1.01 if i >= div_at else 1.0) for i, c in enumerate(close)]
    hi, lo = [c + 1 for c in close], [c - 2 for c in close]
    return pd.DataFrame({"date": days, "high": hi, "low": lo, "close": close, "tr_close": tr})


def test_horizons_only_when_data_exists() -> None:
    px = series(70, 100, 1)
    out = compute_outcomes(date(2026, 1, 5), 100.0, 5.0, px, None, None, {})
    assert [o.horizon for o in out] == [21, 63]


def test_returns_usd_eur_and_benchmarks() -> None:
    px, spy, sec = series(30, 100, 1, div_at=10), series(30, 50, 0.5), series(30, 20, 0.0)
    fx = {date(2026, 1, 5): 1.10, date(2026, 1, 20): 1.21}
    (o,) = compute_outcomes(date(2026, 1, 5), 100.0, 5.0, px, spy, sec, fx, horizons=(21,))
    assert o.ret_usd == pytest.approx(121 * 1.01 / 100 - 1)
    assert o.ret_eur == pytest.approx((1 + o.ret_usd) * 1.10 / 1.21 - 1)
    assert o.spy_ret_usd == pytest.approx(60.5 / 50 - 1)
    assert o.sector_ret_usd == pytest.approx(0.0)
    assert o.mfe_r == pytest.approx((122 - 100) / 5)
    assert o.mae_r == pytest.approx((98 - 100) / 5)


def test_fill_worse_than_close_counts_from_fill_price() -> None:
    px = series(30, 100, 0)
    (o,) = compute_outcomes(date(2026, 1, 5), 101.0, 5.0, px, None, None, {}, horizons=(21,))
    assert o.ret_usd == pytest.approx(100 / 101 - 1)
    assert o.ret_eur is None


def test_every_gics_sector_has_an_etf() -> None:
    assert len(SECTOR_ETF) == 11
