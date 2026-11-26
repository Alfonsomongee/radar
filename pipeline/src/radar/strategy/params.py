"""Typed model of ``config/strategy_a_v1.yaml`` (Strategy A, version A-1.0).

The YAML is the source of truth for the numbers and docs/STRATEGY.md for the rules
(same IDs). This module only *describes and validates* the parameters: it never
fills gaps, rounds or corrects a value. Any invariant that does not hold raises
``ValueError`` so that a wrong file can never reach the pipeline.

Pure module: no I/O. Loading from disk lives in ``radar.config``.
"""

from __future__ import annotations

import itertools
import math
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, model_validator

_TOL = 1e-9

FUNDAMENTAL_FACTORS = ("F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10")
PRICE_FACTORS = ("F11", "F12", "F13", "F14")


class _Params(BaseModel):
    """Base: immutable and no unknown keys (a typo in the YAML must fail loudly)."""

    model_config = ConfigDict(extra="forbid", frozen=True)


def _check_weights(name: str, weights: dict[str, float], total: float = 1.0) -> None:
    s = sum(weights.values())
    if not math.isclose(s, total, abs_tol=_TOL):
        raise ValueError(f"{name}: weights sum to {s}, expected {total}")
    if any(w < 0 for w in weights.values()):
        raise ValueError(f"{name}: negative weight in {weights}")


def _check_range(name: str, lo: float, hi: float) -> None:
    if not lo < hi:
        raise ValueError(f"{name}: range [{lo}, {hi}] is not increasing")


# --------------------------------------------------------------------------- universe


class G1Params(_Params):
    min_history_sessions: int
    min_adv50_usd: int
    share_class_dedupe: Literal["max_adv50"]


class G2Params(_Params):
    min_fiscal_years: int
    max_days_since_last_filing: int


class G3Params(_Params):
    ebit_ttm_gt: float
    cfo_ttm_gt: float


class G4Params(_Params):
    max_net_debt_to_ebitda: float
    min_interest_coverage: float
    interest_near_zero_pct_of_revenue: float
    no_interest_data_max_net_debt_to_ebitda: float


class G5Params(_Params):
    min_piotroski: int


class G6Params(_Params):
    max_diluted_shares_cagr_3y: float


class G7Params(_Params):
    beneish_alert: float
    accruals_sector_percentile: float


class UniverseParams(_Params):
    excluded_gics_sectors: tuple[int, ...]
    G1: G1Params
    G2: G2Params
    G3: G3Params
    G4: G4Params
    G5: G5Params
    G6: G6Params
    G7: G7Params
    expected_size: tuple[int, int]
    calibration_trigger_range: tuple[int, int]

    @model_validator(mode="after")
    def _ranges(self) -> Self:
        _check_range("universe.expected_size", *self.expected_size)
        _check_range("universe.calibration_trigger_range", *self.calibration_trigger_range)
        lo, hi = self.calibration_trigger_range
        if not (lo <= self.expected_size[0] and self.expected_size[1] <= hi):
            raise ValueError("universe.expected_size must lie inside calibration_trigger_range")
        return self


# ---------------------------------------------------------------------- normalization


class NormalizationParams(_Params):
    N3_winsor_percentiles: tuple[float, float]
    N4_mad_scale: float
    # rule: N4 — if MAD = 0: z = (x - median) / population std (ddof = 0); if std = 0: z = 0.
    N4_fallback: Literal["population_std_around_median"]
    # rule: N7 — blocks are re-standardized with N4 WITHOUT re-winsorizing (their
    # inputs are already clipped by N6). Only `false` is defined by STRATEGY.md.
    N7_block_winsorize: Literal[False]
    N5_shrinkage_k: float
    N5_sector_normalized: tuple[str, ...]
    N5_universe_normalized: tuple[str, ...]
    N6_clip: float
    N8_min_available_weight: float

    @model_validator(mode="after")
    def _checks(self) -> Self:
        _check_range("normalization.N3_winsor_percentiles", *self.N3_winsor_percentiles)
        # rule: N5 — F1-F10 sector-normalized, F11-F14 universe-only; a partition of F1-F14.
        if self.N5_sector_normalized != FUNDAMENTAL_FACTORS:
            raise ValueError(f"N5_sector_normalized must be {FUNDAMENTAL_FACTORS}")
        if self.N5_universe_normalized != PRICE_FACTORS:
            raise ValueError(f"N5_universe_normalized must be {PRICE_FACTORS}")
        if not 0 < self.N8_min_available_weight <= 1:
            raise ValueError("N8_min_available_weight must be in (0, 1]")
        return self


# --------------------------------------------------------------------------- factors


class F1Weights(_Params):
    roic_ttm: float
    roic_5y_mean: float


class F1Params(_Params):
    tax_rate_bounds: tuple[float, float]
    tax_rate_fallback: float
    roic_bounds: tuple[float, float]
    # rule: F1 — the "CI <= 0" test uses the AVERAGE invested capital (the denominator).
    negative_ic_test: Literal["average_ic"]
    roic_negative_ic_value: float  # CI <= 0 and NOPAT > 0
    roic_negative_ic_negative_nopat_value: float  # CI <= 0 and NOPAT <= 0
    weights: F1Weights
    years: int

    @model_validator(mode="after")
    def _checks(self) -> Self:
        _check_range("F1.tax_rate_bounds", *self.tax_rate_bounds)
        _check_range("F1.roic_bounds", *self.roic_bounds)
        _check_weights("F1.weights", self.weights.model_dump())
        lo, hi = self.roic_bounds
        for name in ("roic_negative_ic_value", "roic_negative_ic_negative_nopat_value"):
            value: float = getattr(self, name)
            if not lo <= value <= hi:
                raise ValueError(f"F1.{name}={value} lies outside roic_bounds")
        return self


class F2Weights(_Params):
    gp_assets: float
    delta_gp_assets: float


class F2Params(_Params):
    delta_years: int
    weights: F2Weights

    @model_validator(mode="after")
    def _checks(self) -> Self:
        _check_weights("F2.weights", self.weights.model_dump())
        return self


class F3Weights(_Params):
    om_ttm: float
    neg_om_std_5y: float


class F3Params(_Params):
    years: int
    weights: F3Weights

    @model_validator(mode="after")
    def _checks(self) -> Self:
        _check_weights("F3.weights", self.weights.model_dump())
        return self


class F4Weights(_Params):
    fcf_assets: float
    cfo_to_ni: float
    fcf_margin: float


class F4Params(_Params):
    cfo_to_ni_cap: float
    weights: F4Weights

    @model_validator(mode="after")
    def _checks(self) -> Self:
        _check_weights("F4.weights", self.weights.model_dump())
        return self


PIOTROSKI_CONDITIONS = 9


class F8Params(_Params):
    min_computable_conditions: int
    # rule: F8 — with 7 or 8 computable conditions, F = floor(9 * met / computable).
    scaling_rounding: Literal["floor"]

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if not 1 <= self.min_computable_conditions <= PIOTROSKI_CONDITIONS:
            raise ValueError(f"F8.min_computable_conditions must be in 1..{PIOTROSKI_CONDITIONS}")
        return self


class F10Params(_Params):
    coverage_cap: float


class MomentumWindow(_Params):
    skip_sessions: int
    lookback_sessions: int


class F13Params(_Params):
    window_sessions: int
    annualization: int


class F14Params(_Params):
    sma_fast: int
    sma_slow: int
    pullback_value: float


class FactorParams(_Params):
    F1: F1Params
    F2: F2Params
    F3: F3Params
    F4: F4Params
    F8: F8Params
    F10: F10Params
    F11: MomentumWindow
    F12: MomentumWindow
    F13: F13Params
    F14: F14Params


# ---------------------------------------------------------------------------- blocks


class QualityWeights(_Params):
    F1: float
    F2: float
    F3: float
    F4: float


class ValueWeights(_Params):
    F5: float
    F6: float
    F7: float


class SafetyWeights(_Params):
    F8: float
    F9: float
    F10: float


class MomentumWeights(_Params):
    F11: float
    F12: float


class TrendWeights(_Params):
    beta: float
    r2: float
    ma_state: float


class BlockParams(_Params):
    quality: QualityWeights
    value: ValueWeights
    safety: SafetyWeights
    momentum: MomentumWeights
    trend: TrendWeights

    @model_validator(mode="after")
    def _checks(self) -> Self:
        for name in ("quality", "value", "safety", "momentum", "trend"):
            block: _Params = getattr(self, name)
            _check_weights(f"blocks.{name}", block.model_dump())
        return self


# ---------------------------------------------------------------------------- scores


class ConvictionWeights(_Params):
    quality: float
    value: float
    safety: float
    momentum: float
    trend: float


class FundamentalWeights(_Params):
    quality: float
    value: float
    safety: float


class BeneishCoefficients(_Params):
    """STRATEGY §4.3: the eight index coefficients of the M-score."""

    DSRI: float
    GMI: float
    AQI: float
    SGI: float
    DEPI: float
    SGAI: float
    TATA: float
    LVGI: float


class BeneishParams(_Params):
    intercept: float
    coefficients: BeneishCoefficients
    alert_threshold: float
    grey_lower: float
    penalty_alert: float
    penalty_grey: float


class ClassificationParams(_Params):
    priority: float
    candidate: float
    watch: float
    neutral: float


class RankParams(_Params):
    """STRATEGY §4.4: PR = 100 * (r - 1) / (n - 1), r ascending (1 = worst).

    Ties get the average rank, N/A values get no rank and do not count in n, and
    n = 1 gives single_member_value. Thresholds compare unrounded PR values.
    The formula is stored as an enumerated tag, not evaluated.
    """

    formula: Literal["100*(r-1)/(n-1)"]
    ties: Literal["average"]
    single_member_value: float
    na: Literal["excluded"]
    # ConvictionScore is N/A if any of its 5 blocks is N/A; FundamentalScore if Q, V
    # or S is N/A; N/A scores do not count in n. An open position without ConvRank
    # (N/A block or no longer eligible) counts as ConvRank < 40 for X6, which still
    # needs two consecutive t. Only `true` is defined by STRATEGY.md for these flags.
    conviction_na_if_any_block_na: Literal[True]
    fundamental_na_if_any_fund_block_na: Literal[True]
    open_position_without_rank_counts_as_below_X6: Literal[True]

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if not 0 <= self.single_member_value <= 100:
            raise ValueError("ranks.single_member_value must be a percentile in [0, 100]")
        return self


class ScoreParams(_Params):
    conviction_weights: ConvictionWeights
    fundamental_weights: FundamentalWeights
    beneish: BeneishParams
    ranks: RankParams
    classification: ClassificationParams

    @property
    def fundamental_divisor(self) -> float:
        """FundamentalScore divides by the sum of the fundamental weights (0.55)."""
        return sum(self.fundamental_weights.model_dump().values())

    @model_validator(mode="after")
    def _checks(self) -> Self:
        conv = self.conviction_weights
        fund = self.fundamental_weights
        _check_weights("scores.conviction_weights", conv.model_dump())
        if (fund.quality, fund.value, fund.safety) != (conv.quality, conv.value, conv.safety):
            raise ValueError("fundamental_weights must equal the Q/V/S conviction weights")
        b = self.beneish
        if not b.grey_lower < b.alert_threshold:
            raise ValueError("beneish.grey_lower must be below alert_threshold")
        if not b.penalty_alert < b.penalty_grey <= 0:
            raise ValueError("beneish penalties must satisfy alert < grey <= 0")
        c = self.classification
        if not c.priority > c.candidate > c.watch > c.neutral:
            raise ValueError("classification thresholds must be strictly decreasing")
        return self


# ------------------------------------------------------------------------- selection


class C1Params(_Params):
    min_conv_rank: float
    min_conv_rank_defensive: float


class C2Params(_Params):
    min_fund_rank: float


class C3Params(_Params):
    min_mom_rank: float


class C4Params(_Params):
    sma_fast: int
    sma_slow: int
    slope_lookback_sessions: int


class SelectionParams(_Params):
    C1: C1Params
    C2: C2Params
    C3: C3Params
    C4: C4Params

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if self.C1.min_conv_rank_defensive < self.C1.min_conv_rank:
            raise ValueError("C1: defensive threshold cannot be laxer than the normal one")
        return self


# ----------------------------------------------------------------------------- setup


class P1Params(_Params):
    d50_range: tuple[float, float]


class P2Params(_Params):
    lookback_sessions: int
    min_max_d50: float


class P3Params(_Params):
    rsi_period: int
    lookback_sessions: int
    min_rsi_range: tuple[float, float]


class P4Params(_Params):
    short_window: int
    long_window: int
    max_ratio: float


class SetupParams(_Params):
    P1: P1Params
    P2: P2Params
    P3: P3Params
    P4: P4Params

    @model_validator(mode="after")
    def _checks(self) -> Self:
        _check_range("P1.d50_range", *self.P1.d50_range)
        _check_range("P3.min_rsi_range", *self.P3.min_rsi_range)
        return self


# ---------------------------------------------------------------------------- vetoes


class V1Params(_Params):
    earnings_lookahead_sessions: int
    unknown_date_days_since_last: int


class V2Params(_Params):
    max_r_atr: float
    max_r_pct: float


class V3Params(_Params):
    gap_atr: float
    lookback_sessions: int


class V6Params(_Params):
    enabled: bool
    months: int


class VetoParams(_Params):
    V1: V1Params
    V2: V2Params
    V3: V3Params
    V6: V6Params


# ---------------------------------------------------------------------- entry / stop


class E1Params(_Params):
    trigger_atr_buffer: float
    high_lookback_sessions: int


class E2Params(_Params):
    limit_atr_buffer: float


class E3Params(_Params):
    validity_sessions: int


class EntryParams(_Params):
    E1: E1Params
    E2: E2Params
    E3: E3Params


class K1Params(_Params):
    low_lookback_sessions: int
    atr_buffer: float


class K2Params(_Params):
    min_r_atr: float


class InitialStopParams(_Params):
    K1: K1Params
    K2: K2Params


class IndicatorParams(_Params):
    atr_period: int
    rsi_period: int
    chandelier_atr_period: int


# ---------------------------------------------------------------------------- regime


class R1Params(_Params):
    sma: int


class R2Params(_Params):
    """rule: R2 — Breadth200 counts only members with >= min_history_sessions sessions
    (numerator and denominator), from every sector; dq warns below min_coverage_warning.
    """

    min_history_sessions: int
    min_coverage_warning: float
    # Only `true` is defined by STRATEGY.md; a Literal keeps an undefined variant out.
    include_all_sectors: Literal[True]

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if not 0 < self.min_coverage_warning <= 1:
            raise ValueError("R2.min_coverage_warning must be in (0, 1]")
        return self


class R3Params(_Params):
    vix_series: str
    vix3m_series: str
    smoothing_sessions: int
    # rule: R3 — VIXratio5 = mean of the daily VIX/VIX3M ratios. With fewer than
    # min_valid_sessions sessions with both series in the last valid_lookback_sessions,
    # R3 is N/A and STRESS cannot trigger.
    aggregation: Literal["mean_of_daily_ratios"]
    min_valid_sessions: int
    valid_lookback_sessions: int
    # Never look further back than valid_lookback_sessions, and an N/A R3 never
    # satisfies the STRESS condition. Only these values are defined by STRATEGY.md,
    # so they are Literals rather than switches the code would have to implement.
    extend_lookback: Literal[False]
    na_means_stress: Literal[False]

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if not 1 <= self.min_valid_sessions <= self.smoothing_sessions:
            raise ValueError("R3.min_valid_sessions must be in 1..smoothing_sessions")
        if self.min_valid_sessions > self.valid_lookback_sessions:
            raise ValueError("R3.min_valid_sessions cannot exceed valid_lookback_sessions")
        return self


class _RegimeLimits(_Params):
    max_positions: int
    risk_per_trade: float
    gross_exposure: float
    max_new_per_week: int


class StressState(_RegimeLimits):
    breadth_lt: float
    vix_ratio_gt: float


class DefensiveState(_RegimeLimits):
    breadth_lt: float


class NeutralState(_RegimeLimits):
    # STRATEGY §6: Breadth200 in [breadth_gte, breadth_lt), i.e. [40 %, 60 %).
    breadth_gte: float
    breadth_lt: float


class RiskOnState(_RegimeLimits):
    breadth_gte: float


class RegimeStates(_Params):
    STRESS: StressState
    DEFENSIVE: DefensiveState
    NEUTRAL: NeutralState
    RISK_ON: RiskOnState


def _check_breadth_bands(bands: list[tuple[str, float, float]]) -> None:
    """Breadth200 bands [lower, upper) must cover [0, 1] with no gaps and no overlaps.

    The last band is closed at 1.0 (Breadth200 can be exactly 100 %).
    """
    if bands[0][1] != 0.0:
        raise ValueError(f"breadth bands must start at 0, {bands[0][0]} starts at {bands[0][1]}")
    for name, lower, upper in bands:
        if not lower < upper:
            raise ValueError(f"{name}: breadth band [{lower}, {upper}) is empty or inverted")
        if upper > 1.0:
            raise ValueError(f"{name}: breadth band ends above 1.0")
    for (name_a, _, upper_a), (name_b, lower_b, _) in itertools.pairwise(bands):
        if upper_a < lower_b:
            raise ValueError(f"gap in breadth bands between {name_a} and {name_b}")
        if upper_a > lower_b:
            raise ValueError(f"breadth bands {name_a} and {name_b} overlap")


class RegimeParams(_Params):
    R1: R1Params
    R2: R2Params
    R3: R3Params
    states: RegimeStates

    @model_validator(mode="after")
    def _checks(self) -> Self:
        s = self.states
        _check_breadth_bands(
            [
                ("DEFENSIVE", 0.0, s.DEFENSIVE.breadth_lt),
                ("NEUTRAL", s.NEUTRAL.breadth_gte, s.NEUTRAL.breadth_lt),
                ("RISK_ON", s.RISK_ON.breadth_gte, 1.0),
            ]
        )
        # STRESS is an extra condition evaluated first, inside the DEFENSIVE band.
        if not 0.0 < s.STRESS.breadth_lt <= s.DEFENSIVE.breadth_lt:
            raise ValueError("STRESS.breadth_lt must lie inside the DEFENSIVE breadth band")
        # rule: M3 — target weight = gross exposure / max positions, 8.33 % in every state
        # that allows entries (STRATEGY §7). STRESS allows no entries.
        weights = [
            st.gross_exposure / st.max_positions for st in (s.DEFENSIVE, s.NEUTRAL, s.RISK_ON)
        ]
        if not all(math.isclose(w, weights[0], abs_tol=_TOL) for w in weights):
            raise ValueError(f"M3: target weight differs between regimes: {weights}")
        st0 = s.STRESS
        if (st0.max_positions, st0.max_new_per_week) != (0, 0):
            raise ValueError("STRESS must allow no new positions")
        return self


# ------------------------------------------------------------------------- portfolio


class M2Params(_Params):
    burn_in_weeks: int
    burn_in_max_risk: float


class M6Params(_Params):
    max_positions_per_sector: int
    max_sector_notional: float


class M7Params(_Params):
    max_open_risk: float


class M8Params(_Params):
    corr_window_sessions: int
    max_corr: float
    min_common_sessions: int


class M10Params(_Params):
    max_drawdown: float


class PortfolioParams(_Params):
    M2: M2Params
    M6: M6Params
    M7: M7Params
    M8: M8Params
    M10: M10Params


# ----------------------------------------------------------------------------- exits


class X2Params(_Params):
    k: float
    k_tight: float
    extension_d50: float
    broker_update_min_atr14: float
    # rule: X2 — "solo sube, nunca baja" (also when leaving STRESS, k goes back to 3.0).
    stop_never_decreases: Literal[True]


class X3Params(_Params):
    breakeven_r: float


class X4Params(_Params):
    min_r_to_hold: float
    sell_fraction: float
    # rule: X4 — unknown earnings timing is assumed before the open (sell one session earlier).
    unknown_timing_assumption: Literal["bmo"]


class X5Params(_Params):
    max_fund_rank: float
    min_triggers: int
    roic_drop_pp: float
    roic_lookback_quarters: int
    # rule: X5 — reference = ROIC of the TTM ending roic_lookback_quarters FISCAL
    # quarters before the current TTM, with the values as first reported back then.
    roic_lookback_basis: Literal["fiscal_quarters_as_first_reported"]
    fscore_drop: int
    accruals_sector_percentile: float


class X6Params(_Params):
    max_conv_rank: float
    consecutive_weeks: int


class X7Params(_Params):
    sma: int
    consecutive_weeks: int


class X8Params(_Params):
    time_stop_sessions: int
    time_stop_min_mfe_r: float
    requalify_weeks: int
    requalify_repeats: bool
    requalify_min_conv_rank: float


class ExitParams(_Params):
    X2: X2Params
    X3: X3Params
    X4: X4Params
    X5: X5Params
    X6: X6Params
    X7: X7Params
    X8: X8Params

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if not self.X2.k_tight < self.X2.k:
            raise ValueError("X2: k_tight must be tighter (smaller) than k")
        return self


# ---------------------------------------------------------------------------- review


class ReviewParams(_Params):
    min_closed_signals: int
    periodic_months: int
    return_horizons_sessions: tuple[int, ...]
    max_expectancy_r: float  # "en revisión" if expectancy < this value (strict)
    satellite_drawdown_trigger: Literal["M10"]  # the trigger is portfolio.M10
    max_underperformance_vs_spy_eur_12m: float
    ic_horizon_weeks: int
    ic_nonpositive_weeks: int

    @model_validator(mode="after")
    def _checks(self) -> Self:
        h = self.return_horizons_sessions
        if not h or h[0] <= 0 or any(a >= b for a, b in itertools.pairwise(h)):
            raise ValueError("review.return_horizons_sessions must be positive and increasing")
        return self


# ------------------------------------------------------------------------------ root


class StrategyParams(_Params):
    """All Strategy A parameters. Field names mirror the YAML and the rule IDs."""

    version: str
    universe: UniverseParams
    normalization: NormalizationParams
    factors: FactorParams
    blocks: BlockParams
    scores: ScoreParams
    selection: SelectionParams
    setup: SetupParams
    vetoes: VetoParams
    entry: EntryParams
    initial_stop: InitialStopParams
    indicators: IndicatorParams
    regime: RegimeParams
    portfolio: PortfolioParams
    exits: ExitParams
    review: ReviewParams

    @model_validator(mode="after")
    def _cross_checks(self) -> Self:
        # The same number appears in two places; both must agree.
        if self.universe.G7.beneish_alert != self.scores.beneish.alert_threshold:
            raise ValueError("G7.beneish_alert must equal scores.beneish.alert_threshold")
        if self.setup.P3.rsi_period != self.indicators.rsi_period:
            raise ValueError("P3.rsi_period must equal indicators.rsi_period")
        return self
