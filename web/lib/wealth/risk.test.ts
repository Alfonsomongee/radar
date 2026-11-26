import { describe, expect, it } from "vitest";
import { beta, covariance, fillWithBeta, fridays, maxDrawdown, monteCarlo, path, priceAt, recentMonthly, riskContributions, rng, scenarioMoves, studentT, usdToEur, weeklyReturns } from "./risk";

describe("risk of the current mix", () => {
  it("reads the last price on or before a day and converts USD to EUR", () => {
    const s = [
      { date: "2026-01-02", price: 10 },
      { date: "2026-01-05", price: 11 },
    ];
    expect(priceAt(s, "2026-01-01")).toBeNull();
    expect(priceAt(s, "2026-01-04")).toBe(10);
    expect(usdToEur([{ date: "2026-01-05", price: 110 }], [{ date: "2026-01-02", price: 1.1 }])[0]?.price).toBeCloseTo(100, 9);
  });

  it("builds weekly returns on Fridays, null before the series starts", () => {
    const w = fridays("2026-01-01", "2026-01-23");
    expect(w).toEqual(["2026-01-02", "2026-01-09", "2026-01-16", "2026-01-23"]);
    const r = weeklyReturns(
      [
        { date: "2026-01-09", price: 100 },
        { date: "2026-01-16", price: 110 },
        { date: "2026-01-22", price: 99 },
      ],
      w,
    );
    expect(r[0]).toBeNull();
    expect(r[1]).toBeCloseTo(0.1, 9);
    expect(r[2]).toBeCloseTo(-0.1, 9);
  });

  it("estimates beta and fills missing weeks with beta × market", () => {
    const mkt = Array.from({ length: 40 }, (_, i) => (i % 2 ? 0.02 : -0.01));
    const y = mkt.map((x, i) => (i < 10 ? null : 2 * x));
    expect(beta(y, mkt)).toBeCloseTo(2, 9);
    expect(beta(y.slice(0, 20), mkt.slice(0, 20))).toBeNull();
    const f = fillWithBeta([{ id: "a", weight: 1, returns: y }, { id: "cash", weight: 0, returns: [], cash: true }], mkt);
    expect(f.proxied.a).toBe(10);
    expect(f.filled[0]?.[0]).toBeCloseTo(-0.02, 9);
    expect(f.filled[1]?.every((x) => x === 0)).toBe(true);
  });

  it("splits the variance between positions", () => {
    const cov = covariance([
      [0.01, -0.01, 0.02, -0.02],
      [0, 0, 0, 0],
    ]);
    const rc = riskContributions([0.5, 0.5], cov);
    expect(rc.share).toEqual([1, 0]);
    expect(rc.vol).toBeCloseTo(0.5 * Math.sqrt(cov[0]?.[0] as number), 12);
  });

  it("finds the largest fall from a peak", () => {
    expect(maxDrawdown(path([0.1, -0.5, 0.2, 0.5]))).toEqual({ dd: -0.5, peakAt: 1, troughAt: 2 });
    expect(maxDrawdown([1, 2, 3]).dd).toBe(0);
  });

  it("stresses with own prices when available and beta × market otherwise", () => {
    const mkt = [
      { date: "2022-01-03", price: 100 },
      { date: "2022-10-12", price: 80 },
    ];
    const rows = scenarioMoves({ key: "x", label: "x", from: "2022-01-03", to: "2022-10-12" }, [
      { id: "btc", series: [{ date: "2021-12-01", price: 50 }, { date: "2022-10-12", price: 20 }], beta: 1.5 },
      { id: "fund", series: [{ date: "2025-08-26", price: 10 }], beta: 0.9 },
      { id: "eur", series: [], beta: null, cash: true },
    ], mkt);
    expect(rows[0]).toEqual({ id: "btc", move: -0.6, approx: false });
    expect(rows[1]?.approx).toBe(true);
    expect(rows[1]?.move).toBeCloseTo(-0.18, 9);
    expect(rows[2]?.move).toBe(0);
  });

  it("draws fat-tailed shocks with unit variance", () => {
    const u = rng(1);
    const xs = Array.from({ length: 40000 }, () => studentT(u, 5));
    const v = xs.reduce((s, x) => s + x * x, 0) / xs.length;
    expect(v).toBeGreaterThan(0.85);
    expect(v).toBeLessThan(1.15);
  });

  it("projects percentiles with contributions, reproducibly", () => {
    const a = monteCarlo({ value: 10000, monthly: 200, mu: 0.06, sigma: 0.15, years: 10, paths: 1500 });
    const b = monteCarlo({ value: 10000, monthly: 200, mu: 0.06, sigma: 0.15, years: 10, paths: 1500 });
    expect(a.p50).toEqual(b.p50);
    expect(a.p5[0]).toBe(10000);
    expect(a.invested[10]).toBe(10000 + 200 * 120);
    expect(a.p5[10]).toBeLessThan(a.p50[10] as number);
    expect(a.p50[10]).toBeLessThan(a.p95[10] as number);
    // Median of a 6 % drift over 10 years with contributions: roughly 49 k€ (deterministic 50.6 k€).
    expect(a.p50[10]).toBeGreaterThan(42000);
    expect(a.p50[10]).toBeLessThan(52000);
    expect(a.month1Loss5).toBeLessThan(-0.05);
    const flat = monteCarlo({ value: 1000, monthly: 0, mu: 0, sigma: 0.0001, years: 1, paths: 50 });
    expect(flat.p50[1]).toBeCloseTo(1000, 0);
  });

  it("takes the average monthly contribution of the last 12 months", () => {
    const c = [
      { date: "2025-06-01", value: 500, invested: 500 },
      { date: "2025-11-14", value: 1000, invested: 1000 },
      { date: "2026-11-14", value: 4000, invested: 3400 },
    ];
    expect(recentMonthly(c)).toBeCloseTo(2400 / (365 / 30.44), 6);
    expect(recentMonthly([])).toBe(0);
    expect(recentMonthly([{ date: "2026-01-01", value: 1, invested: 1 }])).toBe(0);
  });
});

describe("risk at the target mix", () => {
  it("rescales classes to their targets keeping proportions inside each class", async () => {
    const { reweight } = await import("./risk");
    const r = reweight([300, 100, 600], ["fondo", "fondo", "cripto"], new Map([["fondo", 80], ["cripto", 20], ["accion", 0]]));
    expect(r.weights.map((x) => +x.toFixed(6))).toEqual([0.6, 0.2, 0.2]);
    expect(r.missing).toEqual([]);
    const m = reweight([100, 100], ["fondo", "cripto"], new Map([["fondo", 50], ["cripto", 25], ["efectivo", 25]]));
    expect(m.missing).toEqual(["efectivo"]);
    expect(m.weights.map((x) => +x.toFixed(6))).toEqual([0.666667, 0.333333]);
  });
});
