"""FRED (St. Louis Fed) series observations (DATA §1): VIX/VIX3M (R3), EURUSD backup.

``GET https://api.stlouisfed.org/fred/series/observations`` with ``series_id``,
``observation_start``, ``observation_end``, ``file_type=json``; missing values are ".".
"""

from __future__ import annotations

from datetime import date

import pandas as pd

from radar.providers.base import ProviderError
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import LimitRule, RateLimiter

OBSERVATIONS_URL = "https://api.stlouisfed.org/fred/series/observations"


def parse_observations(data: dict[str, object]) -> pd.Series:
    obs = data.get("observations")
    if not isinstance(obs, list):
        raise ProviderError("fred: response without observations")
    pairs = [
        (date.fromisoformat(str(o["date"])), float(o["value"]))  # pyright: ignore[reportUnknownArgumentType]
        for o in obs  # pyright: ignore[reportUnknownVariableType]
        if str(o.get("value", ".")).strip() not in (".", "")  # pyright: ignore[reportUnknownMemberType]
    ]
    return pd.Series(dict(pairs), dtype="float64").sort_index()


class Fred:
    name = "fred"

    def __init__(self, api_key: str, fetcher: HttpFetcher) -> None:
        if not api_key:
            raise ProviderError("fred: FRED_API_KEY is required")
        self._key = api_key
        self._f = fetcher

    @classmethod
    def create(cls, api_key: str, raw: RawStore | None = None) -> Fred:
        # FRED allows 120 requests/min; we never need more than a few per run.
        lim = RateLimiter("fred", [LimitRule(window="minute", limit=60)])
        return cls(api_key, HttpFetcher("fred", lim, raw=raw, secrets=[api_key]))

    def series(self, series_id: str, start: date, end: date) -> pd.Series:
        data = self._f.get_json(
            OBSERVATIONS_URL,
            label=f"obs-{series_id}",
            params={
                "series_id": series_id,
                "observation_start": start.isoformat(),
                "observation_end": end.isoformat(),
                "file_type": "json",
            },
            secret_params={"api_key": self._key},
        )
        return parse_observations(data)
