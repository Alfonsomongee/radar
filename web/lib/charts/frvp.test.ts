import { describe, expect, it } from "vitest";
import { aggregateWeekly } from "./aggregate";
import { type Drawing, hitTest, movePart, nextDrawingId, parseDrawings, type Projector, serializeDrawings, translateDrawing } from "./drawings";
import { barEdges, FRVP_WIDTH_SHARE, type FrvpDrawing, frvpCompute, frvpExtent, frvpIndices, frvpLabel, frvpRange, frvpScreen, MAX_SPAN, normalizeRange } from "./frvp";
import { volumeProfile } from "./indicators/volume-profile";
import type { Bar } from "./types";

const DAY = 86_400;
const T0 = Date.parse("2024-01-01T00:00:00Z") / 1000; // a Monday
const day = (i: number) => T0 + i * DAY;
/** Bar i: range [99 + i, 101 + i], volume 100 * (i + 1). Daily, stamped at the start of the day. */
const bars: Bar[] = Array.from({ length: 20 }, (_, i) => ({ t: day(i), o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 100 * (i + 1) }));
/** A range drawn on daily bars: it covers the whole last day. */
const frvp = (over: Partial<FrvpDrawing> = {}): FrvpDrawing => ({ id: "d1", kind: "frvp", color: "blue", t0: day(2), t1: day(12), pre: 0, post: DAY - 1, extendPoc: false, ...over });
/** 10 px per bar from x = 0; y = 600 - 5 * price; 600 px wide; the loaded bars are attached. */
const proj = (over: Partial<Projector> = {}): Projector => ({ x: (t) => ((t - T0) / DAY) * 10, y: (p) => 600 - 5 * p, width: 600, bars, ...over });

describe("FRVP: which bars are inside the range", () => {
  it("bars stamped at their start: a range from bar 5 to bar 8 takes exactly bars 5..8 (the bar that ends where it starts is out)", () => {
    expect(frvpIndices(bars, day(5), day(8) + DAY - 1)).toEqual({ from: 5, to: 8 });
    expect(frvpIndices(bars, day(5), day(8))).toEqual({ from: 5, to: 8 });
    expect(frvpIndices(bars, day(5), day(5))).toEqual({ from: 5, to: 5 }); // one bar
    expect(frvpIndices(bars, day(5) + 3600, day(8) + 3600)).toEqual({ from: 5, to: 8 }); // a mid-bar time belongs to the bar that contains it
  });

  it("the order of the two times does not matter", () => {
    expect(frvpIndices(bars, day(8), day(5))).toEqual({ from: 5, to: 8 });
    expect(normalizeRange(9, 3)).toEqual([3, 9]);
  });

  it("ranges that start before the data, end after it, or lie wholly outside", () => {
    expect(frvpIndices(bars, day(-30), day(3))).toEqual({ from: 0, to: 3 });
    expect(frvpIndices(bars, day(15), day(500))).toEqual({ from: 15, to: 19 });
    expect(frvpIndices(bars, day(-30), day(-10))).toBeNull();
    expect(frvpIndices(bars, day(-30), day(0) - 1)).toBeNull();
    expect(frvpIndices(bars, day(25), day(30))).toBeNull();
    expect(frvpIndices(bars, day(19) + DAY, day(30))).toBeNull(); // starts where the last bar ends
    expect(frvpIndices([], day(0), day(5))).toBeNull();
  });

  it("bars stamped at their END (stock 1W / 1M / 3M): a bar covers the days after the previous stamp up to its own stamp day", () => {
    const weekly = aggregateWeekly(bars); // stamped on the last session of each week: days 6, 13, 19
    expect(weekly.map((w) => w.t)).toEqual([day(6), day(13), day(19)]);
    expect(frvpIndices(weekly, day(9), day(10) + DAY - 1, true)).toEqual({ from: 1, to: 1 }); // Wed-Thu of the second week
    expect(frvpIndices(weekly, day(6), day(8), true)).toEqual({ from: 0, to: 1 }); // Sunday of week 1 to Tuesday of week 2
    expect(frvpIndices(weekly, day(0), day(0), true)).toEqual({ from: 0, to: 0 }); // the first day of the first week
    expect(frvpIndices(weekly, day(7), day(7), true)).toEqual({ from: 1, to: 1 }); // Monday of week 2 is NOT in week 1
    expect(frvpIndices(weekly, day(30), day(40), true)).toBeNull();
    expect(frvpIndices(weekly, day(-30), day(-1), true)).toBeNull();
  });

  it("another timeframe: a range drawn on 1D still covers the whole last day on 4H, and on 1W the whole first week on 1D", () => {
    const h4: Bar[] = Array.from({ length: 6 * 14 }, (_, i) => ({ t: day(0) + i * 4 * 3600, o: 100, h: 101, l: 99, c: 100, v: 1 }));
    const [lo, hi] = frvpRange(frvp({ t0: day(10), t1: day(12) })); // drawn on daily bars
    expect(h4[frvpIndices(h4, lo, hi)?.to as number]?.t).toBe(day(12) + 20 * 3600); // the last 4H bar of day 12
    expect(h4[frvpIndices(h4, day(10), day(12))?.to as number]?.t).toBe(day(12)); // without the reach it stops at the first 4H bar of day 12
    // Drawn on weekly bars (stamped at the end): clicking the stamps of week 1 and week 2 covers both whole weeks on a daily chart.
    const weeklyDrawn = frvp({ t0: day(6), t1: day(13), ...barEdges(aggregateWeekly(bars), true) });
    expect(frvpRange(weeklyDrawn)).toEqual([day(0), day(14) - 1]);
    expect(frvpIndices(bars, ...frvpRange(weeklyDrawn))).toEqual({ from: 0, to: 13 });
  });

  it("bar edges: a start-stamped bar reaches forward, an end-stamped one backward, by the bar span minus one second", () => {
    expect(barEdges(bars, false)).toEqual({ pre: 0, post: DAY - 1 });
    expect(barEdges(bars, true)).toEqual({ pre: 0, post: DAY - 1 }); // daily bars: same as start-stamped
    expect(barEdges(aggregateWeekly(bars), true)).toEqual({ pre: 6 * DAY, post: DAY - 1 }); // weekly: the 6 days before the stamp and the stamp's own day
    expect(barEdges([], false)).toEqual({ pre: 0, post: DAY - 1 }); // no gap to measure: a day
  });
});

describe("FRVP: the profile of that range", () => {
  it("is the Volume Profile function applied to the bars inside (POC, VAH, VAL, totals)", () => {
    const d = frvp({ t0: day(2), t1: day(4) });
    const r = frvpCompute(bars, d);
    expect(r).not.toBeNull();
    expect([r?.from, r?.to]).toEqual([2, 4]);
    expect(r?.profile.total).toBeCloseTo(300 + 400 + 500, 8);
    expect(r?.profile).toEqual(volumeProfile(bars, 2, 4, { rows: 48 }));
    expect(r?.low).toBeCloseTo(101, 8); // lowest low of bars 2..4: 99 + 2
    expect(r?.high).toBeCloseTo(105, 8); // highest high: 101 + 4
    const p = r?.profile;
    expect(p && p.val <= p.poc && p.poc <= p.vah).toBe(true);
    expect(p && p.rows.filter((x) => x.inValueArea).reduce((s, x) => s + x.volume, 0)).toBeGreaterThanOrEqual(0.7 * (p?.total ?? 1));
  });

  it("does not change the bars it reads", () => {
    const copy = JSON.stringify(bars);
    frvpCompute(bars, frvp());
    frvpExtent(bars, frvp());
    expect(JSON.stringify(bars)).toBe(copy);
  });

  it("empty edges: no bar in range, no volume, a single bar, a flat bar", () => {
    expect(frvpCompute(bars, frvp({ t0: day(40), t1: day(50) }))).toBeNull();
    expect(frvpCompute([], frvp())).toBeNull();
    const noVol = bars.map((b) => ({ ...b, v: 0 }));
    expect(frvpCompute(noVol, frvp())).toBeNull(); // nothing to profile...
    expect(frvpExtent(noVol, frvp())).not.toBeNull(); // ...but the block still has a price extent
    const one = frvpCompute(bars, frvp({ t0: day(7), t1: day(7) }));
    expect([one?.from, one?.to]).toEqual([7, 7]);
    expect(one?.profile.total).toBeCloseTo(800, 8);
    const flat: Bar[] = [{ t: day(0), o: 5, h: 5, l: 5, c: 5, v: 10 }, { t: day(1), o: 5, h: 5, l: 5, c: 5, v: 30 }];
    const f = frvpCompute(flat, frvp({ t0: day(0), t1: day(1) }));
    expect(f?.profile.rows).toHaveLength(1);
    expect(f?.profile.poc).toBe(5);
    expect([f?.low, f?.high]).toEqual([5, 5]);
  });

  it("is recomputed from the bars of the timeframe that is loaded: same range, different bars, consistent totals", () => {
    const weekly = aggregateWeekly(bars);
    const week = frvp({ t0: day(0), t1: day(13) }); // two whole weeks, drawn on daily bars
    const onDaily = frvpCompute(bars, week);
    const onWeekly = frvpCompute(weekly, week, true);
    expect([onDaily?.from, onDaily?.to]).toEqual([0, 13]);
    expect([onWeekly?.from, onWeekly?.to]).toEqual([0, 1]);
    expect(onWeekly?.profile.total).toBeCloseTo(onDaily?.profile.total ?? -1, 6);
    expect(onWeekly?.low).toBeCloseTo(onDaily?.low ?? -1, 8);
    expect(onWeekly?.high).toBeCloseTo(onDaily?.high ?? -1, 8);
  });

  it("prefix test (no look-ahead): bars after the range do not change the profile, and new bars appended inside a still-open range only add", () => {
    const d = frvp({ t0: day(2), t1: day(10) });
    const a = frvpCompute(bars.slice(0, 11), d);
    const b = frvpCompute(bars, d);
    expect(b?.profile).toEqual(a?.profile);
    const open = frvp({ t0: day(15), t1: day(40) });
    const before = frvpCompute(bars.slice(0, 18), open)?.profile.total ?? 0;
    const after = frvpCompute(bars, open)?.profile.total ?? 0;
    expect(after).toBeGreaterThan(before);
  });
});

describe("FRVP: geometry and hit-testing", () => {
  const d = frvp(); // bars 2..12: x 20..120, prices 101..113: y 95..35

  it("the block spans the two times horizontally and the price extent of its bars vertically; the histogram takes a third; the POC line can extend", () => {
    const s = frvpScreen(d, proj());
    expect(s).toMatchObject({ left: 20, right: 120, top: 35, bottom: 95 });
    expect(s?.histRight).toBeCloseTo(20 + 100 * FRVP_WIDTH_SHARE, 10);
    expect(FRVP_WIDTH_SHARE).toBeGreaterThanOrEqual(0.3);
    expect(FRVP_WIDTH_SHARE).toBeLessThanOrEqual(0.35);
    expect(s?.pocRight).toBe(120);
    expect(frvpScreen({ ...d, extendPoc: true }, proj())?.pocRight).toBe(600);
    expect(frvpScreen({ ...d, extendPoc: true }, proj({ width: 50 }))?.pocRight).toBe(120); // never shorter than the block
    expect(frvpScreen(frvp({ t0: day(40), t1: day(50) }), proj())).toBeNull();
    expect(frvpScreen(d, proj({ bars: undefined }))).toBeNull();
    expect(frvpScreen(d, { ...proj(), x: () => Number.NaN })).toBeNull();
  });

  it("hits the left edge, the right edge, the border and the histogram; the empty middle and the outside are not hit (the chart can still pan there)", () => {
    const list: Drawing[] = [d];
    expect(hitTest(list, null, 20, 60, proj())).toEqual({ id: "d1", part: "a" });
    expect(hitTest(list, null, 24, 60, proj())).toEqual({ id: "d1", part: "a" }); // within tolerance
    expect(hitTest(list, null, 120, 60, proj())).toEqual({ id: "d1", part: "b" });
    expect(hitTest(list, "d1", 120, 60, proj())).toEqual({ id: "d1", part: "b" });
    expect(hitTest(list, null, 70, 35, proj())).toEqual({ id: "d1", part: "body" }); // top border
    expect(hitTest(list, null, 70, 95, proj())).toEqual({ id: "d1", part: "body" }); // bottom border
    expect(hitTest(list, null, 40, 60, proj())).toEqual({ id: "d1", part: "body" }); // histogram zone
    expect(hitTest(list, null, 90, 60, proj())).toBeNull(); // empty middle
    expect(hitTest(list, null, 200, 60, proj())).toBeNull();
    expect(hitTest(list, null, 70, 10, proj())).toBeNull();
    expect(hitTest(list, null, 20, 130, proj())).toBeNull(); // below the block even at the edge's x
    expect(hitTest(list, null, 40, 60, proj({ bars: undefined }))).toBeNull(); // no bars loaded: nothing to hit
  });

  it("a one-bar block has both edges on top of each other: the nearest one wins", () => {
    const one = [frvp({ t0: day(7), t1: day(7) })]; // x = 70; the block has no width, so a hit to the right of it picks the right edge
    expect(hitTest(one, null, 67, 60, proj())).toEqual({ id: "d1", part: "a" });
    expect(hitTest(one, null, 69, 60, proj())).toEqual({ id: "d1", part: "a" });
    expect(hitTest(one, null, 70, 60, proj())).toEqual({ id: "d1", part: "a" }); // dead centre: left edge by convention
    expect(hitTest(one, null, 76, 60, proj())).toEqual({ id: "d1", part: "b" });
  });

  it("the stamping of the loaded bars decides the extent (weekly view of a daily range)", () => {
    const weekly = aggregateWeekly(bars);
    const s = frvpScreen(frvp({ t0: day(9), t1: day(10) }), proj({ bars: weekly, endStamped: true }));
    // Wed-Thu of week 2 = the weekly bar stamped on day 13: its days 7..13 span 106..114
    expect(s?.top).toBeCloseTo(600 - 5 * 114, 8);
    expect(s?.bottom).toBeCloseTo(600 - 5 * 106, 8);
    expect(frvpScreen(frvp({ t0: day(9), t1: day(10) }), proj({ bars: weekly, endStamped: false }))).not.toBeNull(); // read as start-stamped it is a different (wrong) bar
  });

  it("several blocks at once: the one drawn last is picked first where they overlap, each keeps its own edges", () => {
    const two: Drawing[] = [frvp({ id: "d1" }), frvp({ id: "d2", t0: day(5), t1: day(15) })];
    expect(hitTest(two, null, 150, 60, proj())).toEqual({ id: "d2", part: "b" });
    expect(hitTest(two, null, 20, 60, proj())).toEqual({ id: "d1", part: "a" });
    expect(hitTest(two, null, 120, 60, proj())).toEqual({ id: "d1", part: "b" });
  });
});

describe("FRVP: editing", () => {
  const h4 = { pre: 0, post: 4 * 3600 - 1 };
  it("dragging an edge moves it and keeps the range ordered; each edge takes the reach of the timeframe it is dragged on", () => {
    expect(movePart(frvp(), "a", { t: day(4), p: 0 })).toMatchObject({ t0: day(4), t1: day(12), pre: 0, post: DAY - 1 });
    expect(movePart(frvp(), "b", { t: day(15), p: 0 }, h4)).toMatchObject({ t0: day(2), t1: day(15), post: 4 * 3600 - 1, pre: 0 });
    expect(movePart(frvp(), "a", { t: day(4), p: 0 }, { pre: 5, post: 9 })).toMatchObject({ pre: 5, post: DAY - 1 }); // the left edge only takes `pre`
    expect(movePart(frvp(), "a", { t: day(15), p: 0 })).toMatchObject({ t0: day(12), t1: day(15) }); // dragged past the other edge: swapped
    expect(movePart(frvp(), "b", { t: day(1), p: 0 })).toMatchObject({ t0: day(1), t1: day(2) });
    expect(movePart(frvp(), "body", { t: day(4), p: 0 })).toEqual(frvp());
    expect(movePart(frvp(), "b", { t: day(15), p: 0 }, { pre: 0, post: Number.NaN })).toMatchObject({ post: DAY - 1 });
    expect((movePart(frvp(), "b", { t: day(15), p: 0 }, { pre: 0, post: 1e12 }) as FrvpDrawing).post).toBe(MAX_SPAN);
  });

  it("dragging the body shifts both times by whole bars", () => {
    const t = translateDrawing(frvp(), 3, 999, bars) as FrvpDrawing;
    expect([t.t0, t.t1, t.pre, t.post]).toEqual([day(5), day(15), 0, DAY - 1]);
    const back = translateDrawing(frvp(), -2, 0, bars) as FrvpDrawing;
    expect([back.t0, back.t1]).toEqual([day(0), day(10)]);
  });

  it("labels", () => {
    expect(frvpLabel("POC", 123.4)).toBe("POC 123,40");
    expect(frvpLabel("VAH", 99.999)).toBe("VAH 100,00");
  });
});

describe("FRVP: persistence", () => {
  it("round-trips several blocks with every field", () => {
    const list: Drawing[] = [frvp({ id: "d1", extendPoc: true, color: "amber" }), frvp({ id: "d2", t0: day(5), t1: day(6), pre: 7, post: 4 * 3600 - 1 }), frvp({ id: "d3", pre: 0, post: 0 })];
    const back = parseDrawings(serializeDrawings(list));
    expect(back).toEqual(list);
    expect(nextDrawingId(back)).toBe("d4");
  });

  it("older lists (lines, trends, zones, Fibonacci) load unchanged next to profile blocks", () => {
    const mixed = JSON.stringify({
      v: 1,
      items: [
        { id: "d1", kind: "hline", color: "blue", p: 120, dashed: false },
        { id: "d2", kind: "rect", color: "green", a: { t: 1700000000, p: 10 }, b: { t: 1700600000, p: 12 }, extend: true },
        { id: "d3", kind: "frvp", color: "red", t0: 1700000000, t1: 1700600000, pre: 0, post: 86399, extendPoc: true },
      ],
    });
    expect(parseDrawings(mixed).map((x) => x.kind)).toEqual(["hline", "rect", "frvp"]);
  });

  it("a stored range is re-ordered, missing or absurd spans become 0 / the cap, flags are literal, and hostile entries are dropped", () => {
    const raw = JSON.stringify({
      v: 1,
      items: [
        { id: "d1", kind: "frvp", color: "blue", t0: 1700600000, t1: 1700000000 },
        { id: "d2", kind: "frvp", color: "blue", t0: 1700000000, t1: 1700600000, pre: -5, post: "x", extendPoc: "true" },
        { id: "d3", kind: "frvp", color: "blue", t0: 1700000000, t1: 1700600000, pre: 1e15, post: 1e15, extendPoc: true },
        { id: "d4", kind: "frvp", color: "blue", t0: "x", t1: 1700600000 },
        { id: "d5", kind: "frvp", color: "blue", t0: 0, t1: 1700600000 },
        { id: "d6", kind: "frvp", color: "blue", t0: 1700000000 },
        { id: "d7", kind: "frvp", color: "mauve", t0: 1700000000, t1: 1700600000 },
        { id: "d1", kind: "frvp", color: "blue", t0: 1700000000, t1: 1700600000 },
        { id: "d8", kind: "frvp", color: "blue", t0: Number.NaN, t1: 1700600000 },
      ],
    });
    const out = parseDrawings(raw) as FrvpDrawing[];
    expect(out.map((x) => x.id)).toEqual(["d1", "d2", "d3"]);
    expect([out[0]?.t0, out[0]?.t1, out[0]?.pre, out[0]?.post, out[0]?.extendPoc]).toEqual([1700000000, 1700600000, 0, 0, false]);
    expect([out[1]?.pre, out[1]?.post, out[1]?.extendPoc]).toEqual([0, 0, false]);
    expect([out[2]?.pre, out[2]?.post, out[2]?.extendPoc]).toEqual([MAX_SPAN, MAX_SPAN, true]);
  });
});
