"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import * as data from "@/lib/data";
import { canRequest } from "@/lib/day-view";
import { createClient } from "@/lib/supabase/server";

function back(msg: string): never {
  redirect(`/dia?msg=${encodeURIComponent(msg.slice(0, 300))}`);
}

/**
 * «Calcular vista del día» (ADR-0016): stores a request, nothing else. The owner's Windows task
 * («Radar vista del dia», every 15 minutes) picks it up and computes eligibility, scores, funnel
 * and setup with the last close into `day_view`. At most one per UTC day (also enforced by a
 * unique index in Postgres). It never generates signals.
 */
export async function requestDayView() {
  const user = await requireUser();
  const check = canRequest(await data.dayViewRequests(5), new Date());
  if (!check.ok) back(check.reason);
  const supabase = await createClient();
  const ins = await supabase.from("day_view_requests").insert({ requested_by: user.email, status: "pending" });
  if (ins.error) back(ins.error.code === "23505" ? "Ya hay una vista pedida hoy: solo se permite una al día." : `No se pudo guardar la petición: ${ins.error.message}`);
  revalidatePath("/dia");
  back("Petición guardada: la tarea del PC la recoge en menos de 15 minutos y avisa por Telegram.");
}
