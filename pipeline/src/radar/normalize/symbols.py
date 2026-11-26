"""Symbol formats per provider and share-class de-duplication (DATA §5.1).

Canonical form uses a dot (``BRK.B``). Formats verified with real calls on 2026-11-12:

* Alpaca: dot (``BRK.B`` OK, ``BRK-B`` -> HTTP 400 "invalid symbol");
* Finnhub: dot (both forms answer; the dot is the documented one);
* Tiingo: dash (``supported_tickers`` lists ``BRK-B``; preferreds as ``AGN-P-A``).

Providers not listed here must be verified before adding them (CLAUDE.md rule 9).
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Literal

Provider = Literal["alpaca", "finnhub", "tiingo"]
_SEP: dict[Provider, str] = {"alpaca": ".", "finnhub": ".", "tiingo": "-"}


def canonical(symbol: str) -> str:
    """``brk-b`` / ``BRK/B`` / ``BRK.B`` -> ``BRK.B``."""
    s = symbol.strip().upper()
    for sep in ("-", "/", " "):
        s = s.replace(sep, ".")
    return s


def to_provider(symbol: str, provider: Provider) -> str:
    return canonical(symbol).replace(".", _SEP[provider])


def from_provider(symbol: str, provider: Provider) -> str:
    return canonical(symbol) if _SEP[provider] != "." else symbol.strip().upper()


def primary_share_class(
    cik_by_symbol: Mapping[str, str], adv50: Mapping[str, float]
) -> dict[str, str]:
    """For each CIK, the share class with the highest ADV50 (DATA §5.1: only that one is
    eligible). Ties or missing ADV50 fall back to alphabetical order. Returns
    ``{symbol: primary_symbol_of_its_cik}``."""
    groups: dict[str, list[str]] = {}
    for sym, cik in cik_by_symbol.items():
        groups.setdefault(cik, []).append(sym)
    out: dict[str, str] = {}
    for syms in groups.values():
        best = sorted(syms, key=lambda s: (-adv50.get(s, float("-inf")), s))[0]
        for s in syms:
            out[s] = best
    return out


def secondary_classes(cik_by_symbol: Mapping[str, str], adv50: Mapping[str, float]) -> set[str]:
    prim = primary_share_class(cik_by_symbol, adv50)
    return {s for s, p in prim.items() if s != p}


def dedupe(symbols: Iterable[str]) -> list[str]:
    return sorted({canonical(s) for s in symbols})
