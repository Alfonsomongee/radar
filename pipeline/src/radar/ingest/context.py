"""Weekly context data that never enters a rule (ADR-0015): FINRA short interest (R8) and
EDGAR full-text forensic alarms (R9). Both are kept in Storage as cumulative parquet files
and published to Postgres by the CLI; a failure here never blocks the weekly run."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from datetime import date
from typing import Any

import pandas as pd

from radar.providers.edgar import FORENSIC_QUERIES, EdgarFullText, parse_full_text_hits
from radar.providers.finra import FinraShortInterest, parse_records
from radar.storage.parquet_store import DataStore

SHORT_PATH = "normalized/short_interest.parquet"
FORENSIC_PATH = "normalized/forensic_hits.parquet"
SHORT_KEY = ["symbol", "settlement_date"]
FORENSIC_KEY = ["cik", "kind", "accession_no", "document"]


def _merge(
    old: pd.DataFrame | None, rows: Sequence[Mapping[str, Any]], key: list[str]
) -> pd.DataFrame:
    new = pd.DataFrame(list(rows))
    if old is not None and not old.empty:
        new = pd.concat([old, new], ignore_index=True) if not new.empty else old
    if new.empty:
        return new
    return new.drop_duplicates(key, keep="last").sort_values(key, ignore_index=True)


def update_short_interest(
    store: DataStore,
    finra: FinraShortInterest,
    symbols: Sequence[str],
    since: date,
    until: date,
    log: Callable[[str], None] = lambda _: None,
) -> list[dict[str, Any]]:
    """Every settlement date in [since, until] for ``symbols``; returns the new rows."""
    rows: list[dict[str, Any]] = []
    for d in finra.settlement_dates(since, until):
        got = parse_records(finra.for_date(d, symbols), symbols)
        log(f"  {d}: {len(got)} de {len(symbols)} valores")
        rows += got
    store.write_parquet(SHORT_PATH, _merge(store.read_parquet(SHORT_PATH), rows, SHORT_KEY))
    return rows


def update_forensic(
    store: DataStore,
    fts: EdgarFullText,
    ciks: Sequence[str],
    since: date,
    until: date,
    log: Callable[[str], None] = lambda _: None,
) -> list[dict[str, Any]]:
    """Hits of the fixed phrases (FORENSIC_QUERIES) for ``ciks`` filed in [since, until]."""
    rows: list[dict[str, Any]] = []
    for kind, (phrases, forms) in FORENSIC_QUERIES.items():
        for ph in phrases:
            for page in fts.search(ph, forms, list(ciks), since.isoformat(), until.isoformat()):
                rows += parse_full_text_hits(page, kind, ph)
        log(f"  {kind}: {sum(r['kind'] == kind for r in rows)} documentos")
    store.write_parquet(
        FORENSIC_PATH, _merge(store.read_parquet(FORENSIC_PATH), rows, FORENSIC_KEY)
    )
    return rows


def short_interest_rows(short: pd.DataFrame | None, since: date) -> list[dict[str, Any]]:
    """``short_interest`` table rows settled on or after ``since`` (NaN -> None). The ratio to
    shares outstanding is computed point in time by the weekly run (scores_weekly.context)."""
    if short is None or short.empty:
        return []
    keep = short[[str(d) >= since.isoformat() for d in short["settlement_date"]]]
    return [{str(k): (None if v != v else v) for k, v in r.items()}
            for r in keep.to_dict("records")]  # fmt: skip


def forensic_rows(
    hits: pd.DataFrame | None, symbols_of: Mapping[str, list[str]]
) -> list[dict[str, Any]]:
    """``forensic_flags`` rows: one per symbol of the CIK (share classes share the CIK)."""
    if hits is None or hits.empty:
        return []
    out: list[dict[str, Any]] = []
    for r in hits.to_dict("records"):
        for sym in symbols_of.get(str(r["cik"]), []):
            out.append({"symbol": sym, **{str(k): v for k, v in r.items()}})
    return out
