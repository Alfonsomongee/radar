"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { MANUAL_FUND_METRICS } from "@/lib/wealth/metrics/facts";

const UUID = /^[0-9a-f-]{36}$/i;

/** Monthly snapshot typed by hand from the fund's factsheet (OCF, P/E, P/B, top 10, NVIDIA weight). */
export async function saveFundSnapshot(form: FormData) {
  await requireUser();
  const id = String(form.get("instrument_id") ?? "");
  const date = String(form.get("date") ?? "");
  const back = (msg: string): never => redirect(`/patrimonio/${UUID.test(id) ? id : ""}?msg=${encodeURIComponent(msg)}`);
  if (!UUID.test(id)) back("Instrumento no válido");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) back("Falta la fecha de la ficha");
  const rows = [];
  for (const m of MANUAL_FUND_METRICS) {
    const raw = String(form.get(m) ?? "").trim().replace(",", ".");
    if (!raw) continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0 || (m.endsWith("_pct") && v > 100)) back(`Valor no válido en ${m}: ${raw}`);
    rows.push({ scope: id, metric: m, date, value: v, text_value: null, source: "manual (ficha del fondo)", fetched_at: new Date().toISOString() });
  }
  if (!rows.length) back("No has escrito ningún valor");
  const supabase = await createClient();
  const up = await supabase.from("pf_metrics").upsert(rows, { onConflict: "scope,metric,date" });
  if (up.error) back(/pf_metrics/.test(up.error.message) ? "Falta la tabla pf_metrics (migración 20261113161854_pf_metrics.sql sin aplicar)" : `No se pudo guardar: ${up.error.message}`);
  revalidatePath(`/patrimonio/${id}`);
  back(`Ficha guardada (${rows.length} valores a ${date})`);
}
