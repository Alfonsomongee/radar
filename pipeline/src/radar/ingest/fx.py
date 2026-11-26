"""Daily EURUSD (USD per EUR): ECB reference rate, FRED ``DEXUSEU`` as backup.

``combine_fx`` is pure: ECB values first; FRED fills only the dates after the last ECB
value (ECB down or late) and, if the ECB call failed, the whole range. Every row
carries its ``source``. The value for a US session is the last fixing on or before it
(:func:`eurusd_on`), which is known before the US close (14:15 CET).
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date

import pandas as pd

from radar.providers.base import ProviderError

FX_PATH = "normalized/fx.parquet"


def combine_fx(ecb: pd.Series | None, fred: pd.Series | None) -> pd.DataFrame:
    parts: list[pd.DataFrame] = []
    last = None
    if ecb is not None and not ecb.empty:
        parts.append(
            pd.DataFrame({"date": list(ecb.index), "eurusd": ecb.to_numpy(), "source": "ecb"})
        )
        last = max(ecb.index)
    if fred is not None and not fred.empty:
        tail = fred[[d > last for d in fred.index]] if last is not None else fred
        if not tail.empty:
            parts.append(
                pd.DataFrame(
                    {"date": list(tail.index), "eurusd": tail.to_numpy(), "source": "fred"}
                )
            )
    if not parts:
        raise ProviderError("fx: neither ECB nor FRED returned EURUSD")
    return pd.concat(parts, ignore_index=True).sort_values("date", ignore_index=True)


def eurusd_on(fx: pd.DataFrame, d: date) -> float | None:
    """Last available fixing on or before ``d`` (point-in-time)."""
    sub = fx[fx["date"] <= d]
    return None if sub.empty else float(sub["eurusd"].iloc[-1])


def fetch_fx(
    start: date,
    end: date,
    ecb: Callable[[date, date], pd.Series],
    fred: Callable[[date, date], pd.Series] | None,
    log: Callable[[str], None] = print,
) -> pd.DataFrame:
    e: pd.Series | None = None
    try:
        e = ecb(start, end)
    except ProviderError as exc:
        log(f"fx: BCE no disponible ({exc}); se usa FRED")
    f: pd.Series | None = None
    if fred is not None:
        try:
            f = fred(start, end)
        except ProviderError as exc:
            log(f"fx: FRED no disponible ({exc})")
    return combine_fx(e, f)
