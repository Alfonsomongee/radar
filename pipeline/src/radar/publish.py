"""Publish to Supabase Postgres what the web reads (SPEC §5).

Only the last ``PRICE_YEARS`` years of prices go to Postgres (operating OHLCV and TR
close, DATA §5.6); the full history stays in Parquet. Writes are idempotent upserts by
primary key, in batches.
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable, Iterable, Mapping, Sequence
from datetime import date, timedelta
from typing import Any, Protocol

import pandas as pd

from radar.normalize.cik import ResolvedInterval

PRICE_YEARS = 3
BATCH = 2000
RETRY_WAITS = (2.0, 5.0, 15.0, 30.0)  # seconds before each new attempt of an idempotent upsert


class TableWriter(Protocol):
    def upsert(self, table: str, rows: list[dict[str, Any]], on_conflict: str) -> None: ...


class SupabaseWriter:
    """Service-role client: bypasses RLS. The key only exists in env / Actions secrets."""

    def __init__(
        self, url: str, service_key: str, sleep: Callable[[float], None] = time.sleep
    ) -> None:
        from supabase import create_client

        self._url, self._key, self._sleep = url, service_key, sleep
        self._c: Any = create_client(url, service_key)

    def upsert(self, table: str, rows: list[dict[str, Any]], on_conflict: str) -> None:
        """Idempotent (upsert by primary key), so a dropped connection is retried with a new
        client: a long run (or a laptop that went to sleep) must not lose the whole week."""
        retry_transport(
            lambda: self._c.table(table).upsert(rows, on_conflict=on_conflict).execute(),
            self._reconnect,
            self._sleep,
        )

    def _reconnect(self) -> None:
        from supabase import create_client

        self._c = create_client(self._url, self._key)

    def insert(self, table: str, row: dict[str, Any]) -> dict[str, Any]:
        res = self._c.table(table).insert(row).execute()
        return dict(res.data[0])


def retry_transport(
    call: Callable[[], Any],
    reconnect: Callable[[], None],
    sleep: Callable[[float], None],
    waits: Sequence[float] = RETRY_WAITS,
) -> Any:
    """Run ``call``; on a network error (connection dropped or refused, timeout) reconnect and
    try again after each wait. Only for idempotent calls. Other errors propagate at once."""
    import httpx

    for wait in (*waits, None):
        try:
            return call()
        except httpx.TransportError:
            if wait is None:
                raise
            sleep(wait)
            reconnect()
    return None  # unreachable


def _clean(v: Any) -> Any:
    if v is None:
        return None
    if isinstance(v, float) and not math.isfinite(v):
        return None
    if isinstance(v, (date, pd.Timestamp)):
        return pd.Timestamp(v).date().isoformat()
    if hasattr(v, "item"):  # numpy scalar
        return _clean(v.item())  # pyright: ignore[reportAttributeAccessIssue]
    return v


def _batches(w: TableWriter, table: str, rows: Sequence[dict[str, Any]], key: str) -> int:
    for i in range(0, len(rows), BATCH):
        w.upsert(table, [{k: _clean(v) for k, v in r.items()} for r in rows[i : i + BATCH]], key)
    return len(rows)


def price_rows(symbol: str, derived: pd.DataFrame, since: date) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for r in derived.to_dict("records"):
        d = pd.Timestamp(r["date"]).date()
        if d < since:
            continue
        vol = r["volume"]
        v = None if vol is None or pd.isna(vol) else round(float(vol))
        out.append({"symbol": symbol, "date": d, "open": r["open"], "high": r["high"],
                    "low": r["low"], "close": r["close"], "close_tr": r["tr_close"],
                    "volume": v})  # fmt: skip
    return out


def publish_prices(
    w: TableWriter, derived: Mapping[str, pd.DataFrame], as_of: date, years: int = PRICE_YEARS
) -> int:
    since = as_of - timedelta(days=round(365.25 * years))
    rows: list[dict[str, Any]] = []
    for sym, df in sorted(derived.items()):
        rows += price_rows(sym, df, since)
    return _batches(w, "prices_daily", rows, "symbol,date")


def publish_fx(w: TableWriter, fx: pd.DataFrame, as_of: date, years: int = PRICE_YEARS) -> int:
    since = as_of - timedelta(days=round(365.25 * years))
    rows = [{"date": pd.Timestamp(d).date(), "eurusd": float(v)}
            for d, v in zip(fx["date"], fx["eurusd"], strict=True)
            if pd.Timestamp(d).date() >= since]  # fmt: skip
    return _batches(w, "fx_daily", rows, "date")


def macro_rows(macro: pd.DataFrame, as_of: date, years: int = PRICE_YEARS) -> list[dict[str, Any]]:
    """Long format for ``macro_daily``: one row per (series, date) with a value."""
    since = as_of - timedelta(days=round(365.25 * years))
    out: list[dict[str, Any]] = []
    for col in macro.columns:
        if col == "date":
            continue
        for d, v in zip(macro["date"], macro[col], strict=True):
            day = pd.Timestamp(d).date()
            if day >= since and v is not None and not pd.isna(v):
                out.append({"series": str(col), "date": day, "value": float(v)})
    return out


def publish_macro(w: TableWriter, macro: pd.DataFrame, as_of: date) -> int:
    return _batches(w, "macro_daily", macro_rows(macro, as_of), "series,date")


def publish_reference(
    w: TableWriter,
    table: Iterable[ResolvedInterval],
    current: Mapping[str, Mapping[str, Any]],
) -> tuple[int, int]:
    """``tickers`` (current members with GICS) and ``constituents_history`` (2012+)."""
    ivs = list(table)
    hist = [{"symbol": r.ticker, "start_date": r.start, "end_date": r.end, "cik": r.cik}
            for r in ivs]  # fmt: skip
    hist = list({(h["symbol"], h["start_date"]): h for h in hist}.values())
    tick = [{"symbol": s, "cik": m.get("cik"), "name": m.get("name"),
             "gics_sector": m.get("gics_sector"), "gics_industry": m.get("gics_sub_industry"),
             "share_class_group": m.get("cik"), "is_eligible": m.get("is_eligible")}
            for s, m in sorted(current.items())]  # fmt: skip
    return (_batches(w, "tickers", tick, "symbol"),
            _batches(w, "constituents_history", hist, "symbol,start_date"))  # fmt: skip
