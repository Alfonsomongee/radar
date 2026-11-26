import { describe, expect, it } from "vitest";
import { inPeriod, parsePeriod, periodChange, type CurvePoint } from "./period";

const curve: CurvePoint[] = [
  { date: "2025-10-03", value: 10_000, invested: 10_000 },
  { date: "2026-08-07", value: 11_000, invested: 10_000 },
  { date: "2026-10-09", value: 12_000, invested: 10_500 },
  { date: "2026-11-13", value: 13_000, invested: 11_500 },
];

describe("wealth periods", () => {
  it("starts at the last point on or before the period start", () => {
    expect(inPeriod(curve, "1m").map((p) => p.date)).toEqual(["2026-10-09", "2026-11-13"]);
    expect(inPeriod(curve, "3m")[0]?.date).toBe("2026-08-07");
    expect(inPeriod(curve, "max")).toHaveLength(4);
  });
  it("discounts contributions from the gain", () => {
    const c = periodChange(inPeriod(curve, "1m"));
    expect(c?.gain).toBe(0); // +1.000 of value, all of it new money
    const y = periodChange(curve);
    expect(y?.gain).toBe(1_500);
    expect(y?.pct).toBeCloseTo(1_500 / 11_500, 6);
  });
  it("needs two points and parses unknown periods to the default", () => {
    expect(periodChange(curve.slice(0, 1))).toBeNull();
    expect(parsePeriod("x")).toBe("1a");
    expect(parsePeriod("3m")).toBe("3m");
  });
});
