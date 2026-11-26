"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ACTIONS, OUTCOMES, REVIEW_MONTHS } from "@/lib/journal";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f-]{36}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);
const optNum = (f: FormData, k: string): number | null => {
  const raw = String(f.get(k) ?? "").trim().replace(",", ".");
  if (!raw) return null;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0) throw new Error(`Valor no válido: ${k}`);
  return v;
};
const optInt = (f: FormData, k: string, lo: number, hi: number): number | null => {
  const v = optNum(f, k);
  if (v === null) return null;
  if (!Number.isInteger(v) || v < lo || v > hi) throw new Error(`Valor no válido: ${k}`);
  return v;
};

function done(): never {
  revalidatePath("/patrimonio/diario");
  redirect("/patrimonio/diario");
}

export async function saveEntry(form: FormData) {
  await requireUser();
  const decided = text(form, "decided_at", 10);
  const action = text(form, "action", 10);
  const scope = text(form, "scope", 12);
  const symbol = text(form, "symbol", 40);
  if (!DAY.test(decided)) throw new Error("Fecha no válida");
  if (!(ACTIONS as readonly string[]).includes(action)) throw new Error("Acción no válida");
  if (scope !== "radar" && scope !== "patrimonio") throw new Error("Ámbito no válido");
  if (!symbol) throw new Error("Falta el activo");
  const instrument = text(form, "instrument_id", 36);
  const supabase = await createClient();
  const r = await supabase.from("decision_journal").insert({
    decided_at: decided,
    scope,
    action,
    symbol,
    instrument_id: UUID.test(instrument) ? instrument : null,
    price: optNum(form, "price"),
    currency: text(form, "currency", 3) || null,
    thesis: text(form, "thesis", 4000),
    sell_if: text(form, "sell_if", 2000),
    horizon_months: optInt(form, "horizon_months", 1, 360),
    confidence: optInt(form, "confidence", 1, 5),
  });
  if (r.error) throw new Error(r.error.message);
  done();
}

export async function saveReview(form: FormData) {
  await requireUser();
  const id = text(form, "journal_id", 36);
  const months = Number(form.get("due_months"));
  const outcome = text(form, "outcome", 12);
  if (!UUID.test(id)) throw new Error("Entrada no válida");
  if (!(REVIEW_MONTHS as readonly number[]).includes(months)) throw new Error("Revisión no válida");
  if (!(OUTCOMES as readonly string[]).includes(outcome)) throw new Error("Resultado no válido");
  const supabase = await createClient();
  const r = await supabase.from("decision_reviews").upsert(
    { journal_id: id, due_months: months, reviewed_at: new Date().toISOString().slice(0, 10), outcome, price: optNum(form, "price"), note: text(form, "note", 2000) },
    { onConflict: "journal_id,due_months" },
  );
  if (r.error) throw new Error(r.error.message);
  done();
}

export async function deleteEntry(form: FormData) {
  await requireUser();
  const id = text(form, "journal_id", 36);
  if (!UUID.test(id)) throw new Error("Entrada no válida");
  const supabase = await createClient();
  const r = await supabase.from("decision_journal").delete().eq("id", id);
  if (r.error) throw new Error(r.error.message);
  done();
}
