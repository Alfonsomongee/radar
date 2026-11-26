import { describe, expect, it } from "vitest";
import { EXPLAIN_DEEP_SYSTEM, EXPLAIN_DEEP_VERSION, EXPLAIN_PROMPT_VERSION, EXPLAIN_SYSTEM, type ExplainInput, explainFacts, explainUserMessage, explanationClaims, parseExplanation } from "./explain";
import { ReportError } from "./integral";

const input: ExplainInput = {
  profile: "libre", verdict: "REDUCIR", score: 61.2, denominator: 85, asOf: "2026-11-11", noData: ["agotamiento.volume_climax"],
  rules: [
    { component: "extension", rule: "rsi_weekly", value: 72.5, points: 3.5, max: 7, threshold: "65 → 80" },
    { component: "ruptura", rule: "chandelier_break", value: true, points: 10, max: 10, threshold: "se cumple" },
    { component: "agotamiento", rule: "volume_climax", value: null, points: null, max: 6, threshold: "se cumple" },
  ],
  position: { quantity: "0.043", costEur: "2300.79", valueEur: "2500", pnlEur: "199.21", pnlPct: 8.66, weightPct: 40 },
};
const facts = explainFacts(input, { "news.1": "2026-11-10 Reuters: titular" });
const ids = new Set(Object.keys(facts));
const good = {
  verdict_echo: "REDUCIR",
  summary: "El motor marca REDUCIR por la ruptura del Chandelier y una extensión moderada.",
  factors: [{ factor: "Ruptura del Chandelier", source: "regla:ruptura.chandelier_break" }],
  watch: ["Volumen semanal"],
  disagreement: { disagrees: false, reason: "" },
  confidence: "medium",
};

describe("explainFacts", () => {
  it("gives the engine verdict, every rule with value / threshold / points and the position; 'sin dato' rules are null", () => {
    expect(facts["pos.veredicto_motor"]).toBe("REDUCIR");
    expect(facts["regla:extension.rsi_weekly"]).toBe("valor 72.5, umbral 65 → 80: 3.5 de 7 puntos");
    expect(facts["regla:ruptura.chandelier_break"]).toBe("valor sí, umbral se cumple: 10 de 10 puntos");
    expect(facts["regla:agotamiento.volume_climax"]).toBeNull();
    expect(facts["pos.puntuacion"]).toBe("61.2 sobre 100 (denominador 85)");
    expect(facts["news.1"]).toContain("Reuters");
  });
  it("lists null facts apart in the user message so the model reports the gaps", () => {
    expect(explainUserMessage("BTC", facts)).toContain("Facts with no data (null): regla:agotamiento.volume_climax");
  });
  it("the system prompt forbids recommendations and pins the verdict echo", () => {
    expect(EXPLAIN_SYSTEM).toContain("Do not recommend buying, selling or holding");
    expect(EXPLAIN_SYSTEM).toContain("pos.veredicto_motor");
  });
  it("LIBRE facts add plain rule names, the score scale and the what-if scenarios computed by the engine", () => {
    expect(String(facts["ref.regla.ruptura.chandelier_break"])).toContain("stop dinámico");
    expect(String(facts["ref.libre.escala"])).toContain("riesgo de techo");
    expect(String(facts["esc.extension.rsi_weekly.max"])).toContain("puntuación");
  });
  it("RADAR and NUCLEO get no LIBRE glossary or scenarios", () => {
    const r = explainFacts({ ...input, profile: "radar", rules: [] });
    expect(Object.keys(r).filter((k) => k.startsWith("esc.") || k.startsWith("ref.regla.") || k === "ref.libre.escala")).toEqual([]);
  });
  it("both prompts ask for plain language, ban internal ids in the text and forbid the model's own arithmetic", () => {
    for (const p of [EXPLAIN_SYSTEM, EXPLAIN_DEEP_SYSTEM]) {
      expect(p).toContain("no finance training");
      expect(p).toContain("Never write internal ids");
      expect(p).toContain("Never do your own arithmetic");
      expect(p).toContain("esc.*");
    }
  });
  it("prompt versions were bumped for the trend-context change", () => {
    expect([EXPLAIN_PROMPT_VERSION, EXPLAIN_DEEP_VERSION]).toEqual(["analyzer-explain-v6", "analyzer-explain-deep-v5"]);
  });
  it("LIBRE facts carry the research glossary (trend, doubts, engine vs trend, stops, rebounds); the crypto lines only for crypto", () => {
    for (const id of ["ref.tendencia", "ref.tendencia_dudas", "ref.motor_vs_tendencia", "ref.stops", "ref.rebotes"]) expect(facts[id], id).toBeDefined();
    expect(facts["ref.tendencia_cripto"]).toBeUndefined();
    expect(explainFacts({ ...input, crypto: true })["ref.tendencia_cripto"]).toBeDefined();
  });
  it("RADAR gets no trend glossary: the radar explanation is untouched", () => {
    const r = explainFacts({ ...input, profile: "radar", rules: [] });
    expect(Object.keys(r).filter((k) => k.startsWith("ref.") || k.startsWith("tend."))).toEqual([]);
  });
  it("NUCLEO facts explain the fund verdicts", () => {
    const n = explainFacts({ ...input, profile: "nucleo", rules: [], nucleo: { rule: "N1", why: "peso bajo objetivo", weightPct: 30, deviationPp: -4 } });
    expect(String(n["ref.nucleo.veredictos"])).toContain("APORTAR_AQUI");
    expect(n["ref.tendencia"]).toBeUndefined();
  });
  it("both prompts tie research claims to the ref facts, ban other studies and allow the trend only as a disagreement", () => {
    for (const p of [EXPLAIN_SYSTEM, EXPLAIN_DEEP_SYSTEM]) {
      expect(p).toContain("ref.tendencia");
      expect(p).toContain("Do not cite any other study or author");
      expect(p).toContain("Present the evidence evenly");
      expect(p).toContain("ref.tendencia_dudas");
      expect(p).toContain("the price trend");
      expect(p).toContain("without turning it into a recommendation");
    }
  });
});

describe("parseExplanation", () => {
  it("accepts a valid answer, also inside a code fence", () => {
    expect(parseExplanation(JSON.stringify(good), ids, "REDUCIR").verdict_echo).toBe("REDUCIR");
    expect(parseExplanation("```json\n" + JSON.stringify(good) + "\n```", ids, "REDUCIR").confidence).toBe("medium");
  });
  it("rejects a verdict echo different from the engine verdict (the model cannot change it)", () => {
    expect(() => parseExplanation(JSON.stringify({ ...good, verdict_echo: "VENDER" }), ids, "REDUCIR")).toThrow(/no coincide/);
  });
  it("rejects invented sources, long summaries and missing pieces", () => {
    expect(() => parseExplanation(JSON.stringify({ ...good, factors: [{ factor: "x", source: "regla:inventada" }] }), ids, "REDUCIR")).toThrow(ReportError);
    expect(() => parseExplanation(JSON.stringify({ ...good, summary: Array(121).fill("palabra").join(" ") }), ids, "REDUCIR")).toThrow(/120/);
    expect(() => parseExplanation(JSON.stringify({ ...good, summary: Array(120).fill("palabra").join(" ") }), ids, "REDUCIR")).not.toThrow();
    expect(() => parseExplanation(JSON.stringify({ ...good, factors: [] }), ids, "REDUCIR")).toThrow(ReportError);
    expect(() => parseExplanation(JSON.stringify({ ...good, confidence: "alta" }), ids, "REDUCIR")).toThrow(ReportError);
    expect(() => parseExplanation("no json", ids, "REDUCIR")).toThrow(/JSON/);
  });
  it("allows disagreement only with a reason, and never alters the echo", () => {
    const d = parseExplanation(JSON.stringify({ ...good, disagreement: { disagrees: true, reason: "Resultados recientes invalidan la señal técnica" } }), ids, "REDUCIR");
    expect([d.disagreement.disagrees, d.verdict_echo]).toEqual([true, "REDUCIR"]);
    expect(() => parseExplanation(JSON.stringify({ ...good, disagreement: { disagrees: true, reason: "" } }), ids, "REDUCIR")).toThrow(ReportError);
  });
});

describe("deep explanation (thinking model)", () => {
  const deepGood = {
    ...good,
    analysis: "El motor pesa sobre todo la ruptura del Chandelier (10 de 10 puntos); la extensión semanal aporta 3,5 de 7.",
    tensions: [{ point: "Ruptura completa pero extensión moderada", sources: ["regla:ruptura.chandelier_break", "regla:extension.rsi_weekly"] }],
    triggers: [{ trigger: "Si el RSI semanal sube por encima de 80 la regla de extensión suma los 7 puntos", source: "regla:extension.rsi_weekly" }],
  };
  it("accepts the optional analysis, tensions and triggers and keeps them", () => {
    const e = parseExplanation(JSON.stringify(deepGood), ids, "REDUCIR");
    expect(e.analysis).toContain("Chandelier");
    expect(e.tensions?.[0]?.sources).toHaveLength(2);
    expect(e.triggers?.[0]?.source).toBe("regla:extension.rsi_weekly");
  });
  it("rejects tensions or triggers that cite an id that was not given, and an over-long analysis", () => {
    expect(() => parseExplanation(JSON.stringify({ ...deepGood, tensions: [{ point: "x", sources: ["inventado"] }] }), ids, "REDUCIR")).toThrow(ReportError);
    expect(() => parseExplanation(JSON.stringify({ ...deepGood, triggers: [{ trigger: "x", source: "inventado" }] }), ids, "REDUCIR")).toThrow(ReportError);
    expect(() => parseExplanation(JSON.stringify({ ...deepGood, analysis: "palabra ".repeat(500) }), ids, "REDUCIR")).toThrow(ReportError);
  });
  it("accepts the optional research evidence when each item cites a ref.* fact, and counts it in the numeric check", () => {
    const e = parseExplanation(JSON.stringify({ ...deepGood, evidence: [{ point: "En futuros diversificados, el rendimiento a 12 meses predijo el siguiente.", source: "ref.tendencia" }] }), ids, "REDUCIR");
    expect(e.evidence).toEqual([{ point: "En futuros diversificados, el rendimiento a 12 meses predijo el siguiente.", source: "ref.tendencia" }]);
    expect(explanationClaims(e).some((c) => c.source === "ref.tendencia")).toBe(true);
  });
  it("rejects evidence that cites an unknown id or a fact that is not research (ref.*)", () => {
    expect(() => parseExplanation(JSON.stringify({ ...deepGood, evidence: [{ point: "x", source: "ref.inventado" }] }), ids, "REDUCIR")).toThrow(ReportError);
    expect(() => parseExplanation(JSON.stringify({ ...deepGood, evidence: [{ point: "x", source: "pos.veredicto_motor" }] }), ids, "REDUCIR")).toThrow(/ref\.\*/);
    expect(() => parseExplanation(JSON.stringify({ ...deepGood, evidence: "no es lista" }), ids, "REDUCIR")).toThrow(ReportError);
  });
  it("the deep prompt asks for evidence that names the horizon and never claims it predicts the asset", () => {
    expect(EXPLAIN_DEEP_SYSTEM).toContain('"evidence"');
    expect(EXPLAIN_DEEP_SYSTEM).toContain("never claims it predicts this asset");
  });
  it("crypto positions get a fact that says the windows are calendar-equivalent", () => {
    expect(String(explainFacts({ ...input, crypto: true })["pos.tipo_activo"])).toContain("290 en vez de 200");
    expect(explainFacts(input)["pos.tipo_activo"]).toBeUndefined();
  });
  it("still enforces the engine verdict echo", () => {
    expect(() => parseExplanation(JSON.stringify({ ...deepGood, verdict_echo: "VENDER" }), ids, "REDUCIR")).toThrow(ReportError);
  });
  it("extracts the JSON when a thinking model wraps it in prose", () => {
    const e = parseExplanation(`Aquí tienes:\n${JSON.stringify(deepGood)}\nFin.`, ids, "REDUCIR");
    expect(e.verdict_echo).toBe("REDUCIR");
  });
  it("the deep prompt keeps the safety rules", () => {
    expect(EXPLAIN_DEEP_SYSTEM).toContain("EXACTLY the verdict");
    expect(EXPLAIN_DEEP_SYSTEM).toContain("Do not recommend buying, selling or holding");
    expect(EXPLAIN_DEEP_SYSTEM).toContain("ONLY in \"disagreement\"");
  });
  it("lists the claims to check, with tensions citing all their sources", () => {
    const e = parseExplanation(JSON.stringify(deepGood), ids, "REDUCIR");
    const claims = explanationClaims(e);
    expect(claims).toHaveLength(3);
    expect(claims.some((c) => Array.isArray(c.source) && c.source.length === 2)).toBe(true);
  });
});
