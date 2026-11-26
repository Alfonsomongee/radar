import { describe, expect, it } from "vitest";
import { maxDailyReturn, monthlyFactors, monthlyReturns, nearHigh52, residualMomentum } from "./context-signals";

const day = (i: number) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);

describe("context signals", () => {
  it("52-week high ratio and the biggest daily jump of the last month", () => {
    const bars = Array.from({ length: 260 }, (_, i) => ({ date: day(i), high: 100 + (i === 100 ? 20 : 0), close: 100 }));
    bars[259] = { date: day(259), high: 112, close: 110 };
    expect(nearHigh52(bars)?.ratio).toBeCloseTo(110 / 120, 9);
    expect(maxDailyReturn(bars)?.ret).toBeCloseTo(0.1, 9);
    expect(maxDailyReturn(bars)?.date).toBe(day(259));
    expect(nearHigh52(bars.slice(0, 100))).toBeNull();
  });

  it("monthly returns and compounded factors", () => {
    const r = monthlyReturns([{ date: "2026-01-30", close: 100 }, { date: "2026-02-27", close: 110 }, { date: "2026-03-31", close: 99 }]);
    expect([...r.keys()]).toEqual(["2026-02", "2026-03"]);
    expect(r.get("2026-03")).toBeCloseTo(-0.1, 9);
    const f = monthlyFactors([
      { date: "2026-02-02", rf: 0, mkt_rf: 0.01, smb: 0, hml: 0, rmw: 0, cma: 0, mom: 0 },
      { date: "2026-02-03", rf: 0, mkt_rf: 0.01, smb: 0, hml: 0, rmw: 0, cma: 0, mom: 0 },
    ]);
    expect(f.get("2026-02")?.mkt_rf).toBeCloseTo(0.0201, 9);
  });

  it("residual momentum is positive when the stock beats what its factors explain", () => {
    const rets = new Map<string, number>();
    const ff = new Map<string, { rf: number; mkt_rf: number; smb: number; hml: number }>();
    for (let i = 0; i < 36; i++) {
      const m = `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
      const mkt = Math.sin(i) * 0.04;
      const smb = Math.cos(i * 1.7) * 0.02;
      const hml = Math.sin(i * 2.3) * 0.02;
      ff.set(m, { rf: 0.003, mkt_rf: mkt, smb, hml });
      const idio = i >= 24 ? 0.02 : -0.01 + Math.sin(i * 3.1) * 0.005; // beats its factors in the last year
      rets.set(m, 0.003 + 1.1 * mkt + 0.3 * smb + idio);
    }
    const r = residualMomentum(rets, ff);
    expect(r?.months).toBe(36);
    expect(r?.score).toBeGreaterThan(2);
    expect(residualMomentum(new Map([...rets].slice(0, 20)), ff)).toBeNull();
  });
});
