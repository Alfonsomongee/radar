// FIFO lots, disposals and income derived from the ledger (docs/PORTFOLIO.md §6-§7). Pure and
// rebuilt from scratch on every call, so it can never diverge from the ledger.
//
//  - One pool per instrument ACROSS accounts: FIFO by ISIN for funds and global FIFO per asset
//    for crypto (a plain own transfer never touches the pool).
//  - A fund switch (traspaso) moves lots from the source to the destination keeping acquisition
//    date and cost, proportionally to the units received; it never produces a disposal.
//  - Cost of a purchase = cash paid + fee. Proceeds of a sale = cash received − fee.
//  - Crypto swaps (permuta) dispose of the leg that leaves and acquire the leg that arrives, both at
//    the transaction's EUR value. The fee reduces the proceeds (PROVISIONAL).
//  - Rewards/airdrops create a lot at their EUR value and an income record.
// Anything doubtful becomes an Issue; nothing is guessed silently.
import { D, type Dec, isDust, ZERO } from "./money";
import { isSwitchable } from "./tax-rules";
import type { Instrument, Tx, TransferLink } from "./types";

export type Lot = {
  id: string;
  instrumentId: string;
  acquiredAt: string; // ISO UTC
  qty: Dec;
  costEur: Dec;
  txId: string;
  origin: "compra" | "permuta" | "ingreso" | "ajuste" | "traspaso" | "recepcion" | "sin_valor";
  review: boolean;
};

export type Disposal = {
  txId: string;
  accountId: string;
  instrumentId: string;
  kind: Instrument["kind"];
  at: string;
  qty: Dec;
  proceedsEur: Dec;
  costEur: Dec;
  gainEur: Dec;
  acquiredAt: string;
  via: "venta" | "permuta" | "ajuste";
  /** Transaction that created the consumed lot (null when no lot covered the quantity), whether that lot is under review, and how it arose. */
  lotTxId: string | null;
  lotReview: boolean;
  lotOrigin: Lot["origin"] | null;
};

export type Income = {
  txId: string;
  at: string;
  instrumentId: string;
  type: "dividendo" | "interes" | "recompensa" | "staking" | "airdrop";
  grossEur: Dec;
  withholdingEur: Dec;
  netEur: Dec;
  needsClassification: boolean;
};

export type IssueCode =
  | "sin_lote"
  | "sin_valor"
  | "comision_no_valorable"
  | "traspaso_pendiente"
  | "traspaso_sin_enlace"
  | "traspaso_no_fondo"
  | "envio_sin_pareja"
  | "recepcion_sin_origen"
  | "ajuste"
  | "revisar";

export type Issue = { code: IssueCode; txId: string; instrumentId: string; message: string };

export type LotsResult = { open: Lot[]; disposals: Disposal[]; incomes: Income[]; inTransit: Lot[]; issues: Issue[] };

type Ctx = { ins: Map<string, Instrument>; links: Map<string, TransferLink>; linkedIn: Set<string> };

function sorted(txs: Tx[]): Tx[] {
  return [...txs].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

const isCash = (c: Ctx, id: string | null) => id !== null && c.ins.get(id)?.kind === "efectivo";

/** Fee of a transaction in EUR, or null when it cannot be valued. */
function feeEur(t: Tx, c: Ctx): Dec | null {
  const fee = D(t.fee);
  if (fee.isZero()) return ZERO;
  if (isCash(c, t.fee_instrument_id)) return fee;
  if (t.fee_instrument_id === t.instrument_id && t.value_eur !== null && !D(t.quantity).isZero()) {
    return fee.times(D(t.value_eur).div(D(t.quantity).abs()));
  }
  return null;
}

export function deriveLots(txs: Tx[], instruments: Instrument[], links: TransferLink[]): LotsResult {
  const c: Ctx = {
    ins: new Map(instruments.map((i) => [i.id, i])),
    links: new Map(links.map((l) => [l.out_tx, l])),
    linkedIn: new Set(links.filter((l) => l.in_tx && l.status === "confirmed").map((l) => l.in_tx as string)),
  };
  const pools = new Map<string, Lot[]>();
  const res: LotsResult = { open: [], disposals: [], incomes: [], inTransit: [], issues: [] };
  let seq = 0;
  const issue = (code: IssueCode, t: Tx, message: string) => res.issues.push({ code, txId: t.id, instrumentId: t.instrument_id, message });
  const pool = (id: string) => {
    let p = pools.get(id);
    if (!p) pools.set(id, (p = []));
    return p;
  };
  const addLot = (instrumentId: string, l: Omit<Lot, "id" | "instrumentId">) => {
    pool(instrumentId).push({ ...l, id: `L${++seq}`, instrumentId });
  };
  /** FIFO by acquisition date; returns the consumed parts and the quantity that no lot covered. */
  const consume = (instrumentId: string, qty: Dec) => {
    const p = pool(instrumentId).sort((a, b) => a.acquiredAt.localeCompare(b.acquiredAt) || a.id.localeCompare(b.id, undefined, { numeric: true }));
    const parts: { lot: Lot; qty: Dec; cost: Dec }[] = [];
    let left = qty;
    for (const lot of p) {
      if (left.lte(0)) break;
      if (lot.qty.lte(0)) continue;
      const take = Dec_min(lot.qty, left);
      const cost = lot.qty.isZero() ? ZERO : lot.costEur.times(take).div(lot.qty);
      parts.push({ lot, qty: take, cost });
      lot.qty = lot.qty.minus(take);
      lot.costEur = lot.costEur.minus(cost);
      left = left.minus(take);
    }
    pools.set(instrumentId, p.filter((l) => !isDust(l.qty)));
    return { parts, short: isDust(left) ? ZERO : left };
  };
  const dispose = (t: Tx, instrumentId: string, qty: Dec, proceeds: Dec, via: Disposal["via"]) => {
    const kind = c.ins.get(instrumentId)?.kind ?? "accion";
    const { parts, short } = consume(instrumentId, qty);
    const total = qty;
    for (const p of parts) {
      const share = via === "ajuste" ? p.cost : proceeds.times(p.qty).div(total); // an adjustment never creates a gain
      res.disposals.push({
        txId: t.id, accountId: t.account_id, instrumentId, kind, at: t.occurred_at, qty: p.qty,
        proceedsEur: share, costEur: p.cost, gainEur: share.minus(p.cost), acquiredAt: p.lot.acquiredAt, via,
        lotTxId: p.lot.txId, lotReview: p.lot.review, lotOrigin: p.lot.origin,
      });
    }
    if (short.gt(0)) {
      const share = via === "ajuste" ? ZERO : proceeds.times(short).div(total);
      res.disposals.push({
        txId: t.id, accountId: t.account_id, instrumentId, kind, at: t.occurred_at, qty: short,
        proceedsEur: share, costEur: ZERO, gainEur: share, acquiredAt: t.occurred_at, via,
        lotTxId: null, lotReview: true, lotOrigin: null,
      });
      issue("sin_lote", t, `Se transmiten ${short.toFixed()} unidades sin lote de adquisición: falta una compra o un traspaso anterior; el coste se toma como 0.`);
    }
  };
  /** Acquisition of the instrument-side leg. cost null => unknown value (flagged, cost 0). */
  const acquire = (t: Tx, instrumentId: string, qty: Dec, cost: Dec | null, origin: Lot["origin"], review = false) => {
    if (cost === null) {
      issue("sin_valor", t, "Falta el valor en EUR de la operación: el lote se crea con coste 0.");
      addLot(instrumentId, { acquiredAt: t.occurred_at, qty, costEur: ZERO, txId: t.id, origin: "sin_valor", review: true });
    } else {
      addLot(instrumentId, { acquiredAt: t.occurred_at, qty, costEur: cost, txId: t.id, origin, review: review || t.status === "revisar" });
    }
  };

  for (const t of sorted(txs)) {
    const q = D(t.quantity);
    const inst = c.ins.get(t.instrument_id);
    if (!inst || inst.kind === "efectivo") {
      // cash legs only matter for income and incidents
      if (t.type === "dividendo" || t.type === "interes") {
        const w = D(t.withholding_eur);
        res.incomes.push({ txId: t.id, at: t.occurred_at, instrumentId: t.instrument_id, type: t.type, grossEur: q.plus(w), withholdingEur: w, netEur: q, needsClassification: false });
      }
      if (t.status === "revisar") issue("revisar", t, t.review_reason ?? "Movimiento marcado para revisión.");
      continue;
    }
    const fee = feeEur(t, c);
    if (fee === null) issue("comision_no_valorable", t, "La comisión está en un activo que no se puede valorar en EUR: no se incluye en el coste.");
    const feeV = fee ?? ZERO;
    const counterCash = isCash(c, t.counter_instrument_id);
    switch (t.type) {
      case "compra": {
        const paid = counterCash && t.counter_quantity !== null ? D(t.counter_quantity).abs() : t.value_eur !== null ? D(t.value_eur) : null;
        acquire(t, t.instrument_id, q, paid === null ? null : paid.plus(feeV), "compra");
        break;
      }
      case "venta": {
        const got = counterCash && t.counter_quantity !== null ? D(t.counter_quantity) : t.value_eur !== null ? D(t.value_eur) : null;
        if (got === null) issue("sin_valor", t, "Falta el valor en EUR de la venta.");
        dispose(t, t.instrument_id, q.abs(), (got ?? ZERO).minus(feeV), "venta");
        break;
      }
      case "permuta": {
        // The instrument leg and the counter leg: whichever has a negative quantity leaves.
        const v = t.value_eur !== null ? D(t.value_eur) : null;
        if (v === null) issue("sin_valor", t, "Falta el valor en EUR de la permuta.");
        const out = q.isNegative() ? { id: t.instrument_id, qty: q.abs() } : { id: t.counter_instrument_id as string, qty: D(t.counter_quantity).abs() };
        const inn = q.isNegative() ? { id: t.counter_instrument_id as string, qty: D(t.counter_quantity).abs() } : { id: t.instrument_id, qty: q.abs() };
        if (c.ins.get(out.id)?.kind !== "efectivo") dispose(t, out.id, out.qty, (v ?? ZERO).minus(feeV), "permuta");
        if (c.ins.get(inn.id)?.kind !== "efectivo") acquire(t, inn.id, inn.qty, v, "permuta");
        break;
      }
      case "recompensa":
      case "staking":
      case "airdrop": {
        const v = t.value_eur !== null ? D(t.value_eur) : null;
        acquire(t, t.instrument_id, q, v, "ingreso");
        res.incomes.push({ txId: t.id, at: t.occurred_at, instrumentId: t.instrument_id, type: t.type, grossEur: v ?? ZERO, withholdingEur: ZERO, netEur: v ?? ZERO, needsClassification: true });
        break;
      }
      case "traspaso_salida": {
        const link = c.links.get(t.id);
        const { parts, short } = consume(t.instrument_id, q.abs());
        if (!isSwitchable(inst.kind)) {
          // Only funds can be switched (art. 94 LIRPF). Never grant tax deferral to an ETF/share/crypto:
          // the lots wait in transit and the incident says to record a sale + a purchase instead.
          for (const p of parts) res.inTransit.push({ ...p.lot, qty: p.qty, costEur: p.cost });
          issue("traspaso_no_fondo", t, `${inst.ticker ?? inst.name} no es un fondo: un traspaso con diferimiento solo existe entre fondos. Corrígelo como venta + compra; mientras tanto el coste queda en tránsito, sin tributar.`);
          break;
        }
        if (short.gt(0)) issue("sin_lote", t, `Se traspasan ${short.toFixed()} participaciones sin lote de origen.`);
        const dest = link?.status === "confirmed" && link.in_tx ? txs.find((x) => x.id === link.in_tx) : undefined;
        if (!dest) {
          // Not confirmed: the lots wait "in transit" (no disposal, no destination lot).
          for (const p of parts) res.inTransit.push({ ...p.lot, qty: p.qty, costEur: p.cost });
          issue(link ? "traspaso_pendiente" : "traspaso_sin_enlace", t, link ? "Traspaso por confirmar: el coste y las fechas siguen en tránsito, sin tributar." : "Traspaso sin enlace: confirma el fondo de destino.");
          break;
        }
        const qin = D(dest.quantity);
        const total = parts.reduce((s, p) => s.plus(p.qty), ZERO);
        for (const p of parts) {
          addLot(dest.instrument_id, { acquiredAt: p.lot.acquiredAt, qty: total.isZero() ? ZERO : qin.times(p.qty).div(total), costEur: p.cost, txId: dest.id, origin: "traspaso", review: p.lot.review });
        }
        break;
      }
      case "traspaso_entrada": {
        if (!isSwitchable(inst.kind)) {
          issue("traspaso_no_fondo", t, `${inst.ticker ?? inst.name} no es un fondo: un traspaso con diferimiento solo existe entre fondos. Corrígelo como venta + compra.`);
        }
        if (c.linkedIn.has(t.id)) break; // created from the source lots
        issue("traspaso_sin_enlace", t, "Entrada de traspaso sin salida enlazada: se crea un lote con el valor de la operación.");
        acquire(t, t.instrument_id, q, t.value_eur !== null ? D(t.value_eur) : counterCash && t.counter_quantity !== null ? D(t.counter_quantity).abs() : null, "traspaso", true);
        break;
      }
      case "envio": {
        const link = c.links.get(t.id);
        if (!link || link.status === "unmatched") issue("envio_sin_pareja", t, "Salida a wallet propia sin conciliar: la cantidad sigue en el pool de lotes.");
        break;
      }
      case "recepcion": {
        if (c.linkedIn.has(t.id) || [...c.links.values()].some((l) => l.in_tx === t.id)) break;
        issue("recepcion_sin_origen", t, "Recepción sin envío enlazado: se crea un lote con su valor en EUR.");
        acquire(t, t.instrument_id, q, t.value_eur !== null ? D(t.value_eur) : null, "recepcion");
        break;
      }
      case "ajuste": {
        issue("ajuste", t, `Ajuste: ${t.adjust_reason ?? ""}`.trim());
        if (q.gt(0)) acquire(t, t.instrument_id, q, t.value_eur !== null ? D(t.value_eur) : ZERO, "ajuste");
        else dispose(t, t.instrument_id, q.abs(), ZERO, "ajuste");
        break;
      }
      default:
        break; // comision, retencion, aportacion, retirada, nomina_entrada, dividendo, interes: cash only
    }
    if (t.status === "revisar" && t.type !== "ajuste") issue("revisar", t, t.review_reason ?? "Movimiento marcado para revisión.");
  }
  res.open = [...pools.values()].flat().filter((l) => !isDust(l.qty));
  return res;
}

function Dec_min(a: Dec, b: Dec): Dec {
  return a.lt(b) ? a : b;
}

/** Latent gain per instrument: market value minus the cost of the open lots (EUR). */
export function costBasisByInstrument(open: Lot[]): Map<string, { qty: Dec; costEur: Dec }> {
  const m = new Map<string, { qty: Dec; costEur: Dec }>();
  for (const l of open) {
    const cur = m.get(l.instrumentId) ?? { qty: ZERO, costEur: ZERO };
    m.set(l.instrumentId, { qty: cur.qty.plus(l.qty), costEur: cur.costEur.plus(l.costEur) });
  }
  return m;
}
