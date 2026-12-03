import { type NextRequest, NextResponse } from "next/server";
import { snoozeRuleFromMessage, updateAlertMessageStatus } from "@/lib/alerts/store";
import { ALERT_MESSAGE_STATUSES, type AlertMessageStatus } from "@/lib/alerts/types";
import { authorizeRequest } from "@/lib/charts/api-auth";
import { createClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);

  const { id } = await context.params;
  if (!UUID_RE.test(id)) return fail(400, "Identificador de mensaje no válido");

  const body = (await request.json().catch(() => null)) as { action?: string; hours?: number; status?: string } | null;
  if (!body) return fail(400, "Cuerpo JSON requerido");

  try {
    const supabase = await createClient();
    if (body.action === "snooze_rule") {
      const hours = typeof body.hours === "number" && Number.isFinite(body.hours) && body.hours >= 1 && body.hours <= 168 ? body.hours : 24;
      const result = await snoozeRuleFromMessage(supabase, id, hours);
      return NextResponse.json({ ok: true, ...result }, { headers });
    }
    if (typeof body.status === "string" && (ALERT_MESSAGE_STATUSES as readonly string[]).includes(body.status)) {
      const message = await updateAlertMessageStatus(supabase, id, body.status as AlertMessageStatus);
      return NextResponse.json({ ok: true, message }, { headers });
    }
    return fail(400, "Estado o acción no válidos");
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "No se pudo actualizar el mensaje");
  }
}
