// Form 4 insider purchases (V1, informative): clustered buying = >= 3 different insiders
// with open-market purchases (code P) within 30 days. Pure functions.

export type InsiderTx = {
  name: string;
  change: number;
  transactionCode: string;
  transactionDate: string;
  transactionPrice: number | null;
  isDerivative?: boolean;
};

export type Cluster = { from: string; to: string; insiders: string[]; shares: number };

const DAY = 86_400_000;

export function purchases(tx: InsiderTx[]): InsiderTx[] {
  return tx
    .filter((t) => t.transactionCode === "P" && !t.isDerivative && t.change > 0)
    .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
}

/** Windows of 30 days starting at each purchase with >= minInsiders distinct buyers;
 * overlapping windows are merged. */
export function clusters(tx: InsiderTx[], minInsiders = 3, days = 30): Cluster[] {
  const p = purchases(tx);
  const out: Cluster[] = [];
  for (let i = 0; i < p.length; i++) {
    const start = Date.parse(p[i]!.transactionDate);
    const win = p.filter((t) => {
      const d = Date.parse(t.transactionDate);
      return d >= start && d <= start + days * DAY;
    });
    const names = [...new Set(win.map((t) => t.name))];
    if (names.length < minInsiders) continue;
    const c: Cluster = {
      from: p[i]!.transactionDate,
      to: win[win.length - 1]!.transactionDate,
      insiders: names,
      shares: win.reduce((s, t) => s + t.change, 0),
    };
    const prev = out[out.length - 1];
    if (prev && c.from <= prev.to) {
      prev.to = c.to > prev.to ? c.to : prev.to;
      prev.insiders = [...new Set([...prev.insiders, ...c.insiders])];
      prev.shares = Math.max(prev.shares, c.shares);
    } else out.push(c);
  }
  return out;
}

export type InsiderKind = "rutinario" | "oportunista" | "sin historial";

/** Open-market trades (P buys, S sells), not derivatives: what Cohen, Malloy and Pomorski use. */
const openMarket = (tx: InsiderTx[]) => tx.filter((t) => (t.transactionCode === "P" || t.transactionCode === "S") && !t.isDerivative);

/** Cohen, Malloy and Pomorski (2012, "Decoding inside information"): at the start of year `year`,
 * an insider is routine if they traded in the same calendar month in each of the three previous
 * years, opportunistic if they traded in each of those years but never in a repeated month, and
 * without history otherwise. Opportunistic purchases predict returns; routine ones do not. */
export function classifyInsider(tx: InsiderTx[], name: string, year: number): InsiderKind {
  const mine = openMarket(tx).filter((t) => t.name === name);
  const months = [year - 3, year - 2, year - 1].map(
    (y) => new Set(mine.filter((t) => Number(t.transactionDate.slice(0, 4)) === y).map((t) => t.transactionDate.slice(5, 7))),
  );
  if (months.some((m) => m.size === 0)) return "sin historial";
  const [a, b, c] = months as [Set<string>, Set<string>, Set<string>];
  return [...a].some((m) => b.has(m) && c.has(m)) ? "rutinario" : "oportunista";
}

/** Open-market purchases, newest first, each with its insider's class in the purchase year. */
export function classifiedPurchases(tx: InsiderTx[]): (InsiderTx & { kind: InsiderKind })[] {
  return purchases(tx)
    .reverse()
    .map((p) => ({ ...p, kind: classifyInsider(tx, p.name, Number(p.transactionDate.slice(0, 4))) }));
}
