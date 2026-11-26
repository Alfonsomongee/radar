import type { ChartState, IndicatorId } from "./chart-state";
import { type Avwap, anchoredVwap, anchorIndexFor } from "./indicators/avwap";
import { analyzeSmc, type SmcAnalysis } from "./indicators/smc";
import type { Bar } from "./types";

// Canvas layers computed from the bars and the state (block B). Pure.

export type AvwapLine = { anchorT: number; anchorIndex: number; avwap: Avwap };
export type Layers = { avwaps: AvwapLine[]; smc: SmcAnalysis | null; lastAvwap: number | null };

const SMC_IDS: IndicatorId[] = ["smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep"];

/** Anchored VWAP for every anchor that falls inside the data, and the SMC analysis only when one of its layers is on. `lastAvwap` is the most recently
 * anchored line's value on the last bar (the HUD reads it), null when none is anchored or the line has no value yet. */
export function computeLayers(bars: Bar[], s: Pick<ChartState, "av">, active: ReadonlySet<IndicatorId>): Layers {
  const avwaps: AvwapLine[] = [];
  if (active.has("avwap")) {
    for (const t of s.av) {
      const i = anchorIndexFor(bars, t);
      if (i !== null) avwaps.push({ anchorT: t, anchorIndex: i, avwap: anchoredVwap(bars, i) });
    }
  }
  const latest = [...avwaps].sort((a, b) => a.anchorT - b.anchorT).at(-1);
  const v = latest?.avwap.vwap[bars.length - 1];
  return { avwaps, smc: bars.length && SMC_IDS.some((id) => active.has(id)) ? analyzeSmc(bars) : null, lastAvwap: typeof v === "number" ? v : null };
}
