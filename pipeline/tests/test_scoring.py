from __future__ import annotations

import pytest

from radar.config import load_settings, load_strategy_params
from radar.features.normalize import factor_z, robust_z, weighted, winsorize
from radar.scoring import classify, compute_scores, percent_ranks, phi
from radar.strategy.params import StrategyParams


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


def test_n4_robust_z_mad_and_fallbacks(p: StrategyParams) -> None:
    z = robust_z(p, {"a": 1.0, "b": 2.0, "c": 3.0, "d": None})
    assert z["b"] == 0.0
    assert z["c"] == pytest.approx(1 / 1.4826)
    assert z["d"] is None
    # MAD = 0 -> population std around the median
    z = robust_z(p, {"a": 5.0, "b": 5.0, "c": 5.0, "d": 9.0})
    assert z["d"] == pytest.approx(4 / ((16 / 4) ** 0.5))
    # sigma = 0 -> 0
    assert robust_z(p, {"a": 2.0, "b": 2.0}) == {"a": 0.0, "b": 0.0}


def test_n3_winsorize_p1_p99(p: StrategyParams) -> None:
    v = {str(i): float(i) for i in range(101)}
    v["out"] = 1e9
    w = winsorize(p, v)
    assert (w["out"] or 0.0) < 1e9
    assert w["50"] == 50.0


def test_n5_sector_shrinkage_single_member_sector(p: StrategyParams) -> None:
    vals = {f"s{i}": float(i) for i in range(10)}
    vals["lonely"] = 5.5  # no clipping, so the shrinkage is visible
    sectors = dict.fromkeys(vals, "Industrials") | {"lonely": "Utilities"}
    z = factor_z(p, vals, sectors, sector_shrinkage=True)
    zu = factor_z(p, vals, sectors, sector_shrinkage=False)
    w = 1 / (1 + 20)
    # one company in its sector: z_sector = 0 -> z = (1 - w) * z_universe
    assert z["lonely"] == pytest.approx((1 - w) * (zu["lonely"] or 0.0))
    assert all(abs(x or 0) <= 3 for x in z.values())


def test_n8_renormalises_only_with_60_percent_of_weight(p: StrategyParams) -> None:
    assert weighted(p, [(0.6, 1.0), (0.4, None)]) == pytest.approx(1.0)
    assert weighted(p, [(0.5, 1.0), (0.5, None)]) is None
    assert weighted(p, [(0.35, 1.0), (0.35, 2.0), (0.15, None), (0.15, None)]) == pytest.approx(1.5)


def test_percent_ranks_average_ties_and_single() -> None:
    r = percent_ranks({"a": 1.0, "b": 2.0, "c": 2.0, "d": 3.0, "e": None})
    assert r == {"a": 0.0, "b": 50.0, "c": 50.0, "d": 100.0, "e": None}
    assert percent_ranks({"x": 5.0}) == {"x": 100.0}


def test_classification_thresholds_are_inclusive() -> None:
    assert classify(90.0) == "Prioritaria"
    assert classify(80.0) == "Candidata"
    assert classify(79.999) == "En vigilancia"
    assert classify(39.999) == "Evitar"


def _raw(i: int) -> dict[str, float | None]:
    x = float(i)
    return {
        "roic_ttm": x, "roic_5y_mean": x, "gp_assets": x, "delta_gp_assets": x, "om_ttm": x,
        "om_std_5y": -x, "fcf_assets": x, "cfo_to_ni": x, "fcf_margin": x, "F5": x, "F6": x,
        "F7": x, "F8": x, "F9": -x, "F10": x, "F11": x, "F12": x, "beta": x, "r2": x,
        "ma_state": x, "beneish_m": -3.0,
    }  # fmt: skip


def test_scores_monotone_and_bounded(p: StrategyParams) -> None:
    raw = {f"S{i:02d}": _raw(i) for i in range(30)}
    rows = {r.symbol: r for r in compute_scores(p, raw, dict.fromkeys(raw, "Industrials"))}
    assert rows["S29"].conv_rank == 100.0
    assert rows["S00"].conv_rank == 0.0
    for r in rows.values():
        assert r.conviction is not None
        assert 0 <= r.conviction <= 100
        assert r.fundamental is not None
        assert 0 <= r.fundamental <= 100


def test_block_na_makes_conviction_na_but_not_fundamental(p: StrategyParams) -> None:
    raw = {f"S{i:02d}": _raw(i) for i in range(10)}
    raw["S05"] = {**raw["S05"], "F11": None, "F12": None}
    rows = {r.symbol: r for r in compute_scores(p, raw, dict.fromkeys(raw, "Energy"))}
    assert rows["S05"].conviction is None
    assert rows["S05"].conv_rank is None
    assert rows["S05"].fundamental is not None


def test_beneish_alert_penalty_applies(p: StrategyParams) -> None:
    raw = {f"S{i:02d}": _raw(5) for i in range(5)}
    raw["S00"] = {**raw["S00"], "beneish_m": -1.0}
    rows = {r.symbol: r for r in compute_scores(p, raw, dict.fromkeys(raw, "Energy"))}
    a, b = rows["S00"].conviction, rows["S01"].conviction
    assert a is not None
    assert b is not None
    assert b - a == pytest.approx(8.0)
    assert phi(0.0) == 0.5


def test_f14_pullback_in_uptrend_keeps_trend_block_and_c1(p: StrategyParams) -> None:
    """ADR-0004 §1: a pullback (SMA200 < C <= SMA50, SMA50 > SMA200) gets MAState 0.5.

    Before the ADR MAState was N/A there. N8 then dropped 40 % of the trend weight, and
    any further missing piece (beta or R2) made the block, and so ConvRank, N/A, which made
    C1 fail exactly for the pullbacks setup A looks for."""
    from radar.features.indicators import ma_state
    from radar.strategy.setup_a import c1

    pull = ma_state(102.0, 105.0, 100.0, p.factors.F14.pullback_value)  # rule: F14
    assert pull == 0.5
    raw = {f"S{i:02d}": _raw(i) for i in range(30)}
    raw["S29"] = {**raw["S29"], "ma_state": pull}
    rows = {r.symbol: r for r in compute_scores(p, raw, dict.fromkeys(raw, "Industrials"))}
    assert rows["S29"].z["trend"] is not None
    assert c1(p, rows["S29"].conv_rank, defensive=False).passed
    # with MAState N/A the block hangs on exactly 60 % of its weight: one more gap -> N/A
    raw["S29"] = {**raw["S29"], "ma_state": None, "r2": None}
    rows = {r.symbol: r for r in compute_scores(p, raw, dict.fromkeys(raw, "Industrials"))}
    assert rows["S29"].z["trend"] is None
    assert not c1(p, rows["S29"].conv_rank, defensive=False).passed
