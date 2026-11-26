"""SIC code -> GICS sector for companies no longer in the index (ADR-0012). Pure.

``config/sic_to_gics.csv`` holds ranges ``sic_from..sic_to``; the narrowest range containing the
code wins. An empty sector marks an ambiguous code: it is resolved by hand in
``config/historical_sectors.csv`` (``source = manual``), never guessed.
"""

from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

from radar.config import PIPELINE_ROOT

SIC_TABLE = PIPELINE_ROOT / "config" / "sic_to_gics.csv"


@dataclass(frozen=True)
class SicRange:
    lo: int
    hi: int
    sector: str | None  # None = ambiguous


def load_sic_table(path: Path = SIC_TABLE) -> list[SicRange]:
    with path.open(encoding="utf-8", newline="") as fh:
        return [
            SicRange(int(r["sic_from"]), int(r["sic_to"]), r["gics_sector"].strip() or None)
            for r in csv.DictReader(fh)
        ]


def gics_from_sic(sic: int | str | None, table: list[SicRange]) -> tuple[str | None, bool]:
    """(sector, ambiguous). ``(None, False)`` when no range covers the code (or no code)."""
    try:
        code = int(str(sic).strip())
    except (TypeError, ValueError):
        return None, False
    hits = [r for r in table if r.lo <= code <= r.hi]
    if not hits:
        return None, False
    best = min(hits, key=lambda r: r.hi - r.lo)
    return best.sector, best.sector is None
