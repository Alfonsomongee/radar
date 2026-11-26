from __future__ import annotations

from datetime import date

import pandas as pd
import pytest

from radar.ingest.fx import combine_fx, eurusd_on, fetch_fx
from radar.providers.base import ProviderError
from radar.providers.ecb import parse_ecb_csv
from radar.providers.fred import parse_observations

ECB_CSV = """KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE
EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-11-09,1.1571
EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-11-10,1.1602
"""


def test_parsers() -> None:
    e = parse_ecb_csv(ECB_CSV)
    assert e[date(2026, 11, 10)] == pytest.approx(1.1602)
    f = parse_observations(
        {
            "observations": [
                {"date": "2026-11-10", "value": "1.16"},
                {"date": "2026-11-11", "value": "."},
            ]
        }
    )
    assert list(f.index) == [date(2026, 11, 10)]
    with pytest.raises(ProviderError):
        parse_observations({})


def test_fred_only_fills_after_last_ecb_value() -> None:
    ecb = parse_ecb_csv(ECB_CSV)
    fred = pd.Series({date(2026, 11, 9): 1.0, date(2026, 11, 11): 1.17})
    fx = combine_fx(ecb, fred)
    assert list(fx["source"]) == ["ecb", "ecb", "fred"]
    assert eurusd_on(fx, date(2026, 11, 10)) == pytest.approx(1.1602)
    assert eurusd_on(fx, date(2026, 11, 8)) is None
    # weekend / holiday: last fixing before the date
    assert eurusd_on(fx, date(2026, 11, 14)) == pytest.approx(1.17)


def test_ecb_failure_falls_back_to_fred() -> None:
    def bad(a: date, b: date) -> pd.Series:
        raise ProviderError("ecb down")

    fx = fetch_fx(date(2026, 1, 1), date(2026, 1, 2), bad,
                  lambda a, b: pd.Series({date(2026, 1, 2): 1.03}), log=lambda m: None)  # fmt: skip
    assert list(fx["source"]) == ["fred"]
    with pytest.raises(ProviderError, match="neither"):
        fetch_fx(date(2026, 1, 1), date(2026, 1, 2), bad, None, log=lambda m: None)
