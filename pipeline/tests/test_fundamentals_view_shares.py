"""Share counts on the split basis of t (STRATEGY F5-F7, F8 condition 7, G6).

NVDA split 10:1 with ex-date 2024-06-10 (and 4:1 on 2021-07-20). Its 10-Ks filed after a
split restate the earlier years on the new basis, so the split factor must count only the
splits after the filing that gave the value, never after the period end.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pandas as pd

from radar.features.fundamentals import diluted_shares_cagr
from radar.normalize.fundamentals_view import build_view
from radar.normalize.xbrl import PointInTime

GOLDEN = Path(__file__).parent / "fixtures" / "golden"
SPLITS = {date(2021, 7, 20): 4.0, date(2024, 6, 10): 10.0}


def _facts() -> pd.DataFrame:
    f = pd.read_csv(GOLDEN / "NVDA_facts.csv.gz")
    for c in ("start", "end", "available_date"):
        f[c] = [None if pd.isna(x) else pd.Timestamp(x).date() for x in f[c]]
    return f


def _view(t: date):
    def sf(d: date) -> float:
        out = 1.0
        for ex, r in SPLITS.items():
            if d < ex <= t:
                out *= r
        return out

    return build_view(PointInTime(_facts()).as_of(t), t, sf)


def test_g6_restated_years_are_not_split_twice() -> None:  # rule: G6
    v = _view(date(2026, 3, 13))
    fy = {e.year: x for e, x in v.diluted_shares_fy.items()}
    # FY2023 (Jan 2023) is known as restated by a 10-K filed after the 2024 split.
    assert 24_000e6 < fy[2023] < 26_000e6
    assert 24_000e6 < fy[2026] < 26_000e6
    g = diluted_shares_cagr(v)
    assert g is not None
    assert -0.05 < g < 0.0  # buybacks, not a -54 % "split" CAGR


def test_values_filed_before_a_split_are_adjusted() -> None:
    # As of mid-2024 the FY2024 10-K (filed Feb 2024) still reports the pre-split count.
    v = _view(date(2024, 7, 15))
    fy = {e.year: x for e, x in v.diluted_shares_fy.items()}
    assert 24_000e6 < fy[2024] < 26_000e6  # 2,494 M x 10
    assert v.shares_outstanding is not None
    assert 24_000e6 < v.shares_outstanding < 25_500e6


def test_ttm_diluted_shares_is_the_latest_quarter_not_a_sum() -> None:
    v = _view(date(2026, 3, 13))
    assert v.ttm is not None
    x = v.ttm.flows.get("diluted_shares")
    assert x is None or 24_000e6 < x < 26_000e6
