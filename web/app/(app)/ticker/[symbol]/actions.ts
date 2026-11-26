"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import * as data from "@/lib/data";
import { type Completion, complete, completeDeep, truncationMessage, LlmError, LlmRateLimited, spentThisMonth } from "@/lib/llm/client";
import { companyFacts } from "@/lib/llm/company-facts";
import { reportMismatches } from "@/lib/llm/context";
import { llmConfig } from "@/lib/llm/env";
import { DEEP_ADDENDUM, type IntegralReport, parseReport, PROMPT_VERSION, ReportError, reportClaims, retryMessage, SYSTEM, userMessage } from "@/lib/llm/integral";
import { createClient } from "@/lib/supabase/server";

function back(symbol: string, msg: string): never {
  redirect(`/ticker/${symbol}?tab=analisis&msg=${encodeURIComponent(msg.slice(0, 500))}`);
}

const DEEP_VERSION = "integral-deep-v1";

/**
 * «Analizar ahora»: builds the facts from everything already extracted (technical indicators, radar
 * scores and rules, today's entry-rule status, 10-year fundamentals, events, news and the last EDGAR
 * summary), asks the model for a structured reading and stores it (insert-only). Free primary (Gemini);
 * the paid backup (DeepSeek) only on persistent 5xx and inside LLM_MONTHLY_BUDGET_USD. «A fondo»
 * (`depth=deep`) uses the stronger DeepSeek model with thinking enabled, also inside that budget.
 * Every number the model quotes is checked against the fact it cites; a mismatch triggers one retry
 * and, if it persists, is stored and shown as a warning. No scheduled job.
 */
export async function analyzeNow(form: FormData) {
  const user = await requireUser();
  const symbol = String(form.get("symbol") ?? "").toUpperCase();
  if (!/^[A-Z.\-]{1,10}$/.test(symbol)) redirect("/");
  const deepMode = form.get("depth") === "deep";

  const cfg = llmConfig(process.env);
  if ("error" in cfg) back(symbol, cfg.error);
  const conf = cfg as Exclude<typeof cfg, { error: string }>;
  if (deepMode && !conf.deep) back(symbol, "El análisis a fondo necesita DEEPSEEK_API_KEY y LLM_MONTHLY_BUDGET_USD mayor que 0 en Vercel.");

  const usage = await data.llmUsage();
  if (usage.requestsToday >= conf.dailyCap) back(symbol, `Tope diario de peticiones alcanzado (${conf.dailyCap}). Vuelve a intentarlo mañana.`);
  const left = Math.max(0, conf.budget - spentThisMonth(usage.costs, new Date()));

  const today = new Date().toISOString().slice(0, 10);
  const { facts, name } = await companyFacts(symbol, today);
  const ids = new Set(Object.keys(facts));
  const prompt = userMessage(symbol, name, facts);

  let requests = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let cost = 0;
  let model = deepMode && conf.deep ? conf.deep.model : conf.primary.model;
  let report: IntegralReport | null = null;
  let held: IntegralReport | null = null; // validated but with numbers that do not match: kept in case the retry fails
  let error: string | null = null;
  try {
    let msg = prompt;
    const last = deepMode ? 0 : 1; // a deep call can take minutes: one attempt only
    for (let attempt = 0; attempt <= last && !report; attempt++) {
      const c: Completion = deepMode && conf.deep ? await completeDeep(conf.deep, left - cost, SYSTEM + DEEP_ADDENDUM, msg) : await complete(conf.primary, conf.backup, left - cost, SYSTEM, msg);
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
        const parsed = parseReport(c.content, ids);
        const bad = reportMismatches(reportClaims(parsed).map((x) => ({ text: x.text, source: x.source })), facts);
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

  const supabase = await createClient();
  const ins = await supabase.from("llm_analyses").insert({
    symbol, as_of: today, model, prompt_version: deepMode ? DEEP_VERSION : PROMPT_VERSION, report, facts, error, requests: Math.max(requests, 1),
    prompt_tokens: promptTokens || null, completion_tokens: completionTokens || null, cost_usd: cost, created_by: user.email,
  });
  if (ins.error) back(symbol, `No se pudo guardar el análisis: ${ins.error.message}`);
  revalidatePath(`/ticker/${symbol}`);
  back(symbol, report ? (report.checks?.length ? "Análisis generado, con cifras por verificar (ver el aviso)" : "Análisis generado") : `El análisis no se pudo completar: ${error ?? "sin detalle"}`);
}
