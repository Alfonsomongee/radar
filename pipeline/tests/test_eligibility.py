from __future__ import annotations

import pytest

from radar.config import load_settings, load_strategy_params
from radar.strategy.eligibility import EligibilityInput, evaluate, percentile_linear
from radar.strategy.params import StrategyParams


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


GOOD = {
    "ebit_ttm": 10.0, "cfo_ttm": 8.0, "net_debt_to_ebitda": 1.0, "F10": 12.0, "F8": 6.0,
    "diluted_shares_cagr_3y": 0.0, "beneish_m": -2.5, "F9": -0.02,
}  # fmt: skip


def _c(sym: str, sector: str = "Industrials", **over: object) -> EligibilityInput:
    base: dict[str, object] = {
        "symbol": sym, "gics_sector": sector, "is_member": True, "is_primary_class": True,
        "history_sessions": 300, "adv50": 50e6, "fiscal_years": 6, "days_since_last_filing": 40,
        "dq_flags": (), "metrics": dict(GOOD),
    }  # fmt: skip
    base.update(over)
    return EligibilityInput(**base)  # type: ignore[arg-type]


def _res(p: StrategyParams, cs: list[EligibilityInput]) -> dict[str, dict[str, bool]]:
    return {r.symbol: {k: v.passed for k, v in r.rules.items()} for r in evaluate(p, cs)}


def test_g1_excludes_financials_real_estate_secondary_class_and_illiquid(p: StrategyParams) -> None:
    r = _res(p, [_c("OK"), _c("BANK", "Financials"), _c("REIT", "Real Estate"),
                 _c("GOOG", is_primary_class=False), _c("THIN", adv50=19_999_999.0),
                 _c("NEW", history_sessions=259)])  # fmt: skip
    assert r["OK"]["G1"]
    assert not any(r[s]["G1"] for s in ("BANK", "REIT", "GOOG", "THIN", "NEW"))


def test_g2_g3_g4_g5_g6_thresholds(p: StrategyParams) -> None:
    m = dict(GOOD)
    cs = [
        _c("FY4", fiscal_years=4),
        _c("STALE", days_since_last_filing=201),
        _c("DQ", dq_flags=("gap",)),
        _c("LOSS", metrics={**m, "ebit_ttm": 0.0}),
        _c("LEV", metrics={**m, "net_debt_to_ebitda": 3.6}),
        _c("NETCASH", metrics={**m, "net_debt_to_ebitda": -2.0}),
        _c("COV", metrics={**m, "F10": 3.99}),
        _c("PIO", metrics={**m, "F8": 3.0}),
        _c("DIL", metrics={**m, "diluted_shares_cagr_3y": 0.0501}),
        _c("NA", metrics={**m, "F10": None}),
    ]
    r = _res(p, cs)
    assert not r["FY4"]["G2"]
    assert not r["STALE"]["G2"]
    assert not r["DQ"]["G2"]
    assert not r["LOSS"]["G3"]
    assert not r["LEV"]["G4"]
    assert r["NETCASH"]["G4"]
    assert not r["COV"]["G4"]
    assert not r["PIO"]["G5"]
    assert not r["DIL"]["G6"]
    assert not r["NA"]["G4"]


def test_g4_no_interest_data_cascade(p: StrategyParams) -> None:  # rule: G4 (ADR-0004)
    m = {**GOOD, "F10": None, "interest_reported": 0.0}
    r = _res(p, [
        _c("NOINT_LOW", metrics={**m, "net_debt_to_ebitda": 1.0}),
        _c("NOINT_CASH", metrics={**m, "net_debt_to_ebitda": -5.0}),
        _c("NOINT_HIGH", metrics={**m, "net_debt_to_ebitda": 1.01}),
        _c("EBIT_NA", metrics={**m, "interest_reported": 1.0, "net_debt_to_ebitda": 0.5}),
        _c("DEBT_NA", metrics={**m, "net_debt_to_ebitda": None}),
    ])  # fmt: skip
    assert r["NOINT_LOW"]["G4"]
    assert r["NOINT_CASH"]["G4"]
    assert not r["NOINT_HIGH"]["G4"]
    assert not r["EBIT_NA"]["G4"]  # interest known but coverage N/A for another reason
    assert not r["DEBT_NA"]["G4"]


def test_g7_needs_both_alarms_with_sector_p90(p: StrategyParams) -> None:
    m = dict(GOOD)
    peers = [_c(f"P{i}", metrics={**m, "F9": i / 1000}) for i in range(30)]
    hot = _c("HOT", metrics={**m, "F9": 0.20, "beneish_m": -1.5})
    only_m = _c("ONLYM", metrics={**m, "F9": 0.0, "beneish_m": -1.0})
    only_acc = _c("ONLYACC", metrics={**m, "F9": 0.30, "beneish_m": -2.5})
    m_na = _c("MNA", metrics={**m, "F9": 0.30, "beneish_m": None})
    r = evaluate(p, [*peers, hot, only_m, only_acc, m_na])
    res = {x.symbol: x for x in r}
    assert not res["HOT"].rules["G7"].passed
    assert res["ONLYM"].rules["G7"].passed
    assert res["ONLYACC"].rules["G7"].passed
    assert res["MNA"].rules["G7"].passed
    assert res["P0"].eligible


def test_percentile_linear_matches_numpy_default() -> None:
    assert percentile_linear([1, 2, 3, 4], 90) == pytest.approx(3.7)
    assert percentile_linear([5], 90) == 5
