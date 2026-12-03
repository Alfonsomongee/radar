import type { SupabaseClient } from "@supabase/supabase-js";
import type { BatchEvaluationResult } from "./alertEngine";
import { BTCUSDT_SEED_RULES } from "./seeds";
import {
  type AlertEvaluationMode,
  type AlertMessage,
  type AlertMessageStatus,
  type AlertProfile,
  type AlertRule,
  type AlertRuleDraft,
  type AlertSeverity,
  type AlertTimeframe,
  idempotencyKey,
} from "./types";

export type ListRulesFilter = {
  enabledOnly?: boolean;
  evaluationMode?: AlertEvaluationMode;
  timeframe?: AlertTimeframe;
  symbol?: string;
};

export async function listAlertRules(supabase: SupabaseClient, filter: ListRulesFilter = {}): Promise<AlertRule[]> {
  let q = supabase.from("alert_rules").select("*").order("created_at", { ascending: true });
  if (filter.enabledOnly) q = q.eq("enabled", true);
  if (filter.evaluationMode) q = q.eq("evaluation_mode", filter.evaluationMode);
  if (filter.timeframe) q = q.eq("timeframe", filter.timeframe);
  if (filter.symbol) q = q.eq("symbol", filter.symbol.toUpperCase());
  const { data, error } = await q;
  if (error) throw new Error(`alert_rules: ${error.message}`);
  return (data ?? []) as AlertRule[];
}

export async function createAlertRule(supabase: SupabaseClient, draft: AlertRuleDraft): Promise<AlertRule> {
  const row = {
    slug: draft.slug ?? null,
    symbol: draft.symbol.toUpperCase(),
    name: draft.name.trim(),
    description: (draft.description ?? "").trim(),
    profile: draft.profile,
    timeframe: draft.timeframe,
    evaluation_mode: draft.timeframe === "intraday" ? "intraday" : draft.evaluation_mode,
    condition_tree: draft.condition_tree,
    severity: draft.severity,
    cooldown_hours: Math.max(0, Math.round(draft.cooldown_hours)),
    one_shot: Boolean(draft.one_shot),
    enabled: Boolean(draft.enabled),
  };
  const { data, error } = await supabase.from("alert_rules").insert(row).select("*").single();
  if (error) throw new Error(`create alert_rule: ${error.message}`);
  return data as AlertRule;
}

export type AlertRulePatch = Partial<
  Pick<
    AlertRule,
    | "name"
    | "description"
    | "symbol"
    | "profile"
    | "timeframe"
    | "evaluation_mode"
    | "condition_tree"
    | "severity"
    | "cooldown_hours"
    | "one_shot"
    | "enabled"
    | "snoozed_until"
  >
>;

export async function updateAlertRule(supabase: SupabaseClient, id: string, patch: AlertRulePatch): Promise<AlertRule> {
  const clean: Record<string, unknown> = { ...patch };
  if (typeof clean.symbol === "string") clean.symbol = clean.symbol.toUpperCase();
  if (clean.timeframe === "intraday") clean.evaluation_mode = "intraday";
  const { data, error } = await supabase.from("alert_rules").update(clean).eq("id", id).select("*").single();
  if (error) throw new Error(`update alert_rule: ${error.message}`);
  return data as AlertRule;
}

export async function deleteAlertRule(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from("alert_rules").delete().eq("id", id);
  if (error) throw new Error(`delete alert_rule: ${error.message}`);
}

export async function seedBtcusdtRules(supabase: SupabaseClient): Promise<{ inserted: number }> {
  const rows = BTCUSDT_SEED_RULES.map((r) => ({
    slug: r.slug ?? null,
    symbol: r.symbol.toUpperCase(),
    name: r.name,
    description: r.description ?? "",
    profile: r.profile,
    timeframe: r.timeframe,
    evaluation_mode: r.evaluation_mode,
    condition_tree: r.condition_tree,
    severity: r.severity,
    cooldown_hours: r.cooldown_hours,
    one_shot: r.one_shot,
    enabled: r.enabled,
  }));
  const { data, error } = await supabase.from("alert_rules").upsert(rows, { onConflict: "slug", ignoreDuplicates: true }).select("id");
  if (error) throw new Error(`seed alert_rules: ${error.message}`);
  return { inserted: data?.length ?? 0 };
}

export type ListMessagesFilter = {
  status?: AlertMessageStatus | "all";
  profile?: AlertProfile | "all";
  limit?: number;
};

type JoinedMessageRow = Omit<AlertMessage, "profile" | "severity" | "rule_name"> & {
  alert_rules?: { name: string; profile: AlertProfile; severity: AlertSeverity } | null;
};

export async function listAlertMessages(
  supabase: SupabaseClient,
  filter: ListMessagesFilter = {},
): Promise<{ messages: AlertMessage[]; unreadCount: number }> {
  const limit = Math.min(100, Math.max(1, filter.limit ?? 50));
  let q = supabase
    .from("alert_messages")
    .select("*, alert_rules(name, profile, severity)")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (filter.status && filter.status !== "all") {
    q = q.eq("status", filter.status);
  }

  const [{ data, error }, { count, error: countErr }] = await Promise.all([
    q,
    supabase.from("alert_messages").select("id", { count: "exact", head: true }).eq("status", "unread"),
  ]);
  if (error) throw new Error(`alert_messages: ${error.message}`);
  if (countErr) throw new Error(`alert_messages count: ${countErr.message}`);

  let messages: AlertMessage[] = ((data ?? []) as JoinedMessageRow[]).map((row) => {
    const { alert_rules: rule, ...rest } = row;
    return {
      ...rest,
      rule_name: rule?.name,
      profile: rule?.profile,
      severity: rule?.severity,
    };
  });

  if (filter.profile && filter.profile !== "all") {
    messages = messages.filter((m) => m.profile === filter.profile);
  }

  return { messages, unreadCount: count ?? 0 };
}

export async function updateAlertMessageStatus(
  supabase: SupabaseClient,
  id: string,
  status: AlertMessageStatus,
): Promise<AlertMessage> {
  const { data, error } = await supabase
    .from("alert_messages")
    .update({ status })
    .eq("id", id)
    .select("*, alert_rules(name, profile, severity)")
    .single();
  if (error) throw new Error(`update alert_message: ${error.message}`);
  const row = data as JoinedMessageRow;
  const { alert_rules: rule, ...rest } = row;
  return { ...rest, rule_name: rule?.name, profile: rule?.profile, severity: rule?.severity };
}

export async function snoozeRuleFromMessage(
  supabase: SupabaseClient,
  messageId: string,
  hours = 24,
): Promise<{ message: AlertMessage; snoozedUntil: string }> {
  const { data: msgRow, error: msgErr } = await supabase.from("alert_messages").select("rule_id").eq("id", messageId).single();
  if (msgErr || !msgRow) throw new Error(`alert_message not found: ${msgErr?.message ?? messageId}`);

  const snoozedUntil = new Date(Date.now() + hours * 3_600_000).toISOString();
  const [{ error: ruleErr }, updated] = await Promise.all([
    supabase.from("alert_rules").update({ snoozed_until: snoozedUntil }).eq("id", msgRow.rule_id),
    updateAlertMessageStatus(supabase, messageId, "snoozed"),
  ]);
  if (ruleErr) throw new Error(`snooze alert_rule: ${ruleErr.message}`);
  return { message: updated, snoozedUntil };
}

export async function getExistingMessageKeys(supabase: SupabaseClient, ruleIds: readonly string[]): Promise<Set<string>> {
  if (!ruleIds.length) return new Set();
  const { data, error } = await supabase
    .from("alert_messages")
    .select("rule_id, symbol, timeframe, candle_time")
    .in("rule_id", [...ruleIds])
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`existing alert_messages: ${error.message}`);
  const out = new Set<string>();
  for (const r of (data ?? []) as { rule_id: string; symbol: string; timeframe: AlertTimeframe; candle_time: string }[]) {
    out.add(idempotencyKey({ ...r, candle_time: new Date(r.candle_time).toISOString() }));
  }
  return out;
}

export async function persistEvaluationBatch(
  supabase: SupabaseClient,
  batch: BatchEvaluationResult,
  nowIso: string,
): Promise<{ inserted: number; disabledOneShot: number }> {
  let inserted = 0;
  if (batch.messages.length > 0) {
    const { data, error } = await supabase
      .from("alert_messages")
      .upsert(batch.messages, { onConflict: "rule_id,symbol,timeframe,candle_time", ignoreDuplicates: true })
      .select("id, rule_id");
    if (error) throw new Error(`insert alert_messages: ${error.message}`);
    const insertedRows = (data ?? []) as { id: string; rule_id: string }[];
    inserted = insertedRows.length;

    const insertedRuleIds = [...new Set(insertedRows.map((r) => r.rule_id))];
    if (insertedRuleIds.length > 0) {
      const { error: tsErr } = await supabase
        .from("alert_rules")
        .update({ last_triggered_at: nowIso })
        .in("id", insertedRuleIds);
      if (tsErr) throw new Error(`update last_triggered_at: ${tsErr.message}`);
    }

    const disableSet = new Set(batch.disableRuleIds);
    const toDisable = insertedRuleIds.filter((id) => disableSet.has(id));
    if (toDisable.length > 0) {
      const { error: disErr } = await supabase.from("alert_rules").update({ enabled: false }).in("id", toDisable);
      if (disErr) throw new Error(`disable one_shot alert_rules: ${disErr.message}`);
      return { inserted, disabledOneShot: toDisable.length };
    }
  }
  return { inserted, disabledOneShot: 0 };
}

export async function loadAlertCenterData(supabase: SupabaseClient): Promise<{
  rules: AlertRule[];
  messages: AlertMessage[];
  loadedAtMs: number;
}> {
  const [rules, msgRes] = await Promise.all([
    listAlertRules(supabase),
    listAlertMessages(supabase, { status: "all", limit: 50 }),
  ]);
  return { rules, messages: msgRes.messages, loadedAtMs: Date.now() };
}

