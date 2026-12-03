import { type NextRequest, NextResponse } from "next/server";
import { type AlertRulePatch, deleteAlertRule, updateAlertRule } from "@/lib/alerts/store";
import {
  ALERT_EVALUATION_MODES,
  ALERT_PROFILES,
  ALERT_SEVERITIES,
  ALERT_TIMEFRAMES,
  type AlertEvaluationMode,
  type AlertProfile,
  type AlertSeverity,
  type AlertTimeframe,
  validateConditionTree,
} from "@/lib/alerts/types";
import { authorizeRequest } from "@/lib/charts/api-auth";
import { normalizeSymbol } from "@/lib/charts/symbols";
import { createClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);

  const { id } = await context.params;
  if (!UUID_RE.test(id)) return fail(400, "Identificador de regla no válido");

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(400, "Cuerpo JSON requerido");

  const patch: AlertRulePatch = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) return fail(400, "Nombre no válido");
    patch.name = body.name.trim().slice(0, 140);
  }
  if (body.description !== undefined) {
    if (typeof body.description !== "string") return fail(400, "Descripción no válida");
    patch.description = body.description.trim().slice(0, 400);
  }
  if (body.symbol !== undefined) {
    const sym = typeof body.symbol === "string" ? normalizeSymbol(body.symbol) : null;
    if (!sym) return fail(400, "Símbolo no válido");
    patch.symbol = sym;
  }
  if (body.profile !== undefined) {
    if (typeof body.profile !== "string" || !(ALERT_PROFILES as readonly string[]).includes(body.profile)) return fail(400, "Perfil no válido");
    patch.profile = body.profile as AlertProfile;
  }
  if (body.timeframe !== undefined) {
    if (typeof body.timeframe !== "string" || !(ALERT_TIMEFRAMES as readonly string[]).includes(body.timeframe)) return fail(400, "Temporalidad no válida");
    patch.timeframe = body.timeframe as AlertTimeframe;
  }
  if (body.evaluation_mode !== undefined) {
    if (typeof body.evaluation_mode !== "string" || !(ALERT_EVALUATION_MODES as readonly string[]).includes(body.evaluation_mode)) {
      return fail(400, "Modo de evaluación no válido");
    }
    patch.evaluation_mode = body.evaluation_mode as AlertEvaluationMode;
  }
  if (body.severity !== undefined) {
    if (typeof body.severity !== "string" || !(ALERT_SEVERITIES as readonly string[]).includes(body.severity)) return fail(400, "Severidad no válida");
    patch.severity = body.severity as AlertSeverity;
  }
  if (body.cooldown_hours !== undefined) {
    if (typeof body.cooldown_hours !== "number" || !Number.isFinite(body.cooldown_hours) || body.cooldown_hours < 0) {
      return fail(400, "cooldown_hours debe ser >= 0");
    }
    patch.cooldown_hours = Math.round(body.cooldown_hours);
  }
  if (body.one_shot !== undefined) patch.one_shot = Boolean(body.one_shot);
  if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
  if (body.snoozed_until !== undefined) {
    patch.snoozed_until = typeof body.snoozed_until === "string" ? body.snoozed_until : null;
  }
  if (body.condition_tree !== undefined) {
    const check = validateConditionTree(body.condition_tree);
    if (!check.ok) return fail(400, check.error);
    patch.condition_tree = check.node;
  }

  try {
    const supabase = await createClient();
    const rule = await updateAlertRule(supabase, id, patch);
    return NextResponse.json({ ok: true, rule }, { headers });
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "No se pudo actualizar la regla");
  }
}

export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);

  const { id } = await context.params;
  if (!UUID_RE.test(id)) return fail(400, "Identificador de regla no válido");

  try {
    const supabase = await createClient();
    await deleteAlertRule(supabase, id);
    return NextResponse.json({ ok: true }, { headers });
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "No se pudo eliminar la regla");
  }
}
