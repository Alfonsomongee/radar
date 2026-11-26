"""ECB Data Portal: EUR reference rates (ADR-0002 P11).

``EXR/D.USD.EUR.SP00.A`` = US dollars per euro, 14:15 CET reference rate, published the
same day (lag 1 day in practice). No key. Response ``format=csvdata`` with columns
``TIME_PERIOD`` and ``OBS_VALUE``.
"""

from __future__ import annotations

import csv
import io
from datetime import date

import pandas as pd

from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import LimitRule, RateLimiter

EURUSD_URL = "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A"


def parse_ecb_csv(text: str) -> pd.Series:
    vals: dict[date, float] = {}
    for r in csv.DictReader(io.StringIO(text)):
        v = (r.get("OBS_VALUE") or "").strip()
        if r.get("TIME_PERIOD") and v and v.upper() != "NAN":
            vals[date.fromisoformat(r["TIME_PERIOD"][:10])] = float(v)
    return pd.Series(vals, dtype="float64").sort_index()


class Ecb:
    name = "ecb"

    def __init__(self, fetcher: HttpFetcher) -> None:
        self._f = fetcher

    @classmethod
    def create(cls, raw: RawStore | None = None) -> Ecb:
        return cls(
            HttpFetcher("ecb", RateLimiter("ecb", [LimitRule(window="second", limit=2)]), raw=raw)
        )

    def eurusd(self, start: date, end: date) -> pd.Series:
        body = self._f.get_bytes(
            EURUSD_URL,
            label="eurusd",
            params={
                "format": "csvdata",
                "startPeriod": start.isoformat(),
                "endPeriod": end.isoformat(),
            },
            ext="csv",
        )
        return parse_ecb_csv(body.decode("utf-8"))
