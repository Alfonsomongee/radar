"""Spanish markdown summary of a weekly cross-section (dry run / informe semanal)."""

from __future__ import annotations

from collections import Counter

from radar.context import funnel_counts, funnel_stage
from radar.weekly import WeekResult
from radar.weekly_io import WeekInputs

BLOCK_ES = {"quality": "calidad", "value": "valor", "safety": "solidez",
            "momentum": "momentum", "trend": "tendencia"}  # fmt: skip


def _pct(x: float | None) -> str:
    return "N/A" if x is None else f"{100 * x:.0f} %"


def markdown(r: WeekResult, inp: WeekInputs) -> str:
    L: list[str] = [f"# Prueba en seco — semana de {r.t.isoformat()}", ""]
    rg = r.regime
    vr = "N/A" if rg.vix_ratio is None else f"{rg.vix_ratio:.2f}"
    L.append(f"**Régimen:** {rg.state} (SPY > SMA200: {'sí' if rg.r1 else 'no'}, "
             f"Breadth200 {_pct(rg.breadth)}, VIX/VIX3M {vr}; máx. {rg.max_new_per_week} "
             f"entradas nuevas por semana)")  # fmt: skip
    L.append("")
    n = len(r.eligibility)
    L.append(f"**Universo:** {n} miembros actuales · **elegibles: {len(r.eligible)}** "
             "(objetivo 250-330; aviso fuera de 200-380)")  # fmt: skip
    L.append("")
    first_fail: Counter[str] = Counter()
    any_fail: Counter[str] = Counter()
    for e in r.eligibility:
        failed = [k for k, v in e.rules.items() if not v.passed]
        if failed:
            first_fail[failed[0]] += 1
        for k in failed:
            any_fail[k] += 1
    L.append("| Regla | Empresas que no la cumplen | Primera regla que falla |")
    L.append("|---|---|---|")
    for k in ("G1", "G2", "G3", "G4", "G5", "G6", "G7"):
        L.append(f"| {k} | {any_fail[k]} | {first_fail[k]} |")
    L.append("")
    g1_detail: Counter[str] = Counter()
    for e in r.eligibility:
        d = e.rules["G1"].detail
        if d.startswith("fails: "):
            for x in d[7:].split(","):
                g1_detail[x] += 1
    if g1_detail:
        L.append("G1 por motivo: " + ", ".join(f"{k} {v}" for k, v in g1_detail.most_common()))
        L.append("")
    na_g4 = [e.symbol for e in r.eligibility if e.rules["G4"].detail.startswith("N/A")]
    noint = [e.symbol for e in r.eligibility if "no interest data" in e.rules["G4"].detail]
    L.append(f"G4 por la vía «sin datos de intereses» (ADR-0004): {len(noint)} "
             f"({', '.join(sorted(noint)[:20])}) · G4 N/A: {len(na_g4)}")  # fmt: skip
    if "AAPL" in {e.symbol for e in r.eligibility}:
        a = next(e for e in r.eligibility if e.symbol == "AAPL")
        L.append(f"Apple: G4 {'cumple' if a.rules['G4'].passed else 'NO cumple'} "
                 f"({a.rules['G4'].detail}); elegible: {'sí' if a.eligible else 'no'}")  # fmt: skip
    debt_na = [s for s, i in r.inputs.items()
               if i.metrics and i.metrics.get("total_debt") is None]  # fmt: skip
    L.append(f"Deuda N/A: {len(debt_na)} ({', '.join(sorted(debt_na)[:20])})")
    L.append("")
    L.append(f"**Bloques N/A entre los elegibles:** {len(r.na_blocks)} empresas")
    cnt: Counter[str] = Counter(b for bs in r.na_blocks.values() for b in bs)
    for b, c in cnt.most_common():
        syms = sorted(s for s, bs in r.na_blocks.items() if b in bs)
        L.append(f"- {BLOCK_ES.get(b, b)}: {c} ({', '.join(syms[:15])})")
    L.append("")
    vetoes = {c.symbol: c.vetoes for c in r.candidates}
    fc = funnel_counts({e.symbol: funnel_stage(e, r.checks.get(e.symbol), vetoes.get(e.symbol, ()))
                        for e in r.eligibility})  # fmt: skip
    re_, fr = fc["reached"], fc["failed_by_rule"]
    L.append(f"**Embudo:** {re_['G']} miembros → {re_['C']} elegibles → {re_['P']} con C1-C4 → "
             f"{re_['V']} con setup → {re_['S']} sin veto")  # fmt: skip
    c_fail = ", ".join(f"{k} {v}" for k, v in sorted(fr["C"].items())) or "ninguna"
    L.append(f"C que fallan entre los elegibles: {c_fail}")
    L.append("")
    sel_ok = [c for c in r.candidates if all(x.passed for x in c.selection)]
    L.append(f"**Selección C1-C4:** {len(sel_ok)} empresas · **señales: {len(r.signals)}** · "
             f"**en vigilancia: {len(r.watchlist)}**")  # fmt: skip
    vet: Counter[str] = Counter(v for c in r.candidates for v in c.vetoes)
    setup_ok = [c for c in sel_ok if all(x.passed for x in c.setup)]
    L.append(
        f"Setup P1-P4 completo: {len(setup_ok)}; vetos entre ellos: "
        + (", ".join(f"{k} {v}" for k, v in vet.most_common()) or "ninguno")
    )
    pf: Counter[str] = Counter(x.rule for c in sel_ok for x in c.setup if not x.passed)
    L.append(
        "P que fallan en la selección: " + ", ".join(f"{k} {v}" for k, v in sorted(pf.items()))
    )
    L.append("")
    if r.signals:
        L.append("| Señal | ConvRank | Trigger | Límite | Stop | R | R/ATR |")
        L.append("|---|---|---|---|---|---|---|")
        by = {s.symbol: s for s in r.scores}
        for c in r.signals:
            cr = by[c.symbol].conv_rank or 0.0
            ra = (c.r or 0) / (c.atr14 or 1)
            L.append(f"| {c.symbol} | {cr:.0f} | {c.trigger:.2f} | {c.limit:.2f} | "
                     f"{c.stop0:.2f} | {c.r:.2f} | {ra:.2f} |")  # fmt: skip
        L.append("")
    blocked = [c for c in setup_ok if c.vetoes]
    if blocked:
        L.append("Bloqueadas por veto: " + ", ".join(f"{c.symbol} ({'/'.join(c.vetoes)})"
                                                    for c in blocked))  # fmt: skip
        L.append("")
    if r.watchlist:
        L.append("**Vigilancia** (C1-C4 cumplidas, setup incompleto):")
        for c in r.watchlist[:40]:
            L.append(f"- {c.symbol}: " + "; ".join(g.text() for g in c.gaps))
    L.append("")
    L.append(f"Precios: {len(inp.prices)} series · vistas fundamentales: "
             f"{sum(v is not None for v in inp.views.values())} · banderas dq: "
             f"{len(inp.dq_flags)}")  # fmt: skip
    return "\n".join(L)
