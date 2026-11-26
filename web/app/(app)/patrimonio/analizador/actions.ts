"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as radar from "@/lib/data";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { analyzeLibre, type Market } from "@/lib/wealth/analyzer/engine";
import type { Bar } from "@/lib/wealth/analyzer/libre";
import { analyzeNucleo } from "@/lib/wealth/analyzer/nucleo";
import { nearTrigger } from "@/lib/wealth/analyzer/radar";
import { entryRulesFailed, radarState, recentScore, type ScoreRow, x5Triggered } from "@/lib/wealth/analyzer/radar-state";
import { RULES_VERSION } from "@/lib/wealth/analyzer/params";
import { metricContext } from "@/lib/wealth/metrics/load";
import * as wealth from "@/lib/wealth/data";
import { deriveLots } from "@/lib/wealth/lots";
import { D } from "@/lib/wealth/money";
import { currentTargets } from "@/lib/wealth/targets";
import { latestPrices, valuate } from "@/lib/wealth/valuation";
import { type Completion, complete, completeDeep, truncationMessage, LlmError, LlmRateLimited, spentThisMonth } from "@/lib/llm/client";
import { companyFacts } from "@/lib/llm/company-facts";
import { recentFacts, reportMismatches } from "@/lib/llm/context";
import { llmConfig } from "@/lib/llm/env";
import { dropSessionWindowFacts, trendFacts } from "@/lib/llm/trend";
import { EXPLAIN_DEEP_SYSTEM, EXPLAIN_DEEP_VERSION, EXPLAIN_PROMPT_VERSION, EXPLAIN_SYSTEM, type Explanation, type ExplainInput, explainFacts, explanationClaims, explainUserMessage, parseExplanation, type RuleLine } from "@/lib/llm/explain";
import { type Facts, ReportError, retryMessage, technicalFacts } from "@/lib/llm/integral";

const day = (d: Date) => d.toISOString().slice(0, 10);
const ageDays = (d: string, today: string) => Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);

/**
 * «ANALIZAR»: runs the deterministic engine (no LLM) on every open position and stores one immutable
 * row per position in `pf_analyses`. A Server Action, no scheduled job: press it when you want a fresh read.
 */
export async function analyzeAll() {
  const user = await requireUser();
  let msg: string;
  try {
    msg = await run(user.email);
  } catch (e) {
    msg = `No se pudo analizar: ${(e as Error).message}`;
  }
  revalidatePath("/patrimonio/analizador");
  redirect(`/patrimonio/analizador?msg=${encodeURIComponent(msg.slice(0, 600))}`);
}

/** Ledger + latest prices -> open positions valued in EUR (same inputs as /patrimonio). */
async function valuation() {
  const today = day(new Date());
  const [accounts, instruments, txs, links, prices, targetRows] = await Promise.all([
    wealth.accounts(), wealth.instruments(), wealth.transactions(), wealth.transferLinks(), wealth.recentPrices(), wealth.targets(),
  ]);
  const latest = latestPrices(prices);
  const fx = instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const fxRow = fx ? latest.get(fx.id) : undefined;
  const radarFx = fxRow ? null : await radar.latestEurusd().catch(() => null);
  const lots = deriveLots(txs, instruments, links);
  const v = valuate(txs, instruments, accounts, lots.open, latest, fxRow ? fxRow.price : radarFx ? D(radarFx.eurusd) : null);
  return { today, instruments, latest, lots, v, targetRows };
}

async function run(createdBy: string): Promise<string> {
  const { today, instruments, latest, lots, v, targetRows } = await valuation();
  const open = v.positions.filter((p) => p.instrument.kind !== "efectivo" && p.quantity.gt(0));

  const rows: { instrument_id: string; as_of: string; profile: string; verdict: string; score: number | null; rules_version: string; detail: Record<string, unknown>; created_by: string }[] = [];
  const notes: string[] = [];

  // --- NUCLEO: index funds, weights inside the core
  const funds = open.filter((p) => p.instrument.kind === "fondo" && p.instrument.analyzer_profile === "nucleo");
  const coreValue = funds.reduce((s, p) => s.plus(p.valueEur ?? D(0)), D(0));
  const targets = currentTargets(targetRows, today).filter((t) => t.scope === "nucleo");
  if (funds.length) {
    const results = analyzeNucleo(
      funds.map((p) => ({
        id: p.instrument.id,
        weightPct: coreValue.isZero() ? 0 : (p.valueEur ?? D(0)).div(coreValue).times(100).toNumber(),
        targetPct: targets.find((t) => t.scope_id === p.instrument.id) ? Number(targets.find((t) => t.scope_id === p.instrument.id)?.target_pct) : null,
        navAgeDays: p.priceDate ? ageDays(p.priceDate, today) : null,
        costIncident: lots.issues.some((i) => i.instrumentId === p.instrument.id),
      })),
    );
    for (const r of results) {
      const p = funds.find((x) => x.instrument.id === r.id);
      rows.push({
        instrument_id: r.id, as_of: p?.priceDate ?? today, profile: "nucleo", verdict: r.verdict, score: null, rules_version: RULES_VERSION, created_by: createdBy,
        detail: { rule: r.rule, why: r.why, deviationPp: r.deviationPp, weightPct: coreValue.isZero() ? 0 : (p?.valueEur ?? D(0)).div(coreValue).times(100).toNumber(), dataDates: { nav: p?.priceDate ?? null } },
      });
    }
  }

  // --- LIBRE: shares and crypto outside the radar
  const regime = await radar.latestRegime().catch(() => null);
  // VIX level: ^VIX pseudo-instrument fetched by «Actualizar precios» (the radar's macro_daily has no VIX series).
  const vixIns = instruments.find((x) => x.price_symbol === "^VIX");
  const vixPx = vixIns ? latest.get(vixIns.id) : undefined;
  const market: Market = { vix: vixPx ? vixPx.price.toNumber() : null, vixRatio: regime?.vix_ratio ?? null, breadth: regime?.breadth ?? null, asOf: regime?.as_of ?? null };
  for (const p of open.filter((x) => x.instrument.analyzer_profile === "libre" && x.instrument.kind !== "fondo")) {
    const i = p.instrument;
    const crypto = i.kind === "cripto";
    const sp500 = i.sp500 && !!i.ticker;
    let bars: Bar[] = [];
    let coverage: "ohlcv" | "close" = "close";
    if (sp500 && i.ticker) {
      bars = await wealth.radarBars(i.ticker);
      coverage = "ohlcv";
    }
    if (bars.length === 0) {
      // Own stored prices: OHLCV when (almost) every bar has it (Yahoo crypto, Alpaca); closes only otherwise (funds).
      const stored = await wealth.priceBars(i.id);
      bars = stored.map((b) => ({ date: b.date, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
      coverage = stored.length > 0 && stored.filter((b) => b.hasOhlc).length / stored.length >= 0.95 ? "ohlcv" : "close";
    }
    let ranks: { fundRank: number | null; convRank: number | null; asOf: string | null } | undefined;
    let earningsDate: string | null | undefined;
    let flags: { x5: boolean | null; entryFailed: boolean | null } | undefined;
    if (sp500 && i.ticker) {
      // The radar's own stored rows (scores_weekly) answer "would X5 fire / would C1-C4 fail today"; no recent row = sin dato.
      const hist: ScoreRow[] = (await radar.scoreHistory(i.ticker)).map((s) => ({ as_of: s.as_of, conv_rank: s.conv_rank, fund_rank: s.fund_rank, mom_rank: s.mom_rank, raw: (s.raw ?? null) as Record<string, unknown> | null }));
      const asOf = bars[bars.length - 1]?.date ?? today;
      const cur = recentScore(hist, asOf);
      ranks = { fundRank: cur?.fund_rank ?? null, convRank: cur?.conv_rank ?? null, asOf: cur?.as_of ?? null };
      flags = { x5: x5Triggered(cur, hist, asOf), entryFailed: entryRulesFailed(cur, regime?.state ?? null, bars) };
      earningsDate = (await radar.upcomingEarnings([i.ticker], today))[0]?.date ?? null;
    }
    const a = analyzeLibre({ instrumentId: i.id, crypto, sp500, bars, coverage, ranks, earningsDate, flags, market });
    if (!a) {
      notes.push(`${i.ticker ?? i.name}: sin precios, no se puede analizar`);
      continue;
    }
    rows.push({ instrument_id: a.instrumentId, as_of: a.asOf, profile: a.profile, verdict: a.verdict, score: a.score, rules_version: a.rulesVersion, detail: a.detail, created_by: createdBy });
  }

  // --- RADAR: positions linked to a signal. The exit state X1-X8 is READ from what the radar stored
  // (positions, signals, signal_events, scores_weekly); the rules are not re-implemented here.
  const radarPos = open.filter((x) => x.instrument.analyzer_profile === "radar" && x.instrument.ticker);
  if (radarPos.length) {
    const openRadar = await radar.positions("open");
    for (const p of radarPos) {
      const sym = p.instrument.ticker as string;
      const rp = openRadar.find((x) => x.symbol === sym);
      const signal = rp?.signal_id ? (await radar.signals({ symbol: sym })).find((s) => s.id === rp.signal_id) : undefined;
      if (!rp || !rp.signal_id || !signal) {
        notes.push(`${sym}: perfil RADAR sin posición abierta en el radar; no hay estado de salida que leer`);
        continue;
      }
      const [events, hist, bars, earn] = await Promise.all([radar.events([rp.signal_id]), radar.scoreHistory(sym), wealth.radarBars(sym), radar.upcomingEarnings([sym], today)]);
      const asOf = bars[bars.length - 1]?.date ?? today;
      const st = radarState({
        asOf, signal: { as_of: signal.as_of, stop0: Number(signal.stop0) }, stopCurrent: rp.stop_current === null ? null : Number(rp.stop_current),
        events: events.map((e) => ({ ts: e.ts, type: e.type, price: e.price === null ? null : Number(e.price), detail: (e.detail ?? null) as Record<string, unknown> | null })),
        scores: hist.map((s) => ({ as_of: s.as_of, conv_rank: s.conv_rank, fund_rank: s.fund_rank, mom_rank: s.mom_rank, raw: (s.raw ?? null) as Record<string, unknown> | null })),
        bars, nextEarnings: earn[0]?.date ?? null,
      });
      const near = nearTrigger(st.proximities);
      rows.push({
        instrument_id: p.instrument.id, as_of: asOf, profile: "radar", verdict: st.verdict, score: null, rules_version: RULES_VERSION, created_by: createdBy,
        detail: { rule: st.rule, fired: st.fired, closedInRadar: st.closedInRadar, proximities: st.proximities, nearTrigger: near, notes: st.notes, signalId: rp.signal_id, dataDates: { prices: asOf, scores: recentScore(hist.map((s) => ({ as_of: s.as_of, conv_rank: s.conv_rank, fund_rank: s.fund_rank, mom_rank: s.mom_rank, raw: null })), asOf)?.as_of ?? null } },
      });
    }
  }

  if (rows.length === 0) return `Nada que analizar${notes.length ? `. ${notes.join(" · ")}` : ""}`;
  const supabase = await createClient();
  const ins = await supabase.from("pf_analyses").insert(rows);
  if (ins.error) throw new Error(ins.error.message);
  return `${rows.length} posiciones analizadas${notes.length ? `. Aviso: ${notes.join(" · ")}` : ""}`;
}


/**
 * «Explicar»: asks the model to explain a stored verdict (ANALYZER §6). The model only explains: its
 * `verdict_echo` must equal the engine verdict, every claim cites a given fact id, and it may disagree
 * (shown apart) but never changes the verdict. Free primary; paid backup only on persistent 5xx and
 * inside LLM_MONTHLY_BUDGET_USD (shared with /ticker). Insert-only in `pf_analysis_explanations`.
 */
export async function explainAnalysis(form: FormData) {
  const user = await requireUser();
  const analysisId = String(form.get("analysis_id") ?? "");
  // Where to come back to: the analyzer or the page of one asset (only paths of this module, never an external address).
  const rt = String(form.get("return_to") ?? "");
  const to = /^\/patrimonio\/(analizador|[0-9a-f-]{36})$/i.test(rt) ? rt : "/patrimonio/analizador";
  const back = (msg: string): never => redirect(`${to}?msg=${encodeURIComponent(msg.slice(0, 500))}`);
  if (!/^[0-9a-f-]{36}$/i.test(analysisId)) back("Análisis no válido");
  const cfg = llmConfig(process.env);
  if ("error" in cfg) back(cfg.error);
  const conf = cfg as Exclude<typeof cfg, { error: string }>;
  const deepMode = form.get("depth") === "deep";
  if (deepMode && !conf.deep) back("La explicación a fondo necesita DEEPSEEK_API_KEY y LLM_MONTHLY_BUDGET_USD mayor que 0 en Vercel.");

  const usage = await radar.llmUsage();
  if (usage.requestsToday >= conf.dailyCap) back(`Tope diario de peticiones alcanzado (${conf.dailyCap}). Vuelve a intentarlo mañana.`);
  const left = Math.max(0, conf.budget - spentThisMonth(usage.costs, new Date()));

  const supabase = await createClient();
  const got = await supabase.from("pf_analyses").select("id,instrument_id,as_of,profile,verdict,score,detail").eq("id", analysisId).limit(1);
  const a = (got.data ?? [])[0] as { id: string; instrument_id: string; as_of: string; profile: "nucleo" | "radar" | "libre"; verdict: string; score: number | null; detail: Record<string, unknown> } | undefined;
  if (!a) back("No encuentro ese análisis");
  const an = a as NonNullable<typeof a>;

  const { instruments, v } = await valuation();
  const ins = instruments.find((x) => x.id === an.instrument_id);
  const pos = v.positions.find((p) => p.instrument.id === an.instrument_id);
  const d = an.detail as { rules?: RuleLine[]; noData?: string[]; denominator?: number; rule?: string | null; why?: string; weightPct?: number; deviationPp?: number | null };
  const input: ExplainInput = {
    profile: an.profile, verdict: an.verdict, score: an.score === null ? null : Number(an.score), denominator: d.denominator, asOf: an.as_of,
    crypto: ins?.kind === "cripto",
    rules: d.rules ?? [], noData: d.noData ?? [],
    nucleo: an.profile === "nucleo" ? { rule: d.rule ?? null, why: d.why ?? "", weightPct: d.weightPct ?? 0, deviationPp: d.deviationPp ?? null } : undefined,
    position: {
      quantity: pos ? pos.quantity.toFixed() : "0",
      costEur: pos?.costEur ? pos.costEur.toFixed(2) : null,
      valueEur: pos?.valueEur ? pos.valueEur.toFixed(2) : null,
      pnlEur: pos?.latentEur ? pos.latentEur.toFixed(2) : null,
      pnlPct: pos?.latentEur && pos.costEur && !pos.costEur.isZero() ? pos.latentEur.div(pos.costEur).times(100).toNumber() : null,
      weightPct: pos?.valueEur && !v.totalEur.isZero() ? pos.valueEur.div(v.totalEur).times(100).toNumber() : null,
    },
  };

  // Context beyond the rules: for S&P 500 shares everything the radar stores (glossary, entry rules today, technical,
  // fundamentals, news tagged by relevance, EDGAR); for other assets (crypto, funds) the technical picture of their prices.
  const today = day(new Date());
  let extra: Facts = {};
  if (ins?.sp500 && ins.ticker) {
    try {
      extra = (await companyFacts(ins.ticker, today)).facts;
    } catch {
      extra = {}; // the verdict explanation still works from the rules alone
    }
  } else if (an.profile !== "nucleo") {
    const bars = (await wealth.priceBars(an.instrument_id)).slice(-800);
    extra = { ...technicalFacts(bars), ...recentFacts(bars, today) };
  }
  // Crypto: the generic technical facts count plain bars (200 bars = 200 days) and use stock labels, which contradict the engine's
  // calendar-equivalent windows (290 days) and the `tend.*` facts below. They are dropped; `tend.*` replaces them.
  if (ins?.kind === "cripto") extra = dropSessionWindowFacts(extra);
  // Trend context for LIBRE positions (context only: never moves the verdict, adds no rule). Same bars the engine used for the score:
  // the radar's for S&P 500 shares, our own stored prices otherwise.
  if (an.profile === "libre") {
    try {
      let closes: { date: string; close: number }[] = ins?.sp500 && ins.ticker ? await wealth.radarBars(ins.ticker) : [];
      if (closes.length === 0) closes = await wealth.priceBars(an.instrument_id);
      extra = { ...extra, ...trendFacts(closes.map((b) => ({ date: b.date, close: b.close })), ins?.kind === "cripto") };
    } catch {
      // the explanation works without the trend facts
    }
  }
  // Asset metrics (docs/METRICAS_ACTIVOS.md): risk from our own prices for every profile (funds included),
  // on-chain and sentiment for crypto, factsheet for funds. Context only; failures leave them out.
  try {
    extra = { ...extra, ...(await metricContext(an.instrument_id, today)).facts };
  } catch {
    // the explanation works without them
  }
  const facts = explainFacts(input, extra);
  const ids = new Set(Object.keys(facts));
  const prompt = explainUserMessage(`${ins?.ticker ?? ins?.name ?? an.instrument_id} (${an.profile})`, facts);
  const system = deepMode ? EXPLAIN_DEEP_SYSTEM : EXPLAIN_SYSTEM;

  let requests = 0, promptTokens = 0, completionTokens = 0, cost = 0;
  let model = deepMode && conf.deep ? conf.deep.model : conf.primary.model;
  let report: Explanation | null = null;
  let held: Explanation | null = null; // validated but with numbers that do not match: kept in case the retry fails
  let error: string | null = null;
  try {
    let msg = prompt;
    const last = deepMode ? 0 : 1; // a deep call can take minutes: one attempt only
    for (let attempt = 0; attempt <= last && !report; attempt++) {
      const c: Completion = deepMode && conf.deep ? await completeDeep(conf.deep, left - cost, system, msg) : await complete(conf.primary, conf.backup, left - cost, system, msg);
      requests++;
      promptTokens += c.promptTokens;
      completionTokens += c.completionTokens;
      cost += c.costUsd;
      model = c.model;
      const cut = truncationMessage(c, conf.deep?.maxTokens ?? 0);
      if (deepMode && cut) {
        error = cut;
        break;
      }
      try {
        const parsed = parseExplanation(c.content, ids, an.verdict);
        const bad = reportMismatches(explanationClaims(parsed), facts);
        if (bad.length === 0) report = parsed;
        else if (attempt === last) report = { ...parsed, checks: bad };
        else {
          held = { ...parsed, checks: bad };
          msg = `${prompt}\n\n${retryMessage(`These numbers do not match the fact you cited: ${bad.join("; ")}. Fix the wording or cite the right fact.`)}`;
        }
      } catch (e) {
        if (!(e instanceof ReportError)) throw e;
        error = e.message;
        msg = `${prompt}\n\n${retryMessage(e.message)}`;
        if (attempt === last && held) report = held;
      }
    }
    if (report) error = null;
  } catch (e) {
    if (held && !report) report = held;
    error = report ? null : e instanceof LlmRateLimited ? "El proveedor del modelo ha alcanzado su límite (429). Vuelve a intentarlo más tarde." : e instanceof LlmError ? (e.message === "timeout" ? "el modelo tardó demasiado en responder" : e.message) : "error inesperado";
  }
  const ins2 = await supabase.from("pf_analysis_explanations").insert({
    analysis_id: an.id, model, prompt_version: deepMode ? EXPLAIN_DEEP_VERSION : EXPLAIN_PROMPT_VERSION, report, facts, error, requests: Math.max(requests, 1),
    prompt_tokens: promptTokens || null, completion_tokens: completionTokens || null, cost_usd: cost, created_by: user.email,
  });
  if (ins2.error) back(`No se pudo guardar la explicación: ${ins2.error.message}`);
  revalidatePath("/patrimonio/analizador");
  revalidatePath(to);
  back(report ? (report.checks?.length ? "Explicación generada, con cifras por verificar (ver el aviso)" : deepMode ? "Explicación a fondo generada" : "Explicación generada") : `La explicación no se pudo completar: ${error ?? "sin detalle"}. El veredicto del motor no cambia.`);
}
