"""Cost of paid LLM requests and the monthly hard cap (SPEC §7, ADR-0002 §2.6).

Prices come from ``config/settings.yaml`` (``llm.prices``), never from code. A request is
only sent if its WORST-CASE cost still fits in what is left of ``LLM_MONTHLY_BUDGET_USD``,
so the budget is a hard ceiling, not a target.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

# Conservative: real text averages ~4 characters per token (English filings); 3 over-counts.
CHARS_PER_TOKEN = Decimal(3)
_PER_M = Decimal(1_000_000)


class BudgetExceeded(Exception):
    """The monthly budget cannot cover the next request."""


@dataclass(frozen=True)
class Price:
    """USD per 1M tokens. ``input_per_m`` is the cache-MISS rate (the dearest one)."""

    input_per_m: Decimal
    output_per_m: Decimal


def request_cost(price: Price, prompt_tokens: int, completion_tokens: int) -> Decimal:
    """Real cost of one request. Every prompt token is billed at the cache-miss rate and
    ``completion_tokens`` is assumed to include any reasoning tokens (over-estimates)."""
    return (price.input_per_m * prompt_tokens + price.output_per_m * completion_tokens) / _PER_M


def worst_case_cost(price: Price, prompt_chars: int, max_output_tokens: int) -> Decimal:
    prompt_tokens = (Decimal(prompt_chars) / CHARS_PER_TOKEN).to_integral_value(rounding="ROUND_UP")
    return (price.input_per_m * prompt_tokens + price.output_per_m * max_output_tokens) / _PER_M


@dataclass
class Budget:
    limit: Decimal
    spent: Decimal = Decimal(0)

    @property
    def left(self) -> Decimal:
        return self.limit - self.spent

    def check(self, price: Price, prompt_chars: int, max_output_tokens: int) -> None:
        need = worst_case_cost(price, prompt_chars, max_output_tokens)
        if need > self.left:
            raise BudgetExceeded(
                f"presupuesto mensual agotado (gastado {self.spent:.4f} de {self.limit:.2f} USD; "
                f"la siguiente petición podría costar hasta {need:.4f})"
            )

    def add(self, cost: Decimal) -> None:
        self.spent += cost


def spent_this_month(rows: Iterable[dict[str, Any]], now: datetime) -> Decimal:
    """Sum of ``cost_usd`` of the reports created in the current UTC month."""
    month = now.astimezone(UTC).strftime("%Y-%m")
    return sum(
        (Decimal(str(r.get("cost_usd") or 0)) for r in rows
         if str(r.get("created_at", ""))[:7] == month),
        Decimal(0),
    )  # fmt: skip
