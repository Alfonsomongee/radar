// Quick-entry forms -> ledger rows (docs/PORTFOLIO.md §13). Pure: validation and row building only;
// the Server Action inserts the result. Amounts are decimal strings; comma decimals are accepted.
import { balances } from "./ledger";
import { D, type Dec, str, ZERO } from "./money";
import { switchKindError } from "./tax-rules";
import type { Instrument, Tx, TxType } from "./types";

export const MOVEMENT_KINDS = ["nomina", "aportacion_fondo", "compra", "venta", "traspaso_fondos", "envio_cripto", "ajuste"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_LABEL: Record<MovementKind, string> = {
  nomina: "Nómina → cuenta",
  aportacion_fondo: "Aportación a fondo",
  compra: "Compra",
  venta: "Venta",
  traspaso_fondos: "Traspaso entre fondos",
  envio_cripto: "Envío entre cuentas cripto",
  ajuste: "Ajuste de saldo",
};

export type NewTx = Omit<Tx, "created_at" | "price" | "price_ccy" | "fx_eur" | "value_source" | "review_reason" | "adjust_reason" | "notes"> & {
  price: string | null;
  price_ccy: string | null;
  fx_eur: string | null;
  value_source: string | null;
  review_reason: string | null;
  adjust_reason: string | null;
  notes: string | null;
  created_by: string | null;
};
export type NewLink = { kind: "own_transfer" | "fund_switch"; out_tx: string; in_tx: string; quantity_out: string; quantity_in: string; status: "confirmed"; matched_by: "manual" };
export type Built = { txs: NewTx[]; links: NewLink[]; duplicateOf: string | null };

export type Ctx = {
  instruments: Instrument[];
  existing: Tx[];
  today: string; // YYYY-MM-DD
  newId: () => string;
  user: string;
};

export class MovementError extends Error {}

/** Parses a positive decimal ("1.234,56" is NOT accepted: use 1234,56 or 1234.56). */
export function amount(raw: string | undefined, label: string, opts: { allowZero?: boolean; negative?: boolean } = {}): Dec {
  const s = (raw ?? "").trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new MovementError(`${label}: número no válido`);
  const v = D(s);
  if (!opts.negative && v.isNegative()) throw new MovementError(`${label}: no puede ser negativo`);
  if (!opts.allowZero && v.isZero()) throw new MovementError(`${label}: no puede ser cero`);
  return v;
}

function when(date: string | undefined, today: string): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new MovementError("Fecha no válida");
  if (date > today) throw new MovementError("La fecha no puede ser futura");
  return `${date}T12:00:00Z`;
}

const eurId = (ins: Instrument[]) => {
  const e = ins.find((i) => i.kind === "efectivo" && i.ticker === "EUR");
  if (!e) throw new MovementError("Falta el instrumento EUR");
  return e.id;
};

function base(c: Ctx, type: TxType, account_id: string, at: string, instrument_id: string, quantity: Dec): NewTx {
  const id = c.newId();
  return {
    id, account_id, type, occurred_at: at, occurred_tz: "Europe/Madrid", instrument_id, quantity: str(quantity), price: null, price_ccy: null,
    counter_instrument_id: null, counter_quantity: null, fee: "0", fee_instrument_id: null, withholding_eur: "0", fx_eur: null, value_eur: null,
    value_source: null, source: "manual", source_id: id, status: "ok", review_reason: null, adjust_reason: null, notes: null, created_by: c.user,
  };
}

const sameDay = (a: string, b: string) => a.slice(0, 10) === b.slice(0, 10);

/** A movement of the same account, instrument, quantity and day already exists. */
export function findDuplicate(existing: Tx[], t: Pick<NewTx, "account_id" | "instrument_id" | "quantity" | "occurred_at" | "type">): string | null {
  const hit = existing.find((e) => e.account_id === t.account_id && e.instrument_id === t.instrument_id && e.type === t.type && D(e.quantity).eq(D(t.quantity)) && sameDay(e.occurred_at, t.occurred_at));
  return hit?.id ?? null;
}

export function build(kind: MovementKind, f: Record<string, string>, c: Ctx): Built {
  const eur = eurId(c.instruments);
  const byId = new Map(c.instruments.map((i) => [i.id, i]));
  const need = (k: string) => {
    const v = (f[k] ?? "").trim();
    if (!v) throw new MovementError(`Falta ${k}`);
    return v;
  };
  const at = when(f.date, c.today);
  const account = need("account_id");
  const txs: NewTx[] = [];
  const links: NewLink[] = [];

  switch (kind) {
    case "nomina": {
      txs.push({ ...base(c, "nomina_entrada", account, at, eur, amount(f.amount, "Importe")), notes: f.notes?.trim() || null });
      break;
    }
    case "aportacion_fondo": {
      const fund = byId.get(need("instrument_id"));
      if (!fund || fund.kind !== "fondo") throw new MovementError("Elige un fondo");
      const total = amount(f.amount, "Importe");
      const units = amount(f.units, "Participaciones");
      txs.push(base(c, "aportacion", account, at, eur, total));
      txs.push({ ...base(c, "compra", account, at, fund.id, units), counter_instrument_id: eur, counter_quantity: str(total.neg()), price: str(total.div(units)), price_ccy: "EUR", value_eur: str(total), value_source: "estimado" });
      break;
    }
    case "compra":
    case "venta": {
      const ins = byId.get(need("instrument_id"));
      if (!ins || ins.kind === "efectivo") throw new MovementError("Elige un activo");
      const q = amount(f.quantity, "Cantidad");
      const total = amount(f.total, "Importe (EUR, sin comisión)");
      const fee = amount(f.fee || "0", "Comisión", { allowZero: true });
      const buy = kind === "compra";
      // "New money": the cash that pays the purchase (amount + fee) enters the account the same day, so it nets to 0.
      if (buy && f.fund_cash === "on") txs.push(base(c, "aportacion", account, at, eur, total.plus(fee)));
      txs.push({
        ...base(c, buy ? "compra" : "venta", account, at, ins.id, buy ? q : q.neg()),
        counter_instrument_id: eur, counter_quantity: str(buy ? total.neg() : total), fee: str(fee), fee_instrument_id: fee.isZero() ? null : eur,
        price: str(total.div(q)), price_ccy: "EUR", value_eur: str(total), value_source: "trade",
      });
      break;
    }
    case "traspaso_fondos": {
      const from = byId.get(need("from_instrument_id"));
      const to = byId.get(need("to_instrument_id"));
      if (!from || !to || from.id === to.id) throw new MovementError("Elige dos fondos distintos");
      const kindError = switchKindError(from, to); // art. 94 LIRPF: only fund -> fund, never ETFs
      if (kindError) throw new MovementError(kindError);
      const out = base(c, "traspaso_salida", account, at, from.id, amount(f.units_out, "Participaciones que salen").neg());
      const inn = base(c, "traspaso_entrada", account, at, to.id, amount(f.units_in, "Participaciones que entran"));
      txs.push(out, inn);
      links.push({ kind: "fund_switch", out_tx: out.id, in_tx: inn.id, quantity_out: str(D(out.quantity).abs()), quantity_in: inn.quantity, status: "confirmed", matched_by: "manual" });
      break;
    }
    case "envio_cripto": {
      const ins = byId.get(need("instrument_id"));
      if (!ins || ins.kind !== "cripto") throw new MovementError("Elige un activo cripto");
      const to = need("to_account_id");
      if (to === account) throw new MovementError("Origen y destino deben ser cuentas distintas");
      const sent = amount(f.quantity, "Cantidad enviada");
      const got = amount(f.quantity_received, "Cantidad recibida");
      if (got.gt(sent)) throw new MovementError("Lo recibido no puede superar lo enviado (la diferencia es la comisión de red)");
      const out = base(c, "envio", account, at, ins.id, sent.neg());
      const inn = base(c, "recepcion", to, at, ins.id, got);
      txs.push({ ...out, notes: f.txid?.trim() ? `txid ${f.txid.trim()}` : null }, inn);
      links.push({ kind: "own_transfer", out_tx: out.id, in_tx: inn.id, quantity_out: str(sent), quantity_in: str(got), status: "confirmed", matched_by: "manual" });
      break;
    }
    case "ajuste": {
      const ins = byId.get(need("instrument_id"));
      if (!ins) throw new MovementError("Elige un activo");
      const reason = (f.reason ?? "").trim();
      if (!reason) throw new MovementError("El ajuste necesita un motivo");
      const q = amount(f.quantity, "Cantidad (con signo)", { negative: true });
      const value = (f.value_eur ?? "").trim() ? amount(f.value_eur, "Valor en EUR") : null;
      txs.push({ ...base(c, "ajuste", account, at, ins.id, q), adjust_reason: reason, status: "revisar", review_reason: "ajuste manual", value_eur: value ? str(value) : null, value_source: value ? "manual" : null });
      break;
    }
  }

  // No negative balance unless it is an explicit adjustment.
  if (kind !== "ajuste") {
    const projected = balances([...c.existing, ...txs.map((t) => ({ ...t, created_at: `${c.today}T23:59:59Z` }) as Tx)]);
    for (const t of txs) {
      for (const [ins, delta] of [[t.instrument_id, D(t.quantity)], ...(t.counter_instrument_id ? [[t.counter_instrument_id, D(t.counter_quantity)] as const] : [])] as [string, Dec][]) {
        if (delta.gte(ZERO)) continue;
        if (byId.get(ins)?.kind === "efectivo") continue; // cash may start from an untracked source
        const bal = projected.find((b) => b.account_id === t.account_id && b.instrument_id === ins)?.quantity ?? ZERO;
        if (bal.isNegative()) throw new MovementError(`Saldo insuficiente de ${byId.get(ins)?.ticker ?? byId.get(ins)?.name} en la cuenta (quedaría ${str(bal)}). Registra antes la compra o un ajuste con motivo.`);
      }
    }
  }
  const first = txs.find((t) => t.type !== "aportacion") ?? txs[0];
  const duplicateOf = first ? findDuplicate(c.existing, first) : null;
  return { txs, links, duplicateOf };
}
