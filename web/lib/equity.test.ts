import { describe, expect, it } from "vitest";
import { modelCurve } from "./equity";
import type { SignalEvent } from "./signals";

const ev = (signal_id: string, type: string, day: string, price: number | null): SignalEvent => ({ signal_id, ts: `${day}T20:00:00Z`, type, price, detail: null });
const sig = (id: string, symbol: string, r_usd: number, blocked_by: string | null = null) => ({ id, symbol, r_usd, trigger_price: 100, stop0: 95, blocked_by });
const dates = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"];
const aaa: { date: string; close: number }[] = [
  { date: "2026-01-05", close: 100 },
  { date: "2026-01-06", close: 105 },
  { date: "2026-01-07", close: 110 },
  { date: "2026-01-08", close: 104 },
  { date: "2026-01-09", close: 90 },
];

describe("modelCurve", () => {
  it("marks to market while open and freezes at the exit", () => {
    const c = modelCurve([sig("a", "AAA", 5)], [ev("a", "TRIGGERED", "2026-01-05", 100), ev("a", "CLOSED", "2026-01-08", 104)], { AAA: aaa }, dates);
    expect(c.points.map((p) => p.value)).toEqual([0, 1, 2, 0.8, 0.8]);
    expect(c.maxDrawdownR).toBeCloseTo(1.2); // peak 2 -> 0.8
    expect(c.avgOpen).toBeCloseTo(0.6); // open on the first three sessions
    expect(c.openNow).toBe(0);
  });

  it("counts an X4 half sale for its fraction, like resultR", () => {
    // fill 100, half sold at 110 on day 3, closed at 104 on day 4: (0.5*10 + 0.5*4)/5 = 1.4
    const c = modelCurve(
      [sig("a", "AAA", 5)],
      [ev("a", "TRIGGERED", "2026-01-05", 100), ev("a", "EARNINGS_REDUCE", "2026-01-07", 110), ev("a", "CLOSED", "2026-01-08", 104)],
      { AAA: aaa },
      dates,
    );
    expect(c.points[2]?.value).toBeCloseTo((0.5 * 10 + 0.5 * 10) / 5); // half realised + half marked at 110
    expect(c.points[3]?.value).toBeCloseTo(1.4);
  });

  it("forward-fills missing closes and ignores signals that never triggered", () => {
    const c = modelCurve(
      [sig("a", "AAA", 5), sig("b", "BBB", 2)],
      [ev("a", "TRIGGERED", "2026-01-05", 100), ev("b", "EXPIRED", "2026-01-06", null)],
      { AAA: aaa.slice(0, 2) },
      dates,
    );
    expect(c.points.map((p) => p.value)).toEqual([0, 1, 1, 1, 1]);
    expect(c.openNow).toBe(1);
  });

  it("starts at the first fill and is empty without fills", () => {
    const c = modelCurve([sig("a", "AAA", 5)], [ev("a", "TRIGGERED", "2026-01-07", 110)], { AAA: aaa }, dates);
    expect(c.points[0]?.date).toBe("2026-01-07");
    expect(modelCurve([sig("a", "AAA", 5)], [], { AAA: aaa }, dates)).toEqual({ points: [], maxDrawdownR: null, avgOpen: null, openNow: 0 });
  });

  it("drawdown is measured from a peak that starts at zero", () => {
    const c = modelCurve([sig("a", "AAA", 5)], [ev("a", "TRIGGERED", "2026-01-08", 104)], { AAA: aaa }, dates);
    expect(c.points.map((p) => p.value)).toEqual([0, -2.8]);
    expect(c.maxDrawdownR).toBeCloseTo(2.8);
  });
});
