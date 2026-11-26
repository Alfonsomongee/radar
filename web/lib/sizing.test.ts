import { describe, expect, it } from "vitest";
import { type Holding, riskPerTrade, shares, size, targetWeight } from "./sizing";

const base = {
  regime: "RISK_ON" as const,
  burnIn: false,
  capitalEur: 50_000,
  eurusd: 1.1,
  trigger: 100,
  stop0: 93,
  sector: "Information Technology",
  holdings: [] as Holding[],
  newThisWeek: 0,
};

describe("sizing (STRATEGY §7)", () => {
  it("test_m2_burn_in_caps_risk", () => {
    expect(riskPerTrade("RISK_ON", false)).toBe(0.01);
    expect(riskPerTrade("RISK_ON", true)).toBe(0.005);
    expect(riskPerTrade("DEFENSIVE", true)).toBe(0.005);
  });

  it("test_m3_target_weight_is_8_33_pct", () => {
    for (const r of ["DEFENSIVE", "NEUTRAL", "RISK_ON"] as const) {
      expect(targetWeight(r)).toBeCloseTo(1 / 12, 10);
    }
    expect(targetWeight("STRESS")).toBe(0);
  });

  it("test_m4_min_of_risk_and_weight_floored", () => {
    // by risk: 50000*0.01*1.1/7 = 78.57; by weight: 50000*(1/12)*1.1/100 = 45.83
    expect(shares(50_000, 0.01, 1 / 12, 1.1, 7, 100)).toBe(45);
    // risk binds with a wide stop in NEUTRAL: 50000*0.0075*1.1/12 = 34.375
    expect(shares(50_000, 0.0075, 1 / 12, 1.1, 12, 100)).toBe(34);
    expect(shares(50_000, 0.01, 1 / 12, 1.1, 0, 100)).toBe(0);
  });

  it("test_m4_result_and_amounts", () => {
    const r = size(base);
    expect(r.shares).toBe(45);
    expect(r.limitedBy).toBe("weight");
    expect(r.notionalUsd).toBe(4500);
    expect(r.notionalEur).toBeCloseTo(4500 / 1.1, 6);
    expect(r.riskEur).toBeCloseTo((45 * 7) / 1.1, 6);
    expect(r.ok).toBe(true);
  });

  it("test_m4_zero_shares_blocks", () => {
    const r = size({ ...base, capitalEur: 500, trigger: 1000, stop0: 930 });
    expect(r.shares).toBe(0);
    expect(r.checks.find((c) => c.rule === "M4")?.passed).toBe(false);
  });

  it("test_m5_max_positions", () => {
    const h: Holding = { symbol: "X", sector: "Energy", shares: 1, price: 10, stop: 9 };
    const r = size({ ...base, regime: "DEFENSIVE", holdings: Array.from({ length: 6 }, () => h) });
    expect(r.checks.find((c) => c.rule === "M5")?.passed).toBe(false);
  });

  it("test_m6_sector_count_and_notional", () => {
    const h: Holding = { symbol: "X", sector: base.sector, shares: 1, price: 10, stop: 9 };
    expect(size({ ...base, holdings: [h, h, h] }).checks.find((c) => c.rule === "M6")?.passed).toBe(false);
    const big: Holding = { ...h, shares: 140, price: 100 }; // 14000/1.1 = 12727 EUR = 25.5 %
    expect(size({ ...base, holdings: [big] }).checks.find((c) => c.rule === "M6")?.passed).toBe(false);
  });

  it("test_m7_open_risk_limit", () => {
    // open risk (100-60)*100/1.1 = 3636 EUR = 7.3 %; plus 45*7/1.1 = 286 -> 7.8 % passes
    const h: Holding = { symbol: "X", sector: "Energy", shares: 100, price: 100, stop: 60 };
    expect(size({ ...base, holdings: [h] }).checks.find((c) => c.rule === "M7")?.passed).toBe(true);
    const h2: Holding = { ...h, stop: 55 }; // 4091 + 286 = 8.75 %
    expect(size({ ...base, holdings: [h2] }).checks.find((c) => c.rule === "M7")?.passed).toBe(false);
  });

  it("test_m9_new_entries_per_week", () => {
    expect(size({ ...base, newThisWeek: 3 }).checks.find((c) => c.rule === "M9")?.passed).toBe(true);
    expect(size({ ...base, newThisWeek: 4 }).checks.find((c) => c.rule === "M9")?.passed).toBe(false);
    expect(size({ ...base, regime: "STRESS" }).ok).toBe(false);
  });
});
