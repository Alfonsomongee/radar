"""Typed model of ``config/analyzer_rules_v1.yaml`` (analyzer-v1, PROVISIONAL).

Same discipline as ``strategy/params.py``: the YAML holds the numbers, docs/ANALYZER.md the
meaning (same rule IDs). This module only describes and validates; it never fills gaps or
corrects a value. Pure module: loading from disk lives in ``radar.config``.
"""

from __future__ import annotations

import math
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

_TOL = 1e-9

# Rule IDs per LIBRE component: a typo in the YAML must fail loudly.
LIBRE_RULES: dict[str, tuple[str, ...]] = {
    "extension": ("rsi_weekly", "d50_atr", "dist_sma200_pct", "consecutive_up_weeks"),
    "agotamiento": (
        "rsi_divergence_weekly", "volume_climax", "distribution_days", "obv_divergence",
    ),
    "ruptura": ("chandelier_break", "weekly_close_below_sma50", "weekly_close_below_sma200"),
    "fundamentales": (
        "fund_rank", "conv_rank", "x5_triggered", "earnings_within_sessions",
        "radar_entry_rules_failed",
    ),
    "sentimiento": ("vix", "vix_vix3m", "breadth200"),
}  # fmt: skip
RADAR_FIRED_RULES = ("X1", "X2", "X4", "X5", "X6", "X7", "X8")  # X3 (breakeven) never sells


class _P(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Nucleo(_P):
    verdicts: tuple[Literal["MANTENER", "APORTAR_AQUI", "REVISAR"], ...]
    band_underweight_pp: float = Field(gt=0)
    band_overweight_pp: float = Field(gt=0)
    nav_stale_days: int = Field(gt=0)
    review_on_cost_incident: bool
    review_without_target: bool

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if set(self.verdicts) != {"MANTENER", "APORTAR_AQUI", "REVISAR"}:
            raise ValueError("nucleo verdicts must be exactly MANTENER, APORTAR_AQUI, REVISAR")
        return self  # in particular: the fund profile can never emit VENDER


class Radar(_P):
    verdicts: tuple[Literal["MANTENER", "REDUCIR", "VENDER"], ...]
    near_trigger_proximity: float = Field(gt=0, lt=1)
    fired_verdict: dict[str, Literal["REDUCIR", "VENDER"]]

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if set(self.fired_verdict) != set(RADAR_FIRED_RULES):
            raise ValueError(f"radar.fired_verdict keys must be {RADAR_FIRED_RULES}")
        # No ADD verdict: veto V5 (STRATEGY §5) blocks new signals on open tickers.
        if set(self.verdicts) != {"MANTENER", "REDUCIR", "VENDER"}:
            raise ValueError("radar verdicts must be exactly MANTENER, REDUCIR, VENDER")
        return self


class LinearRule(_P):
    kind: Literal["linear"]
    lo: float
    hi: float
    points: float = Field(gt=0)

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if self.lo == self.hi:
            raise ValueError("linear rule needs lo != hi")
        return self


class FlagRule(_P):
    kind: Literal["flag"]
    points: float = Field(gt=0)
    sessions: int | None = Field(default=None, gt=0)


Rule = Annotated[LinearRule | FlagRule, Field(discriminator="kind")]


class Component(_P):
    max_points: float = Field(gt=0)
    applies_to: Literal["sp500"] | None = None
    rules: dict[str, Rule]

    @model_validator(mode="after")
    def _checks(self) -> Self:
        total = sum(r.points for r in self.rules.values())
        if not math.isclose(total, self.max_points, abs_tol=_TOL):
            raise ValueError(f"rule points {total} != max_points {self.max_points}")
        return self


class Thresholds(_P):
    vigilar_min: float
    reducir_min: float
    vender_min: float
    vender_requires_ruptura_points: float = Field(ge=0)

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if not 0 < self.vigilar_min < self.reducir_min < self.vender_min <= 100:
            raise ValueError("thresholds must satisfy 0 < vigilar < reducir < vender <= 100")
        return self


class Scoring(_P):
    """Contract of the denominator: only the asset class changes it, never missing data."""

    missing_data: Literal["zero_points"]
    denominator: Literal["applicable_components"]


class Libre(_P):
    verdicts: tuple[Literal["MANTENER", "VIGILAR", "REDUCIR", "VENDER"], ...]
    scoring: Scoring
    thresholds: Thresholds
    components: dict[str, Component]

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if set(self.components) != set(LIBRE_RULES):
            raise ValueError(f"libre.components must be {tuple(LIBRE_RULES)}")
        for name, comp in self.components.items():
            if set(comp.rules) != set(LIBRE_RULES[name]):
                raise ValueError(f"libre.{name}.rules must be {LIBRE_RULES[name]}")
        if not math.isclose(sum(c.max_points for c in self.components.values()), 100, abs_tol=_TOL):
            raise ValueError("component max_points must add up to 100")
        if self.components["fundamentales"].applies_to != "sp500":
            raise ValueError("fundamentales must apply only to S&P 500 companies")
        if any(c.applies_to for n, c in self.components.items() if n != "fundamentales"):
            raise ValueError("only fundamentales is conditional")
        ruptura = self.components["ruptura"].max_points
        if self.thresholds.vender_requires_ruptura_points > ruptura:
            raise ValueError("vender_requires_ruptura_points exceeds the ruptura maximum")
        return self


class Calendar(_P):
    stock_sessions_per_year: int = Field(gt=0)
    crypto_days_per_year: int = Field(gt=0)

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if self.crypto_days_per_year < self.stock_sessions_per_year:
            raise ValueError("a 24/7 market has at least as many days a year as sessions")
        return self


class SellEpisode(_P):
    """Independent unit of the binomial test: consecutive VENDER analyses are ONE episode."""

    verdict: Literal["VENDER"]
    ends_on: tuple[Literal["MANTENER", "POSICION_CERRADA"], ...]
    measured_from: Literal["first_sell_date"]

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if set(self.ends_on) != {"MANTENER", "POSICION_CERRADA"}:
            raise ValueError("a sell episode ends on MANTENER or when the position closes")
        return self


class Tracking(_P):
    horizons_weeks: tuple[int, ...]
    benchmark: str
    sell_episode: SellEpisode
    review_min_sell_episodes: int = Field(gt=0)
    review_alpha: float = Field(gt=0, lt=1)

    @model_validator(mode="after")
    def _checks(self) -> Self:
        if tuple(sorted(set(self.horizons_weeks))) != self.horizons_weeks:
            raise ValueError("horizons_weeks must be strictly increasing")
        return self


class AnalyzerParams(_P):
    version: Literal["analyzer-v1"]
    status: Literal["PROVISIONAL", "FINAL"]
    nucleo: Nucleo
    radar: Radar
    libre: Libre
    calendar: Calendar
    tracking: Tracking
