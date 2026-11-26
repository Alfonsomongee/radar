"""Finnhub, free plan (ADR-0002 §2.5, DATA §2): live earnings calendar.

``GET /api/v1/calendar/earnings?from=&to=&token=`` returns ``{"earningsCalendar": [...]}``
with ``symbol, date, hour`` (``bmo`` / ``amc`` / ``dmh`` / empty), among others (P8).
A response holds at most ~1500 rows, so the calendar is requested week by week. There
is no free history: only for live use.

``GET /api/v1/company-news?symbol=&from=&to=&token=`` (free plan, North American companies,
about one year of history; checked 2026-11-16) returns a list of ``{category, datetime,
headline, id, image, related, source, summary, url}`` with ``datetime`` in Unix seconds. Used
as context only: the devil's-advocate review and the attention log (ADR-0016).
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from radar.providers.base import ProviderError
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import LimitRule, RateLimiter

BASE_URL = "https://finnhub.io/api/v1"
MAX_ROWS = 1500


class Finnhub:
    name = "finnhub"

    def __init__(self, api_key: str, fetcher: HttpFetcher) -> None:
        if not api_key:
            raise ProviderError("finnhub: FINNHUB_API_KEY is required")
        self._key = api_key
        self._f = fetcher

    @classmethod
    def create(
        cls, api_key: str, raw: RawStore | None = None, max_requests_per_minute: float = 60
    ) -> Finnhub:
        lim = RateLimiter(
            "finnhub", [LimitRule(window="minute", limit=max(int(max_requests_per_minute), 1))]
        )
        return cls(api_key, HttpFetcher("finnhub", lim, raw=raw, secrets=[api_key]))

    def earnings_week(self, start: date) -> list[dict[str, Any]]:
        data = self._f.get_json(
            f"{BASE_URL}/calendar/earnings",
            label="calendar-earnings",
            params={"from": start.isoformat(), "to": (start + timedelta(days=6)).isoformat()},
            secret_params={"token": self._key},
        )
        rows = list(data.get("earningsCalendar") or [])
        if len(rows) >= MAX_ROWS:
            raise ProviderError(f"finnhub: week {start} hit the {MAX_ROWS}-row cap")
        return rows

    def earnings(self, start: date, end: date) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        d = start
        while d <= end:
            out += [r for r in self.earnings_week(d) if r.get("date", "") <= end.isoformat()]
            d += timedelta(days=7)
        return out

    def company_news(self, symbol: str, start: date, end: date) -> list[dict[str, Any]]:
        data = self._f.get_json(
            f"{BASE_URL}/company-news",
            label="company-news",
            params={"symbol": symbol, "from": start.isoformat(), "to": end.isoformat()},
            secret_params={"token": self._key},
        )
        return list(data) if isinstance(data, list) else []
