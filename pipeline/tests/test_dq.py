"""dq step (DATA §6, ADR-0004 §5)."""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd

from radar.dq import DqReport, check_fundamentals, check_prices, check_sources

CAL = [date(2026, 10, 1) + timedelta(days=k) for k in range(20)]


def _bars(dates: list[date], close: list[float] | None = None) -> pd.DataFrame:
    c = close or [10.0] * len(dates)
    hi, lo = [x + 1 for x in c], [x - 1 for x in c]
    return pd.DataFrame(
        {"date": dates, "open": c, "high": hi, "low": lo, "close": c, "volume": [1.0] * len(c)}
    )


def test_missing_latest_flags_and_errors_over_2_percent() -> None:
    bars = {f"S{i}": _bars(CAL) for i in range(98)} | {"OLD": _bars(CAL[:-1])}
    rep = DqReport(CAL[-1])
    check_prices(rep, bars, CAL, {})
    assert rep.flagged() == {"OLD": ["missing_latest"]}
    assert not rep.errors  # 1 of 99 ~ 1 %
    bars["OLD2"] = _bars(CAL[:-2])
    bars["OLD3"] = _bars(CAL[:-2])
    rep = DqReport(CAL[-1])
    check_prices(rep, bars, CAL, {})
    assert rep.errors  # 3 of 101 > 2 %


def test_gap_jump_and_ohlc() -> None:
    gappy = _bars(CAL[:5] + CAL[9:])  # 4 sessions missing
    jumpy = _bars(CAL, [10.0] * 10 + [15.0] * 10)  # +50 %
    split = _bars(CAL, [10.0] * 10 + [5.0] * 10)  # -50 % on a split day
    bad = _bars(CAL)
    bad.loc[3, "high"] = 5.0
    rep = DqReport(CAL[-1])
    check_prices(rep, {"G": gappy, "J": jumpy, "S": split, "B": bad}, CAL, {"S": {CAL[10]}})
    assert rep.flagged() == {"G": ["gap"], "J": ["jump"], "B": ["ohlc"]}


def test_fallback_share_and_debt_na_and_universe_size() -> None:
    rep = DqReport(CAL[-1])
    check_sources(rep, {"A": "massive"}, 10)  # 10 % > 5 %
    m = {f"S{i}": {"total_debt": 1.0} for i in range(250)} | {
        f"N{i}": {"total_debt": None} for i in range(8)}  # fmt: skip
    check_fundamentals(rep, m, list(m), n_eligible=250)  # 8 > 7.5
    check_fundamentals(rep, m, list(m)[:250], n_eligible=199)
    checks = [i.check for i in rep.issues]
    assert checks == ["fallback", "debt_na", "eligible_size"]


# ---------------------------------------------------------------- fundamentals statements
from dataclasses import dataclass as _dc  # noqa: E402

from radar.dq import check_statements, identity_gap  # noqa: E402
from radar.features.fundamentals import Period  # noqa: E402


@_dc
class _View:
    ttm: Period | None
    shares_outstanding: float | None = 10.0


_FULL_FLOWS = {"revenue": 100.0, "operating_income": 20.0, "net_income": 15.0, "cfo": 25.0,
               "capex": -5.0, "diluted_shares": 10.0}  # fmt: skip
_BAL = {"total_assets": 1000.0, "total_liabilities": 600.0, "total_equity": 400.0,
        "current_assets": 300.0, "current_liabilities": 200.0, "cash_and_equivalents": 50.0,
        "shares_outstanding": 10.0}  # fmt: skip


def test_identity_gap_accepts_either_equity_convention() -> None:
    assert identity_gap(_BAL) == 0.0
    # Equity reported without the non-controlling interest (StockholdersEquity) + MinorityInterest.
    assert identity_gap({**_BAL, "total_equity": 380.0, "minority_interest": 20.0}) == 0.0
    # Equity already including it: adding MinorityInterest again must not create a gap.
    assert identity_gap({**_BAL, "minority_interest": 20.0}) == 0.0
    assert identity_gap({**_BAL, "total_liabilities": 650.0}) == 0.05
    assert identity_gap({k: v for k, v in _BAL.items() if k != "total_liabilities"}) is None


def test_accounting_identity_flags_over_1_percent_only() -> None:
    end = date(2026, 9, 30)
    views = {
        "OK": _View(Period(end, dict(_FULL_FLOWS), {**_BAL, "total_liabilities": 609.0})),  # 0.9 %
        "BAD": _View(Period(end, dict(_FULL_FLOWS), {**_BAL, "total_liabilities": 620.0})),  # 2 %
        "NONE": None,
    }
    rep = DqReport(end)
    check_statements(rep, views)
    assert rep.flagged() == {"BAD": ["accounting_identity"]}
    assert rep.stats["accounting_identity_flags"] == 1
    assert not rep.errors


def test_missing_xbrl_tags_are_warnings_listed_by_field() -> None:
    end = date(2026, 9, 30)
    flows = {k: v for k, v in _FULL_FLOWS.items() if k != "capex"}
    rep = DqReport(end)
    check_statements(
        rep,
        {"A": _View(Period(end, flows, dict(_BAL))), "B": _View(Period(end, flows, dict(_BAL)))},
    )
    w = [i for i in rep.issues if i.check == "xbrl_tag_missing"]
    assert [i.severity for i in w] == ["warning"]
    assert w[0].detail.startswith("capex: sin etiqueta en 2 empresas: A, B")
    assert rep.flagged() == {}


def test_shares_outstanding_checked_on_the_view_not_the_balance_date() -> None:
    """Cover-page shares are dated by the filing: absent from the balance at the TTM end even
    when the view has them (176 false warnings on 2026-11-13). Only a view without them warns."""
    end = date(2026, 9, 30)
    bal = {k: v for k, v in _BAL.items() if k != "shares_outstanding"}
    rep = DqReport(end)
    ok = _View(Period(end, dict(_FULL_FLOWS), dict(bal)))
    meta = _View(Period(end, dict(_FULL_FLOWS), dict(bal)), None)
    check_statements(rep, {"OK": ok, "META": meta})
    w = [i.detail for i in rep.issues if i.check == "xbrl_tag_missing"]
    assert w == ["shares_outstanding: sin etiqueta en 1 empresas: META"]
