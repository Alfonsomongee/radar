"""Ledger persistence: Supabase Postgres (live) or JSON files in the data store (dry runs,
``--local-only``, tests). Signals and events are insert-only: rows whose key already
exists are skipped, never updated (CLAUDE.md rule 5; the database trigger enforces it)."""

from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Any, Protocol

from radar.storage.parquet_store import DataStore

INSERT_ONLY = {"signals", "signal_events"}


class LedgerStore(Protocol):
    def select(self, table: str) -> list[dict[str, Any]]: ...

    def select_eq(self, table: str, eq: dict[str, Any]) -> list[dict[str, Any]]: ...

    def insert_new(self, table: str, rows: Sequence[dict[str, Any]], key: str) -> int: ...

    def upsert(self, table: str, rows: Sequence[dict[str, Any]], key: str) -> int: ...

    def insert_run(self, row: dict[str, Any]) -> str | None: ...

    def finish_run(self, run_id: str, finished_at: str) -> None: ...


def _json_safe(rows: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    return json.loads(json.dumps(list(rows), default=str))


def _match(rows: list[dict[str, Any]], eq: dict[str, Any]) -> list[dict[str, Any]]:
    return [r for r in rows if all(str(r.get(k)) == str(v) for k, v in eq.items())]


class SupabaseLedger:
    def __init__(self, url: str, service_key: str) -> None:
        from supabase import create_client

        self._c: Any = create_client(url, service_key)

    def select(self, table: str) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        step = 1000
        while True:
            res = self._c.table(table).select("*").range(len(out), len(out) + step - 1).execute()
            out += res.data
            if len(res.data) < step:
                return out

    def select_eq(self, table: str, eq: dict[str, Any]) -> list[dict[str, Any]]:
        """Rows whose columns equal ``eq`` (filtered in Postgres: small reads of big tables)."""
        out: list[dict[str, Any]] = []
        step = 1000
        while True:
            q = self._c.table(table).select("*")
            for k, v in eq.items():
                q = q.eq(k, v)
            res = q.range(len(out), len(out) + step - 1).execute()
            out += res.data
            if len(res.data) < step:
                return out

    def insert_new(self, table: str, rows: Sequence[dict[str, Any]], key: str) -> int:
        if not rows:
            return 0
        self._c.table(table).upsert(_json_safe(rows), on_conflict=key,
                                    ignore_duplicates=True).execute()  # fmt: skip
        return len(rows)

    def upsert(self, table: str, rows: Sequence[dict[str, Any]], key: str) -> int:
        if table in INSERT_ONLY:
            raise ValueError(f"{table} is insert-only")
        for i in range(0, len(rows), 1000):
            self._c.table(table).upsert(_json_safe(rows[i : i + 1000]), on_conflict=key).execute()
        return len(rows)

    def insert_run(self, row: dict[str, Any]) -> str | None:
        res = self._c.table("runs").insert(_json_safe([row])[0]).execute()
        return str(res.data[0]["id"])

    def finish_run(self, run_id: str, finished_at: str) -> None:
        # runs is a trace table (not the signal ledger): closing the row is allowed.
        self._c.table("runs").update({"finished_at": finished_at}).eq("id", run_id).execute()


class MemoryLedger:
    """In-memory ledger with the semantics of :class:`LocalLedger` (backtest: the weekly and
    daily jobs run on it exactly as in live, without touching disk or Postgres)."""

    def __init__(self) -> None:
        self.tables: dict[str, dict[tuple[Any, ...], dict[str, Any]]] = {}

    def select(self, table: str) -> list[dict[str, Any]]:
        return [dict(r) for r in self.tables.get(table, {}).values()]

    def select_eq(self, table: str, eq: dict[str, Any]) -> list[dict[str, Any]]:
        return _match(self.select(table), eq)

    def _merge(self, table: str, rows: Sequence[dict[str, Any]], key: str, replace: bool) -> int:
        cols = key.split(",")
        cur = self.tables.setdefault(table, {})
        n = 0
        for r in _json_safe(rows):
            k = tuple(r[c] for c in cols)
            if k in cur and not replace:
                continue
            cur[k] = r
            n += 1
        return n

    def insert_new(self, table: str, rows: Sequence[dict[str, Any]], key: str) -> int:
        return self._merge(table, rows, key, replace=False)

    def upsert(self, table: str, rows: Sequence[dict[str, Any]], key: str) -> int:
        if table in INSERT_ONLY:
            raise ValueError(f"{table} is insert-only")
        return self._merge(table, rows, key, replace=True)

    def insert_run(self, row: dict[str, Any]) -> str | None:
        return None

    def finish_run(self, run_id: str, finished_at: str) -> None:
        return None


class LocalLedger:
    """``ledger/{table}.json`` in the data store, keyed like the Postgres tables."""

    def __init__(self, store: DataStore) -> None:
        self.store = store

    def _path(self, table: str) -> str:
        return f"ledger/{table}.json"

    def select(self, table: str) -> list[dict[str, Any]]:
        raw = self.store.read_bytes(self._path(table))
        return list(json.loads(raw)) if raw else []

    def select_eq(self, table: str, eq: dict[str, Any]) -> list[dict[str, Any]]:
        return _match(self.select(table), eq)

    def _write(self, table: str, rows: list[dict[str, Any]]) -> None:
        self.store.write_bytes(self._path(table), json.dumps(rows, indent=0).encode())

    def _merge(self, table: str, rows: Sequence[dict[str, Any]], key: str, replace: bool) -> int:
        cols = key.split(",")
        cur = {tuple(r[c] for c in cols): r for r in self.select(table)}
        n = 0
        for r in _json_safe(rows):
            k = tuple(r[c] for c in cols)
            if k in cur and not replace:
                continue
            cur[k] = r
            n += 1
        self._write(table, list(cur.values()))
        return n

    def insert_new(self, table: str, rows: Sequence[dict[str, Any]], key: str) -> int:
        return self._merge(table, rows, key, replace=False)

    def upsert(self, table: str, rows: Sequence[dict[str, Any]], key: str) -> int:
        if table in INSERT_ONLY:
            raise ValueError(f"{table} is insert-only")
        return self._merge(table, rows, key, replace=True)

    def insert_run(self, row: dict[str, Any]) -> str | None:
        return None

    def finish_run(self, run_id: str, finished_at: str) -> None:
        return None
