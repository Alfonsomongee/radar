"""Analyzer rules (docs/ANALYZER.md): the YAML validates, adds up and cannot change by
accident. To change a number: new version + ADR + copy the YAML over
tests/fixtures/analyzer_rules_snapshot.yaml in the same commit."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
import yaml
from pydantic import ValidationError

from radar.config import ANALYZER_RULES_FILE, load_analyzer_params
from radar.wealth.analyzer_params import AnalyzerParams

SNAPSHOT = Path(__file__).parent / "fixtures" / "analyzer_rules_snapshot.yaml"


def _raw() -> dict[str, Any]:
    with open(ANALYZER_RULES_FILE, encoding="utf-8") as fh:
        return yaml.safe_load(fh)  # type: ignore[no-any-return]


def test_analyzer_rules_frozen() -> None:
    with open(SNAPSHOT, encoding="utf-8") as fh:
        assert _raw() == yaml.safe_load(fh)


def test_analyzer_rules_load_and_are_provisional() -> None:
    p = load_analyzer_params()
    assert p.version == "analyzer-v1"
    assert p.status == "PROVISIONAL"


def test_libre_components_add_up_to_100_and_rules_to_their_component() -> None:
    p = load_analyzer_params()
    assert sum(c.max_points for c in p.libre.components.values()) == 100
    for c in p.libre.components.values():
        assert sum(r.points for r in c.rules.values()) == c.max_points


def test_nucleo_never_sells() -> None:
    assert "VENDER" not in load_analyzer_params().nucleo.verdicts


def test_radar_profile_has_no_add_verdict() -> None:
    # V5 forbids a new signal while the ticker is open; A-1.0 never pyramids.
    assert set(load_analyzer_params().radar.verdicts) == {"MANTENER", "REDUCIR", "VENDER"}


def test_sell_episode_is_the_independent_unit() -> None:
    t = load_analyzer_params().tracking
    assert t.sell_episode.verdict == "VENDER"
    assert set(t.sell_episode.ends_on) == {"MANTENER", "POSICION_CERRADA"}
    assert t.review_min_sell_episodes == 30


def test_sentiment_only_adds_points() -> None:
    rules = load_analyzer_params().libre.components["sentimiento"].rules
    assert all(r.points > 0 for r in rules.values())


@pytest.mark.parametrize(
    "mutate",
    [
        lambda d: d["libre"]["components"]["extension"]["rules"]["rsi_weekly"].update(points=9),
        lambda d: d["libre"]["thresholds"].update(reducir_min=30),
        lambda d: d["libre"]["components"]["ruptura"]["rules"].pop("chandelier_break"),
        lambda d: d["libre"]["components"]["extension"]["rules"]["rsi_weekly"].update(lo=80.0),
        lambda d: d["nucleo"]["verdicts"].append("VENDER"),
        lambda d: d["radar"]["fired_verdict"].pop("X7"),
        lambda d: d["radar"]["verdicts"].append("AÑADIR"),
        lambda d: d["radar"].update(add_requires_active_signal=True),
        lambda d: d["libre"]["scoring"].update(missing_data="shrink_denominator"),
        lambda d: d["libre"]["scoring"].update(denominator="available_data"),
        lambda d: d["calendar"].update(crypto_days_per_year=200),
        lambda d: d["tracking"]["sell_episode"].update(ends_on=["MANTENER"]),
        lambda d: d["tracking"].pop("sell_episode"),
        lambda d: d["tracking"].update(review_min_sell_cases=30),
        lambda d: d["libre"]["components"]["sentimiento"].update(applies_to="sp500"),
        lambda d: d["libre"]["thresholds"].update(vender_requires_ruptura_points=26),
        lambda d: d["tracking"].update(horizons_weeks=[13, 4, 26]),
        lambda d: d.update(typo_key=1),
    ],
)
def test_invalid_rules_are_rejected(mutate: Any) -> None:
    d = _raw()
    mutate(d)
    with pytest.raises(ValidationError):
        AnalyzerParams.model_validate(d)
