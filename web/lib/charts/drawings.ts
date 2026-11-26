import { medianStep } from "./bar-steps";
import { fibScreen } from "./fibonacci";
import { frvpScreen, MAX_SPAN, normalizeRange } from "./frvp";
import type { Bar } from "./types";

// Interactive drawings of the advanced chart (block C2 of ADR-0018). Pure: geometry, magnet, hit-testing, editing, undo history and (de)serialisation.
// They live in the browser's `localStorage` (one key per symbol) and NEVER in Supabase. Every point is stored as (time, price): a UTC timestamp in seconds
// and a USD price, never as a bar index, so a drawing made on 1W still means something on 1D or 4H (it is mapped to the nearest bar of whatever is loaded).

export { medianStep };
export type DrawingKind = "hline" | "trend" | "rect" | "fib" | "frvp";
export type Point = { t: number; p: number };

export const DRAWING_COLORS = { blue: "#3b82f6", amber: "#f59e0b", green: "#22c55e", red: "#ef4444", violet: "#a78bfa" } as const;
export type ColorId = keyof typeof DRAWING_COLORS;
export const COLOR_IDS = Object.keys(DRAWING_COLORS) as ColorId[];
export const COLOR_LABEL: Record<ColorId, string> = { blue: "Azul", amber: "Ámbar", green: "Verde", red: "Rojo", violet: "Violeta" };
export const isColorId = (x: unknown): x is ColorId => typeof x === "string" && x in DRAWING_COLORS;

export type Drawing =
  | { id: string; kind: "hline"; color: ColorId; p: number; dashed: boolean }
  /** Segment from `a` to `b`; with `ray` it continues past the right-most end to the right edge of the pane. */
  | { id: string; kind: "trend"; color: ColorId; a: Point; b: Point; ray: boolean }
  /** Zone between two opposite corners; with `extend` its right edge runs to the right edge of the pane. */
  | { id: string; kind: "rect"; color: ColorId; a: Point; b: Point; extend: boolean }
  /** Fibonacci retracement between `a` and `b` (level 0 at `b`, 1 at `a`; swapped with `reversed`); `showExtensions` adds 1.272 and 1.618; `extendRight` runs the lines to the right edge. */
  | { id: string; kind: "fib"; color: ColorId; a: Point; b: Point; extendRight: boolean; reversed: boolean; showExtensions: boolean }
  /** Fixed Range Volume Profile over the loaded bars between `t0` and `t1` (`t0 <= t1`, UTC seconds). `pre` / `post` widen the range by that many seconds before `t0` / after `t1`
   * (the span of the bar it was drawn on, so it still covers the whole first and last bars on any timeframe); `extendPoc` runs the POC line to the right edge of the chart.
   * Stored by time only: it is recomputed from the bars of every timeframe. */
  | { id: string; kind: "frvp"; color: ColorId; t0: number; t1: number; pre: number; post: number; extendPoc: boolean };

export const MAX_DRAWINGS = 200;
export const HISTORY_LIMIT = 20;
export const STORAGE_VERSION = 1;
export const drawingsKey = (symbol: string): string => `radar:charts:drawings:v${STORAGE_VERSION}:${symbol}`;

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

// ---- ids and editing ----

/** Next free id (`d1`, `d2`, ...): deterministic, so it can be tested and never collides with the stored ones. */
export function nextDrawingId(list: readonly Drawing[]): string {
  let max = 0;
  for (const d of list) {
    const n = /^d(\d+)$/.exec(d.id);
    if (n) max = Math.max(max, Number(n[1]));
  }
  return `d${max + 1}`;
}

export const addDrawing = (list: readonly Drawing[], d: Drawing): Drawing[] => [...list, d].slice(-MAX_DRAWINGS);
export const removeDrawing = (list: readonly Drawing[], id: string): Drawing[] => list.filter((d) => d.id !== id);
export const replaceDrawing = (list: readonly Drawing[], d: Drawing): Drawing[] => list.map((x) => (x.id === d.id ? d : x));

/** Move one vertex (`a` or `b`) to `to`; for a horizontal line any part just sets its price. A profile block has two edges: `a` is the left one, `b` the right one (the range
 * is kept ordered); `edge` = how far a bar of the timeframe the edge is dragged on reaches before / after its stamp (`barEdges`): the left edge takes `pre`, the right one `post`,
 * so the first and last bars stay covered. */
export function movePart(d: Drawing, part: "a" | "b" | "body", to: Point, edge?: { pre: number; post: number }): Drawing {
  if (d.kind === "hline") return { ...d, p: to.p };
  if (d.kind === "frvp") {
    if (part === "body") return d;
    const [t0, t1] = normalizeRange(part === "a" ? to.t : d.t0, part === "b" ? to.t : d.t1);
    const ok = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x) && x >= 0;
    return { ...d, t0, t1, ...(part === "a" && ok(edge?.pre) ? { pre: Math.min(edge.pre, MAX_SPAN) } : {}), ...(part === "b" && ok(edge?.post) ? { post: Math.min(edge.post, MAX_SPAN) } : {}) };
  }
  if (part === "a") return { ...d, a: to };
  if (part === "b") return { ...d, b: to };
  return d;
}

/** Shift a drawing by `dIndex` bars and `dPrice` dollars (dragging its body). Times go through the loaded bars so the result stays on a bar. */
export function translateDrawing(d: Drawing, dIndex: number, dPrice: number, bars: readonly Bar[]): Drawing {
  const shift = (pt: Point): Point => {
    const i = indexOfTime(bars, pt.t);
    return { t: i === null ? pt.t : timeOfIndex(bars, i + dIndex), p: pt.p + dPrice };
  };
  if (d.kind === "hline") return { ...d, p: d.p + dPrice };
  if (d.kind === "frvp") {
    const shiftT = (t: number) => {
      const i = indexOfTime(bars, t);
      return i === null ? t : timeOfIndex(bars, i + dIndex);
    };
    return { ...d, t0: shiftT(d.t0), t1: shiftT(d.t1) };
  }
  return { ...d, a: shift(d.a), b: shift(d.b) };
}

/** Bounded undo history: the newest snapshot is last. */
export const pushHistory = <T>(past: readonly T[], snapshot: T, max = HISTORY_LIMIT): T[] => [...past, snapshot].slice(-max);
export function popHistory<T>(past: readonly T[]): { past: T[]; restored: T | null } {
  if (!past.length) return { past: [], restored: null };
  return { past: past.slice(0, -1), restored: past[past.length - 1] as T };
}

// ---- time <-> bar index (cross-timeframe mapping) ----

/** Index of the bar nearest in TIME to `t` inside the loaded range; beyond either end the index is projected with the typical bar spacing (so a drawing that
 * is extended to the right, or starts before the loaded history, keeps its slope). Never null for a non-empty series, so the chart can always place it. */
export function indexOfTime(bars: readonly Bar[], t: number): number | null {
  const n = bars.length;
  if (!n || !finite(t)) return null;
  const first = (bars[0] as Bar).t;
  const last = (bars[n - 1] as Bar).t;
  const step = medianStep(bars);
  if (t <= first) return Math.round((t - first) / step) || 0;
  if (t >= last) return n - 1 + (Math.round((t - last) / step) || 0);
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((bars[mid] as Bar).t <= t) lo = mid;
    else hi = mid;
  }
  return t - (bars[lo] as Bar).t <= (bars[hi] as Bar).t - t ? lo : hi;
}

/** Time of bar `i`; outside the loaded range it is projected with the typical spacing. */
export function timeOfIndex(bars: readonly Bar[], i: number): number {
  const n = bars.length;
  if (!n) return 0;
  const step = medianStep(bars);
  if (i < 0) return (bars[0] as Bar).t + i * step;
  if (i > n - 1) return (bars[n - 1] as Bar).t + (i - n + 1) * step;
  return (bars[i] as Bar).t;
}

// ---- magnet ----

export type OhlcField = "o" | "h" | "l" | "c";
/** The OHLC price of `bar` closest (vertically) to `price`. Ties prefer high, low, close, open. */
export function snapToOhlc(bar: Bar, price: number): { price: number; field: OhlcField } {
  const order: OhlcField[] = ["h", "l", "c", "o"];
  let best: OhlcField = "h";
  let bestD = Number.POSITIVE_INFINITY;
  for (const f of order) {
    const v = bar[f];
    if (!finite(v)) continue;
    const d = Math.abs(v - price);
    if (d < bestD) {
      bestD = d;
      best = f;
    }
  }
  return { price: finite(bar[best]) ? bar[best] : price, field: best };
}

/** The point under the pointer: time from the (rounded) logical index, price free or, with the magnet, snapped to the nearest OHLC of that bar (`field` says which). */
export function pointerPoint(bars: readonly Bar[], logical: number, price: number, magnet: boolean): (Point & { field: OhlcField | null }) | null {
  const n = bars.length;
  if (!n || !finite(logical) || !finite(price)) return null;
  const i = Math.round(logical);
  if (magnet && i >= 0 && i < n) {
    const s = snapToOhlc(bars[i] as Bar, price);
    return { t: (bars[i] as Bar).t, p: s.price, field: s.field };
  }
  return { t: timeOfIndex(bars, i), p: price, field: null };
}

// ---- screen geometry and hit-testing ----

/** Converts data coordinates to pane pixels (provided by the chart). `width` is the pane's width: where "to the right" ends. `log` = the price scale is logarithmic
 * (Fibonacci levels are then computed in log space). */
export type Projector = { x: (t: number) => number; y: (p: number) => number; width: number; log?: boolean; /** The loaded bars (a profile block needs them to know its price extent) and whether they are stamped at the END of their period (stock 1W / 1M / 3M). */ bars?: readonly Bar[]; endStamped?: boolean };

export type TrendScreen = { x1: number; y1: number; x2: number; y2: number };
export type RectScreen = { left: number; right: number; top: number; bottom: number };

export function trendScreen(d: Extract<Drawing, { kind: "trend" }>, proj: Projector): TrendScreen {
  let x1 = proj.x(d.a.t);
  let y1 = proj.y(d.a.p);
  let x2 = proj.x(d.b.t);
  let y2 = proj.y(d.b.p);
  if (d.ray && x1 !== x2) {
    if (x1 > x2) [x1, y1, x2, y2] = [x2, y2, x1, y1]; // the left point first; the ray continues past the right one
    const k = (y2 - y1) / (x2 - x1);
    if (proj.width > x2) {
      y2 = y2 + k * (proj.width - x2);
      x2 = proj.width;
    }
  }
  return { x1, y1, x2, y2 };
}

export function rectScreen(d: Extract<Drawing, { kind: "rect" }>, proj: Projector): RectScreen {
  const xa = proj.x(d.a.t);
  const xb = proj.x(d.b.t);
  const ya = proj.y(d.a.p);
  const yb = proj.y(d.b.p);
  return { left: Math.min(xa, xb), right: d.extend ? Math.max(proj.width, xa, xb) : Math.max(xa, xb), top: Math.min(ya, yb), bottom: Math.max(ya, yb) };
}

export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + u * dx), py - (y1 + u * dy));
}

export type Hit = { id: string; part: "a" | "b" | "body" };

/** What is under (`x`, `y`) of a profile block: its left edge (`a`) or right edge (`b`), its border or its histogram (`body`: the whole block moves). The empty middle of the
 * block is NOT hit, so the chart can still be panned over it. */
function frvpHit(d: Extract<Drawing, { kind: "frvp" }>, x: number, y: number, proj: Projector, tol: number): "a" | "b" | "body" | null {
  const s = frvpScreen(d, proj);
  if (!s) return null;
  const inY = y >= s.top - tol && y <= s.bottom + tol;
  const dl = Math.abs(x - s.left);
  const dr = Math.abs(x - s.right);
  if (inY && (dl <= tol || dr <= tol)) {
    if (dl <= tol && dr <= tol) return x > (s.left + s.right) / 2 ? "b" : "a"; // a narrow block: the edge on the pointer's side
    return dl <= tol ? "a" : "b";
  }
  if (x >= s.left - tol && x <= s.right + tol && (Math.abs(y - s.top) <= tol || Math.abs(y - s.bottom) <= tol)) return "body";
  if (x >= s.left && x <= s.histRight && y >= s.top && y <= s.bottom) return "body";
  return null;
}
export const HIT_TOLERANCE = 6;
export const HANDLE_RADIUS = 8;

/** What is under the pixel (`x`, `y`): first the vertices of the SELECTED drawing (so it can be dragged by them), then the drawings from the top one down.
 * A line or ray hits near the stroke, a block near its border or inside it. */
export function hitTest(drawings: readonly Drawing[], selectedId: string | null, x: number, y: number, proj: Projector, tol = HIT_TOLERANCE): Hit | null {
  const sel = drawings.find((d) => d.id === selectedId);
  if (sel && sel.kind !== "hline" && sel.kind !== "frvp") {
    const ends: { part: "a" | "b"; x: number; y: number }[] = [
      { part: "a", x: proj.x(sel.a.t), y: proj.y(sel.a.p) },
      { part: "b", x: proj.x(sel.b.t), y: proj.y(sel.b.p) },
    ];
    for (const e of ends) if (Math.hypot(x - e.x, y - e.y) <= HANDLE_RADIUS) return { id: sel.id, part: e.part };
  }
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i] as Drawing;
    if (d.kind === "hline") {
      if (Math.abs(y - proj.y(d.p)) <= tol) return { id: d.id, part: "body" };
    } else if (d.kind === "trend") {
      const s = trendScreen(d, proj);
      if (distToSegment(x, y, s.x1, s.y1, s.x2, s.y2) <= tol) return { id: d.id, part: "body" };
    } else if (d.kind === "frvp") {
      const part = frvpHit(d, x, y, proj, tol);
      if (part) return { id: d.id, part };
    } else if (d.kind === "fib") {
      const s = fibScreen(d, proj);
      if (distToSegment(x, y, s.xa, s.ya, s.xb, s.yb) <= tol) return { id: d.id, part: "body" };
      if (x >= s.left - tol && x <= s.right + tol && s.lines.some((l) => Math.abs(y - l.y) <= tol)) return { id: d.id, part: "body" };
    } else {
      const r = rectScreen(d, proj);
      if (x >= r.left - tol && x <= r.right + tol && y >= r.top - tol && y <= r.bottom + tol) return { id: d.id, part: "body" };
    }
  }
  return null;
}

// ---- labels ----

const usd = (x: number) => `$${x.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const priceLabel = (p: number): string => usd(p);
/** Range label of a block, low first: `$122,00 – $132,00`. */
export const rangeLabel = (a: number, b: number): string => `${usd(Math.min(a, b))} – ${usd(Math.max(a, b))}`;

// ---- persistence (localStorage-shaped storage injected: no globals) ----

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function normalize(x: unknown): Drawing | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id || !isColorId(o.color)) return null;
  const pt = (v: unknown): Point | null => {
    const q = v as Record<string, unknown> | null;
    return q && finite(q.t) && finite(q.p) && q.t > 0 && q.p > 0 ? { t: q.t, p: q.p } : null;
  };
  if (o.kind === "frvp") {
    const [t0, t1] = [o.t0, o.t1];
    if (!finite(t0) || !finite(t1) || t0 <= 0 || t1 <= 0) return null;
    const [lo, hi] = normalizeRange(t0, t1);
    const span = (v: unknown) => (finite(v) && v >= 0 ? Math.min(v, MAX_SPAN) : 0);
    return { id: o.id, kind: "frvp", color: o.color, t0: lo, t1: hi, pre: span(o.pre), post: span(o.post), extendPoc: o.extendPoc === true };
  }
  if (o.kind === "hline") return finite(o.p) && o.p > 0 ? { id: o.id, kind: "hline", color: o.color, p: o.p, dashed: o.dashed === true } : null;
  const a = pt(o.a);
  const b = pt(o.b);
  if (!a || !b) return null;
  if (o.kind === "trend") return { id: o.id, kind: "trend", color: o.color, a, b, ray: o.ray === true };
  if (o.kind === "rect") return { id: o.id, kind: "rect", color: o.color, a, b, extend: o.extend === true };
  if (o.kind === "fib") return { id: o.id, kind: "fib", color: o.color, a, b, extendRight: o.extendRight === true, reversed: o.reversed === true, showExtensions: o.showExtensions === true };
  return null;
}

export const serializeDrawings = (list: readonly Drawing[]): string => JSON.stringify({ v: STORAGE_VERSION, items: list.slice(-MAX_DRAWINGS) });

/** Reads what `serializeDrawings` wrote. Empty, corrupt, unknown-version or malformed content yields an empty list (or only the valid items): it never throws. */
export function parseDrawings(raw: string | null | undefined): Drawing[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const o = data as { v?: unknown; items?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== STORAGE_VERSION || !Array.isArray(o.items)) return [];
  const seen = new Set<string>();
  const out: Drawing[] = [];
  for (const item of o.items) {
    const d = normalize(item);
    if (!d || seen.has(d.id)) continue;
    seen.add(d.id);
    out.push(d);
    if (out.length >= MAX_DRAWINGS) break;
  }
  return out;
}

export function loadDrawings(storage: StorageLike | null, symbol: string): Drawing[] {
  try {
    return parseDrawings(storage?.getItem(drawingsKey(symbol)));
  } catch {
    return [];
  }
}

/** Writes the list (removing the key when it is empty). False when the storage refuses (private mode, quota): the drawings then live only in memory. */
export function saveDrawings(storage: StorageLike | null, symbol: string, list: readonly Drawing[]): boolean {
  if (!storage) return false;
  try {
    if (list.length === 0) storage.removeItem(drawingsKey(symbol));
    else storage.setItem(drawingsKey(symbol), serializeDrawings(list));
    return true;
  } catch {
    return false;
  }
}
