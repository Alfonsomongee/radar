"use client";

import Link from "next/link";
import { useState } from "react";
import type { WatchItem } from "@/lib/charts/categories";
import {
  ALL_INDICATORS,
  ATS_MULTIPLIERS,
  BENCHMARK_OPTIONS,
  type ChartState,
  CVD_RESET_LABEL,
  CVD_RESETS,
  type IndicatorId,
  INDICATOR_LABEL,
  isAvailable,
  notApplicable,
  TF_OPTIONS,
  toggleIndicator,
} from "@/lib/charts/chart-state";
import type { CvdReset } from "@/lib/charts/indicators";
import { applyPreset, type PresetId, presetsFor } from "@/lib/charts/presets";
import { TF_LABEL, type Tf } from "@/lib/charts/timeframes";
import { IndicatorsDialog } from "./indicators-dialog";
import { Menu } from "./menu";
import { SymbolPicker } from "./watchlist";

export type Patch = Partial<ChartState>;
type Props = {
  symbol: string;
  kind: "stock" | "crypto";
  state: ChartState;
  /** `server` = the change needs fresh data from the server (stock timeframe or Pre/Post). */
  onChange: (patch: Patch, opts?: { server?: boolean }) => void;
  hasSignals: boolean;
  watchlist: WatchItem[];
  refresh: { busy: boolean; cooldownLeftSec: number; onManual: () => void; idleReason: string | null; error: string | null };
  fullscreen: { on: boolean; toggle: () => void };
  /** Chart embedded in another page: the symbol is fixed (a link to the full module replaces the symbol picker). */
  embedded?: boolean;
};

const select = "bg-background rounded border px-1.5 py-1 text-sm";
const seg = (on: boolean) => `h-8 rounded px-2.5 text-sm ${on ? "bg-foreground text-background" : "hover:bg-muted"}`;
const row = "flex items-center justify-between gap-3 py-1 text-sm";

/** Single compact top bar of the chart: symbol, timeframes, scale, the indicator catalogue, presets, settings and full screen. Active indicators sit in a thin strip below it. */
export function ChartToolbar({ symbol, kind, state, onChange, hasSignals, watchlist, refresh, fullscreen, embedded = false }: Props) {
  const [dialog, setDialog] = useState(false);
  const active = new Set(state.ind);
  const activeIds = ALL_INDICATORS.filter((id) => active.has(id) && isAvailable(id, kind));
  const labelOf = (id: IndicatorId) => (id === "cvd" && kind === "stock" ? "CVD (Est.)" : INDICATOR_LABEL[id]);
  const preset = (id: PresetId) => {
    const r = applyPreset(id, state, symbol);
    onChange(r.patch, { server: r.server });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5" role="toolbar" aria-label="Barra del gráfico">
        {embedded ? (
          <Link href={`/graficos/${encodeURIComponent(symbol)}`} title="Abrir este valor en el módulo Gráficos, con la lista de seguimiento" className="hover:bg-muted inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-sm font-semibold">
            {symbol}
            <span aria-hidden className="text-muted-foreground text-xs font-normal">
              ↗
            </span>
          </Link>
        ) : (
          <SymbolPicker current={symbol} state={state} items={watchlist} />
        )}
        <span aria-hidden className="bg-border mx-1 h-5 w-px" />
        <div className="flex flex-wrap items-center gap-0.5" role="group" aria-label="Temporalidad">
          {TF_OPTIONS(kind, symbol).map((tf: Tf) => (
            <button key={tf} type="button" aria-pressed={state.tf === tf} onClick={() => onChange({ tf }, { server: kind === "stock" })} className={seg(state.tf === tf)}>
              {TF_LABEL[tf]}
            </button>
          ))}
        </div>
        <span aria-hidden className="bg-border mx-1 h-5 w-px" />
        <div className="flex items-center gap-0.5" role="group" aria-label="Escala de precio">
          {(["lin", "log"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={state.scale === s} onClick={() => onChange({ scale: s })} title={s === "lin" ? "Escala lineal" : "Escala logarítmica"} className={seg(state.scale === s)}>
              {s === "lin" ? "Lineal" : "Log"}
            </button>
          ))}
        </div>
        <span aria-hidden className="bg-border mx-1 h-5 w-px" />
        <button type="button" onClick={() => setDialog(true)} className="hover:bg-muted inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-sm font-medium" title="Buscar y activar indicadores y capas">
          <span aria-hidden>ƒx</span>
          Indicadores
          {activeIds.length > 0 && <span className="bg-foreground text-background rounded-full px-1.5 text-[11px] leading-5">{activeIds.length}</span>}
        </button>
        <Menu label="Preajustes" title="Configuraciones de partida: después puedes activar o desactivar lo que quieras" width="w-80" closeOnPick>
          <ul className="flex flex-col">
            {presetsFor(kind).map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => preset(p.id)} className="hover:bg-muted w-full rounded px-2 py-1.5 text-left">
                  <span className="block text-sm font-medium">{p.label}</span>
                  <span className="text-muted-foreground block text-xs leading-snug">{p.description}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground border-t px-2 pt-1.5 text-[11px]">Solo son un punto de partida: nunca bloquean la selección manual.</p>
        </Menu>
        <Menu label="Ajustes" title="Refresco, horario ampliado, altura de paneles y parámetros de indicadores" width="w-80">
          <div className="flex flex-col divide-y">
            {kind === "stock" && (
              <div className="pb-2">
                <label className={row} title="Incluye premercado (04:00) y posmercado (hasta 20:00 ET). Solo afecta a las temporalidades intradía">
                  <span>Pre/Post-market</span>
                  <input type="checkbox" checked={state.ext} onChange={(e) => onChange({ ext: e.target.checked }, { server: true })} />
                </label>
                <label className={row} title="Solo con la pestaña visible y el mercado de EE. UU. abierto">
                  <span>Refresco automático</span>
                  <select value={state.refresh} onChange={(e) => onChange({ refresh: e.target.value === "manual" ? "manual" : "5min" })} className={select}>
                    <option value="5min">Cada 5 min</option>
                    <option value="manual">Manual</option>
                  </select>
                </label>
                <div className={row}>
                  <span className="text-muted-foreground text-xs">{refresh.idleReason ?? "Actualiza las velas ahora"}</span>
                  <button type="button" onClick={refresh.onManual} disabled={refresh.busy || refresh.cooldownLeftSec > 0} className="hover:bg-muted rounded border px-2 py-1 text-sm disabled:opacity-50" title="Espera de 15 s entre pulsaciones">
                    {refresh.busy ? "Actualizando…" : refresh.cooldownLeftSec > 0 ? `Actualizar (${refresh.cooldownLeftSec} s)` : "Actualizar"}
                  </button>
                </div>
              </div>
            )}
            <div className={kind === "stock" ? "py-2" : "pb-2"}>
              <label className={row} title="Altura de los paneles inferiores">
                <span>Paneles inferiores</span>
                <select value={state.ph} onChange={(e) => onChange({ ph: e.target.value === "n" ? "n" : "c" })} className={select}>
                  <option value="c">Compactos</option>
                  <option value="n">Amplios</option>
                </select>
              </label>
              {active.has("cvd") && (
                <label className={row}>
                  <span>Reinicio del CVD</span>
                  <select value={state.cvd} onChange={(e) => onChange({ cvd: e.target.value as CvdReset })} className={select}>
                    {CVD_RESETS.map((r) => (
                      <option key={r} value={r}>
                        {CVD_RESET_LABEL[r]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {active.has("ats") && (
                <label className={row}>
                  <span>Stop ATR</span>
                  <select value={state.ats} onChange={(e) => onChange({ ats: Number(e.target.value) as ChartState["ats"] })} className={select}>
                    {ATS_MULTIPLIERS.map((m) => (
                      <option key={m} value={m}>
                        {String(m).replace(".", ",")}×
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(active.has("rs") || active.has("bres") || active.has("qsig")) && (
                <label className={row}>
                  <span>Benchmark (RS, momento residual y señal)</span>
                  <select value={state.bench} onChange={(e) => onChange({ bench: e.target.value as ChartState["bench"] })} className={select}>
                    {BENCHMARK_OPTIONS(symbol).map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        </Menu>
        <button type="button" onClick={fullscreen.toggle} aria-pressed={fullscreen.on} title={fullscreen.on ? "Salir de pantalla completa" : "Pantalla completa"} className="hover:bg-muted ml-auto inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-sm">
          <span aria-hidden>⛶</span>
          <span className="hidden sm:inline">{fullscreen.on ? "Salir" : "Pantalla completa"}</span>
        </button>
        {refresh.error && (
          <span role="alert" className="w-full text-xs text-amber-600">
            {refresh.error}
          </span>
        )}
      </div>

      {activeIds.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5" aria-label="Indicadores activos">
          {activeIds.map((id) => {
            const na = notApplicable(id, kind, state.tf);
            return (
              <button key={id} type="button" onClick={() => onChange({ ind: toggleIndicator(state.ind, id) })} title={na ? `No aplica aquí: ${na.toLowerCase()}. Pulsa para apagar` : `Apagar ${INDICATOR_LABEL[id]}`} className={`bg-muted hover:bg-muted/60 inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs ${na ? "opacity-50" : ""}`}>
                {labelOf(id)}
                <span aria-hidden className="text-muted-foreground">
                  ×
                </span>
              </button>
            );
          })}
          <button type="button" onClick={() => onChange({ ind: [] })} className="text-muted-foreground hover:text-foreground shrink-0 px-1 text-xs underline underline-offset-2">
            Apagar todos
          </button>
        </div>
      )}

      <IndicatorsDialog open={dialog} onClose={() => setDialog(false)} kind={kind} tf={state.tf} ind={state.ind} hasSignals={hasSignals} onChange={(ind) => onChange({ ind })} />
    </div>
  );
}
