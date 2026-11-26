"""Signal outcomes (STRATEGY §11; SPEC ``signal_outcomes``). Pure.

For every filled signal (real or shadow; shadows use the same E3-E7 fill model) and
horizon h in 21/63/126/252 sessions after the fill session:

* ``ret_usd`` = total return from the fill price to the close of session fill + h
  (TR series: dividends reinvested, DATA §5.6);
* ``ret_eur`` = the same in EUR: (1 + ret_usd) * EURUSD_fill / EURUSD_h - 1;
* ``spy_ret_*`` and ``sector_ret_*``: SPY and the sector SPDR ETF, close to close over
  the same sessions;
* ``mfe_r`` / ``mae_r``: max high and min low over the fill session .. fill + h, minus
  the fill price, in units of the planned R (K3).

A horizon is computed only once its last session exists; it is then final.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date

import pandas as pd

HORIZONS = (21, 63, 126, 252)
SECTOR_ETF = {
    "Information Technology": "XLK", "Health Care": "XLV", "Consumer Discretionary": "XLY",
    "Consumer Staples": "XLP", "Industrials": "XLI", "Energy": "XLE", "Utilities": "XLU",
    "Materials": "XLB", "Communication Services": "XLC", "Financials": "XLF",
    "Real Estate": "XLRE",
}  # fmt: skip


@dataclass(frozen=True)
class Outcome:
    horizon: int
    ret_usd: float
    ret_eur: float | None
    spy_ret_usd: float | None
    spy_ret_eur: float | None
    sector_ret_usd: float | None
    mfe_r: float
    mae_r: float


def _dates(df: pd.DataFrame) -> list[date]:
    return [pd.Timestamp(x).date() for x in df["date"]]


def _fx_at(fx: Mapping[date, float], d: date) -> float | None:
    keys = [k for k in fx if k <= d]
    return fx[max(keys)] if keys else None


def _close_to_close(df: pd.DataFrame | None, d0: date, d1: date) -> float | None:
    if df is None or df.empty:
        return None
    s = dict(zip(_dates(df), df["tr_close"].astype(float), strict=True))
    a, b = s.get(d0), s.get(d1)
    return None if a is None or b is None or a <= 0 else b / a - 1


def _eur(ret: float | None, fx0: float | None, fx1: float | None) -> float | None:
    if ret is None or fx0 is None or fx1 is None or fx1 <= 0:
        return None
    return (1 + ret) * fx0 / fx1 - 1


def compute_outcomes(
    fill_date: date,
    fill_price: float,
    r: float,
    prices: pd.DataFrame,
    spy: pd.DataFrame | None,
    sector: pd.DataFrame | None,
    fx: Mapping[date, float],
    horizons: tuple[int, ...] = HORIZONS,
) -> list[Outcome]:
    """``prices``/``spy``/``sector``: derived series (date, high, low, close, tr_close)."""
    ds = _dates(prices)
    if fill_date not in ds or fill_price <= 0:
        return []
    i0 = ds.index(fill_date)
    hi, lo = prices["high"].astype(float).tolist(), prices["low"].astype(float).tolist()
    close, tr = prices["close"].astype(float).tolist(), prices["tr_close"].astype(float).tolist()
    fx0 = _fx_at(fx, fill_date)
    out: list[Outcome] = []
    for h in horizons:
        ih = i0 + h
        if ih >= len(ds):
            break
        d1 = ds[ih]
        ret = tr[ih] / tr[i0] * close[i0] / fill_price - 1
        fx1 = _fx_at(fx, d1)
        spy_r = _close_to_close(spy, fill_date, d1)
        mfe = (max(hi[i0 : ih + 1]) - fill_price) / r if r > 0 else 0.0
        mae = (min(lo[i0 : ih + 1]) - fill_price) / r if r > 0 else 0.0
        out.append(Outcome(h, ret, _eur(ret, fx0, fx1), spy_r, _eur(spy_r, fx0, fx1),
                           _close_to_close(sector, fill_date, d1), mfe, mae))  # fmt: skip
    return out
