"""Telegram texts (SPEC §4.2 step 14, §4.3 point 3). Pure; Spanish, plain text."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any

from radar.ledger.state import Earnings, Event

EVENT_ES = {
    "TRIGGERED": "orden ejecutada: coloca hoy el stop GTC (K4)",
    "INVALIDATED": "orden invalidada (cierre bajo el stop inicial): cancélala",
    "EXPIRED": "orden expirada sin activarse",
    "GAPPED_OVER": "orden activada pero el precio saltó el límite: no se ejecutó",
    "BE": "breakeven alcanzado",
    "STOP_RAISED": "sube el stop en el broker",
    "STOPPED": "stop tocado",
    "EARNINGS_REDUCE": "venta de la mitad por resultados (X4)",
    "CLOSED": "posición cerrada",
}
EXIT_ES = {
    "FUND_EXIT": "deterioro fundamental (X5)",
    "CONVICTION_EXIT": "pérdida de convicción (X6)",
    "TREND_EXIT": "pérdida de tendencia (X7)",
    "TIME_EXIT": "salida por tiempo (X8)",
}


def _px(x: float | None) -> str:
    return "—" if x is None else f"{x:,.2f}"


def weekly_summary(
    t: date,
    regime_state: str,
    max_new: int,
    eligible: int,
    signals: Sequence[dict[str, Any]],
    watchlist: int,
    exits: Sequence[tuple[str, Event]],
    dq_line: str,
) -> str:
    act = [s for s in signals if s.get("blocked_by") is None]
    sh = [s for s in signals if s.get("blocked_by") is not None]
    out = [
        f"Radar S&P 500 · semana {t.isoformat()}",
        f"Régimen {regime_state} (máx. {max_new} entradas) · elegibles {eligible}",
        "",
    ]
    if act:
        out.append(f"Señales ({len(act)}): stop-limit de compra válida hasta el viernes")
        for s in act:
            n = s.get("theo_shares")
            out.append(f"• {s['symbol']}: activación {_px(s['trigger_price'])}, límite "
                       f"{_px(s['limit_price'])}, stop {_px(s['stop0'])}"
                       + (f", {n} acciones" if n else ""))  # fmt: skip
    else:
        out.append("Sin señales esta semana.")
    if sh:
        out.append("Sombras: " + ", ".join(f"{s['symbol']} ({s['blocked_by']})" for s in sh))
    if exits:
        out.append("")
        out.append("Ventas en la apertura del lunes:")
        for sym, e in exits:
            out.append(f"• {sym}: {EXIT_ES.get(e.type, e.type)}")
    out += ["", f"Vigilancia: {watchlist} empresas", dq_line]
    return "\n".join(out)


def daily_alerts(
    events: Sequence[tuple[str, Event]],
    x4: Sequence[tuple[str, Earnings]],
    earnings_soon: Sequence[tuple[str, date]],
    invalidators: Mapping[str, Sequence[str]] | None = None,
) -> str | None:
    lines: list[str] = []
    for sym, e in events:
        txt = EVENT_ES.get(e.type)
        if txt is None:
            continue
        price = f" a {_px(e.price)}" if e.price is not None else ""
        if e.type == "CLOSED" and e.detail.get("rule") in EXIT_ES:
            txt = f"posición cerrada: {EXIT_ES[e.detail['rule']]}"
        lines.append(f"• {sym} {e.day.isoformat()}: {txt}{price}")
    for sym, er in x4:
        lines.append(f"• {sym}: venta de la mitad mañana en la apertura (resultados el "
                     f"{er.report_date.isoformat()}, ganancia < 1R)")  # fmt: skip
    for sym, d in earnings_soon:
        lines.append(f"• {sym}: resultados el {d.isoformat()} (≤ 3 sesiones)")
    # Thesis invalidators of the positions with an earnings notice: re-read them before the report.
    for sym in dict.fromkeys([s for s, _ in x4] + [s for s, _ in earnings_soon]):
        inv = [i for i in (invalidators or {}).get(sym, ()) if i.strip()]
        if inv:
            lines.append(f"  Invalidadores de la tesis de {sym}: " + "; ".join(inv))
    if not lines:
        return None
    return "Radar S&P 500 · avisos\n" + "\n".join(lines)


ITEM_ES = {
    "1.01": "acuerdo material", "1.02": "fin de un acuerdo material",
    "1.03": "quiebra o administración concursal", "2.01": "compra o venta de activos relevante",
    "2.02": "resultados", "2.05": "costes de reestructuración", "2.06": "deterioro de activos",
    "3.01": "aviso de exclusión de cotización", "4.01": "cambio de auditor",
    "4.02": "los estados financieros anteriores dejan de ser fiables",
    "5.01": "cambio de control", "5.02": "cambio de consejeros o directivos",
}  # fmt: skip
TIME_ES = {"bmo": "antes de la apertura", "amc": "tras el cierre", "dmh": "en sesión"}


def _filing_text(f: Mapping[str, Any]) -> str:
    form = str(f.get("form", ""))
    if form.startswith("NT "):
        return f"aviso de presentación tardía del {form[3:]}"
    items = [ITEM_ES[i] for i in str(f.get("items") or "").split(",") if i.strip() in ITEM_ES]
    return "8-K: " + ", ".join(items) if items else form


def context_alerts(
    setup: Sequence[str],
    earnings: Sequence[tuple[str, date, str | None]],
    filings: Sequence[Mapping[str, Any]],
) -> str | None:
    """Context of the day (A2, A3, B1): nothing here is an order or a rule."""
    out: list[str] = []
    for sym, d, tm in earnings:
        when = f" ({TIME_ES[tm]})" if tm in TIME_ES else ""
        out.append(f"• {sym}: resultados el {d.isoformat()}{when}")
    for f in filings:
        day = str(f.get("filed_at") or "")[:10]
        out.append(f"• {f['symbol']}: {_filing_text(f)} ({day}) {f.get('url', '')}".rstrip())
    if setup:
        out.append(
            "• Cumplen hoy C4 y P1-P4 (vigilancia): " + ", ".join(setup) + ". Solo informativo: "
            "la señal, si la hay, sale en la revisión del viernes."
        )
    if not out:
        return None
    return "Radar S&P 500 · contexto\n" + "\n".join(out)


SEVERITY_ES = {"high": "alta", "medium": "media", "low": "baja"}


def review_summary(rows: Sequence[Mapping[str, Any]]) -> str:
    """Devil's-advocate review of the new signals (ADR-0016): informative only (O4)."""
    out = ["Radar S&P 500 · revisión crítica de las señales nuevas",
           "(abogado del diablo con IA; solo informativa: la señal no cambia)", ""]  # fmt: skip
    for r in rows:
        rev = r.get("review")
        if not rev:
            out.append(f"• {r['symbol']}: revisión fallida ({str(r.get('error') or '?')[:120]})")
            continue
        objs = list(rev.get("objections") or [])
        n = {k: sum(o.get("severity") == k for o in objs) for k in ("high", "medium")}
        counts = [f"{v} {SEVERITY_ES[k]}" for k, v in n.items() if v]
        if rev.get("no_material_objection") or not objs:
            out.append(f"• {r['symbol']}: sin objeciones materiales. {rev.get('strongest', '')}")
        else:
            head = f"objeciones {', '.join(counts)}" if counts else "objeciones menores"
            out.append(f"• {r['symbol']}: {head}. Principal: {rev.get('strongest', '')}")
        checks = list(rev.get("checks_before_executing") or [])[:3]
        if checks:
            out.append("  Comprobar: " + "; ".join(checks))
    out += ["", "Si decides no ejecutar, anota el motivo en el diario (O4). Detalle en /ticker."]
    return "\n".join(out)
