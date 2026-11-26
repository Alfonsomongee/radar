import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { fromCloses, lcg, linear, nonNull } from "./bars.test-util";
import { CIPHER_B, cipherB, cipherBDivergences, cipherBMoneyFlow, cipherBWaveTrend, divergencesUpTo } from "./cipherB";
import type { Series } from "./core";

const DAY = 86_400;
const T0 = Date.parse("2024-01-01T00:00:00Z") / 1000;

/** Random OHLC bars (deterministic). */
function ohlc(n: number, seed = 5, start = 100): Bar[] {
  const r = lcg(seed);
  const out: Bar[] = [];
  let prev = start;
  for (let i = 0; i < n; i++) {
    const o = prev * Math.exp((r() - 0.5) * 0.02);
    const c = o * Math.exp((r() - 0.5) * 0.05);
    out.push({ t: T0 + i * DAY, o, h: Math.max(o, c) * Math.exp(r() * 0.012), l: Math.min(o, c) * Math.exp(-r() * 0.012), c, v: 1_000_000 * (0.5 + r()) });
    prev = c;
  }
  return out;
}

/** WT2-like series made of V shapes (kind "low") or inverted V shapes ("high") at the given [index, value] centres: strict pivots there, flat elsewhere. */
function shape(n: number, kind: "low" | "high", centres: [number, number][], rest: number): Series {
  return Array.from({ length: n }, (_, i) => {
    let v = rest;
    for (const [c, val] of centres) {
      const w = val + (kind === "low" ? 6 : -6) * Math.abs(i - c);
      v = kind === "low" ? Math.min(v, w) : Math.max(v, w);
    }
    return v;
  });
}
/** Bars whose low (or high) at the given indexes is the given price and elsewhere stays far from it. */
function priced(n: number, kind: "low" | "high", at: [number, number][]): Bar[] {
  const m = new Map(at);
  return Array.from({ length: n }, (_, i) => {
    const p = m.get(i);
    const lo = kind === "low" ? (p ?? 200) : 40;
    const hi = kind === "high" ? (p ?? 50) : 210;
    return { t: T0 + i * DAY, o: 120, h: hi, l: lo, c: 120, v: 1000 };
  });
}

describe("Cipher B: WaveTrend (9, 12, 3)", () => {
  it("uses the documented parameters and warms up deterministically: wt1 from bar 27, wt2 from bar 29", () => {
    expect(CIPHER_B).toMatchObject({ n1: 9, n2: 12, maLen: 3, mfiPeriod: 60, mfiMult: 150, mfiPosY: 2.5, pivotRight: 3, minGap: 5, maxGap: 60 });
    const w = cipherBWaveTrend(ohlc(120, 3));
    expect(w.wt1.findIndex((v) => v !== null)).toBe(27); // esa from bar 8, de from 16, wt1 from 16 + 12 - 1
    expect(w.wt2.findIndex((v) => v !== null)).toBe(w.wt1.findIndex((v) => v !== null) + 2);
  });

  it("a steady ramp converges to ci = lag / (0.015 * lag) = 66.67, so wt1 = wt2 = 66.67 and wtVwap = 0", () => {
    const w = cipherBWaveTrend(fromCloses(linear(300, 100, 400), { spread: 0 })); // slope 1 per bar
    expect(w.wt1.at(-1)).toBeCloseTo(200 / 3, 3);
    expect(w.wt2.at(-1)).toBeCloseTo(200 / 3, 3);
    expect(w.wtVwap.at(-1) as number).toBeCloseTo(0, 3);
  });

  it("a flat series (de = 0 < 1e-10) gives ci = 0: no division by zero", () => {
    const w = cipherBWaveTrend(fromCloses(Array(80).fill(50), { spread: 0 }));
    expect(w.wt1.at(-1)).toBe(0);
    expect(w.wt2.at(-1)).toBe(0);
    expect(w.wtVwap.at(-1)).toBe(0);
  });

  it("short series: everything stays null, with the right length", () => {
    const c = cipherB(ohlc(20, 2));
    expect(nonNull(c.wt1)).toHaveLength(0);
    expect(nonNull(c.mfi)).toHaveLength(0);
    expect(c.wt1).toHaveLength(20);
    expect(c.divergences).toEqual([]);
    expect(c.bullCross.every((x) => !x)).toBe(true);
    const empty = cipherB([]);
    expect(empty.wt1).toEqual([]);
    expect(empty.divergences).toEqual([]);
  });

  it("non-finite bars give nulls, never NaN / Infinity, and the filters recover", () => {
    const b = ohlc(200, 4);
    b[100] = { ...(b[100] as Bar), c: Number.NaN, h: Number.POSITIVE_INFINITY };
    const c = cipherB(b);
    for (const s of [c.wt1, c.wt2, c.wtVwap, c.mfi]) for (const v of s) expect(v === null || Number.isFinite(v)).toBe(true);
    expect(c.mfi[100]).toBeNull();
    expect(c.wt1[100]).toBeNull();
    expect(c.wt1.at(-1)).not.toBeNull();
  });
});

describe("Cipher B: money flow (RSI+MFI)", () => {
  it("is SMA(60) of (close - open) / (high - low) * 150 minus 2.5, null for the first 59 bars", () => {
    const b: Bar[] = Array.from({ length: 80 }, (_, i) => ({ t: i, o: 10, h: 12, l: 8, c: 12, v: 1 })); // (12 - 10) / 4 * 150 = 75
    const m = cipherBMoneyFlow(b);
    expect(m.findIndex((v) => v !== null)).toBe(59);
    expect(m[59]).toBeCloseTo(72.5, 10);
    expect(m.at(-1)).toBeCloseTo(72.5, 10);
  });

  it("a flat bar (high === low) contributes 0 and never divides by zero", () => {
    const flat = fromCloses(Array(80).fill(5), { spread: 0 });
    expect(cipherBMoneyFlow(flat).at(-1)).toBeCloseTo(-2.5, 12);
    const mixed = Array.from({ length: 70 }, (_, i): Bar => (i % 2 ? { t: i, o: 5, h: 5, l: 5, c: 5, v: 1 } : { t: i, o: 10, h: 12, l: 8, c: 12, v: 1 }));
    for (const v of cipherBMoneyFlow(mixed)) expect(v === null || Number.isFinite(v)).toBe(true);
  });
});

describe("Cipher B: crosses", () => {
  const wave = Array.from({ length: 400 }, (_, i) => 100 + 15 * Math.sin(i / 8));
  const c = cipherB(fromCloses(wave));

  it("a cycle gives bullish and bearish crosses that match the WT1 / WT2 ordering", () => {
    expect(c.bullCross.some(Boolean) && c.bearCross.some(Boolean)).toBe(true);
    for (let i = 1; i < wave.length; i++) {
      if (c.bullCross[i]) {
        expect(c.wt1[i - 1] as number).toBeLessThanOrEqual(c.wt2[i - 1] as number);
        expect(c.wt1[i] as number).toBeGreaterThan(c.wt2[i] as number);
        expect(c.bearCross[i]).toBe(false);
      }
      if (c.bearCross[i]) {
        expect(c.wt1[i - 1] as number).toBeGreaterThanOrEqual(c.wt2[i - 1] as number);
        expect(c.wt1[i] as number).toBeLessThan(c.wt2[i] as number);
      }
    }
  });

  it("a cross is strong only in oversold (wt2 <= -53, bullish) or overbought (wt2 >= 53, bearish) territory", () => {
    expect(c.strongBull.some(Boolean)).toBe(true);
    expect(c.strongBear.some(Boolean)).toBe(true);
    for (let i = 0; i < wave.length; i++) {
      expect(c.strongBull[i] ? c.bullCross[i] && (c.wt2[i] as number) <= -53 : true).toBe(true);
      expect(c.strongBear[i] ? c.bearCross[i] && (c.wt2[i] as number) >= 53 : true).toBe(true);
      if (c.bullCross[i] && (c.wt2[i] as number) <= -53) expect(c.strongBull[i]).toBe(true);
      if (c.bearCross[i] && (c.wt2[i] as number) >= 53) expect(c.strongBear[i]).toBe(true);
    }
  });
});

describe("Cipher B: divergences on WT2", () => {
  const N = 60;
  it("regular bullish: lower price low, higher WT2 low, first pivot below zero; confirmed k = 3 bars after the second pivot", () => {
    const wt2 = shape(N, "low", [[15, -40], [30, -30]], 10);
    const bars = priced(N, "low", [[15, 100], [30, 95]]);
    const d = cipherBDivergences(bars, wt2);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ type: "REG_BULL", p1Index: 15, p2Index: 30, p1Value: -40, p2Value: -30, p1Price: 100, p2Price: 95, confirmedAtIndex: 33 });
    expect(d[0]?.p1Time).toBe(T0 + 15 * DAY);
    expect(d[0]?.p2Time).toBe(T0 + 30 * DAY);
  });

  it("hidden bullish: higher price low, lower WT2 low", () => {
    const d = cipherBDivergences(priced(N, "low", [[15, 95], [30, 100]]), shape(N, "low", [[15, -30], [30, -40]], 10));
    expect(d.map((x) => x.type)).toEqual(["HID_BULL"]);
  });

  it("regular bearish: higher price high, lower WT2 high, first pivot above zero; hidden bearish is the mirror", () => {
    const reg = cipherBDivergences(priced(N, "high", [[15, 100], [30, 110]]), shape(N, "high", [[15, 40], [30, 30]], -10));
    expect(reg.map((x) => x.type)).toEqual(["REG_BEAR"]);
    const hid = cipherBDivergences(priced(N, "high", [[15, 110], [30, 100]]), shape(N, "high", [[15, 30], [30, 40]], -10));
    expect(hid.map((x) => x.type)).toEqual(["HID_BEAR"]);
  });

  it("needs the first pivot on the right side of zero", () => {
    expect(cipherBDivergences(priced(N, "low", [[15, 100], [30, 95]]), shape(N, "low", [[15, 5], [30, 8]], 30))).toEqual([]);
    expect(cipherBDivergences(priced(N, "high", [[15, 100], [30, 110]]), shape(N, "high", [[15, -5], [30, -8]], -30))).toEqual([]);
  });

  it("pivots must be 5..60 bars apart", () => {
    const wt2 = (gap: number) => shape(100, "low", [[10, -40], [10 + gap, -38]], 10);
    const px = (gap: number) => priced(100, "low", [[10, 100], [10 + gap, 95]]);
    expect(cipherBDivergences(px(4), wt2(4))).toEqual([]);
    expect(cipherBDivergences(px(5), wt2(5))).toHaveLength(1);
    expect(cipherBDivergences(px(60), wt2(60))).toHaveLength(1);
    expect(cipherBDivergences(px(61), wt2(61))).toEqual([]);
  });

  it("a pivot is not valid with ties or without k bars on its right", () => {
    // The second low is the very last bars: not confirmed yet, so no divergence.
    const wt2 = shape(33, "low", [[15, -40], [31, -30]], 10);
    expect(cipherBDivergences(priced(33, "low", [[15, 100], [31, 95]]), wt2)).toEqual([]);
    const tied = shape(N, "low", [[15, -40], [30, -30]], 10);
    tied[31] = tied[30] as number; // a tie makes the second low a non-strict pivot
    expect(cipherBDivergences(priced(N, "low", [[15, 100], [30, 95]]), tied)).toEqual([]);
  });

  it("divergencesUpTo keeps only what was confirmed by that bar", () => {
    const d = cipherBDivergences(priced(N, "low", [[15, 100], [30, 95]]), shape(N, "low", [[15, -40], [30, -30]], 10));
    expect(divergencesUpTo(d, 32)).toEqual([]);
    expect(divergencesUpTo(d, 33)).toHaveLength(1);
  });
});

describe("Cipher B: causality (no look-ahead, no repainting)", () => {
  const bars = ohlc(500, 11);
  const full = cipherB(bars);

  it("prefix test: every value and every flag at bar i is the same when only bars <= i exist", () => {
    for (const m of [80, 150, 233, 340, 499]) {
      const p = cipherB(bars.slice(0, m + 1));
      expect(p.wt1).toEqual(full.wt1.slice(0, m + 1));
      expect(p.wt2).toEqual(full.wt2.slice(0, m + 1));
      expect(p.wtVwap).toEqual(full.wtVwap.slice(0, m + 1));
      expect(p.mfi).toEqual(full.mfi.slice(0, m + 1));
      expect(p.bullCross).toEqual(full.bullCross.slice(0, m + 1));
      expect(p.bearCross).toEqual(full.bearCross.slice(0, m + 1));
      expect(p.strongBull).toEqual(full.strongBull.slice(0, m + 1));
      expect(p.strongBear).toEqual(full.strongBear.slice(0, m + 1));
      expect(p.divergences).toEqual(full.divergences.filter((d) => d.confirmedAtIndex <= m));
    }
  });

  it("the random walk produces divergences to test against (otherwise the checks above would be vacuous)", () => {
    expect(full.divergences.length).toBeGreaterThan(3);
    expect(new Set(full.divergences.map((d) => d.type)).size).toBeGreaterThan(1);
  });

  it("no repainting: appending 1 or 10 extreme candles leaves every earlier value and divergence untouched", () => {
    const n = 300;
    const base = cipherB(bars.slice(0, n));
    const last = bars[n - 1] as Bar;
    for (const count of [1, 10]) {
      const extra: Bar[] = Array.from({ length: count }, (_, k) => {
        const px = last.c * (k % 2 ? 0.55 : 1.8);
        return { t: last.t + (k + 1) * DAY, o: px, h: px * 1.4, l: px * 0.5, c: px * (k % 2 ? 1.3 : 0.6), v: 9e9 };
      });
      const ext = cipherB([...bars.slice(0, n), ...extra]);
      expect(ext.wt1.slice(0, n)).toEqual(base.wt1);
      expect(ext.wt2.slice(0, n)).toEqual(base.wt2);
      expect(ext.mfi.slice(0, n)).toEqual(base.mfi);
      expect(ext.bullCross.slice(0, n)).toEqual(base.bullCross);
      // everything announced before the new candles is still there, byte for byte
      expect(ext.divergences.filter((d) => d.confirmedAtIndex < n)).toEqual(base.divergences);
    }
  });
});
