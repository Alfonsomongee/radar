"""Output contract of the LLM analyst (SPEC §7). Validated with pydantic; anything else
is a failed attempt."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict

Level = Literal["low", "medium", "high"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class RevenueDriver(_Strict):
    driver: str
    share_hint: str
    source: str


class Moat(_Strict):
    type: str
    evidence: str
    durability: Level
    source: str


class KeyRisk(_Strict):
    risk: str
    severity: Level
    new_vs_prior_year: bool
    source: str


class LastQuarter(_Strict):
    summary: str
    guidance_change: Literal["raised", "maintained", "lowered", "none"]
    source: str


class AnalystReport(_Strict):
    business_model: str
    revenue_drivers: list[RevenueDriver]
    moat: Moat
    key_risks: list[KeyRisk]
    last_quarter: LastQuarter
    bull_case: list[str]
    bear_case: list[str]
    thesis_invalidators: list[str]
    red_flags: list[str]
    confidence: Level

    def sources(self) -> list[str]:
        return [
            *(d.source for d in self.revenue_drivers),
            self.moat.source,
            *(r.source for r in self.key_risks),
            self.last_quarter.source,
        ]


# --- devil's-advocate review of a new signal (ADR-0016) -----------------------------

ObjectionKind = Literal[
    "accounting", "legal_regulatory", "guidance_demand", "balance_sheet", "governance",
    "competition", "event", "market_context", "other",
]  # fmt: skip


class Objection(_Strict):
    objection: str
    severity: Level
    kind: ObjectionKind
    source: str


class SignalReview(_Strict):
    objections: list[Objection]
    strongest: str
    checks_before_executing: list[str]
    no_material_objection: bool
    confidence: Level

    def sources(self) -> list[str]:
        return [o.source for o in self.objections]
