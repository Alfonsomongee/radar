"""STRATEGY §0.2: CI fails if a parameter changes without deliberately updating the snapshot.

To change a parameter: ADR + new strategy version + copy the YAML over
tests/fixtures/strategy_params_snapshot.yaml in the same commit.
"""

from __future__ import annotations

from typing import Any

import yaml

from tests.conftest import SNAPSHOT_FILE, STRATEGY_FILE


def _load(path: Any) -> Any:
    with open(path, encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def test_strategy_params_frozen() -> None:
    # Compared parsed (not byte by byte) so comments and line endings do not matter,
    # but every key and every number does.
    assert _load(STRATEGY_FILE) == _load(SNAPSHOT_FILE)


def test_snapshot_is_version_a_1_0() -> None:
    assert _load(SNAPSHOT_FILE)["version"] == "A-1.0"
