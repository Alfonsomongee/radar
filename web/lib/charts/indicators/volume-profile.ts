import type { Bar } from "../types";
import { ok } from "./core";

// Volume Profile (block B of ADR-0018). Display only: one pure function used for the Visible Range (recomputed while panning/zooming) and for a Fixed Range.

export type ProfileRow = { lo: number; hi: number; volume: number; node: "hvn" | "lvn" | null; inValueArea: boolean };
export type VolumeProfile = {
  rows: ProfileRow[];
  /** Price (middle of the row) with the most volume. */
  poc: number;
  pocIndex: number;
  /** Value Area High / Low: top of the highest and bottom of the lowest row of the value area. */
  vah: number;
  val: number;
  total: number;
  maxVolume: number;
  fromIndex: number;
  toIndex: number;
};

export const VALUE_AREA_PCT = 0.7;
export const HVN_MIN_SHARE = 0.6; // a high-volume node is a local peak with at least 60 % of the POC volume
export const LVN_MAX_SHARE = 0.35; // a low-volume node is a local valley with at most 35 % of the POC volume

/** Volume Profile of the bars `fromIndex..toIndex` (inclusive) in `rows` equal price rows between their lowest low and highest high.
 * - Each bar's volume is spread uniformly over the rows its [low, high] range overlaps (a flat bar goes to the row containing its price).
 * - POC = the row with the most volume (the lowest one on ties).
 * - Value Area (70 % of the volume): from the POC, repeatedly add the neighbouring row with more volume (the other side when one side is exhausted)
 *   until it holds at least 70 %; VAH/VAL are the top/bottom of that area.
 * - Nodes: HVN = local peak (>= its 2 neighbours each side) with >= 60 % of the POC volume; LVN = local valley (a flat valley counts) with higher rows on both sides and <= 35 %.
 * Null when there is no volume or no valid range. */
export function volumeProfile(bars: readonly Bar[], fromIndex: number, toIndex: number, { rows: nRows = 48, valueAreaPct = VALUE_AREA_PCT } = {}): VolumeProfile | null {
  const from = Math.max(0, Math.min(fromIndex, toIndex));
  const to = Math.min(bars.length - 1, Math.max(fromIndex, toIndex));
  const slice = bars.slice(from, to + 1).filter((b) => ok(b.h) && ok(b.l) && ok(b.v) && b.v > 0 && b.h >= b.l);
  if (!slice.length || nRows < 1) return null;
  const min = Math.min(...slice.map((b) => b.l));
  const max = Math.max(...slice.map((b) => b.h));
  const count = max === min ? 1 : nRows;
  const step = max === min ? 0 : (max - min) / count;
  const vol: number[] = Array(count).fill(0);
  for (const b of slice) {
    if (step === 0) {
      vol[0] = (vol[0] as number) + b.v;
    } else if (b.h === b.l) {
      const r = Math.min(count - 1, Math.floor((b.l - min) / step));
      vol[r] = (vol[r] as number) + b.v;
    } else {
      const r0 = Math.min(count - 1, Math.floor((b.l - min) / step));
      const r1 = Math.min(count - 1, Math.floor((b.h - min) / step));
      for (let r = r0; r <= r1; r++) {
        const overlap = Math.min(b.h, min + (r + 1) * step) - Math.max(b.l, min + r * step);
        if (overlap > 0) vol[r] = (vol[r] as number) + (b.v * overlap) / (b.h - b.l);
      }
    }
  }
  const total = vol.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const maxVolume = Math.max(...vol);
  const pocIndex = vol.indexOf(maxVolume);

  let lo = pocIndex;
  let hi = pocIndex;
  let acc = vol[pocIndex] as number;
  while (acc < valueAreaPct * total && (lo > 0 || hi < count - 1)) {
    const up = hi < count - 1 ? (vol[hi + 1] as number) : -1;
    const down = lo > 0 ? (vol[lo - 1] as number) : -1;
    if (up >= down) acc += vol[++hi] as number;
    else acc += vol[--lo] as number;
  }

  const at = (i: number) => (i >= 0 && i < count ? (vol[i] as number) : -Infinity);
  const rowsOut: ProfileRow[] = vol.map((v, i) => {
    const isPeak = v >= at(i - 1) && v >= at(i + 1) && v >= at(i - 2) && v >= at(i + 2) && (v > at(i - 1) || v > at(i + 1));
    const higherLeft = Math.max(...vol.slice(0, i), -Infinity) > v;
    const higherRight = Math.max(...vol.slice(i + 1), -Infinity) > v;
    const isValley = i > 0 && i < count - 1 && v <= at(i - 1) && v <= at(i + 1) && higherLeft && higherRight;
    const node = isPeak && v >= HVN_MIN_SHARE * maxVolume ? "hvn" : isValley && v <= LVN_MAX_SHARE * maxVolume ? "lvn" : null;
    return { lo: min + i * step, hi: min + (i + 1) * step, volume: v, node, inValueArea: i >= lo && i <= hi };
  });
  const pocRow = rowsOut[pocIndex] as ProfileRow;
  return { rows: rowsOut, poc: (pocRow.lo + pocRow.hi) / 2, pocIndex, vah: (rowsOut[hi] as ProfileRow).hi, val: (rowsOut[lo] as ProfileRow).lo, total, maxVolume, fromIndex: from, toIndex: to };
}
