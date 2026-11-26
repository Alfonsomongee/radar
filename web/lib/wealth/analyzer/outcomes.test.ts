import { describe, expect, it } from "vitest";
import { addDays, baseRate, binomialUpperTail, contrast, forward, measure, MIN_BASE_WINDOWS, onOrBefore, type Pt, toEur } from "./outcomes";

/** Daily series from `start` for `n` days. */
const series = (start: string, n: number, f: (i: number) => number): Pt[] => Array.from({ length: n }, (_, i) => ({ date: addDays(start, i), price: f(i) }));

describe("prices in EUR", () => {
  it("converts USD with the ECB rate on or before each date and keeps EUR as is", () => {
    const fx = series("2026-01-01", 10, () => 1.25);
    expect(toEur([{ date: "2026-01-03", price: 125, currency: "USD" }, { date: "2026-01-04", price: 7, currency: "EUR" }], fx)).toEqual([
      { date: "2026-01-03", price: 100 },
      { date: "2026-01-04", price: 7 },
    ]);
    expect(toEur([{ date: "2026-03-01", price: 125, currency: "USD" }], fx)).toEqual([]); // no rate within a week
  });
  it("onOrBefore refuses stale points", () => {
    const s = series("2026-01-01", 3, (i) => i + 1);
    expect(onOrBefore(s, "2026-01-02")?.price).toBe(2);
    expect(onOrBefore(s, "2026-01-12")).toBeNull(); // 9 days after the last point
    expect(onOrBefore(s, "2025-12-31")).toBeNull();
  });
});

describe("forward return", () => {
  const s = series("2026-01-01", 120, (i) => 100 + i); // +1 a day
  it("return, MFE and MAE over the window; null while it is not complete", () => {
    const f = forward(s, "2026-01-01", 4);
    expect(f?.ret).toBeCloseTo(28 / 100);
    expect(f?.mfe).toBeCloseTo(0.28);
    expect(f?.mae).toBe(0);
    expect(forward(s, "2026-04-15", 4)).toBeNull(); // the data stops before the end of the window
  });
  it("MAE captures the dip inside the window", () => {
    const dip = series("2026-01-01", 40, (i) => (i === 10 ? 80 : 100));
    const f = forward(dip, "2026-01-01", 4);
    expect(f?.mae).toBeCloseTo(-0.2);
    expect(f?.ret).toBe(0);
  });
});

describe("base rate", () => {
  const start = "2022-01-01";
  const n = 365 * 4 + 120;
  it("is the share of past 13-week windows in which the asset lagged the benchmark", () => {
    const flat = series(start, n, () => 100);
    const rising = series(start, n, (i) => 100 + i);
    const r = baseRate(flat, rising, "2026-01-01");
    expect(r?.rate).toBe(1);
    expect(r?.windows).toBeGreaterThanOrEqual(MIN_BASE_WINDOWS);
    expect(baseRate(rising, flat, "2026-01-01")?.rate).toBe(0);
  });
  it("is not quoted without enough history, and never looks past the analysis date", () => {
    expect(baseRate(series("2025-10-01", 200, () => 100), series("2025-10-01", 200, (i) => i), "2026-03-01")).toBeNull();
    // data that only exists AFTER d0 gives no windows
    expect(baseRate(series("2026-02-01", 400, () => 100), series("2026-02-01", 400, (i) => i), "2026-01-01")).toBeNull();
  });
});

describe("binomial contrast", () => {
  it("upper tail against hand-made values", () => {
    expect(binomialUpperTail(10, 8, 0.5)).toBeCloseTo(56 / 1024); // (45 + 10 + 1) / 1024
    expect(binomialUpperTail(1, 1, 0.5)).toBe(0.5);
    expect(binomialUpperTail(5, 0, 0.3)).toBe(1);
    expect(binomialUpperTail(5, 6, 0.3)).toBe(0);
    expect(binomialUpperTail(4, 4, 1)).toBe(1);
    expect(binomialUpperTail(4, 1, 0)).toBe(0);
  });
  it("'reglas en revisión' needs >= 30 mature episodes AND p > 0.10", () => {
    const strong = contrast(30, 25, 0.5);
    expect(strong.p).toBeLessThan(0.01);
    expect([strong.ready, strong.underReview]).toEqual([true, false]);
    const weak = contrast(30, 17, 0.5);
    expect(weak.p).toBeGreaterThan(0.1);
    expect([weak.ready, weak.underReview]).toEqual([true, true]);
    const few = contrast(29, 15, 0.5); // not enough episodes: never reviewed, however weak
    expect([few.ready, few.underReview]).toEqual([false, false]);
  });
});

describe("measure", () => {
  const bench = series("2022-01-01", 365 * 5, (i) => 100 + i * 0.1);
  const falling = series("2022-01-01", 365 * 5, (i) => 200 - i * 0.05);
  const a = (position: string, date: string, verdict: string, profile: "libre" | "radar" | "nucleo" = "libre") => ({ position, date, verdict, profile });

  it("counts a run of VENDER as ONE episode measured from its first day, and reports k of n", () => {
    const m = measure([a("x", "2025-01-01", "VENDER"), a("x", "2025-01-08", "VENDER"), a("x", "2025-01-15", "VENDER")], new Map([["x", falling]]), bench);
    const row = m.rows.find((r) => r.verdict === "VENDER" && r.weeks === 13);
    expect([row?.profile, row?.episodes, row?.mature, row?.hits]).toEqual(["libre", 1, 1, 1]); // fell while the benchmark rose
    expect(row?.avgExcessPp).toBeLessThan(0);
    expect(row?.avgMaePct).toBeLessThanOrEqual(0);
  });
  it("an episode that is not 26 weeks old is mature at 4 and 13 weeks but not at 26", () => {
    const short = series("2022-01-01", 365 * 3 + 140, (i) => 200 - i * 0.05);
    const m = measure([a("x", "2025-01-01", "VENDER")], new Map([["x", short]]), bench);
    const by = (w: number) => m.rows.find((r) => r.verdict === "VENDER" && r.weeks === w);
    expect([by(4)?.mature, by(13)?.mature, by(26)?.mature]).toEqual([1, 1, 0]);
  });
  it("VENDER, MANTENER, VENDER are two episodes; NUCLEO verdicts are not measured", () => {
    const m = measure([a("x", "2025-01-01", "VENDER"), a("x", "2025-01-08", "MANTENER"), a("x", "2025-01-15", "VENDER"), a("f", "2025-01-01", "REVISAR", "nucleo")], new Map([["x", falling]]), bench);
    expect(m.rows.find((r) => r.verdict === "VENDER" && r.weeks === 13)?.episodes).toBe(2);
    expect(m.rows.some((r) => r.profile === "nucleo")).toBe(false);
  });
  it("the contrast uses mature VENDER episodes with a base rate; without a benchmark it says so", () => {
    const m = measure([a("x", "2025-06-01", "VENDER")], new Map([["x", falling]]), bench);
    expect(m.contrast?.n).toBe(1);
    expect(m.contrast?.ready).toBe(false); // 1 of 30
    expect(measure([a("x", "2025-06-01", "VENDER")], new Map([["x", falling]]), []).pending.join(" ")).toContain("SPY");
  });
});
