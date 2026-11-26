// Balances derived from the ledger (docs/PORTFOLIO.md §5.2). Nothing is stored or editable:
//   balance(account, instrument) = Σ quantity (instrument_id) + Σ counter_quantity (counter_instrument_id)
//                                  − Σ fee (fee_instrument_id)
// `counter_quantity` is what the platform charged BEFORE the fee; the fee is always on top.
import { D, type Dec, isDust, ZERO } from "./money";
import type { Tx } from "./types";

export type Balance = { account_id: string; instrument_id: string; quantity: Dec };

const key = (a: string, i: string) => `${a}|${i}`;

export function balances(txs: Tx[], asOf?: string): Balance[] {
  const m = new Map<string, Balance>();
  const add = (a: string, i: string, q: Dec) => {
    const k = key(a, i);
    const cur = m.get(k) ?? { account_id: a, instrument_id: i, quantity: ZERO };
    cur.quantity = cur.quantity.plus(q);
    m.set(k, cur);
  };
  for (const t of txs) {
    if (asOf && t.occurred_at > asOf) continue;
    add(t.account_id, t.instrument_id, D(t.quantity));
    if (t.counter_instrument_id && t.counter_quantity !== null) add(t.account_id, t.counter_instrument_id, D(t.counter_quantity));
    if (t.fee_instrument_id && D(t.fee).gt(0)) add(t.account_id, t.fee_instrument_id, D(t.fee).neg());
  }
  return [...m.values()].filter((b) => !isDust(b.quantity));
}

/** Total quantity per instrument across all accounts. */
export function holdings(txs: Tx[], asOf?: string): Map<string, Dec> {
  const out = new Map<string, Dec>();
  for (const b of balances(txs, asOf)) out.set(b.instrument_id, (out.get(b.instrument_id) ?? ZERO).plus(b.quantity));
  for (const [k, v] of out) if (isDust(v)) out.delete(k);
  return out;
}

/**
 * Date (YYYY-MM-DD) on which each instrument's total holding (all accounts) last reached zero, for instruments that
 * are CLOSED now. An instrument that is held today, or was never held, has no entry. Used to end sell episodes.
 */
export function closeDates(txs: Tx[]): Map<string, string> {
  const total = new Map<string, Dec>();
  const closed = new Map<string, string>();
  const order = [...txs].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.created_at.localeCompare(b.created_at));
  for (const t of order) {
    const moves: [string, Dec][] = [[t.instrument_id, D(t.quantity)]];
    if (t.counter_instrument_id && t.counter_quantity !== null) moves.push([t.counter_instrument_id, D(t.counter_quantity)]);
    if (t.fee_instrument_id && D(t.fee).gt(0)) moves.push([t.fee_instrument_id, D(t.fee).neg()]);
    for (const [id, q] of moves) {
      const before = total.get(id) ?? ZERO;
      const after = before.plus(q);
      total.set(id, after);
      if (!isDust(before) && before.gt(0) && !(after.gt(0) && !isDust(after))) closed.set(id, t.occurred_at.slice(0, 10));
      else if (after.gt(0) && !isDust(after)) closed.delete(id);
    }
  }
  return closed;
}

/** Net external flow in EUR (aportacion + nomina_entrada − retirada), the performance flows. */
export function externalFlowsEur(txs: Tx[]): { at: string; eur: Dec }[] {
  return txs
    .filter((t) => t.type === "aportacion" || t.type === "nomina_entrada" || t.type === "retirada")
    .map((t) => ({ at: t.occurred_at, eur: D(t.quantity) }))
    .sort((a, b) => a.at.localeCompare(b.at));
}
