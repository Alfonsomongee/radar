import { type NextRequest, NextResponse } from "next/server";
import { createAlertRule, listAlertRules, seedBtcusdtRules } from "@/lib/alerts/store";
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

export async function GET() {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);

  try {
    const supabase = await createClient();
    const rules = await listAlertRules(supabase);
    return NextResponse.json({ ok: true, rules }, { headers });
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "No se pudieron cargar las reglas");
  }
}

export async function POST(request: NextRequest) {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(400, "Cuerpo JSON requerido");

  try {
    const supabase = await createClient();

    if (body.action === "seed_btcusdt") {
      const { inserted } = await seedBtcusdtRules(supabase);
      const rules = await listAlertRules(supabase);
      return NextResponse.json({ ok: true, inserted, rules }, { headers });
    }

    const symbol = typeof body.symbol === "string" ? normalizeSymbol(body.symbol) : null;
    if (!symbol) return fail(400, "Símbolo no válido");

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 140) return fail(400, "Nombre obligatorio (máx. 140 caracteres)");

    if (typeof body.profile !== "string" || !(ALERT_PROFILES as readonly string[]).includes(body.profile)) {
      return fail(400, "Perfil no válido");
    }
    if (typeof body.timeframe !== "string" || !(ALERT_TIMEFRAMES as readonly string[]).includes(body.timeframe)) {
      return fail(400, "Temporalidad no válida");
    }
    const modeRaw = body.timeframe === "intraday" ? "intraday" : body.evaluation_mode ?? "candle_close";
    if (typeof modeRaw !== "string" || !(ALERT_EVALUATION_MODES as readonly string[]).includes(modeRaw)) {
      return fail(400, "Modo de evaluación no válido");
    }
    if (typeof body.severity !== "string" || !(ALERT_SEVERITIES as readonly string[]).includes(body.severity)) {
      return fail(400, "Severidad no válida");
    }

    const treeCheck = validateConditionTree(body.condition_tree);
    if (!treeCheck.ok) return fail(400, treeCheck.error);

    const cooldown = typeof body.cooldown_hours === "number" && Number.isFinite(body.cooldown_hours) && body.cooldown_hours >= 0 ? Math.round(body.cooldown_hours) : 24;

    const rule = await createAlertRule(supabase, {
      symbol,
      name,
      description: typeof body.description === "string" ? body.description.slice(0, 400) : "",
      profile: body.profile as AlertProfile,
      timeframe: body.timeframe as AlertTimeframe,
      evaluation_mode: modeRaw as AlertEvaluationMode,
      condition_tree: treeCheck.node,
      severity: body.severity as AlertSeverity,
      cooldown_hours: cooldown,
      one_shot: body.one_shot === true,
      enabled: body.enabled !== false,
    });

    return NextResponse.json({ ok: true, rule }, { status: 201, headers });
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "No se pudo crear la regla");
  }
}
