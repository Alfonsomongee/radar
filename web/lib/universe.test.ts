import { describe, expect, it } from "vitest";
import { filterUniverse, marketMap, nearestSetups, type UniverseRow } from "./universe";

const row = (symbol: string, o: Partial<UniverseRow> = {}): UniverseRow => ({ symbol, name: null, sector: "Tech", eligible: true, conv_rank: 50, fund_rank: 50, mom_rank: 50, watch: false, missing: [], ret1w: null, ...o });

describe("universe table", () => {
  const rows = [row("NVDA", { name: "Nvidia", conv_rank: 52 }), row("AAPL", { name: "Apple Inc.", conv_rank: 90, watch: true }), row("XOM", { sector: "Energy", eligible: false, conv_rank: null }), row("MSFT", { conv_rank: 70 })];
  it("filters by text, sector, eligibility and watch list", () => {
    expect(filterUniverse(rows, { q: "app" }).map((r) => r.symbol)).toEqual(["AAPL"]);
    expect(filterUniverse(rows, { sector: "Energy" }).map((r) => r.symbol)).toEqual(["XOM"]);
    expect(filterUniverse(rows, { eligible: "no" }).map((r) => r.symbol)).toEqual(["XOM"]);
    expect(filterUniverse(rows, { eligible: "watch" }).map((r) => r.symbol)).toEqual(["AAPL"]);
  });
  it("sorts by rank with missing values last, or by symbol", () => {
    expect(filterUniverse(rows, {}).map((r) => r.symbol)).toEqual(["AAPL", "MSFT", "NVDA", "XOM"]);
    expect(filterUniverse(rows, { dir: "asc" }).map((r) => r.symbol)).toEqual(["NVDA", "MSFT", "AAPL", "XOM"]);
    expect(filterUniverse(rows, { sort: "symbol" }).map((r) => r.symbol)).toEqual(["AAPL", "MSFT", "NVDA", "XOM"]);
  });
});

describe("market map", () => {
  it("groups returns by sector, best median first", () => {
    const m = marketMap([{ symbol: "A", sector: "S1" }, { symbol: "B", sector: "S1" }, { symbol: "C", sector: "S2" }, { symbol: "D", sector: "S2" }], { A: 100, B: 100, C: 100 }, { A: 90, B: 95, C: 110, D: 5 });
    expect(m.map((s) => s.sector)).toEqual(["S2", "S1"]);
    expect(m[0]?.median).toBeCloseTo(0.1, 6);
    expect(m[0]?.tiles.map((t) => t.symbol)).toEqual(["C", "D"]); // D has no base: last, null
    expect(m[1]?.down).toBe(2);
  });
});

describe("nearest setups", () => {
  it("orders by missing rules then summed distance", () => {
    type W = { s: string; missing_rules: string[] | null; distance: Record<string, { distance?: number | null }> | null };
    const wl: W[] = [
      { s: "BBY", missing_rules: ["P1", "P3"], distance: { P1: { distance: 2.3 }, P3: { distance: 10 } } },
      { s: "NTAP", missing_rules: ["P1"], distance: { P1: { distance: 0.6 } } },
      { s: "VLO", missing_rules: ["P3"], distance: { P3: { distance: 0.36 } } },
    ];
    expect(nearestSetups(wl, 2).map((w) => w.s)).toEqual(["VLO", "NTAP"]);
  });
});
