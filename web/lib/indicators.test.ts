import { describe, expect, it } from "vitest";
import { atr, d50, type Ohlcv, rsi, sma, weekly } from "./indicators";

const bar = (date: string, c: number, h = c + 1, l = c - 1, v = 100): Ohlcv => ({ date, open: c, high: h, low: l, close: c, volume: v });

describe("indicators (STRATEGY §2.4)", () => {
  it("sma", () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
  });

  it("atr wilder seeded with the mean of the first n TR", () => {
    const b = [bar("2026-01-01", 10), bar("2026-01-02", 10), bar("2026-01-05", 12), bar("2026-01-06", 12)];
    // TR: -, 2, 3, 2 -> seed (2+3)/2 = 2.5 at i=2, then 2.5 + (2-2.5)/2 = 2.25
    expect(atr(b, 2)).toEqual([null, null, 2.5, 2.25]);
  });

  it("rsi edge cases: only gains -> 100, flat -> 50", () => {
    expect(rsi([1, 2, 3, 4], 2).slice(2)).toEqual([100, 100]);
    expect(rsi([5, 5, 5, 5], 2).slice(2)).toEqual([50, 50]);
  });

  it("rsi value", () => {
    // gains 0,1,0 losses 0,0,1 with n=2: seed g=(1+0)/2=0.5,l=(0+1)/2=0.5 at i=2 -> 50
    expect(rsi([1, 2, 1], 2)[2]).toBe(50);
  });

  it("d50 warm-up", () => {
    const b = Array.from({ length: 60 }, (_, i) => bar(`2026-01-${String(i + 1).padStart(2, "0")}`, 100 + i));
    const d = d50(b);
    expect(d[48]).toBeNull();
    expect(d[59]).toBeGreaterThan(0);
  });

  it("weekly aggregation", () => {
    const w = weekly([bar("2026-11-09", 10, 11, 9), bar("2026-11-10", 12, 13, 8), bar("2026-11-16", 14)]);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatchObject({ date: "2026-11-10", open: 10, high: 13, low: 8, close: 12, volume: 200 });
  });
});
