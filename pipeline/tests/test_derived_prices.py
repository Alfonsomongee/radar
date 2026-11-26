from __future__ import annotations

from datetime import date

import pandas as pd
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from radar.normalize.prices import derive_series
from radar.providers.base import CorporateAction

D = [date(2024, 1, d) for d in (2, 3, 4, 5, 8)]


def _bars(closes: list[float], volumes: list[float] | None = None, sym: str = "X") -> pd.DataFrame:
    vols = volumes or [1000.0] * len(closes)
    return pd.DataFrame(
        {
            "symbol": sym,
            "date": D[: len(closes)],
            "open": closes,
            "high": closes,
            "low": closes,
            "close": closes,
            "volume": vols,
        }
    )


def test_split_divides_prices_before_ex_date_and_multiplies_volume() -> None:
    # 2:1 split effective 2024-01-04: raw close halves that day.
    bars = _bars([100.0, 102.0, 51.0, 52.0], [10.0, 10.0, 20.0, 20.0])
    split = CorporateAction(symbol="X", kind="split", ex_date=D[2], ratio=2.0, source="t")
    out = derive_series(bars, [split])
    assert list(out["close"]) == [50.0, 51.0, 51.0, 52.0]
    assert list(out["volume"]) == [20.0, 20.0, 20.0, 20.0]
    assert list(out["close_raw"]) == [100.0, 102.0, 51.0, 52.0]
    # No dividends: TR follows the operating close exactly.
    assert list(out["tr_close"]) == pytest.approx([50.0, 51.0, 51.0, 52.0])


def test_dividend_is_reinvested_on_ex_date() -> None:
    # Price drops by the dividend on the ex-date: TR stays flat.
    bars = _bars([100.0, 100.0, 98.0, 98.0])
    div = CorporateAction(
        symbol="X", kind="cash_dividend", ex_date=D[2], cash_amount=2.0, source="t"
    )
    out = derive_series(bars, [div])
    assert list(out["tr_close"]) == pytest.approx([100.0, 100.0, 100.0, 100.0])
    assert list(out["dividend"]) == [0.0, 0.0, 2.0, 0.0]


def test_dividend_before_a_later_split_uses_operating_basis() -> None:
    # Dividend of 1.0 per pre-split share on D[1]; 2:1 split on D[3].
    bars = _bars([100.0, 99.0, 99.0, 49.5])
    acts = [
        CorporateAction(
            symbol="X", kind="cash_dividend", ex_date=D[1], cash_amount=1.0, source="t"
        ),
        CorporateAction(symbol="X", kind="split", ex_date=D[3], ratio=2.0, source="t"),
    ]
    out = derive_series(bars, acts)
    assert out.loc[1, "dividend"] == pytest.approx(0.5)
    assert list(out["tr_close"]) == pytest.approx([50.0, 50.0, 50.0, 50.0])


def test_dividend_on_non_session_goes_to_next_session() -> None:
    bars = _bars([100.0, 100.0, 100.0, 100.0, 97.0])  # D[4] = Jan 8 (Jan 6-7 weekend)
    div = CorporateAction(
        symbol="X", kind="cash_dividend", ex_date=date(2024, 1, 6), cash_amount=3.0, source="t"
    )
    out = derive_series(bars, [div])
    assert out.loc[4, "dividend"] == 3.0
    assert out.loc[4, "tr_close"] == pytest.approx(100.0)


def test_actions_of_other_symbols_are_ignored_and_symbols_independent() -> None:
    bars = pd.concat([_bars([10.0, 11.0], sym="A"), _bars([20.0, 10.0], sym="B")])
    split = CorporateAction(symbol="B", kind="split", ex_date=D[1], ratio=2.0, source="t")
    out = derive_series(bars, [split])
    assert list(out[out.symbol == "A"]["close"]) == [10.0, 11.0]
    assert list(out[out.symbol == "B"]["close"]) == [10.0, 10.0]


def test_duplicate_bars_are_rejected() -> None:
    bars = pd.concat([_bars([1.0]), _bars([1.0])])
    with pytest.raises(ValueError, match="duplicate"):
        derive_series(bars, [])


@settings(max_examples=50, deadline=None)
@given(
    closes=st.lists(st.floats(1.0, 1000.0), min_size=2, max_size=5),
    ratio=st.sampled_from([2.0, 3.0, 4.0, 0.1]),
    k=st.integers(1, 4),
)
def test_split_never_changes_returns(closes: list[float], ratio: float, k: int) -> None:
    # Property: a split recorded together with raw prices that reflect it gives the same
    # operating and TR returns as the series without the split.
    k = min(k, len(closes) - 1)
    raw = [c * ratio if i < k else c for i, c in enumerate(closes)]
    with_split = derive_series(
        _bars(raw),
        [CorporateAction(symbol="X", kind="split", ex_date=D[k], ratio=ratio, source="t")],
    )
    plain = derive_series(_bars(closes), [])
    assert list(with_split["close"]) == pytest.approx(list(plain["close"]))
    r1 = with_split["tr_close"] / with_split["tr_close"].iloc[0]
    r2 = plain["tr_close"] / plain["tr_close"].iloc[0]
    assert list(r1) == pytest.approx(list(r2))
