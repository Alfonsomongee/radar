import { createClient as createServiceClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { runAlertEvaluation } from "@/lib/alerts/runner";
import {
  ALERT_EVALUATION_MODES,
  ALERT_TIMEFRAMES,
  type AlertEvaluationMode,
  type AlertTimeframe,
} from "@/lib/alerts/types";
import { authorizeRequest } from "@/lib/charts/api-auth";
import { createClient as createUserClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });

function hasValidCronSecret(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || token.length !== secret.length) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(secret));
}

function getServiceSupabase() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY para ejecución por cron.");
  return createServiceClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function parseParams(raw: { mode?: unknown; timeframe?: unknown; symbol?: unknown; dryRun?: unknown }) {
  const mode: AlertEvaluationMode | "all" =
    typeof raw.mode === "string" && (ALERT_EVALUATION_MODES as readonly string[]).includes(raw.mode)
      ? (raw.mode as AlertEvaluationMode)
      : "all";
  const timeframe: AlertTimeframe | "all" =
    typeof raw.timeframe === "string" && (ALERT_TIMEFRAMES as readonly string[]).includes(raw.timeframe)
      ? (raw.timeframe as AlertTimeframe)
      : "all";
  const symbol = typeof raw.symbol === "string" && raw.symbol.trim() ? raw.symbol.trim().toUpperCase() : undefined;
  const dryRun = raw.dryRun === true || raw.dryRun === "1" || raw.dryRun === "true";
  return { mode, timeframe, symbol, dryRun };
}

async function handle(request: NextRequest, params: ReturnType<typeof parseParams>) {
  const isCron = hasValidCronSecret(request);
  let supabase;
  if (isCron) {
    try {
      supabase = getServiceSupabase();
    } catch (e) {
      return fail(500, e instanceof Error ? e.message : "Error de configuración cron");
    }
  } else {
    const access = await authorizeRequest();
    if (!access.ok) return fail(access.status, access.error);
    supabase = await createUserClient();
  }

  try {
    const summary = await runAlertEvaluation(supabase, params);
    return NextResponse.json({ ok: true, ...summary }, { headers });
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "Error evaluando reglas de alerta");
  }
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  return handle(
    request,
    parseParams({
      mode: sp.get("mode"),
      timeframe: sp.get("timeframe"),
      symbol: sp.get("symbol"),
      dryRun: sp.get("dryRun"),
    }),
  );
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  return handle(request, parseParams(body));
}
