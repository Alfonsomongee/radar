import { describe, expect, it } from "vitest";
import { annualise, assetIrr, curveIrr, returnsOf, since, twr, xirr } from "./returns";

describe("TWR and TIR", () => {
  it("TWR ignores contributions: +10 % then a doubling contribution then +10 %", () => {
    const c = [
      { date: "2025-01-01", value: 1000, invested: 1000 },
      { date: "2025-07-01", value: 1100, invested: 1000 },
      { date: "2025-07-02", value: 2200, invested: 2100 }, // put in 1.100 at par
      { date: "2026-01-01", value: 2420, invested: 2100 },
    ];
    expect(twr(c)).toBeCloseTo(1.1 * 1.1 - 1, 3);
  });

  it("XIRR matches known cases", () => {
    expect(xirr([{ date: "2025-01-01", amount: -1000 }, { date: "2026-01-01", amount: 1100 }])).toBeCloseTo(0.1, 2);
    expect(xirr([{ date: "2025-01-01", amount: -100 }, { date: "2025-01-02", amount: -1 }])).toBeNull();
    expect(xirr([{ date: "2025-01-01", amount: -1000 }, { date: "2027-01-01", amount: 1000 }])).toBeCloseTo(0, 6);
  });

  it("bad timing shows as a negative gap: you put more in just before a fall", () => {
    const c = [
      { date: "2024-01-01", value: 1000, invested: 1000 },
      { date: "2025-01-01", value: 1500, invested: 1000 }, // +50 %
      { date: "2025-01-02", value: 6500, invested: 6000 }, // +5.000 at the top
      { date: "2026-01-01", value: 4550, invested: 6000 }, // −30 %
    ];
    const r = returnsOf(c);
    expect(r?.twr).toBeCloseTo(1.5 * 0.7 - 1, 2);
    expect(r?.irr).toBeLessThan(r?.twrAnnual as number);
    expect(r?.gap).toBeLessThan(-0.05);
    expect(r?.gain).toBeCloseTo(4550 - 1000 - 5000, 9);
  });

  it("annualises only past a year and windows the curve with a base point", () => {
    expect(annualise(0.21, 2)).toBeCloseTo(0.1, 9);
    expect(annualise(0.05, 0.5)).toBe(0.05);
    const c = [
      { date: "2025-12-26", value: 1, invested: 1 },
      { date: "2026-01-02", value: 2, invested: 1 },
      { date: "2026-01-09", value: 3, invested: 1 },
    ];
    expect(since(c, "2026-01-01").map((p) => p.date)).toEqual(["2025-12-26", "2026-01-02", "2026-01-09"]);
    expect(since(c, "2026-01-05")[0]?.date).toBe("2026-01-02");
    expect(curveIrr(c.slice(0, 1))).toBeNull();
  });

  it("per-asset TIR from its trades", () => {
    expect(assetIrr([{ date: "2025-01-01", eur: 1000, side: "buy" }], 1210, "2027-01-01")).toBeCloseTo(0.1, 2);
  });
});
