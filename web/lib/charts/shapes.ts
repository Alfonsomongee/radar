import type { IndicatorId } from "./chart-state";
import { openFvgs, recentOrderBlocks, type SmcAnalysis } from "./indicators/smc";
import type { Bar } from "./types";

// Shapes the SMC primitive draws (time/price boxes and horizontal lines), built from the pure analysis. Each layer has its own toggle and a cap, so the chart
// is never saturated. `t1: null` = extends to the right edge (open gap, unmitigated block, current level).

export type Shape =
  | { kind: "box"; t0: number; t1: number | null; top: number; bottom: number; fill: string; stroke?: string; label?: string; labelColor?: string }
  | { kind: "line"; t0: number; t1: number | null; price: number; color: string; dash?: number[]; width?: number; label?: string };

export const SMC_CAPS = { structure: 8, fvg: 6, orderBlocksPerSide: 2, sweeps: 6 } as const;
const GREEN = "#22c55e";
const RED = "#ef4444";
const fmt = (x: number) => x.toLocaleString("es-ES", { maximumFractionDigits: 2 });

export function smcShapes(view: Bar[], smc: SmcAnalysis | null, active: ReadonlySet<IndicatorId>): Shape[] {
  if (!smc || !view.length) return [];
  const t = (i: number) => (view[i] as Bar).t;
  const out: Shape[] = [];
  if (active.has("smc_bos")) {
    for (const e of smc.structure.slice(-SMC_CAPS.structure)) out.push({ kind: "line", t0: t(e.swingIndex), t1: t(e.index), price: e.level, color: e.dir === "bull" ? GREEN : RED, dash: [4, 3], label: e.type });
  }
  if (active.has("smc_strong")) {
    const { top, bottom } = smc.levels;
    if (top) out.push({ kind: "line", t0: t(top.index), t1: null, price: top.price, color: top.label.startsWith("Strong") ? RED : "#a78bfa", width: 1, label: `${top.label} ${fmt(top.price)}` });
    if (bottom) out.push({ kind: "line", t0: t(bottom.index), t1: null, price: bottom.price, color: bottom.label.startsWith("Strong") ? GREEN : "#a78bfa", width: 1, label: `${bottom.label} ${fmt(bottom.price)}` });
  }
  if (active.has("smc_fvg")) {
    for (const g of openFvgs(smc, SMC_CAPS.fvg)) out.push({ kind: "box", t0: t(g.startIndex), t1: null, top: g.top, bottom: g.bottom, fill: g.dir === "bull" ? "rgba(34,197,94,0.14)" : "rgba(239,68,68,0.14)", label: "FVG", labelColor: g.dir === "bull" ? GREEN : RED });
  }
  if (active.has("smc_ob")) {
    for (const o of recentOrderBlocks(smc, SMC_CAPS.orderBlocksPerSide)) {
      const c = o.dir === "bull" ? "59,130,246" : "249,115,22";
      out.push({ kind: "box", t0: t(o.index), t1: null, top: o.top, bottom: o.bottom, fill: `rgba(${c},0.18)`, stroke: `rgba(${c},0.6)`, label: o.dir === "bull" ? "OB +" : "OB −" });
    }
  }
  if (active.has("smc_sweep")) {
    for (const s of smc.sweeps.slice(-SMC_CAPS.sweeps)) out.push({ kind: "box", t0: t(s.pivotIndex), t1: t(s.index), top: Math.max(s.level, s.extreme), bottom: Math.min(s.level, s.extreme), fill: "rgba(245,158,11,0.25)", stroke: "rgba(245,158,11,0.8)", label: "Sweep" });
  }
  return out;
}
