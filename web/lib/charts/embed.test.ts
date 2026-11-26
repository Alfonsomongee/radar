import { describe, expect, it } from "vitest";
import { CHART_QUERY_KEYS, mergeChartQuery, parseChartState, serializeChartState, defaultChartState } from "./chart-state";

describe("chart embedded in another page: URL parameters", () => {
  it("replaces only the chart's own parameters and keeps the page's (tab, msg...)", () => {
    expect(mergeChartQuery("?tab=fundamentales&tf=1w&ind=sma50", "tf=4h&scale=log")).toBe("tab=fundamentales&tf=4h&scale=log");
    expect(mergeChartQuery("tab=fundamentales&msg=ok", "")).toBe("tab=fundamentales&msg=ok");
    expect(mergeChartQuery("", "tf=1w")).toBe("tf=1w");
    expect(mergeChartQuery("?", "")).toBe("");
  });

  it("on the standalone page (no foreign parameters) it equals the chart's own query string", () => {
    const s = { ...defaultChartState("NVDA"), tf: "1w" as const, scale: "log" as const, ind: ["sma50", "cipb"] as never };
    const qs = serializeChartState(s, "NVDA");
    expect(mergeChartQuery(`?${qs}`, qs)).toBe(qs);
    expect(mergeChartQuery("", qs)).toBe(qs);
  });

  it("every parameter the chart parses is one of the keys it owns", () => {
    const everything = { ...defaultChartState("NVDA"), tf: "4h" as const, scale: "log" as const, ind: ["sma20"] as never, bench: "QQQ" as const, ext: true, refresh: "manual" as const, cvd: "week" as const, ats: 3 as const, av: [1700000000], vpm: "fr" as const, vpr: [1700000000, 1700500000] as [number, number], ph: "n" as const };
    const keys = [...new URLSearchParams(serializeChartState(everything, "NVDA")).keys()];
    expect(keys.length).toBeGreaterThanOrEqual(10);
    for (const k of keys) expect(CHART_QUERY_KEYS as readonly string[]).toContain(k);
    expect(parseChartState(new URLSearchParams(mergeChartQuery("tab=x", serializeChartState(everything, "NVDA"))), "NVDA")).toEqual(everything);
  });
});
