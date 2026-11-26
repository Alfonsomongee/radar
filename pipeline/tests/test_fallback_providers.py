"""Massive and yfinance fallback adapters (DATA §1-2) with recorded response shapes."""

from __future__ import annotations

from datetime import date
from typing import Any

import httpx
import pandas as pd
import pytest

from radar.providers.http import HttpFetcher
from radar.providers.limits import LimitRule, RateLimiter
from radar.providers.massive import Massive
from radar.providers.yahoo import YahooPrices, split_factor_after, unadjust

# Shapes copied from live responses on 2026-11-12 (values trimmed)
AGGS = {
    "ticker": "AAPL",
    "adjusted": False,
    "status": "OK",
    "results": [
        {"v": 64757691.9, "o": 342.67, "c": 338.32, "h": 343.8, "l": 335.82, "t": 1793595600000},
        {"v": 63160026.4, "o": 325.58, "c": 331.9, "h": 334.5, "l": 325.33, "t": 1793682000000},
    ],
}
SPLITS = {
    "status": "OK",
    "results": [
        {"execution_date": "2020-08-31", "split_from": 1.0, "split_to": 4.0, "ticker": "AAPL"},
        {"execution_date": "2014-06-09", "split_from": 1.0, "split_to": 7.0, "ticker": "AAPL"},
    ],
}
DIVS_1 = {
    "status": "OK",
    "next_url": "https://api.massive.com/stocks/v1/dividends?cursor=abc",
    "results": [
        {"ticker": "AAPL", "ex_dividend_date": "2022-11-04", "cash_amount": 0.23, "currency": "USD"}
    ],
}
DIVS_2 = {
    "status": "OK",
    "results": [
        {"ticker": "AAPL", "ex_dividend_date": "2013-02-07", "cash_amount": 2.65, "currency": "USD"}
    ],
}


def _massive(routes: dict[str, Any], seen: list[httpx.URL]) -> Massive:
    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.url)
        if "cursor" in str(req.url):
            return httpx.Response(200, json=DIVS_2)
        for k, v in routes.items():
            if k in req.url.path:
                return httpx.Response(200, json=v)
        return httpx.Response(404, json={})

    lim = RateLimiter("massive", [LimitRule(window="minute", limit=1000)])
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return Massive("k", HttpFetcher("massive", lim, client=client, secrets=["k"]))


def test_massive_bars_are_unadjusted_with_ny_session_dates() -> None:
    seen: list[httpx.URL] = []
    m = _massive({"/v2/aggs/ticker/AAPL": AGGS}, seen)
    df = m.daily_bars(["AAPL"], date(2026, 11, 2), date(2026, 11, 6))
    assert list(df["date"]) == [date(2026, 11, 2), date(2026, 11, 3)]
    assert df.iloc[0]["close"] == 338.32
    assert seen[0].params["adjusted"] == "false"


def test_massive_actions_follow_next_url_and_filter_dates() -> None:
    seen: list[httpx.URL] = []
    m = _massive({"/stocks/v1/splits": SPLITS, "/stocks/v1/dividends": DIVS_1}, seen)
    acts = m.corporate_actions(["AAPL"], date(2012, 1, 1), date(2026, 11, 12))
    kinds = [(a.kind, a.ex_date, a.ratio or a.cash_amount) for a in acts]
    assert kinds == [
        ("cash_dividend", date(2013, 2, 7), 2.65),  # second page, as paid (pre-split)
        ("split", date(2014, 6, 9), 7.0),
        ("split", date(2020, 8, 31), 4.0),
        ("cash_dividend", date(2022, 11, 4), 0.23),
    ]
    assert any("cursor" in str(u) for u in seen)
    assert not m.corporate_actions(["AAPL"], date(2023, 1, 1), date(2023, 2, 1))


# ------------------------------------------------------------------ yfinance

NVDA_SPLITS = {date(2024, 6, 10): 10.0, date(2021, 7, 20): 4.0}


def test_split_factor_counts_only_later_splits() -> None:
    assert split_factor_after(date(2024, 6, 7), NVDA_SPLITS) == 10.0
    assert split_factor_after(date(2024, 6, 10), NVDA_SPLITS) == 1.0
    assert split_factor_after(date(2020, 1, 2), NVDA_SPLITS) == 40.0


def _yahoo_frame() -> pd.DataFrame:
    idx = pd.DatetimeIndex(["2024-06-07", "2024-06-10"]).tz_localize("America/New_York")
    return pd.DataFrame({"Open": [119.77, 120.37], "High": [121.0, 123.0],
                         "Low": [118.0, 117.0], "Close": [120.888, 121.79],
                         "Volume": [412_000_000.0, 314_000_000.0]}, index=idx)  # fmt: skip


def test_yahoo_unadjust_restores_pre_split_prices_and_volume() -> None:
    df = unadjust(_yahoo_frame(), "NVDA", NVDA_SPLITS)
    assert df.iloc[0]["close"] == pytest.approx(1208.88)  # pre-split print
    assert df.iloc[0]["volume"] == pytest.approx(41_200_000.0)
    assert df.iloc[1]["close"] == pytest.approx(121.79)


class _FakeTicker:
    def __init__(self, sym: str) -> None:
        self.sym = sym
        self.splits = pd.Series({pd.Timestamp(k): v for k, v in NVDA_SPLITS.items()})
        self.dividends = pd.Series({pd.Timestamp("2024-03-05"): 0.004,
                                    pd.Timestamp("2024-06-11"): 0.01})  # fmt: skip

    def history(self, **_: Any) -> pd.DataFrame:
        return _yahoo_frame()


def test_yahoo_adapter_bars_and_dividends_as_paid() -> None:
    y = YahooPrices(pause_seconds=0, ticker_factory=_FakeTicker)
    bars = y.daily_bars(["NVDA"], date(2024, 6, 7), date(2024, 6, 10))
    assert len(bars) == 2
    acts = y.corporate_actions(["NVDA"], date(2024, 1, 1), date(2024, 12, 31))
    div = [a for a in acts if a.kind == "cash_dividend"]
    assert div[0].cash_amount == pytest.approx(0.04)  # 0.004 adjusted x 10
    assert div[1].cash_amount == pytest.approx(0.01)
    assert [a.ratio for a in acts if a.kind == "split"] == [10.0]
