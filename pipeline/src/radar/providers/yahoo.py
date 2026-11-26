"""yfinance: second live price fallback (DATA §1, after Alpaca and Massive).

Unofficial and rate-limited: use only when the other two fail, with pauses.

Yahoo's ``Close`` (with ``auto_adjust=False``) is **split adjusted** (only ``Adj Close``
also folds in dividends), and so are volume and ``Dividends``. Checked on 2026-11-12 with
NVDA around its 10:1 split on 2024-06-10. The adapter undoes the split adjustment with the
complete split history, so it returns unadjusted bars like the other adapters (DATA §2).
"""

from __future__ import annotations

import time
from collections.abc import Mapping
from datetime import date, timedelta
from typing import Any

import pandas as pd

from radar.providers.base import BAR_COLUMNS, CorporateAction, ProviderError, empty_bars


def split_factor_after(d: date, splits: Mapping[date, float]) -> float:
    """Product of the split ratios with ex-date strictly after ``d``."""
    f = 1.0
    for ex, r in splits.items():
        if ex > d:
            f *= r
    return f


def unadjust(frame: pd.DataFrame, sym: str, splits: Mapping[date, float]) -> pd.DataFrame:
    """Yahoo split-adjusted history (index = session) -> unadjusted ``BAR_COLUMNS``."""
    rows: list[dict[str, Any]] = []
    for ts, r in frame.iterrows():
        d = pd.Timestamp(ts).date()  # pyright: ignore[reportArgumentType]
        f = split_factor_after(d, splits)
        rows.append({"symbol": sym, "date": d, "open": float(r["Open"]) * f,
                     "high": float(r["High"]) * f, "low": float(r["Low"]) * f,
                     "close": float(r["Close"]) * f, "volume": float(r["Volume"]) / f})  # fmt: skip
    return pd.DataFrame(rows, columns=BAR_COLUMNS) if rows else empty_bars()


class YahooPrices:
    name = "yfinance"

    def __init__(self, pause_seconds: float = 1.0, ticker_factory: Any = None) -> None:
        self._pause = pause_seconds
        if ticker_factory is None:
            import yfinance as yf

            ticker_factory = yf.Ticker
        self._ticker = ticker_factory

    def _splits(self, t: Any) -> dict[date, float]:
        s = t.splits
        return {pd.Timestamp(k).date(): float(v) for k, v in s.items() if float(v) > 0}

    def daily_bars(self, symbols: list[str], start: date, end: date) -> pd.DataFrame:
        frames: list[pd.DataFrame] = []
        for sym in sorted(set(symbols)):
            t = self._ticker(sym.replace(".", "-"))  # Yahoo uses BRK-B
            try:
                h = t.history(start=start.isoformat(), end=(end + timedelta(days=1)).isoformat(),
                              auto_adjust=False, actions=False)  # fmt: skip
                splits = self._splits(t)
            except Exception as exc:  # yfinance raises many types; never leak details
                raise ProviderError(f"yfinance {sym}: {type(exc).__name__}") from None
            if len(h):
                frames.append(unadjust(h, sym, splits))
            time.sleep(self._pause)
        if not frames:
            return empty_bars()
        return pd.concat(frames, ignore_index=True).sort_values(
            ["symbol", "date"], ignore_index=True
        )

    def corporate_actions(
        self, symbols: list[str], start: date, end: date
    ) -> list[CorporateAction]:
        out: list[CorporateAction] = []
        for sym in sorted(set(symbols)):
            t = self._ticker(sym.replace(".", "-"))
            try:
                splits = self._splits(t)
                divs = {pd.Timestamp(k).date(): float(v) for k, v in t.dividends.items()}
            except Exception as exc:
                raise ProviderError(f"yfinance {sym}: {type(exc).__name__}") from None
            for d, r in splits.items():
                if start <= d <= end:
                    out.append(CorporateAction(symbol=sym, kind="split", ex_date=d, ratio=r,
                                               source=self.name))  # fmt: skip
            for d, v in divs.items():
                if start <= d <= end and v >= 0:
                    # Yahoo dividends are split adjusted too: back to the amount as paid
                    out.append(CorporateAction(symbol=sym, kind="cash_dividend", ex_date=d,
                                               cash_amount=v * split_factor_after(d, splits),
                                               source=self.name))  # fmt: skip
            time.sleep(self._pause)
        return sorted(out, key=lambda a: (a.symbol, a.ex_date, a.kind))
