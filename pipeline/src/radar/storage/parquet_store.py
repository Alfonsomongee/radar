"""Local data directory mirrored to Supabase Storage (DATA §3).

Paths are relative (``normalized/tiingo/AAPL.parquet``, ``state/tiingo_backfill.json``).
Writes go to the local directory and, when a remote is configured, to Storage too.
Reads prefer the local copy and fall back to the remote (caching it locally).
"""

from __future__ import annotations

import io
from pathlib import Path

import pandas as pd

from radar.storage.supabase_store import RemoteStore


class DataStore:
    def __init__(self, root: Path, remote: RemoteStore | None = None) -> None:
        self.root = root
        self.remote = remote

    def _local(self, rel: str) -> Path:
        p = (self.root / rel).resolve()
        if self.root.resolve() not in p.parents:
            raise ValueError(f"path escapes the data root: {rel}")
        return p

    def write_bytes(self, rel: str, data: bytes) -> None:
        p = self._local(rel)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_bytes(data)
        tmp.replace(p)
        if self.remote is not None:
            self.remote.upload(rel, data)

    def read_bytes(self, rel: str, *, fresh: bool = False) -> bytes | None:
        """Local copy first; ``fresh`` reads the remote copy first (mutable files such as
        the backfill state, which other machines update)."""
        p = self._local(rel)
        if p.exists() and not (fresh and self.remote is not None):
            return p.read_bytes()
        if self.remote is None:
            return None
        data = self.remote.download(rel)
        if data is not None:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
        return data

    def write_parquet(self, rel: str, df: pd.DataFrame) -> None:
        buf = io.BytesIO()
        df.to_parquet(buf, index=False)
        self.write_bytes(rel, buf.getvalue())

    def read_parquet(self, rel: str) -> pd.DataFrame | None:
        data = self.read_bytes(rel)
        return None if data is None else pd.read_parquet(io.BytesIO(data))
