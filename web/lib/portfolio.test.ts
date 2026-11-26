import { describe, expect, it } from "vitest";
import { summarize } from "./portfolio";

describe("summarize", () => {
  it("average cost and partial sale", () => {
    const s = summarize([
      { side: "buy", qty: 10, price: 100, fees: 2, eurusd: 1.1 },
      { side: "buy", qty: 10, price: 110, fees: 2, eurusd: 1.1 },
      { side: "sell", qty: 10, price: 120, fees: 2, eurusd: 1.2 },
    ]);
    expect(s.shares).toBe(10);
    expect(s.avgPriceUsd).toBeCloseTo(105.2, 6);
    expect(s.costEur).toBeCloseTo(1052 / 1.1, 6);
    expect(s.realizedEur).toBeCloseTo(1198 / 1.2 - 1052 / 1.1, 6);
  });

  it("fully closed", () => {
    const s = summarize([
      { side: "buy", qty: 5, price: 50, fees: 0, eurusd: 1 },
      { side: "sell", qty: 5, price: 40, fees: 0, eurusd: 1 },
    ]);
    expect(s.shares).toBe(0);
    expect(s.avgPriceUsd).toBeNull();
    expect(s.realizedEur).toBe(-50);
  });
});
