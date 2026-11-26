import { describe, expect, it } from "vitest";
import { type Drawing, hitTest, movePart, parseDrawings, type Projector, serializeDrawings, translateDrawing } from "./drawings";
import { FIB_EXTENSIONS, FIB_LEVELS, type FibDrawing, fibBase, fibLabel, fibLevelList, fibLevelPrices, fibPrice, fibScreen, goldenPocket, levelText } from "./fibonacci";
import type { Bar } from "./types";

const DAY = 86_400;
const T0 = Date.parse("2024-01-02T00:00:00Z") / 1000;
const bars: Bar[] = Array.from({ length: 50 }, (_, i) => ({ t: T0 + i * DAY, o: 100, h: 110, l: 90, c: 100, v: 1 }));

/** A fib from A = (bar 10, 200) to B = (bar 30, 100): a down-move retraced upwards. */
const fib = (over: Partial<FibDrawing> = {}): FibDrawing => ({ id: "d1", kind: "fib", color: "blue", a: { t: T0 + 10 * DAY, p: 200 }, b: { t: T0 + 30 * DAY, p: 100 }, extendRight: false, reversed: false, showExtensions: false, ...over });
/** 10 px per bar from x = 0, 1 px per dollar going UP from y = 400 (y = 400 - price), 600 px wide. */
const proj = (over: Partial<Projector> = {}): Projector => ({ x: (t) => ((t - T0) / DAY) * 10, y: (p) => 400 - p, width: 600, ...over });

describe("Fibonacci levels", () => {
  it("default levels, with extensions on demand", () => {
    expect(FIB_LEVELS).toEqual([0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.786, 1]);
    expect(FIB_EXTENSIONS).toEqual([1.272, 1.618]);
    expect(fibLevelList(false)).toEqual([...FIB_LEVELS]);
    expect(fibLevelList(true)).toEqual([...FIB_LEVELS, 1.272, 1.618]);
  });

  it("linear: level 0 sits at B, level 1 at A, and p = pB + level * (pA - pB)", () => {
    const l = fibLevelPrices(fib(), false);
    const at = (level: number) => l.find((x) => x.level === level)?.price as number;
    expect(at(0)).toBe(100);
    expect(at(1)).toBe(200);
    expect(at(0.5)).toBe(150);
    expect(at(0.618)).toBeCloseTo(161.8, 10);
    expect(at(0.236)).toBeCloseTo(123.6, 10);
    expect(at(0.786)).toBeCloseTo(178.6, 10);
    expect(l.every((x) => x.extension === (x.level > 1))).toBe(true);
  });

  it("an up-move (A below B) is retraced downwards: level 0 at the high, 1 at the low", () => {
    const up = fib({ a: { t: T0 + 10 * DAY, p: 100 }, b: { t: T0 + 30 * DAY, p: 200 } });
    const at = (level: number) => fibLevelPrices(up, false).find((x) => x.level === level)?.price as number;
    expect(at(0)).toBe(200);
    expect(at(1)).toBe(100);
    expect(at(0.618)).toBeCloseTo(138.2, 10); // 200 - 0.618 * 100
  });

  it("extensions continue past A: 1.272 and 1.618", () => {
    const l = fibLevelPrices(fib({ showExtensions: true }), false);
    expect(l.find((x) => x.level === 1.272)?.price).toBeCloseTo(227.2, 10);
    expect(l.find((x) => x.level === 1.618)?.price).toBeCloseTo(261.8, 10);
    expect(l.filter((x) => x.extension)).toHaveLength(2);
  });

  it("reversed swaps 0 and 1 (level 0 at A, 1 at B)", () => {
    const r = fib({ reversed: true });
    expect(fibBase(r)).toEqual({ from: 200, to: 100 });
    const at = (level: number) => fibLevelPrices(r, false).find((x) => x.level === level)?.price as number;
    expect(at(0)).toBe(200);
    expect(at(1)).toBe(100);
    expect(at(0.618)).toBeCloseTo(138.2, 10);
    expect(fibLevelPrices(fib(), false).map((x) => x.price).sort((p, q) => p - q)).not.toEqual(fibLevelPrices(r, false).map((x) => x.price).sort((p, q) => p - q)); // the 0.618 line moved
  });

  it("logarithmic: exp(ln pB + level * (ln pA - ln pB)), the same percentage of the move on a log axis", () => {
    const logAt = (level: number) => fibPrice(100, 200, level, true);
    expect(logAt(0)).toBeCloseTo(100, 10);
    expect(logAt(1)).toBeCloseTo(200, 10);
    expect(logAt(0.5)).toBeCloseTo(Math.sqrt(100 * 200), 10); // geometric mean, 141.42
    expect(logAt(0.618)).toBeCloseTo(Math.exp(Math.log(100) + 0.618 * Math.log(2)), 10);
    expect(logAt(0.618)).toBeLessThan(fibPrice(100, 200, 0.618, false)); // below the linear 161.8
    expect(fibPrice(100, 200, 1.618, true)).toBeCloseTo(100 * 2 ** 1.618, 8);
    // through the drawing: the proj flag selects the space
    const d = fib();
    expect(fibLevelPrices(d, true).find((x) => x.level === 0.5)?.price).toBeCloseTo(Math.sqrt(100 * 200), 10);
  });

  it("falls back to linear when a price is not positive (log is undefined)", () => {
    expect(fibPrice(0, 200, 0.5, true)).toBe(100);
    expect(fibPrice(-5, 200, 0.5, true)).toBeCloseTo(97.5, 10);
    expect(fibPrice(100, 0, 0.25, true)).toBe(75);
  });

  it("flat drawing (A and B at the same price): every level collapses to that price", () => {
    for (const x of fibLevelPrices(fib({ b: { t: T0 + 30 * DAY, p: 200 } }), false)) expect(x.price).toBe(200);
  });

  it("labels read `level ($price)` with at most three decimals", () => {
    expect(levelText(0)).toBe("0");
    expect(levelText(0.5)).toBe("0.5");
    expect(levelText(0.236)).toBe("0.236");
    expect(levelText(1.272)).toBe("1.272");
    expect(levelText(1)).toBe("1");
    expect(fibLabel(0.618, 138.4)).toBe("0.618 ($138,40)");
  });
});

describe("Fibonacci geometry", () => {
  it("lines span from the left-most to the right-most point, or to the pane edge with Extender", () => {
    const s = fibScreen(fib(), proj());
    expect([s.left, s.right]).toEqual([100, 300]);
    expect(s.lines.find((l) => l.level === 0)?.y).toBe(300); // price 100
    expect(s.lines.find((l) => l.level === 1)?.y).toBe(200); // price 200
    const e = fibScreen(fib({ extendRight: true }), proj());
    expect(e.right).toBe(600);
    expect(fibScreen(fib({ extendRight: true }), proj({ width: 250 })).right).toBe(300); // never shorter than the drawing
    const swapped = fibScreen(fib({ a: { t: T0 + 30 * DAY, p: 200 }, b: { t: T0 + 10 * DAY, p: 100 } }), proj());
    expect([swapped.left, swapped.right]).toEqual([100, 300]);
  });

  it("the projector's log flag moves the levels", () => {
    const lin = fibScreen(fib(), proj()).lines.find((l) => l.level === 0.5)?.y as number;
    const log = fibScreen(fib(), proj({ log: true })).lines.find((l) => l.level === 0.5)?.y as number;
    expect(lin).toBe(250);
    expect(log).toBeCloseTo(400 - Math.sqrt(100 * 200), 10);
  });

  it("golden pocket sits between 0.618 and 0.65 (and follows reversal)", () => {
    const g = goldenPocket(fib(), proj());
    expect(g?.bottom).toBeCloseTo(400 - 161.8, 8);
    expect(g?.top).toBeCloseTo(400 - 165, 8);
    const gr = goldenPocket(fib({ reversed: true }), proj());
    expect(gr?.top).toBeCloseTo(400 - 138.2, 8); // level 0.618 of the reversed fib = 200 - 0.618 * 100
    expect(gr?.bottom).toBeCloseTo(400 - 135, 8); // level 0.65 = 135
    expect(goldenPocket(fib(), { ...proj(), y: () => Number.NaN })).toBeNull();
  });
});

describe("Fibonacci hit-testing and editing", () => {
  const list: Drawing[] = [fib()];

  it("hits a level line, the A-B diagonal, and the vertices of the selected drawing; misses elsewhere", () => {
    expect(hitTest(list, null, 200, 250, proj())).toEqual({ id: "d1", part: "body" }); // on the 0.5 line (y = 250)
    expect(hitTest(list, null, 200, 253, proj())).toEqual({ id: "d1", part: "body" }); // within tolerance
    expect(hitTest(list, null, 200, 268, proj())).toBeNull(); // between lines, far from the diagonal
    expect(hitTest(list, null, 450, 250, proj())).toBeNull(); // right of a non-extended drawing
    expect(hitTest(list, "d1", 100, 200, proj())).toEqual({ id: "d1", part: "a" });
    expect(hitTest(list, "d1", 300, 300, proj())).toEqual({ id: "d1", part: "b" });
    expect(hitTest(list, null, 100, 200, proj())?.part).toBe("body"); // not selected: the whole drawing is grabbed
    expect(hitTest(list, null, 400, 400, proj())).toBeNull();
  });

  it("Extender makes the right part of the lines hittable; extension levels only count when shown", () => {
    const ext = [fib({ extendRight: true })];
    expect(hitTest(ext, null, 500, 250, proj())).toEqual({ id: "d1", part: "body" });
    const y1272 = 400 - 227.2;
    expect(hitTest(list, null, 200, y1272, proj())).toBeNull();
    expect(hitTest([fib({ showExtensions: true })], null, 200, y1272, proj())).toEqual({ id: "d1", part: "body" });
  });

  it("log scale hits the log lines, not the linear ones", () => {
    const yLog = 400 - Math.sqrt(100 * 200);
    expect(hitTest(list, null, 200, yLog, proj({ log: true }))).toEqual({ id: "d1", part: "body" });
    expect(hitTest(list, null, 280, 221.4, proj())).toEqual({ id: "d1", part: "body" }); // the linear 0.786 line...
    expect(hitTest(list, null, 280, 221.4, proj({ log: true }))).toBeNull(); // ...is not where the log one is
  });

  it("moves a vertex, or the whole drawing by bars and dollars", () => {
    const m = movePart(fib(), "b", { t: T0 + 35 * DAY, p: 90 }) as FibDrawing;
    expect(m.b).toEqual({ t: T0 + 35 * DAY, p: 90 });
    expect(m.a.p).toBe(200);
    const t = translateDrawing(fib(), 5, -20, bars) as FibDrawing;
    expect(t.a).toEqual({ t: T0 + 15 * DAY, p: 180 });
    expect(t.b).toEqual({ t: T0 + 35 * DAY, p: 80 });
    expect(t.reversed).toBe(false);
  });
});

describe("Fibonacci persistence", () => {
  it("round-trips every field", () => {
    const d = fib({ extendRight: true, reversed: true, showExtensions: true, color: "violet" });
    expect(parseDrawings(serializeDrawings([d]))).toEqual([d]);
  });

  it("drawings saved before this tool (v1 lists with only lines, trends and zones) still load unchanged", () => {
    const legacy = JSON.stringify({
      v: 1,
      items: [
        { id: "d1", kind: "hline", color: "blue", p: 120, dashed: true },
        { id: "d2", kind: "trend", color: "amber", a: { t: 1700000000, p: 10 }, b: { t: 1700600000, p: 12 }, ray: true },
        { id: "d3", kind: "rect", color: "green", a: { t: 1700000000, p: 10 }, b: { t: 1700600000, p: 12 }, extend: false },
      ],
    });
    const out = parseDrawings(legacy);
    expect(out.map((d) => d.kind)).toEqual(["hline", "trend", "rect"]);
    expect(out[1]).toMatchObject({ ray: true });
  });

  it("missing flags default to off; malformed or hostile fibs are dropped without touching the rest", () => {
    const raw = JSON.stringify({
      v: 1,
      items: [
        { id: "d1", kind: "fib", color: "blue", a: { t: 1700000000, p: 10 }, b: { t: 1700600000, p: 12 } },
        { id: "d2", kind: "fib", color: "blue", a: { t: 1700000000, p: 10 } },
        { id: "d3", kind: "fib", color: "nope", a: { t: 1700000000, p: 10 }, b: { t: 1700600000, p: 12 } },
        { id: "d4", kind: "fib", color: "red", a: { t: 1700000000, p: -1 }, b: { t: 1700600000, p: 12 } },
        { id: "d5", kind: "fib", color: "red", a: { t: "x", p: 5 }, b: { t: 1700600000, p: 12 }, extendRight: true },
        { id: "d6", kind: "fib", color: "red", a: { t: 1700000000, p: 10 }, b: { t: 1700600000, p: 12 }, reversed: "yes", showExtensions: 1, extendRight: true },
        { id: "d1", kind: "fib", color: "red", a: { t: 1700000000, p: 10 }, b: { t: 1700600000, p: 12 } },
        { id: "d7", kind: "fibonacci", color: "red" },
      ],
    });
    const out = parseDrawings(raw);
    expect(out.map((d) => d.id)).toEqual(["d1", "d6"]);
    expect(out[0]).toMatchObject({ kind: "fib", extendRight: false, reversed: false, showExtensions: false });
    expect(out[1]).toMatchObject({ extendRight: true, reversed: false, showExtensions: false }); // only a literal true switches a flag on
    expect(parseDrawings("{broken")).toEqual([]);
  });
});
