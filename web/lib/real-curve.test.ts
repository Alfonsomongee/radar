import { describe, expect, it } from "vitest";
import { realCurve } from "./real-curve";
import { benchmarkCurve } from "./wealth/benchmark";

const closes = {
  AAA: [
    { date: "2026-01-02", close: 10 },
    { date: "2026-01-09", close: 12 },
    { date: "2026-01-16", close: 15 },
  ],
};

describe("radar real portfolio curve", () => {
  it("values holdings at each close and tracks the net money put in", () => {
    const c = realCurve(
      [
        { symbol: "AAA", ts: "2026-01-02T15:00:00Z", side: "buy", qty: 10, price: 10, fees: 1 },
        { symbol: "AAA", ts: "2026-01-16T15:00:00Z", side: "sell", qty: 5, price: 15, fees: 1 },
      ],
      closes,
      ["2025-12-26", "2026-01-02", "2026-01-09", "2026-01-16"],
    );
    expect(c).toEqual([
      { date: "2026-01-02", value: 100, invested: 101 },
      { date: "2026-01-09", value: 120, invested: 101 },
      { date: "2026-01-16", value: 75, invested: 101 - 74 },
    ]);
  });
  it("gives an empty curve without fills and feeds the SPY comparison", () => {
    expect(realCurve([], closes, ["2026-01-02"])).toEqual([]);
    const c = realCurve([{ symbol: "AAA", ts: "2026-01-02", side: "buy", qty: 10, price: 10, fees: 0 }], closes, ["2026-01-02", "2026-01-09"]);
    const spy = benchmarkCurve(c, [
      { date: "2026-01-02", price: 500 },
      { date: "2026-01-09", price: 550 },
    ]);
    expect(spy[0]?.value).toBe(100);
    expect(spy[1]?.value).toBeCloseTo(110, 9);
  });
});
