"""On-demand day view (ADR-0016). Pure helpers.

The owner presses «Calcular vista del día» in the web: a row goes to
``day_view_requests`` (at most one per day). A task of the owner's Windows user polls it,
runs the same weekly code (`compute_week`) with the last close and stores the cross section
in ``day_view``. It never writes signals, events, the watch list or ``scores_weekly``: the
strategy stays weekly and the day view is information only.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from radar.context import STAGES

DAY_VIEW_COLUMNS = ("as_of", "symbol", "eligible", "conv_rank", "fund_rank", "mom_rank",
                    "funnel", "context")  # fmt: skip


def next_request(rows: Sequence[Mapping[str, Any]]) -> Mapping[str, Any] | None:
    """Oldest pending request, or None."""
    pend = [r for r in rows if r.get("status") == "pending"]
    return min(pend, key=lambda r: str(r.get("requested_at") or "")) if pend else None


def day_view_rows(
    cross_section: Sequence[Mapping[str, Any]], computed_at: str, request_id: str | None
) -> list[dict[str, Any]]:
    """``scores_weekly``-shaped rows reduced to the ``day_view`` columns, plus the close."""
    out: list[dict[str, Any]] = []
    for r in cross_section:
        row = {k: r.get(k) for k in DAY_VIEW_COLUMNS}
        raw = r.get("raw") or {}
        row["close"] = raw.get("close") if isinstance(raw, Mapping) else None
        row["computed_at"] = computed_at
        row["request_id"] = request_id
        out.append(row)
    return out


def summary(t: str, rows: Sequence[Mapping[str, Any]]) -> str:
    """Telegram / request message: the funnel and who passes every layer today."""
    reached = dict.fromkeys(STAGES, 0)
    passing: list[str] = []
    one_away: list[str] = []
    for r in rows:
        f = r.get("funnel") or {}
        st = f.get("stage")
        if st not in STAGES:
            continue
        for s in STAGES[: STAGES.index(st) + 1]:
            reached[s] += 1
        if st == "S":
            passing.append(str(r["symbol"]))
        elif st in ("C", "P") and len(f.get("failed") or []) == 1:
            one_away.append(f"{r['symbol']} ({f['failed'][0]})")
    lines = [
        f"Radar S&P 500 · vista del día {t} (informativa: NO genera señales)",
        f"Embudo: {reached['G']} miembros → {reached['C']} elegibles → {reached['P']} con C1-C4"
        f" → {reached['V']} con setup → {reached['S']} sin veto",
        "Pasan todas las capas hoy: " + (", ".join(sorted(passing)) or "ninguna"),
    ]
    if one_away:
        lines.append(f"A una sola regla ({len(one_away)}): " + ", ".join(sorted(one_away)[:15]))
    lines.append("Las señales solo salen del semanal del sábado. Detalle en /dia.")
    return "\n".join(lines)
