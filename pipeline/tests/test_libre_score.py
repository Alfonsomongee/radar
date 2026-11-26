"""LIBRE score aggregation and the crypto calendar contract (docs/ANALYZER.md §4, §4.3, §8).

Hand-made cases. The denominator depends only on the asset class: 100 for S&P 500 companies, 85
for the rest. Missing data scores 0 over the SAME denominator and is listed as "sin dato".
"""

from __future__ import annotations

import pytest

from radar.config import load_analyzer_params
from radar.wealth.libre_score import (
    count_per_original_window,
    equivalent_window,
    libre_score,
    libre_verdict,
    rule_points,
)

P = load_analyzer_params()
L = P.libre


def _all_max(*, volume: bool = True) -> dict[str, dict[str, float | bool | None]]:
    """Every rule at its maximum (linear: at `hi`; flags: true)."""
    out: dict[str, dict[str, float | bool | None]] = {}
    for cname, comp in L.components.items():
        out[cname] = {}
        for rname, rule in comp.rules.items():
            out[cname][rname] = rule.hi if rule.kind == "linear" else True
    if not volume:
        out["agotamiento"]["volume_climax"] = None
        out["agotamiento"]["distribution_days"] = None
        out["agotamiento"]["obv_divergence"] = None
    return out


def test_linear_and_flag_points() -> None:
    rsi = L.components["extension"].rules["rsi_weekly"]
    assert rule_points(rsi, 65.0) == 0.0
    assert rule_points(rsi, 80.0) == 7.0
    assert rule_points(rsi, 72.5) == pytest.approx(3.5)
    assert rule_points(rsi, 99.0) == 7.0  # capped
    assert rule_points(rsi, 10.0) == 0.0  # floored
    assert rule_points(rsi, None) is None  # no datum
    fund = L.components["fundamentales"].rules["fund_rank"]  # descending 50 -> 25
    assert rule_points(fund, 50.0) == 0.0
    assert rule_points(fund, 25.0) == 4.0
    assert rule_points(fund, 37.5) == pytest.approx(2.0)
    flag = L.components["ruptura"].rules["chandelier_break"]
    assert rule_points(flag, True) == 10.0
    assert rule_points(flag, False) == 0.0


def test_extension_alone_is_25_points_and_only_maintains() -> None:
    # ANALYZER §8: RSI 80, D50 4.5, SMA200 distance 50 %, 10 weeks up => 25 of 25 => MANTENER.
    values: dict[str, dict[str, float | bool | None]] = {
        "extension": {
            "rsi_weekly": 80.0,
            "d50_atr": 4.5,
            "dist_sma200_pct": 0.50,
            "consecutive_up_weeks": 10,
        },
    }
    s = libre_score(L, values, sp500=True)
    assert s.by_component["extension"] == 25.0
    assert s.denominator == 100.0
    assert s.score == 25.0
    assert libre_verdict(s.score, s.by_component["ruptura"], L.thresholds) == "MANTENER"


def test_denominator_is_100_for_sp500_and_85_for_the_rest() -> None:
    full = _all_max()
    assert libre_score(L, full, sp500=True).denominator == 100.0
    assert libre_score(L, full, sp500=True).score == pytest.approx(100.0)
    other = libre_score(L, full, sp500=False)
    assert other.denominator == 85.0
    assert "fundamentales" not in other.by_component
    assert other.score == pytest.approx(100.0)


@pytest.mark.parametrize(("sp500", "denominator"), [(True, 100.0), (False, 85.0)])
def test_missing_data_adds_zero_points_and_never_shrinks_the_denominator(
    sp500: bool, denominator: float
) -> None:
    # ANALYZER §4/§8: crypto without volume. Volume-dependent rules are "sin dato", the
    # denominator stays 85 (not S&P 500) / 100 (S&P 500): it must not be rescaled by missing data.
    with_data = libre_score(L, _all_max(volume=True), sp500=sp500)
    without = libre_score(L, _all_max(volume=False), sp500=sp500)
    assert with_data.denominator == without.denominator == denominator
    lost = 6.0 + 6.0 + 5.0  # volume_climax + distribution_days + obv_divergence
    assert without.points == pytest.approx(with_data.points - lost)
    assert without.score == pytest.approx(100.0 * (with_data.points - lost) / denominator)
    assert (
        without.score < with_data.score
    )  # missing data can only lower the score, never inflate it
    assert set(without.no_data) == {
        "agotamiento.volume_climax",
        "agotamiento.distribution_days",
        "agotamiento.obv_divergence",
    }
    assert with_data.no_data == ()


def test_absent_rule_keys_count_as_no_data_not_as_a_smaller_denominator() -> None:
    s = libre_score(L, {}, sp500=False)
    assert s.points == 0.0
    assert s.denominator == 85.0
    assert s.score == 0.0
    assert len(s.no_data) == sum(
        len(c.rules) for n, c in L.components.items() if n != "fundamentales"
    )


def test_sentiment_only_adds() -> None:
    calm = {"sentimiento": {"vix": 12.0, "vix_vix3m": 0.8, "breadth200": 0.9}}
    assert (
        libre_score(L, calm, sp500=True).by_component["sentimiento"] == 0.0
    )  # a low VIX never subtracts


def test_verdict_boundaries_and_the_ruptura_requirement() -> None:
    t = L.thresholds
    assert libre_verdict(34.9, 0, t) == "MANTENER"
    assert libre_verdict(35.0, 0, t) == "VIGILAR"
    assert libre_verdict(54.9, 0, t) == "VIGILAR"
    assert libre_verdict(55.0, 0, t) == "REDUCIR"
    assert libre_verdict(80.0, 0.0, t) == "REDUCIR"  # exhaustion without a break
    assert libre_verdict(75.0, 10.0, t) == "VENDER"  # chandelier_break active
    assert libre_verdict(75.0, 9.9, t) == "REDUCIR"


# --- crypto calendar ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("sessions", "days"),
    [
        (200, 290),
        (50, 72),
        (22, 32),
        (25, 36),
        (14, 20),
    ],  # SMA200, SMA50, Chandelier, distribution, ATR14
)
def test_crypto_windows_cover_the_same_economic_horizon(sessions: int, days: int) -> None:
    assert equivalent_window(sessions, P, crypto=True) == days
    assert equivalent_window(sessions, P, crypto=False) == sessions  # stocks unchanged


def test_distribution_count_is_rescaled_to_the_25_bar_scale() -> None:
    # 36 natural days in crypto; 7.2 distribution days there equal 5 in 25 sessions.
    assert count_per_original_window(7.2, 25, 36) == pytest.approx(5.0)
    assert count_per_original_window(5, 25, 25) == 5.0
