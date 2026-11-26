"""Rule-by-rule check of strategy_a_v1.yaml against docs/STRATEGY.md.

Every expected value below is transcribed from the text of STRATEGY.md (section in
the comment), independently of the YAML. A failure here means the YAML and the
document disagree: do NOT fix the number, raise it with the maintainer (CLAUDE.md rule 1).
"""

from __future__ import annotations

import math
from typing import Any

import pytest

from radar.strategy.params import StrategyParams

# (rule id, dotted path in StrategyParams, value stated in STRATEGY.md)
EXPECTED: list[tuple[str, str, Any]] = [
    # Header / §3 G1 — universe excludes GICS 40 and 60
    ("version", "version", "A-1.0"),
    ("G1", "universe.excluded_gics_sectors", (40, 60)),
    ("G1", "universe.G1.min_history_sessions", 260),
    ("G1", "universe.G1.min_adv50_usd", 20_000_000),
    ("G1", "universe.G1.share_class_dedupe", "max_adv50"),
    ("G2", "universe.G2.min_fiscal_years", 5),
    ("G2", "universe.G2.max_days_since_last_filing", 200),
    ("G3", "universe.G3.ebit_ttm_gt", 0),
    ("G3", "universe.G3.cfo_ttm_gt", 0),
    ("G4", "universe.G4.max_net_debt_to_ebitda", 3.5),
    ("G4", "universe.G4.min_interest_coverage", 4.0),
    ("G4", "universe.G4.interest_near_zero_pct_of_revenue", 0.001),  # §2.3: <= 0,1 %
    ("G4", "universe.G4.no_interest_data_max_net_debt_to_ebitda", 1.0),  # ADR-0004
    ("G5", "universe.G5.min_piotroski", 4),
    ("G6", "universe.G6.max_diluted_shares_cagr_3y", 0.05),
    ("G7", "universe.G7.beneish_alert", -1.78),
    ("G7", "universe.G7.accruals_sector_percentile", 90),
    ("G-size", "universe.expected_size", (250, 330)),
    ("G-size", "universe.calibration_trigger_range", (200, 380)),  # §0.5
    # §4.1
    ("N3", "normalization.N3_winsor_percentiles", (1, 99)),
    ("N4", "normalization.N4_mad_scale", 1.4826),
    # MAD = 0 -> z = (x - mediana) / sigma, sigma poblacional (ddof = 0)
    ("N4", "normalization.N4_fallback", "population_std_around_median"),
    ("N7", "normalization.N7_block_winsorize", False),  # "sin volver a winsorizar"
    ("N5", "normalization.N5_shrinkage_k", 20),
    ("N6", "normalization.N6_clip", 3.0),
    ("N8", "normalization.N8_min_available_weight", 0.60),
    # §4.2 F1
    ("F1", "factors.F1.tax_rate_bounds", (0.0, 0.35)),
    ("F1", "factors.F1.tax_rate_fallback", 0.21),
    ("F1", "factors.F1.roic_bounds", (-1.0, 1.0)),
    ("F1", "factors.F1.negative_ic_test", "average_ic"),  # comparison on CI MEDIO
    ("F1", "factors.F1.roic_negative_ic_value", 1.0),  # CI <= 0 and NOPAT > 0 -> 100 %
    ("F1", "factors.F1.roic_negative_ic_negative_nopat_value", -1.0),  # NOPAT <= 0 -> -100 %
    ("F1", "factors.F1.weights.roic_ttm", 0.6),
    ("F1", "factors.F1.weights.roic_5y_mean", 0.4),
    ("F1", "factors.F1.years", 5),
    ("F2", "factors.F2.delta_years", 3),
    ("F2", "factors.F2.weights.gp_assets", 0.7),
    ("F2", "factors.F2.weights.delta_gp_assets", 0.3),
    ("F3", "factors.F3.years", 5),
    ("F3", "factors.F3.weights.om_ttm", 0.6),
    ("F3", "factors.F3.weights.neg_om_std_5y", 0.4),
    ("F4", "factors.F4.cfo_to_ni_cap", 3.0),
    ("F4", "factors.F4.weights.fcf_assets", 0.5),
    ("F4", "factors.F4.weights.cfo_to_ni", 0.3),
    ("F4", "factors.F4.weights.fcf_margin", 0.2),
    ("F8", "factors.F8.min_computable_conditions", 7),
    ("F8", "factors.F8.scaling_rounding", "floor"),  # F = floor(9 * met / computable)
    ("F10", "factors.F10.coverage_cap", 50.0),
    ("F11", "factors.F11.skip_sessions", 21),
    ("F11", "factors.F11.lookback_sessions", 252),
    ("F12", "factors.F12.skip_sessions", 21),
    ("F12", "factors.F12.lookback_sessions", 126),
    ("F13", "factors.F13.window_sessions", 126),
    ("F13", "factors.F13.annualization", 252),
    ("F14", "factors.F14.sma_fast", 50),
    ("F14", "factors.F14.sma_slow", 200),
    ("F14", "factors.F14.pullback_value", 0.5),  # ADR-0004: C <= SMA50 en tendencia
    # §4.2 block formulas
    ("Q", "blocks.quality.F1", 0.35),
    ("Q", "blocks.quality.F2", 0.35),
    ("Q", "blocks.quality.F3", 0.15),
    ("Q", "blocks.quality.F4", 0.15),
    ("V", "blocks.value.F5", 0.40),
    ("V", "blocks.value.F6", 0.35),
    ("V", "blocks.value.F7", 0.25),
    ("S", "blocks.safety.F8", 0.40),
    ("S", "blocks.safety.F9", 0.35),
    ("S", "blocks.safety.F10", 0.25),
    ("M", "blocks.momentum.F11", 0.6),
    ("M", "blocks.momentum.F12", 0.4),
    ("T", "blocks.trend.beta", 0.4),
    ("T", "blocks.trend.r2", 0.2),
    ("T", "blocks.trend.ma_state", 0.4),
    # §4.4
    ("score", "scores.conviction_weights.quality", 0.30),
    ("score", "scores.conviction_weights.value", 0.15),
    ("score", "scores.conviction_weights.safety", 0.10),
    ("score", "scores.conviction_weights.momentum", 0.30),
    ("score", "scores.conviction_weights.trend", 0.15),
    ("score", "scores.fundamental_divisor", 0.55),
    # §4.3: M = -4,84 + 0,920*DSRI + 0,528*GMI + 0,404*AQI + 0,892*SGI + 0,115*DEPI
    #            - 0,172*SGAI + 4,679*TATA - 0,327*LVGI
    ("beneish", "scores.beneish.intercept", -4.84),
    ("beneish", "scores.beneish.coefficients.DSRI", 0.920),
    ("beneish", "scores.beneish.coefficients.GMI", 0.528),
    ("beneish", "scores.beneish.coefficients.AQI", 0.404),
    ("beneish", "scores.beneish.coefficients.SGI", 0.892),
    ("beneish", "scores.beneish.coefficients.DEPI", 0.115),
    ("beneish", "scores.beneish.coefficients.SGAI", -0.172),
    ("beneish", "scores.beneish.coefficients.TATA", 4.679),
    ("beneish", "scores.beneish.coefficients.LVGI", -0.327),
    ("beneish", "scores.beneish.alert_threshold", -1.78),
    ("beneish", "scores.beneish.grey_lower", -2.22),
    ("beneish", "scores.beneish.penalty_alert", -8),
    ("beneish", "scores.beneish.penalty_grey", -3),
    # §4.4 Rangos: PR = 100 * (r - 1) / (n - 1), empates promediados, n = 1 -> 100, N/A sin rango
    ("ranks", "scores.ranks.formula", "100*(r-1)/(n-1)"),
    ("ranks", "scores.ranks.ties", "average"),
    ("ranks", "scores.ranks.single_member_value", 100),
    ("ranks", "scores.ranks.na", "excluded"),
    # ConvictionScore N/A si cualquiera de sus 5 bloques es N/A; FundamentalScore si Q, V o S
    ("ranks", "scores.ranks.conviction_na_if_any_block_na", True),
    ("ranks", "scores.ranks.fundamental_na_if_any_fund_block_na", True),
    # posición abierta sin ConvRank cuenta como ConvRank < 40 para X6
    ("ranks", "scores.ranks.open_position_without_rank_counts_as_below_X6", True),
    # §4.5
    ("class", "scores.classification.priority", 90),
    ("class", "scores.classification.candidate", 80),
    ("class", "scores.classification.watch", 60),
    ("class", "scores.classification.neutral", 40),
    # §5.1
    ("C1", "selection.C1.min_conv_rank", 80),
    ("C1", "selection.C1.min_conv_rank_defensive", 90),
    ("C2", "selection.C2.min_fund_rank", 50),
    ("C3", "selection.C3.min_mom_rank", 50),
    ("C4", "selection.C4.sma_fast", 50),
    ("C4", "selection.C4.sma_slow", 200),
    ("C4", "selection.C4.slope_lookback_sessions", 20),
    # §5.2
    ("P1", "setup.P1.d50_range", (-1.5, 0.5)),
    ("P2", "setup.P2.lookback_sessions", 20),
    ("P2", "setup.P2.min_max_d50", 1.5),
    ("P3", "setup.P3.rsi_period", 14),
    ("P3", "setup.P3.lookback_sessions", 5),
    ("P3", "setup.P3.min_rsi_range", (35, 50)),
    ("P4", "setup.P4.short_window", 5),
    ("P4", "setup.P4.long_window", 50),
    ("P4", "setup.P4.max_ratio", 0.9),
    # §5.3
    ("V1", "vetoes.V1.earnings_lookahead_sessions", 10),
    ("V1", "vetoes.V1.unknown_date_days_since_last", 80),
    ("V2", "vetoes.V2.max_r_atr", 3.0),
    ("V2", "vetoes.V2.max_r_pct", 0.10),
    ("V3", "vetoes.V3.gap_atr", 2.0),
    ("V3", "vetoes.V3.lookback_sessions", 10),
    ("V6", "vetoes.V6.enabled", True),
    ("V6", "vetoes.V6.months", 2),
    # §5.4 (E3: execution week = 5 sessions, §2.1)
    ("E1", "entry.E1.trigger_atr_buffer", 0.1),
    ("E1", "entry.E1.high_lookback_sessions", 2),  # max(H_t, H_{t-1})
    ("E2", "entry.E2.limit_atr_buffer", 0.5),
    ("E3", "entry.E3.validity_sessions", 5),
    # §5.5
    ("K1", "initial_stop.K1.low_lookback_sessions", 10),
    ("K1", "initial_stop.K1.atr_buffer", 0.5),
    ("K2", "initial_stop.K2.min_r_atr", 1.5),
    # §2.4 and §8 X2
    ("ind", "indicators.atr_period", 14),
    ("ind", "indicators.rsi_period", 14),
    ("X2", "indicators.chandelier_atr_period", 22),
    # §6
    ("R1", "regime.R1.sma", 200),
    # §2.4 Breadth200: members with >= 200 sessions, all sectors; < 95 % -> dq warning
    ("R2", "regime.R2.min_history_sessions", 200),
    ("R2", "regime.R2.min_coverage_warning", 0.95),
    ("R2", "regime.R2.include_all_sectors", True),
    ("R3", "regime.R3.vix_series", "VIXCLS"),
    ("R3", "regime.R3.vix3m_series", "VXVCLS"),
    ("R3", "regime.R3.smoothing_sessions", 5),
    ("R3", "regime.R3.aggregation", "mean_of_daily_ratios"),  # mean of daily VIX/VIX3M ratios
    ("R3", "regime.R3.min_valid_sessions", 3),  # < 3 sessions with both series ...
    ("R3", "regime.R3.valid_lookback_sessions", 10),  # ... in the last 10 -> R3 N/A
    ("R3", "regime.R3.extend_lookback", False),  # "nunca se busca más atrás"
    ("R3", "regime.R3.na_means_stress", False),  # N/A -> STRESS condition not met
    ("STRESS", "regime.states.STRESS.breadth_lt", 0.25),
    ("STRESS", "regime.states.STRESS.vix_ratio_gt", 1.05),
    ("STRESS", "regime.states.STRESS.max_new_per_week", 0),
    ("DEFENSIVE", "regime.states.DEFENSIVE.breadth_lt", 0.40),
    ("DEFENSIVE", "regime.states.DEFENSIVE.max_positions", 6),
    ("DEFENSIVE", "regime.states.DEFENSIVE.risk_per_trade", 0.005),
    ("DEFENSIVE", "regime.states.DEFENSIVE.gross_exposure", 0.50),
    ("DEFENSIVE", "regime.states.DEFENSIVE.max_new_per_week", 2),
    ("NEUTRAL", "regime.states.NEUTRAL.breadth_gte", 0.40),  # Breadth200 in [40 %, 60 %)
    ("NEUTRAL", "regime.states.NEUTRAL.breadth_lt", 0.60),
    ("NEUTRAL", "regime.states.NEUTRAL.max_positions", 9),
    ("NEUTRAL", "regime.states.NEUTRAL.risk_per_trade", 0.0075),
    ("NEUTRAL", "regime.states.NEUTRAL.gross_exposure", 0.75),
    ("NEUTRAL", "regime.states.NEUTRAL.max_new_per_week", 3),
    ("RISK_ON", "regime.states.RISK_ON.breadth_gte", 0.60),
    ("RISK_ON", "regime.states.RISK_ON.max_positions", 12),
    ("RISK_ON", "regime.states.RISK_ON.risk_per_trade", 0.01),
    ("RISK_ON", "regime.states.RISK_ON.gross_exposure", 1.00),
    ("RISK_ON", "regime.states.RISK_ON.max_new_per_week", 4),
    # §7
    ("M2", "portfolio.M2.burn_in_weeks", 8),
    ("M2", "portfolio.M2.burn_in_max_risk", 0.005),
    ("M6", "portfolio.M6.max_positions_per_sector", 3),
    ("M6", "portfolio.M6.max_sector_notional", 0.30),
    ("M7", "portfolio.M7.max_open_risk", 0.08),
    ("M8", "portfolio.M8.corr_window_sessions", 120),
    ("M8", "portfolio.M8.max_corr", 0.75),
    ("M8", "portfolio.M8.min_common_sessions", 60),  # ADR-0004
    ("M10", "portfolio.M10.max_drawdown", 0.15),
    # §8
    ("X2", "exits.X2.k", 3.0),
    ("X2", "exits.X2.k_tight", 2.0),
    ("X2", "exits.X2.extension_d50", 3.0),
    ("X2", "exits.X2.broker_update_min_atr14", 0.25),
    ("X2", "exits.X2.stop_never_decreases", True),  # "Solo sube, nunca baja"
    ("X3", "exits.X3.breakeven_r", 1.5),
    ("X4", "exits.X4.min_r_to_hold", 1.0),
    ("X4", "exits.X4.sell_fraction", 0.5),
    ("X4", "exits.X4.unknown_timing_assumption", "bmo"),  # "Hora desconocida": antes de apertura
    ("X5", "exits.X5.max_fund_rank", 30),
    ("X5", "exits.X5.min_triggers", 2),
    ("X5", "exits.X5.roic_drop_pp", 0.05),
    ("X5", "exits.X5.roic_lookback_quarters", 4),
    # TTM que termina 4 trimestres fiscales antes, tal como se publicaron entonces
    ("X5", "exits.X5.roic_lookback_basis", "fiscal_quarters_as_first_reported"),
    ("X5", "exits.X5.fscore_drop", 2),
    ("X5", "exits.X5.accruals_sector_percentile", 90),
    ("X6", "exits.X6.max_conv_rank", 40),
    ("X6", "exits.X6.consecutive_weeks", 2),
    ("X7", "exits.X7.sma", 200),
    ("X7", "exits.X7.consecutive_weeks", 2),
    ("X8", "exits.X8.time_stop_sessions", 40),
    ("X8", "exits.X8.time_stop_min_mfe_r", 1.0),
    ("X8", "exits.X8.requalify_weeks", 52),
    ("X8", "exits.X8.requalify_repeats", True),  # ADR-0004: "y después cada 52 semanas"
    ("X8", "exits.X8.requalify_min_conv_rank", 60),
    # §11
    ("review", "review.min_closed_signals", 30),
    ("review", "review.periodic_months", 6),  # "cada 6 meses"
    ("review", "review.return_horizons_sessions", (21, 63, 126, 252)),
    ("review", "review.max_expectancy_r", 0.0),  # esperanza < 0 R
    ("review", "review.satellite_drawdown_trigger", "M10"),  # "se activa M10"
    ("review", "review.max_underperformance_vs_spy_eur_12m", 0.10),
    ("review", "review.ic_horizon_weeks", 13),
    ("review", "review.ic_nonpositive_weeks", 26),
]


def _get(obj: Any, path: str) -> Any:
    for part in path.split("."):
        obj = getattr(obj, part)
    return obj


def _same(actual: Any, expected: Any) -> bool:
    if isinstance(expected, tuple):
        return len(actual) == len(expected) and all(
            _same(a, e) for a, e in zip(actual, expected, strict=True)
        )
    if isinstance(expected, bool | str):
        return actual == expected
    return math.isclose(actual, expected, rel_tol=0, abs_tol=1e-12)


@pytest.mark.parametrize(
    ("rule", "path", "expected"), EXPECTED, ids=[f"{r}:{p}" for r, p, _ in EXPECTED]
)
def test_param_matches_strategy_md(
    params: StrategyParams, rule: str, path: str, expected: Any
) -> None:
    actual = _get(params, path)
    assert _same(actual, expected), f"{rule}: YAML {path}={actual!r}, STRATEGY.md says {expected!r}"


def test_m3_target_weight_is_8_33_pct_in_every_regime(params: StrategyParams) -> None:
    # rule: M3 — "= 8,33 % en todos los regímenes" (STRESS allows no entries).
    s = params.regime.states
    for state in (s.DEFENSIVE, s.NEUTRAL, s.RISK_ON):
        assert state.gross_exposure / state.max_positions == pytest.approx(1 / 12)


def test_n5_partition(params: StrategyParams) -> None:
    n = params.normalization
    assert n.N5_sector_normalized == tuple(f"F{i}" for i in range(1, 11))
    assert n.N5_universe_normalized == ("F11", "F12", "F13", "F14")
