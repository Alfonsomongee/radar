from __future__ import annotations

import io
import zipfile
from datetime import date

import pytest

from radar.providers.base import ProviderError
from radar.providers.french import merge_region, parse_csv, unzip_csv

# Same layout as the files of the library (checked on 2026-11-14), trimmed.
FIVE = """This file was created by using the 202609 CRSP database.
The Tbill return is the simple daily rate.

,Mkt-RF,SMB,HML,RMW,CMA,RF
20260929,   -0.24,   -0.05,   -0.49,    0.06,   -0.47,    0.01
20260930,   -0.19,    0.17,   -0.23,   -0.04,  -99.99,    0.01

  Annual Factors: January-December
,Mkt-RF,SMB,HML,RMW,CMA,RF
2025,   20.10,   -3.00,   1.0,   2.0,   3.0,   4.2

Copyright 2026 Eugene F. Fama and Kenneth R. French
"""
MOM = """This file was created using the 202609 Bloomberg database.

Missing data are indicated by -99.99.

,WML
20260929    ,0.24
20260930    ,0.25
"""


def test_parse_daily_table_in_decimals() -> None:
    df = parse_csv(FIVE)
    assert list(df.columns) == ["date", "mkt_rf", "smb", "hml", "rmw", "cma", "rf"]
    assert len(df) == 2  # the annual table is not read
    assert df["date"].tolist() == [date(2026, 9, 29), date(2026, 9, 30)]
    assert df["mkt_rf"].iloc[0] == pytest.approx(-0.0024)
    assert df["cma"].isna().iloc[1]  # -99.99 is missing


def test_momentum_named_wml_or_mom_and_merge() -> None:
    mom = parse_csv(MOM)
    assert list(mom.columns) == ["date", "mom"]
    both = merge_region(parse_csv(FIVE), mom)
    assert list(both.columns) == ["date", "mkt_rf", "smb", "hml", "rmw", "cma", "mom", "rf"]
    assert both["mom"].iloc[1] == pytest.approx(0.0025)


def test_zip_and_errors() -> None:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Developed_MOM_Factor_Daily.csv", MOM)
    assert "WML" in unzip_csv(buf.getvalue())
    with pytest.raises(ProviderError):
        parse_csv("no table here\n1,2,3")
