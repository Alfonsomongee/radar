import { describe, expect, it } from "vitest";
import { activeFor, ALL_INDICATORS, CIPHER_B_NOTE, defaultChartState, INDICATOR_CATEGORIES, INDICATOR_LABEL, INDICATOR_NOTE, notApplicable, parseChartState, serializeChartState } from "./chart-state";
import { computeIndicators } from "./compute";
import { lcg } from "./indicators/bars.test-util";
import { buildReadouts } from "./readouts";
import type { Bar } from "./types";

const DAY = 86_400;
const T0 = Date.parse("2023-01-02T00:00:00Z") / 1000;
function ohlc(n: number, seed: number): Bar[] {
  const r = lcg(seed);
  const out: Bar[] = [];
  let prev = 100;
  for (let i = 0; i < n; i++) {
    const o = prev * Math.exp((r() - 0.5) * 0.02);
    const c = o * Math.exp((r() - 0.5) * 0.05);
    out.push({ t: T0 + i * DAY, o, h: Math.max(o, c) * Math.exp(r() * 0.012), l: Math.min(o, c) * Math.exp(-r() * 0.012), c, v: 1_000_000 * (0.5 + r()) });
    prev = c;
  }
  return out;
}

describe("block E1: Cipher B in the menu", () => {
  it("is a variant listed once under «Tendencia y momentum», next to WaveTrend, with a clear note", () => {
    const group = INDICATOR_CATEGORIES[2]?.groups.find((g) => g.title === "Tendencia y momentum");
    expect(group?.ids).toEqual(["rs", "sqz", "wt", "cipb", "cipbh", "rsi"]);
    for (const id of ["cipb", "cipbh"] as const) {
      expect(ALL_INDICATORS).toContain(id);
      expect(INDICATOR_LABEL[id]).toBeTruthy();
      expect(INDICATOR_NOTE[id]).toBeTruthy();
    }
    expect(INDICATOR_LABEL.cipb).toBe("VuManChu Cipher B + Divergencias");
    expect(INDICATOR_LABEL.wt).toBe("WaveTrend + Money Flow"); // the earlier panel is untouched
    expect(CIPHER_B_NOTE).toMatch(/heurístico visual/);
    expect(CIPHER_B_NOTE).toMatch(/independiente del motor cuantitativo/);
    expect(CIPHER_B_NOTE).toMatch(/k = 3/);
  });

  it("works on every timeframe and for stocks and crypto; the id survives the URL", () => {
    for (const kind of ["stock", "crypto"] as const) for (const tf of ["5m", "4h", "1d", "1w", "1M"] as const) expect(notApplicable("cipb", kind, tf)).toBeNull();
    expect([...activeFor(["cipb", "cipbh"], "crypto", "4h")]).toEqual(["cipb", "cipbh"]);
    const s = { ...defaultChartState("NVDA"), ind: ["sma50", "cipb", "cipbh"] as never };
    expect(parseChartState(new URLSearchParams(serializeChartState(s, "NVDA")), "NVDA").ind).toEqual(["sma50", "cipb", "cipbh"]);
  });
});

describe("block E1: compute and readouts", () => {
  const bars = ohlc(500, 11);
  const base = { bars, tf: "1d" as const, kind: "stock" as const, cvd: "continuous" as const, ats: 2 as const, bench: null, coinbase: null, symbol: "NVDA" };

  it("only computes when the panel is on, and the hidden divergences only with their own switch", () => {
    expect(computeIndicators({ ...base, active: new Set(["sma50"]) }).cipb).toBeUndefined();
    const regular = computeIndicators({ ...base, active: new Set(["cipb"]) }).cipb;
    const all = computeIndicators({ ...base, active: new Set(["cipb", "cipbh"]) }).cipb;
    expect(regular?.wt1).toHaveLength(bars.length);
    expect(regular?.divergences.length).toBeGreaterThan(0);
    expect(regular?.divergences.every((d) => d.type.startsWith("REG"))).toBe(true);
    expect(all?.divergences.some((d) => d.type.startsWith("HID"))).toBe(true);
    expect(all?.divergences.filter((d) => d.type.startsWith("REG"))).toEqual(regular?.divergences);
  });

  it("the earlier WaveTrend panel is computed exactly as before", () => {
    const wt = computeIndicators({ ...base, active: new Set(["wt"]) }).wt;
    expect(wt?.wt2.findIndex((v) => v !== null)).toBe(39);
  });

  it("the reading names the panel, gives WT / MF and only mentions divergences already confirmed by that bar", () => {
    const c = computeIndicators({ ...base, active: new Set(["cipb"]) });
    const d = c.cipb?.divergences[0];
    expect(d).toBeDefined();
    const before = buildReadouts(bars, c, (d?.confirmedAtIndex ?? 1) - 1).find((r) => r.id === "cipb");
    const at = buildReadouts(bars, c, d?.confirmedAtIndex ?? 1).find((r) => r.id === "cipb");
    expect(at?.label).toBe("Cipher B");
    expect(at?.value).toMatch(/^WT [+−-]?\d/);
    expect(at?.value).toMatch(/MF/);
    expect(at?.value).toContain(`div. ${d?.type === "REG_BULL" ? "alcista" : "bajista"}`);
    expect(at?.hint).toMatch(/independiente del motor cuantitativo/);
    expect(before?.value ?? "").not.toMatch(/div\./); // the first divergence of the series was not known one bar earlier
  });
});
