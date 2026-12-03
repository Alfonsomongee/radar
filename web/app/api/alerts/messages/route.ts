import { type NextRequest, NextResponse } from "next/server";
import { listAlertMessages } from "@/lib/alerts/store";
import {
  ALERT_MESSAGE_STATUSES,
  ALERT_PROFILES,
  type AlertMessageStatus,
  type AlertProfile,
} from "@/lib/alerts/types";
import { authorizeRequest } from "@/lib/charts/api-auth";
import { createClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });

export async function GET(request: NextRequest) {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);

  const sp = request.nextUrl.searchParams;
  const statusRaw = sp.get("status") ?? "all";
  const profileRaw = sp.get("profile") ?? "all";
  const limitRaw = Number(sp.get("limit") ?? 50);

  const status: AlertMessageStatus | "all" =
    statusRaw === "all" || (ALERT_MESSAGE_STATUSES as readonly string[]).includes(statusRaw)
      ? (statusRaw as AlertMessageStatus | "all")
      : "all";

  const profile: AlertProfile | "all" =
    profileRaw === "all" || (ALERT_PROFILES as readonly string[]).includes(profileRaw)
      ? (profileRaw as AlertProfile | "all")
      : "all";

  try {
    const supabase = await createClient();
    const { messages, unreadCount } = await listAlertMessages(supabase, {
      status,
      profile,
      limit: Number.isFinite(limitRaw) ? limitRaw : 50,
    });
    return NextResponse.json({ ok: true, messages, unreadCount }, { headers });
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "No se pudieron cargar las alertas");
  }
}

export async function POST(request: NextRequest) {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);

  try {
    const body = (await request.json().catch(() => null)) as { action?: string } | null;
    if (body?.action !== "mark_all_read") {
      return fail(400, "Acción no soportada");
    }
    const supabase = await createClient();
    const { error } = await supabase.from("alert_messages").update({ status: "read" }).eq("status", "unread");
    if (error) return fail(500, error.message);
    return NextResponse.json({ ok: true }, { headers });
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "No se pudieron actualizar las alertas");
  }
}
