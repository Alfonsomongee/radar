import { describe, expect, it } from "vitest";
import { PARAMS } from "@/lib/wealth/analyzer/params";
import type { RuleLine } from "./explain";
import { libreScaleFact, nucleoGlossaryFacts, RULE_GLOSSARY, ruleGlossaryFacts, sourceLabel } from "./labels";

describe("nucleoGlossaryFacts", () => {
  it("explains each fund verdict with the band widths taken from PARAMS and says funds are never sold on the chart", () => {
    const s = String(nucleoGlossaryFacts()["ref.nucleo.veredictos"]);
    expect(s).toContain(String(PARAMS.nucleo.band_underweight_pp));
    expect(s).toContain(String(PARAMS.nucleo.band_overweight_pp));
    expect(s).toContain(String(PARAMS.nucleo.nav_stale_days));
    expect(s).toContain("nunca emite VENDER");
  });
});

describe("RULE_GLOSSARY", () => {
  it("has a plain-language entry for every LIBRE rule (fails if a rule is added without one)", () => {
    for (const [c, comp] of Object.entries(PARAMS.libre.components)) {
      for (const r of Object.keys((comp as { rules: Record<string, unknown> }).rules)) {
        expect(RULE_GLOSSARY[`${c}.${r}`], `${c}.${r}`).toBeDefined();
      }
    }
  });
});

describe("ruleGlossaryFacts", () => {
  const rules: RuleLine[] = [
    { component: "ruptura", rule: "chandelier_break", value: true, points: 10, max: 10, threshold: "se cumple" },
    { component: "extension", rule: "d50_atr", value: null, points: null, max: 7, threshold: "1.5 → 4.5" },
  ];
  it("gives a citable plain explanation for each rule shown, also those without data", () => {
    const f = ruleGlossaryFacts(rules);
    expect(Object.keys(f)).toEqual(["ref.regla.ruptura.chandelier_break", "ref.regla.extension.d50_atr"]);
    expect(String(f["ref.regla.ruptura.chandelier_break"])).toContain("stop dinámico");
  });
  it("states the crypto calendar windows next to the stock ones (engine uses 72 / 290 / 32 days for crypto)", () => {
    const f = ruleGlossaryFacts([
      { component: "ruptura", rule: "weekly_close_below_sma200", value: false, points: 0, max: 7, threshold: "se cumple" },
      { component: "ruptura", rule: "weekly_close_below_sma50", value: false, points: 0, max: 8, threshold: "se cumple" },
      { component: "ruptura", rule: "chandelier_break", value: true, points: 10, max: 10, threshold: "se cumple" },
    ]);
    expect(String(f["ref.regla.ruptura.weekly_close_below_sma200"])).toContain("290 días en cripto");
    expect(String(f["ref.regla.ruptura.weekly_close_below_sma50"])).toContain("72 días en cripto");
    expect(String(f["ref.regla.ruptura.chandelier_break"])).toContain("32 días en cripto");
  });
  it("gives nothing for a profile without rules", () => {
    expect(ruleGlossaryFacts([])).toEqual({});
  });
});

describe("libreScaleFact", () => {
  it("explains the 0-100 scale with the engine thresholds taken from PARAMS", () => {
    const t = PARAMS.libre.thresholds;
    const s = String(libreScaleFact()["ref.libre.escala"]);
    for (const n of [t.vigilar_min, t.reducir_min, t.vender_min, t.vender_requires_ruptura_points]) expect(s).toContain(String(n));
    expect(s).toContain("riesgo de techo");
  });
});

describe("sourceLabel", () => {
  it("names a rule in plain words", () => {
    expect(sourceLabel("regla:ruptura.chandelier_break")).toBe("Ruptura del stop dinámico (Chandelier)");
  });
  it("labels each family of facts", () => {
    expect(sourceLabel("pos.peso_patrimonio_pct")).toBe("Tu posición");
    expect(sourceLabel("tec.rsi_day")).toBe("Dato técnico");
    expect(sourceLabel("met.mvrv")).toBe("Métrica de contexto");
    expect(sourceLabel("tend.estado")).toBe("Tendencia del precio");
    expect(sourceLabel("esc.ruptura.weekly_close_below_sma200")).toBe("Escenario calculado por el motor");
    expect(sourceLabel("news.1")).toBe("Noticia");
  });
  it("never throws on an unknown id", () => {
    expect(sourceLabel("algo.raro")).toBe("Dato");
    expect(sourceLabel("")).toBe("Dato");
  });
});
