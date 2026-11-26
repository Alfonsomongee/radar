"use client";

import { useEffect, useMemo, useState } from "react";
import { type IndicatorId, INDICATOR_CATEGORIES, INDICATOR_LABEL, INDICATOR_NOTE, isAvailable, notApplicable, toggleGroup, toggleIndicator } from "@/lib/charts/chart-state";
import type { Tf } from "@/lib/charts/timeframes";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Searchable catalogue of every indicator and layer (like a chart platform's "Indicators" dialog): pick a category or type to filter, tick to switch on or off.
 * Everything stays freely toggleable at any time; presets only replace the list as a starting point. */
export function IndicatorsDialog({ open, onClose, kind, tf, ind, hasSignals, onChange }: { open: boolean; onClose: () => void; kind: "stock" | "crypto"; tf: Tf; ind: IndicatorId[]; hasSignals: boolean; onChange: (ind: IndicatorId[]) => void }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("all");
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, onClose]);

  const on = useMemo(() => new Set(ind), [ind]);
  const usable = (id: IndicatorId) => isAvailable(id, kind) && (id !== "sig" || hasSignals);
  const labelOf = (id: IndicatorId) => (id === "cvd" && kind === "stock" ? "CVD (Est.)" : INDICATOR_LABEL[id]);
  const needle = fold(q.trim());

  const categories = INDICATOR_CATEGORIES.map((c) => ({ ...c, active: c.groups.flatMap((g) => g.ids).filter((id) => isAvailable(id, kind) && on.has(id)).length }));
  const shown = categories
    .filter((c) => cat === "all" || c.id === cat)
    .map((c) => ({
      ...c,
      groups: c.groups
        .map((g) => ({ ...g, ids: g.ids.filter((id) => isAvailable(id, kind) && (!needle || fold(`${labelOf(id)} ${INDICATOR_NOTE[id] ?? ""} ${g.title}`).includes(needle))) }))
        .filter((g) => g.ids.length > 0),
    }))
    .filter((c) => c.groups.length > 0);
  const total = ind.filter((id) => isAvailable(id, kind)).length;

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-3 pt-[6vh]" onPointerDown={(e) => e.target === e.currentTarget && onClose()} role="presentation">
      <div role="dialog" aria-modal="true" aria-label="Indicadores y capas" className="bg-background flex max-h-[84vh] w-[min(46rem,100%)] flex-col rounded-lg border shadow-xl">
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <h2 className="text-base font-semibold">Indicadores y capas</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="hover:bg-muted ml-auto size-8 rounded text-lg leading-none">
            ×
          </button>
        </div>
        <div className="border-b px-4 py-2">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar: RSI, volatilidad, VWAP, liquidez…"
            aria-label="Buscar indicador"
            className="bg-background focus-visible:ring-ring w-full rounded border px-3 py-1.5 text-sm outline-none focus-visible:ring-2"
          />
        </div>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav className="flex gap-1 overflow-x-auto border-b p-2 sm:w-44 sm:flex-col sm:border-r sm:border-b-0" aria-label="Categorías">
            {[{ id: "all", title: "Todos", active: total }, ...categories.map((c) => ({ id: c.id, title: c.title, active: c.active }))].map((c) => (
              <button key={c.id} type="button" aria-pressed={cat === c.id} onClick={() => setCat(c.id)} className={`flex shrink-0 items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-sm ${cat === c.id ? "bg-muted font-medium" : "hover:bg-muted/60"}`}>
                {c.title}
                {c.active > 0 && <span className="bg-foreground text-background rounded-full px-1.5 text-[11px] leading-5">{c.active}</span>}
              </button>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {shown.length === 0 && <p className="text-muted-foreground p-4 text-center text-sm">Ningún indicador coincide con «{q}».</p>}
            {shown.map((c) => (
              <section key={c.id} className="mb-4 last:mb-0" aria-label={c.title}>
                {cat === "all" && <h3 className="text-muted-foreground mb-1 text-xs font-semibold tracking-wide uppercase">{c.title}</h3>}
                {c.groups.map((g) => (
                  <fieldset key={g.title} className="mb-2">
                    <legend className="flex w-full items-center justify-between py-0.5 text-sm font-medium">
                      {g.title}
                      {g.master && !needle && (
                        <button type="button" onClick={() => onChange(toggleGroup(ind, g.ids, kind))} className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-2">
                          {g.ids.filter((id) => isAvailable(id, kind)).every((id) => on.has(id)) ? "Quitar todo" : "Activar todo"}
                        </button>
                      )}
                    </legend>
                    <ul>
                      {g.ids.map((id) => {
                        const na = notApplicable(id, kind, tf);
                        return (
                          <li key={id}>
                            <label className={`hover:bg-muted/60 flex items-start gap-2.5 rounded px-2 py-1.5 ${usable(id) ? "cursor-pointer" : "opacity-50"}`}>
                              <input type="checkbox" className="mt-0.5" checked={on.has(id)} disabled={!usable(id)} onChange={() => onChange(toggleIndicator(ind, id))} />
                              <span className="min-w-0">
                                <span className="text-sm">{labelOf(id)}</span>
                                {id === "sig" && !hasSignals && <span className="text-muted-foreground block text-xs">Este valor no tiene señales registradas</span>}
                                {INDICATOR_NOTE[id] && <span className="text-muted-foreground block text-xs leading-snug">{INDICATOR_NOTE[id]}</span>}
                                {na && <span className="block text-xs text-amber-600">{on.has(id) ? `Activo, pero no aplica en esta temporalidad: ${na.toLowerCase()}` : na}</span>}
                                {g.title === "SMC Lite" && id === "smc_bos" && <span className="text-muted-foreground block text-xs leading-snug">Pivotes confirmados con k = 5 barras: las etiquetas llegan 5 barras tarde y no se repintan.</span>}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                ))}
              </section>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between border-t px-4 py-2 text-sm">
          <span className="text-muted-foreground">{total} activos</span>
          <div className="flex gap-2">
            <button type="button" onClick={() => onChange([])} disabled={total === 0} className="hover:bg-muted rounded border px-3 py-1 disabled:opacity-40">
              Apagar todos
            </button>
            <button type="button" onClick={onClose} className="bg-foreground text-background rounded px-3 py-1">
              Listo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
