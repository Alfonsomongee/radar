"""Wikidata and Wikimedia pageviews (ADR-0016): investor attention, logged as context only.

* ``GET https://query.wikidata.org/sparql?query=&format=json``: the English Wikipedia
  article of each company, matched by its SEC CIK (Wikidata property P5531, stored with 10
  digits, e.g. ``0000320193``) or, when Wikidata has no CIK, by its current ticker on NYSE
  (Q13677) or Nasdaq (Q82059) (P414 with qualifier P249, no end date P582) if exactly one
  article matches. About 90 % of the index has a CIK and almost all the rest a ticker.
* ``GET https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/
  all-access/user/{article}/daily/{YYYYMMDD}/{YYYYMMDD}``: daily views by people (bots
  excluded), ``{"items": [{"timestamp": "2026110100", "views": 4538, ...}]}``; 404 when
  the article has no data in the range. History since July 2015.

Both are free and keyless (pageview data is public domain). Wikimedia rejects requests
without a descriptive User-Agent (403, checked 2026-11-16), so one is always sent;
``WIKIMEDIA_USER_AGENT`` can replace the default with the owner's contact details.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from typing import Any
from urllib.parse import quote, unquote

from radar.providers.base import NotFoundError
from radar.providers.http import HttpFetcher
from radar.providers.limits import LimitRule, RateLimiter

SPARQL_URL = "https://query.wikidata.org/sparql"
PAGEVIEWS_URL = (
    "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/"
    "all-access/user/{article}/daily/{start}/{end}"
)
DEFAULT_USER_AGENT = (
    "radar-sp500/0.1 (+https://meta.wikimedia.org/wiki/User-Agent_policy; "
    "private low-volume research)"
)
ENWIKI = "https://en.wikipedia.org/wiki/"
SPARQL_BATCH = 200


def sparql_query(ciks: Iterable[str]) -> str:
    values = " ".join(f'"{c.zfill(10)}"' for c in ciks)
    return (
        "SELECT ?cik ?article WHERE { VALUES ?cik { " + values + " } "
        "?item wdt:P5531 ?cik . "
        "?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }"
    )


def ticker_query(tickers: Iterable[str]) -> str:
    values = " ".join(f'"{t}"' for t in tickers)
    return (
        "SELECT ?ticker ?article WHERE { VALUES ?ticker { " + values + " } "
        "VALUES ?ex { wd:Q13677 wd:Q82059 } "
        "?item p:P414 ?st . ?st ps:P414 ?ex ; pq:P249 ?ticker . "
        "FILTER NOT EXISTS { ?st pq:P582 ?end } "
        "?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }"
    )


def parse_ticker_articles(payload: dict[str, Any]) -> dict[str, str]:
    """``{ticker: title}`` only when exactly one article matches the ticker."""
    found: dict[str, set[str]] = {}
    for b in payload.get("results", {}).get("bindings", []) or []:
        t = str(b.get("ticker", {}).get("value", ""))
        url = str(b.get("article", {}).get("value", ""))
        if t and url.startswith(ENWIKI):
            found.setdefault(t, set()).add(unquote(url[len(ENWIKI) :]))
    return {t: next(iter(a)) for t, a in found.items() if len(a) == 1}


def parse_articles(payload: dict[str, Any]) -> dict[str, str]:
    """``{cik10: article title with underscores}``; the first title (alphabetical) wins when
    several items share a CIK."""
    out: dict[str, str] = {}
    rows = payload.get("results", {}).get("bindings", []) or []
    for b in sorted(rows, key=lambda r: str(r.get("article", {}).get("value", ""))):
        cik = str(b.get("cik", {}).get("value", "")).zfill(10)
        url = str(b.get("article", {}).get("value", ""))
        if cik and url.startswith(ENWIKI) and cik not in out:
            out[cik] = unquote(url[len(ENWIKI) :])
    return out


def parse_pageviews(payload: dict[str, Any]) -> dict[date, int]:
    out: dict[date, int] = {}
    for it in payload.get("items", []) or []:
        ts = str(it.get("timestamp", ""))
        if len(ts) >= 8:
            out[date(int(ts[:4]), int(ts[4:6]), int(ts[6:8]))] = int(it.get("views") or 0)
    return out


class Wikimedia:
    name = "wikimedia"

    def __init__(self, fetcher: HttpFetcher, user_agent: str) -> None:
        self._f = fetcher
        self._h = {"User-Agent": user_agent, "Accept": "application/json"}

    @classmethod
    def create(cls, user_agent: str | None = None, max_per_second: int = 10) -> Wikimedia:
        lim = RateLimiter("wikimedia", [LimitRule(window="second", limit=max_per_second)])
        return cls(HttpFetcher("wikimedia", lim), user_agent or DEFAULT_USER_AGENT)

    def articles(self, ciks: Iterable[str]) -> dict[str, str]:
        cs = sorted({c.zfill(10) for c in ciks if c})
        out: dict[str, str] = {}
        for i in range(0, len(cs), SPARQL_BATCH):
            q = sparql_query(cs[i : i + SPARQL_BATCH])
            data = self._f.get_json(
                SPARQL_URL,
                label="wikidata-sparql",
                params={"query": q, "format": "json"},
                headers=self._h,
            )
            out.update(parse_articles(data))
        return out

    def articles_by_ticker(self, tickers: Iterable[str]) -> dict[str, str]:
        ts = sorted(set(tickers))
        out: dict[str, str] = {}
        for i in range(0, len(ts), SPARQL_BATCH):
            data = self._f.get_json(
                SPARQL_URL,
                label="wikidata-sparql",
                params={"query": ticker_query(ts[i : i + SPARQL_BATCH]), "format": "json"},
                headers=self._h,
            )
            out.update(parse_ticker_articles(data))
        return out

    def daily_views(self, article: str, start: date, end: date) -> dict[date, int]:
        url = PAGEVIEWS_URL.format(article=quote(article, safe=""), start=f"{start:%Y%m%d}",
                                   end=f"{end:%Y%m%d}")  # fmt: skip
        try:
            return parse_pageviews(self._f.get_json(url, label="pageviews", headers=self._h))
        except NotFoundError:
            return {}
