import { describe, expect, it } from "vitest";
import { lookThrough, planContribution } from "./contribution";

const targets = [
  { id: "world", targetPct: 78 },
  { id: "em", targetPct: 11 },
  { id: "small", targetPct: 11 },
];
const amt = (p: ReturnType<typeof planContribution>, id: string) => p.allocations.find((a) => a.id === id)?.amountEur;

describe("planContribution", () => {
  it("lands exactly on target when the money covers every gap", () => {
    // Total after = 10 000; ideal 7 800 / 1 100 / 1 100.
    const p = planContribution([{ id: "world", valueEur: 7000 }, { id: "em", valueEur: 1000 }, { id: "small", valueEur: 1000 }], targets, 1000);
    expect(amt(p, "world")).toBe(800);
    expect(amt(p, "em")).toBe(100);
    expect(amt(p, "small")).toBe(100);
    expect(p.allocations.every((a) => Math.abs(a.afterPct - a.targetPct) < 1e-9)).toBe(true);
    expect(p.unassignedEur).toBe(0);
  });

  it("fills the most underweight first when the money is short, never selling", () => {
    // World overweight; EM 300 below ideal, Small 100 below, with 200 to place: EM gets more.
    // Total after = 10 200: ideal EM 1 122 (gap 422), Small 1 122 (gap 222), World 7 956 (gap -244).
    const p = planContribution([{ id: "world", valueEur: 8200 }, { id: "em", valueEur: 700 }, { id: "small", valueEur: 900 }], targets, 300);
    expect(amt(p, "world")).toBe(0);
    // Water level: 422 - λ + 222 - λ = 300 -> λ = 172 -> EM 250, Small 50.
    expect(amt(p, "em")).toBe(250);
    expect(amt(p, "small")).toBe(50);
  });

  it("drops orders below the broker minimum and gives the money to the rest", () => {
    const p = planContribution([{ id: "world", valueEur: 8200 }, { id: "em", valueEur: 700 }, { id: "small", valueEur: 900 }], targets, 300, { minOrderEur: 100 });
    expect(amt(p, "small")).toBe(0);
    expect(amt(p, "em")).toBe(300);
  });

  it("rounds to the step and never assigns more than the amount", () => {
    const p = planContribution([{ id: "world", valueEur: 1234.56 }, { id: "em", valueEur: 99.9 }, { id: "small", valueEur: 321 }], targets, 777, { stepEur: 10 });
    expect(p.allocations.reduce((s, a) => s + a.amountEur, 0)).toBe(770);
    expect(p.unassignedEur).toBeCloseTo(7, 9);
    for (const a of p.allocations) expect(a.amountEur % 10).toBe(0);
    const whole = planContribution([{ id: "world", valueEur: 1234.56 }, { id: "em", valueEur: 99.9 }, { id: "small", valueEur: 321 }], targets, 777);
    expect(whole.allocations.reduce((s, a) => s + a.amountEur, 0)).toBe(777);
  });

  it("warns when the targets do not add up to 100 % and when a fund has none", () => {
    const p = planContribution([{ id: "world", valueEur: 100 }, { id: "other", valueEur: 50 }], [{ id: "world", targetPct: 90 }], 100);
    expect(p.warnings.join(" ")).toContain("suman 90.00 %");
    expect(p.warnings.join(" ")).toContain("sin objetivo");
    expect(amt(p, "other")).toBe(0);
    expect(amt(p, "world")).toBe(100);
  });

  it("does nothing with no money", () => {
    const p = planContribution([{ id: "world", valueEur: 100 }], targets, 0);
    expect(p.allocations.every((a) => a.amountEur === 0)).toBe(true);
  });
});

describe("lookThrough", () => {
  it("adds the fund's share of the company to the direct holding", () => {
    const r = lookThrough(1000, [{ valueEur: 20000, weightPct: 5.25 }, { valueEur: 3000, weightPct: null }], 30000);
    expect(r?.viaFundsEur).toBe(1050);
    expect(r?.totalEur).toBe(2050);
    expect(r?.pctOfWealth).toBeCloseTo(6.8333, 3);
    expect(lookThrough(1000, [{ valueEur: 1, weightPct: null }], 10)).toBeNull();
  });
});
