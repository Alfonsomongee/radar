"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import * as wealth from "@/lib/wealth/data";
import { buildPatch, EditError } from "@/lib/wealth/tx-edit";

const UUID = /^[0-9a-f-]{36}$/i;
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Corrects a movement through pf_update_transaction (reason required, old and new row in pf_audit_log). */
export async function updateMovement(form: FormData) {
  await requireUser();
  const id = s(form, "id");
  const back = (msg: string): never => redirect(`/patrimonio/movimiento/${UUID.test(id) ? id : ""}?msg=${encodeURIComponent(msg)}`);
  if (!UUID.test(id)) back("Movimiento no válido");
  const tx = (await wealth.transactions()).find((t) => t.id === id);
  if (!tx) back("No encuentro ese movimiento");
  let patch: Record<string, string | null> = {};
  try {
    patch = buildPatch(tx as NonNullable<typeof tx>, {
      date: s(form, "date"),
      quantity: s(form, "quantity"),
      price: s(form, "price"),
      counter: s(form, "counter"),
      fee: s(form, "fee"),
      notes: s(form, "notes"),
      reason: s(form, "reason"),
    });
  } catch (e) {
    if (e instanceof EditError) back(e.message);
    throw e;
  }
  const supabase = await createClient();
  const r = await supabase.rpc("pf_update_transaction", { p_id: id, p_patch: patch, p_reason: s(form, "reason").trim() });
  if (r.error) back(`No se pudo corregir: ${r.error.message}`);
  revalidatePath("/patrimonio", "layout");
  back(`Corregido (${Object.keys(patch).join(", ")}). Pulsa «Recalcular histórico» en /patrimonio para rehacer la curva.`);
}

/** Deletes a movement through pf_delete_transaction (reason required; the deleted row stays in pf_audit_log). */
export async function deleteMovement(form: FormData) {
  await requireUser();
  const id = s(form, "id");
  const instrument = s(form, "instrument_id");
  const back = (msg: string): never => redirect(`/patrimonio/movimiento/${UUID.test(id) ? id : ""}?msg=${encodeURIComponent(msg)}`);
  if (!UUID.test(id)) back("Movimiento no válido");
  const reason = s(form, "reason").trim();
  if (reason.length < 5) back("Escribe el motivo del borrado (mínimo 5 caracteres)");
  if (form.get("confirm") !== "on") back("Marca la casilla de confirmación para borrar");
  const supabase = await createClient();
  const r = await supabase.rpc("pf_delete_transaction", { p_id: id, p_reason: reason });
  if (r.error) {
    back(
      /foreign key|violates/i.test(r.error.message)
        ? "No se puede borrar: forma parte de un traspaso enlazado. Corrige o borra antes el otro lado del enlace."
        : `No se pudo borrar: ${r.error.message}`,
    );
  }
  revalidatePath("/patrimonio", "layout");
  const to = UUID.test(instrument) ? `/patrimonio/${instrument}` : "/patrimonio";
  redirect(`${to}?msg=${encodeURIComponent("Movimiento borrado (queda en el registro de auditoría). Pulsa «Recalcular histórico» en /patrimonio.")}`);
}
