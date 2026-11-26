"""Provider interfaces and boundary models (DATA §2).

Adapters return UNADJUSTED daily bars plus corporate actions; the operating and TR
series are derived by the pipeline (DATA §5.6, ``radar.normalize.prices``).
"""

from __future__ import annotations

from datetime import date
from typing import Literal, Protocol

import pandas as pd
from pydantic import BaseModel, ConfigDict, Field, model_validator

BAR_COLUMNS = ["symbol", "date", "open", "high", "low", "close", "volume"]


class ProviderError(RuntimeError):
    """A provider call failed. Messages never contain secrets."""


class NotEntitledError(ProviderError):
    """The plan does not allow this request (e.g. SIP feed not permitted). Never retried."""


class NotFoundError(ProviderError):
    """The resource does not exist (HTTP 404), e.g. an unknown ticker. Never retried."""


class BudgetExhaustedError(ProviderError):
    """An hourly/daily/monthly budget would be exceeded. Resume in a later run."""


class CorporateAction(BaseModel):
    """A split (``ratio`` = new shares per old share) or a cash dividend per share (USD)."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    symbol: str
    kind: Literal["split", "cash_dividend"]
    ex_date: date
    ratio: float | None = Field(default=None, gt=0)
    cash_amount: float | None = Field(default=None, ge=0)
    source: str

    @model_validator(mode="after")
    def _check_kind(self) -> CorporateAction:
        if self.kind == "split" and (self.ratio is None or self.cash_amount is not None):
            raise ValueError("split needs ratio and no cash_amount")
        if self.kind == "cash_dividend" and (self.cash_amount is None or self.ratio is not None):
            raise ValueError("cash_dividend needs cash_amount and no ratio")
        return self


class PriceProvider(Protocol):
    name: str

    def daily_bars(self, symbols: list[str], start: date, end: date) -> pd.DataFrame:
        """Unadjusted daily bars with columns ``BAR_COLUMNS`` (``date`` = session date)."""
        ...

    def corporate_actions(
        self, symbols: list[str], start: date, end: date
    ) -> list[CorporateAction]:
        """Splits and cash dividends with ex-date in [start, end]."""
        ...


def empty_bars() -> pd.DataFrame:
    return pd.DataFrame({c: pd.Series(dtype="object") for c in BAR_COLUMNS})
