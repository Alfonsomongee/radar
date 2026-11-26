import { describe, expect, it } from "vitest";
import {
  addDrawing,
  type Drawing,
  distToSegment,
  drawingsKey,
  hitTest,
  indexOfTime,
  loadDrawings,
  MAX_DRAWINGS,
  medianStep,
  movePart,
  nextDrawingId,
  parseDrawings,
  pointerPoint,
  popHistory,
  type Projector,
  pushHistory,
  rangeLabel,
  rectScreen,
  removeDrawing,
  replaceDrawing,
  saveDrawings,
  serializeDrawings,
  snapToOhlc,
  type StorageLike,
  timeOfIndex,
  translateDrawing,
  trendScreen,
} from "./drawings";
import type { Bar } from "./types";

const DAY = 86_400;
const MON = Date.parse("2024-01-01T00:00:00Z") / 1000; // a Monday

/** Daily bars on weekdays only (Mon-Fri), starting Monday 2024-01-01. */
function daily(weeks: number): Bar[] {
  const out: Bar[] = [];
  for (let w = 0; w < weeks; w++)
    for (let d = 0; d < 5; d++) {
      const i = w * 5 + d;
      out.push({ t: MON + (w * 7 + d) * DAY, o: 100 + i, h: 103 + i, l: 98 + i, c: 101 + i, v: 1000 });
    }
  return out;
}
/** Weekly bars stamped on the Monday of each week. */
const weekly = (weeks: number): Bar[] => Array.from({ length: weeks }, (_, w) => ({ t: MON + w * 7 * DAY, o: 100, h: 110, l: 90, c: 105, v: 1 }));

// A projector where 1 bar = 10 px (index from the bars) and price = 1000 - 10 * price px, width 500.
const proj = (bars: Bar[]): Projector => ({ x: (t) => (indexOfTime(bars, t) as number) * 10, y: (p) => 1000 - p * 10, width: 500 });

const hline = (over: Partial<Extract<Drawing, { kind: "hline" }>> = {}): Drawing => ({ id: "d1", kind: "hline", color: "blue", p: 100, dashed: false, ...over });
const trend = (a: [number, number], b: [number, number], over: Partial<Extract<Drawing, { kind: "trend" }>> = {}): Drawing => ({ id: "d2", kind: "trend", color: "amber", a: { t: a[0], p: a[1] }, b: { t: b[0], p: b[1] }, ray: false, ...over });
const rect = (a: [number, number], b: [number, number], over: Partial<Extract<Drawing, { kind: "rect" }>> = {}): Drawing => ({ id: "d3", kind: "rect", color: "green", a: { t: a[0], p: a[1] }, b: { t: b[0], p: b[1] }, extend: false, ...over });

describe("OHLC magnet", () => {
  const bar: Bar = { t: 1, o: 101, h: 110, l: 95, c: 104, v: 1 };
  it("snaps to the exact OHLC price closest to the pointer, and says which", () => {
    expect(snapToOhlc(bar, 109)).toEqual({ price: 110, field: "h" });
    expect(snapToOhlc(bar, 96)).toEqual({ price: 95, field: "l" });
    expect(snapToOhlc(bar, 103.2)).toEqual({ price: 104, field: "c" });
    expect(snapToOhlc(bar, 100)).toEqual({ price: 101, field: "o" });
    expect(snapToOhlc(bar, 500)).toEqual({ price: 110, field: "h" }); // far above: still the nearest one
  });
  it("ties go to high, low, close, open (deterministic); doji and flat bars work", () => {
    expect(snapToOhlc({ t: 1, o: 10, h: 10, l: 10, c: 10, v: 1 }, 12)).toEqual({ price: 10, field: "h" });
    expect(snapToOhlc({ t: 1, o: 100, h: 102, l: 98, c: 100, v: 1 }, 101).field).toBe("h"); // 101 is 1 away from h, c and o
  });
  it("ignores a non-finite field and falls back to the pointer price if all are bad", () => {
    expect(snapToOhlc({ ...bar, h: Number.NaN }, 109)).toEqual({ price: 104, field: "c" });
    expect(snapToOhlc({ t: 1, o: Number.NaN, h: Number.NaN, l: Number.NaN, c: Number.NaN, v: 1 }, 7).price).toBe(7);
  });
  it("pointerPoint: with the magnet the time and price are the bar's; without it the price is free", () => {
    const bars = daily(2);
    const m = pointerPoint(bars, 3.2, 104.3, true)!;
    expect(m.t).toBe((bars[3] as Bar).t);
    expect(m.p).toBe((bars[3] as Bar).c); // c = 104
    expect(m.field).toBe("c");
    const f = pointerPoint(bars, 3.2, 104.3, false)!;
    expect(f).toEqual({ t: (bars[3] as Bar).t, p: 104.3, field: null });
  });
  it("beyond the last bar there is nothing to snap to: the point is projected and the price stays free", () => {
    const bars = daily(2);
    const p = pointerPoint(bars, 12, 120, true)!;
    expect(p.field).toBeNull();
    expect(p.p).toBe(120);
    expect(p.t).toBe((bars[9] as Bar).t + 3 * DAY);
    expect(pointerPoint([], 1, 1, true)).toBeNull();
    expect(pointerPoint(bars, Number.NaN, 1, true)).toBeNull();
  });
});

describe("time <-> bar index (cross-timeframe mapping)", () => {
  it("the median step ignores weekends", () => {
    expect(medianStep(daily(4))).toBe(DAY);
    expect(medianStep(weekly(5))).toBe(7 * DAY);
    expect(medianStep([])).toBe(DAY);
  });
  it("a weekly timestamp lands exactly on its Monday in 1D; a mid-week one on the nearest bar", () => {
    const d = daily(6);
    expect(indexOfTime(d, MON + 7 * DAY)).toBe(5); // Monday of week 2
    expect(indexOfTime(d, MON + 2 * DAY + 3600)).toBe(2); // Wednesday + 1 h
    expect(indexOfTime(d, MON + 5 * DAY)).toBe(4); // Saturday: Friday (1 day) is nearer than Monday (2 days)
    expect(indexOfTime(d, MON + 6 * DAY + 60)).toBe(5); // Sunday: Monday is nearer
  });
  it("a 1D timestamp in 1W lands on the nearest weekly bar", () => {
    const w = weekly(8);
    expect(indexOfTime(w, MON + 9 * DAY)).toBe(1); // Wednesday of week 2 -> that week's Monday
    expect(indexOfTime(w, MON + 12 * DAY)).toBe(2); // Saturday: next Monday is closer
  });
  it("always finds a place: before the loaded range and after it the index is projected, so the drawing keeps its slope", () => {
    const d = daily(2); // 10 bars
    expect(indexOfTime(d, (d[0] as Bar).t - 3 * DAY)).toBe(-3);
    expect(indexOfTime(d, (d[9] as Bar).t + 4 * DAY)).toBe(13);
    expect(indexOfTime(d, (d[9] as Bar).t)).toBe(9);
    expect(indexOfTime(d, (d[0] as Bar).t)).toBe(0);
    expect(Object.is(indexOfTime(d, (d[0] as Bar).t - 1), -0)).toBe(false);
    expect(indexOfTime([], 5)).toBeNull();
    expect(indexOfTime(d, Number.NaN)).toBeNull();
  });
  it("round trip: timeOfIndex(indexOfTime(t)) is the bar's own time inside the range", () => {
    const d = daily(5);
    for (const i of [0, 7, 24]) expect(indexOfTime(d, timeOfIndex(d, i))).toBe(i);
    expect(timeOfIndex(d, -2)).toBe((d[0] as Bar).t - 2 * DAY);
    expect(timeOfIndex(d, 30)).toBe((d[24] as Bar).t + 6 * DAY);
    expect(timeOfIndex([], 3)).toBe(0);
  });
  it("a single bar still maps (one-day spacing assumed)", () => {
    const one = daily(1).slice(0, 1);
    expect(indexOfTime(one, (one[0] as Bar).t + 2 * DAY)).toBe(2);
  });
});

describe("hit-testing", () => {
  const bars = daily(60); // 300 bars -> x = index * 10
  const P = proj(bars);
  const at = (i: number) => (bars[i] as Bar).t;

  it("horizontal line: near the stroke at any x, not away from it", () => {
    const d = hline({ p: 100 }); // y = 0
    expect(hitTest([d], null, 250, 4, P)).toEqual({ id: "d1", part: "body" });
    expect(hitTest([d], null, 250, -5, P)?.id).toBe("d1");
    expect(hitTest([d], null, 250, 20, P)).toBeNull();
  });
  it("trend segment: near the segment, not beyond its ends", () => {
    const d = trend([at(10), 90], [at(30), 70]); // (100, 100) -> (300, 300)
    expect(hitTest([d], null, 200, 203, P)?.id).toBe("d2");
    expect(hitTest([d], null, 200, 230, P)).toBeNull();
    expect(hitTest([d], null, 320, 320, P)).toBeNull(); // past the end of a segment
  });
  it("a ray also hits beyond its right end, up to the right edge, but not to the left", () => {
    const d = trend([at(10), 90], [at(30), 70], { ray: true });
    expect(hitTest([d], null, 420, 420, P)?.id).toBe("d2");
    expect(hitTest([d], null, 50, 50, P)).toBeNull();
    const s = trendScreen(d as Extract<Drawing, { kind: "trend" }>, P);
    expect(s.x2).toBe(500);
    expect(s.y2).toBeCloseTo(500, 9);
    // drawn right-to-left, the ray still continues to the RIGHT
    const rtl = trend([at(30), 70], [at(10), 90], { ray: true });
    expect(trendScreen(rtl as Extract<Drawing, { kind: "trend" }>, P)).toMatchObject({ x1: 100, x2: 500 });
  });
  it("a vertical ray (same time) degrades to a segment instead of dividing by zero", () => {
    const v = trend([at(10), 90], [at(10), 70], { ray: true }) as Extract<Drawing, { kind: "trend" }>;
    const s = trendScreen(v, P);
    expect(Number.isFinite(s.y2)).toBe(true);
    expect(s.x2).toBe(100);
  });
  it("block: inside, on its border and just outside it; extend-right grows it to the pane edge", () => {
    const d = rect([at(10), 90], [at(20), 80]); // x 100..200, y 100..200
    expect(hitTest([d], null, 150, 150, P)?.id).toBe("d3"); // inside
    expect(hitTest([d], null, 100, 150, P)?.id).toBe("d3"); // border
    expect(hitTest([d], null, 203, 150, P)?.id).toBe("d3"); // within tolerance
    expect(hitTest([d], null, 230, 150, P)).toBeNull();
    const ext = rect([at(10), 90], [at(20), 80], { extend: true });
    expect(hitTest([ext], null, 400, 150, P)?.id).toBe("d3");
    expect(rectScreen(ext as Extract<Drawing, { kind: "rect" }>, P)).toEqual({ left: 100, right: 500, top: 100, bottom: 200 });
    const swapped = rect([at(20), 80], [at(10), 90]); // corners given in any order
    expect(rectScreen(swapped as Extract<Drawing, { kind: "rect" }>, P)).toEqual({ left: 100, right: 200, top: 100, bottom: 200 });
  });
  it("the vertices of the selected drawing win over everything and report which one", () => {
    const d = trend([at(10), 90], [at(30), 70]);
    expect(hitTest([d], "d2", 104, 96, P)).toEqual({ id: "d2", part: "a" });
    expect(hitTest([d], "d2", 297, 303, P)).toEqual({ id: "d2", part: "b" });
    expect(hitTest([d], null, 104, 96, P)).toEqual({ id: "d2", part: "body" }); // unselected: the whole drawing
    const r = rect([at(10), 90], [at(20), 80]);
    expect(hitTest([r], "d3", 200, 200, P)).toEqual({ id: "d3", part: "b" });
  });
  it("overlapping drawings: the one drawn last (on top) is picked", () => {
    const a = hline({ id: "bottom", p: 100 });
    const b = hline({ id: "top", p: 100 });
    expect(hitTest([a, b], null, 10, 0, P)?.id).toBe("top");
    expect(hitTest([], null, 1, 1, P)).toBeNull();
  });
  it("distToSegment handles a zero-length segment", () => {
    expect(distToSegment(3, 4, 0, 0, 0, 0)).toBe(5);
    expect(distToSegment(5, 5, 0, 0, 10, 0)).toBe(5);
    expect(distToSegment(-5, 0, 0, 0, 10, 0)).toBe(5);
  });
});

describe("editing", () => {
  const bars = daily(10);
  it("ids never collide, even after deleting", () => {
    expect(nextDrawingId([])).toBe("d1");
    expect(nextDrawingId([hline({ id: "d1" }), hline({ id: "d7" })])).toBe("d8");
    expect(nextDrawingId([hline({ id: "weird" })])).toBe("d1");
  });
  it("add / replace / remove, with a hard cap", () => {
    let l: Drawing[] = [];
    l = addDrawing(l, hline({ id: "d1" }));
    l = replaceDrawing(l, hline({ id: "d1", p: 120 }));
    expect(l).toEqual([hline({ id: "d1", p: 120 })]);
    expect(removeDrawing(l, "d1")).toEqual([]);
    expect(removeDrawing(l, "zzz")).toHaveLength(1);
    let many: Drawing[] = [];
    for (let i = 0; i < MAX_DRAWINGS + 5; i++) many = addDrawing(many, hline({ id: `d${i + 1}` }));
    expect(many).toHaveLength(MAX_DRAWINGS);
    expect(many[many.length - 1]?.id).toBe(`d${MAX_DRAWINGS + 5}`);
  });
  it("moving a vertex changes only that vertex; a horizontal line only changes its price", () => {
    const d = trend([100, 50], [200, 60]);
    expect(movePart(d, "b", { t: 300, p: 70 })).toMatchObject({ a: { t: 100, p: 50 }, b: { t: 300, p: 70 } });
    expect(movePart(d, "a", { t: 10, p: 5 })).toMatchObject({ a: { t: 10, p: 5 }, b: { t: 200, p: 60 } });
    expect(movePart(hline(), "body", { t: 1, p: 111 })).toMatchObject({ p: 111 });
  });
  it("dragging the body shifts every point by whole bars (staying on bars) and by the same price", () => {
    const d = rect([(bars[2] as Bar).t, 100], [(bars[4] as Bar).t, 110]);
    const m = translateDrawing(d, 3, -5, bars) as Extract<Drawing, { kind: "rect" }>;
    expect(m.a).toEqual({ t: (bars[5] as Bar).t, p: 95 });
    expect(m.b).toEqual({ t: (bars[7] as Bar).t, p: 105 });
    expect(translateDrawing(hline({ p: 100 }), 5, 7, bars)).toMatchObject({ p: 107 });
    const out = translateDrawing(rect([(bars[44] as Bar).t, 100], [(bars[48] as Bar).t, 110]), 4, 0, bars) as Extract<Drawing, { kind: "rect" }>;
    expect(out.b.t).toBe(timeOfIndex(bars, 52)); // beyond the loaded range it is projected
  });
  it("undo history is bounded and returns snapshots newest first", () => {
    let past: number[][] = [];
    for (let i = 0; i < 30; i++) past = pushHistory(past, [i]);
    expect(past).toHaveLength(20);
    const p1 = popHistory(past);
    expect(p1.restored).toEqual([29]);
    expect(p1.past).toHaveLength(19);
    expect(popHistory([])).toEqual({ past: [], restored: null });
  });
  it("labels: range low first, Spanish number format, dollar sign", () => {
    expect(rangeLabel(132, 122)).toBe("$122,00 – $132,00");
    expect(rangeLabel(12345.5, 99.999)).toBe("$100,00 – $12.345,50");
  });
});

describe("localStorage persistence", () => {
  const sample: Drawing[] = [hline({ id: "d1", dashed: true, color: "red" }), trend([1_700_000_000, 100], [1_700_100_000, 120], { id: "d2", ray: true }), rect([1_700_000_000, 100], [1_700_100_000, 130], { id: "d3", extend: true })];
  const fake = (initial: Record<string, string> = {}): StorageLike & { map: Map<string, string> } => {
    const map = new Map(Object.entries(initial));
    return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
  };

  it("the key is versioned and per symbol", () => {
    expect(drawingsKey("NVDA")).toBe("radar:charts:drawings:v1:NVDA");
    expect(drawingsKey("BTCUSDT")).not.toBe(drawingsKey("NVDA"));
  });
  it("round-trips exactly, with times as UTC seconds and prices in USD (never bar indexes)", () => {
    expect(parseDrawings(serializeDrawings(sample))).toEqual(sample);
    const json = JSON.parse(serializeDrawings(sample));
    expect(json.v).toBe(1);
    expect(json.items[1].a).toEqual({ t: 1_700_000_000, p: 100 });
  });
  it("empty, corrupt, old-version or foreign content gives an empty list, never an exception", () => {
    for (const raw of [null, undefined, "", "not json", "{", "null", "42", "[]", '{"v":0,"items":[]}', '{"v":2,"items":[]}', '{"items":[]}', '{"v":1}', '{"v":1,"items":"x"}']) expect(parseDrawings(raw), String(raw)).toEqual([]);
  });
  it("drops only the malformed items and duplicated ids, and clamps unknown colours away", () => {
    const raw = JSON.stringify({
      v: 1,
      items: [
        { id: "d1", kind: "hline", color: "blue", p: 100 },
        { id: "d1", kind: "hline", color: "blue", p: 101 }, // duplicate id
        { id: "d2", kind: "hline", color: "pink", p: 100 }, // unknown colour
        { id: "d3", kind: "hline", color: "blue", p: -5 }, // non-positive price
        { id: "d4", kind: "hline", color: "blue", p: "100" }, // wrong type
        { id: "d5", kind: "trend", color: "red", a: { t: 1, p: 1 } }, // missing b
        { id: "d6", kind: "rect", color: "red", a: { t: 1, p: 1 }, b: { t: Number.NaN, p: 1 } },
        { id: "d7", kind: "circle", color: "red" },
        { kind: "hline", color: "blue", p: 1 },
        null,
        7,
        { id: "d8", kind: "trend", color: "violet", a: { t: 10, p: 1 }, b: { t: 20, p: 2 } },
      ],
    });
    const got = parseDrawings(raw);
    expect(got.map((d) => d.id)).toEqual(["d1", "d8"]);
    expect(got[0]).toMatchObject({ p: 100, dashed: false });
    expect(got[1]).toMatchObject({ ray: false });
  });
  it("load and save use the per-symbol key, drop the key when the list is empty, and survive a refusing storage", () => {
    const s = fake();
    expect(loadDrawings(s, "NVDA")).toEqual([]);
    expect(saveDrawings(s, "NVDA", sample)).toBe(true);
    expect(s.map.has("radar:charts:drawings:v1:NVDA")).toBe(true);
    expect(loadDrawings(s, "NVDA")).toEqual(sample);
    expect(loadDrawings(s, "SPY")).toEqual([]);
    expect(saveDrawings(s, "NVDA", [])).toBe(true);
    expect(s.map.size).toBe(0);
    const broken: StorageLike = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("denied"); } };
    expect(loadDrawings(broken, "NVDA")).toEqual([]);
    expect(saveDrawings(broken, "NVDA", sample)).toBe(false);
    expect(saveDrawings(null, "NVDA", sample)).toBe(false);
    expect(loadDrawings(null, "NVDA")).toEqual([]);
    expect(loadDrawings(fake({ "radar:charts:drawings:v1:NVDA": "garbage" }), "NVDA")).toEqual([]);
  });
});
