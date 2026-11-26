import type { Bar } from "../types";
import { ok, type Series } from "./core";

// Anchored VWAP (block B of ADR-0018). Display only.

export type Avwap = { anchorIndex: number; vwap: Series; upper1: Series; lower1: Series; upper2: Series; lower2: Series };

/** Index of the first bar at or after the anchor time, or null when the anchor is after the last bar (or there are no bars). */
export function anchorIndexFor(bars: Bar[], anchorT: number): number | null {
  if (!bars.length || !Number.isFinite(anchorT) || anchorT > (bars[bars.length - 1] as Bar).t) return null;
  const i = bars.findIndex((b) => b.t >= anchorT);
  return i === -1 ? null : i;
}

/** VWAP of typical price (high + low + close) / 3 weighted by volume, accumulated from `anchorIndex`, with +/-1 and +/-2 volume-weighted standard
 * deviation bands (incremental weighted variance: stable for long accumulations). Null before the anchor and while the accumulated volume is 0;
 * a bar with non-finite data is skipped (null there, accumulation unchanged). */
export function anchoredVwap(bars: Bar[], anchorIndex: number): Avwap {
  const n = bars.length;
  const mk = (): Series => Array(n).fill(null);
  const out: Avwap = { anchorIndex, vwap: mk(), upper1: mk(), lower1: mk(), upper2: mk(), lower2: mk() };
  let w = 0;
  let mean = 0;
  let m2 = 0;
  for (let i = Math.max(0, anchorIndex); i < n; i++) {
    const b = bars[i] as Bar;
    if (!ok(b.h) || !ok(b.l) || !ok(b.c) || !ok(b.v) || b.v < 0) continue;
    const p = (b.h + b.l + b.c) / 3;
    if (b.v > 0) {
      w += b.v;
      const d = p - mean;
      mean += (b.v / w) * d;
      m2 += b.v * d * (p - mean);
    }
    if (w === 0) continue;
    const sd = Math.sqrt(Math.max(0, m2 / w));
    out.vwap[i] = mean;
    out.upper1[i] = mean + sd;
    out.lower1[i] = mean - sd;
    out.upper2[i] = mean + 2 * sd;
    out.lower2[i] = mean - 2 * sd;
  }
  return out;
}
