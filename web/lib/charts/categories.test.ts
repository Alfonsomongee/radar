import { describe, expect, it } from "vitest";
import { CATEGORY_LABEL, CATEGORY_ORDER, categoryOf, groupByCategory, KNOWN, meanChange, type SymbolInfo } from "./categories";
import { MACRO } from "./macro";

const info: Record<string, SymbolInfo> = {
  NVDA: { sector: "Information Technology", industry: "Semiconductors" },
  AMAT: { sector: "Information Technology", industry: "Semiconductor Materials & Equipment" },
  MSFT: { sector: "Information Technology", industry: "Systems Software" },
  GOOGL: { sector: "Communication Services", industry: "Interactive Media & Services" },
  AMZN: { sector: "Consumer Discretionary", industry: "Broadline Retail" },
  XOM: { sector: "Energy", industry: "Integrated Oil & Gas" },
};
const infoOf = (s: string) => info[s];

describe("watchlist categories", () => {
  it("semiconductors are split out of technology by industry; the rest follow the GICS sector", () => {
    expect(categoryOf("NVDA", infoOf("NVDA"))).toBe("semis");
    expect(categoryOf("AMAT", infoOf("AMAT"))).toBe("semis");
    expect(categoryOf("MSFT", infoOf("MSFT"))).toBe("tecnologia");
    expect(categoryOf("GOOGL", infoOf("GOOGL"))).toBe("comunicacion");
    expect(categoryOf("AMZN", infoOf("AMZN"))).toBe("consumo-disc");
    expect(categoryOf("XOM", infoOf("XOM"))).toBe("energia");
  });

  it("ETFs and foreign listings come from the short table, before the sector", () => {
    expect(categoryOf("SMH")).toBe("semis");
    expect(categoryOf("TSM")).toBe("semis");
    expect(categoryOf("ASML")).toBe("semis");
    expect(categoryOf("SPY")).toBe("indices");
    expect(categoryOf("SLV")).toBe("materias");
    expect(categoryOf("TLT")).toBe("tipos");
    expect(categoryOf("EEM")).toBe("indices");
    expect(categoryOf("SPY", { sector: "Financials" })).toBe("indices");
  });

  it("macro series and crypto have their own categories; unknown symbols are unclassified, never lost", () => {
    expect(categoryOf("VIX")).toBe("volatilidad");
    expect(categoryOf("US10Y")).toBe("tipos");
    expect(categoryOf("XAU")).toBe("materias");
    expect(categoryOf("DXY")).toBe("divisas");
    expect(categoryOf("SPX")).toBe("indices");
    expect(categoryOf("BTCUSDT")).toBe("cripto");
    expect(categoryOf("ANT")).toBe("otros");
    expect(categoryOf("ZZZ", { sector: "Something New" })).toBe("otros");
    expect(categoryOf("ZZZ", { sector: null, industry: null })).toBe("otros");
  });

  it("every macro alias and every table entry maps to a labelled category in the display order", () => {
    for (const s of Object.keys(MACRO)) expect(CATEGORY_ORDER).toContain(categoryOf(s));
    for (const c of Object.values(KNOWN)) expect(CATEGORY_LABEL[c]).toBeTruthy();
    expect(new Set(CATEGORY_ORDER).size).toBe(CATEGORY_ORDER.length);
    expect(Object.keys(CATEGORY_LABEL).sort()).toEqual([...CATEGORY_ORDER].sort());
  });

  it("groups keep the display order, the order of addition inside each group, and drop empty groups", () => {
    const list = ["ETHUSDT", "VIX", "GOOGL", "NVDA", "MSFT", "SPY", "AMAT", "BTCUSDT", "ANT"];
    const g = groupByCategory(list, infoOf);
    expect(g.map((x) => x.id)).toEqual(["semis", "tecnologia", "comunicacion", "indices", "volatilidad", "cripto", "otros"]);
    expect(g[0]).toEqual({ id: "semis", label: "Semiconductores", symbols: ["NVDA", "AMAT"] });
    expect(g.at(-2)?.symbols).toEqual(["ETHUSDT", "BTCUSDT"]);
    expect(g.flatMap((x) => x.symbols).sort()).toEqual([...list].sort()); // nothing lost, nothing duplicated
    expect(groupByCategory([], infoOf)).toEqual([]);
  });

  it("the category mean ignores symbols without a quote and is null when none has one", () => {
    const chg: Record<string, number | null> = { A: 2, B: -1, C: null };
    expect(meanChange(["A", "B", "C", "D"], (s) => chg[s])).toBeCloseTo(0.5, 12);
    expect(meanChange(["C", "D"], (s) => chg[s])).toBeNull();
    expect(meanChange([], () => 1)).toBeNull();
  });
});
