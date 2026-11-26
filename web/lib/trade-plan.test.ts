import { describe, expect, it } from "vitest";
import { scenarioPrice, tradeResult } from "./trade-plan";

describe("trade calculator", () => {
  it("net result, return on cost and R multiple", () => {
    const t = tradeResult({ shares: 10, buy: 100, sell: 120, feesUsd: 2, eurusd: 1.1, r: 10 });
    expect(t.costUsd).toBe(1000);
    expect(t.grossUsd).toBe(200);
    expect(t.netUsd).toBe(198);
    expect(t.netEur).toBeCloseTo(180, 9);
    expect(t.ret).toBeCloseTo(198 / 1001, 9);
    expect(t.rMultiple).toBe(2);
  });

  it("a stop-out is a loss of 1R per share plus fees", () => {
    const t = tradeResult({ shares: 5, buy: 50, sell: scenarioPrice(50, 4, -1), feesUsd: 2, eurusd: null, r: 4 });
    expect(t.netUsd).toBe(-22);
    expect(t.rMultiple).toBe(-1);
    expect(t.netEur).toBeNull();
  });
});
