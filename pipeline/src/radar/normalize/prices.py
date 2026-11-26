"""Derived price series from unadjusted bars + corporate actions (DATA §5.6, STRATEGY §2.2).

One formula for every provider:

* ``S_t`` = product of split ratios with ex-date AFTER ``t``.
  Operating price = unadjusted / ``S_t``; operating volume = volume x ``S_t``.
* ``D_t`` = cash dividend per share with ex-date ``t``, in the operating basis
  (amount / ``S_t``). A dividend whose ex-date is not a session is applied on the
  first session after it.
* ``TR_0`` = first operating close; ``TR_t = TR_{t-1} * (C_t + D_t) / C_{t-1}``.

Pure: no I/O. Recomputing from the same inputs always gives the same output, so a
new split never requires rewriting stored bars.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date

import numpy as np
import pandas as pd

from radar.providers.base import BAR_COLUMNS, CorporateAction

DERIVED_COLUMNS = [
    *BAR_COLUMNS,
    "close_raw",
    "volume_raw",
    "split_factor",
    "dividend",
    "tr_close",
]


def derive_series(bars: pd.DataFrame, actions: list[CorporateAction]) -> pd.DataFrame:
    """Operating OHLCV and TR close per symbol. ``bars`` are unadjusted (``BAR_COLUMNS``)."""
    missing = set(BAR_COLUMNS) - set(bars.columns)
    if missing:
        raise ValueError(f"bars missing columns: {sorted(missing)}")
    if bars.empty:
        return pd.DataFrame({c: pd.Series(dtype="object") for c in DERIVED_COLUMNS})
    if bars.duplicated(["symbol", "date"]).any():
        raise ValueError("duplicate (symbol, date) bars")

    splits: dict[str, list[tuple[date, float]]] = defaultdict(list)
    divs: dict[str, list[tuple[date, float]]] = defaultdict(list)
    for a in actions:
        if a.kind == "split":
            assert a.ratio is not None
            splits[a.symbol].append((a.ex_date, a.ratio))
        else:
            assert a.cash_amount is not None
            divs[a.symbol].append((a.ex_date, a.cash_amount))

    parts: list[pd.DataFrame] = []
    for sym, g in bars.groupby("symbol", sort=True):
        g = g.sort_values("date").reset_index(drop=True)
        dates = list(g["date"])
        factor = np.ones(len(g))
        for ex, ratio in splits.get(str(sym), []):
            factor[[d < ex for d in dates]] *= ratio
        div = np.zeros(len(g))
        for ex, amount in divs.get(str(sym), []):
            idx = next((i for i, d in enumerate(dates) if d >= ex), None)
            if idx is not None:
                div[idx] += amount / factor[idx]
        out = pd.DataFrame(
            {
                "symbol": sym,
                "date": g["date"],
                "open": g["open"].to_numpy(dtype=float) / factor,
                "high": g["high"].to_numpy(dtype=float) / factor,
                "low": g["low"].to_numpy(dtype=float) / factor,
                "close": g["close"].to_numpy(dtype=float) / factor,
                "volume": g["volume"].to_numpy(dtype=float) * factor,
                "close_raw": g["close"].to_numpy(dtype=float),
                "volume_raw": g["volume"].to_numpy(dtype=float),
                "split_factor": factor,
                "dividend": div,
            }
        )
        close = out["close"].to_numpy()
        tr = np.empty(len(close))
        tr[0] = close[0]
        for i in range(1, len(close)):
            tr[i] = tr[i - 1] * (close[i] + div[i]) / close[i - 1]
        out["tr_close"] = tr
        parts.append(out)
    return pd.concat(parts, ignore_index=True)[DERIVED_COLUMNS]
