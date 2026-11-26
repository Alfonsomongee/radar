"""EDGAR fundamentals store with refresh of new filings only (DATA §3, §4; ROADMAP Phase 2).

Per CIK:

* ``normalized/facts/{CIK}.parquet``: XBRL facts of the tags in ``FLOW_TAGS`` and
  ``INSTANT_TAGS`` with ``accepted_at`` (point in time, DATA §4).
* ``normalized/filings/{CIK}.parquet``: the filing index (accession, form, acceptance,
  8-K items) for G2 and the 8-K Item 2.02 earnings history.

A successor registrant (holding-company reorganization, e.g. XOM in 2026) inherits the
facts and filings of its predecessor CIKs listed in ``config/cik_predecessors.csv``;
they are concatenated and the point-in-time logic keeps the latest version per period.

A company is downloaded again only when ``submissions`` shows a 10-K/10-Q accession
newer than the one stored in ``state/edgar_seen.json`` (one cheap request per company).
"""

from __future__ import annotations

import csv
import json
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pandas as pd

from radar.config import PIPELINE_ROOT
from radar.normalize.xbrl import (
    DEBT_EVIDENCE_TAGS,
    FLOW_TAGS,
    FORMS,
    INSTANT_TAGS,
    SOURCE_ONLY_TAGS,
    accepted_index,
    facts_frame,
)
from radar.providers.base import ProviderError
from radar.providers.edgar import Edgar, EdgarFilings
from radar.storage.parquet_store import DataStore

PREDECESSORS_CSV = PIPELINE_ROOT / "config" / "cik_predecessors.csv"
FACTS_DIR = "normalized/facts"
FILINGS_DIR = "normalized/filings"
SEEN_PATH = "state/edgar_seen.json"
USED_TAGS = (
    {t for tags in (*FLOW_TAGS.values(), *INSTANT_TAGS.values()) for t in tags}
    | set(DEBT_EVIDENCE_TAGS)
    | set(SOURCE_ONLY_TAGS)
)  # ADR-0010 §2: parts of composite entries
FILING_COLS = ["accessionNumber", "form", "filingDate", "acceptanceDateTime", "reportDate",
               "items"]  # fmt: skip


def latest_periodic(rows: Iterable[dict[str, Any]]) -> str | None:
    """Accession of the most recently accepted 10-K/10-Q (or amendment)."""
    best: tuple[str, str] | None = None
    for r in rows:
        if r.get("form") in FORMS and r.get("acceptanceDateTime"):
            k = (str(r["acceptanceDateTime"]), str(r["accessionNumber"]))
            if best is None or k > best:
                best = k
    return None if best is None else best[1]


def recent_rows(sub: dict[str, Any]) -> list[dict[str, Any]]:
    p = sub.get("filings", {}).get("recent", {}) or {}
    n = len(p.get("accessionNumber", []))
    return [{c: p[c][i] if i < len(p[c]) else None for c in p} for i in range(n)]


def load_predecessors(path: Path = PREDECESSORS_CSV) -> dict[str, list[str]]:
    """successor CIK -> predecessor CIKs (10-digit strings)."""
    if not path.exists():
        return {}
    out: dict[str, list[str]] = {}
    with path.open(encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            out.setdefault(r["successor_cik"].zfill(10), []).append(r["predecessor_cik"].zfill(10))
    return out


def slim_facts(df: pd.DataFrame) -> pd.DataFrame:
    return df[df["tag"].isin(USED_TAGS)].reset_index(drop=True)


@dataclass
class FundamentalsRun:
    checked: int = 0
    refreshed: list[str] = field(default_factory=list)
    errors: dict[str, str] = field(default_factory=dict)


def update_fundamentals(
    store: DataStore,
    edgar: Edgar,
    ciks: Iterable[str],
    *,
    force: bool = False,
    predecessors: Mapping[str, Sequence[str]] | None = None,
    log: Callable[[str], None] = lambda _: None,
) -> FundamentalsRun:
    preds = load_predecessors() if predecessors is None else predecessors
    raw_seen = store.read_bytes(SEEN_PATH, fresh=True)
    seen: dict[str, str] = json.loads(raw_seen) if raw_seen else {}
    files = EdgarFilings(edgar)
    run = FundamentalsRun()
    for i, cik in enumerate(sorted(set(ciks))):
        run.checked += 1
        try:
            sub = edgar.submissions(cik)
            latest = latest_periodic(recent_rows(sub))
            have = store.read_bytes(f"{FACTS_DIR}/{cik}.parquet") is not None
            if not force and have and latest is not None and seen.get(cik) == latest:
                continue
            index: list[dict[str, Any]] = []
            frames: list[pd.DataFrame] = []
            for c in (*preds.get(cik, ()), cik):
                idx = list(files.filing_index(c))
                frames.append(slim_facts(facts_frame(files.companyfacts(c), accepted_index(idx))))
                index += idx
            facts = pd.concat(frames, ignore_index=True) if len(frames) > 1 else frames[0]
            fil = pd.DataFrame([{c: r.get(c) for c in FILING_COLS} for r in index],
                               columns=FILING_COLS)  # fmt: skip
            store.write_parquet(f"{FACTS_DIR}/{cik}.parquet", facts)
            store.write_parquet(f"{FILINGS_DIR}/{cik}.parquet", fil)
            if latest is not None:
                seen[cik] = latest
            run.refreshed.append(cik)
        except ProviderError as exc:
            run.errors[cik] = str(exc)
            log(f"  {cik}: {exc}")
        if (i + 1) % 50 == 0:
            log(f"  {i + 1} empresas revisadas, {len(run.refreshed)} actualizadas")
            store.write_bytes(SEEN_PATH, json.dumps(seen, indent=0).encode())
    store.write_bytes(SEEN_PATH, json.dumps(seen, indent=0).encode())
    return run
