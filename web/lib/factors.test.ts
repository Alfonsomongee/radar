import { describe, expect, it } from "vitest";
import { blend, exposure, ols, solve, styleTilts, tilts, weeklyFactors, type FactorDay } from "./factors";
import { rng } from "./wealth/risk";

const day = (date: string, v: Partial<FactorDay> = {}): FactorDay => ({ date, mkt_rf: 0, smb: 0, hml: 0, rmw: 0, cma: 0, mom: 0, rf: 0, ...v });

describe("factor exposure", () => {
  it("compounds daily factors into weeks", () => {
    const w = weeklyFactors([day("2026-01-02", { mkt_rf: 0.5 }), day("2026-01-05", { mkt_rf: 0.01 }), day("2026-01-06", { mkt_rf: 0.02, rf: 0.001 })], ["2026-01-02", "2026-01-09", "2026-01-16"]);
    expect(w[0]?.mkt_rf).toBeCloseTo(1.01 * 1.02 - 1, 12);
    expect(w[0]?.rf).toBeCloseTo(0.001, 12);
    expect(w[1]).toBeNull();
  });

  it("solves linear systems and refuses singular ones", () => {
    expect(solve([[2, 1], [1, 3]], [3, 5])?.map((x) => +x.toFixed(9))).toEqual([0.8, 1.4]);
    expect(solve([[1, 2], [2, 4]], [1, 2])).toBeNull();
  });

  it("recovers known loadings from simulated data", () => {
    const u = rng(3);
    const n = 260;
    const f = Array.from({ length: n }, (_, i) => day(`w${i}`, { mkt_rf: (u() - 0.5) * 0.06, smb: (u() - 0.5) * 0.03, hml: (u() - 0.5) * 0.03, rmw: (u() - 0.5) * 0.02, cma: (u() - 0.5) * 0.02, mom: (u() - 0.5) * 0.04, rf: 0.0008 }));
    const r = f.map((x) => 0.0008 + 0.001 + 1.2 * x.mkt_rf - 0.4 * x.hml + 0.3 * x.mom + (u() - 0.5) * 0.004);
    const e = exposure(r, f);
    expect(e).not.toBeNull();
    expect(e?.loadings.mkt_rf).toBeCloseTo(1.2, 1);
    expect(e?.loadings.hml).toBeCloseTo(-0.4, 1);
    expect(e?.loadings.mom).toBeCloseTo(0.3, 1);
    expect(Math.abs(e?.loadings.smb ?? 1)).toBeLessThan(0.1);
    expect(e?.alphaWeekly).toBeCloseTo(0.001, 3);
    expect(e?.r2).toBeGreaterThan(0.9);
    expect(tilts(e!)).toEqual(["empresas caras (crecimiento)", "lo que viene subiendo (momentum)"]);
  });

  it("needs enough weeks and blends by weight", () => {
    expect(exposure([0.01, 0.02], [day("a"), day("b")])).toBeNull();
    expect(ols([1, 2, 3], [[1, 2, 3]])).toBeNull();
    const e = (m: number) => ({ loadings: { mkt_rf: m, smb: 0, hml: 0, rmw: 0, cma: 0, mom: 0 }, t: { mkt_rf: 9, smb: 0, hml: 0, rmw: 0, cma: 0, mom: 0 }, alphaWeekly: 0, alphaT: 0, r2: 1, weeks: 100 });
    expect(blend([{ weight: 3, e: e(1) }, { weight: 1, e: e(2) }])?.mkt_rf).toBeCloseTo(1.25, 12);
    expect(blend([])).toBeNull();
  });

  it("names at most two blended tilts", () => {
    expect(styleTilts({ mkt_rf: 1.1, smb: -0.3, hml: -0.2, rmw: 0.16, cma: 0, mom: 0.05 })).toEqual(["empresas grandes", "empresas caras (crecimiento)"]);
    expect(styleTilts({ mkt_rf: 1, smb: 0, hml: 0, rmw: 0, cma: 0, mom: 0 })).toEqual([]);
  });
});
