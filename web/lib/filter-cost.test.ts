import { describe, expect, it } from "vitest";
import { COST_HORIZON, filterCosts, MIN_SAMPLE, ruleCodes, welch } from "./filter-cost";

const sig = (id: string, blocked_by: string | null) => ({ id, trigger_price: 100, stop0: 95, r_usd: 5, blocked_by });
const out = (signal_id: string, ret: number, spy = 0) => ({
  signal_id,
  horizon: COST_HORIZON,
  ret_usd: ret,
  ret_eur: null,
  spy_ret_usd: spy,
  spy_ret_eur: null,
  sector_ret_usd: null,
  mfe_r: null,
  mae_r: null,
});

describe("filter cost", () => {
  it("splits multi-rule blocks and puts the actionable group first", () => {
    expect(ruleCodes(null)).toEqual(["operable"]);
    expect(ruleCodes("M5, m9")).toEqual(["M5", "M9"]);
    const rows = filterCosts([sig("a", "V2"), sig("b", null), sig("c", "M5,M9")], [], []);
    expect(rows.map((r) => r.key)).toEqual(["operable", "M5", "M9", "V2"]);
    expect(rows.find((r) => r.key === "V2")?.verdict).toBe("insuficiente");
    expect(rows[0]?.verdict).toBeNull();
  });

  it("says a filter costs return when its shadows clearly beat the actionable signals", () => {
    const n = MIN_SAMPLE + 5;
    const sigs = [...Array.from({ length: n }, (_, i) => sig(`o${i}`, null)), ...Array.from({ length: n }, (_, i) => sig(`s${i}`, "REGIME"))];
    const outs = [
      ...Array.from({ length: n }, (_, i) => out(`o${i}`, 0.01 + (i % 5) * 0.002, 0.01)),
      ...Array.from({ length: n }, (_, i) => out(`s${i}`, 0.08 + (i % 5) * 0.002, 0.01)),
    ];
    const r = filterCosts(sigs, [], outs).find((x) => x.key === "REGIME");
    expect(r?.n).toBe(n);
    expect(r?.diff).toBeCloseTo(0.07, 9);
    expect(r?.verdict).toBe("cuesta");
  });

  it("Welch t needs two values per side", () => {
    expect(welch([1], [1, 2])).toBeNull();
    expect(welch([1, 2, 3], [1, 2, 3])).toBe(0);
  });
});
