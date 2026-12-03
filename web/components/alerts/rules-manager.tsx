"use client";

import { BellOff, Pencil, Play, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useState } from "react";
import {
  ALERT_EVALUATION_MODES,
  ALERT_PROFILES,
  ALERT_SEVERITIES,
  ALERT_TIMEFRAMES,
  type AlertEvaluationMode,
  type AlertMessage,
  type AlertProfile,
  type AlertRule,
  type AlertSeverity,
  type AlertTimeframe,
  COMPARE_OPS,
  type CompareOp,
  type ConditionNode,
  INDICATOR_COMPARE_OPS,
  type IndicatorCompareOp,
  METRIC_KEYS,
  METRIC_LABEL,
  type MetricKey,
  OP_SYMBOL,
  PRICE_INDICATOR_KEYS,
  PRICE_INDICATOR_LABEL,
  type PriceIndicatorKey,
  PROFILE_LABEL,
  SEVERITY_LABEL,
  validateConditionTree,
} from "@/lib/alerts/types";
import { inputCls, Section } from "@/components/ui-bits";
import { cn } from "@/lib/utils";
import { AlertCard } from "./alert-card";

type LeafKind =
  | "price_lte"
  | "price_gte"
  | "price_in_zone"
  | "cross_above"
  | "cross_below"
  | "metric_compare"
  | "close_vs_indicator"
  | "smc_event"
  | "rsi_divergence"
  | "crash_rebound";

type DraftLeaf = {
  kind: LeafKind;
  value: string;
  min: string;
  max: string;
  metric: MetricKey;
  op: CompareOp;
  indicator: PriceIndicatorKey;
  indOp: IndicatorCompareOp;
  consecutiveBars: string;
  smcEvent: "choch" | "bos" | "sweep";
  smcDir: "bull" | "bear";
  rsiDir: "bullish" | "bearish";
  requireConfirmed: boolean;
};

const emptyLeaf = (): DraftLeaf => ({
  kind: "price_lte",
  value: "50000",
  min: "48600",
  max: "50900",
  metric: "rsi",
  op: "lte",
  indicator: "bb_lower",
  indOp: "gte",
  consecutiveBars: "1",
  smcEvent: "choch",
  smcDir: "bull",
  rsiDir: "bullish",
  requireConfirmed: true,
});

function leafToNode(leaf: DraftLeaf): ConditionNode | { error: string } {
  const num = (s: string) => Number(s.replace(",", "."));
  const cons = Math.max(1, Math.round(Number(leaf.consecutiveBars) || 1));
  if (leaf.kind === "price_lte" || leaf.kind === "price_gte") {
    const v = num(leaf.value);
    if (!Number.isFinite(v) || v <= 0) return { error: "Introduce un precio válido (> 0)." };
    return { type: leaf.kind, value: v, ...(cons > 1 ? { consecutive_bars: cons } : {}) };
  }
  if (leaf.kind === "price_in_zone") {
    const lo = num(leaf.min);
    const hi = num(leaf.max);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0 || lo > hi) {
      return { error: "La zona requiere mínimo > 0 y mínimo <= máximo." };
    }
    return { type: "price_in_zone", min: lo, max: hi, ...(cons > 1 ? { consecutive_bars: cons } : {}) };
  }
  if (leaf.kind === "cross_above" || leaf.kind === "cross_below") {
    const v = num(leaf.value);
    if (!Number.isFinite(v) || v <= 0) return { error: "Introduce un nivel de cruce válido." };
    return { type: leaf.kind, level: v };
  }
  if (leaf.kind === "metric_compare") {
    const v = num(leaf.value);
    if (!Number.isFinite(v)) return { error: "Introduce un umbral numérico válido." };
    return {
      type: "metric_compare",
      metric: leaf.metric,
      op: leaf.op,
      value: v,
      ...(cons > 1 ? { consecutive_bars: cons } : {}),
    };
  }
  if (leaf.kind === "close_vs_indicator") {
    return {
      type: "close_vs_indicator",
      indicator: leaf.indicator,
      op: leaf.indOp,
      ...(cons > 1 ? { consecutive_bars: cons } : {}),
    };
  }
  if (leaf.kind === "smc_event") {
    return { type: "smc_event", event: leaf.smcEvent, direction: leaf.smcDir, require_confirmed: leaf.requireConfirmed };
  }
  if (leaf.kind === "rsi_divergence") {
    return { type: "rsi_divergence", direction: leaf.rsiDir, require_confirmed: leaf.requireConfirmed };
  }
  return { type: "crash_rebound", ...(cons > 1 ? { consecutive_bars: cons } : {}) };
}

function nodeToLeaf(node: ConditionNode): DraftLeaf | null {
  const base = emptyLeaf();
  if (node.type === "price_lte" || node.type === "price_gte") {
    return { ...base, kind: node.type, value: String(node.value), consecutiveBars: String(node.consecutive_bars ?? 1) };
  }
  if (node.type === "price_in_zone") {
    return { ...base, kind: "price_in_zone", min: String(node.min), max: String(node.max), consecutiveBars: String(node.consecutive_bars ?? 1) };
  }
  if (node.type === "cross_above" || node.type === "cross_below") {
    return { ...base, kind: node.type, value: String(node.level) };
  }
  if (node.type === "metric_compare") {
    return {
      ...base,
      kind: "metric_compare",
      metric: node.metric,
      op: node.op,
      value: String(node.value),
      consecutiveBars: String(node.consecutive_bars ?? 1),
    };
  }
  if (node.type === "close_vs_indicator") {
    return {
      ...base,
      kind: "close_vs_indicator",
      indicator: node.indicator,
      indOp: node.op,
      consecutiveBars: String(node.consecutive_bars ?? 1),
    };
  }
  if (node.type === "smc_event") {
    return { ...base, kind: "smc_event", smcEvent: node.event, smcDir: node.direction, requireConfirmed: node.require_confirmed !== false };
  }
  if (node.type === "rsi_divergence") {
    return { ...base, kind: "rsi_divergence", rsiDir: node.direction, requireConfirmed: node.require_confirmed !== false };
  }
  if (node.type === "crash_rebound") {
    return { ...base, kind: "crash_rebound", consecutiveBars: String(node.consecutive_bars ?? 1) };
  }
  return null;
}

export function describeCondition(node: ConditionNode): string {
  if (node.type === "and") return `(${node.conditions.map(describeCondition).join(" Y ")})`;
  if (node.type === "or") return `(${node.conditions.map(describeCondition).join(" O ")})`;
  if (node.type === "price_lte") return `Precio ≤ ${node.value.toLocaleString("es-ES")} $`;
  if (node.type === "price_gte") return `Precio ≥ ${node.value.toLocaleString("es-ES")} $`;
  if (node.type === "price_in_zone") return `Zona ${node.min.toLocaleString("es-ES")}–${node.max.toLocaleString("es-ES")} $`;
  if (node.type === "cross_above") return `Cruza ↑ ${node.level.toLocaleString("es-ES")} $`;
  if (node.type === "cross_below") return `Cruza ↓ ${node.level.toLocaleString("es-ES")} $`;
  if (node.type === "metric_compare") {
    const streak = node.consecutive_bars && node.consecutive_bars > 1 ? ` ×${node.consecutive_bars}` : "";
    return `${METRIC_LABEL[node.metric]} ${OP_SYMBOL[node.op]} ${node.value}${streak}`;
  }
  if (node.type === "close_vs_indicator") {
    return `Cierre ${OP_SYMBOL[node.op]} ${PRICE_INDICATOR_LABEL[node.indicator]}`;
  }
  if (node.type === "smc_event") {
    return `SMC ${node.event.toUpperCase()} ${node.direction === "bull" ? "alcista" : "bajista"}`;
  }
  if (node.type === "rsi_divergence") {
    return `Div. RSI ${node.direction === "bullish" ? "alcista" : "bajista"}`;
  }
  return "Precondición crash-rebound";
}

export function RulesManager({
  initialRules,
  initialMessages,
  initialNowMs,
  migrationError,
}: {
  initialRules: AlertRule[];
  initialMessages: AlertMessage[];
  initialNowMs: number;
  migrationError?: string | null;
}) {
  const [rules, setRules] = useState<AlertRule[]>(initialRules);
  const [messages, setMessages] = useState<AlertMessage[]>(initialMessages);
  const [nowMs, setNowMs] = useState<number>(initialNowMs);
  const [statusFilter, setStatusFilter] = useState<"unread" | "all">("all");
  const [profileFilter, setProfileFilter] = useState<AlertProfile | "all">("all");
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Form state (create or edit)
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [profile, setProfile] = useState<AlertProfile>("spot_dca");
  const [timeframe, setTimeframe] = useState<AlertTimeframe>("1D");
  const [mode, setMode] = useState<AlertEvaluationMode>("candle_close");
  const [severity, setSeverity] = useState<AlertSeverity>("opportunity");
  const [cooldownHours, setCooldownHours] = useState("24");
  const [oneShot, setOneShot] = useState(false);
  const [combinator, setCombinator] = useState<"and" | "or">("and");
  const [leaves, setLeaves] = useState<DraftLeaf[]>([emptyLeaf()]);
  const [advancedJson, setAdvancedJson] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [saving, setSaving] = useState(false);

  const refreshAll = async () => {
    const [rRes, mRes] = await Promise.all([
      fetch("/api/alerts/rules", { cache: "no-store" }),
      fetch("/api/alerts/messages?status=all&limit=50", { cache: "no-store" }),
    ]);
    if (rRes.ok) {
      const rd = (await rRes.json()) as { rules?: AlertRule[] };
      if (rd.rules) setRules(rd.rules);
    }
    if (mRes.ok) {
      const md = (await mRes.json()) as { messages?: AlertMessage[] };
      if (md.messages) setMessages(md.messages);
    }
    setNowMs(Date.now());
    window.dispatchEvent(new Event("radar:alerts-updated"));
  };

  const resetForm = () => {
    setEditingId(null);
    setSymbol("BTCUSDT");
    setName("");
    setDescription("");
    setProfile("spot_dca");
    setTimeframe("1D");
    setMode("candle_close");
    setSeverity("opportunity");
    setCooldownHours("24");
    setOneShot(false);
    setCombinator("and");
    setLeaves([emptyLeaf()]);
    setAdvancedJson(false);
    setJsonText("");
  };

  const startCreate = () => {
    resetForm();
    setShowForm(true);
    setFeedback(null);
  };

  const startEdit = (rule: AlertRule) => {
    setEditingId(rule.id);
    setSymbol(rule.symbol);
    setName(rule.name);
    setDescription(rule.description ?? "");
    setProfile(rule.profile);
    setTimeframe(rule.timeframe);
    setMode(rule.evaluation_mode);
    setSeverity(rule.severity);
    setCooldownHours(String(rule.cooldown_hours));
    setOneShot(rule.one_shot);

    const tree = rule.condition_tree;
    if (tree.type === "and" || tree.type === "or") {
      const mapped = tree.conditions.map(nodeToLeaf);
      if (mapped.every((x): x is DraftLeaf => x !== null)) {
        setCombinator(tree.type);
        setLeaves(mapped);
        setAdvancedJson(false);
        setJsonText(JSON.stringify(tree, null, 2));
      } else {
        setAdvancedJson(true);
        setJsonText(JSON.stringify(tree, null, 2));
      }
    } else {
      const single = nodeToLeaf(tree);
      if (single) {
        setCombinator("and");
        setLeaves([single]);
        setAdvancedJson(false);
        setJsonText(JSON.stringify(tree, null, 2));
      } else {
        setAdvancedJson(true);
        setJsonText(JSON.stringify(tree, null, 2));
      }
    }
    setShowForm(true);
    setFeedback(null);
  };

  const buildTreeFromForm = (): { ok: true; tree: ConditionNode } | { ok: false; error: string } => {
    if (advancedJson) {
      try {
        const parsed = JSON.parse(jsonText);
        const valid = validateConditionTree(parsed);
        return valid.ok ? { ok: true, tree: valid.node } : { ok: false, error: valid.error };
      } catch {
        return { ok: false, error: "JSON de condition_tree inválido." };
      }
    }
    const built: ConditionNode[] = [];
    for (const l of leaves) {
      const res = leafToNode(l);
      if ("error" in res) return { ok: false, error: res.error };
      built.push(res);
    }
    if (built.length === 0) return { ok: false, error: "Añade al menos una condición." };
    const tree: ConditionNode = built.length === 1 ? (built[0] as ConditionNode) : { type: combinator, conditions: built };
    const check = validateConditionTree(tree);
    return check.ok ? { ok: true, tree: check.node } : { ok: false, error: check.error };
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const treeRes = buildTreeFromForm();
    if (!treeRes.ok) {
      setFeedback({ tone: "err", text: treeRes.error });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        symbol: symbol.trim().toUpperCase(),
        name: name.trim(),
        description: description.trim(),
        profile,
        timeframe,
        evaluation_mode: timeframe === "intraday" ? "intraday" : mode,
        severity,
        cooldown_hours: Math.max(0, Math.round(Number(cooldownHours) || 0)),
        one_shot: oneShot,
        condition_tree: treeRes.tree,
      };
      const url = editingId ? `/api/alerts/rules/${editingId}` : "/api/alerts/rules";
      const method = editingId ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setFeedback({ tone: "err", text: data.error ?? "No se pudo guardar la regla." });
        return;
      }
      setShowForm(false);
      resetForm();
      await refreshAll();
      setFeedback({ tone: "ok", text: editingId ? "Regla actualizada." : "Regla creada." });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRule = async (rule: AlertRule) => {
    setBusyId(rule.id);
    try {
      const res = await fetch(`/api/alerts/rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !rule.enabled }),
      });
      if (res.ok) await refreshAll();
    } finally {
      setBusyId(null);
    }
  };

  const handleSnoozeRuleDirect = async (rule: AlertRule) => {
    setBusyId(rule.id);
    const isSnoozed = rule.snoozed_until && Date.parse(rule.snoozed_until) > Date.now();
    try {
      const res = await fetch(`/api/alerts/rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          snoozed_until: isSnoozed ? null : new Date(Date.now() + 24 * 3_600_000).toISOString(),
        }),
      });
      if (res.ok) await refreshAll();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteRule = async (rule: AlertRule) => {
    setBusyId(rule.id);
    try {
      const res = await fetch(`/api/alerts/rules/${rule.id}`, { method: "DELETE" });
      if (res.ok) {
        await refreshAll();
        setFeedback({ tone: "ok", text: `Regla «${rule.name}» eliminada.` });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSeed = async () => {
    setSeeding(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/alerts/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "seed_btcusdt" }),
      });
      const data = (await res.json()) as { ok?: boolean; inserted?: number; error?: string };
      if (!res.ok || !data.ok) {
        setFeedback({ tone: "err", text: data.error ?? "No se pudieron cargar las reglas base." });
        return;
      }
      await refreshAll();
      setFeedback({
        tone: "ok",
        text: data.inserted ? `${data.inserted} reglas base de BTCUSDT añadidas.` : "Las 9 reglas base de BTCUSDT ya estaban cargadas.",
      });
    } finally {
      setSeeding(false);
    }
  };

  const handleEvaluateNow = async () => {
    setEvaluating(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/alerts/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "all", timeframe: "all" }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        evaluatedRules?: number;
        inserted?: number;
        duplicates?: number;
        errors?: string[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFeedback({ tone: "err", text: data.error ?? "No se pudo ejecutar la evaluación." });
        return;
      }
      await refreshAll();
      const errNote = data.errors?.length ? ` · Avisos: ${data.errors.join("; ")}` : "";
      setFeedback({
        tone: data.errors?.length ? "err" : "ok",
        text: `${data.evaluatedRules ?? 0} reglas evaluadas · ${data.inserted ?? 0} alertas nuevas${data.duplicates ? ` · ${data.duplicates} duplicadas evitadas` : ""}${errNote}.`,
      });
    } finally {
      setEvaluating(false);
    }
  };

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/alerts/messages/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "read" }),
      });
      if (res.ok) await refreshAll();
    } finally {
      setBusyId(null);
    }
  };

  const handleSnoozeMessage = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/alerts/messages/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "snooze_rule", hours: 24 }),
      });
      if (res.ok) {
        await refreshAll();
        setFeedback({ tone: "ok", text: "Regla silenciada durante 24 horas." });
      }
    } finally {
      setBusyId(null);
    }
  };

  const filteredMessages = messages.filter((m) => {
    if (statusFilter === "unread" && m.status !== "unread") return false;
    if (profileFilter !== "all" && m.profile !== profileFilter) return false;
    return true;
  });

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-tight font-light tracking-tight">Alertas</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Reglas de precio y fenómenos técnicos/cuantitativos con evaluación anti-ruido a cierre de vela e intradía.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={evaluating || Boolean(migrationError)}
            onClick={handleEvaluateNow}
            className="hover:bg-muted inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 font-medium transition-colors disabled:opacity-50"
          >
            <Play className="size-3.5" />
            {evaluating ? "Evaluando…" : "Evaluar ahora"}
          </button>
          <button
            type="button"
            disabled={seeding || Boolean(migrationError)}
            onClick={handleSeed}
            className="hover:bg-muted inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 font-medium transition-colors disabled:opacity-50"
          >
            <Sparkles className="size-3.5" />
            {seeding ? "Cargando…" : "Cargar 9 reglas BTCUSDT"}
          </button>
          <button
            type="button"
            disabled={Boolean(migrationError)}
            onClick={startCreate}
            className="bg-foreground text-background hover:bg-foreground/85 inline-flex h-9 items-center gap-1.5 rounded-lg px-3 font-medium transition-colors disabled:opacity-50"
          >
            <Plus className="size-3.5" />
            Nueva regla
          </button>
        </div>
      </div>

      {migrationError && (
        <div className="border-warn/40 bg-warn-soft text-foreground rounded-lg border p-4 text-sm">
          <p className="font-medium">Falta aplicar la migración de tablas de alertas en Supabase.</p>
          <p className="text-muted-foreground mt-1 text-xs">
            Ejecuta <code className="font-mono">supabase db push</code> con la migración{" "}
            <code className="font-mono">20261203120000_alert_system.sql</code> ({migrationError}).
          </p>
        </div>
      )}

      {feedback && (
        <p className={cn("text-sm", feedback.tone === "ok" ? "text-gain" : "text-loss")}>{feedback.text}</p>
      )}

      {showForm && (
        <form onSubmit={handleSaveRule} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 text-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium">{editingId ? "Editar regla" : "Nueva regla de alerta"}</h2>
            <button type="button" onClick={() => setShowForm(false)} className="text-muted-foreground hover:text-foreground">
              <X className="size-4" />
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">Símbolo</span>
              <input value={symbol} onChange={(e) => setSymbol(e.target.value)} required className={inputCls} placeholder="BTCUSDT" />
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-muted-foreground text-xs">Nombre</span>
              <input value={name} onChange={(e) => setName(e.target.value)} required className={inputCls} placeholder="Ej. DCA Tramo 1 — Soporte" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">Perfil</span>
              <select value={profile} onChange={(e) => setProfile(e.target.value as AlertProfile)} className={inputCls}>
                {ALERT_PROFILES.map((p) => (
                  <option key={p} value={p}>
                    {PROFILE_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">Temporalidad</span>
              <select
                value={timeframe}
                onChange={(e) => {
                  const tf = e.target.value as AlertTimeframe;
                  setTimeframe(tf);
                  if (tf === "intraday") setMode("intraday");
                }}
                className={inputCls}
              >
                {ALERT_TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">Evaluación</span>
              <select
                value={timeframe === "intraday" ? "intraday" : mode}
                disabled={timeframe === "intraday"}
                onChange={(e) => setMode(e.target.value as AlertEvaluationMode)}
                className={inputCls}
              >
                {ALERT_EVALUATION_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m === "candle_close" ? "A cierre de vela" : "Intradía provisional"}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">Severidad</span>
              <select value={severity} onChange={(e) => setSeverity(e.target.value as AlertSeverity)} className={inputCls}>
                {ALERT_SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {SEVERITY_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">Cooldown (horas)</span>
              <input type="number" min={0} value={cooldownHours} onChange={(e) => setCooldownHours(e.target.value)} className={inputCls} />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground text-xs">Descripción / nota en el mensaje</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={inputCls}
              placeholder="Por qué importa este nivel o señal…"
            />
          </label>

          <div className="flex flex-col gap-3 rounded-lg border border-border p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium">
                <span>Condiciones</span>
                {!advancedJson && leaves.length > 1 && (
                  <select
                    value={combinator}
                    onChange={(e) => setCombinator(e.target.value as "and" | "or")}
                    className="rounded border border-input bg-transparent px-2 py-1 text-xs"
                  >
                    <option value="and">Cumplir TODAS (AND)</option>
                    <option value="or">Cumplir ALGUNA (OR)</option>
                  </select>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!advancedJson) {
                    const res = buildTreeFromForm();
                    if (res.ok) setJsonText(JSON.stringify(res.tree, null, 2));
                  }
                  setAdvancedJson((v) => !v);
                }}
                className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-4"
              >
                {advancedJson ? "Volver al constructor visual" : "Editar JSON (reglas anidadas)"}
              </button>
            </div>

            {advancedJson ? (
              <textarea
                rows={7}
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                className="border-input w-full rounded-lg border bg-transparent p-3 font-mono text-xs"
              />
            ) : (
              <div className="flex flex-col gap-2.5">
                {leaves.map((leaf, idx) => (
                  <div key={idx} className="grid items-end gap-2 rounded-md border border-border/70 p-2.5 sm:grid-cols-12">
                    <label className="flex flex-col gap-1 sm:col-span-3">
                      <span className="text-muted-foreground text-[11px]">Tipo</span>
                      <select
                        value={leaf.kind}
                        onChange={(e) =>
                          setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, kind: e.target.value as LeafKind } : x)))
                        }
                        className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                      >
                        <option value="price_lte">Precio ≤</option>
                        <option value="price_gte">Precio ≥</option>
                        <option value="price_in_zone">Precio en zona</option>
                        <option value="cross_above">Cruce al alza</option>
                        <option value="cross_below">Cruce a la baja</option>
                        <option value="metric_compare">Indicador vs umbral</option>
                        <option value="close_vs_indicator">Cierre vs indicador</option>
                        <option value="smc_event">Evento SMC (k=5)</option>
                        <option value="rsi_divergence">Divergencia RSI (k=5)</option>
                        <option value="crash_rebound">Crash-rebound</option>
                      </select>
                    </label>

                    {(leaf.kind === "price_lte" || leaf.kind === "price_gte" || leaf.kind === "cross_above" || leaf.kind === "cross_below") && (
                      <label className="flex flex-col gap-1 sm:col-span-5">
                        <span className="text-muted-foreground text-[11px]">Nivel USD</span>
                        <input
                          type="number"
                          step="any"
                          value={leaf.value}
                          onChange={(e) =>
                            setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))
                          }
                          className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                        />
                      </label>
                    )}

                    {leaf.kind === "price_in_zone" && (
                      <>
                        <label className="flex flex-col gap-1 sm:col-span-3">
                          <span className="text-muted-foreground text-[11px]">Mín. USD</span>
                          <input
                            type="number"
                            step="any"
                            value={leaf.min}
                            onChange={(e) =>
                              setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, min: e.target.value } : x)))
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          />
                        </label>
                        <label className="flex flex-col gap-1 sm:col-span-3">
                          <span className="text-muted-foreground text-[11px]">Máx. USD</span>
                          <input
                            type="number"
                            step="any"
                            value={leaf.max}
                            onChange={(e) =>
                              setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, max: e.target.value } : x)))
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          />
                        </label>
                      </>
                    )}

                    {leaf.kind === "metric_compare" && (
                      <>
                        <label className="flex flex-col gap-1 sm:col-span-3">
                          <span className="text-muted-foreground text-[11px]">Métrica</span>
                          <select
                            value={leaf.metric}
                            onChange={(e) =>
                              setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, metric: e.target.value as MetricKey } : x)))
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          >
                            {METRIC_KEYS.map((k) => (
                              <option key={k} value={k}>
                                {METRIC_LABEL[k]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 sm:col-span-2">
                          <span className="text-muted-foreground text-[11px]">Op.</span>
                          <select
                            value={leaf.op}
                            onChange={(e) =>
                              setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, op: e.target.value as CompareOp } : x)))
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          >
                            {COMPARE_OPS.map((op) => (
                              <option key={op} value={op}>
                                {OP_SYMBOL[op]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 sm:col-span-2">
                          <span className="text-muted-foreground text-[11px]">Valor</span>
                          <input
                            type="number"
                            step="any"
                            value={leaf.value}
                            onChange={(e) =>
                              setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          />
                        </label>
                      </>
                    )}

                    {leaf.kind === "close_vs_indicator" && (
                      <>
                        <label className="flex flex-col gap-1 sm:col-span-3">
                          <span className="text-muted-foreground text-[11px]">Operador</span>
                          <select
                            value={leaf.indOp}
                            onChange={(e) =>
                              setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, indOp: e.target.value as IndicatorCompareOp } : x)))
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          >
                            {INDICATOR_COMPARE_OPS.map((op) => (
                              <option key={op} value={op}>
                                {OP_SYMBOL[op]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 sm:col-span-4">
                          <span className="text-muted-foreground text-[11px]">Indicador</span>
                          <select
                            value={leaf.indicator}
                            onChange={(e) =>
                              setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, indicator: e.target.value as PriceIndicatorKey } : x)))
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          >
                            {PRICE_INDICATOR_KEYS.map((k) => (
                              <option key={k} value={k}>
                                {PRICE_INDICATOR_LABEL[k]}
                              </option>
                            ))}
                          </select>
                        </label>
                      </>
                    )}

                    {leaf.kind === "smc_event" && (
                      <>
                        <label className="flex flex-col gap-1 sm:col-span-3">
                          <span className="text-muted-foreground text-[11px]">Evento</span>
                          <select
                            value={leaf.smcEvent}
                            onChange={(e) =>
                              setLeaves((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, smcEvent: e.target.value as "choch" | "bos" | "sweep" } : x)),
                              )
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          >
                            <option value="choch">CHoCH</option>
                            <option value="bos">BOS</option>
                            <option value="sweep">Liquidity Sweep</option>
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 sm:col-span-3">
                          <span className="text-muted-foreground text-[11px]">Dirección</span>
                          <select
                            value={leaf.smcDir}
                            onChange={(e) =>
                              setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, smcDir: e.target.value as "bull" | "bear" } : x)))
                            }
                            className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                          >
                            <option value="bull">Alcista</option>
                            <option value="bear">Bajista</option>
                          </select>
                        </label>
                      </>
                    )}

                    {leaf.kind === "rsi_divergence" && (
                      <label className="flex flex-col gap-1 sm:col-span-5">
                        <span className="text-muted-foreground text-[11px]">Dirección</span>
                        <select
                          value={leaf.rsiDir}
                          onChange={(e) =>
                            setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, rsiDir: e.target.value as "bullish" | "bearish" } : x)))
                          }
                          className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                        >
                          <option value="bullish">Alcista (confirmada k=5)</option>
                          <option value="bearish">Bajista (confirmada k=5)</option>
                        </select>
                      </label>
                    )}

                    {(leaf.kind === "price_lte" ||
                      leaf.kind === "price_gte" ||
                      leaf.kind === "price_in_zone" ||
                      leaf.kind === "metric_compare" ||
                      leaf.kind === "close_vs_indicator" ||
                      leaf.kind === "crash_rebound") && (
                      <label className="flex flex-col gap-1 sm:col-span-1">
                        <span className="text-muted-foreground text-[11px]">Velas</span>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={leaf.consecutiveBars}
                          onChange={(e) =>
                            setLeaves((prev) => prev.map((x, i) => (i === idx ? { ...x, consecutiveBars: e.target.value } : x)))
                          }
                          className="border-input h-9 rounded-md border bg-transparent px-2 text-xs"
                        />
                      </label>
                    )}

                    {leaves.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLeaves((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Quitar condición"
                        className="text-muted-foreground hover:text-loss flex h-9 items-center justify-center sm:col-span-1"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() => setLeaves((prev) => [...prev, emptyLeaf()])}
                  className="text-muted-foreground hover:text-foreground self-start text-xs underline underline-offset-4"
                >
                  + Añadir subcondición
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs">
              <input type="checkbox" checked={oneShot} onChange={(e) => setOneShot(e.target.checked)} />
              <span>One-shot (desactivar automáticamente tras dispararse)</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="text-muted-foreground hover:text-foreground h-9 rounded-lg border border-border px-3 text-xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="bg-foreground text-background h-9 rounded-lg px-4 text-xs font-medium disabled:opacity-50"
              >
                {saving ? "Guardando…" : editingId ? "Guardar cambios" : "Crear regla"}
              </button>
            </div>
          </div>
        </form>
      )}

      <Section title={`Reglas configuradas (${rules.length})`}>
        {rules.length === 0 ? (
          <div className="text-muted-foreground rounded-lg border border-dashed border-border p-6 text-center text-sm">
            No hay reglas configuradas todavía. Pulsa «Cargar 9 reglas BTCUSDT» o «Nueva regla».
          </div>
        ) : (
          <div className="divide-y rounded-lg border border-border">
            {rules.map((rule) => {
              const snoozed = Boolean(rule.snoozed_until && Date.parse(rule.snoozed_until) > nowMs);
              return (
                <div key={rule.id} className="flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-mono font-semibold text-foreground">{rule.symbol}</span>
                      <span className="rounded border border-border px-1.5 py-0.5">{rule.timeframe}</span>
                      <span className="text-muted-foreground rounded border border-border px-1.5 py-0.5">
                        {rule.evaluation_mode === "intraday" ? "Intradía" : "Cierre"}
                      </span>
                      <span className="text-muted-foreground rounded border border-border px-1.5 py-0.5">
                        {PROFILE_LABEL[rule.profile]}
                      </span>
                      <span className="text-muted-foreground rounded border border-border px-1.5 py-0.5">
                        {SEVERITY_LABEL[rule.severity]}
                      </span>
                      {rule.one_shot && <span className="text-muted-foreground">· one-shot</span>}
                      {snoozed && <span className="text-warn font-medium">· silenciada</span>}
                    </div>
                    <div className={cn("text-sm font-medium", !rule.enabled && "text-muted-foreground line-through")}>
                      {rule.name}
                    </div>
                    <p className="text-muted-foreground text-xs">{describeCondition(rule.condition_tree)}</p>
                    <p className="text-muted-foreground text-[11px] tabular-nums">
                      Cooldown {rule.cooldown_hours}h
                      {rule.last_triggered_at
                        ? ` · Último disparo: ${rule.last_triggered_at.slice(0, 16).replace("T", " ")} UTC`
                        : " · Sin disparos"}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      disabled={busyId === rule.id}
                      onClick={() => handleToggleRule(rule)}
                      className={cn(
                        "h-8 rounded-md border px-2.5 font-medium transition-colors disabled:opacity-50",
                        rule.enabled
                          ? "border-gain/40 bg-gain-soft text-gain"
                          : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {rule.enabled ? "Activa" : "Inactiva"}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === rule.id}
                      onClick={() => startEdit(rule)}
                      aria-label="Editar regla"
                      className="text-muted-foreground hover:text-foreground hover:bg-muted flex size-8 items-center justify-center rounded-md border border-border"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyId === rule.id}
                      onClick={() => handleSnoozeRuleDirect(rule)}
                      title={snoozed ? "Quitar silencio" : "Silenciar 24h"}
                      aria-label={snoozed ? "Quitar silencio" : "Silenciar 24h"}
                      className={cn(
                        "hover:bg-muted flex size-8 items-center justify-center rounded-md border border-border",
                        snoozed ? "text-warn border-warn/40" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <BellOff className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyId === rule.id}
                      onClick={() => handleDeleteRule(rule)}
                      aria-label="Eliminar regla"
                      className="text-muted-foreground hover:text-loss hover:bg-muted flex size-8 items-center justify-center rounded-md border border-border"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <Section
        title={`Historial de mensajes (${filteredMessages.length})`}
        aside={
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(["unread", "all"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={cn(
                  "rounded-md border px-2 py-0.5",
                  statusFilter === s ? "border-foreground text-foreground font-medium" : "border-border text-muted-foreground",
                )}
              >
                {s === "unread" ? "No leídas" : "Todas"}
              </button>
            ))}
            {(["all", ...ALERT_PROFILES] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setProfileFilter(p)}
                className={cn(
                  "rounded-full border px-2 py-0.5",
                  profileFilter === p ? "border-foreground text-foreground font-medium" : "border-border text-muted-foreground",
                )}
              >
                {p === "all" ? "Todos" : PROFILE_LABEL[p]}
              </button>
            ))}
          </div>
        }
      >
        {filteredMessages.length === 0 ? (
          <p className="text-muted-foreground text-sm">No hay mensajes con el filtro seleccionado.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {filteredMessages.map((m) => (
              <AlertCard
                key={m.id}
                message={m}
                busy={busyId === m.id}
                onMarkRead={handleMarkRead}
                onSnoozeRule={handleSnoozeMessage}
              />
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
