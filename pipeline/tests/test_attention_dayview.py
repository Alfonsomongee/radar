"""Attention log and on-demand day view (ADR-0016). Wikidata and pageview parsing use real
responses recorded on 2026-11-16; everything else is synthetic. No network."""

from __future__ import annotations

import json
import math
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import pytest

from radar.dayview import day_view_rows, next_request, summary
from radar.ingest.attention import (
    ATTENTION_PATH,
    MIN_BASE_DAYS,
    NEWS_CAP,
    NEWS_SPLIT_AT,
    attention_rows,
    news_count,
    news_week,
    store_attention,
    wiki_measures,
)
from radar.providers.wikimedia import (
    parse_articles,
    parse_pageviews,
    parse_ticker_articles,
    sparql_query,
    ticker_query,
)
from radar.storage.parquet_store import DataStore

FIX = Path(__file__).parent / "fixtures" / "wikimedia"
T = date(2026, 11, 13)


def _load(name: str) -> dict[str, Any]:
    return json.loads((FIX / name).read_text(encoding="utf-8"))


# --- Wikidata and pageviews ---------------------------------------------------------


def test_sparql_queries_pad_ciks_and_filter_current_listings() -> None:
    q = sparql_query(["320193"])
    assert '"0000320193"' in q
    assert "wdt:P5531" in q
    t = ticker_query(["XOM"])
    assert "wd:Q13677" in t
    assert "wd:Q82059" in t
    assert "pq:P582" in t


def test_parse_articles_by_cik_from_a_recorded_answer() -> None:
    arts = parse_articles(_load("sparql_cik.json"))
    assert arts["0000320193"] == "Apple_Inc."
    assert arts["0000789019"] == "Microsoft"
    assert arts["0001067983"] == "Berkshire_Hathaway"


def test_ticker_fallback_drops_ambiguous_tickers() -> None:
    arts = parse_ticker_articles(_load("sparql_ticker.json"))
    assert arts["XOM"] == "ExxonMobil"
    assert "TKO" not in arts  # two articles (TKO Group Holdings and WWE): no guess
    assert "PYPL" not in arts


def test_parse_pageviews_from_a_recorded_answer() -> None:
    v = parse_pageviews(_load("pageviews_apple.json"))
    assert min(v) == date(2026, 11, 4)
    assert max(v) == T
    assert len(v) == 10
    assert all(isinstance(x, int) and x > 0 for x in v.values())


# --- measures -----------------------------------------------------------------------


def _views(level: int, last_week: int, days: int = 380) -> dict[date, int]:
    out = {T - timedelta(days=i): level for i in range(7, days)}
    out |= {T - timedelta(days=i): last_week for i in range(7)}
    return out


def test_wiki_measures_compare_the_week_with_its_year() -> None:
    m = wiki_measures(_views(100, 300), T)
    assert m["wiki_views_7d"] == 2100
    assert m["wiki_base_7d"] == 700
    assert m["wiki_abnormal"] == pytest.approx(math.log(2101 / 701), abs=1e-4)


def test_wiki_measures_need_history_for_the_base() -> None:
    short = _views(100, 100, days=7 + MIN_BASE_DAYS - 1)
    m = wiki_measures(short, T)
    assert m["wiki_views_7d"] == 700
    assert m["wiki_base_7d"] is None
    assert wiki_measures({}, T)["wiki_views_7d"] is None


def test_news_count_ignores_repeated_and_empty_headlines() -> None:
    assert news_count([{"headline": "A"}, {"headline": " a "}, {"headline": ""}, {}]) == 1


def test_news_week_asks_day_by_day_when_the_answer_looks_truncated() -> None:
    calls: list[tuple[date, date]] = []

    def news(sym: str, a: date, b: date) -> list[dict[str, Any]]:
        calls.append((a, b))
        if a != b:
            return [{"headline": f"w{i}"} for i in range(NEWS_SPLIT_AT)]
        n = NEWS_CAP if a == T else 10
        return [{"headline": f"{a}-{i}"} for i in range(n)]

    n, capped = news_week(news, "AAA", T - timedelta(days=6), T)
    assert len(calls) == 8  # one weekly call, then seven daily ones
    assert n == 6 * 10 + NEWS_CAP
    assert capped
    calls.clear()
    assert news_week(lambda s, a, b: [{"headline": "x"}], "B", T - timedelta(days=6), T) == (
        1,
        False,
    )


def test_attention_rows_share_articles_isolate_errors_and_rank() -> None:
    asked: list[str] = []

    def views(art: str, a: date, b: date) -> dict[date, int]:
        asked.append(art)
        if art == "Broken":
            raise RuntimeError("boom")
        return _views(100, 400 if art == "Hot" else 100)

    def news(sym: str, a: date, b: date) -> list[dict[str, Any]]:
        if sym == "ERR":
            raise RuntimeError("down")
        return [{"headline": f"{sym}{i}"} for i in range(3 if sym == "HOT" else 1)]

    arts = {"GOOG": "Alphabet", "GOOGL": "Alphabet", "HOT": "Hot", "ERR": "Broken"}
    rows = {r["symbol"]: r for r in attention_rows(T, ["GOOG", "GOOGL", "HOT", "ERR", "NONE"],
                                                    arts, views, news)}  # fmt: skip
    assert asked.count("Alphabet") == 1  # GOOG and GOOGL share the article
    assert rows["HOT"]["wiki_abnormal_pct"] == pytest.approx(100 * 2.5 / 3, abs=0.05)
    assert rows["ERR"]["wiki_views_7d"] is None
    assert rows["ERR"]["news_7d"] is None
    assert rows["NONE"]["wiki_article"] is None
    assert rows["NONE"]["news_7d"] == 1
    assert rows["HOT"]["news_capped"] is False
    no_news = attention_rows(T, ["HOT"], arts, views, None)
    assert no_news[0]["news_7d"] is None
    assert no_news[0]["news_pct"] is None


def test_store_attention_keeps_one_row_per_week_and_symbol(tmp_path: Path) -> None:
    store = DataStore(tmp_path, None)
    store_attention(store, [{"as_of": "2026-11-13", "symbol": "A", "news_7d": 1}])
    store_attention(store, [{"as_of": "2026-11-13", "symbol": "A", "news_7d": 2},
                            {"as_of": "2026-11-20", "symbol": "A", "news_7d": 3}])  # fmt: skip
    df = store.read_parquet(ATTENTION_PATH)
    assert df is not None
    assert df["news_7d"].tolist() == [2, 3]


# --- day view -----------------------------------------------------------------------


def test_next_request_is_the_oldest_pending_one() -> None:
    reqs = [{"id": "b", "status": "pending", "requested_at": "2026-11-16T10:00:00+00:00"},
            {"id": "a", "status": "pending", "requested_at": "2026-11-16T09:00:00+00:00"},
            {"id": "c", "status": "done", "requested_at": "2026-11-15T09:00:00+00:00"}]  # fmt: skip
    got = next_request(reqs)
    assert got is not None
    assert got["id"] == "a"
    assert next_request([reqs[2]]) is None


def _cross(sym: str, stage: str, failed: list[str]) -> dict[str, Any]:
    return {"as_of": "2026-11-16", "symbol": sym, "eligible": stage != "G", "conv_rank": 90.0,
            "fund_rank": 60.0, "mom_rank": 70.0, "raw": {"close": 12.5, "sma200": 10.0},
            "z": {"x": 1}, "eligibility": {}, "context": {"flags": []},
            "funnel": {"stage": stage, "failed": failed, "values": {}}}  # fmt: skip


def test_day_view_rows_keep_only_the_day_view_columns() -> None:
    rows = day_view_rows([_cross("A", "S", [])], "2026-11-16T18:00:00+00:00", "req-1")
    r = rows[0]
    assert r["close"] == 12.5
    assert r["request_id"] == "req-1"
    assert "z" not in r
    assert "raw" not in r
    assert "eligibility" not in r
    assert r["funnel"]["stage"] == "S"


def test_day_view_summary_says_it_is_not_a_signal() -> None:
    rows = [_cross("A", "S", []), _cross("B", "C", ["C1"]), _cross("C", "P", ["P1", "P4"]),
            _cross("D", "G", ["G3"])]  # fmt: skip
    text = summary("2026-11-16", rows)
    assert "NO genera señales" in text
    assert "4 miembros → 3 elegibles → 2 con C1-C4 → 1 con setup → 1 sin veto" in text
    assert "Pasan todas las capas hoy: A" in text
    assert "B (C1)" in text
    assert "C (" not in text
