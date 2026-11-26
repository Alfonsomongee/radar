"""Supabase Storage client for the private ``radar-data`` bucket (DATA §3)."""

from __future__ import annotations

from typing import Any, Protocol

from radar.providers.base import ProviderError


class RemoteStore(Protocol):
    def upload(self, path: str, data: bytes) -> None: ...
    def download(self, path: str) -> bytes | None: ...


class SupabaseStorage:
    def __init__(self, url: str, service_key: str, bucket: str) -> None:
        from supabase import create_client

        self._client: Any = create_client(url, service_key)
        self.bucket = bucket

    def ensure_bucket(self) -> None:
        names = [b.name for b in self._client.storage.list_buckets()]
        if self.bucket not in names:
            self._client.storage.create_bucket(self.bucket, options={"public": False})

    def upload(self, path: str, data: bytes) -> None:
        try:
            self._client.storage.from_(self.bucket).upload(
                path,
                data,
                file_options={"upsert": "true", "content-type": "application/octet-stream"},
            )
        except Exception as exc:  # storage3 raises its own error types
            raise ProviderError(f"storage upload {path}: {type(exc).__name__}") from None

    def download(self, path: str) -> bytes | None:
        try:
            return bytes(self._client.storage.from_(self.bucket).download(path))
        except Exception as exc:
            if "not found" in str(exc).lower() or "404" in str(exc):
                return None
            raise ProviderError(f"storage download {path}: {type(exc).__name__}") from None
