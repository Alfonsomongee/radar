import { describe, expect, it } from "vitest";
import { forwardReturns, icWeek, ranks, spearman, summarizeIc } from "./ic";

describe("ranks", () => {
  it("gives tied values the mean rank", () => {
    expect(ranks([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4]);
  });
});

describe("spearman", () => {
  it("is 1 for a monotonic increase and -1 for a decrease, whatever the scale", () => {
    expect(spearman([1, 2, 3, 4], [10, 100, 1000, 10000])).toBeCloseTo(1);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1);
  });
  it("matches a hand-computed value", () => {
    // ranks x = 1..5, ranks y = 2,1,4,3,5 -> d = -1,1,-1,1,0 -> rho = 1 - 6*4/(5*24) = 0.8
    expect(spearman([1, 2, 3, 4, 5], [2, 1, 4, 3, 5])).toBeCloseTo(0.8);
  });
  it("is null with fewer than 3 pairs or no variance", () => {
    expect(spearman([1, 2], [1, 2])).toBeNull();
    expect(spearman([1, 1, 1], [1, 2, 3])).toBeNull();
  });
});

describe("forwardReturns / icWeek", () => {
  it("computes returns only for symbols with both prices", () => {
    const r = forwardReturns({ A: 100, B: 50, C: 10 }, { A: 110, B: 40 });
    expect(Object.keys(r)).toEqual(["A", "B"]);
    expect(r.A).toBeCloseTo(0.1);
    expect(r.B).toBeCloseTo(-0.2);
  });

  it("uses the eligible universe and skips missing factor values", () => {
    const sc = [
      { symbol: "A", eligible: true, conviction: 1, z: { Z_Q: 3 } },
      { symbol: "B", eligible: true, conviction: 2, z: { Z_Q: 2 } },
      { symbol: "C", eligible: true, conviction: 3, z: { Z_Q: 1 } },
      { symbol: "D", eligible: true, conviction: 4, z: null },
      { symbol: "X", eligible: false, conviction: 99, z: { Z_Q: -99 } },
    ];
    const w = icWeek("2026-01-02", sc, { A: 0.01, B: 0.02, C: 0.03, D: 0.04, X: -1 });
    expect(w.n).toBe(4);
    expect(w.ic.conviction).toBeCloseTo(1);
    expect(w.ic.Z_Q).toBeCloseTo(-1); // 3 pairs: D has no z
    expect(w.ic.Z_V).toBeNull();
  });
});

describe("summarizeIc", () => {
  it("averages the last window and counts the trailing non-positive run", () => {
    const s = summarizeIc([0.1, null, -0.1, 0, -0.2], 3);
    expect(s.weeks).toBe(4);
    expect(s.mean).toBeCloseTo((-0.1 + 0 - 0.2) / 3);
    expect(s.nonPositiveStreak).toBe(3);
  });
  it("is empty without data", () => {
    expect(summarizeIc([])).toEqual({ weeks: 0, mean: null, nonPositiveStreak: 0 });
  });
});
