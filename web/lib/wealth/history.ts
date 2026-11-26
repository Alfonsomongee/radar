// Historical value curve (docs/PORTFOLIO.md §5.5, §8). Pure: it rebuilds the whole `pf_snapshots`
// table from the ledger and the price history, so a rebuild is idempotent and the table can never
// diverge from the ledger. Granularity: one point per week (Fridays) plus the last day.
//
// For each date the holdings are derived from the ledger as of that date and valued with the last
// known price on or before it (at most MAX_STALE_DAYS old). Instruments without a price on that
// date are left out and reported in `gaps`, never guessed.
import { balances } from "./ledger";
import { D, type Dec, str, ZERO } from "./money";
import type { Account, Instrument, Tx } from "./types";

export const MAX_STALE_DAYS = 10;

export type PriceSeries = Map<string, { date: string; price: Dec; currency: string }[]>; // ascending by date

export type SnapshotRow = {
  date: string;
  scope: "total" | "account" | "bucket" | "instrument" | "type" | "currency";
  scope_id: string;
  value_eur: string;
  invested_eur: string; // cumulative net external contributions (total, account, bucket scopes)
  net_flow_eur: string; // net contributions in the period ending on `date` (same scopes)
};

export type Gap = { instrumentId: string; firstDate: string; lastDate: string; dates: number };

const dayMs = 86_400_000;
const toDay = (iso: string) => iso.slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * dayMs).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / dayMs);

/** Fridays from the week of `from` up to `to`, plus `to` itself. */
export function weeklyDates(from: string, to: string): string[] {
  const out: string[] = [];
  const dow = new Date(`${from}T00:00:00Z`).getUTCDay(); // 0 Sun .. 5 Fri
  let d = addDays(from, (5 - dow + 7) % 7);
  for (; d <= to; d = addDays(d, 7)) out.push(d);
  if (out[out.length - 1] !== to) out.push(to);
  return out;
}

/** Last point on or before `date`, or null when there is none or it is older than MAX_STALE_DAYS. */
function priceOn(series: { date: string; price: Dec; currency: string }[] | undefined, date: string) {
  if (!series || series.length === 0) return null;
  let lo = 0;
  let hi = series.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const m = series[mid];
    if (m && m.date <= date) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  const p = best >= 0 ? series[best] : undefined;
  return p && diffDays(p.date, date) <= MAX_STALE_DAYS ? p : null;
}

export function buildHistory(
  txs: Tx[],
  instruments: Instrument[],
  accounts: Account[],
  series: PriceSeries,
  to: string,
): { rows: SnapshotRow[]; dates: string[]; gaps: Gap[] } {
  if (txs.length === 0) return { rows: [], dates: [], gaps: [] };
  const ins = new Map(instruments.map((i) => [i.id, i]));
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const ecb = instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const first = toDay(txs.reduce((m, t) => (t.occurred_at < m ? t.occurred_at : m), txs[0]?.occurred_at ?? to));
  const dates = weeklyDates(first, to);

  const flows = txs
    .filter((t) => t.type === "aportacion" || t.type === "nomina_entrada" || t.type === "retirada")
    .map((t) => ({ day: toDay(t.occurred_at), account: t.account_id, eur: D(t.quantity) }))
    .sort((a, b) => a.day.localeCompare(b.day));

  const rows: SnapshotRow[] = [];
  const gapMap = new Map<string, Gap>();
  const cum = { total: ZERO, account: new Map<string, Dec>(), bucket: new Map<string, Dec>() };
  let fi = 0;
  let prevTotal = ZERO;
  const prevAcc = new Map<string, Dec>();
  const prevBucket = new Map<string, Dec>();

  for (const date of dates) {
    // external flows up to and including this date
    while (fi < flows.length && (flows[fi] as { day: string }).day <= date) {
      const f = flows[fi] as { day: string; account: string; eur: Dec };
      cum.total = cum.total.plus(f.eur);
      cum.account.set(f.account, (cum.account.get(f.account) ?? ZERO).plus(f.eur));
      const b = acc.get(f.account)?.bucket;
      if (b) cum.bucket.set(b, (cum.bucket.get(b) ?? ZERO).plus(f.eur));
      fi++;
    }
    const fxPoint = ecb ? priceOn(series.get(ecb.id), date) : null;
    const eurusd = fxPoint ? fxPoint.price : null;

    const total = { v: ZERO };
    const byAcc = new Map<string, Dec>();
    const byBucket = new Map<string, Dec>();
    const byIns = new Map<string, Dec>();
    const byKind = new Map<string, Dec>();
    const byCcy = new Map<string, Dec>();
    const add = (m: Map<string, Dec>, k: string, v: Dec) => m.set(k, (m.get(k) ?? ZERO).plus(v));

    for (const b of balances(txs, `${date}T23:59:59.999Z`)) {
      const i = ins.get(b.instrument_id);
      const a = acc.get(b.account_id);
      if (!i || !a) continue;
      let unit: Dec | null;
      if (i.kind === "efectivo") unit = D(1);
      else {
        const p = priceOn(series.get(i.id), date);
        unit = !p ? null : p.currency === "EUR" ? p.price : p.currency === "USD" && eurusd && eurusd.gt(0) ? p.price.div(eurusd) : null;
      }
      if (unit === null) {
        const g = gapMap.get(i.id) ?? { instrumentId: i.id, firstDate: date, lastDate: date, dates: 0 };
        g.lastDate = date;
        g.dates++;
        gapMap.set(i.id, g);
        continue;
      }
      const v = b.quantity.times(unit);
      total.v = total.v.plus(v);
      add(byAcc, a.id, v);
      add(byBucket, a.bucket, v);
      add(byIns, i.id, v);
      add(byKind, i.kind, v);
      add(byCcy, i.currency, v);
    }

    const flow = (cumNow: Dec, prev: Dec | undefined) => cumNow.minus(prev ?? ZERO);
    const push = (scope: SnapshotRow["scope"], id: string, v: Dec, invested: Dec | null, prev: Dec | undefined) => {
      if (scope !== "total" && v.isZero() && (invested === null || flow(invested, prev).isZero())) return;
      rows.push({
        date, scope, scope_id: id, value_eur: str(v.toDecimalPlaces(8)),
        invested_eur: str((invested ?? ZERO).toDecimalPlaces(8)), net_flow_eur: str(invested === null ? ZERO : flow(invested, prev).toDecimalPlaces(8)),
      });
    };
    push("total", "all", total.v, cum.total, prevTotal);
    for (const [id, v] of byAcc) push("account", id, v, cum.account.get(id) ?? ZERO, prevAcc.get(id));
    for (const id of cum.account.keys()) if (!byAcc.has(id)) push("account", id, ZERO, cum.account.get(id) ?? ZERO, prevAcc.get(id));
    for (const [id, v] of byBucket) push("bucket", id, v, cum.bucket.get(id) ?? ZERO, prevBucket.get(id));
    for (const id of cum.bucket.keys()) if (!byBucket.has(id)) push("bucket", id, ZERO, cum.bucket.get(id) ?? ZERO, prevBucket.get(id));
    for (const [id, v] of byIns) push("instrument", id, v, null, undefined);
    for (const [id, v] of byKind) push("type", id, v, null, undefined);
    for (const [id, v] of byCcy) push("currency", id, v, null, undefined);

    prevTotal = cum.total;
    for (const [k, v] of cum.account) prevAcc.set(k, v);
    for (const [k, v] of cum.bucket) prevBucket.set(k, v);
  }
  // Deterministic order (independent of the input order of the ledger rows).
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.scope.localeCompare(b.scope) || a.scope_id.localeCompare(b.scope_id));
  return { rows, dates, gaps: [...gapMap.values()].sort((a, b) => a.instrumentId.localeCompare(b.instrumentId)) };
}
