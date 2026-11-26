"""Shared HTTP layer for adapters: rate limit, retries, raw archive, secret hygiene.

* every call goes through the provider's ``RateLimiter``;
* 429 and 5xx are retried with exponential backoff (``tenacity``); 401/403 raise
  ``NotEntitledError`` and are never retried;
* the raw response body is saved under ``raw/{provider}/{YYYY-MM-DD}/`` BEFORE any
  normalisation (DATA §2). File names use a hash of the non-secret parameters;
* error messages never contain URLs (they may carry tokens) or secrets.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from tenacity import (
    RetryError,
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from radar.providers.base import NotEntitledError, NotFoundError, ProviderError
from radar.providers.limits import RateLimiter
from radar.storage.supabase_store import RemoteStore


class _Retryable(Exception):
    def __init__(self, status: int) -> None:
        super().__init__(f"HTTP {status}")
        self.status = status


class RawStore:
    """Raw archive ``{root}/{provider}/{day}/``; mirrored to Storage under ``raw/`` (DATA §3)."""

    def __init__(self, root: Path | None, remote: RemoteStore | None = None) -> None:
        self.root = root
        self.remote = remote

    def save(
        self,
        provider: str,
        label: str,
        params: Mapping[str, Any],
        body: bytes,
        ext: str = "json",
    ) -> Path | None:
        if self.root is None:
            return None
        digest = hashlib.sha256(
            json.dumps(params, sort_keys=True, default=str).encode()
        ).hexdigest()
        day = datetime.now(UTC).strftime("%Y-%m-%d")
        path = self.root / provider / day / f"{label}-{digest[:16]}.{ext}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
        if self.remote is not None:
            self.remote.upload(f"raw/{provider}/{day}/{path.name}", body)
        return path


class HttpFetcher:
    def __init__(
        self,
        provider: str,
        limiter: RateLimiter,
        *,
        client: httpx.Client | None = None,
        raw: RawStore | None = None,
        secrets: list[str] | None = None,
        max_attempts: int = 5,
        backoff_max: float = 60.0,
    ) -> None:
        self.provider = provider
        self.limiter = limiter
        self.client = client or httpx.Client(timeout=60.0)
        self.raw = raw or RawStore(None)
        self._secrets = [s for s in (secrets or []) if s]
        self._max_attempts = max_attempts
        self._backoff_max = backoff_max

    def _redact(self, text: str) -> str:
        for s in self._secrets:
            text = text.replace(s, "***")
        return text

    def get_json(
        self,
        url: str,
        *,
        label: str,
        params: Mapping[str, Any] | None = None,
        secret_params: Mapping[str, str] | None = None,
        headers: Mapping[str, str] | None = None,
        symbol: str | None = None,
    ) -> Any:
        """GET ``url`` and return parsed JSON. ``secret_params`` are sent but never stored."""
        body = self.get_bytes(
            url,
            label=label,
            params=params,
            secret_params=secret_params,
            headers=headers,
            symbol=symbol,
        )
        try:
            return json.loads(body)
        except ValueError:
            raise ProviderError(f"{self.provider} {label}: invalid JSON") from None

    def get_bytes(
        self,
        url: str,
        *,
        label: str,
        params: Mapping[str, Any] | None = None,
        secret_params: Mapping[str, str] | None = None,
        headers: Mapping[str, str] | None = None,
        symbol: str | None = None,
        ext: str = "json",
    ) -> bytes:
        """GET ``url`` and return the raw body (saved to the raw archive first)."""
        public = dict(params or {})
        query = {**public, **(secret_params or {})}

        @retry(
            retry=retry_if_exception_type(_Retryable),
            stop=stop_after_attempt(self._max_attempts),
            wait=wait_exponential(multiplier=1, max=self._backoff_max),
            reraise=False,
        )
        def _call() -> httpx.Response:
            self.limiter.acquire(symbol)
            try:
                resp = self.client.get(url, params=query, headers=dict(headers or {}))
            except httpx.HTTPError as exc:
                raise ProviderError(
                    f"{self.provider}: network error ({type(exc).__name__})"
                ) from None
            if resp.status_code == 429 or resp.status_code >= 500:
                raise _Retryable(resp.status_code)
            return resp

        try:
            resp = _call()
        except RetryError as exc:
            last = exc.last_attempt.exception()
            raise ProviderError(
                f"{self.provider} {label}: gave up after retries ({last})"
            ) from None
        if resp.status_code in (401, 403):
            raise NotEntitledError(
                f"{self.provider} {label}: HTTP {resp.status_code}: {self._redact(resp.text[:300])}"
            )
        if resp.status_code == 404:
            raise NotFoundError(f"{self.provider} {label}: HTTP 404")
        if resp.status_code != 200:
            raise ProviderError(
                f"{self.provider} {label}: HTTP {resp.status_code}: {self._redact(resp.text[:300])}"
            )
        self.raw.save(self.provider, label, public, resp.content, ext=ext)
        return resp.content
