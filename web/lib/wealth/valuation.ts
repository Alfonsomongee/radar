// Valuation in EUR (docs/PORTFOLIO.md §8). Pure: prices and FX are passed in.
// fx_daily.eurusd is USD per EUR, so a USD price becomes EUR by dividing by it.
import { balances } from "./ledger";
import type { Lot } from "./lots";
import { costBasisByInstrument } from "./lots";
import { D, type Dec, ZERO } from "./money";
import type { Account, Instrument, PricePoint, Tx } from "./types";

export type LatestPrice = { price: Dec; currency: string; date: string; stale: boolean };

/** Latest price per instrument from a list of price points (any order). */
export function latestPrices(points: PricePoint[]): Map<string, LatestPrice> {
  const m = new Map<string, LatestPrice>();
  for (const p of points) {
    const cur = m.get(p.instrument_id);
    if (!cur || p.date > cur.date) m.set(p.instrument_id, { price: D(p.price), currency: p.currency, date: p.date, stale: p.is_stale });
  }
  return m;
}

/** Price of one unit in EUR, or null if unknown. Cash is worth 1. */
export function unitPriceEur(ins: Instrument, prices: Map<string, LatestPrice>, eurusd: Dec | null): Dec | null {
  if (ins.kind === "efectivo") return D(1);
  const p = prices.get(ins.id);
  if (!p) return null;
  if (p.currency === "EUR") return p.price;
  if (p.currency === "USD") return eurusd && eurusd.gt(0) ? p.price.div(eurusd) : null;
  return null;
}

export type Position = {
  instrument: Instrument;
  quantity: Dec;
  priceEur: Dec | null;
  priceDate: string | null;
  stale: boolean;
  valueEur: Dec | null;
  costEur: Dec | null;
  latentEur: Dec | null;
};

export type Valuation = {
  positions: Position[];
  byAccount: { account: Account; valueEur: Dec }[];
  byBucket: Map<string, Dec>;
  byKind: Map<string, Dec>;
  byCurrency: Map<string, Dec>;
  totalEur: Dec;
  unpriced: Instrument[];
};

export function valuate(
  txs: Tx[],
  instruments: Instrument[],
  accounts: Account[],
  open: Lot[],
  prices: Map<string, LatestPrice>,
  eurusd: Dec | null,
): Valuation {
  const ins = new Map(instruments.map((i) => [i.id, i]));
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const cost = costBasisByInstrument(open);
  const bal = balances(txs);
  const qty = new Map<string, Dec>();
  const accVal = new Map<string, Dec>();
  const byBucket = new Map<string, Dec>();
  const byKind = new Map<string, Dec>();
  const byCurrency = new Map<string, Dec>();
  const unpriced = new Set<Instrument>();
  const addTo = (m: Map<string, Dec>, k: string, v: Dec) => m.set(k, (m.get(k) ?? ZERO).plus(v));
  let total = ZERO;
  for (const b of bal) {
    const i = ins.get(b.instrument_id);
    const a = acc.get(b.account_id);
    if (!i || !a) continue;
    qty.set(i.id, (qty.get(i.id) ?? ZERO).plus(b.quantity));
    const pe = unitPriceEur(i, prices, eurusd);
    if (pe === null) {
      unpriced.add(i);
      continue;
    }
    const v = b.quantity.times(pe);
    total = total.plus(v);
    addTo(accVal, a.id, v);
    addTo(byBucket, a.bucket, v);
    addTo(byKind, i.kind, v);
    addTo(byCurrency, i.currency, v);
  }
  const positions: Position[] = [...qty.entries()].map(([id, q]) => {
    const i = ins.get(id) as Instrument;
    const pe = unitPriceEur(i, prices, eurusd);
    const value = pe === null ? null : q.times(pe);
    const basis = i.kind === "efectivo" ? null : (cost.get(id)?.costEur ?? null);
    const lp = prices.get(id);
    return {
      instrument: i, quantity: q, priceEur: pe, priceDate: i.kind === "efectivo" ? null : (lp?.date ?? null), stale: lp?.stale ?? false,
      valueEur: value, costEur: basis, latentEur: value !== null && basis !== null ? value.minus(basis) : null,
    };
  });
  positions.sort((x, y) => (y.valueEur ?? ZERO).comparedTo(x.valueEur ?? ZERO));
  return {
    positions,
    byAccount: accounts.map((a) => ({ account: a, valueEur: accVal.get(a.id) ?? ZERO })).filter((x) => !x.valueEur.isZero()),
    byBucket, byKind, byCurrency, totalEur: total, unpriced: [...unpriced],
  };
}
