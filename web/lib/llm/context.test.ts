import { describe, expect, it } from "vitest";
import { entryFacts, glossaryFacts, newsRelevance, numberMismatches, recentFacts, reportMismatches } from "./context";

const rising = Array.from({ length: 300 }, (_, i) => 100 + i * 0.5);

describe("glossary", () => {
  it("states the thresholds and that MomRank skips the last month", () => {
    const g = glossaryFacts();
    expect(g["ref.C1"]).toContain("80");
    expect(g["ref.C1"]).toContain("90");
    expect(String(g["ref.mom_rank"])).toContain("EXCLUYE el último mes");
    expect(String(g["ref.conviction"])).toContain("ConvRank");
  });
});

describe("entry selection computed today", () => {
  const base = { conviction_rank: 83.2, fund_rank: 60.9, mom_rank: 98.1, regime: "NEUTRAL", closes: rising, d50Atr: -4.6 };
  it("a Dell-like case passes C1-C4 but is far below the pullback zone", () => {
    const f = entryFacts(base);
    expect(String(f["rad.entrada.C1"])).toMatch(/^cumple/);
    expect(String(f["rad.entrada.C2"])).toMatch(/^cumple/);
    expect(String(f["rad.entrada.C3"])).toMatch(/^cumple/);
    expect(String(f["rad.entrada.C4"])).toMatch(/^cumple/);
    expect(String(f["rad.entrada.P1"])).toMatch(/^no cumple.*por debajo de la zona/);
  });
  it("uses the stricter ConvRank in DEFENSIVE and has no threshold in STRESS", () => {
    expect(String(entryFacts({ ...base, regime: "DEFENSIVE" })["rad.entrada.C1"])).toMatch(/^no cumple.*90/);
    expect(String(entryFacts({ ...base, regime: "STRESS" })["rad.entrada.C1"])).toMatch(/^sin dato/);
  });
  it("omits what it cannot know and marks C4 as sin dato with short history", () => {
    const f = entryFacts({ ...base, fund_rank: null, d50Atr: null, closes: rising.slice(0, 50) });
    expect("rad.entrada.C2" in f).toBe(false);
    expect("rad.entrada.P1" in f).toBe(false);
    expect(String(f["rad.entrada.C4"])).toMatch(/^sin dato/);
  });
});

describe("recent behaviour", () => {
  const bars = [...Array.from({ length: 25 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, close: 100 })), { date: "2026-11-05", close: 80 }, { date: "2026-11-06", close: 90 }];
  it("reports the last sessions, the extreme days and the staleness", () => {
    const f = recentFacts(bars, "2026-11-08");
    expect(f["tec.ret_1d"]).toBeCloseTo(0.125, 4);
    expect(f["tec.peor_dia_20d"]).toBe("-0.2 el 2026-11-05");
    expect(f["tec.mejor_dia_20d"]).toBe("0.125 el 2026-11-06");
    expect(f["tec.caida_desde_max_cierre_20d"]).toBeCloseTo(-0.1, 4);
    expect(f["tec.dias_desde_ultimo_cierre"]).toBe(2);
  });
  it("needs a few bars", () => {
    expect(recentFacts([{ date: "2026-01-01", close: 1 }], "2026-01-02")).toEqual({});
  });
});

describe("headline relevance", () => {
  it("flags headlines that do not name the company", () => {
    expect(newsRelevance("Nvidia scandal deepens as banned chips traced to China", "DELL", "Dell Technologies Inc.")).toBe("NO menciona a la empresa");
    expect(newsRelevance("Dell raises AI server forecast", "DELL", "Dell Technologies Inc.")).toBe("menciona a la empresa");
    expect(newsRelevance("Why DELL stock fell", "DELL", null)).toBe("menciona a la empresa");
  });
});

describe("numbers quoted by the model", () => {
  const facts = { "ttm.roic_ttm": 0.598, "tec.ret_3m": -0.2443, "ttm.cfo_ttm": 12152000000, "rad.entrada.C1": "cumple: ConvRank 83.2 frente a 80", "tec.close": 373.68 };
  it("accepts a fraction quoted as a percentage, in millions, with comma decimals and inside a text fact", () => {
    expect(numberMismatches("ROIC de casi el 59,8 %", "ttm.roic_ttm", facts)).toEqual([]);
    expect(numberMismatches("El rendimiento a 3 meses registra una contracción del 24.43%", "tec.ret_3m", facts)).toEqual([]);
    expect(numberMismatches("flujo de caja operativo de 12,152 millones", "ttm.cfo_ttm", facts)).toEqual([]);
    expect(numberMismatches("flujo de caja operativo de 12,15 mil M$", "ttm.cfo_ttm", facts)).toEqual([]);
    expect(numberMismatches("flujo de caja operativo de 12.152 M$", "ttm.cfo_ttm", facts)).toEqual([]);
    expect(numberMismatches("ConvRank de 83,2 supera el umbral de 80", "rad.entrada.C1", facts)).toEqual([]);
    expect(numberMismatches("cierre de 373.68", "tec.close", facts)).toEqual([]);
  });
  it("rejects a number that the cited fact does not contain", () => {
    expect(numberMismatches("ROIC del 45 %", "ttm.roic_ttm", facts)).toHaveLength(1);
    expect(numberMismatches("caída del 30,1 % en tres meses", "tec.ret_3m", facts)).toHaveLength(1);
  });
  it("ignores years, small counts and unknown ids", () => {
    expect(numberMismatches("en 2026 hay 3 riesgos y 2 de ellos", "ttm.roic_ttm", facts)).toEqual([]);
    expect(numberMismatches("algo de 99 %", "no.existe", facts)).toEqual([]);
  });
  it("ignores numbers inside names and score denominators (NVDA report, 2026-11-13)", () => {
    const f = { "tec.close": 173.73, "tec.sma200": 204.47, "tec.sma50": 217.12, "regla:ruptura.chandelier_break": "valor sí: 10 de 10 puntos" };
    expect(numberMismatches("Cierre semanal bajo SMA200 y bajo SMA50 suman 15/15", "regla:ruptura.chandelier_break", f)).toEqual([]);
    expect(numberMismatches("Ruptura y agotamiento suman 31/100", "regla:ruptura.chandelier_break", f)).toEqual([]);
  });
  it("accepts a real figure taken from another fact, but not an invented one", () => {
    const f = { "tec.close": 173.73, "tec.sma200": 204.47, "tec.sma50": 217.12 };
    expect(numberMismatches("Precio 173.73 por debajo de SMA200 204.47 y SMA50 217.12", "tec.close", f)).toEqual([]);
    expect(numberMismatches("Precio 173.73 frente a un objetivo de 250.10", "tec.close", f)).toHaveLength(1);
  });
  it("checks every item of a report", () => {
    const bad = reportMismatches([{ text: "ROIC del 45 %", source: "ttm.roic_ttm" }, { text: "ROIC del 59,8 %", source: "ttm.roic_ttm" }], facts);
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain("ttm.roic_ttm");
  });
});
