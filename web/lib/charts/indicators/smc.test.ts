import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { linear, walk } from "./bars.test-util";
import { analyzeSmc, OB_LOOKBACK, openFvgs, recentOrderBlocks, SMC_PIVOT_K } from "./smc";

const DAY = 86_400;
/** Bars hugging the close (high/low = close +/- 0.1) with the open on the side that makes down candles bearish. */
function path(closes: number[]): Bar[] {
  return closes.map((c, i) => {
    const prev = i > 0 ? (closes[i - 1] as number) : c;
    return { t: i * DAY, o: c < prev ? c + 0.05 : c - 0.05, h: c + 0.1, l: c - 0.1, c, v: 1000 };
  });
}
const raw = (i: number, o: number, h: number, l: number, c: number): Bar => ({ t: i * DAY, o, h, l, c, v: 1000 });

// k = 2 keeps the hand-built paths short; the default (5) is exercised by the property test.
const K = { k: 2, fvgMinAtr: 0 };
// up 10->20, down to 14, up to 24 (breaks 20.1), down to 12 (breaks 13.9), up to 26 (breaks 24.1)
const zigzag = [...linear(11, 10, 20), ...linear(6, 19, 14), ...linear(11, 15, 24), ...linear(13, 23, 12), ...linear(14, 13, 26)];

describe("SMC Lite: market structure", () => {
  it("documents k = 5: pivots are confirmed 5 bars late", () => {
    expect(SMC_PIVOT_K).toBe(5);
    const a = analyzeSmc(path(zigzag), K);
    expect(a.pivots.every((p) => p.confirmedIndex === p.index + 2)).toBe(true);
    expect(analyzeSmc(path(zigzag)).k).toBe(5);
  });

  it("first break is a BOS, a break against the trend is a CHoCH", () => {
    const a = analyzeSmc(path(zigzag), K);
    expect(a.structure.map((e) => `${e.type} ${e.dir}`)).toEqual(["BOS bull", "CHoCH bear", "CHoCH bull"]);
    const first = a.structure[0]!;
    expect(first.level).toBeCloseTo(20.1, 8);
    expect(first.swingIndex).toBe(10);
    expect(first.index).toBeGreaterThan(first.swingIndex + 2); // never on or before the confirmation bar
  });

  it("a break WITH the trend after a pullback is a BOS, and breaks are by close, not by wick", () => {
    const c = [...zigzag.slice(0, 28), ...linear(8, 23, 19), ...linear(14, 20, 30)];
    const a = analyzeSmc(path(c), K);
    expect(a.structure.slice(0, 2).map((e) => `${e.type} ${e.dir}`)).toEqual(["BOS bull", "BOS bull"]);
    // a wick above the swing high that closes below it is not a break
    const bars = path([...linear(11, 10, 20), ...linear(6, 19, 14), 15, 16]);
    bars.push(raw(bars.length, 16, 21, 15.5, 17));
    expect(analyzeSmc(bars, K).structure).toEqual([]);
  });

  it("Strong/Weak levels follow the trend since the last break", () => {
    const bull = analyzeSmc(path(zigzag.slice(0, 32)), K);
    expect(bull.levels.trend).toBe(1);
    expect(bull.levels.top?.label).toBe("Weak High");
    expect(bull.levels.bottom?.label).toBe("Strong Low");
    const bear = analyzeSmc(path(zigzag.slice(0, 44)), K);
    expect(bear.levels.trend).toBe(-1);
    expect(bear.levels.top?.label).toBe("Strong High");
    expect(bear.levels.bottom?.label).toBe("Weak Low");
    expect(bear.levels.top!.price).toBeGreaterThanOrEqual(bear.levels.bottom!.price);
    expect(analyzeSmc(path(linear(30, 10, 11)), K).levels).toEqual({ trend: 0, top: null, bottom: null });
  });
});

describe("SMC Lite: fair value gaps", () => {
  const gapUp = [raw(0, 9.5, 10, 9, 9.8), raw(1, 10, 14, 10, 13), raw(2, 13, 15, 12, 14)]; // gap 10..12
  it("detects a bullish gap and keeps it open while price stays above its bottom", () => {
    const bars = [...gapUp, raw(3, 14, 15, 11, 12.5)];
    const g = analyzeSmc(bars, K).fvg;
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ dir: "bull", bottom: 10, top: 12, index: 2, startIndex: 0, mitigatedIndex: null });
    expect(openFvgs(analyzeSmc(bars, K))).toHaveLength(1);
  });

  it("is mitigated when a later bar trades back to the bottom of the gap", () => {
    const g = analyzeSmc([...gapUp, raw(3, 14, 15, 11, 12.5), raw(4, 12.5, 13, 9.5, 10)], K).fvg[0]!;
    expect(g.mitigatedIndex).toBe(4);
    expect(openFvgs(analyzeSmc([...gapUp, raw(3, 14, 15, 11, 12.5), raw(4, 12.5, 13, 9.5, 10)], K))).toHaveLength(0);
  });

  it("detects a bearish gap (mirror) and mitigation by a high through its top", () => {
    const down = [raw(0, 20, 21, 19, 19.2), raw(1, 19, 19, 15, 16), raw(2, 16, 17, 14, 15)]; // gap 17..19
    const g = analyzeSmc(down, K).fvg[0]!;
    expect(g).toMatchObject({ dir: "bear", top: 19, bottom: 17, mitigatedIndex: null });
    expect(analyzeSmc([...down, raw(3, 15, 19.5, 15, 18)], K).fvg[0]!.mitigatedIndex).toBe(3);
  });

  it("ignores overlapping candles and gaps smaller than 10 % of ATR; flat bars do not break it", () => {
    expect(analyzeSmc([raw(0, 1, 2, 0.5, 1.5), raw(1, 1.5, 3, 1, 2.5), raw(2, 2.5, 3.5, 1.8, 3)], K).fvg).toEqual([]);
    // after 20 wide bars (ATR about 8) a 0.01 gap is noise: filtered by default, reported with the filter off
    const wide = Array.from({ length: 20 }, (_, i) => raw(i, 100, 104, 96, 100));
    const tiny = [...wide, raw(20, 99, 100, 96, 99), raw(21, 99, 103, 98, 102), raw(22, 102, 104, 100.01, 103)];
    expect(analyzeSmc(tiny, { k: 2 }).fvg).toEqual([]);
    expect(analyzeSmc(tiny, K).fvg).toHaveLength(1);
    const flat = Array.from({ length: 20 }, (_, i) => raw(i, 5, 5, 5, 5));
    expect(analyzeSmc(flat, K).fvg).toEqual([]);
  });
});

describe("SMC Lite: order blocks", () => {
  it("a bullish break gives an order block on the last bearish candle at the leg's low; it is mitigated by a close below it", () => {
    const a = analyzeSmc(path(zigzag.slice(0, 40)), K);
    const ob = a.orderBlocks[0]!;
    expect(ob.dir).toBe("bull");
    expect(ob.breakIndex).toBe(a.structure[0]!.index);
    expect(ob.index).toBeGreaterThanOrEqual(a.structure[0]!.swingIndex);
    expect(ob.index).toBeLessThanOrEqual(a.structure[0]!.index);
    expect(ob.bottom).toBeLessThan(ob.top);
    expect(ob.mitigatedIndex).not.toBeNull(); // the later fall to 12 closes below the block
    expect(OB_LOOKBACK).toBe(5);
  });

  it("recentOrderBlocks keeps only unmitigated ones, per side, newest last", () => {
    const a = analyzeSmc(path(zigzag.slice(0, 32)), K);
    const r = recentOrderBlocks(a, 2);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((o) => o.mitigatedIndex === null)).toBe(true);
    expect(recentOrderBlocks(analyzeSmc(path(zigzag), K), 1).filter((o) => o.dir === "bull").length).toBeLessThanOrEqual(1);
  });
});

describe("Liquidity sweeps", () => {
  const base = path([20, 18, 16, 14, 12, 14, 16, 18]); // swing low at index 4 (11.9), confirmed at 6
  it("a wick through a swing low that closes back above it is a bullish sweep, once", () => {
    const bars = [...base, raw(8, 17, 17.2, 11.5, 13), raw(9, 13, 14, 11.4, 13.5)];
    const s = analyzeSmc(bars, K).sweeps;
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ dir: "bull", pivotIndex: 4, index: 8, extreme: 11.5 });
    expect(s[0]!.level).toBeCloseTo(11.9, 8);
  });

  it("closing beyond the level is a break, not a sweep, and consumes the level", () => {
    const bars = [...base, raw(8, 17, 17.2, 11, 11.2), raw(9, 11.2, 14, 11, 13)];
    expect(analyzeSmc(bars, K).sweeps).toEqual([]);
  });

  it("detects the bearish mirror at a swing high", () => {
    const up = path([10, 12, 14, 16, 18, 16, 14, 12]); // swing high at 4 (18.1)
    const s = analyzeSmc([...up, raw(8, 13, 18.6, 12.8, 17)], K).sweeps;
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ dir: "bear", pivotIndex: 4, index: 8, extreme: 18.6 });
  });

  it("does not use a pivot before its confirmation bar", () => {
    // the dip at index 4 only becomes a pivot at index 6: a wick at index 5 cannot sweep it
    const bars = [...path([20, 18, 16, 14, 12]), raw(5, 13, 13.5, 11, 12.5), ...path([14, 16, 18]).map((b, i) => ({ ...b, t: (6 + i) * DAY }))];
    expect(analyzeSmc(bars, K).sweeps).toEqual([]);
  });
});

describe("robustness and no-repainting", () => {
  it("empty, short, flat and NaN inputs return empty layers without throwing", () => {
    for (const bars of [[], path([1, 2, 3]), path(Array(40).fill(5))]) {
      const a = analyzeSmc(bars);
      expect(a.structure).toEqual([]);
      expect(a.sweeps).toEqual([]);
    }
    const b = path(walk(120, 8));
    b[60] = { ...b[60]!, h: Number.NaN, c: Number.NaN };
    expect(() => analyzeSmc(b)).not.toThrow();
  });

  it("appending bars never changes or removes an earlier event (default k = 5, random data)", () => {
    const bars = path(walk(500, 31, 100, 2.5));
    const full = analyzeSmc(bars);
    expect(full.structure.length).toBeGreaterThan(3); // the data actually exercises the logic
    for (const cut of [120, 220, 330, 450]) {
      const part = analyzeSmc(bars.slice(0, cut));
      expect(part.pivots).toEqual(full.pivots.filter((p) => p.confirmedIndex < cut));
      expect(part.structure).toEqual(full.structure.filter((e) => e.index < cut));
      expect(part.sweeps).toEqual(full.sweeps.filter((s) => s.index < cut));
      const strip = (g: { mitigatedIndex: number | null }) => ({ ...g, mitigatedIndex: null });
      expect(part.fvg.map(strip)).toEqual(full.fvg.filter((g) => g.index < cut).map(strip));
      expect(part.orderBlocks.map(strip)).toEqual(full.orderBlocks.filter((o) => o.breakIndex < cut).map(strip));
      // mitigation seen so far agrees with the full run
      for (const g of part.fvg) if (g.mitigatedIndex !== null) expect(full.fvg.find((x) => x.index === g.index)?.mitigatedIndex).toBe(g.mitigatedIndex);
    }
  });

  it("every swing label lags its pivot by exactly k bars", () => {
    const a = analyzeSmc(path(walk(300, 5, 100, 2)));
    expect(a.pivots.length).toBeGreaterThan(5);
    expect(a.pivots.every((p) => p.confirmedIndex - p.index === SMC_PIVOT_K)).toBe(true);
    expect(a.structure.every((e) => e.index > e.swingIndex + SMC_PIVOT_K)).toBe(true);
  });
});
