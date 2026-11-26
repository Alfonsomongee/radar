"""One client for any OpenAI-compatible chat completions API (SPEC §7, ADR-0002 §2.6).
Provider, URL, key and model come from the environment; no model name lives in code.

``FallbackClient`` chains a free primary (Gemini) with a paid backup (DeepSeek): the backup
is used ONLY when the primary stays overloaded (persistent 5xx). A 429 is never retried and
never falls back (it counts as the cap being reached)."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from decimal import Decimal
from typing import Any, Protocol

import httpx

from radar.llm.pricing import Budget, Price, request_cost


class LlmError(Exception):
    pass


class LlmRateLimited(LlmError):
    """HTTP 429: counts as the cap being reached (SPEC §7); never retried in a loop."""


class LlmOverloaded(LlmError):
    """HTTP 5xx that persisted after the backoff (provider saturated)."""


@dataclass(frozen=True)
class Completion:
    content: str
    prompt_tokens: int
    completion_tokens: int
    model: str = ""
    cost_usd: Decimal = Decimal(0)


class Completer(Protocol):
    """What ``analyze`` needs. ``model`` is the PRIMARY model (it is part of the cache key)."""

    model: str

    def complete(self, system: str, user: str) -> Completion: ...


class LlmClient:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        *,
        timeout: float = 300.0,
        client: httpx.Client | None = None,
        backoff: tuple[float, ...] = (10.0, 30.0),
        sleep: Callable[[float], None] = time.sleep,
        price: Price | None = None,
        budget: Budget | None = None,
        max_tokens: int | None = None,
        extra_body: dict[str, Any] | None = None,
    ) -> None:
        self.url = base_url.rstrip("/") + "/chat/completions"
        self.model = model
        self._key = api_key
        self._c = client or httpx.Client(timeout=timeout)
        self._backoff = backoff
        self._sleep = sleep
        self._price = price
        self._budget = budget
        self._max_tokens = max_tokens
        self._extra = extra_body or {}
        if (price is None) != (budget is None) or (price is not None and max_tokens is None):
            raise ValueError("a paid client needs price, budget and max_tokens together")

    def _post(self, body: dict[str, object]) -> httpx.Response:
        """POST with a short backoff on 5xx (provider overloaded). 429 is returned as is."""
        headers = {"Authorization": f"Bearer {self._key}"}
        for wait in (*self._backoff, None):
            try:
                r = self._c.post(self.url, json=body, headers=headers)
            except httpx.TimeoutException:
                raise LlmError("timeout") from None
            except httpx.HTTPError as e:
                raise LlmError(f"network error ({type(e).__name__})") from None
            if r.status_code < 500 or wait is None:
                return r
            self._sleep(wait)
        raise AssertionError("unreachable")

    def complete(self, system: str, user: str) -> Completion:
        body: dict[str, Any] = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "response_format": {"type": "json_object"},
            "temperature": 0.2,
            **self._extra,
        }
        if self._max_tokens is not None:
            body["max_tokens"] = self._max_tokens
        if self._price is not None and self._budget is not None and self._max_tokens is not None:
            self._budget.check(self._price, len(system) + len(user), self._max_tokens)
        r = self._post(body)
        if r.status_code == 429:
            raise LlmRateLimited("HTTP 429")
        if r.status_code != 200:
            msg = f"HTTP {r.status_code}: {r.text[:200].replace(self._key, '***')}"
            raise (LlmOverloaded if r.status_code >= 500 else LlmError)(msg)
        try:
            j = r.json()
            content = j["choices"][0]["message"]["content"] or ""
        except (ValueError, KeyError, IndexError, TypeError):
            raise LlmError("unexpected response shape") from None
        usage = j.get("usage") or {}
        prompt = int(usage.get("prompt_tokens") or 0)
        completion = int(usage.get("completion_tokens") or 0)
        cost = Decimal(0)
        if self._price is not None and self._budget is not None:
            cost = request_cost(self._price, prompt, completion)
            self._budget.add(cost)
        return Completion(content, prompt, completion, self.model, cost)


class FallbackClient:
    """Primary first; the backup only after the primary stays overloaded (persistent 5xx)."""

    def __init__(self, primary: LlmClient, backup: LlmClient) -> None:
        self.primary = primary
        self.backup = backup
        self.model = primary.model  # stable cache key whichever model answered

    def complete(self, system: str, user: str) -> Completion:
        try:
            return self.primary.complete(system, user)
        except LlmOverloaded:
            pass
        c = self.backup.complete(system, user)
        return replace(c, model=self.backup.model)
