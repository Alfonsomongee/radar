"""Tiingo EOD, free Starter plan: price history for the backtest (ADR-0002 §2.3, P6-P7).

* ``GET /tiingo/daily/<ticker>/prices?startDate&endDate&format=csv``: unadjusted
  ``open high low close volume`` plus ``divCash`` (cash dividend on the ex-date) and
  ``splitFactor`` (split ratio on the ex-date, 1.0 otherwise). Adjusted columns are
  ignored: the pipeline derives its own series (DATA §5.6).
* ``GET /tiingo/daily/<ticker>``: metadata (``name``, ``startDate``, ``endDate``).
* ``supported_tickers.zip`` (public, no key, outside the budget): every listing with
  ``ticker, exchange, assetType, priceCurrency, startDate, endDate``. A ticker can
  appear several times (reuse); ``/prices`` returns the CURRENT one (P7, EMC).
* Class shares use a dash (``BRK-B``), as in ``supported_tickers``.
* Budgets: 50 requests/hour, 1 000/day, 500 unique symbols/month (P6: no quota headers),
  enforced by the persistent ``RateLimiter``.
"""

from __future__ import annotations

import csv
import io
import zipfile
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import httpx
import pandas as pd

from radar.config import TiingoLimits
from radar.providers.base import BAR_COLUMNS, CorporateAction, ProviderError, empty_bars
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import BudgetState, LimitRule, RateLimiter

BASE_URL = "https://api.tiingo.com"
SUPPORTED_TICKERS_URL = "https://apimedia.tiingo.com/docs/tiingo/daily/supported_tickers.zip"


def tiingo_symbol(canonical: str) -> str:
    return canonical.replace(".", "-").upper()


def tiingo_limiter(limits: TiingoLimits, state: BudgetState | None = None) -> RateLimiter:
    """Hourly/daily/monthly budgets with the 10 % margin; the symbols reserved for the
    weekly Alpaca/Tiingo comparison are kept out of the backfill budget."""
    return RateLimiter(
        "tiingo",
        [
            LimitRule(window="hour", limit=limits.max_requests_per_hour),
            LimitRule(window="day", limit=limits.max_requests_per_day),
            LimitRule(
                window="unique_symbols_month",
                limit=limits.max_unique_symbols_per_month - limits.reserved_symbols_per_month,
            ),
        ],
        state=state,
    )


@dataclass(frozen=True)
class Listing:
    ticker: str
    exchange: str
    asset_type: str
    start: date | None
    end: date | None


def parse_supported_tickers(csv_text: str) -> dict[str, list[Listing]]:
    out: dict[str, list[Listing]] = {}
    for r in csv.DictReader(io.StringIO(csv_text)):
        t = (r.get("ticker") or "").upper()
        if not t or (r.get("priceCurrency") or "USD") != "USD":
            continue
        s, e = (r.get("startDate") or "").strip(), (r.get("endDate") or "").strip()
        out.setdefault(t, []).append(
            Listing(
                ticker=t,
                exchange=r.get("exchange") or "",
                asset_type=r.get("assetType") or "",
                start=date.fromisoformat(s) if s else None,
                end=date.fromisoformat(e) if e else None,
            )
        )
    return out


@dataclass
class TiingoSeries:
    bars: pd.DataFrame
    actions: list[CorporateAction] = field(default_factory=list)
    nbytes: int = 0


def parse_prices_csv(text: str, symbol: str) -> TiingoSeries:
    rows: list[dict[str, Any]] = []
    actions: list[CorporateAction] = []
    for r in csv.DictReader(io.StringIO(text)):
        if not r.get("date"):
            continue
        d = date.fromisoformat(r["date"][:10])
        rows.append(
            {
                "symbol": symbol,
                "date": d,
                "open": float(r["open"]),
                "high": float(r["high"]),
                "low": float(r["low"]),
                "close": float(r["close"]),
                "volume": float(r["volume"]),
            }
        )
        div = float(r.get("divCash") or 0.0)
        if div > 0:
            actions.append(
                CorporateAction(
                    symbol=symbol, kind="cash_dividend", ex_date=d, cash_amount=div, source="tiingo"
                )
            )
        split = float(r.get("splitFactor") or 1.0)
        if split > 0 and abs(split - 1.0) > 1e-9:
            actions.append(
                CorporateAction(
                    symbol=symbol, kind="split", ex_date=d, ratio=split, source="tiingo"
                )
            )
    bars = pd.DataFrame(rows, columns=BAR_COLUMNS) if rows else empty_bars()
    return TiingoSeries(bars=bars, actions=actions, nbytes=len(text.encode()))


class TiingoPrices:
    name = "tiingo"

    def __init__(self, api_key: str, fetcher: HttpFetcher) -> None:
        if not api_key:
            raise ProviderError("tiingo: TIINGO_API_KEY is required")
        self._headers = {"Authorization": f"Token {api_key}"}
        self._f = fetcher

    @classmethod
    def create(
        cls,
        api_key: str,
        limits: TiingoLimits,
        state: BudgetState | None = None,
        raw: RawStore | None = None,
    ) -> TiingoPrices:
        lim = tiingo_limiter(limits, state)
        return cls(api_key, HttpFetcher("tiingo", lim, raw=raw, secrets=[api_key]))

    @property
    def limiter(self) -> RateLimiter:
        return self._f.limiter

    def history(self, canonical: str, start: date, end: date) -> TiingoSeries:
        t = tiingo_symbol(canonical)
        body = self._f.get_bytes(
            f"{BASE_URL}/tiingo/daily/{t.lower()}/prices",
            label=f"prices-{t}",
            params={"startDate": start.isoformat(), "endDate": end.isoformat(), "format": "csv"},
            headers=self._headers,
            symbol=t,
            ext="csv",
        )
        text = body.decode("utf-8")
        if text.lstrip().startswith(("{", "[")) or "Error" in text[:200]:
            raise ProviderError(f"tiingo prices-{t}: unexpected body {text[:120]!r}")
        return parse_prices_csv(text, canonical)

    def meta(self, canonical: str) -> dict[str, Any]:
        t = tiingo_symbol(canonical)
        return self._f.get_json(
            f"{BASE_URL}/tiingo/daily/{t.lower()}",
            label=f"meta-{t}",
            headers=self._headers,
            symbol=t,
        )

    # PriceProvider interface (one request per symbol)
    def daily_bars(self, symbols: list[str], start: date, end: date) -> pd.DataFrame:
        frames = [self.history(s, start, end).bars for s in sorted(set(symbols))]
        frames = [f for f in frames if not f.empty]
        return pd.concat(frames, ignore_index=True) if frames else empty_bars()

    def corporate_actions(
        self, symbols: list[str], start: date, end: date
    ) -> list[CorporateAction]:
        out: list[CorporateAction] = []
        for s in sorted(set(symbols)):
            out += self.history(s, start, end).actions
        return out


def fetch_supported_tickers(client: httpx.Client | None = None) -> str:
    c = client or httpx.Client(timeout=120.0, follow_redirects=True)
    r = c.get(SUPPORTED_TICKERS_URL)
    r.raise_for_status()
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        return zf.read(zf.namelist()[0]).decode("utf-8")
