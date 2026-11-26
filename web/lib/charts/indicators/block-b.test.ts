import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { anchoredVwap, anchorIndexFor } from "./avwap";
import { fromCloses, linear, nonNull, walk } from "./bars.test-util";
import { volumeProfile } from "./volume-profile";

const bar = (t: number, o: number, h: number, l: number, c: number, v: number): Bar => ({ t, o, h, l, c, v });

describe("anchored VWAP", () => {
  it("matches a hand calculation and starts at the anchor", () => {
    const b = [bar(0, 1, 11, 9, 10, 100), bar(1, 1, 21, 19, 20, 100), bar(2, 1, 31, 29, 30, 200)];
    const a = anchoredVwap(b, 1);
    expect(a.vwap[0]).toBeNull();
    // typical prices 20 (v100) and 30 (v200): vwap = (2000 + 6000) / 300
    expect(a.vwap[1]).toBeCloseTo(20, 10);
    expect(a.vwap[2]).toBeCloseTo(8000 / 300, 10);
    // weighted population sd of {20 (w100), 30 (w200)}
    const m = 8000 / 300;
    const sd = Math.sqrt((100 * (20 - m) ** 2 + 200 * (30 - m) ** 2) / 300);
    expect(a.upper1[2]).toBeCloseTo(m + sd, 10);
    expect(a.lower2[2]).toBeCloseTo(m - 2 * sd, 10);
    expect(a.upper1[1]).toBeCloseTo(20, 10); // a single bar has no dispersion
  });

  it("bands are symmetric and ordered", () => {
    const b = fromCloses(walk(200, 3));
    const a = anchoredVwap(b, 20);
    for (let i = 21; i < 200; i++) {
      expect(a.upper2[i]!).toBeGreaterThanOrEqual(a.upper1[i]!);
      expect(a.upper1[i]!).toBeGreaterThanOrEqual(a.vwap[i]!);
      expect(a.vwap[i]! - a.lower1[i]!).toBeCloseTo(a.upper1[i]! - a.vwap[i]!, 9);
    }
  });

  it("zero volume gives null until volume appears; flat price has zero-width bands", () => {
    const b = [bar(0, 5, 5, 5, 5, 0), bar(1, 5, 5, 5, 5, 0), bar(2, 5, 5, 5, 5, 10), bar(3, 5, 5, 5, 5, 10)];
    const a = anchoredVwap(b, 0);
    expect(a.vwap).toEqual([null, null, 5, 5]);
    expect(a.upper2[3]).toBe(5);
    expect(nonNull(anchoredVwap(fromCloses([1, 2, 3], { volume: 0 }), 0).vwap)).toHaveLength(0);
  });

  it("skips non-finite bars and survives an anchor on the last bar or out of range", () => {
    const b = fromCloses([10, 11, 12, 13]);
    b[2] = { ...b[2]!, v: Number.NaN };
    const a = anchoredVwap(b, 0);
    expect(a.vwap[2]).toBeNull();
    expect(a.vwap[3]).not.toBeNull();
    expect(anchoredVwap(b, 3).vwap.slice(0, 3)).toEqual([null, null, null]);
    expect(nonNull(anchoredVwap(b, 99).vwap)).toHaveLength(0);
    expect(anchoredVwap([], 0).vwap).toEqual([]);
  });

  it("finds the anchor bar by time (first bar at or after) and rejects anchors after the data", () => {
    const b = [bar(100, 1, 1, 1, 1, 1), bar(200, 1, 1, 1, 1, 1), bar(300, 1, 1, 1, 1, 1)];
    expect(anchorIndexFor(b, 200)).toBe(1);
    expect(anchorIndexFor(b, 150)).toBe(1);
    expect(anchorIndexFor(b, 50)).toBe(0);
    expect(anchorIndexFor(b, 301)).toBeNull();
    expect(anchorIndexFor([], 1)).toBeNull();
    expect(anchorIndexFor(b, Number.NaN)).toBeNull();
  });
});

describe("Volume Profile", () => {
  it("POC and the 70 % value area on a hand-built distribution", () => {
    const b = [bar(0, 5, 10, 0, 5, 100), bar(1, 5, 6, 4, 5, 300)];
    const p = volumeProfile(b, 0, 1, { rows: 10 })!;
    expect(p.total).toBeCloseTo(400, 8);
    expect(p.rows.reduce((a, r) => a + r.volume, 0)).toBeCloseTo(400, 8);
    expect(p.rows[4]!.volume).toBeCloseTo(160, 8); // 10 from the wide bar + 150 from the narrow one
    expect(p.pocIndex).toBe(4);
    expect(p.poc).toBeCloseTo(4.5, 10);
    expect(p.val).toBe(4);
    expect(p.vah).toBe(6);
    expect(p.rows.filter((r) => r.inValueArea)).toHaveLength(2);
  });

  it("the value area holds at least 70 % of the volume and contains the POC", () => {
    const b = fromCloses(walk(300, 4), { spread: 0.7 }).map((x, i) => ({ ...x, v: 500 + ((i * 37) % 900) }));
    const p = volumeProfile(b, 0, 299)!;
    const va = p.rows.filter((r) => r.inValueArea).reduce((a, r) => a + r.volume, 0);
    expect(va / p.total).toBeGreaterThanOrEqual(0.7);
    expect(p.rows[p.pocIndex]!.inValueArea).toBe(true);
    expect(p.val).toBeLessThanOrEqual(p.poc);
    expect(p.vah).toBeGreaterThanOrEqual(p.poc);
    expect(p.rows.every((r, i) => i === 0 || r.lo >= p.rows[i - 1]!.lo)).toBe(true);
  });

  it("marks a high-volume node and a low-volume node between two peaks", () => {
    // two heavy clusters around 2 and 8 with a thin gap around 5
    const b = [bar(0, 2, 2.4, 1.6, 2, 1000), bar(1, 8, 8.4, 7.6, 8, 800), bar(2, 5, 10, 0, 5, 40)];
    const p = volumeProfile(b, 0, 2, { rows: 10 })!;
    expect(p.rows.some((r) => r.node === "hvn")).toBe(true);
    const lvn = p.rows.filter((r) => r.node === "lvn");
    expect(lvn.length).toBeGreaterThan(0);
    expect(lvn.every((r) => r.lo >= 3 && r.hi <= 7)).toBe(true);
  });

  it("flat range, single bar, zero volume and invalid input", () => {
    const flat = volumeProfile([bar(0, 5, 5, 5, 5, 10), bar(1, 5, 5, 5, 5, 20)], 0, 1)!;
    expect(flat.rows).toHaveLength(1);
    expect(flat.poc).toBe(5);
    expect(flat.total).toBe(30);
    expect(volumeProfile([bar(0, 1, 3, 1, 2, 5)], 0, 0, { rows: 4 })!.total).toBeCloseTo(5, 10);
    expect(volumeProfile(fromCloses([1, 2, 3], { volume: 0 }), 0, 2)).toBeNull();
    expect(volumeProfile([], 0, 0)).toBeNull();
    const bad = [bar(0, 1, Number.NaN, 1, 1, 5), bar(1, 1, 2, 1, 2, 5)];
    expect(volumeProfile(bad, 0, 1)!.total).toBeCloseTo(5, 10);
  });

  it("clamps and orders the range (visible range may exceed the data, from > to)", () => {
    const b = fromCloses(linear(50, 10, 20));
    const swapped = volumeProfile(b, 40, -5)!;
    expect([swapped.fromIndex, swapped.toIndex]).toEqual([0, 40]);
    const wide = volumeProfile(b, -5, 500)!;
    expect([wide.fromIndex, wide.toIndex]).toEqual([0, 49]);
    expect(volumeProfile(b, 100, 200)).toBeNull();
  });

  it("a restricted range only sees its own bars (Fixed Range)", () => {
    const b = fromCloses(linear(100, 10, 110), { spread: 0.5 });
    const first = volumeProfile(b, 0, 19)!;
    const last = volumeProfile(b, 80, 99)!;
    expect(first.vah).toBeLessThan(last.val);
  });
});
