import { describe, expect, it } from "vitest";
import { atr as legacyAtr, rsi as legacyRsi } from "@/lib/indicators";
import { fromCloses, walk } from "./bars.test-util";
import { atr, ema, highest, linregEnd, lowest, percentileRank, rma, rsi, slopeOf, sma, stdev, trueRange } from "./core";

describe("rolling statistics", () => {
  it("sma matches hand values and is null during warm-up", () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    expect(sma([1, 2], 5)).toEqual([null, null]);
    expect(sma([], 3)).toEqual([]);
  });

  it("a NaN (or null) inside the window blanks only the windows that contain it", () => {
    expect(sma([1, Number.NaN, 3, 4, 5], 2)).toEqual([null, null, null, 3.5, 4.5]);
    expect(sma([1, null, 3, 4], 2)).toEqual([null, null, null, 3.5]);
    expect(highest([1, Number.POSITIVE_INFINITY, 3, 4], 2)).toEqual([null, null, null, 4]);
  });

  it("population stdev, highest, lowest", () => {
    expect(stdev([1, 2, 3, 4], 4)[3]).toBeCloseTo(Math.sqrt(1.25), 10);
    expect(stdev([5, 5, 5], 3)[2]).toBe(0);
    expect(highest([1, 3, 2, 5], 3)).toEqual([null, null, 3, 5]);
    expect(lowest([4, 3, 2, 5], 3)).toEqual([null, null, 2, 2]);
  });

  it("linregEnd extrapolates a straight line exactly", () => {
    expect(linregEnd([1, 3, 5, 7, 9], 5)[4]).toBeCloseTo(9, 10);
    expect(linregEnd([4, 4, 4, 4], 4)[3]).toBeCloseTo(4, 10);
  });
});

describe("recursive smoothing", () => {
  it("ema seeds with the SMA of the first n values", () => {
    expect(ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });

  it("ema skips non-finite inputs keeping its state", () => {
    const e = ema([1, 2, 3, Number.NaN, 5], 3);
    expect(e).toEqual([null, null, 2, null, 3.5]);
  });

  it("rma is Wilder smoothing (alpha 1/n)", () => {
    expect(rma([2, 4, 6, 12], 3)).toEqual([null, null, 4, 4 + (12 - 4) / 3]);
  });

  it("leading nulls delay the seed instead of breaking it", () => {
    expect(ema([null, null, 1, 2, 3], 3)).toEqual([null, null, null, null, 2]);
  });
});

describe("ATR and RSI agree with the legacy /ticker indicators", () => {
  const closes = walk(300, 11);
  const bars = fromCloses(closes, { spread: 0.8 });
  const legacy = bars.map((b, i) => ({ date: String(i), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }));

  it("atr(14) equals lib/indicators atr bar by bar", () => {
    const [a, b] = [atr(bars, 14), legacyAtr(legacy, 14)];
    expect(a).toHaveLength(b.length);
    a.forEach((v, i) => (b[i] == null ? expect(v).toBeNull() : expect(v).toBeCloseTo(b[i] as number, 9)));
  });

  it("rsi(14) equals lib/indicators rsi bar by bar", () => {
    const [a, b] = [rsi(closes, 14), legacyRsi(closes, 14)];
    a.forEach((v, i) => (b[i] == null ? expect(v).toBeNull() : expect(v).toBeCloseTo(b[i] as number, 9)));
  });

  it("rsi edge cases: only gains -> 100, flat -> 50, and values stay within 0-100", () => {
    expect(rsi([1, 2, 3, 4, 5, 6], 3).at(-1)).toBe(100);
    expect(rsi([5, 5, 5, 5, 5, 5], 3).at(-1)).toBe(50);
    for (const v of rsi(closes, 14)) {
      if (v === null) continue;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });
});

describe("true range", () => {
  it("first bar is high-low (Pine) or null (Wilder), then the max of the three ranges", () => {
    const b = fromCloses([10, 20], { spread: 0 });
    expect(trueRange(b, true)).toEqual([0, 10]);
    expect(trueRange(b, false)).toEqual([null, 10]);
  });

  it("short series and non-finite bars do not throw", () => {
    expect(atr([], 14)).toEqual([]);
    expect(atr(fromCloses([1, 2, 3]), 14)).toEqual([null, null, null]);
    const b = fromCloses([1, 2, 3, 4]);
    b[2] = { ...(b[2] as (typeof b)[number]), h: Number.NaN };
    expect(trueRange(b, true)[2]).toBeNull();
  });
});

describe("helpers", () => {
  it("slopeOf compares with the previous value", () => {
    expect(slopeOf([null, 1, 2, 2, 1])).toEqual([null, null, "up", "flat", "down"]);
  });

  it("percentileRank ranks the last value in the lookback", () => {
    expect(percentileRank([1, 2, 3, 4, 5], 5)).toBe(100);
    expect(percentileRank([5, 4, 3, 2, 1], 5)).toBe(20);
    expect(percentileRank([null, 1], 5)).toBeNull();
  });
});
