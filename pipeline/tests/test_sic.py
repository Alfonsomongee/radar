"""ADR-0012: SIC -> GICS table. Financials and Real Estate matter most (G1 excludes them)."""

from __future__ import annotations

import pytest

from radar.normalize.sic import gics_from_sic, load_sic_table
from radar.strategy.eligibility import GICS_SECTOR_CODES

T = load_sic_table()


def test_every_sector_in_the_table_is_a_gics_sector() -> None:
    assert {r.sector for r in T if r.sector} <= set(GICS_SECTOR_CODES)


@pytest.mark.parametrize(
    ("sic", "sector"),
    [
        (6021, "Financials"),  # national banks
        (6311, "Financials"),  # life insurance
        (6211, "Financials"),  # brokers
        (6798, "Real Estate"),  # REIT, inside the 6700-6799 Financials range
        (6512, "Real Estate"),
        (6770, "Financials"),
        (2834, "Health Care"),  # pharma, inside chemicals
        (3674, "Information Technology"),
        (1311, "Energy"),
        (4911, "Utilities"),
        (4953, "Industrials"),  # waste, inside utilities
        (5411, "Consumer Staples"),
        (5651, "Consumer Discretionary"),
        (3714, "Consumer Discretionary"),
        (7311, "Communication Services"),
    ],
)
def test_adr0012_known_codes(sic: int, sector: str) -> None:
    assert gics_from_sic(sic, T) == (sector, False)


@pytest.mark.parametrize("sic", [7372, 7370, 5122, 5331, 5912, 3711, 3826, 7389, 8731])
def test_adr0012_ambiguous_codes_are_not_guessed(sic: int) -> None:
    assert gics_from_sic(sic, T) == (None, True)


def test_adr0012_missing_or_unknown_code() -> None:
    assert gics_from_sic(None, T) == (None, False)
    assert gics_from_sic("", T) == (None, False)
    assert gics_from_sic(9995, T) == (None, False)  # blank check / non-operating
