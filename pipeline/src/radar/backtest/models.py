"""The ablation models of VALIDATION §5 as defined by ADR-0013, plus the literature variants
of M6 registered by ADR-0009 (A1-A3) and ADR-0017 (A5-A8; A4 withdrawn)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from radar.strategy.params import StrategyParams
from radar.weekly import LIVE, Variant

ModelName = Literal["M1", "M2", "M3", "M4", "M5", "M6", "M6-eq", "M6-A1", "M6-A2", "M6-A3",
                    "M6-A5", "M6-A6", "M6-A7", "M6-A8"]  # fmt: skip
LITERATURE: tuple[ModelName, ...] = ("M6-A1", "M6-A2", "M6-A3", "M6-A5", "M6-A6", "M6-A7",
                                     "M6-A8")  # fmt: skip
MODELS: tuple[ModelName, ...] = ("M1", "M2", "M3", "M4", "M5", "M6", "M6-eq", *LITERATURE)
SETUP = frozenset({"P1", "P2", "P3", "P4"})


@dataclass(frozen=True)
class Model:
    name: ModelName
    kind: Literal["rebalance", "strategy"]
    variant: Variant = LIVE
    equal_weights: bool = False


def model(name: str) -> Model:
    if name == "M1":
        return Model("M1", "rebalance")
    if name == "M2":
        return Model("M2", "rebalance")
    if name == "M3":
        return Model("M3", "strategy", Variant(fixed_regime=True, skip_setup=SETUP,
                                               market_open=True))  # fmt: skip
    if name == "M4":
        return Model("M4", "strategy", Variant(fixed_regime=True, skip_setup=frozenset({"P4"})))
    if name == "M5":
        return Model("M5", "strategy", Variant(fixed_regime=True))
    if name == "M6":
        return Model("M6", "strategy")
    if name == "M6-eq":
        return Model("M6-eq", "strategy", equal_weights=True)
    for lit in LITERATURE:  # M6 with one literature variant of the score (ADR-0009, ADR-0017)
        if name == lit:
            return Model(lit, "strategy", Variant(literature=lit.removeprefix("M6-")))
    raise ValueError(f"modelo desconocido: {name} (válidos: {', '.join(MODELS)})")


def params_for(p: StrategyParams, m: Model) -> StrategyParams:
    """M6-eq: ConvictionScore 0.2 per block; FundamentalScore Q/V/S 0.2 each, which the score
    divides by their sum (1/3 each), as ADR-0013 states."""
    if not m.equal_weights:
        return p
    s = p.scores
    cw = s.conviction_weights.model_copy(update=dict.fromkeys(
        ("quality", "value", "safety", "momentum", "trend"), 0.2))  # fmt: skip
    fw = s.fundamental_weights.model_copy(update=dict.fromkeys(("quality", "value", "safety"), 0.2))
    scores = s.model_copy(update={"conviction_weights": cw, "fundamental_weights": fw})
    return p.model_copy(update={"scores": scores})


def with_overrides(p: StrategyParams, sets: list[str]) -> StrategyParams:
    """``path=value`` overrides of the strategy parameters (VALIDATION §6 perturbations), e.g.
    ``exits.X2.k=3.6``. The result is validated again, so a perturbation that breaks a rule of
    the parameters (weights, ordering) is rejected instead of run."""
    import json

    data = p.model_dump(mode="json")
    for s in sets:
        path, _, raw = s.partition("=")
        if not raw:
            raise ValueError(f"se espera ruta=valor: {s}")
        keys = path.split(".")
        node = data
        for k in keys[:-1]:
            if k not in node:
                raise ValueError(f"ruta desconocida: {path}")
            node = node[k]
        if keys[-1] not in node:
            raise ValueError(f"ruta desconocida: {path}")
        node[keys[-1]] = json.loads(raw)
    return type(p).model_validate(data)
