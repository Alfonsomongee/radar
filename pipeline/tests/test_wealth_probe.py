"""Offline tests of the wealth probe parsers (synthetic payloads, no network)."""

from __future__ import annotations

from datetime import date

from radar.wealth.probe import coingecko_history_limit_hit, parse_yahoo_chart, parse_yahoo_search


def test_parse_yahoo_search_keeps_only_fund_quotes() -> None:
    payload = {"quotes": [
        {"symbol": "0P0000TEST.F", "quoteType": "MUTUALFUND", "longname": "Fund X"},
        {"symbol": "ABC", "quoteType": "EQUITY", "shortname": "ABC Inc"},
        {"quoteType": "MUTUALFUND"},
    ]}  # fmt: skip
    assert parse_yahoo_search(payload) == [("0P0000TEST.F", "Fund X")]
    assert parse_yahoo_search({}) == []


def test_parse_yahoo_chart_skips_null_closes() -> None:
    payload = {"chart": {"result": [{
        "timestamp": [1_700_000_000, 1_700_086_400, 1_700_172_800],
        "indicators": {"quote": [{"close": [10.5, None, 11.25]}]},
    }]}}  # fmt: skip
    assert parse_yahoo_chart(payload) == [(date(2023, 11, 14), 10.5), (date(2023, 11, 16), 11.25)]


def test_parse_yahoo_chart_error_payload_is_empty() -> None:
    assert parse_yahoo_chart({"chart": {"result": None, "error": {"code": "Not Found"}}}) == []
    assert parse_yahoo_chart({}) == []


def test_coingecko_history_limit_detection() -> None:
    limited = {"error": {"status": {"error_code": 10012, "error_message": "limited to 365 days"}}}
    assert coingecko_history_limit_hit(limited) is True
    assert coingecko_history_limit_hit({"market_data": {}}) is False
