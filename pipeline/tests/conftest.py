from __future__ import annotations

from pathlib import Path

import pytest

from radar.config import PIPELINE_ROOT, load_strategy_params
from radar.strategy.params import StrategyParams

STRATEGY_FILE = PIPELINE_ROOT / "config" / "strategy_a_v1.yaml"
SNAPSHOT_FILE = Path(__file__).parent / "fixtures" / "strategy_params_snapshot.yaml"


@pytest.fixture(scope="session")
def params() -> StrategyParams:
    return load_strategy_params(STRATEGY_FILE)
