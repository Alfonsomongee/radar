import type { SupabaseClient } from "@supabase/supabase-js";
import { coinbaseForTf } from "../charts/crypto";
import { evaluateRules } from "./alertEngine";
import { type AlertSeriesContext, alertTimeframeToChartTf, buildAlertContextFromBars } from "./indicators-context";
import { fetchMarketBundle } from "./market-data";
import { getExistingMessageKeys, listAlertRules, persistEvaluationBatch } from "./store";
import type { AlertEvaluationMode, AlertMessageInsert, AlertRule, AlertTimeframe } from "./types";

export type RunEvaluationOptions = {
  mode?: AlertEvaluationMode | "all";
  timeframe?: AlertTimeframe | "all";
  symbol?: string;
  dryRun?: boolean;
  nowMs?: number;
};

export type RunEvaluationSummary = {
  evaluatedRules: number;
  triggered: number;
  inserted: number;
  duplicates: number;
  disabledOneShot: number;
  errors: string[];
  messages: AlertMessageInsert[];
};

export async function runAlertEvaluation(
  supabase: SupabaseClient,
  options: RunEvaluationOptions = {},
): Promise<RunEvaluationSummary> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const rules = await listAlertRules(supabase, {
    enabledOnly: true,
    evaluationMode: options.mode && options.mode !== "all" ? options.mode : undefined,
    timeframe: options.timeframe && options.timeframe !== "all" ? options.timeframe : undefined,
    symbol: options.symbol,
  });

  if (rules.length === 0) {
    return { evaluatedRules: 0, triggered: 0, inserted: 0, duplicates: 0, disabledOneShot: 0, errors: [], messages: [] };
  }

  const bySymbol = new Map<string, AlertRule[]>();
  for (const r of rules) {
    const sym = r.symbol.toUpperCase();
    const list = bySymbol.get(sym) ?? [];
    list.push(r);
    bySymbol.set(sym, list);
  }

  const contexts = new Map<string, AlertSeriesContext>();
  const errors: string[] = [];

  for (const [sym, symRules] of bySymbol.entries()) {
    const tfs = [...new Set(symRules.map((r) => r.timeframe))];
    try {
      const bundle = await fetchMarketBundle(sym, tfs);
      // Build 1D context first so its dailyRisk (ATR 1D, YZ, Coinbase Prem., SMA200) is shared with 1W / 1M / intraday rules.
      const dailyCtx = buildAlertContextFromBars({
        symbol: sym,
        timeframe: "1D",
        bars: bundle.dailyBars,
        coinbaseBars: bundle.coinbaseDaily,
        nowMs,
        livePrice: bundle.livePrice,
      });
      contexts.set(`${sym}|1D`, dailyCtx);

      for (const tf of tfs) {
        if (tf === "1D") continue;
        const bars = bundle.barsByTf[tf] ?? bundle.dailyBars;
        const chartTf = alertTimeframeToChartTf(tf);
        const cbBars = bundle.coinbaseDaily.length ? coinbaseForTf(bundle.coinbaseDaily, chartTf) : null;
        const ctx = buildAlertContextFromBars({
          symbol: sym,
          timeframe: tf,
          bars,
          coinbaseBars: cbBars,
          nowMs,
          livePrice: tf === "intraday" ? bundle.livePrice : undefined,
          dailyRisk: tf === "intraday" ? undefined : dailyCtx.dailyRisk,
        });
        contexts.set(`${sym}|${tf}`, ctx);
      }
    } catch (e) {
      errors.push(`${sym}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const existingKeys = await getExistingMessageKeys(
    supabase,
    rules.map((r) => r.id),
  );
  const batch = evaluateRules(rules, contexts, { nowMs, existingKeys });
  const duplicates = batch.results.filter((r) => r.reason === "duplicate").length;

  let inserted = 0;
  let disabledOneShot = 0;
  if (!options.dryRun && batch.messages.length > 0) {
    const saved = await persistEvaluationBatch(supabase, batch, nowIso);
    inserted = saved.inserted;
    disabledOneShot = saved.disabledOneShot;
  }

  return {
    evaluatedRules: rules.length,
    triggered: batch.messages.length,
    inserted: options.dryRun ? 0 : inserted,
    duplicates,
    disabledOneShot,
    errors,
    messages: batch.messages,
  };
}
