"""Massive (ex-Polygon.io), free Basic plan (ADR-0002 §5 M1).

Base ``https://api.massive.com``, key in the ``apiKey`` query parameter (never stored).
Used for: ticker reference as of a past date (CIK of retired tickers) and, as the first
live fallback, daily bars. History on the free plan: 2 years.

Fields (checked against live responses on 2026-11-12):

* ``/v2/aggs/ticker/{t}/range/1/day/{from}/{to}?adjusted=false``: ``results`` with ``o h l
  c v`` and ``t`` (ms epoch of the session start in New York).
* ``/v2/aggs/grouped/locale/us/market/stocks/{date}?adjusted=false``: same plus ``T``.
* ``/stocks/v1/splits``: ``execution_date``, ``split_from``, ``split_to``.
* ``/stocks/v1/dividends``: ``ex_dividend_date``, ``cash_amount`` (as declared, not split
  adjusted), ``currency``; paginated with ``next_url``.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import pandas as pd

from radar.providers.base import BAR_COLUMNS, CorporateAction, ProviderError, empty_bars
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import LimitRule, RateLimiter

BASE_URL = "https://api.massive.com"
NY = ZoneInfo("America/New_York")


def _session(ms: int) -> date:
    return datetime.fromtimestamp(ms / 1000, tz=UTC).astimezone(NY).date()


def _bar(sym: str, r: dict[str, Any]) -> dict[str, Any]:
    return {"symbol": sym, "date": _session(int(r["t"])), "open": float(r["o"]),
            "high": float(r["h"]), "low": float(r["l"]), "close": float(r["c"]),
            "volume": float(r["v"])}  # fmt: skip


class Massive:
    name = "massive"

    def __init__(self, api_key: str, fetcher: HttpFetcher) -> None:
        if not api_key:
            raise ProviderError("massive: MASSIVE_API_KEY is required")
        self._key = api_key
        self._f = fetcher

    @classmethod
    def create(
        cls, api_key: str, raw: RawStore | None = None, max_requests_per_minute: float = 4
    ) -> Massive:
        lim = RateLimiter(
            "massive", [LimitRule(window="minute", limit=max(int(max_requests_per_minute), 1))]
        )
        return cls(api_key, HttpFetcher("massive", lim, raw=raw, secrets=[api_key]))

    def ticker_as_of(self, ticker: str, on: date) -> dict[str, Any] | None:
        """Reference entry of the security that used ``ticker`` on ``on`` (or None)."""
        data = self._f.get_json(
            f"{BASE_URL}/v3/reference/tickers",
            label="tickers",
            params={"ticker": ticker, "date": on.isoformat(), "market": "stocks"},
            secret_params={"apiKey": self._key},
        )
        res = [r for r in data.get("results") or [] if r.get("ticker") == ticker]
        return res[0] if res else None

    # ------------------------------------------------------------- prices
    def daily_bars(self, symbols: list[str], start: date, end: date) -> pd.DataFrame:
        """Unadjusted bars, one call per symbol (free plan: last 2 years only)."""
        rows: list[dict[str, Any]] = []
        for sym in sorted(set(symbols)):
            data = self._f.get_json(
                f"{BASE_URL}/v2/aggs/ticker/{sym}/range/1/day/{start}/{end}",
                label="aggs",
                params={"adjusted": "false", "sort": "asc", "limit": 50000},
                secret_params={"apiKey": self._key},
                symbol=sym,
            )
            rows += [_bar(sym, r) for r in data.get("results") or []]
        if not rows:
            return empty_bars()
        return pd.DataFrame(rows, columns=BAR_COLUMNS).sort_values(
            ["symbol", "date"], ignore_index=True
        )

    def grouped_daily(self, session: date) -> pd.DataFrame:
        """Whole-market unadjusted bars for one session in a single call (contrast)."""
        data = self._f.get_json(
            f"{BASE_URL}/v2/aggs/grouped/locale/us/market/stocks/{session}",
            label="grouped",
            params={"adjusted": "false"},
            secret_params={"apiKey": self._key},
        )
        rows = [_bar(str(r["T"]), r) for r in data.get("results") or [] if r.get("T")]
        return pd.DataFrame(rows, columns=BAR_COLUMNS) if rows else empty_bars()

    def _pages(self, path: str, label: str, params: dict[str, Any], sym: str) -> list[Any]:
        out: list[Any] = []
        url, q = f"{BASE_URL}{path}", params
        while True:
            data = self._f.get_json(
                url, label=label, params=q, secret_params={"apiKey": self._key}, symbol=sym
            )
            out += data.get("results") or []
            nxt = data.get("next_url")
            if not nxt:
                break
            # next_url carries the cursor in its query; httpx would drop it when params are
            # passed separately, so split it into url + params
            u = httpx.URL(str(nxt))
            url, q = str(u.copy_with(query=None)), dict(u.params)
            if len(out) > 100_000:
                raise ProviderError(f"massive {label} {sym}: runaway pagination")
        return out

    def corporate_actions(
        self, symbols: list[str], start: date, end: date
    ) -> list[CorporateAction]:
        out: list[CorporateAction] = []
        for sym in sorted(set(symbols)):
            for s in self._pages("/stocks/v1/splits", "splits", {"ticker": sym}, sym):
                d = date.fromisoformat(str(s["execution_date"]))
                if start <= d <= end and s.get("split_from") and s.get("split_to"):
                    out.append(CorporateAction(symbol=sym, kind="split", ex_date=d,
                                               ratio=float(s["split_to"]) / float(s["split_from"]),
                                               source=self.name))  # fmt: skip
            divs = self._pages("/stocks/v1/dividends", "dividends", {"ticker": sym, "limit": 1000},
                               sym)  # fmt: skip
            for v in divs:
                if not v.get("ex_dividend_date") or v.get("currency", "USD") != "USD":
                    continue
                d = date.fromisoformat(str(v["ex_dividend_date"]))
                if start <= d <= end and v.get("cash_amount") is not None:
                    out.append(CorporateAction(symbol=sym, kind="cash_dividend", ex_date=d,
                                               cash_amount=float(v["cash_amount"]),
                                               source=self.name))  # fmt: skip
        return sorted(out, key=lambda a: (a.symbol, a.ex_date, a.kind))
