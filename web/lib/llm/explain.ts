// LLM explanation of an analyzer verdict (docs/ANALYZER.md §6). The engine decides; the model only
// explains. `verdict_echo` must be identical to the engine verdict, every claim cites a given fact id,
// the summary has at most 120 words, and the model may DISAGREE (shown apart, labelled as the model's
// opinion) but can never change the verdict. Pure: no network, no env.
import { type Facts, extractJson, ReportError } from "./integral";
import { libreScaleFact, nucleoGlossaryFacts, ruleGlossaryFacts } from "./labels";
import { scenarioFacts } from "./scenarios";
import { trendGlossaryFacts } from "./trend";

export const EXPLAIN_PROMPT_VERSION = "analyzer-explain-v6";
export const EXPLAIN_DEEP_VERSION = "analyzer-explain-deep-v5";

export type Explanation = {
  verdict_echo: string;
  summary: string;
  factors: { factor: string; source: string }[];
  watch: string[];
  disagreement: { disagrees: boolean; reason: string };
  confidence: "low" | "medium" | "high";
  /** Deep mode only: a longer step-by-step reading, the tensions between facts and what would change the engine verdict. */
  analysis?: string;
  tensions?: { point: string; sources: string[] }[];
  triggers?: { trigger: string; source: string }[];
  /** Deep mode only: what the research found that bears on this asset (each cites a `ref.*` fact). */
  evidence?: { point: string; source: string }[];
  /** Numbers quoted by the model that the cited fact does not contain (set by the caller; shown as a warning). */
  checks?: string[];
};

export type RuleLine = { component: string; rule: string; value: number | boolean | null; points: number | null; max: number; threshold: string };
export type ExplainInput = {
  profile: "nucleo" | "radar" | "libre";
  /** Crypto asset: adds the crypto-specific research lines to the glossary. */
  crypto?: boolean;
  verdict: string;
  score: number | null;
  denominator?: number;
  asOf: string;
  rules: RuleLine[]; // LIBRE
  nucleo?: { rule: string | null; why: string; weightPct: number; deviationPp: number | null }; // NUCLEO
  position: { quantity: string; costEur: string | null; valueEur: string | null; pnlEur: string | null; pnlPct: number | null; weightPct: number | null };
  noData: string[];
};

const f2 = (x: number) => (Math.round(x * 100) / 100).toString();

/** Facts handed to the model: the verdict and every rule with value, threshold and points, plus the position. */
export function explainFacts(i: ExplainInput, extra: Facts = {}): Facts {
  const f: Facts = {};
  f["pos.perfil"] = i.profile;
  f["pos.veredicto_motor"] = i.verdict;
  f["pos.datos_a"] = i.asOf;
  if (i.score !== null) f["pos.puntuacion"] = `${f2(i.score)} sobre 100 (denominador ${i.denominator ?? 100})`;
  f["pos.cantidad"] = i.position.quantity;
  f["pos.coste_eur"] = i.position.costEur;
  f["pos.valor_eur"] = i.position.valueEur;
  f["pos.ganancia_eur"] = i.position.pnlEur;
  f["pos.ganancia_pct"] = i.position.pnlPct === null ? null : f2(i.position.pnlPct);
  f["pos.peso_patrimonio_pct"] = i.position.weightPct === null ? null : f2(i.position.weightPct);
  if (i.crypto) f["pos.tipo_activo"] = "criptomoneda: cotiza todos los días, así que el motor mide con ventanas más largas (media de 72 días en vez de 50 sesiones, de 290 en vez de 200, y máximo de 32 días en vez de 22); todas las cifras de tendencia están en esas ventanas";
  for (const r of i.rules) {
    const id = `regla:${r.component}.${r.rule}`;
    f[id] = r.points === null
      ? null
      : `valor ${typeof r.value === "boolean" ? (r.value ? "sí" : "no") : f2(Number(r.value))}, umbral ${r.threshold}: ${f2(r.points)} de ${r.max} puntos`;
  }
  if (i.nucleo) {
    f[`regla:${i.nucleo.rule ?? "dentro_de_banda"}`] = i.nucleo.why;
    f["regla:peso_en_nucleo_pct"] = f2(i.nucleo.weightPct);
    f["regla:desviacion_pp"] = i.nucleo.deviationPp === null ? null : f2(i.nucleo.deviationPp);
  }
  if (i.profile === "libre") {
    // Plain names for the rules, how to read the score, and the what-ifs computed by the engine (the model must not do that arithmetic).
    Object.assign(f, ruleGlossaryFacts(i.rules), libreScaleFact(), scenarioFacts(i.rules, i.denominator ?? 100), trendGlossaryFacts(i.crypto === true));
  }
  if (i.profile === "nucleo") Object.assign(f, nucleoGlossaryFacts());
  return { ...f, ...extra };
}

/** Shared by both prompts: how the text must read. The reader is a smart person with no finance training. */
const PLAIN_STYLE = [
  "Style (it matters as much as accuracy): the reader is an intelligent person with no finance training.",
  "- Write plain, spoken Spanish with short sentences, as if explaining it to a friend across a table. No jargon without an explanation.",
  '- Never write internal ids or code names in the text (for example chandelier_break, d50_atr, weekly_close_below_sma50, regla:..., tec.rsi_day, SMA200). Describe each rule by its plain name, taken from the "ref.regla.*" facts. Technical terms that remain (RSI, ATR, MVRV, VIX...) get a few words of explanation the first time they appear.',
  "- Lead with the answer: what the engine says and the main reason, then the detail.",
  "- Quote only the figures that help the reader understand, at most four per paragraph; never list every metric. Do not say the same fact twice in different sections.",
  '- Whenever you mention the score, say what it means. Use the fact "ref.libre.escala" when it is present.',
  '- Never do your own arithmetic. For any "if X happens" statement, quote the matching "esc.*" fact (it holds the new score and the engine verdict for that case) and cite it. If there is no "esc.*" fact for it, give the threshold from the facts without computing a new score.',
  '- Explain as consequences ("esto pesa porque...", "pero..."), not as a list of values.',
].join("\n");

const SHARED_RULES = [
  '- "verdict_echo" must be EXACTLY the verdict given in the fact "pos.veredicto_motor". You cannot change it, soften it or argue for another one there.',
  "- Do not recommend buying, selling or holding, and give no price targets. Explain why the engine says what it says, which rules weigh most, and what could change it.",
  '- Facts that are null have no data: mention the relevant gaps in "watch" instead of assuming a value.',
  "- A claim may only say what its cited fact says: no extra concepts, and numbers exactly as the fact gives them (a fraction such as 0.598 may be written as 59.8 %).",
  '- Facts whose id starts with "ref." define terms and thresholds; "rad.entrada.*" say whether the stock passes each radar entry rule today. Compare every score with its threshold before judging it. Read MomRank with its definition.',
  '- Headlines tagged "[NO menciona a la empresa]" are not company news: do not use them as a factor.',
  '- Facts whose id starts with "met." are context metrics (on-chain data, sentiment, fund factsheet, risk computed from our own prices), each with its date and source. They never change the verdict: use them to explain the context, compare them with their "ref." line, and say so in "watch" when one is marked ANTIGUO.',
  '- Facts whose id starts with "tend." describe the price trend (price against its long moving average and the 12-month return), and "tend.estado" is its plain label. The engine\'s LIBRE score measures top risk, not trend ("ref.motor_vs_tendencia"), so the two can point in different directions: say so plainly, in the reading, and describe the trend state without turning it into a recommendation.',
  '- What research found about trends, stops or sharp falls may be said only from the "ref.tendencia", "ref.tendencia_cripto", "ref.tendencia_dudas", "ref.stops" and "ref.rebotes" facts, as historical averages and never as a promise for this asset. Present the evidence evenly: when a doubt fact exists, give the reader both the supporting and the contrary findings, and say which horizon (days, weeks or 12 months) each finding is about. Do not cite any other study or author. A very low RSI or a deep fall does not tell the reader that a rebound is coming or that the fall will continue: do not suggest either.',
  '- Facts whose id starts with "ref.nucleo" explain the verdicts of an index fund: use them to say, in plain words, what the verdict means for the next contribution.',
  "- Write every string value in Spanish (Spain). Keep JSON keys and enum values in English.",
  '- Money in Spanish style: millions as "M$" and billions as "mil M$" (12152000000 -> "12.152 M$" or "12,15 mil M$"). Never write "mm", "bn" or "B".',
].join("\n");

export const EXPLAIN_SYSTEM = [
  'You explain the verdict of a deterministic portfolio-rules engine to a private investor. You receive the VERDICT already computed by the engine and a list of FACTS, each with an id (for example "regla:ruptura.chandelier_break"). Use ONLY those facts; never outside knowledge.',
  "",
  PLAIN_STYLE,
  "",
  "Rules:",
  SHARED_RULES,
  '- Every factor must cite, in "source", exactly one fact id that was given. Do not invent ids. The id goes only in "source", never in the text.',
  '- If you think the technical rules miss something visible in the facts (news, filings, the price trend), say so ONLY in "disagreement": set "disagrees" to true and give the reason, in plain words. This never changes the verdict.',
  "- Answer with a single JSON object and nothing else, with exactly these keys:",
  "",
  '{"verdict_echo": "string",',
  ' "summary": "string, 2-3 sentences and at most 80 words: the verdict in plain words and the main reason",',
  ' "factors": [{"factor": "string, one plain sentence of at most 30 words: what weighs in the verdict and why", "source": "fact id"}],',
  ' "watch": ["one short sentence: what to look at next and why it matters"],',
  ' "disagreement": {"disagrees": false, "reason": "string"},',
  ' "confidence": "low|medium|high"}',
  "",
  "Use 2-5 factors and 2-4 watch items.",
].join("\n");

/** «A fondo»: same rules, answered by a thinking model, with a longer reading, tensions and the triggers that would move the verdict. */
export const EXPLAIN_DEEP_SYSTEM = [
  'You explain the verdict of a deterministic portfolio-rules engine to a private investor, in depth. You receive the VERDICT already computed by the engine and a list of FACTS, each with an id (for example "regla:ruptura.chandelier_break"). Use ONLY those facts; never outside knowledge.',
  "",
  "Work in this order before writing:",
  "1. Identify which rules and facts weigh most in the verdict (points, thresholds, the share of the score they carry).",
  "2. Cross-check the families of facts (rules, technical, radar, fundamentals, news, position) and find the tensions between them.",
  '3. For each rule close to a threshold, find the matching "esc.*" fact that says what would happen if it flipped.',
  "4. Re-read each claim against its cited fact: number, sign, meaning. Then write it for a reader with no finance training.",
  "",
  "Budget: your reasoning counts against a fixed output limit. Keep the deliberation compact (a few thousand tokens at most) and always leave room to write the complete JSON object; an answer that is cut off is worthless.",
  "",
  PLAIN_STYLE,
  "",
  "Rules:",
  SHARED_RULES,
  "- Every cited source must be a fact id that was given. Do not invent ids. The id goes only in the source fields, never in the text.",
  "- Give no valuation. Explain, compare and say what could change the engine's reading.",
  '- If the facts suggest the engine misses something (news, filings, position size, the price trend), say so ONLY in "disagreement" (disagrees=true plus the reason, in plain words). This never changes the verdict.',
  '- "triggers" must be concrete and checkable, each one built on one "esc.*" fact (cite it as source), never generic advice. Write them as "Si ..., la puntuación pasaría a ... y el veredicto a ...".',
  '- "evidence" is optional (0-3 items): what the research facts ("ref.tendencia", "ref.tendencia_cripto", "ref.tendencia_dudas", "ref.stops", "ref.rebotes") found that bears on this asset today. Each item says in plain words what was studied (which assets, and the horizon: days, weeks or 12 months) and what was found, cites ONE "ref.*" fact as source, and never claims it predicts this asset. Use [] when no research fact bears on this position.',
  '- "tensions" are things that look contradictory. Write each as "Por un lado ... pero por otro ..." and say in a few words why both can be true.',
  "- Answer with a single JSON object and nothing else, with exactly these keys:",
  "",
  '{"verdict_echo": "string",',
  ' "summary": "string, 2-3 sentences and at most 80 words: the verdict in plain words and the main reason",',
  ' "analysis": "string, 150 to 300 words in three short paragraphs separated by a blank line: 1) why the engine says what it says, 2) what the rest of the data adds (context, size of the position), 3) what to keep in mind",',
  ' "factors": [{"factor": "string, one plain sentence of at most 30 words", "source": "fact id"}],',
  ' "tensions": [{"point": "string", "sources": ["fact id", "fact id"]}],',
  ' "triggers": [{"trigger": "string", "source": "esc.* fact id"}],',
  ' "evidence": [{"point": "string", "source": "ref.* fact id"}],',
  ' "watch": ["one short sentence: what to look at next and why it matters"],',
  ' "disagreement": {"disagrees": false, "reason": "string"},',
  ' "confidence": "low|medium|high"}',
  "",
  "Use 3-6 factors, 0-3 tensions, 1-4 triggers, 0-3 evidence items and 2-4 watch items.",
].join("\n");

export function explainUserMessage(label: string, facts: Facts): string {
  const lines = Object.entries(facts).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  const missing = Object.entries(facts).filter(([, v]) => v === null).map(([k]) => k);
  return [`Position: ${label}`, "", "FACTS:", ...lines, ...(missing.length ? ["", `Facts with no data (null): ${missing.join(", ")}`] : [])].join("\n");
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, what: string): string => {
  if (typeof x !== "string" || x.trim() === "") throw new ReportError(`${what}: se esperaba texto`);
  return x;
};

/** Validates the model answer. `ids`: fact ids given; `verdict`: the engine verdict the echo must equal. */
export function parseExplanation(text: string, ids: ReadonlySet<string>, verdict: string): Explanation {
  const cleaned = extractJson(text);
  let raw: unknown;
  try {
    raw = JSON.parse(cleaned);
  } catch {
    throw new ReportError("la respuesta no es JSON válido");
  }
  if (!isObj(raw)) throw new ReportError("la respuesta no es un objeto JSON");
  const echo = str(raw.verdict_echo, "verdict_echo");
  if (echo !== verdict) throw new ReportError(`verdict_echo «${echo}» no coincide con el veredicto del motor «${verdict}»`);
  const summary = str(raw.summary, "summary");
  if (summary.trim().split(/\s+/).length > 120) throw new ReportError("summary supera las 120 palabras");
  if (!Array.isArray(raw.factors) || raw.factors.length === 0) throw new ReportError("factors: se esperaba una lista no vacía");
  const factors = raw.factors.map((e, i) => {
    if (!isObj(e)) throw new ReportError(`factors[${i}]: se esperaba un objeto`);
    const source = str(e.source, `factors[${i}].source`);
    if (!ids.has(source)) throw new ReportError(`factors[${i}].source «${source}» no es un id de hecho entregado`);
    return { factor: str(e.factor, `factors[${i}].factor`), source };
  });
  if (!Array.isArray(raw.watch)) throw new ReportError("watch: se esperaba una lista");
  const watch = raw.watch.map((s, i) => str(s, `watch[${i}]`));
  const d = raw.disagreement;
  if (!isObj(d) || typeof d.disagrees !== "boolean") throw new ReportError("disagreement.disagrees debe ser booleano");
  const reason = typeof d.reason === "string" ? d.reason : "";
  if (d.disagrees && reason.trim() === "") throw new ReportError("disagreement.reason es obligatorio si disagrees es true");
  const c = raw.confidence;
  if (c !== "low" && c !== "medium" && c !== "high") throw new ReportError("confidence debe ser low, medium o high");
  const out: Explanation = { verdict_echo: echo, summary, factors, watch, disagreement: { disagrees: d.disagrees, reason }, confidence: c };
  // Deep-mode extras (optional): validated the same way as the factors.
  if (raw.analysis !== undefined) {
    const analysis = str(raw.analysis, "analysis");
    if (analysis.trim().split(/\s+/).length > 450) throw new ReportError("analysis supera las 450 palabras");
    out.analysis = analysis;
  }
  const known = (id: unknown, what: string) => {
    const s = str(id, what);
    if (!ids.has(s)) throw new ReportError(`${what} «${s}» no es un id de hecho entregado`);
    return s;
  };
  if (raw.tensions !== undefined) {
    if (!Array.isArray(raw.tensions)) throw new ReportError("tensions: se esperaba una lista");
    out.tensions = raw.tensions.map((t, i) => {
      if (!isObj(t) || !Array.isArray(t.sources) || t.sources.length === 0) throw new ReportError(`tensions[${i}]: se esperaba point y sources`);
      return { point: str(t.point, `tensions[${i}].point`), sources: t.sources.map((x, k) => known(x, `tensions[${i}].sources[${k}]`)) };
    });
  }
  if (raw.triggers !== undefined) {
    if (!Array.isArray(raw.triggers)) throw new ReportError("triggers: se esperaba una lista");
    out.triggers = raw.triggers.map((t, i) => {
      if (!isObj(t)) throw new ReportError(`triggers[${i}]: se esperaba un objeto`);
      return { trigger: str(t.trigger, `triggers[${i}].trigger`), source: known(t.source, `triggers[${i}].source`) };
    });
  }
  if (raw.evidence !== undefined) {
    if (!Array.isArray(raw.evidence)) throw new ReportError("evidence: se esperaba una lista");
    out.evidence = raw.evidence.map((t, i) => {
      if (!isObj(t)) throw new ReportError(`evidence[${i}]: se esperaba un objeto`);
      const source = known(t.source, `evidence[${i}].source`);
      if (!source.startsWith("ref.")) throw new ReportError(`evidence[${i}].source «${source}» debe ser un hecho ref.* con la investigación`);
      return { point: str(t.point, `evidence[${i}].point`), source };
    });
  }
  return out;
}

/** Every claim of an explanation paired with the fact it cites, for the numeric check. */
export function explanationClaims(e: Explanation): { text: string; source: string | string[] }[] {
  return [
    ...e.factors.map((f) => ({ text: f.factor, source: f.source })),
    ...(e.triggers ?? []).map((t) => ({ text: t.trigger, source: t.source })),
    ...(e.tensions ?? []).map((t) => ({ text: t.point, source: t.sources })),
    ...(e.evidence ?? []).map((t) => ({ text: t.point, source: t.source })),
  ];
}
