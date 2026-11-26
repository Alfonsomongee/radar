import { describe, expect, it } from "vitest";
import { fx, ts } from "./fixture.test-util";
import { checkSplitCoherence, mergeDailyTail } from "./merge";
import { parseAlpacaBars } from "./parsers";
import type { Bar } from "./types";

const split = parseAlpacaBars(fx("alpaca_nvda_1day_split.json"), "NVDA", "daily");
const raw = parseAlpacaBars(fx("alpaca_nvda_1day_raw.json"), "NVDA", "daily");
const d = (date: string, c: number): Bar => ({ t: ts(`${date}T00:00:00Z`), o: c, h: c, l: c, c, v: 1 });

describe("split coherence (prices_daily vs Alpaca adjustment=split)", () => {
  it("accepts the same split-adjusted series", () => {
    const c = checkSplitCoherence(split, split);
    expect(c).toMatchObject({ ok: true, overlap: 9, maxRelDiff: 0 });
  });

  it("flags a series that missed the NVDA 10:1 split", () => {
    const c = checkSplitCoherence(split, raw);
    expect(c.ok).toBe(false);
    expect(c.worstDate).toBe("2024-06-03");
    expect(c.maxRelDiff).toBeCloseTo(9, 0);
  });

  it("tolerates cent-level differences (prices_daily 116.437 vs Alpaca 116.44)", () => {
    expect(checkSplitCoherence([d("2024-06-04", 116.437)], [d("2024-06-04", 116.44)]).ok).toBe(true);
    expect(checkSplitCoherence([d("2024-06-04", 100)], [d("2024-06-04", 102)]).ok).toBe(false);
  });

  it("without any overlapping day there is no evidence and it stays ok", () => {
    expect(checkSplitCoherence([d("2024-06-03", 1)], [d("2024-06-05", 9)])).toMatchObject({ ok: true, overlap: 0 });
    expect(checkSplitCoherence([], [])).toMatchObject({ ok: true, overlap: 0 });
  });
});

describe("daily tail merge (stored history wins, Alpaca completes the tail)", () => {
  const base = [d("2026-11-18", 352.45), d("2026-11-19", 349.21), d("2026-11-20", 342.56)];

  it("appends only the dates after the last stored day, including today's partial bar", () => {
    const tail = [d("2026-11-19", 349.2), d("2026-11-20", 342.56), d("2026-11-23", 350), d("2026-11-24", 354.07), d("2026-11-25", 346.6)];
    const m = mergeDailyTail(base, tail);
    expect(m.merged).toBe(true);
    expect(m.appended).toBe(3);
    expect(m.bars.map((b) => b.c)).toEqual([352.45, 349.21, 342.56, 350, 354.07, 346.6]);
    expect(m.bars[1]?.c).toBe(349.21); // stored value kept, not Alpaca's 349.20
  });

  it("refuses to mix incoherent series", () => {
    const m = mergeDailyTail(split, raw);
    expect(m.merged).toBe(false);
    expect(m.bars).toBe(split);
    expect(m.appended).toBe(0);
    expect(m.coherence.ok).toBe(false);
  });

  it("works from an empty stored series (ETF not in prices_daily)", () => {
    const m = mergeDailyTail([], [d("2026-11-24", 1), d("2026-11-25", 2)]);
    expect(m).toMatchObject({ merged: true, appended: 2 });
  });
});
