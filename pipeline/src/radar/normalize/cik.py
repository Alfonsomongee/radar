"""Ticker-interval -> CIK table (DATA §5.1, VALIDATION D1). Pure functions.

Resolution order for every interval that overlaps the backtest window:

1. manual override (``config/cik_overrides.csv``, versioned);
2. open interval of a current member: CIK from ``datasets/s-and-p-500-companies``;
3. Massive ``/v3/reference/tickers?ticker=T&date=D`` on the interval's last day;
4. if the Massive CIK's EDGAR names do not match the Massive name (it returned VMware's
   CIK for EMC Corp), the EDGAR name index (``cik-lookup-data.txt``) with that name,
   accepted only if it gives exactly one CIK.

Every CIK from steps 2-4 is accepted only if one of its EDGAR names (current or
former) matches the name reported by the source. Anything else stays unresolved and
must be added to the overrides file (a test requires full coverage).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import date

_STOP = {
    "THE", "INC", "INCORPORATED", "CORP", "CORPORATION", "CO", "COMPANY", "COMPANIES",
    "LTD", "LIMITED", "PLC", "LLC", "LP", "NV", "SA", "AG", "SE", "HOLDINGS", "HOLDING",
    "GROUP", "NEW", "DE", "DEL", "COM", "STK", "CLASS", "CL", "ORDINARY", "SHARES",
    "SHS", "COMMON", "STOCK", "A", "B", "C", "AND", "OF", "INTERNATIONAL", "INTL",
    "TRUST", "REIT", "N", "V", "L", "P", "INCOME", "PROPERTIES",
}  # fmt: skip


def name_tokens(name: str) -> list[str]:
    s = re.sub(r"\(.*?\)", " ", name.upper())  # "(Class A)", "(DE)"
    s = s.replace("&", " AND ").replace("'", "")
    toks = [t for t in re.split(r"[^A-Z0-9]+", s) if t]
    return [t for t in toks if t not in _STOP]


def name_key(name: str) -> str:
    return " ".join(name_tokens(name))


def names_match(a: str, b: str) -> bool:
    """Loose company-name equality: same first significant token, or one name's tokens
    contained in the other's, or Jaccard >= 0.5."""
    ta, tb = name_tokens(a), name_tokens(b)
    if not ta or not tb:
        return False
    sa, sb = set(ta), set(tb)
    if ta[0] == tb[0] and (len(ta[0]) >= 3 or ta[:2] == tb[:2]):
        return True
    if sa <= sb or sb <= sa:
        return True
    # "AT&T" -> ["AT", "T"] vs "ATT": compare with spaces removed
    if "".join(ta) == "".join(tb):
        return True
    return len(sa & sb) / len(sa | sb) >= 0.5


@dataclass(frozen=True)
class ResolvedInterval:
    ticker: str
    start: date
    end: date | None
    interval_source: str
    cik: str | None
    name: str | None
    cik_source: str  # override | datasets | massive | edgar_name | unresolved
    note: str = ""


@dataclass(frozen=True)
class SourceHit:
    cik: str | None
    name: str | None


def resolve_interval(
    ticker: str,
    start: date,
    end: date | None,
    interval_source: str,
    *,
    override: tuple[str, str] | None,
    current: SourceHit | None,
    massive: SourceHit | None,
    edgar_names: Callable[[str], list[str]],
    name_index: Mapping[str, set[str]],
) -> ResolvedInterval:
    def make(cik: str | None, name: str | None, src: str, note: str = "") -> ResolvedInterval:
        return ResolvedInterval(ticker, start, end, interval_source, cik, name, src, note)

    if override is not None:
        return make(override[0], override[1], "override")

    def verified(hit: SourceHit) -> bool:
        if not hit.cik or not hit.name:
            return False
        return any(names_match(hit.name, n) for n in edgar_names(hit.cik))

    notes: list[str] = []
    if current is not None and current.cik:
        if verified(current):
            return make(current.cik, current.name, "datasets")
        notes.append(f"datasets CIK {current.cik} name mismatch")
    if massive is not None and massive.cik:
        if verified(massive):
            return make(massive.cik, massive.name, "massive")
        notes.append(f"massive CIK {massive.cik} name mismatch")
    for hit in (massive, current):
        if hit is not None and hit.name:
            ciks = name_index.get(name_key(hit.name), set())
            if len(ciks) == 1:
                cik = next(iter(ciks))
                return make(cik, hit.name, "edgar_name", "; ".join(notes))
            if len(ciks) > 1:
                notes.append(f"{len(ciks)} EDGAR CIKs named {hit.name!r}")
    if massive is None:
        notes.append("no Massive result")
    return make(None, None, "unresolved", "; ".join(notes))


def build_name_index(lines: Iterable[str]) -> dict[str, set[str]]:
    """Index of EDGAR ``cik-lookup-data.txt`` (``NAME:CIK:`` per line) by ``name_key``."""
    idx: dict[str, set[str]] = {}
    for line in lines:
        parts = line.rstrip("\n").rsplit(":", 2)
        if len(parts) != 3 or not parts[1].strip().isdigit():
            continue
        key = name_key(parts[0])
        if key:
            idx.setdefault(key, set()).add(parts[1].strip().zfill(10))
    return idx
