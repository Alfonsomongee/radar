import type { Drawing, Projector } from "./drawings";

// Fibonacci retracement of the drawing tools (block E2 of ADR-0018). Pure: level prices (linear or logarithmic), the on-screen geometry and the labels. Like every
// drawing it is stored as (time, price) points and drawn from the loaded bars, so it follows pan, zoom and the timeframe. It never takes part in the price autoscale.

export type FibDrawing = Extract<Drawing, { kind: "fib" }>;

/** Default levels, with 0 at the second point (B) and 1 at the first (A), as in TradingView. */
export const FIB_LEVELS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.786, 1];
/** Extensions beyond A, shown with the "Extensiones" switch. */
export const FIB_EXTENSIONS: readonly number[] = [1.272, 1.618];
/** The "golden pocket" shaded between these two levels. */
export const GOLDEN_POCKET: readonly [number, number] = [0.618, 0.65];

export const fibLevelList = (showExtensions: boolean): number[] => (showExtensions ? [...FIB_LEVELS, ...FIB_EXTENSIONS] : [...FIB_LEVELS]);

/** Price of `level` between the anchor `pFrom` (level 0) and `pTo` (level 1).
 * Linear: `pFrom + level * (pTo - pFrom)`. Logarithmic (the chart is on a log scale and both prices are positive): `exp(ln pFrom + level * (ln pTo - ln pFrom))`, so a level
 * is the same PERCENTAGE of the move on the screen. Levels above 1 extend past `pTo`. */
export function fibPrice(pFrom: number, pTo: number, level: number, log: boolean): number {
  if (log && pFrom > 0 && pTo > 0) return Math.exp(Math.log(pFrom) + level * (Math.log(pTo) - Math.log(pFrom)));
  return pFrom + level * (pTo - pFrom);
}

/** Which price sits at level 0: B normally, A when the drawing is reversed (0 <-> 1). */
export const fibBase = (d: FibDrawing): { from: number; to: number } => (d.reversed ? { from: d.a.p, to: d.b.p } : { from: d.b.p, to: d.a.p });

export type FibLevel = { level: number; price: number; extension: boolean };

/** Every level of the drawing with its price, in the order of `fibLevelList`. */
export function fibLevelPrices(d: FibDrawing, log: boolean): FibLevel[] {
  const { from, to } = fibBase(d);
  return fibLevelList(d.showExtensions).map((level) => ({ level, price: fibPrice(from, to, level, log), extension: level > 1 }));
}

/** `0`, `0.236`, `1.272`: at most three decimals, no trailing zeros (dot as separator, as in the tool's reference). */
export const levelText = (level: number): string => String(Math.round(level * 1000) / 1000);

const usd = (x: number) => `$${x.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Label of one line: `0.618 ($138,40)`. */
export const fibLabel = (level: number, price: number): string => `${levelText(level)} (${usd(price)})`;

export type FibScreen = {
  xa: number;
  ya: number;
  xb: number;
  yb: number;
  left: number;
  right: number;
  lines: { level: number; price: number; y: number; extension: boolean }[];
};

/** Pixel geometry: the level lines span from the left-most point to the right-most one, or to the right edge of the pane with "Extender →". */
export function fibScreen(d: FibDrawing, proj: Projector): FibScreen {
  const xa = proj.x(d.a.t);
  const xb = proj.x(d.b.t);
  const left = Math.min(xa, xb);
  const right = d.extendRight ? Math.max(proj.width, xa, xb) : Math.max(xa, xb);
  return { xa, ya: proj.y(d.a.p), xb, yb: proj.y(d.b.p), left, right, lines: fibLevelPrices(d, proj.log === true).map((l) => ({ ...l, y: proj.y(l.price) })) };
}

/** Rows of the golden pocket (y of its two levels), or null when they are off-screen or the drawing has none. */
export function goldenPocket(d: FibDrawing, proj: Projector): { top: number; bottom: number } | null {
  const { from, to } = fibBase(d);
  const log = proj.log === true;
  const ys = GOLDEN_POCKET.map((l) => proj.y(fibPrice(from, to, l, log)));
  if (!ys.every(Number.isFinite)) return null;
  return { top: Math.min(...(ys as [number, number])), bottom: Math.max(...(ys as [number, number])) };
}
