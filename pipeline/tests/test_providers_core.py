from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import httpx
import pytest

from radar.providers.alpaca import AlpacaPrices
from radar.providers.base import (
    BudgetExhaustedError,
    CorporateAction,
    NotEntitledError,
    ProviderError,
)
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import (
    BudgetState,
    LimitRule,
    RateLimiter,
    load_state,
    save_state,
)

FIX = Path(__file__).parent / "fixtures" / "alpaca"


class FakeClock:
    def __init__(self, start: datetime) -> None:
        self.now = start
        self.slept: list[float] = []

    def __call__(self) -> datetime:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)
        self.now += timedelta(seconds=seconds)


def _tiingo_like(clock: FakeClock, state: BudgetState | None = None) -> RateLimiter:
    return RateLimiter(
        "tiingo",
        [
            LimitRule(window="hour", limit=50),
            LimitRule(window="day", limit=1000),
            LimitRule(window="unique_symbols_month", limit=500),
        ],
        state=state,
        clock=clock,
        sleeper=clock.sleep,
    )


# ------------------------------------------------------------------ limiter


def test_hourly_budget_applies_safety_margin_and_resets_next_hour() -> None:
    clock = FakeClock(datetime(2026, 11, 12, 15, 10, tzinfo=UTC))
    lim = _tiingo_like(clock)
    for _ in range(45):  # 50 * 0.9
        lim.acquire()
    with pytest.raises(BudgetExhaustedError, match="hour"):
        lim.acquire()
    clock.now += timedelta(hours=1)
    lim.acquire()
    assert lim.remaining("hour") == 44


def test_unique_symbols_per_month_counts_distinct_symbols_only() -> None:
    clock = FakeClock(datetime(2026, 11, 30, 12, 0, tzinfo=UTC))
    lim = RateLimiter(
        "t",
        [LimitRule(window="unique_symbols_month", limit=3)],
        safety_margin=0.0,
        clock=clock,
        sleeper=clock.sleep,
    )
    for sym in ("aapl", "AAPL", "MSFT", "IBM", "ibm"):
        lim.acquire(sym)
    with pytest.raises(BudgetExhaustedError, match="unique-symbol"):
        lim.acquire("NVDA")
    lim.acquire("MSFT")  # already counted this month
    clock.now = datetime(2026, 12, 1, 6, 0, tzinfo=UTC)  # 01:00 ET on Dec 1 -> new month
    lim.acquire("NVDA")
    assert lim.remaining("unique_symbols_month") == 2


def test_day_resets_at_new_york_midnight_not_utc() -> None:
    # 2026-11-13 03:00 UTC is still 2026-11-12 in New York.
    clock = FakeClock(datetime(2026, 11, 12, 20, 0, tzinfo=UTC))
    lim = RateLimiter(
        "t", [LimitRule(window="day", limit=2)], safety_margin=0.0, clock=clock, sleeper=clock.sleep
    )
    lim.acquire()
    clock.now = datetime(2026, 11, 13, 3, 0, tzinfo=UTC)
    lim.acquire()
    with pytest.raises(BudgetExhaustedError):
        lim.acquire()
    clock.now = datetime(2026, 11, 13, 5, 30, tzinfo=UTC)  # 00:30 ET
    lim.acquire()


def test_per_minute_window_waits_instead_of_failing() -> None:
    clock = FakeClock(datetime(2026, 11, 12, 15, 0, tzinfo=UTC))
    lim = RateLimiter("a", [LimitRule(window="minute", limit=2)], clock=clock, sleeper=clock.sleep)
    lim.acquire()
    lim.acquire()
    lim.acquire()
    assert len(clock.slept) == 1
    assert clock.slept[0] == pytest.approx(60.01)


def test_budget_state_persists_and_resumes(tmp_path: Path) -> None:
    clock = FakeClock(datetime(2026, 11, 12, 15, 10, tzinfo=UTC))
    lim = _tiingo_like(clock)
    for sym in ("A", "B", "C"):
        lim.acquire(sym)
    path = tmp_path / "budget" / "tiingo.json"
    save_state(lim.state, path)
    resumed = _tiingo_like(clock, state=load_state(path))
    assert resumed.remaining("hour") == 45 - 3
    assert resumed.remaining("unique_symbols_month") == 450 - 3
    assert load_state(tmp_path / "missing.json") == BudgetState()


# ------------------------------------------------------------------ http layer


def _fetcher(handler: httpx.MockTransport, raw: RawStore | None = None) -> HttpFetcher:
    clock = FakeClock(datetime(2026, 11, 12, 15, 0, tzinfo=UTC))
    lim = RateLimiter(
        "x", [LimitRule(window="minute", limit=1000)], clock=clock, sleeper=clock.sleep
    )
    return HttpFetcher(
        "x",
        lim,
        client=httpx.Client(transport=handler),
        raw=raw,
        secrets=["s3cret"],
        backoff_max=0.0,
    )


def test_retries_on_429_then_succeeds_and_saves_raw_without_secrets(tmp_path: Path) -> None:
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] < 3:
            return httpx.Response(429)
        return httpx.Response(200, json={"ok": 1})

    f = _fetcher(httpx.MockTransport(handler), RawStore(tmp_path))
    out = f.get_json(
        "https://example.test/x", label="lbl", params={"a": 1}, secret_params={"token": "s3cret"}
    )
    assert out == {"ok": 1}
    assert calls["n"] == 3
    saved = list(tmp_path.rglob("*.json"))
    assert len(saved) == 1
    assert "s3cret" not in str(saved[0])


def test_forbidden_is_not_entitled_and_redacted() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, text="subscription does not permit querying recent SIP s3cret")

    with pytest.raises(NotEntitledError, match="subscription") as exc:
        _fetcher(httpx.MockTransport(handler)).get_json("https://example.test/x", label="bars")
    assert "s3cret" not in str(exc.value)


def test_gives_up_after_repeated_5xx() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503)

    with pytest.raises(ProviderError, match="gave up"):
        _fetcher(httpx.MockTransport(handler)).get_json("https://example.test/x", label="bars")


# ------------------------------------------------------------------ alpaca


def _alpaca(handler: httpx.MockTransport) -> AlpacaPrices:
    return AlpacaPrices("kid", "s3cret", _fetcher(handler))


def test_alpaca_bars_paginate_and_always_request_sip() -> None:
    seen: list[httpx.Request] = []
    page1 = json.loads((FIX / "bars_page1.json").read_text(encoding="utf-8"))
    page2 = json.loads((FIX / "bars_page2.json").read_text(encoding="utf-8"))

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=page2 if "page_token" in request.url.params else page1)

    df = _alpaca(httpx.MockTransport(handler)).daily_bars(
        ["MSFT", "AAPL"], date(2020, 8, 26), date(2020, 9, 2)
    )
    assert len(seen) == 2
    for r in seen:
        assert r.url.params["feed"] == "sip"
        assert r.url.params["adjustment"] == "raw"
        assert r.headers["APCA-API-KEY-ID"] == "kid"
    assert set(df["symbol"]) == {"AAPL", "MSFT"}
    assert not df.duplicated(["symbol", "date"]).any()
    aapl = df[df["symbol"] == "AAPL"]
    closes = dict(zip(aapl["date"], aapl["close"], strict=True))
    # Unadjusted: the 4:1 split on 2020-08-31 is visible in raw closes.
    assert closes[date(2020, 8, 28)] == pytest.approx(499.23)
    assert closes[date(2020, 8, 31)] < 200


def test_alpaca_corporate_actions_map_splits_and_dividends() -> None:
    body = json.loads((FIX / "corporate_actions.json").read_text(encoding="utf-8"))

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=body)

    acts = _alpaca(httpx.MockTransport(handler)).corporate_actions(
        ["AAPL"], date(2020, 8, 1), date(2020, 8, 31)
    )
    split = next(a for a in acts if a.kind == "split")
    div = next(a for a in acts if a.kind == "cash_dividend")
    assert (split.ex_date, split.ratio) == (date(2020, 8, 31), 4.0)
    assert (div.ex_date, div.cash_amount) == (date(2020, 8, 7), 0.82)


def test_corporate_action_model_rejects_inconsistent_kinds() -> None:
    with pytest.raises(ValueError, match="split needs ratio"):
        CorporateAction(symbol="X", kind="split", ex_date=date(2020, 1, 2), source="t")
