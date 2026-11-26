"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

/** settings read by the weekly pipeline: capital_eur (M1, M4) and rodaje_until (M2). */
export async function saveSettings(form: FormData) {
  await requireUser();
  const supabase = await createClient();
  const now = new Date().toISOString();
  const capital = String(form.get("capital_eur") ?? "").replace(",", ".").trim();
  const rodaje = String(form.get("rodaje_until") ?? "").trim();
  const upserts: { key: string; value: unknown; updated_at: string }[] = [];
  const deletes: string[] = [];
  if (capital) {
    const v = Number(capital);
    if (!Number.isFinite(v) || v <= 0) throw new Error("Capital no válido");
    upserts.push({ key: "capital_eur", value: v, updated_at: now });
  } else deletes.push("capital_eur");
  if (rodaje) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rodaje)) throw new Error("Fecha no válida");
    upserts.push({ key: "rodaje_until", value: rodaje, updated_at: now });
  } else deletes.push("rodaje_until");
  if (upserts.length) {
    const r = await supabase.from("settings").upsert(upserts);
    if (r.error) throw new Error(r.error.message);
  }
  if (deletes.length) {
    const r = await supabase.from("settings").delete().in("key", deletes);
    if (r.error) throw new Error(r.error.message);
  }
  revalidatePath("/", "layout");
  redirect("/ajustes?ok=1");
}
