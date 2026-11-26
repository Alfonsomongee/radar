import { describe, expect, it } from "vitest";
import type { IndicatorId } from "./chart-state";
import { fromCloses, hug, linear, walk } from "./indicators/bars.test-util";
import { analyzeSmc } from "./indicators/smc";
import { SMC_CAPS, smcShapes } from "./shapes";

const bars = hug(walk(600, 31, 100, 2.5), 0.6);
const smc = analyzeSmc(bars);
const on = (...ids: IndicatorId[]) => new Set(ids);

describe("SMC shapes: independent toggles and caps", () => {
  it("the data exercises every layer", () => {
    expect(smc.structure.length).toBeGreaterThan(SMC_CAPS.structure);
    expect(smc.fvg.some((g) => g.mitigatedIndex === null)).toBe(true);
    expect(smc.sweeps.length).toBeGreaterThan(0);
  });

  it("nothing is drawn with every layer off or without an analysis", () => {
    expect(smcShapes(bars, smc, on("sma50", "hud"))).toEqual([]);
    expect(smcShapes(bars, null, on("smc_bos"))).toEqual([]);
    expect(smcShapes([], smc, on("smc_bos"))).toEqual([]);
  });

  it("each layer produces only its own shapes", () => {
    const labels = (id: IndicatorId) => new Set(smcShapes(bars, smc, on(id)).map((s) => (s.label ?? "").split(" ")[0]));
    expect([...labels("smc_bos")].every((l) => l === "BOS" || l === "CHoCH")).toBe(true);
    expect([...labels("smc_strong")].every((l) => l === "Strong" || l === "Weak")).toBe(true);
    expect([...labels("smc_fvg")]).toEqual(["FVG"]);
    expect([...labels("smc_ob")].every((l) => l === "OB")).toBe(true);
    expect([...labels("smc_sweep")]).toEqual(["Sweep"]);
  });

  it("caps keep the chart readable and open items extend to the right edge", () => {
    expect(smcShapes(bars, smc, on("smc_bos")).length).toBeLessThanOrEqual(SMC_CAPS.structure);
    const fvg = smcShapes(bars, smc, on("smc_fvg"));
    expect(fvg.length).toBeLessThanOrEqual(SMC_CAPS.fvg);
    expect(fvg.every((s) => s.t1 === null)).toBe(true);
    expect(smcShapes(bars, smc, on("smc_ob")).length).toBeLessThanOrEqual(SMC_CAPS.orderBlocksPerSide * 2);
    const sweeps = smcShapes(bars, smc, on("smc_sweep"));
    expect(sweeps.length).toBeLessThanOrEqual(SMC_CAPS.sweeps);
    expect(sweeps.every((s) => s.kind === "box" && s.top >= s.bottom && s.t1 !== null && s.t1 >= s.t0)).toBe(true);
  });

  it("all layers together stay bounded and boxes are well-formed", () => {
    const all = smcShapes(bars, smc, on("smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep"));
    expect(all.length).toBeLessThanOrEqual(SMC_CAPS.structure + 2 + SMC_CAPS.fvg + SMC_CAPS.orderBlocksPerSide * 2 + SMC_CAPS.sweeps);
    for (const s of all) if (s.kind === "box") expect(s.top).toBeGreaterThanOrEqual(s.bottom);
  });

  it("Strong/Weak labels carry the price in Spanish number format", () => {
    const [top] = smcShapes(bars, smc, on("smc_strong"));
    expect(top?.label).toMatch(/^(Strong|Weak) (High|Low) \d/);
  });

  it("short flat data yields no shapes", () => {
    const flat = fromCloses(linear(30, 10, 10), { spread: 0 });
    expect(smcShapes(flat, analyzeSmc(flat), on("smc_bos", "smc_fvg", "smc_ob", "smc_sweep", "smc_strong"))).toEqual([]);
  });
});
