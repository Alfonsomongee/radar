import { describe, expect, it } from "vitest";
import { benchmarkCurve, inEur } from "./benchmark";

describe("same money in an index", () => {
  const curve = [
    { date: "2026-01-02", value: 1000, invested: 1000 },
    { date: "2026-01-09", value: 1100, invested: 1000 },
    { date: "2026-01-16", value: 1600, invested: 1500 },
  ];
  it("starts at your value, follows the index and adds your same contributions", () => {
    const b = benchmarkCurve(curve, [
      { date: "2026-01-01", price: 100 },
      { date: "2026-01-09", price: 110 },
      { date: "2026-01-15", price: 99 },
    ]);
    expect(b.map((x) => x.value)).toEqual([1000, 1100, 1100 * 0.9 + 500]);
  });
  it("skips dates before the first price", () => {
    const b = benchmarkCurve(curve, [{ date: "2026-01-09", price: 50 }]);
    expect(b[0]).toEqual({ date: "2026-01-09", value: 1100 });
    expect(b).toHaveLength(2);
  });
  it("converts a USD index to EUR with the ECB rate", () => {
    const e = inEur([{ date: "2026-01-02", price: 110 }], [{ date: "2026-01-01", price: 1.1 }]);
    expect(e[0]?.date).toBe("2026-01-02");
    expect(e[0]?.price).toBeCloseTo(100, 9);
    expect(inEur([{ date: "2025-12-31", price: 110 }], [{ date: "2026-01-01", price: 1.1 }])).toEqual([]);
  });
});
