import type { ChartState, IndicatorId } from "@/lib/charts/chart-state";
import type { Computed } from "@/lib/charts/compute";
import type { RiskHud } from "@/lib/charts/hud";
import type { CvdReset } from "@/lib/charts/indicators";
import type { VolumeProfile } from "@/lib/charts/indicators/volume-profile";
import type { Layers } from "@/lib/charts/layers";
import type { Readout } from "@/lib/charts/readouts";
import type { Benchmark } from "@/lib/charts/symbols";
import type { Tf } from "@/lib/charts/timeframes";
import type { Bar } from "@/lib/charts/types";
import { num } from "@/lib/format";
import type { CaptureLineLabel } from "./primitives/capture-labels";

export type CaptureVisibleRange = { full?: boolean; fromTs?: number; toTs?: number; lastBars?: number };
export type CaptureHudPosition = "top-left" | "bottom-left" | "top-right" | "bottom-right";

export type CaptureConfigInput = {
  tf?: Tf;
  scale?: "lin" | "log";
  ind?: IndicatorId[];
  bench?: Benchmark;
  cvd?: CvdReset;
  ats?: ChartState["ats"];
  av?: number[];
  vpm?: "vr" | "fr";
  vpr?: [number, number] | null;
  ph?: "c" | "n";
  visibleRange?: CaptureVisibleRange | null;
  hudPosition?: CaptureHudPosition;
  rightPadBars?: number;
  candleClosed?: boolean | null;
};

export type CaptureStateInternal = {
  configSeq: number;
  visibleRange: CaptureVisibleRange | null;
  hudPosition: CaptureHudPosition;
  rightPadBars?: number;
  candleClosed: boolean | null;
};

export type CaptureLegendItem = {
  id: string;
  label: string;
  color: string;
  dashed?: boolean;
  detail?: string;
};

export type CaptureVisibleRangeResolved = {
  fromIndex: number;
  toIndex: number;
  fromTs: number;
  toTs: number;
};

export type CaptureStatus = {
  ready: boolean;
  configSeq: number;
  paintedConfigSeq: number;
  renderSeq: number;
  barCount: number;
  tf: Tf;
  scale: "lin" | "log";
  activeInd: IndicatorId[];
  cryptoStatus: string;
  cryptoError: string | null;
  benchLoading: boolean;
  benchError: string | null;
  coinbaseDone: boolean;
  premiumError: string | null;
  vpReady: boolean;
};

export type CaptureExportData = {
  symbol: string;
  tf: Tf;
  scale: "lin" | "log";
  active: IndicatorId[];
  state: ChartState;
  bars: Bar[];
  visibleRange: CaptureVisibleRangeResolved | null;
  computed: Computed;
  layers: Layers;
  hud: RiskHud | null;
  volumeProfile: VolumeProfile | null;
  readouts: Readout[];
  benchError: string | null;
  premiumError: string | null;
};

export type CaptureBridge = {
  applyConfig: (cfg: CaptureConfigInput) => number;
  getStatus: () => CaptureStatus;
  getExportData: () => CaptureExportData | null;
};

declare global {
  interface Window {
    __radarCapture?: CaptureBridge;
  }
}

const MA_COLOR_MAP: Record<"sma20" | "ema21" | "sma30" | "sma50" | "sma200", string> = {
  sma20: "#38bdf8",
  ema21: "#fbbf24",
  sma30: "#c084fc",
  sma50: "#22d3ee",
  sma200: "#fb7185",
};

const AV_COLORS = ["#f59e0b", "#a78bfa", "#22d3ee", "#f472b6", "#84cc16", "#fb7185"] as const;

const fmtVal = (v: number) => num(v, 2);

const lastVal = (s: (number | null)[] | undefined, idx: number): number | null => {
  if (!s || idx < 0 || idx >= s.length) return null;
  const v = s[idx];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

export function computeVisibleLogicalWindow(
  view: Bar[],
  vr: CaptureVisibleRange | null,
  defaultBars: number,
  hasVp: boolean,
  hasOverlayLines: boolean,
  rightPadOverride?: number,
): { fromIndex: number; toIndex: number; logicalFrom: number; logicalTo: number } | null {
  const n = view.length;
  if (!n) return null;
  let toIndex = n - 1;
  if (typeof vr?.toTs === "number") {
    let idx = n - 1;
    while (idx > 0 && (view[idx] as Bar).t > vr.toTs) idx--;
    toIndex = idx;
  }
  let fromIndex = Math.max(0, toIndex - defaultBars + 1);
  if (vr?.full) {
    fromIndex = 0;
  } else if (typeof vr?.fromTs === "number") {
    const found = view.findIndex((b) => b.t >= (vr.fromTs as number));
    fromIndex = found === -1 ? 0 : Math.min(found, toIndex);
  } else if (typeof vr?.lastBars === "number") {
    fromIndex = Math.max(0, toIndex - vr.lastBars + 1);
  }
  const visCount = Math.max(1, toIndex - fromIndex + 1);
  const pad =
    typeof rightPadOverride === "number"
      ? rightPadOverride
      : hasVp
        ? Math.max(14, Math.ceil(visCount * 0.45))
        : hasOverlayLines
          ? Math.max(10, Math.ceil(visCount * 0.13))
          : 4;
  return { fromIndex, toIndex, logicalFrom: fromIndex, logicalTo: toIndex + pad };
}

export function buildCaptureOverlayLabels(
  d: { view: Bar[]; c: Computed; layers: Layers; anchors: number[] },
  active: ReadonlySet<IndicatorId>,
  atsMult: ChartState["ats"],
  pal: { gain: string; loss: string },
): CaptureLineLabel[] {
  const idx = d.view.length - 1;
  if (idx < 0) return [];
  const out: CaptureLineLabel[] = [];

  for (const id of ["sma20", "ema21", "sma30", "sma50", "sma200"] as const) {
    if (!active.has(id)) continue;
    const line = d.c.ribbon?.lines.find((l) => l.id === id);
    const v = lastVal(line?.values, idx);
    if (v !== null) out.push({ price: v, text: `${id === "ema21" ? "EMA 21" : id.toUpperCase()} ${fmtVal(v)}`, color: MA_COLOR_MAP[id] });
  }
  if (active.has("bmsb") && d.c.ribbon?.bmsb) {
    const u = lastVal(d.c.ribbon.bmsb.upper, idx);
    const l = lastVal(d.c.ribbon.bmsb.lower, idx);
    if (u !== null && l !== null) out.push({ price: (u + l) / 2, text: `BMSB ${Math.round(l).toLocaleString("es-ES")}–${Math.round(u).toLocaleString("es-ES")}`, color: "#38bdf8" });
  }
  if (active.has("bb") && d.c.bb) {
    const up = lastVal(d.c.bb.upper, idx);
    const mid = lastVal(d.c.bb.mid, idx);
    const lo = lastVal(d.c.bb.lower, idx);
    if (up !== null) out.push({ price: up, text: `BB+ ${fmtVal(up)}`, color: "#94a3b8" });
    if (mid !== null) out.push({ price: mid, text: `BB (SMA20) ${fmtVal(mid)}`, color: "#cbd5e1" });
    if (lo !== null) out.push({ price: lo, text: `BB− ${fmtVal(lo)}`, color: "#94a3b8" });
  }
  if (active.has("gc") && d.c.gc) {
    const mid = lastVal(d.c.gc.mid, idx);
    const up = lastVal(d.c.gc.upper, idx);
    const lo = lastVal(d.c.gc.lower, idx);
    const col = d.c.gc.dir[idx] === "down" ? pal.loss : pal.gain;
    if (up !== null) out.push({ price: up, text: `G+ ${fmtVal(up)}`, color: "#64748b" });
    if (mid !== null) out.push({ price: mid, text: `Gaussian ${fmtVal(mid)}`, color: col });
    if (lo !== null) out.push({ price: lo, text: `G− ${fmtVal(lo)}`, color: "#64748b" });
  }
  if (active.has("ats") && d.c.ats) {
    const stop = lastVal(d.c.ats.stop, idx);
    const col = d.c.ats.dir[idx] === "down" ? pal.loss : pal.gain;
    if (stop !== null) out.push({ price: stop, text: `Stop ATR ${atsMult}× ${fmtVal(stop)}`, color: col });
  }
  if (active.has("lrb") && d.c.lrb) {
    const mid = lastVal(d.c.lrb.mid, idx);
    const u1 = lastVal(d.c.lrb.bands[0]?.upper, idx);
    const l1 = lastVal(d.c.lrb.bands[0]?.lower, idx);
    const u2 = lastVal(d.c.lrb.bands[1]?.upper, idx);
    const l2 = lastVal(d.c.lrb.bands[1]?.lower, idx);
    if (u2 !== null) out.push({ price: u2, text: `LRB +2σ ${fmtVal(u2)}`, color: "#ef4444" });
    if (u1 !== null) out.push({ price: u1, text: `LRB +1σ ${fmtVal(u1)}`, color: "#f59e0b" });
    if (mid !== null) out.push({ price: mid, text: `Reg. log ${fmtVal(mid)}`, color: "#f59e0b" });
    if (l1 !== null) out.push({ price: l1, text: `LRB −1σ ${fmtVal(l1)}`, color: "#f59e0b" });
    if (l2 !== null) out.push({ price: l2, text: `LRB −2σ ${fmtVal(l2)}`, color: "#22c55e" });
  }
  if (active.has("donch") && d.c.donch) {
    const up = lastVal(d.c.donch.upper, idx);
    const mid = lastVal(d.c.donch.mid, idx);
    const lo = lastVal(d.c.donch.lower, idx);
    if (up !== null) out.push({ price: up, text: `Donchian+ ${fmtVal(up)}`, color: "#4ade80" });
    if (mid !== null) out.push({ price: mid, text: `Donchian· ${fmtVal(mid)}`, color: "#94a3b8" });
    if (lo !== null) out.push({ price: lo, text: `Donchian− ${fmtVal(lo)}`, color: "#f87171" });
  }
  if (active.has("avwap")) {
    d.anchors.forEach((anchorT, k) => {
      const color = AV_COLORS[k % AV_COLORS.length] as string;
      const a = d.layers.avwaps.find((x) => x.anchorT === anchorT)?.avwap;
      const prefix = d.anchors.length > 1 ? `AVWAP${k + 1}` : "AVWAP";
      const v = lastVal(a?.vwap, idx);
      if (v !== null) out.push({ price: v, text: `${prefix} ${fmtVal(v)}`, color });
      if (active.has("avb1")) {
        const u1 = lastVal(a?.upper1, idx);
        const l1 = lastVal(a?.lower1, idx);
        if (u1 !== null) out.push({ price: u1, text: `+1σ ${fmtVal(u1)}`, color });
        if (l1 !== null) out.push({ price: l1, text: `−1σ ${fmtVal(l1)}`, color });
      }
      if (active.has("avb2")) {
        const u2 = lastVal(a?.upper2, idx);
        const l2 = lastVal(a?.lower2, idx);
        if (u2 !== null) out.push({ price: u2, text: `+2σ ${fmtVal(u2)}`, color });
        if (l2 !== null) out.push({ price: l2, text: `−2σ ${fmtVal(l2)}`, color });
      }
    });
  }
  return out;
}

export function buildCaptureLegend(
  d: { view: Bar[]; c: Computed; layers: Layers; anchors: number[]; benchLabel: string },
  active: ReadonlySet<IndicatorId>,
  atsMult: ChartState["ats"],
  pal: { gain: string; loss: string; ink: string },
): CaptureLegendItem[] {
  const idx = d.view.length - 1;
  const items: CaptureLegendItem[] = [];
  for (const id of ["sma20", "ema21", "sma30", "sma50", "sma200"] as const) {
    if (!active.has(id)) continue;
    items.push({ id, label: id === "ema21" ? "EMA 21" : id.toUpperCase(), color: MA_COLOR_MAP[id] });
  }
  if (active.has("bmsb")) items.push({ id: "bmsb", label: "Banda SMA20/EMA21", color: "#38bdf8" });
  if (active.has("bb")) items.push({ id: "bb", label: "Bollinger (20, 2) + SMA20", color: "#94a3b8" });
  if (active.has("gc")) items.push({ id: "gc", label: "Gaussian (144)", color: d.c.gc?.dir[idx] === "down" ? pal.loss : pal.gain });
  if (active.has("ats")) items.push({ id: "ats", label: `Stop ATR (${atsMult}×)`, color: d.c.ats?.dir[idx] === "down" ? pal.loss : pal.gain, dashed: true });
  if (active.has("lrb")) items.push({ id: "lrb", label: "Reg. log (±1σ/±2σ)", color: "#f59e0b" });
  if (active.has("donch")) items.push({ id: "donch", label: `Donchian (${d.c.donch?.n ?? 20})`, color: "#4ade80" });
  if (active.has("avwap")) {
    items.push({
      id: "avwap",
      label: active.has("avb1") || active.has("avb2") ? "AVWAP (±1σ/±2σ)" : "AVWAP",
      color: AV_COLORS[0],
      detail: d.layers.lastAvwap !== null ? fmtVal(d.layers.lastAvwap) : undefined,
    });
  }
  if (active.has("vp")) items.push({ id: "vp", label: "Volume Profile (POC / VAH / VAL)", color: "#f59e0b" });
  if (active.has("smc_bos")) items.push({ id: "smc_bos", label: "BOS / CHoCH", color: "#22c55e", dashed: true });
  if (active.has("smc_strong")) items.push({ id: "smc_strong", label: "Strong / Weak", color: "#a78bfa" });
  if (active.has("smc_fvg")) items.push({ id: "smc_fvg", label: "FVG (sin mitigar)", color: "#22c55e" });
  if (active.has("smc_ob")) items.push({ id: "smc_ob", label: "Order Blocks", color: "#3b82f6" });
  if (active.has("smc_sweep")) items.push({ id: "smc_sweep", label: "Liquidity Sweeps", color: "#f59e0b" });
  if (active.has("rvol")) items.push({ id: "rvol", label: "RVOL (20)", color: "#f59e0b" });
  if (active.has("cvd")) items.push({ id: "cvd", label: d.c.cvd?.estimated ? "CVD (Est.)" : "CVD", color: "#38bdf8" });
  if (active.has("prem")) items.push({ id: "prem", label: "Coinbase Premium %", color: pal.gain });
  if (active.has("rs")) items.push({ id: "rs", label: `RS Mansfield vs ${d.benchLabel}`, color: "#a78bfa" });
  if (active.has("sqz")) items.push({ id: "sqz", label: "Squeeze Momentum", color: "#4ade80" });
  if (active.has("rsi")) items.push({ id: "rsi", label: "RSI (14) + MA / Div.", color: pal.ink });
  if (active.has("atr")) items.push({ id: "atr", label: "ATR (14) $ / %", color: "#22d3ee" });
  if (active.has("volreg")) items.push({ id: "volreg", label: `Vol ${d.c.volreg?.estimator ?? "YZ"} % + pct`, color: "#f59e0b" });
  if (active.has("advol")) items.push({ id: "advol", label: "Vol. anormal η / ILLIQ z", color: "#22d3ee" });
  if (active.has("arm")) items.push({ id: "arm", label: "Spread AR (pb)", color: "#a78bfa" });
  if (active.has("tsmom")) items.push({ id: "tsmom", label: "TSMOM z / peso", color: "#f472b6" });
  if (active.has("shext")) items.push({ id: "shext", label: `Extensión ${d.c.shext?.k ?? ""}b z`, color: pal.gain });
  if (active.has("tail")) items.push({ id: "tail", label: "Tail risk: MAX / DD %", color: "#f59e0b" });
  return items;
}

export const HUD_POS_CLASS: Record<CaptureHudPosition, string> = {
  "top-left": "top-2 left-2",
  "bottom-left": "bottom-8 left-2",
  "top-right": "top-2 right-16",
  "bottom-right": "bottom-8 right-16",
};
