// Inputs of the disposition effect (lib/journal.ts) from the Patrimonio ledger, pure: for each day
// with sales, the gain realised on each instrument sold and the paper gain of every other holding
// at that day's price (cost of the lots held just before the sales). Cash is left out.
import type { SaleDay } from "@/lib/journal";
import { costBasisByInstrument, deriveLots } from "./lots";
import type { Instrument, PricePoint, TransferLink, Tx } from "./types";
import { latestPrices, unitPriceEur } from "./valuation";

export function saleDays(txs: Tx[], instruments: Instrument[], links: TransferLink[], prices: PricePoint[]): SaleDay[] {
  const kind = new Map(instruments.map((i) => [i.id, i.kind]));
  const fx = instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const sold = new Map<string, Map<string, number>>(); // day -> instrument -> gain
  for (const d of deriveLots(txs, instruments, links).disposals) {
    if (d.via === "ajuste" || kind.get(d.instrumentId) === "efectivo") continue;
    const day = d.at.slice(0, 10);
    const m = sold.get(day) ?? new Map<string, number>();
    m.set(d.instrumentId, (m.get(d.instrumentId) ?? 0) + d.gainEur.toNumber());
    sold.set(day, m);
  }
  return [...sold.keys()].sort().map((day) => {
    const realizedMap = sold.get(day) as Map<string, number>;
    const before = deriveLots(txs.filter((t) => t.occurred_at.slice(0, 10) < day), instruments, links).open;
    const px = latestPrices(prices.filter((p) => p.date <= day));
    const eurusd = fx ? (px.get(fx.id)?.price ?? null) : null;
    const paper = [...costBasisByInstrument(before)].flatMap(([id, c]) => {
      const ins = instruments.find((i) => i.id === id);
      if (!ins || ins.kind === "efectivo" || realizedMap.has(id) || c.qty.lte(0)) return [];
      const unit = unitPriceEur(ins, px, eurusd);
      return unit ? [{ id, gain: unit.times(c.qty).minus(c.costEur).toNumber() }] : [];
    });
    return { date: day, realized: [...realizedMap].map(([id, gain]) => ({ id, gain })), paper };
  });
}
