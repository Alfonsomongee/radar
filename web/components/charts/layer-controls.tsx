"use client";

import { MAX_ANCHORS, type ChartState } from "@/lib/charts/chart-state";
import type { Patch } from "./chart-toolbar";

const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const toT = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000;
const field = "bg-background rounded border px-1.5 py-0.5 text-sm";

/** Controls of the canvas layers that need input: Anchored VWAP (click a candle or pick a date) and the Volume Profile range. Shown only while the layer is on. */
export function LayerControls({
  state,
  avwapOn,
  vpOn,
  anchorMode,
  setAnchorMode,
  labelOf,
  range,
  onChange,
}: {
  state: ChartState;
  avwapOn: boolean;
  vpOn: boolean;
  anchorMode: boolean;
  setAnchorMode: (on: boolean) => void;
  labelOf: (t: number) => string;
  /** First and last bar time of the loaded data. */
  range: { first: number; last: number } | null;
  onChange: (patch: Patch) => void;
}) {
  if (!avwapOn && !vpOn) return null;
  const addAnchor = (t: number) => {
    if (state.av.includes(t) || state.av.length >= MAX_ANCHORS) return;
    onChange({ av: [...state.av, t].sort((a, b) => a - b) });
  };
  const min = range ? iso(range.first) : undefined;
  const max = range ? iso(range.last) : undefined;
  const fr = state.vpr ?? (range ? ([range.last - 90 * 86_400, range.last] as [number, number]) : null);

  return (
    <div className="flex flex-col gap-2 text-sm">
      {avwapOn && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Anchored VWAP</span>
          <button type="button" aria-pressed={anchorMode} onClick={() => setAnchorMode(!anchorMode)} disabled={state.av.length >= MAX_ANCHORS && !anchorMode} className={`rounded border px-2 py-0.5 ${anchorMode ? "bg-foreground text-background" : "hover:bg-muted"} disabled:opacity-50`} title="Activa el modo y pincha una vela para anclar un VWAP en ella">
            {anchorMode ? "Pincha una vela… (cancelar)" : "Anclar en una vela"}
          </button>
          <label className="flex items-center gap-1">
            o por fecha
            <input type="date" min={min} max={max} aria-label="Fecha del ancla" className={field} onChange={(e) => e.target.value && addAnchor(toT(e.target.value))} value="" />
          </label>
          {state.av.map((t) => (
            <span key={t} className="bg-muted inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
              {labelOf(t)}
              <button type="button" onClick={() => onChange({ av: state.av.filter((x) => x !== t) })} aria-label={`Borrar ancla ${labelOf(t)}`} className="text-muted-foreground hover:text-foreground">
                ×
              </button>
            </span>
          ))}
          {state.av.length > 0 && (
            <button type="button" onClick={() => onChange({ av: [] })} className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-2">
              Borrar anclas
            </button>
          )}
          {state.av.length === 0 && <span className="text-muted-foreground text-xs">Sin anclas: el VWAP aparece al anclar. Máximo {MAX_ANCHORS}.</span>}
        </div>
      )}
      {vpOn && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Volume Profile</span>
          <select value={state.vpm} onChange={(e) => onChange({ vpm: e.target.value === "fr" && fr ? "fr" : "vr", ...(e.target.value === "fr" && fr && !state.vpr ? { vpr: fr } : {}) })} className={field} aria-label="Rango del Volume Profile">
            <option value="vr">Rango visible</option>
            <option value="fr">Rango fijo</option>
          </select>
          {state.vpm === "fr" && fr && (
            <>
              <label className="flex items-center gap-1">
                desde
                <input type="date" min={min} max={max} value={iso(fr[0])} onChange={(e) => e.target.value && toT(e.target.value) < fr[1] && onChange({ vpr: [toT(e.target.value), fr[1]] })} className={field} />
              </label>
              <label className="flex items-center gap-1">
                hasta
                <input type="date" min={min} max={max} value={iso(fr[1])} onChange={(e) => e.target.value && toT(e.target.value) > fr[0] && onChange({ vpr: [fr[0], toT(e.target.value)] })} className={field} />
              </label>
            </>
          )}
          <span className="text-muted-foreground text-xs">POC, VAH y VAL con el 70 % del volumen.</span>
        </div>
      )}
    </div>
  );
}
