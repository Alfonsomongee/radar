import { ok, type Series } from "../charts/indicators/core";
import { type AlertSeriesContext, buildMetricsSnapshot, buildTargetUrl } from "./indicators-context";
import {
  type AlertMessageInsert,
  type AlertRule,
  type CompareOp,
  type ConditionNode,
  idempotencyKey,
  type IndicatorCompareOp,
  METRIC_LABEL,
  OP_SYMBOL,
  PRICE_INDICATOR_LABEL,
} from "./types";

export type EvaluationSkipReason =
  | "disabled"
  | "snoozed"
  | "cooldown"
  | "no_data"
  | "no_closed_candle"
  | "condition_not_met"
  | "duplicate";

export type RuleEvaluationResult = {
  ruleId: string;
  triggered: boolean;
  reason?: EvaluationSkipReason;
  matchedDetails: string[];
  message?: AlertMessageInsert;
  /** True when the rule is `one_shot` and triggered, signalling persistence to disable it. */
  shouldDisableRule: boolean;
  idempotencyKey?: string;
};

export type EvaluateOptions = {
  nowMs?: number;
  /** Known `(rule_id|symbol|timeframe|candle_time)` keys already persisted; prevents duplicate emissions. */
  existingKeys?: ReadonlySet<string>;
  /** Bucket size in seconds for intraday `candle_time` deduplication (default 900 = 15 min). */
  intradayBucketSec?: number;
};

const fmtNum = (n: number, decimals = 2): string =>
  n.toLocaleString("es-ES", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

const fmtUsd = (n: number): string =>
  `${n.toLocaleString("es-ES", { minimumFractionDigits: n < 10 ? 2 : 0, maximumFractionDigits: 2 })} $`;

function compare(a: number, op: CompareOp, b: number): boolean {
  if (op === "lte") return a <= b;
  if (op === "lt") return a < b;
  if (op === "gte") return a >= b;
  return a > b;
}

function compareWithCross(
  cur: number,
  prev: number | null,
  targetCur: number,
  targetPrev: number | null,
  op: IndicatorCompareOp,
): boolean {
  if (op === "cross_above") return ok(prev) && ok(targetPrev) && prev < targetPrev && cur >= targetCur;
  if (op === "cross_below") return ok(prev) && ok(targetPrev) && prev > targetPrev && cur <= targetCur;
  return compare(cur, op, targetCur);
}

function valueAt(series: Series | undefined, idx: number): number | null {
  if (!series || idx < 0 || idx >= series.length) return null;
  const v = series[idx];
  return ok(v) ? v : null;
}

function priceAt(ctx: AlertSeriesContext, idx: number, isProvisional: boolean): number | null {
  if (isProvisional && idx === ctx.liveIndex && ok(ctx.livePrice)) return ctx.livePrice;
  const fromSeries = valueAt(ctx.metrics.close, idx);
  if (fromSeries !== null) return fromSeries;
  const bar = idx >= 0 && idx < ctx.bars.length ? ctx.bars[idx] : undefined;
  return bar && ok(bar.c) ? bar.c : null;
}

type NodeEval = { matched: boolean; details: string[] };

function checkConsecutive(evalIdx: number, count: number, predicate: (barIdx: number) => boolean): boolean {
  const n = Math.max(1, count);
  if (evalIdx - n + 1 < 0) return false;
  for (let i = evalIdx - n + 1; i <= evalIdx; i++) {
    if (!predicate(i)) return false;
  }
  return true;
}

function evaluateNode(node: ConditionNode, ctx: AlertSeriesContext, evalIdx: number, isProvisional: boolean): NodeEval {
  if (node.type === "and") {
    const details: string[] = [];
    for (const child of node.conditions) {
      const r = evaluateNode(child, ctx, evalIdx, isProvisional);
      if (!r.matched) return { matched: false, details: [] };
      details.push(...r.details);
    }
    return { matched: true, details };
  }

  if (node.type === "or") {
    const matchedDetails: string[] = [];
    for (const child of node.conditions) {
      const r = evaluateNode(child, ctx, evalIdx, isProvisional);
      if (r.matched) matchedDetails.push(...r.details);
    }
    return { matched: matchedDetails.length > 0, details: matchedDetails };
  }

  if (node.type === "price_lte" || node.type === "price_gte") {
    const barsReq = node.consecutive_bars ?? 1;
    const op: CompareOp = node.type === "price_lte" ? "lte" : "gte";
    const okStreak = checkConsecutive(evalIdx, barsReq, (i) => {
      const p = priceAt(ctx, i, isProvisional);
      return p !== null && compare(p, op, node.value);
    });
    if (!okStreak) return { matched: false, details: [] };
    const p = priceAt(ctx, evalIdx, isProvisional) as number;
    const suffix = barsReq > 1 ? ` (${barsReq} cierres seguidos)` : "";
    return { matched: true, details: [`Precio ${fmtUsd(p)} ${OP_SYMBOL[op]} ${fmtUsd(node.value)}${suffix}`] };
  }

  if (node.type === "price_in_zone") {
    const barsReq = node.consecutive_bars ?? 1;
    const okStreak = checkConsecutive(evalIdx, barsReq, (i) => {
      const p = priceAt(ctx, i, isProvisional);
      return p !== null && p >= node.min && p <= node.max;
    });
    if (!okStreak) return { matched: false, details: [] };
    const p = priceAt(ctx, evalIdx, isProvisional) as number;
    const suffix = barsReq > 1 ? ` (${barsReq} velas)` : "";
    return { matched: true, details: [`Precio ${fmtUsd(p)} dentro de zona ${fmtUsd(node.min)}–${fmtUsd(node.max)}${suffix}`] };
  }

  if (node.type === "cross_above" || node.type === "cross_below") {
    if (evalIdx < 1) return { matched: false, details: [] };
    const cur = priceAt(ctx, evalIdx, isProvisional);
    const prev = priceAt(ctx, evalIdx - 1, false);
    if (cur === null || prev === null) return { matched: false, details: [] };
    const matched = node.type === "cross_above" ? prev < node.level && cur >= node.level : prev > node.level && cur <= node.level;
    if (!matched) return { matched: false, details: [] };
    const dir = node.type === "cross_above" ? "al alza" : "a la baja";
    return { matched: true, details: [`Precio ${fmtUsd(cur)} cruza ${dir} ${fmtUsd(node.level)} (previo ${fmtUsd(prev)})`] };
  }

  if (node.type === "metric_compare") {
    const barsReq = node.consecutive_bars ?? 1;
    const series = ctx.metrics[node.metric];
    const okStreak = checkConsecutive(evalIdx, barsReq, (i) => {
      const v = valueAt(series, i);
      return v !== null && compare(v, node.op, node.value);
    });
    if (!okStreak) return { matched: false, details: [] };
    const cur = valueAt(series, evalIdx) as number;
    const label = METRIC_LABEL[node.metric];
    const suffix = barsReq > 1 ? ` (${barsReq} velas seguidas)` : "";
    return { matched: true, details: [`${label} = ${fmtNum(cur)} ${OP_SYMBOL[node.op]} ${fmtNum(node.value)}${suffix}`] };
  }

  if (node.type === "close_vs_indicator") {
    const barsReq = node.consecutive_bars ?? 1;
    const series = ctx.priceIndicators[node.indicator];
    const okStreak = checkConsecutive(evalIdx, barsReq, (i) => {
      const c = priceAt(ctx, i, isProvisional);
      const t = valueAt(series, i);
      if (c === null || t === null) return false;
      const cPrev = i > 0 ? priceAt(ctx, i - 1, false) : null;
      const tPrev = i > 0 ? valueAt(series, i - 1) : null;
      return compareWithCross(c, cPrev, t, tPrev, node.op);
    });
    if (!okStreak) return { matched: false, details: [] };
    const c = priceAt(ctx, evalIdx, isProvisional) as number;
    const t = valueAt(series, evalIdx) as number;
    const label = PRICE_INDICATOR_LABEL[node.indicator];
    const suffix = barsReq > 1 ? ` (${barsReq} velas)` : "";
    return { matched: true, details: [`Cierre ${fmtUsd(c)} ${OP_SYMBOL[node.op]} ${label} (${fmtUsd(t)})${suffix}`] };
  }

  if (node.type === "smc_event") {
    const requireConfirmed = node.require_confirmed !== false;
    const lookback = Math.max(1, node.lookback_bars ?? 1);
    const minIdx = Math.max(0, evalIdx - lookback + 1);
    const hit = ctx.smcEvents.find(
      (e) =>
        e.event === node.event &&
        e.direction === node.direction &&
        e.index >= minIdx &&
        e.index <= evalIdx &&
        (!requireConfirmed || (e.confirmed && !isProvisional)),
    );
    if (!hit) return { matched: false, details: [] };
    const evName = hit.event.toUpperCase();
    const dirLabel = hit.direction === "bull" ? "alcista" : "bajista";
    const status = hit.confirmed && !isProvisional ? "confirmado k=5" : "provisional";
    return { matched: true, details: [`SMC ${evName} ${dirLabel} (${status}) sobre ${fmtUsd(hit.level)}`] };
  }

  if (node.type === "rsi_divergence") {
    const requireConfirmed = node.require_confirmed !== false;
    const lookback = Math.max(1, node.lookback_bars ?? 1);
    const minIdx = Math.max(0, evalIdx - lookback + 1);
    const hit = ctx.rsiDivergences.find((d) => {
      if (d.direction !== node.direction) return false;
      if (requireConfirmed) {
        return !isProvisional && d.confirmedIndex >= minIdx && d.confirmedIndex <= evalIdx;
      }
      return d.toIndex >= minIdx && d.toIndex <= evalIdx;
    });
    if (!hit) return { matched: false, details: [] };
    const dirLabel = hit.direction === "bullish" ? "alcista" : "bajista";
    const status = hit.confirmedIndex <= evalIdx && !isProvisional ? "confirmada k=5" : "provisional";
    return { matched: true, details: [`Divergencia RSI ${dirLabel} (${status})`] };
  }

  if (node.type === "crash_rebound") {
    const barsReq = node.consecutive_bars ?? 1;
    const okStreak = checkConsecutive(evalIdx, barsReq, (i) => ctx.crashRebound[i] === true);
    if (!okStreak) return { matched: false, details: [] };
    return { matched: true, details: ["Precondición crash-rebound activa (tailRiskLottery)"] };
  }

  return { matched: false, details: [] };
}

function buildSummary(rule: AlertRule, details: string[], isProvisional: boolean): string {
  const joined = details.join(" · ");
  const modeNote = isProvisional ? "Lectura intradía provisional." : "Confirmado a cierre de vela.";
  if (rule.severity === "risk_warning") {
    const warning = rule.description?.trim() || "No adelantar compras y esperar al siguiente tramo de soporte.";
    return `${joined}. ${warning}`;
  }
  if (rule.description?.trim()) {
    return `${joined}. ${rule.description.trim()}`;
  }
  return `${joined}. ${modeNote}`;
}

function resolveCandleTimeIso(ctx: AlertSeriesContext, evalIdx: number, isProvisional: boolean, nowMs: number, bucketSec: number): string {
  if (isProvisional) {
    const nowSec = Math.floor(nowMs / 1000);
    const bucket = Math.floor(nowSec / bucketSec) * bucketSec;
    return new Date(bucket * 1000).toISOString();
  }
  const bar = ctx.bars[evalIdx];
  return new Date((bar ? bar.t : Math.floor(nowMs / 1000)) * 1000).toISOString();
}

/**
 * Pure deterministic rule evaluator.
 * - Enforces `enabled`, `snoozed_until`, and `cooldown_hours`.
 * - Enforces `candle_close` anti-noise rule: never evaluates an open bar.
 * - Marks `intraday` alerts as `is_provisional: true`.
 * - Prevents duplicates via `(rule_id, symbol, timeframe, candle_time)` idempotency key.
 */
export function evaluateRule(rule: AlertRule, ctx: AlertSeriesContext, options: EvaluateOptions = {}): RuleEvaluationResult {
  const nowMs = options.nowMs ?? Date.now();
  const bucketSec = options.intradayBucketSec ?? 900;

  if (!rule.enabled) {
    return { ruleId: rule.id, triggered: false, reason: "disabled", matchedDetails: [], shouldDisableRule: false };
  }

  if (rule.snoozed_until) {
    const snoozeMs = Date.parse(rule.snoozed_until);
    if (Number.isFinite(snoozeMs) && nowMs < snoozeMs) {
      return { ruleId: rule.id, triggered: false, reason: "snoozed", matchedDetails: [], shouldDisableRule: false };
    }
  }

  if (rule.last_triggered_at && rule.cooldown_hours > 0) {
    const lastMs = Date.parse(rule.last_triggered_at);
    const cooldownMs = rule.cooldown_hours * 3_600_000;
    if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) {
      return { ruleId: rule.id, triggered: false, reason: "cooldown", matchedDetails: [], shouldDisableRule: false };
    }
  }

  if (ctx.bars.length === 0) {
    return { ruleId: rule.id, triggered: false, reason: "no_data", matchedDetails: [], shouldDisableRule: false };
  }

  const isProvisional = rule.evaluation_mode === "intraday";
  const evalIdx = isProvisional ? ctx.liveIndex : ctx.lastClosedIndex;

  if (evalIdx < 0) {
    return { ruleId: rule.id, triggered: false, reason: "no_closed_candle", matchedDetails: [], shouldDisableRule: false };
  }

  const evalRes = evaluateNode(rule.condition_tree, ctx, evalIdx, isProvisional);
  if (!evalRes.matched) {
    return { ruleId: rule.id, triggered: false, reason: "condition_not_met", matchedDetails: [], shouldDisableRule: false };
  }

  const candleTime = resolveCandleTimeIso(ctx, evalIdx, isProvisional, nowMs, bucketSec);
  const key = idempotencyKey({ rule_id: rule.id, symbol: rule.symbol, timeframe: rule.timeframe, candle_time: candleTime });

  if (options.existingKeys?.has(key)) {
    return {
      ruleId: rule.id,
      triggered: false,
      reason: "duplicate",
      matchedDetails: evalRes.details,
      shouldDisableRule: false,
      idempotencyKey: key,
    };
  }

  const snapshot = buildMetricsSnapshot(ctx, evalIdx, isProvisional);
  const message: AlertMessageInsert = {
    rule_id: rule.id,
    symbol: rule.symbol.toUpperCase(),
    timeframe: rule.timeframe,
    candle_time: candleTime,
    status: "unread",
    is_provisional: isProvisional,
    title: `${rule.symbol.toUpperCase()} (${rule.timeframe}) · ${rule.name}`,
    summary: buildSummary(rule, evalRes.details, isProvisional),
    metrics_snapshot: snapshot,
    target_url: buildTargetUrl(rule),
  };

  return {
    ruleId: rule.id,
    triggered: true,
    matchedDetails: evalRes.details,
    message,
    shouldDisableRule: rule.one_shot === true,
    idempotencyKey: key,
  };
}

export type BatchEvaluationResult = {
  results: RuleEvaluationResult[];
  messages: AlertMessageInsert[];
  triggeredRuleIds: string[];
  disableRuleIds: string[];
};

/** Evaluates a set of rules against contexts keyed by `${symbol.toUpperCase()}|${timeframe}`. */
export function evaluateRules(
  rules: readonly AlertRule[],
  contexts: ReadonlyMap<string, AlertSeriesContext>,
  options: EvaluateOptions = {},
): BatchEvaluationResult {
  const seen = new Set<string>(options.existingKeys ?? []);
  const results: RuleEvaluationResult[] = [];
  const messages: AlertMessageInsert[] = [];
  const triggeredRuleIds: string[] = [];
  const disableRuleIds: string[] = [];

  for (const rule of rules) {
    const ctxKey = `${rule.symbol.toUpperCase()}|${rule.timeframe}`;
    const ctx = contexts.get(ctxKey);
    if (!ctx) {
      results.push({ ruleId: rule.id, triggered: false, reason: "no_data", matchedDetails: [], shouldDisableRule: false });
      continue;
    }
    const res = evaluateRule(rule, ctx, { ...options, existingKeys: seen });
    results.push(res);
    if (res.triggered && res.message && res.idempotencyKey) {
      seen.add(res.idempotencyKey);
      messages.push(res.message);
      triggeredRuleIds.push(rule.id);
      if (res.shouldDisableRule) disableRuleIds.push(rule.id);
    }
  }

  return { results, messages, triggeredRuleIds, disableRuleIds };
}
