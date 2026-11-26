from __future__ import annotations

from pathlib import Path

import pytest

from radar.config import PIPELINE_ROOT, Settings, load_settings


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch: pytest.MonkeyPatch) -> None:
    # Ignore any developer .env and real secrets in the environment.
    monkeypatch.setitem(Settings.model_config, "env_file", None)
    for name in (
        "FMP_API_KEY",
        "SEC_USER_AGENT",
        "SUPABASE_URL",
        "ALPACA_API_KEY_ID",
        "ALPACA_API_SECRET_KEY",
        "TIINGO_API_KEY",
        "LLM_PROVIDER",
        "LLM_API_KEY",
        "LLM_MAX_REQUESTS_PER_DAY",
        "LLM_MONTHLY_BUDGET_USD",
    ):
        monkeypatch.delenv(name, raising=False)


def test_loads_yaml_settings() -> None:
    s = load_settings()
    assert s.storage.bucket == "radar-data"
    assert s.providers.edgar.max_requests_per_second == 5
    assert s.providers.alpaca.max_requests_per_minute == 180
    assert s.providers.tiingo.max_unique_symbols_per_month == 500
    assert s.strategy_path == PIPELINE_ROOT / "config" / "strategy_a_v1.yaml"
    assert s.fmp_api_key is None


def test_secrets_come_from_env_and_are_masked(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FMP_API_KEY", "dummy-key-for-test")
    s = load_settings()
    assert s.fmp_api_key is not None
    assert s.fmp_api_key.get_secret_value() == "dummy-key-for-test"
    assert "dummy-key-for-test" not in repr(s)


def test_free_provider_settings_from_env(monkeypatch: pytest.MonkeyPatch) -> None:
    # ADR-0002: Alpaca + Tiingo keys, OpenAI-compatible LLM with a request cap.
    monkeypatch.setenv("ALPACA_API_KEY_ID", "dummy-id")
    monkeypatch.setenv("ALPACA_API_SECRET_KEY", "dummy-secret")
    monkeypatch.setenv("TIINGO_API_KEY", "dummy-tiingo")
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("LLM_MAX_REQUESTS_PER_DAY", "100")
    s = load_settings()
    assert s.alpaca_api_key_id is not None
    assert s.alpaca_api_key_id.get_secret_value() == "dummy-id"
    assert s.tiingo_api_key is not None
    assert s.llm_provider == "gemini"
    assert s.llm_max_requests_per_day == 100
    for secret in ("dummy-id", "dummy-secret", "dummy-tiingo"):
        assert secret not in repr(s)


def test_llm_budget_defaults_to_free_tiers_only() -> None:
    assert load_settings().llm_monthly_budget_usd == 0.0


def test_env_overrides_yaml(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    other = tmp_path / "other.yaml"
    monkeypatch.setenv("STRATEGY_FILE", str(other))
    assert load_settings().strategy_path == other


def test_unknown_yaml_section_is_rejected(tmp_path: Path) -> None:
    bad = tmp_path / "settings.yaml"
    bad.write_text(
        "strategy_file: x.yaml\nstorage: {bucket: b, typo: 1}\n"
        "providers: {edgar: {max_requests_per_second: 1}, fmp: {max_requests_per_minute: 1},"
        " finnhub: {max_requests_per_minute: 1}}\n",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="typo"):
        load_settings(bad)
