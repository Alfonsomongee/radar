from __future__ import annotations

import pytest

from radar.normalize.symbols import (
    canonical,
    dedupe,
    primary_share_class,
    secondary_classes,
    to_provider,
)


@pytest.mark.parametrize("raw", ["BRK.B", "brk-b", "BRK/B", " BRK B "])
def test_canonical_uses_a_dot(raw: str) -> None:
    assert canonical(raw) == "BRK.B"


def test_provider_formats() -> None:
    assert to_provider("BRK.B", "alpaca") == "BRK.B"
    assert to_provider("BRK.B", "tiingo") == "BRK-B"
    assert to_provider("AAPL", "tiingo") == "AAPL"


def test_only_the_most_liquid_class_of_a_company_is_primary() -> None:
    ciks = {"GOOGL": "1652044", "GOOG": "1652044", "AAPL": "320193"}
    adv = {"GOOGL": 4.0e9, "GOOG": 3.1e9, "AAPL": 9.0e9}
    assert primary_share_class(ciks, adv)["GOOG"] == "GOOGL"
    assert secondary_classes(ciks, adv) == {"GOOG"}
    # missing ADV50 never wins over a known one
    assert secondary_classes(ciks, {"GOOG": 1.0}) == {"GOOGL"}


def test_dedupe() -> None:
    assert dedupe(["brk-b", "BRK.B", "aapl"]) == ["AAPL", "BRK.B"]
