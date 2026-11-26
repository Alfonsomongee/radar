"""Build the ticker-interval -> CIK table (``radar universe build``; DATA §5.1, D1).

Network calls are cached under ``data/cache/`` so a rebuild only queries what is new.
The result is versioned in ``reference/constituents_cik.csv``; manual corrections go in
``config/cik_overrides.csv`` (``ticker,start,cik,name,reason``).
"""

from __future__ import annotations

import csv
import json
from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

from radar.config import PIPELINE_ROOT, Settings
from radar.normalize.cik import (
    ResolvedInterval,
    SourceHit,
    build_name_index,
    resolve_interval,
)
from radar.providers.base import ProviderError
from radar.providers.constituents import (
    DATASETS_CONSTITUENTS_URL,
    FJA_HISTORY_URL,
    CurrentMember,
    Interval,
    fetch_text,
    parse_datasets_constituents,
    parse_fja_history,
    reconcile_current,
)

# ADR-0002 §2.3: the price history (and therefore the CIK table) starts in 2012.
WINDOW_START = date(2012, 1, 1)
REFERENCE_DIR = PIPELINE_ROOT / "reference"
CIK_TABLE = REFERENCE_DIR / "constituents_cik.csv"
OVERRIDES = PIPELINE_ROOT / "config" / "cik_overrides.csv"
SPLITS = PIPELINE_ROOT / "config" / "interval_splits.csv"
CACHE_DIR = PIPELINE_ROOT / "data" / "cache"
FIELDS = ["ticker", "start", "end", "interval_source", "cik", "name", "cik_source", "note"]


def load_overrides(path: Path = OVERRIDES) -> dict[tuple[str, date], tuple[str, str]]:
    if not path.exists():
        return {}
    out: dict[tuple[str, date], tuple[str, str]] = {}
    with path.open(encoding="utf-8", newline="") as fh:
        for r in csv.DictReader(fh):
            key = (r["ticker"].strip(), date.fromisoformat(r["start"].strip()))
            out[key] = (r["cik"].strip().zfill(10), r["name"].strip())
    return out


def load_splits(path: Path = SPLITS) -> list[tuple[str, date]]:
    """``ticker, split_on, reason``: one ticker used by two companies inside one interval."""
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as fh:
        return [
            (r["ticker"].strip(), date.fromisoformat(r["split_on"].strip()))
            for r in csv.DictReader(fh)
        ]


def apply_splits(intervals: list[Interval], splits: list[tuple[str, date]]) -> list[Interval]:
    """Cuts an interval at ``split_on``: [start, split_on - 1] and [split_on, end]."""
    out: list[Interval] = []
    for iv in intervals:
        parts = [iv]
        for tk, on in sorted(splits):
            if tk != iv.ticker:
                continue
            last = parts[-1]
            if last.start < on and (last.end is None or on <= last.end):
                parts[-1] = last.model_copy(update={"end": on - timedelta(days=1)})
                parts.append(Interval(ticker=tk, start=on, end=last.end, source="split"))
        out += parts
    return out


def write_table(rows: list[ResolvedInterval], path: Path = CIK_TABLE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS, lineterminator="\n")
        w.writeheader()
        for r in rows:
            d = asdict(r)
            d["start"] = r.start.isoformat()
            d["end"] = r.end.isoformat() if r.end else ""
            d["cik"] = r.cik or ""
            d["name"] = r.name or ""
            w.writerow(d)


def read_table(path: Path = CIK_TABLE) -> list[ResolvedInterval]:
    with path.open(encoding="utf-8", newline="") as fh:
        return [
            ResolvedInterval(
                ticker=r["ticker"],
                start=date.fromisoformat(r["start"]),
                end=date.fromisoformat(r["end"]) if r["end"] else None,
                interval_source=r["interval_source"],
                cik=r["cik"] or None,
                name=r["name"] or None,
                cik_source=r["cik_source"],
                note=r["note"],
            )
            for r in csv.DictReader(fh)
        ]


class _JsonCache:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.data: dict[str, Any] = (
            json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        )

    def get_or(self, key: str, fn: Callable[[], Any]) -> Any:
        if key not in self.data:
            self.data[key] = fn()
            self.save()
        return self.data[key]

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, indent=0, sort_keys=True), encoding="utf-8")


def build_universe(
    settings: Settings, log: Callable[[str], None] = print
) -> tuple[list[ResolvedInterval], list[CurrentMember]]:
    from radar.providers.edgar import Edgar
    from radar.providers.massive import Massive

    if not settings.sec_user_agent or not settings.massive_api_key:
        raise ProviderError("universe: SEC_USER_AGENT and MASSIVE_API_KEY are required")
    intervals, last = parse_fja_history(fetch_text(FJA_HISTORY_URL))
    current = parse_datasets_constituents(fetch_text(DATASETS_CONSTITUENTS_URL))
    intervals = apply_splits(reconcile_current(intervals, last, current), load_splits())
    todo: list[Interval] = [i for i in intervals if i.overlaps(WINDOW_START)]
    log(f"{len(intervals)} intervalos; {len(todo)} desde {WINDOW_START}; fja hasta {last}")

    edgar = Edgar.create(
        settings.sec_user_agent, max_per_second=settings.providers.edgar.max_requests_per_second
    )
    massive = Massive.create(
        settings.massive_api_key.get_secret_value(),
        max_requests_per_minute=settings.providers.massive.max_requests_per_minute,
    )
    names_cache = _JsonCache(CACHE_DIR / "edgar_names.json")
    massive_cache = _JsonCache(CACHE_DIR / "massive_tickers.json")
    overrides = load_overrides()
    cur_by_sym = {m.symbol: m for m in current}
    name_index: dict[str, set[str]] | None = None

    def edgar_names(cik: str) -> list[str]:
        def fetch() -> list[str]:
            try:
                return edgar.company_names(cik)
            except ProviderError:
                return []

        return names_cache.get_or(cik, fetch)

    def get_index() -> dict[str, set[str]]:
        nonlocal name_index
        if name_index is None:
            p = CACHE_DIR / "cik-lookup-data.txt"
            if not p.exists():
                log("descargando cik-lookup-data.txt de EDGAR…")
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("\n".join(edgar.cik_lookup_lines()), encoding="utf-8")
            name_index = build_name_index(p.read_text(encoding="utf-8").splitlines())
        return name_index

    rows: list[ResolvedInterval] = []
    for n, iv in enumerate(todo, 1):
        cur = cur_by_sym.get(iv.ticker) if iv.end is None else None
        hit_cur = SourceHit(cur.cik, cur.name) if cur else None
        hit_m: SourceHit | None = None
        if (iv.ticker, iv.start) not in overrides and (cur is None or not cur.cik):
            on = iv.end or datetime.now(UTC).date()
            key = f"{iv.ticker}|{on.isoformat()}"
            res = massive_cache.get_or(key, lambda t=iv.ticker, d=on: massive.ticker_as_of(t, d))
            if res:
                hit_m = SourceHit(res.get("cik"), res.get("name"))
        r = resolve_interval(
            iv.ticker,
            iv.start,
            iv.end,
            iv.source,
            override=overrides.get((iv.ticker, iv.start)),
            current=hit_cur,
            massive=hit_m,
            edgar_names=edgar_names,
            name_index=_LazyIndex(get_index),
        )
        rows.append(r)
        if n % 50 == 0:
            log(f"  {n}/{len(todo)}")
    unresolved = [r for r in rows if r.cik is None]
    log(f"resueltos {len(rows) - len(unresolved)}/{len(rows)}; sin CIK: {len(unresolved)}")
    return rows, current


class _LazyIndex(dict[str, set[str]]):
    """Mapping that loads the (large) EDGAR name index only on first lookup."""

    def __init__(self, loader: Callable[[], dict[str, set[str]]]) -> None:
        super().__init__()
        self._loader = loader

    def get(self, key: str, default: Any = None) -> Any:  # type: ignore[override]
        return self._loader().get(key, default)
