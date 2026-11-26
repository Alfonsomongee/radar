import { describe, expect, it } from "vitest";
import { basketLegs, basketReturns, curveReturns } from "./attribution";

describe("factor attribution basket", () => {
  const ev = (signal_id: string, type: string, ts: string, price: number) => ({ signal_id, type, ts: `${ts}T20:00:00Z`, price, detail: null });

  it("keeps only triggered actionable signals", () => {
    const sigs = [
      { id: "a", symbol: "AAA", trigger_price: 10, stop0: 9, r_usd: 1, blocked_by: null },
      { id: "b", symbol: "BBB", trigger_price: 10, stop0: 9, r_usd: 1, blocked_by: "V2" },
      { id: "c", symbol: "CCC", trigger_price: 10, stop0: 9, r_usd: 1, blocked_by: null },
    ];
    const legs = basketLegs(sigs, [ev("a", "TRIGGERED", "2026-01-06", 10), ev("a", "CLOSED", "2026-01-20", 12), ev("b", "TRIGGERED", "2026-01-06", 10)]);
    expect(legs).toEqual([{ symbol: "AAA", fill: 10, fillDay: "2026-01-06", exit: { px: 12, day: "2026-01-20" } }]);
  });

  it("averages the legs held each week, from the fill and up to the exit", () => {
    const weeks = ["2026-01-02", "2026-01-09", "2026-01-16", "2026-01-23", "2026-01-30"];
    const closes = {
      AAA: [{ date: "2026-01-09", close: 11 }, { date: "2026-01-16", close: 11 }],
      BBB: [{ date: "2026-01-09", close: 20 }, { date: "2026-01-16", close: 22 }, { date: "2026-01-23", close: 22 }],
    };
    const legs = [
      { symbol: "AAA", fill: 10, fillDay: "2026-01-06", exit: { px: 12, day: "2026-01-20" } },
      { symbol: "BBB", fill: 20, fillDay: "2026-01-09" },
    ];
    const r = basketReturns(legs, closes, weeks);
    expect(r[0]).toBeCloseTo((0.1 + 0) / 2, 9); // AAA 10→11, BBB filled at the close
    expect(r[1]).toBeCloseTo((0 + 0.1) / 2, 9);
    expect(r[2]).toBeCloseTo((12 / 11 - 1 + 0) / 2, 9); // AAA exits at 12
    expect(r[3]).toBeCloseTo(0, 9); // BBB only; no new close after the 23rd
    expect(basketReturns([], closes, weeks)).toEqual([null, null, null, null]);
  });
});

describe("curve returns", () => {
  it("removes contributions", () => {
    const r = curveReturns([{ value: 100, invested: 100 }, { value: 110, invested: 100 }, { value: 210, invested: 200 }, { value: 0, invested: 0 }]);
    expect(r[0]).toBeCloseTo(0.1, 9);
    expect(r[1]).toBeCloseTo(0, 9);
    expect(r).toHaveLength(3);
  });
});
