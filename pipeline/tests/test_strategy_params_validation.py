"""The params model validates; it never corrects. Broken files must fail loudly."""

from __future__ import annotations

import copy
from typing import Any

import pytest
import yaml
from pydantic import ValidationError

from radar.strategy.params import StrategyParams
from tests.conftest import STRATEGY_FILE


@pytest.fixture
def raw() -> dict[str, Any]:
    with open(STRATEGY_FILE, encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def _invalid(data: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        StrategyParams.model_validate(data)


def test_valid_file_loads(raw: dict[str, Any]) -> None:
    assert StrategyParams.model_validate(raw).version == "A-1.0"


def test_unknown_key_is_rejected(raw: dict[str, Any]) -> None:
    raw["selection"]["C1"]["min_conv_rnak"] = 80
    _invalid(raw)


def test_missing_key_is_rejected(raw: dict[str, Any]) -> None:
    del raw["vetoes"]["V2"]["max_r_pct"]
    _invalid(raw)


def test_block_weights_must_sum_to_one(raw: dict[str, Any]) -> None:
    raw["blocks"]["quality"]["F1"] = 0.40
    _invalid(raw)


def test_fundamental_weights_must_match_conviction(raw: dict[str, Any]) -> None:
    raw["scores"]["fundamental_weights"]["value"] = 0.20
    _invalid(raw)


def test_beneish_alert_must_agree_between_g7_and_scores(raw: dict[str, Any]) -> None:
    raw["universe"]["G7"]["beneish_alert"] = -2.0
    _invalid(raw)


def test_breadth_bands_reject_a_gap(raw: dict[str, Any]) -> None:
    raw["regime"]["states"]["NEUTRAL"]["breadth_gte"] = 0.45  # DEFENSIVE ends at 0.40
    _invalid(raw)


def test_breadth_bands_reject_an_overlap(raw: dict[str, Any]) -> None:
    raw["regime"]["states"]["NEUTRAL"]["breadth_lt"] = 0.65  # RISK_ON starts at 0.60
    _invalid(raw)


def test_breadth_band_cannot_be_empty(raw: dict[str, Any]) -> None:
    states = raw["regime"]["states"]
    states["NEUTRAL"]["breadth_lt"] = 0.40
    states["RISK_ON"]["breadth_gte"] = 0.40
    _invalid(raw)


def test_stress_must_lie_inside_defensive_band(raw: dict[str, Any]) -> None:
    raw["regime"]["states"]["STRESS"]["breadth_lt"] = 0.45
    _invalid(raw)


def test_old_neutral_breadth_range_key_is_rejected(raw: dict[str, Any]) -> None:
    neutral = raw["regime"]["states"]["NEUTRAL"]
    del neutral["breadth_gte"], neutral["breadth_lt"]
    neutral["breadth_range"] = [0.40, 0.60]
    _invalid(raw)


def test_f8_rounding_must_be_floor(raw: dict[str, Any]) -> None:
    raw["factors"]["F8"]["scaling_rounding"] = "round"
    _invalid(raw)


def test_f1_special_roic_values_must_be_inside_bounds(raw: dict[str, Any]) -> None:
    raw["factors"]["F1"]["roic_negative_ic_negative_nopat_value"] = -1.5
    _invalid(raw)


def test_beneish_requires_all_eight_coefficients(raw: dict[str, Any]) -> None:
    del raw["scores"]["beneish"]["coefficients"]["LVGI"]
    _invalid(raw)


def test_beneish_rejects_unknown_coefficient(raw: dict[str, Any]) -> None:
    raw["scores"]["beneish"]["coefficients"]["ZSCORE"] = 1.0
    _invalid(raw)


def test_r3_aggregation_must_be_mean_of_daily_ratios(raw: dict[str, Any]) -> None:
    raw["regime"]["R3"]["aggregation"] = "ratio_of_means"
    _invalid(raw)


def test_r3_min_valid_sessions_cannot_exceed_window(raw: dict[str, Any]) -> None:
    raw["regime"]["R3"]["min_valid_sessions"] = 6  # smoothing window is 5
    _invalid(raw)


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (("normalization", "N4_fallback"), "sample_std_around_mean"),
        (("factors", "F1", "negative_ic_test"), "end_of_period_ic"),
        (("scores", "ranks", "formula"), "(r-0.5)/n"),
        (("scores", "ranks", "ties"), "min"),
        (("scores", "ranks", "na"), "zero"),
        (("regime", "R2", "include_all_sectors"), False),
        (("regime", "R3", "extend_lookback"), True),
        (("regime", "R3", "na_means_stress"), True),
        (("exits", "X2", "stop_never_decreases"), False),
        (("review", "satellite_drawdown_trigger"), "M7"),
        (("normalization", "N7_block_winsorize"), True),
        (("scores", "ranks", "conviction_na_if_any_block_na"), False),
        (("scores", "ranks", "fundamental_na_if_any_fund_block_na"), False),
        (("scores", "ranks", "open_position_without_rank_counts_as_below_X6"), False),
        (("exits", "X5", "roic_lookback_basis"), "calendar_months_point_in_time"),
    ],
)
def test_enumerated_values_outside_strategy_are_rejected(
    raw: dict[str, Any], path: tuple[str, ...], value: Any
) -> None:
    node = raw
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    _invalid(raw)


def test_return_horizons_must_increase(raw: dict[str, Any]) -> None:
    raw["review"]["return_horizons_sessions"] = [21, 126, 63, 252]
    _invalid(raw)


def test_single_member_rank_must_be_a_percentile(raw: dict[str, Any]) -> None:
    raw["scores"]["ranks"]["single_member_value"] = 101
    _invalid(raw)


def test_breadth_coverage_warning_must_be_a_fraction(raw: dict[str, Any]) -> None:
    raw["regime"]["R2"]["min_coverage_warning"] = 95
    _invalid(raw)


@pytest.mark.parametrize(
    "path",
    [
        ("normalization", "N4_fallback"),
        ("factors", "F1", "negative_ic_test"),
        ("scores", "ranks"),
        ("regime", "R2"),
        ("regime", "R3", "extend_lookback"),
        ("regime", "R3", "na_means_stress"),
        ("exits", "X2", "stop_never_decreases"),
        ("exits", "X5", "roic_lookback_quarters"),
        ("review", "periodic_months"),
        ("review", "return_horizons_sessions"),
        ("review", "max_expectancy_r"),
        ("review", "satellite_drawdown_trigger"),
        ("normalization", "N7_block_winsorize"),
        ("scores", "ranks", "conviction_na_if_any_block_na"),
        ("scores", "ranks", "fundamental_na_if_any_fund_block_na"),
        ("scores", "ranks", "open_position_without_rank_counts_as_below_X6"),
        ("exits", "X5", "roic_lookback_basis"),
        ("factors", "F1", "roic_negative_ic_negative_nopat_value"),
        ("factors", "F8", "scaling_rounding"),
        ("scores", "beneish", "intercept"),
        ("regime", "R3", "aggregation"),
        ("regime", "R3", "min_valid_sessions"),
        ("regime", "R3", "valid_lookback_sessions"),
    ],
)
def test_new_clarification_keys_are_required(raw: dict[str, Any], path: tuple[str, ...]) -> None:
    node = raw
    for key in path[:-1]:
        node = node[key]
    del node[path[-1]]
    _invalid(raw)


def test_m3_target_weight_must_be_equal_across_regimes(raw: dict[str, Any]) -> None:
    raw["regime"]["states"]["NEUTRAL"]["max_positions"] = 10
    _invalid(raw)


def test_inverted_range_is_rejected(raw: dict[str, Any]) -> None:
    raw["setup"]["P1"]["d50_range"] = [0.5, -1.5]
    _invalid(raw)


def test_params_are_immutable(raw: dict[str, Any]) -> None:
    params = StrategyParams.model_validate(copy.deepcopy(raw))
    with pytest.raises(ValidationError):
        params.version = "A-9.9"  # type: ignore[misc]
