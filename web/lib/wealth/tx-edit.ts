// Correction of a recorded movement from the web. The ledger is only changed through the SQL functions
// pf_update_transaction / pf_delete_transaction, which require a reason and leave the old and new row in
// pf_audit_log. This builds and validates the patch. Pure.
import Decimal from "decimal.js";
import type { Tx } from "./types";

export type EditForm = { date: string; quantity: string; price: string; counter: string; fee: string; notes: string; reason: string };
export class EditError extends Error {}

const parse = (raw: string, field: string, allowEmpty: boolean): Decimal | null => {
  const s = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!s) {
    if (allowEmpty) return null;
    throw new EditError(`Falta ${field}`);
  }
  let d: Decimal;
  try {
    d = new Decimal(s);
  } catch {
    throw new EditError(`${field} no es un número: ${raw}`);
  }
  if (!d.isFinite() || d.isNegative()) throw new EditError(`${field} debe ser un número positivo`);
  return d;
};

/** Signed value with the sign of the original (the form shows absolute amounts). */
const withSign = (abs: Decimal, original: string | null) => (original && new Decimal(original).isNegative() ? abs.negated() : abs);

/**
 * Patch with only the fields that change. Throws EditError on invalid input. Keeps the time of day of the
 * original movement when only the date changes.
 */
export function buildPatch(tx: Tx, f: EditForm): Record<string, string | null> {
  if (f.reason.trim().length < 5) throw new EditError("Escribe el motivo de la corrección (mínimo 5 caracteres): queda en el registro de auditoría");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) throw new EditError("Fecha no válida");
  const patch: Record<string, string | null> = {};
  const day = tx.occurred_at.slice(0, 10);
  if (f.date !== day) patch.occurred_at = `${f.date}${tx.occurred_at.slice(10)}`;

  const q = parse(f.quantity, "la cantidad", false) as Decimal;
  if (q.isZero() && tx.type !== "ajuste") throw new EditError("La cantidad no puede ser 0");
  const qs = withSign(q, tx.quantity);
  if (!qs.eq(new Decimal(tx.quantity))) patch.quantity = qs.toFixed();

  const p = parse(f.price, "el precio", true);
  const pOld = tx.price === null ? null : new Decimal(tx.price);
  if ((p === null) !== (pOld === null) || (p && pOld && !p.eq(pOld))) patch.price = p ? p.toFixed() : null;

  if (tx.counter_quantity !== null) {
    const c = parse(f.counter, "el importe de contrapartida", false) as Decimal;
    const cs = withSign(c, tx.counter_quantity);
    if (!cs.eq(new Decimal(tx.counter_quantity))) patch.counter_quantity = cs.toFixed();
  }

  const fee = parse(f.fee, "la comisión", true) ?? new Decimal(0);
  if (!fee.eq(new Decimal(tx.fee))) patch.fee = fee.toFixed();

  const notes = f.notes.trim() || null;
  if (notes !== (tx.notes ?? null)) patch.notes = notes;
  if (Object.keys(patch).length === 0) throw new EditError("No has cambiado nada");
  return patch;
}
