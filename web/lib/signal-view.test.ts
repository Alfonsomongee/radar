import { describe, expect, it } from "vitest";
import { blockText, entryRules, levels, sparkGeometry } from "./signal-view";

describe("signal card", () => {
  it("lists the entry rules in order with plain labels", () => {
    const r = entryRules({ P1: { passed: true }, C1: { passed: true }, G1: { passed: true }, P4: { passed: false } });
    expect(r.map((x) => x.key)).toEqual(["C1", "P1", "P4"]);
    expect(r[2]?.passed).toBe(false);
    expect(r[0]?.label).toContain("ConvRank");
    expect(entryRules(null)).toEqual([]);
  });
  it("explains why a shadow was blocked", () => {
    expect(blockText("V2")).toContain("stop demasiado lejos");
    expect(blockText("regime")).toContain("régimen");
    expect(blockText("X9")).toBe("X9");
    expect(blockText(null)).toBeNull();
  });
  it("puts the levels against the last close", () => {
    const l = levels({ trigger_price: 420, stop0: 357, r_usd: 63, atr: 18 }, 400);
    expect(l.toTrigger).toBeCloseTo(0.05, 9);
    expect(l.riskPct).toBeCloseTo(0.15, 9);
    expect(l.riskAtr).toBeCloseTo(3.5, 9);
    expect(l.stopPct).toBeCloseTo(-0.15, 9);
    expect(levels({ trigger_price: 10, stop0: 9, r_usd: 1, atr: null }, null).toTrigger).toBeNull();
  });
  it("fits closes and levels in the same box", () => {
    const g = sparkGeometry([10, 12, 11], [14, 8], 100, 50, 0);
    expect(g?.path).toBe("M0.0,33.3L50.0,16.7L100.0,25.0");
    expect(g?.y(14)).toBe(0);
    expect(g?.y(8)).toBe(50);
    expect(sparkGeometry([1], [], 10, 10)).toBeNull();
  });
});
