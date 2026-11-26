"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { summarize } from "@/lib/portfolio";
import { parseInvalidators } from "@/lib/theses";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f-]{36}$/i;

function pos(form: FormData, k: string, allowZero = false): number {
  const v = Number(String(form.get(k) ?? "").replace(",", "."));
  if (!Number.isFinite(v) || v < 0 || (!allowZero && v === 0)) throw new Error(`Valor no válido: ${k}`);
  return v;
}

function done(): never {
  revalidatePath("/cartera");
  revalidatePath("/");
  redirect("/cartera");
}

/** Registers a fill. Without position_id it opens a new position (symbol, optional signal). */
export async function addFill(form: FormData) {
  await requireUser();
  const supabase = await createClient();
  const side = String(form.get("side"));
  if (side !== "buy" && side !== "sell") throw new Error("Lado no válido");
  const day = String(form.get("date") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Fecha no válida");
  let positionId = String(form.get("position_id") ?? "");
  if (!positionId) {
    const symbol = String(form.get("symbol") ?? "").trim().toUpperCase();
    if (!/^[A-Z.\-]{1,10}$/.test(symbol)) throw new Error("Ticker no válido");
    if (side !== "buy") throw new Error("Una posición nueva empieza con una compra");
    const signalId = String(form.get("signal_id") ?? "");
    const stop = String(form.get("stop") ?? "").trim();
    const r = await supabase
      .from("positions")
      .insert({
        symbol,
        opened_at: day,
        signal_id: UUID.test(signalId) ? signalId : null,
        stop_current: stop ? pos(form, "stop") : null,
        notes: String(form.get("notes") ?? "").trim() || null,
      })
      .select("id")
      .single();
    if (r.error) throw new Error(r.error.message);
    positionId = r.data.id as string;
  } else if (!UUID.test(positionId)) {
    throw new Error("Posición no válida");
  }
  const ins = await supabase.from("fills").insert({
    position_id: positionId,
    ts: `${day}T20:00:00Z`,
    side,
    qty: pos(form, "qty"),
    price: pos(form, "price"),
    fees: pos(form, "fees", true),
    eurusd: pos(form, "eurusd"),
  });
  if (ins.error) throw new Error(ins.error.message);
  await syncStatus(positionId);
  // Decision journal (P6): only when a reason was written.
  const thesis = String(form.get("j_thesis") ?? "").trim().slice(0, 4000);
  const sellIf = String(form.get("j_sell_if") ?? "").trim().slice(0, 2000);
  if (thesis || sellIf) {
    const pos0 = await supabase.from("positions").select("symbol").eq("id", positionId).single();
    const h = Number(form.get("j_horizon"));
    const j = await supabase.from("decision_journal").insert({
      decided_at: day,
      scope: "radar",
      action: side === "buy" ? "compra" : "venta",
      symbol: (pos0.data?.symbol as string | undefined) ?? "",
      position_id: positionId,
      price: pos(form, "price"),
      currency: "USD",
      thesis,
      sell_if: sellIf,
      horizon_months: Number.isInteger(h) && h >= 1 && h <= 360 ? h : null,
    });
    if (j.error) throw new Error(j.error.message);
    revalidatePath("/patrimonio/diario");
  }
  done();
}

export async function updateStop(form: FormData) {
  await requireUser();
  const id = String(form.get("position_id") ?? "");
  if (!UUID.test(id)) throw new Error("Posición no válida");
  const supabase = await createClient();
  const r = await supabase.from("positions").update({ stop_current: pos(form, "stop") }).eq("id", id);
  if (r.error) throw new Error(r.error.message);
  done();
}

export async function deleteFill(form: FormData) {
  await requireUser();
  const id = String(form.get("fill_id") ?? "");
  const positionId = String(form.get("position_id") ?? "");
  if (!UUID.test(id) || !UUID.test(positionId)) throw new Error("Ejecución no válida");
  const supabase = await createClient();
  const r = await supabase.from("fills").delete().eq("id", id);
  if (r.error) throw new Error(r.error.message);
  await syncStatus(positionId);
  done();
}

/** Saves (or replaces) the thesis and the invalidators of a position. */
export async function saveThesis(form: FormData) {
  await requireUser();
  const id = String(form.get("position_id") ?? "");
  if (!UUID.test(id)) throw new Error("Posición no válida");
  const thesis = String(form.get("thesis") ?? "").trim().slice(0, 4000);
  const supabase = await createClient();
  const r = await supabase
    .from("theses")
    .upsert({ position_id: id, thesis, invalidators: parseInvalidators(String(form.get("invalidators") ?? "")), updated_at: new Date().toISOString() });
  if (r.error) throw new Error(r.error.message);
  done();
}

/** open while shares remain; a position left without fills is removed. */
async function syncStatus(positionId: string) {
  const supabase = await createClient();
  const f = await supabase.from("fills").select("side,qty,price,fees,eurusd").eq("position_id", positionId).order("ts").order("created_at");
  if (f.error) throw new Error(f.error.message);
  if (!f.data.length) {
    await supabase.from("positions").delete().eq("id", positionId);
    return;
  }
  const s = summarize(f.data as Parameters<typeof summarize>[0]);
  await supabase.from("positions").update({ status: s.shares > 0 ? "open" : "closed" }).eq("id", positionId);
}
