"""Trial log for the backtest (VALIDATION §6): **every** run is recorded, failed ones too, so
the Deflated Sharpe Ratio counts the real number of trials. Pure helpers; the CLI writes the row
to ``backtest_trials`` (append-only).
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any, Literal

from radar.backtest.stats import Deflated, Pbo, deflated_sharpe, pbo, sharpe

Period = Literal["development", "validation", "test"]
Status = Literal["ok", "failed"]


def params_hash(params: Mapping[str, Any]) -> str:
    """Stable SHA-256 of the parameters (sorted keys, no spaces): same config, same hash."""
    blob = json.dumps(params, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(blob.encode()).hexdigest()


def trial_row(
    *,
    model: str,
    period: Period,
    start: date,
    end: date,
    params: Mapping[str, Any],
    code_sha: str,
    weekly_returns: Sequence[float] | None,
    metrics: Mapping[str, Any] | None = None,
    status: Status = "ok",
    error: str | None = None,
) -> dict[str, Any]:
    sr = sharpe(weekly_returns) if weekly_returns else None
    return {
        "model": model,
        "period": period,
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "params_hash": params_hash(params),
        "params": dict(params),
        "code_sha": code_sha,
        "status": status,
        "error": error,
        "sharpe_weekly": sr,
        "weekly_returns": list(weekly_returns) if weekly_returns else None,
        "metrics": dict(metrics) if metrics else None,
    }


def selection_report(
    rows: Sequence[Mapping[str, Any]], selected_hash: str, period: Period = "development"
) -> tuple[Deflated | None, Pbo | None]:
    """DSR of the selected configuration against all trials of the same period, and the PBO of
    the trials that share the same weeks (aligned on the shortest series)."""
    same = [r for r in rows if r.get("period") == period and r.get("status") == "ok"]
    sel = next((r for r in same if r.get("params_hash") == selected_hash), None)
    if sel is None or not sel.get("weekly_returns"):
        return None, None
    srs = [float(r["sharpe_weekly"]) for r in same if r.get("sharpe_weekly") is not None]
    dsr = deflated_sharpe([float(x) for x in sel["weekly_returns"]], srs)
    series = [[float(x) for x in r["weekly_returns"]] for r in same if r.get("weekly_returns")]
    if len(series) < 2:
        return dsr, None
    t = min(len(s) for s in series)
    matrix = [[s[-t + i] for s in series] for i in range(t)]
    blocks = 16 if t >= 32 else 8 if t >= 16 else 0
    return dsr, pbo(matrix, blocks) if blocks else None
