import { medianStep } from "./bar-steps";
import type { Drawing, Projector } from "./drawings";
import { type VolumeProfile, volumeProfile } from "./indicators/volume-profile";
import type { Bar } from "./types";

// Fixed Range Volume Profile of the drawing tools (block E3 of ADR-0018). Pure: which loaded bars fall inside a stored date range, the profile of those bars (the same
// pure function as the Volume Profile layer of block B), and the on-screen geometry for painting and hit-testing. The range is stored as TIMES, never as bar indexes,
// so the profile is recomputed from the bars of whatever timeframe is loaded (1W, 1D, 4H...) every time.
//
// Bar stamping matters: intraday and daily bars are stamped at their START (a bar covers [t, next t)), but the weekly, monthly and quarterly bars of stocks are stamped at the
// date of their LAST session (a bar covers the days after the previous stamp up to and including that date). `endStamped` says which one the loaded bars are.

export type FrvpDrawing = Extract<Drawing, { kind: "frvp" }>;

/** The histogram takes about a third of the block's width (TradingView style). */
export const FRVP_WIDTH_SHARE = 0.33;
export const FRVP_ROWS = 48;
/** Longest span kept from storage (a year): protects the range maths from a corrupted value. */
export const MAX_SPAN = 366 * 86_400;

/** `[min, max]` of two times. */
export const normalizeRange = (a: number, b: number): [number, number] => (a <= b ? [a, b] : [b, a]);

const DAY = 86_400;

/** How far the range reaches beyond its two clicked times, for the bars of the timeframe it is drawn on: a bar stamped at its start covers `step - 1` seconds AFTER its stamp
 * (so the range ends with the last bar's last second); one stamped at its end (the date of its last session) covers that whole day and the `step - 1 day` BEFORE it. That way a
 * range drawn on 1D still covers the whole last day on 4H, and one drawn on 1W covers the whole first week and the whole last session on 1D. */
export function barEdges(bars: readonly Bar[], endStamped: boolean): { pre: number; post: number } {
  const step = medianStep(bars);
  return endStamped ? { pre: Math.min(Math.max(0, step - DAY), MAX_SPAN), post: DAY - 1 } : { pre: 0, post: Math.min(Math.max(0, step - 1), MAX_SPAN) };
}

/** The absolute range of the drawing in UTC seconds: the clicked times widened by `pre` and `post`. */
export const frvpRange = (d: Pick<FrvpDrawing, "t0" | "t1" | "pre" | "post">): [number, number] => [d.t0 - d.pre, d.t1 + d.post];

/** Indexes `[from, to]` of the loaded bars that take part in the range `[lo, hi]`: the bars whose interval OVERLAPS it (see the stamping note above; the last / first bar lasts the
 * typical bar spacing). Null when no bar overlaps the range. */
export function frvpIndices(bars: readonly Bar[], lo: number, hi: number, endStamped = false): { from: number; to: number } | null {
  const n = bars.length;
  if (!n) return null;
  const [a, b] = normalizeRange(lo, hi);
  const step = medianStep(bars);
  let from = -1;
  let to = -1;
  for (let i = 0; i < n; i++) {
    const t = (bars[i] as Bar).t;
    // start-stamped: [t, next t). End-stamped: the days after the previous stamp up to the stamp's own day, i.e. [previous t + 1 day, t + 1 day).
    const start = endStamped ? (i > 0 ? (bars[i - 1] as Bar).t : t - step) + DAY : t;
    const end = endStamped ? t + DAY : i + 1 < n ? (bars[i + 1] as Bar).t : t + step;
    if (start > b) break;
    if (end > a) {
      if (from === -1) from = i;
      to = i;
    }
  }
  return from === -1 ? null : { from, to };
}

export type FrvpResult = { from: number; to: number; profile: VolumeProfile; low: number; high: number };

/** Profile of the loaded bars inside the drawing's range, with the price extent of those bars (the block's top and bottom). Null when no bar overlaps the range or the bars
 * have no volume. Bars are never mutated. */
export function frvpCompute(bars: readonly Bar[], d: FrvpDrawing, endStamped = false, rows = FRVP_ROWS): FrvpResult | null {
  const [lo, hi] = frvpRange(d);
  const idx = frvpIndices(bars, lo, hi, endStamped);
  if (!idx) return null;
  const profile = volumeProfile(bars, idx.from, idx.to, { rows });
  if (!profile) return null;
  return { from: idx.from, to: idx.to, profile, low: (profile.rows[0] as VolumeProfile["rows"][number]).lo, high: (profile.rows[profile.rows.length - 1] as VolumeProfile["rows"][number]).hi };
}

/** Price extent of the bars in the range, without computing the profile (hit-testing while the pointer moves). Only bars with a valid high / low count. */
export function frvpExtent(bars: readonly Bar[], d: FrvpDrawing, endStamped = false): { low: number; high: number } | null {
  const [lo, hi] = frvpRange(d);
  const idx = frvpIndices(bars, lo, hi, endStamped);
  if (!idx) return null;
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (let i = idx.from; i <= idx.to; i++) {
    const b = bars[i] as Bar;
    if (Number.isFinite(b.l) && Number.isFinite(b.h) && b.h >= b.l) {
      low = Math.min(low, b.l);
      high = Math.max(high, b.h);
    }
  }
  return Number.isFinite(low) && Number.isFinite(high) ? { low, high } : null;
}

export type FrvpScreen = { left: number; right: number; top: number; bottom: number; histRight: number; pocRight: number };

/** Pixel box of the block: its horizontal edges are the two clicked times, its vertical ones the price extent of the bars inside. `proj.bars` must be set. Null when there is
 * nothing to draw (no bars in the range or off-screen coordinates). */
export function frvpScreen(d: FrvpDrawing, proj: Projector, extent?: { low: number; high: number } | null): FrvpScreen | null {
  const e = extent === undefined ? frvpExtent(proj.bars ?? [], d, proj.endStamped === true) : extent;
  if (!e) return null;
  const xa = proj.x(d.t0);
  const xb = proj.x(d.t1);
  const left = Math.min(xa, xb);
  const right = Math.max(xa, xb);
  const top = Math.min(proj.y(e.high), proj.y(e.low));
  const bottom = Math.max(proj.y(e.high), proj.y(e.low));
  if (![left, right, top, bottom].every(Number.isFinite)) return null;
  return { left, right, top, bottom, histRight: left + (right - left) * FRVP_WIDTH_SHARE, pocRight: d.extendPoc ? Math.max(proj.width, right) : right };
}

/** Label of a profile line: `POC 123,40`. */
export const frvpLabel = (name: "POC" | "VAH" | "VAL", price: number): string => `${name} ${price.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
