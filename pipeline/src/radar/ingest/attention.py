"""Investor attention log (ADR-0016): context only, never a rule.

Every week, for each member of the index at the last session ``t``:

* **Wikipedia** (Da, Engelberg and Gao 2011 use search volume; Wikipedia views are the free,
  public and point-in-time proxy): views of the company article by people in the 7 days
  ending ``t``, the average 7-day total of the previous 52 weeks, and the abnormal
  attention ``ln((views_7d + 1) / (base + 1))``.
* **News** (Fang and Peress 2009): number of Finnhub headlines in the same 7 days. Finnhub
  keeps only about a year, which is why it is logged from now on.

The rows are stored in ``normalized/attention.parquet`` and ``attention_weekly`` so the
live IC panel can measure them in 6-12 months. Any use as a rule needs an ADR and a
backtest (ADR-0016).
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from datetime import date, timedelta
from typing import Any

import pandas as pd

from radar.context import percentiles
from radar.storage.parquet_store import DataStore

ATTENTION_PATH = "normalized/attention.parquet"
ATTENTION_KEY = ["as_of", "symbol"]
WINDOW_DAYS = 7
BASE_WEEKS = 52
MIN_BASE_DAYS = 180  # fewer days of history: no base, no abnormal attention
NEWS_SPLIT_AT = 200  # a weekly answer this long may be truncated: ask day by day
NEWS_CAP = 240  # a daily answer this long is probably truncated too (news_capped)


def wiki_measures(views: Mapping[date, int], t: date) -> dict[str, float | int | None]:
    """7-day views ending ``t``, the 52-week base and the abnormal attention."""
    last = [t - timedelta(days=i) for i in range(WINDOW_DAYS)]
    if not any(d in views for d in last):
        return {"wiki_views_7d": None, "wiki_base_7d": None, "wiki_abnormal": None}
    v7 = sum(views.get(d, 0) for d in last)
    start = t - timedelta(days=WINDOW_DAYS + 7 * BASE_WEEKS - 1)
    end = t - timedelta(days=WINDOW_DAYS)
    base_days = [views[d] for d in views if start <= d <= end]
    if len(base_days) < MIN_BASE_DAYS:
        return {"wiki_views_7d": v7, "wiki_base_7d": None, "wiki_abnormal": None}
    base = WINDOW_DAYS * sum(base_days) / len(base_days)
    return {"wiki_views_7d": v7, "wiki_base_7d": round(base, 1),
            "wiki_abnormal": round(math.log((v7 + 1) / (base + 1)), 4)}  # fmt: skip


def news_count(news: Sequence[Mapping[str, Any]]) -> int:
    """Distinct headlines (the same story is often repeated by several feeds)."""
    return len({str(n.get("headline") or "").strip().lower() for n in news} - {""})


def news_week(
    news: Callable[[str, date, date], Sequence[Mapping[str, Any]]],
    sym: str,
    first: date,
    t: date,
) -> tuple[int, bool]:
    """Distinct headlines from ``first`` to ``t`` and whether a response hit Finnhub's cap.
    A response holds at most ~250 items (AAPL and NVDA gave 247-248 for a week on
    2026-11-16), so a busy week is asked again day by day."""
    got = list(news(sym, first, t))
    if len(got) < NEWS_SPLIT_AT:
        return news_count(got), False
    got, capped = [], False
    for i in range((t - first).days + 1):
        d = first + timedelta(days=i)
        day = list(news(sym, d, d))
        capped |= len(day) >= NEWS_CAP
        got += day
    return news_count(got), capped


def attention_rows(
    t: date,
    symbols: Sequence[str],
    articles: Mapping[str, str],
    views: Callable[[str, date, date], Mapping[date, int]],
    news: Callable[[str, date, date], Sequence[Mapping[str, Any]]] | None,
    log: Callable[[str], None] = lambda _: None,
) -> list[dict[str, Any]]:
    """One row per symbol (``articles``: ticker -> Wikipedia title). Errors of one source
    leave that measure empty; they never stop the step."""
    start = t - timedelta(days=WINDOW_DAYS + 7 * BASE_WEEKS - 1)
    week = t - timedelta(days=WINDOW_DAYS - 1)
    rows: list[dict[str, Any]] = []
    cache: dict[str, Mapping[date, int]] = {}  # GOOG and GOOGL share the article
    errors = 0
    for sym in sorted(symbols):
        art = articles.get(sym)
        row: dict[str, Any] = {"as_of": t.isoformat(), "symbol": sym, "wiki_article": art}
        w: Mapping[date, int] = {}
        if art:
            try:
                if art not in cache:
                    cache[art] = views(art, start, t)
                w = cache[art]
            except Exception as e:
                errors += 1
                log(f"  {sym}: Wikipedia {type(e).__name__}")
        row.update(wiki_measures(w, t))
        n: int | None = None
        capped: bool | None = None
        if news is not None:
            try:
                n, capped = news_week(news, sym, week, t)
            except Exception as e:
                errors += 1
                log(f"  {sym}: noticias {type(e).__name__}")
        row["news_7d"] = n
        row["news_capped"] = capped
        rows.append(row)
    ab = percentiles({r["symbol"]: r["wiki_abnormal"] for r in rows})
    nw = percentiles({r["symbol"]: (float(r["news_7d"]) if r["news_7d"] is not None else None)
                      for r in rows})  # fmt: skip
    for r in rows:
        r["wiki_abnormal_pct"] = round(ab[r["symbol"]], 1) if r["symbol"] in ab else None
        r["news_pct"] = round(nw[r["symbol"]], 1) if r["symbol"] in nw else None
    if errors:
        log(f"  {errors} errores aislados (esas medidas quedan vacías)")
    return rows


def store_attention(store: DataStore, rows: Sequence[Mapping[str, Any]]) -> None:
    new = pd.DataFrame(list(rows))
    old = store.read_parquet(ATTENTION_PATH)
    if old is not None and not old.empty:
        new = pd.concat([old, new], ignore_index=True)
    if not new.empty:
        new = new.drop_duplicates(ATTENTION_KEY, keep="last").sort_values(
            ATTENTION_KEY, ignore_index=True
        )
    store.write_parquet(ATTENTION_PATH, new)
