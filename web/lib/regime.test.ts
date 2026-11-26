import { describe, expect, it } from "vitest";
import { ratioSeries, relative, ret, withSma } from "./regime";

const c = (xs: number[]) => xs.map((close, i) => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, close }));

describe("regime helpers", () => {
  it("returns and relative strength", () => {
    expect(ret(c([100, 110, 121]), 2)).toBeCloseTo(0.21, 10);
    expect(ret(c([100]), 2)).toBeNull();
    expect(relative(c([100, 120]), c([100, 110]), 1)).toBeCloseTo(0.1, 10);
  });

  it("ratio rebased to 100 and sma", () => {
    expect(ratioSeries(c([10, 12]), c([20, 20]))).toEqual([
      { date: "2026-01-01", value: 100 },
      { date: "2026-01-02", value: 120 },
    ]);
    expect(withSma(c([1, 3]), 2)[1]?.sma).toBe(2);
  });
});
