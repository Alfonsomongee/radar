"""Kenneth R. French Data Library: daily Fama-French 5 factors and momentum (context only).

Files checked by hand on 2026-11-14 (``https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/
ftp/<name>.zip``, one CSV inside): a few lines of notes, a header such as
``,Mkt-RF,SMB,HML,RMW,CMA,RF`` (``,Mom`` / ``,WML`` for momentum), rows ``YYYYMMDD, values``
in **percent**, ``-99.99`` for missing, and a copyright line at the end. The library is updated
monthly with about a month of delay. Used for factor exposure in the web, never in a rule.
"""

from __future__ import annotations

import io
import zipfile
from datetime import date

import pandas as pd

from radar.providers.base import ProviderError
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import LimitRule, RateLimiter

BASE_URL = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/{name}.zip"

# region -> (5-factor file, momentum file)
FILES = {
    "us": ("F-F_Research_Data_5_Factors_2x3_daily_CSV", "F-F_Momentum_Factor_daily_CSV"),
    "developed": ("Developed_5_Factors_Daily_CSV", "Developed_Mom_Factor_Daily_CSV"),
}
COLUMNS = {"mkt-rf": "mkt_rf", "smb": "smb", "hml": "hml", "rmw": "rmw", "cma": "cma",
           "rf": "rf", "mom": "mom", "wml": "mom"}  # fmt: skip


def parse_csv(text: str) -> pd.DataFrame:
    """First table of a French CSV -> ``date`` + factor columns as decimals (NaN if missing)."""
    rows: list[list[str]] = []
    header: list[str] | None = None
    for line in text.splitlines():
        cells = [c.strip() for c in line.split(",")]
        if header is None:
            names = [c.lower() for c in cells[1:]]
            if len(cells) > 1 and cells[0] == "" and names and all(n in COLUMNS for n in names):
                header = [COLUMNS[n] for n in names]
            continue
        if not (cells[0].isdigit() and len(cells[0]) == 8):
            if rows:
                break  # end of the daily table (annual tables or copyright follow)
            continue
        rows.append(cells[: len(header) + 1])
    if header is None or not rows:
        raise ProviderError("french: no daily table found")
    df = pd.DataFrame(rows, columns=["date", *header])
    df["date"] = [date(int(d[:4]), int(d[4:6]), int(d[6:])) for d in df["date"]]
    for c in header:
        v = pd.to_numeric(df[c], errors="coerce")
        df[c] = v.where(v > -99.98) / 100.0
    return df


def unzip_csv(body: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        names = [n for n in z.namelist() if n.lower().endswith(".csv")]
        if not names:
            raise ProviderError("french: zip without a CSV")
        return z.read(names[0]).decode("latin-1")


def merge_region(five: pd.DataFrame, mom: pd.DataFrame) -> pd.DataFrame:
    """Five factors + momentum on the common dates."""
    out = five.merge(mom[["date", "mom"]], on="date", how="inner")
    return out[["date", "mkt_rf", "smb", "hml", "rmw", "cma", "mom", "rf"]].sort_values(
        "date", ignore_index=True
    )


class FrenchLibrary:
    name = "french"

    def __init__(self, fetcher: HttpFetcher) -> None:
        self._f = fetcher

    @classmethod
    def create(cls, raw: RawStore | None = None) -> FrenchLibrary:
        lim = RateLimiter("french", [LimitRule(window="second", limit=1)])
        return cls(HttpFetcher("french", lim, raw=raw))

    def region(self, region: str) -> pd.DataFrame:
        if region not in FILES:
            raise ProviderError(f"french: unknown region {region}")
        five, mom = (
            parse_csv(unzip_csv(self._f.get_bytes(BASE_URL.format(name=n), label=n, ext="zip")))
            for n in FILES[region]
        )
        return merge_region(five, mom)
