"""Per-provider rate limits and persistent budgets (DATA §2, ADR-0002 §2.3).

Two kinds of windows:

* short (``second``, ``minute``): the limiter *waits* until a slot is free;
* long (``hour``, ``day``, ``month``): the limiter *refuses* with
  ``BudgetExhaustedError`` so a resumable job stops and continues in a later run.

Long windows are calendar windows in the provider's reset time zone (Tiingo resets
hourly, at midnight US/Eastern and on the 1st of the month). A ``unique_symbols``
rule counts distinct symbols per calendar month. Every limit is multiplied by
``1 - safety_margin`` (10 % by default) and rounded down.

The clock and the sleeper are injected, so the logic is testable without waiting.
"""

from __future__ import annotations

import json
import math
from collections import deque
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field

from radar.providers.base import BudgetExhaustedError

Window = Literal["second", "minute", "hour", "day", "month", "unique_symbols_month"]
_SHORT = {"second": 1.0, "minute": 60.0}


class LimitRule(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    window: Window
    limit: int = Field(gt=0)


class BudgetState(BaseModel):
    """Persistent counters of the long windows, keyed by calendar period."""

    counts: dict[str, int] = Field(default_factory=dict)  # "hour:2026-11-12T13" -> n
    symbols: dict[str, list[str]] = Field(default_factory=dict)  # "2026-11" -> symbols


class RateLimiter:
    def __init__(
        self,
        provider: str,
        rules: list[LimitRule],
        *,
        reset_tz: str = "America/New_York",
        safety_margin: float = 0.10,
        state: BudgetState | None = None,
        clock: Callable[[], datetime] | None = None,
        sleeper: Callable[[float], None] | None = None,
    ) -> None:
        if not 0 <= safety_margin < 1:
            raise ValueError("safety_margin must be in [0, 1)")
        self.provider = provider
        self.tz = ZoneInfo(reset_tz)
        self.state = state or BudgetState()
        self._clock = clock or (lambda: datetime.now(UTC))
        self._sleep = sleeper or _real_sleep
        self._limits: dict[Window, int] = {}
        for r in rules:
            limit = r.limit if r.window in _SHORT else math.floor(r.limit * (1 - safety_margin))
            self._limits[r.window] = max(limit, 1)
        self._recent: dict[Window, deque[float]] = {w: deque() for w in self._limits if w in _SHORT}

    # ----------------------------------------------------------------- keys
    def _period_keys(self, now: datetime) -> dict[Window, str]:
        local = now.astimezone(self.tz)
        return {
            "hour": "hour:" + local.strftime("%Y-%m-%dT%H"),
            "day": "day:" + local.strftime("%Y-%m-%d"),
            "month": "month:" + local.strftime("%Y-%m"),
            "unique_symbols_month": local.strftime("%Y-%m"),
        }

    def remaining(self, window: Window) -> int | None:
        """Calls left in the current long window (after the safety margin)."""
        if window not in self._limits:
            return None
        key = self._period_keys(self._clock())[window]
        if window == "unique_symbols_month":
            return self._limits[window] - len(self.state.symbols.get(key, []))
        return self._limits[window] - self.state.counts.get(key, 0)

    # ----------------------------------------------------------------- acquire
    def acquire(self, symbol: str | None = None) -> None:
        """Take one call slot (and a symbol slot if ``symbol`` is new this month)."""
        now = self._clock()
        keys = self._period_keys(now)
        for w in ("hour", "day", "month"):
            if w in self._limits and self.state.counts.get(keys[w], 0) >= self._limits[w]:
                raise BudgetExhaustedError(f"{self.provider}: {w} budget exhausted")
        new_symbol = False
        if symbol is not None and "unique_symbols_month" in self._limits:
            seen = self.state.symbols.get(keys["unique_symbols_month"], [])
            new_symbol = symbol.upper() not in seen
            if new_symbol and len(seen) >= self._limits["unique_symbols_month"]:
                raise BudgetExhaustedError(
                    f"{self.provider}: monthly unique-symbol budget exhausted"
                )
        self._wait_short_windows()
        # commit
        for w in ("hour", "day", "month"):
            if w in self._limits:
                self.state.counts[keys[w]] = self.state.counts.get(keys[w], 0) + 1
        if new_symbol and symbol is not None:
            self.state.symbols.setdefault(keys["unique_symbols_month"], []).append(symbol.upper())
        self._prune(keys)

    def _wait_short_windows(self) -> None:
        for w, q in self._recent.items():
            span, limit = _SHORT[w], self._limits[w]
            t = self._clock().timestamp()
            while q and t - q[0] >= span:
                q.popleft()
            if len(q) >= limit:
                self._sleep(span - (t - q[0]) + 0.01)
                q.popleft()
        t = self._clock().timestamp()
        for q in self._recent.values():
            q.append(t)

    def _prune(self, keys: dict[Window, str]) -> None:
        """Drop counters of past periods so the persisted state stays small."""
        current = {keys["hour"], keys["day"], keys["month"]}
        self.state.counts = {k: v for k, v in self.state.counts.items() if k in current}
        self.state.symbols = {
            k: v for k, v in self.state.symbols.items() if k == keys["unique_symbols_month"]
        }


def load_state(path: Path) -> BudgetState:
    if not path.exists():
        return BudgetState()
    return BudgetState.model_validate(json.loads(path.read_text(encoding="utf-8")))


def save_state(state: BudgetState, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(state.model_dump_json(indent=1), encoding="utf-8")
    tmp.replace(path)


def _real_sleep(seconds: float) -> None:
    import time

    time.sleep(max(seconds, 0.0))
