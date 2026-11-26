"""Runtime configuration.

Non-secret settings come from ``config/settings.yaml``; secrets come ONLY from
environment variables (or a local, git-ignored ``.env`` at the repository root).
Environment variables take precedence over the YAML file.
"""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, SecretStr
from pydantic_settings import BaseSettings, PydanticBaseSettingsSource, SettingsConfigDict

from radar.strategy.params import StrategyParams
from radar.wealth.analyzer_params import AnalyzerParams

PIPELINE_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = PIPELINE_ROOT.parent
DEFAULT_SETTINGS_FILE = PIPELINE_ROOT / "config" / "settings.yaml"
ANALYZER_RULES_FILE = PIPELINE_ROOT / "config" / "analyzer_rules_v1.yaml"


class _Section(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class StorageSettings(_Section):
    bucket: str


class PerSecondLimit(_Section):
    max_requests_per_second: float


class PerMinuteLimit(_Section):
    max_requests_per_minute: float


class TiingoLimits(_Section):
    max_requests_per_hour: int
    max_requests_per_day: int
    max_unique_symbols_per_month: int
    reserved_symbols_per_month: int


class ProviderSettings(_Section):
    edgar: PerSecondLimit
    fmp: PerMinuteLimit
    finnhub: PerMinuteLimit
    alpaca: PerMinuteLimit
    tiingo: TiingoLimits
    massive: PerMinuteLimit


class LlmPrice(_Section):
    """USD per 1M tokens. ``input_per_m`` is the cache-MISS rate at PEAK hours (the dearest)."""

    input_per_m: Decimal
    output_per_m: Decimal


class LlmFallback(_Section):
    """Paid backup used when the free primary stays overloaded (persistent 5xx). It only runs
    with ``LLM_MONTHLY_BUDGET_USD`` > 0 and ``DEEPSEEK_API_KEY`` (SPEC §7)."""

    provider: str
    base_url: str
    model: str
    max_output_tokens: int
    extra_body: dict[str, Any] = {}


class LlmSettings(_Section):
    prices: dict[str, LlmPrice]  # by model name; no price = never used when paying
    fallback: LlmFallback


class Settings(BaseSettings):
    """Pipeline settings. Secrets are optional here; each step checks what it needs."""

    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        frozen=True,
    )

    # From settings.yaml
    strategy_file: Path
    storage: StorageSettings
    providers: ProviderSettings
    llm: LlmSettings

    # From the environment (SPEC §8, ADR-0002)
    alpaca_api_key_id: SecretStr | None = None
    alpaca_api_secret_key: SecretStr | None = None
    tiingo_api_key: SecretStr | None = None
    fmp_api_key: SecretStr | None = None  # optional: one-off paid month or free-tier audit
    massive_api_key: SecretStr | None = None  # Massive (ex-Polygon) free plan, ADR-0002 §5 M1
    sec_user_agent: str | None = None
    finnhub_api_key: SecretStr | None = None
    wikimedia_user_agent: str | None = None  # ADR-0016; default in providers.wikimedia
    fred_api_key: SecretStr | None = None
    supabase_url: str | None = None
    supabase_service_role_key: SecretStr | None = None
    telegram_bot_token: SecretStr | None = None
    telegram_chat_id: str | None = None
    llm_provider: str | None = None
    llm_base_url: str | None = None
    llm_api_key: SecretStr | None = None
    llm_model: str | None = None
    llm_max_requests_per_day: int | None = None
    llm_monthly_budget_usd: float = 0.0  # 0 = free tiers only; hard monthly cap otherwise
    deepseek_api_key: SecretStr | None = (
        None  # paid backup of the LLM step (settings.yaml llm.fallback)
    )

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        # Environment > .env > YAML values (passed as init kwargs by load_settings).
        return env_settings, dotenv_settings, init_settings

    @property
    def strategy_path(self) -> Path:
        """Strategy file, resolved against the pipeline root when relative."""
        path = self.strategy_file
        return path if path.is_absolute() else PIPELINE_ROOT / path


def _read_yaml(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as fh:
        data = yaml.safe_load(fh)
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected a YAML mapping at the top level")
    return data  # pyright: ignore[reportUnknownVariableType]


def load_settings(settings_file: Path = DEFAULT_SETTINGS_FILE) -> Settings:
    return Settings(**_read_yaml(settings_file))


def load_strategy_params(path: Path) -> StrategyParams:
    """Load and validate the strategy YAML. Never corrects a value: invalid -> error."""
    return StrategyParams.model_validate(_read_yaml(path))


def load_analyzer_params(path: Path = ANALYZER_RULES_FILE) -> AnalyzerParams:
    """Load and validate the analyzer rules. Never corrects a value: invalid -> error."""
    return AnalyzerParams.model_validate(_read_yaml(path))
