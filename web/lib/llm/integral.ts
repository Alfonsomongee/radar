// On-demand integral analysis of one company (button on /ticker). Pure: builds the facts the model
// may use, the prompt, and validates the answer. Qualitative context only: it never feeds the
// strategy, gives no recommendation and no price target (same rule as the EDGAR analyst, SPEC §7).
//
// Every fact has an id ("tec.rsi_week", "fun.FY2025.fcf_margin"...). The model must cite those ids
// as `source`; an answer that cites an id that was not given is rejected.
import type { Bar, Regime, Score, Signal, WatchItem } from "@/lib/data";
import type { AnalystReport } from "@/lib/analyst";
import type { FundamentalLine } from "@/lib/fundamentals";
import type { News } from "@/lib/finnhub";
import { atr, d50, type Ohlcv, rsi, sma, weekly } from "@/lib/indicators";
import type { Cluster } from "@/lib/insiders";
import { newsRelevance } from "./context";

export const PROMPT_VERSION = "integral-v2";

export type FactValue = string | number | boolean | null;
export type Facts = Record<string, FactValue>;

export type Level = "low" | "medium" | "high";
export type Evidence = { point: string; source: string };
export type IntegralReport = {
  summary: string;
  technical: { reading: string; evidence: Evidence[] };
  fundamental: { reading: string; evidence: Evidence[] };
  radar: { reading: string; evidence: Evidence[] };
  coherence: { aligned: boolean; comment: string };
  strengths: Evidence[];
  risks: Evidence[];
  watch: string[];
  data_gaps: string[];
  confidence: Level;
  /** Numbers quoted by the model that the cited fact does not contain (set by the caller after validation; shown as a warning). */
  checks?: string[];
};

const r = (x: number | null | undefined, d = 4): number | null => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const last = <T>(xs: readonly T[]): T | undefined => xs[xs.length - 1];
const lastNum = (xs: readonly (number | null)[]): number | null => {
  for (let i = xs.length - 1; i >= 0; i--) {
    const v = xs[i];
    if (v !== null && v !== undefined) return v;
  }
  return null;
};

/** Technical facts from daily bars (ascending). Everything is derived with the same functions as the chart. */
export function technicalFacts(bars: Bar[]): Facts {
  const f: Facts = {};
  if (bars.length === 0) return f;
  const b: Ohlcv[] = bars;
  const c = b.map((x) => x.close);
  const lastBar = last(b) as Ohlcv;
  const close = lastBar.close;
  f["tec.date"] = lastBar.date;
  f["tec.close"] = r(close, 2);
  const ret = (n: number) => (c.length > n ? r(close / (c[c.length - 1 - n] as number) - 1) : null);
  f["tec.ret_1m"] = ret(21);
  f["tec.ret_3m"] = ret(63);
  f["tec.ret_6m"] = ret(126);
  f["tec.ret_12m"] = ret(252);
  const s50 = lastNum(sma(c, 50));
  const s200 = lastNum(sma(c, 200));
  f["tec.sma50"] = r(s50, 2);
  f["tec.sma200"] = r(s200, 2);
  f["tec.dist_sma50"] = s50 ? r(close / s50 - 1) : null;
  f["tec.dist_sma200"] = s200 ? r(close / s200 - 1) : null;
  f["tec.d50_atr"] = r(lastNum(d50(b)), 2);
  f["tec.rsi_day"] = r(lastNum(rsi(c, 14)), 1);
  const wk = weekly(b);
  f["tec.rsi_week"] = r(lastNum(rsi(wk.map((x) => x.close), 14)), 1);
  const a14 = lastNum(atr(b, 14));
  f["tec.atr14_pct"] = a14 ? r(a14 / close) : null;
  const win = b.slice(-252);
  const hi = Math.max(...win.map((x) => x.high));
  const lo = Math.min(...win.map((x) => x.low));
  f["tec.high_52w"] = r(hi, 2);
  f["tec.low_52w"] = r(lo, 2);
  f["tec.below_high_52w"] = r(close / hi - 1);
  f["tec.above_low_52w"] = r(close / lo - 1);
  const a22 = lastNum(atr(b, 22));
  const hi22 = Math.max(...b.slice(-22).map((x) => x.high));
  f["tec.chandelier_22_3"] = a22 ? r(hi22 - 3 * a22, 2) : null;
  let up = 0;
  for (let i = wk.length - 1; i > 0 && (wk[i] as Ohlcv).close > (wk[i - 1] as Ohlcv).close; i--) up++;
  f["tec.weeks_up_in_a_row"] = up;
  const avg = (xs: Ohlcv[]) => (xs.length ? xs.reduce((s, x) => s + x.volume, 0) / xs.length : null);
  const v20 = avg(b.slice(-20));
  const v60 = avg(b.slice(-60));
  f["tec.volume_20d_vs_60d"] = v20 && v60 ? r(v20 / v60 - 1) : null;
  f["tec.bars_available"] = b.length;
  return f;
}

/** Fundamental facts: last 5 fiscal years + TTM, plus year-over-year revenue growth. */
export function fundamentalFacts(lines: FundamentalLine[]): Facts {
  const f: Facts = {};
  const fy = lines.filter((l) => l.kind === "FY").slice(-5);
  const ttm = lines.filter((l) => l.kind === "TTM").slice(-1);
  const put = (key: string, l: FundamentalLine, prev?: FundamentalLine) => {
    f[`fun.${key}.revenue`] = r(l.revenue, 0);
    f[`fun.${key}.operating_margin`] = r(l.operatingMargin);
    f[`fun.${key}.net_income`] = r(l.netIncome, 0);
    f[`fun.${key}.fcf`] = r(l.fcf, 0);
    f[`fun.${key}.fcf_margin`] = r(l.fcfMargin);
    f[`fun.${key}.total_debt`] = r(l.totalDebt, 0);
    f[`fun.${key}.cash`] = r(l.cash, 0);
    f[`fun.${key}.net_debt`] = l.totalDebt !== null && l.cash !== null ? r(l.totalDebt - l.cash, 0) : null;
    f[`fun.${key}.diluted_shares`] = r(l.dilutedShares, 0);
    if (prev && l.revenue !== null && prev.revenue) f[`fun.${key}.revenue_growth_yoy`] = r(l.revenue / prev.revenue - 1);
    if (prev && l.dilutedShares !== null && prev.dilutedShares) f[`fun.${key}.share_count_change`] = r(l.dilutedShares / prev.dilutedShares - 1);
  };
  fy.forEach((l, i) => put(`FY${l.end.slice(0, 4)}`, l, fy[i - 1]));
  const t = ttm[0];
  if (t) put("TTM", t, last(fy));
  return f;
}

export type RadarInput = {
  current: Score | null;
  history: Score[];
  watch: WatchItem | undefined;
  signals: Signal[];
  regime: Regime | null;
};

export function radarFacts(i: RadarInput): Facts {
  const f: Facts = {};
  const c = i.current;
  if (c) {
    f["rad.week"] = c.as_of;
    f["rad.eligible"] = c.eligible;
    f["rad.conviction"] = r(c.conviction);
    f["rad.conv_rank"] = r(c.conv_rank, 1);
    f["rad.fund_rank"] = r(c.fund_rank, 1);
    f["rad.mom_rank"] = r(c.mom_rank, 1);
    for (const [k, v] of Object.entries(c.z ?? {})) f[`rad.z.${k}`] = r(v);
    for (const [k, v] of Object.entries(c.eligibility ?? {})) f[`rad.rule.${k}`] = `${v.passed === null ? "sin dato" : v.passed ? "cumple" : "no cumple"}${v.detail ? `: ${v.detail}` : ""}`;
    for (const [k, v] of Object.entries(c.raw ?? {})) if (typeof v === "number") f[`ttm.${k}`] = r(v);
  }
  i.history.slice(0, 8).forEach((h) => {
    f[`rad.hist.${h.as_of}.conv_rank`] = r(h.conv_rank, 1);
  });
  if (i.watch) {
    f["rad.watch_missing_rules"] = (i.watch.missing_rules ?? []).join(", ");
    for (const [k, v] of Object.entries(i.watch.distance ?? {})) if (v.text) f[`rad.watch.${k}`] = v.text;
  }
  const s = i.signals[0];
  if (s) {
    f["rad.last_signal_week"] = s.as_of;
    f["rad.last_signal_kind"] = s.blocked_by ? `sombra (${s.blocked_by})` : "operable";
  }
  if (i.regime) {
    f["mkt.regime"] = i.regime.state;
    f["mkt.breadth200"] = r(i.regime.breadth);
    f["mkt.spy_vs_sma200"] = i.regime.spy_sma200 ? r(i.regime.spy_close / i.regime.spy_sma200 - 1) : null;
  }
  return f;
}

export type EventInput = {
  company?: { symbol: string; name: string | null };
  nextEarnings: { date: string; time: string | null } | undefined;
  clusters: Cluster[];
  news: News[];
  edgar: AnalystReport | null;
  /** SEC filings with 8-K items or late-filing notices, newest first (title already in Spanish). */
  secEvents?: { date: string; title: string }[];
};

export function eventFacts(i: EventInput): Facts {
  const f: Facts = {};
  f["ev.next_earnings"] = i.nextEarnings ? `${i.nextEarnings.date}${i.nextEarnings.time ? ` (${i.nextEarnings.time})` : ""}` : null;
  f["ev.insider_buy_clusters_12m"] = i.clusters.length;
  i.clusters.slice(0, 3).forEach((c, k) => {
    f[`ev.insider_cluster.${k + 1}`] = `${c.from} a ${c.to}: ${c.insiders.length} directivos`;
  });
  i.news.slice(0, 8).forEach((n, k) => {
    const tag = i.company ? ` [${newsRelevance(n.headline, i.company.symbol, i.company.name)}]` : "";
    f[`news.${k + 1}`] = `${new Date(n.datetime * 1000).toISOString().slice(0, 10)} ${n.source}: ${n.headline}${tag}`;
  });
  (i.secEvents ?? []).slice(0, 6).forEach((x, k) => {
    f[`sec.8k.${k + 1}`] = `${x.date}: ${x.title}`;
  });
  const e = i.edgar;
  if (e) {
    f["edgar.business_model"] = e.business_model;
    f["edgar.moat"] = `${e.moat.type}: ${e.moat.evidence} (durabilidad ${e.moat.durability})`;
    e.key_risks.slice(0, 6).forEach((k, n) => {
      f[`edgar.risk.${n + 1}`] = `${k.risk} (gravedad ${k.severity}${k.new_vs_prior_year ? ", nuevo" : ""})`;
    });
    f["edgar.last_quarter"] = `${e.last_quarter.summary} (previsiones: ${e.last_quarter.guidance_change})`;
    e.bull_case.forEach((x, n) => (f[`edgar.bull.${n + 1}`] = x));
    e.bear_case.forEach((x, n) => (f[`edgar.bear.${n + 1}`] = x));
    e.red_flags.forEach((x, n) => (f[`edgar.red_flag.${n + 1}`] = x));
  }
  return f;
}

// --- prompt -----------------------------------------------------------------------------------

export const SYSTEM = `You are an equity analysis assistant for a private investor. You receive a list of FACTS about one \
company, each with an id (for example "tec.rsi_week"). Use ONLY those facts; never outside knowledge.

Rules:
- Every evidence item must cite, in "source", exactly one fact id that was given. Do not invent ids.
- Do not recommend buying, selling or holding, and give no price targets and no valuation. Describe what the data shows.
- Compare the technical picture with the fundamental one in "coherence": aligned=true only if they point the same way.
- Put in "data_gaps" every relevant thing the facts do not let you judge (missing, null or contradictory data).
- Facts whose id starts with "edgar." come from an earlier summary of SEC filings; treat them as context, not as proof.
- Facts "sec.8k.*" are official SEC filings of the last 90 days, named by their 8-K item: they say THAT something happened (for example a change of directors or officers), never who, why or its effect; do not add those details.
- Facts whose id starts with "ref." define the radar's terms and thresholds; "rad.entrada.*" say whether the stock passes each entry rule TODAY. Never call a radar number favorable or unfavorable without comparing it with its threshold, and read MomRank with its definition ("ref.mom_rank").
- A point may only say what its cited fact says. Do not add concepts the fact does not contain (growth, valuation, demand...), do not combine two facts under one id, and quote numbers exactly as the fact gives them (a fraction such as 0.598 may be written as 59.8 %).
- Headlines tagged "[NO menciona a la empresa]" are not company news: never use them as a strength or a risk; at most mention in "data_gaps" that sector news could not be tied to the company.
- Look at the short term too ("tec.ret_1d", "tec.ret_5d", "tec.peor_dia_20d", "tec.mejor_dia_20d", "tec.atr14_pct") and at "tec.dias_desde_ultimo_cierre": say if the data is stale or if the moves are extreme.
- In "coherence.comment" explain every apparent contradiction (for example a high MomRank next to a negative 3-month return) instead of listing both facts.
- "watch" items must be concrete and checkable (a level, a date, a threshold taken from the facts), not generic advice.
- Before answering, re-read each evidence item against its cited fact: the number, the sign and the meaning must match.
- Write every string value in Spanish (Spain). Keep JSON keys and enum values in English.
- Money in Spanish style: millions as "M$" and billions as "mil M$" (12152000000 -> "12.152 M$" or "12,15 mil M$"). Never write "mm", "bn" or "B".
- Answer with a single JSON object and nothing else, with exactly these keys:

{"summary": "string, at most 120 words",
 "technical": {"reading": "string", "evidence": [{"point": "string", "source": "fact id"}]},
 "fundamental": {"reading": "string", "evidence": [{"point": "string", "source": "fact id"}]},
 "radar": {"reading": "string (what the radar score, ranks and rules say)", "evidence": [{"point": "string", "source": "fact id"}]},
 "coherence": {"aligned": true, "comment": "string"},
 "strengths": [{"point": "string", "source": "fact id"}],
 "risks": [{"point": "string", "source": "fact id"}],
 "watch": ["what to monitor next, string"],
 "data_gaps": ["string"],
 "confidence": "low|medium|high"}

Use 2-5 evidence items per section and 2-5 strengths and risks.`;

/** Extra instructions for the thinking model («a fondo»): the same schema and rules, with a deliberate cross-check before answering. */
export const DEEP_ADDENDUM = `

Deep mode: before writing, work through these steps and let them shape the answer.
1. Check the entry rules ("rad.entrada.*") against the thresholds ("ref.*") and say plainly which pass, which fail and what that means for the position of the price now.
2. Separate the long-term picture (12 m, SMA200, fundamentals) from the short-term one (1 d, 5 d, 1 m, worst/best day, RSI) and say how they relate.
3. Look for tensions between families of facts and explain each one in "coherence.comment" and in the section readings.
4. Give a reading of "summary" that a reader could act on only as information: no recommendation, no target, no valuation.
5. Re-read every evidence item against the fact it cites (number, sign, meaning) and drop the ones that do not match.

Budget: your reasoning counts against a fixed output limit. Keep the deliberation compact (a few thousand tokens at most) and always leave room to write the complete JSON object; an answer that is cut off is worthless.`;

export function userMessage(symbol: string, name: string | null, facts: Facts): string {
  const lines = Object.entries(facts)
    .filter(([, v]) => v !== null)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  const missing = Object.entries(facts).filter(([, v]) => v === null).map(([k]) => k);
  return [`Company: ${symbol}${name ? ` (${name})` : ""}`, "", "FACTS:", ...lines, ...(missing.length ? ["", `Facts with no data (null): ${missing.join(", ")}`] : [])].join("\n");
}

export const retryMessage = (error: string) => `Your previous answer was rejected: ${error.slice(0, 800)}\nReturn the corrected JSON object only.`;

// --- validation -------------------------------------------------------------------------------

export class ReportError extends Error {}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, what: string): string => {
  if (typeof x !== "string" || x.trim() === "") throw new ReportError(`${what}: se esperaba texto`);
  return x;
};
const strs = (x: unknown, what: string): string[] => {
  if (!Array.isArray(x)) throw new ReportError(`${what}: se esperaba una lista`);
  return x.map((s, i) => str(s, `${what}[${i}]`));
};

/** Parses and validates the model answer. `ids` are the fact ids that were given to the model. */
/** The JSON object of a model answer: strips code fences and any prose around the outermost braces (thinking models may add some). */
export function extractJson(text: string): string {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const a = cleaned.indexOf("{");
  const b = cleaned.lastIndexOf("}");
  return a >= 0 && b > a ? cleaned.slice(a, b + 1) : cleaned;
}

/** Every evidence item paired with the fact it cites, for the numeric check. */
export function reportClaims(r: IntegralReport): { text: string; source: string }[] {
  return [...r.technical.evidence, ...r.fundamental.evidence, ...r.radar.evidence, ...r.strengths, ...r.risks].map((e) => ({ text: e.point, source: e.source }));
}

export function parseReport(text: string, ids: ReadonlySet<string>): IntegralReport {
  const cleaned = extractJson(text);
  let raw: unknown;
  try {
    raw = JSON.parse(cleaned);
  } catch {
    throw new ReportError("la respuesta no es JSON válido");
  }
  if (!isObj(raw)) throw new ReportError("la respuesta no es un objeto JSON");
  const ev = (x: unknown, what: string): Evidence[] => {
    if (!Array.isArray(x) || x.length === 0) throw new ReportError(`${what}: se esperaba una lista no vacía`);
    return x.map((e, i) => {
      if (!isObj(e)) throw new ReportError(`${what}[${i}]: se esperaba un objeto`);
      const source = str(e.source, `${what}[${i}].source`);
      if (!ids.has(source)) throw new ReportError(`${what}[${i}].source «${source}» no es un id de hecho entregado`);
      return { point: str(e.point, `${what}[${i}].point`), source };
    });
  };
  const section = (x: unknown, what: string) => {
    if (!isObj(x)) throw new ReportError(`${what}: se esperaba un objeto`);
    return { reading: str(x.reading, `${what}.reading`), evidence: ev(x.evidence, `${what}.evidence`) };
  };
  const summary = str(raw.summary, "summary");
  if (summary.split(/\s+/).length > 150) throw new ReportError("summary supera las 150 palabras");
  if (!isObj(raw.coherence) || typeof raw.coherence.aligned !== "boolean") throw new ReportError("coherence.aligned debe ser booleano");
  const confidence = raw.confidence;
  if (confidence !== "low" && confidence !== "medium" && confidence !== "high") throw new ReportError("confidence debe ser low, medium o high");
  return {
    summary,
    technical: section(raw.technical, "technical"),
    fundamental: section(raw.fundamental, "fundamental"),
    radar: section(raw.radar, "radar"),
    coherence: { aligned: raw.coherence.aligned, comment: str(raw.coherence.comment, "coherence.comment") },
    strengths: ev(raw.strengths, "strengths"),
    risks: ev(raw.risks, "risks"),
    watch: strs(raw.watch, "watch"),
    data_gaps: strs(raw.data_gaps ?? [], "data_gaps"),
    confidence,
  };
}
