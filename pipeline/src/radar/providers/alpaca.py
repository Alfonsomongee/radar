"""Alpaca Market Data adapter, free (Basic) plan — live prices (ADR-0002 §2.1, P1-P5).

* ``GET /v2/stocks/bars`` multi-symbol, ``timeframe=1Day``, ``adjustment=raw`` and
  ALWAYS ``feed=sip``: IEX volume is ~1/30 of consolidated volume (probe P2) and would
  corrupt ADV50 (G1) and P4. A plan that refuses SIP raises; IEX is never used.
* ``limit`` (max 10 000) counts data points across all symbols; pages are followed
  with ``page_token`` / ``next_page_token``.
* ``GET /v1/corporate-actions``: ``cash_dividend``, ``forward_split``, ``reverse_split``.
* Bar timestamps ``t`` are RFC-3339 UTC at the session start of day in New York; the
  session date is taken in America/New_York.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd

from radar.providers.base import BAR_COLUMNS, CorporateAction, ProviderError, empty_bars
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import LimitRule, RateLimiter

DATA_URL = "https://data.alpaca.markets"
NY = ZoneInfo("America/New_York")
MAX_LIMIT = 10_000
FEED = "sip"  # never iex (see module docstring)


def alpaca_limiter(max_requests_per_minute: int = 180) -> RateLimiter:
    # Basic plan: 200 historical calls/min; we stay below.
    return RateLimiter("alpaca", [LimitRule(window="minute", limit=max_requests_per_minute)])


def _session_date(ts: str) -> date:
    return datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone(NY).date()


class AlpacaPrices:
    name = "alpaca"

    def __init__(self, key_id: str, secret_key: str, fetcher: HttpFetcher) -> None:
        if not key_id or not secret_key:
            raise ProviderError("alpaca: ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY are required")
        self._headers = {"APCA-API-KEY-ID": key_id, "APCA-API-SECRET-KEY": secret_key}
        self._f = fetcher

    @classmethod
    def create(
        cls,
        key_id: str,
        secret_key: str,
        raw: RawStore | None = None,
        max_requests_per_minute: int = 180,  # settings.yaml providers.alpaca
    ) -> AlpacaPrices:
        fetcher = HttpFetcher(
            "alpaca",
            alpaca_limiter(max_requests_per_minute),
            raw=raw,
            secrets=[key_id, secret_key],
        )
        return cls(key_id, secret_key, fetcher)

    # ------------------------------------------------------------------ bars
    def daily_bars(self, symbols: list[str], start: date, end: date) -> pd.DataFrame:
        if not symbols:
            return empty_bars()
        rows: list[dict[str, Any]] = []
        params: dict[str, Any] = {
            "symbols": ",".join(sorted(set(symbols))),
            "timeframe": "1Day",
            "start": start.isoformat(),
            "end": end.isoformat(),
            "adjustment": "raw",
            "feed": FEED,
            "limit": MAX_LIMIT,
            "sort": "asc",
        }
        token: str | None = None
        while True:
            q = {**params, **({"page_token": token} if token else {})}
            data = self._f.get_json(
                f"{DATA_URL}/v2/stocks/bars", label="bars", params=q, headers=self._headers
            )
            for sym, bars in (data.get("bars") or {}).items():
                for b in bars or []:
                    rows.append(
                        {
                            "symbol": sym,
                            "date": _session_date(b["t"]),
                            "open": float(b["o"]),
                            "high": float(b["h"]),
                            "low": float(b["l"]),
                            "close": float(b["c"]),
                            "volume": float(b["v"]),
                        }
                    )
            token = data.get("next_page_token")
            if not token:
                break
        if not rows:
            return empty_bars()
        df = pd.DataFrame(rows, columns=BAR_COLUMNS)
        return df.sort_values(["symbol", "date"], ignore_index=True)

    # ------------------------------------------------------- corporate actions
    def corporate_actions(
        self, symbols: list[str], start: date, end: date
    ) -> list[CorporateAction]:
        if not symbols:
            return []
        out: list[CorporateAction] = []
        params: dict[str, Any] = {
            "symbols": ",".join(sorted(set(symbols))),
            "types": "cash_dividend,forward_split,reverse_split",
            "start": start.isoformat(),
            "end": end.isoformat(),
            "limit": 1000,
        }
        token: str | None = None
        while True:
            q = {**params, **({"page_token": token} if token else {})}
            data = self._f.get_json(
                f"{DATA_URL}/v1/corporate-actions",
                label="corporate-actions",
                params=q,
                headers=self._headers,
            )
            ca = data.get("corporate_actions") or {}
            for d in ca.get("cash_dividends") or []:
                out.append(
                    CorporateAction(
                        symbol=d["symbol"],
                        kind="cash_dividend",
                        ex_date=date.fromisoformat(d["ex_date"]),
                        cash_amount=float(d["rate"]),
                        source=self.name,
                    )
                )
            for key in ("forward_splits", "reverse_splits"):
                for s in ca.get(key) or []:
                    out.append(
                        CorporateAction(
                            symbol=s["symbol"],
                            kind="split",
                            ex_date=date.fromisoformat(s["ex_date"]),
                            ratio=float(s["new_rate"]) / float(s["old_rate"]),
                            source=self.name,
                        )
                    )
            token = data.get("next_page_token")
            if not token:
                break
        return sorted(out, key=lambda a: (a.symbol, a.ex_date, a.kind))
