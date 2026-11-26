// Value of the radar's real positions over time (pure, USD): holdings at each date's close, and
// the net money put in (buys + fees − sells net of fees). Fed to benchmarkCurve, it gives "the same
// money in SPY" for /rendimiento.
import type { CurvePoint } from "@/lib/wealth/period";

export type RealFill = { symbol: string; ts: string; side: "buy" | "sell"; qty: number; price: number; fees: number };
type Close = { date: string; close: number };

function closeOn(series: Close[] | undefined, d: string): number | null {
  if (!series) return null;
  let best: number | null = null;
  for (const x of series) {
    if (x.date > d) break;
    best = x.close;
  }
  return best;
}

/** One point per date (ascending) from the first fill; dates before it are skipped. */
export function realCurve(fills: RealFill[], closes: Record<string, Close[]>, dates: string[]): CurvePoint[] {
  const fs = [...fills].sort((a, b) => a.ts.localeCompare(b.ts));
  const first = fs[0];
  if (!first) return [];
  const shares = new Map<string, number>();
  let invested = 0;
  let i = 0;
  const out: CurvePoint[] = [];
  for (const d of dates) {
    while (i < fs.length && (fs[i] as RealFill).ts.slice(0, 10) <= d) {
      const f = fs[i] as RealFill;
      const q = f.side === "buy" ? f.qty : -f.qty;
      shares.set(f.symbol, (shares.get(f.symbol) ?? 0) + q);
      invested += f.side === "buy" ? f.qty * f.price + f.fees : -(f.qty * f.price - f.fees);
      i++;
    }
    if (d < first.ts.slice(0, 10)) continue;
    let value = 0;
    let priced = true;
    for (const [sym, q] of shares) {
      if (Math.abs(q) < 1e-9) continue;
      const c = closeOn(closes[sym], d);
      if (c === null) priced = false;
      else value += q * c;
    }
    if (priced) out.push({ date: d, value, invested });
  }
  return out;
}
