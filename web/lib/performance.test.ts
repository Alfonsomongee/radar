import { describe, expect, it } from "vitest";
import { byHorizon, resultR, summarize } from "./performance";
import type { SignalEvent } from "./signals";

const sig = (id: string) => ({ id, trigger_price: 100, stop0: 95, r_usd: 5, blocked_by: null });
const e = (signal_id: string, type: string, price: number | null): SignalEvent => ({ signal_id, ts: "2026-11-10T21:00:00Z", type, price, detail: null });

describe("performance (STRATEGY §11)", () => {
  it("result in R with and without the X4 half sale", () => {
    expect(resultR(sig("a"), [e("a", "TRIGGERED", 100), e("a", "CLOSED", 110)])).toBe(2);
    expect(resultR(sig("a"), [e("a", "TRIGGERED", 100), e("a", "EARNINGS_REDUCE", 105), e("a", "CLOSED", 95)])).toBe(0);
    expect(resultR(sig("a"), [e("a", "TRIGGERED", 100)])).toBeNull();
  });

  it("summary: trigger rate, win rate, expectancy, profit factor, slippage", () => {
    const s = summarize(
      [sig("a"), sig("b"), sig("c"), sig("d")],
      [
        e("a", "TRIGGERED", 101), e("a", "CLOSED", 111),
        e("b", "TRIGGERED", 100), e("b", "CLOSED", 95),
        e("c", "EXPIRED", null),
      ],
    );
    expect(s.resolved).toBe(3);
    expect(s.triggerRate).toBeCloseTo(2 / 3, 10);
    expect(s.closed).toBe(2);
    expect(s.winRate).toBe(0.5);
    expect(s.expectancyR).toBeCloseTo(0.5, 10); // (2 + -1) / 2
    expect(s.profitFactor).toBe(2);
    expect(s.avgSlippage).toBeCloseTo(0.005, 10);
    expect(s.inReview).toBe(false);
  });

  it("averages by horizon", () => {
    const h = byHorizon([
      { signal_id: "a", horizon: 21, ret_usd: 0.1, ret_eur: 0.08, spy_ret_usd: 0.02, spy_ret_eur: 0.01, sector_ret_usd: 0.05, mfe_r: 2, mae_r: -0.5 },
      { signal_id: "b", horizon: 21, ret_usd: -0.04, ret_eur: null, spy_ret_usd: 0.02, spy_ret_eur: 0.01, sector_ret_usd: null, mfe_r: 0.2, mae_r: -1 },
    ]);
    expect(h[0]?.n).toBe(2);
    expect(h[0]?.retUsd).toBeCloseTo(0.03, 10);
    expect(h[0]?.vsSpyUsd).toBeCloseTo(0.01, 10);
    expect(h[0]?.vsSectorUsd).toBeCloseTo(0.05, 10);
    expect(h[0]?.retEur).toBeCloseTo(0.08, 10);
    expect(h[1]?.n).toBe(0);
  });
});
