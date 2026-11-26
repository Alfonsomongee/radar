import { describe, expect, it } from "vitest";
import { at } from "./fixtures";
import { D } from "./money";
import { checkTargets, currentTargets, deviations, type TargetRow } from "./targets";

const t = (scope: TargetRow["scope"], scope_id: string, target_pct: string, valid_from = "2026-01-01"): TargetRow => ({ scope, scope_id, target_pct, valid_from });

describe("currentTargets", () => {
  it("takes the latest valid_from not after the date, per scope and id", () => {
    const rows = [t("nucleo", "a", "60", "2026-01-01"), t("nucleo", "a", "50", "2026-06-01"), t("nucleo", "a", "40", "2027-01-01"), t("nucleo", "b", "40")];
    const cur = currentTargets(rows, "2026-11-13");
    expect(cur.find((r) => r.scope_id === "a")?.target_pct).toBe("50");
    expect(cur).toHaveLength(2);
  });
});

describe("checkTargets", () => {
  it("is ok when each scope adds up to 100 % (decimal sum, no float noise)", () => {
    const r = checkTargets([t("nucleo", "a", "33.3333"), t("nucleo", "b", "33.3333"), t("nucleo", "c", "33.3334"), t("bucket", "vida", "10"), t("bucket", "medio", "30"), t("bucket", "largo", "60")]);
    expect(r.map((x) => [x.scope, x.ok])).toEqual([["nucleo", true], ["bucket", true]]);
  });

  it("flags a scope that does not add up to 100 %", () => {
    const r = checkTargets([t("nucleo", "a", "60"), t("nucleo", "b", "30"), t("bucket", "vida", "10"), t("bucket", "medio", "30"), t("bucket", "largo", "70")]);
    const nucleo = at(r, 0);
    const bucket = at(r, 1);
    expect(nucleo.ok).toBe(false);
    expect(nucleo.sum.toFixed()).toBe("90");
    expect(bucket.ok).toBe(false);
    expect(bucket.sum.toFixed()).toBe("110");
  });

  it("0.1 + 0.2 style sums do not fail the check", () => {
    expect(at(checkTargets([t("type", "x", "99.9"), t("type", "y", "0.1")]), 0).ok).toBe(true);
  });
});

describe("deviations", () => {
  it("is actual weight minus target in percentage points, largest gap first", () => {
    const values = new Map([["a", D(660)], ["b", D(300)], ["c", D(40)]]); // 66 / 30 / 4 %
    const d = deviations(values, [t("nucleo", "a", "60"), t("nucleo", "b", "33"), t("nucleo", "c", "7")]);
    expect(d.map((x) => [x.id, x.diffPp?.toFixed(1)])).toEqual([["a", "6.0"], ["b", "-3.0"], ["c", "-3.0"]]);
  });

  it("a fund without target has null target; a target without value counts as 0 %", () => {
    const d = deviations(new Map([["a", D(100)]]), [t("nucleo", "z", "10")]);
    const a = d.find((x) => x.id === "a");
    const z = d.find((x) => x.id === "z");
    expect(a?.targetPct).toBeNull();
    expect(a?.diffPp).toBeNull();
    expect(z?.actualPct.toFixed()).toBe("0");
    expect(z?.diffPp?.toFixed()).toBe("-10");
  });
});

describe("rebalancing bands and contributions", () => {
  it("uses ±5 pp or ±25 % of the target, whichever is smaller", async () => {
    const { band } = await import("./targets");
    expect(band(57, 60)).toEqual({ lowerPct: 55, upperPct: 65, outside: false });
    expect(band(74, 10).outside).toBe(true);
    expect(band(3.2, 4)).toEqual({ lowerPct: 3, upperPct: 5, outside: false });
    expect(band(0, 0).outside).toBe(false);
  });
  it("finds the contribution that brings every class to target without selling", async () => {
    const { contributionToTarget } = await import("./targets");
    const r = contributionToTarget(new Map([["fondo", 1000], ["cripto", 4500]]), new Map([["fondo", 80], ["cripto", 20]]));
    // cripto must end at 20 %: total 22.500 €, so 17.000 € more, all to funds.
    expect(r.amount).toBeCloseTo(17000, 6);
    expect(r.split.get("fondo")).toBeCloseTo(17000, 6);
    expect(r.split.has("cripto")).toBe(false);
    expect(contributionToTarget(new Map([["a", 50], ["b", 50]]), new Map([["a", 50], ["b", 50]])).amount).toBe(0);
  });
});
