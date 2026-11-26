// "What if the same money had gone into an index?" (pure). The benchmark starts with your value on
// the first date it has a price, then follows the index and receives your same net contributions
// (invested_t − invested_{t−1}) on the same dates. Same start, same flows: only the asset differs.
import type { CurvePoint } from "./period";

export type PriceAt = { date: string; price: number };

/** Last price on or before each date (prices ascending). */
function priceOn(prices: PriceAt[]): (d: string) => number | null {
  return (d: string) => {
    let lo = 0;
    let hi = prices.length - 1;
    let best: number | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const p = prices[mid] as PriceAt;
      if (p.date <= d) {
        best = p.price;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return best;
  };
}

export function benchmarkCurve(curve: CurvePoint[], prices: PriceAt[]): { date: string; value: number }[] {
  const at = priceOn(prices);
  const out: { date: string; value: number }[] = [];
  let prev: { price: number; invested: number } | null = null;
  let value = 0;
  for (const c of curve) {
    const p = at(c.date);
    if (p === null || p <= 0) continue;
    if (prev === null) value = c.value;
    else value = value * (p / prev.price) + (c.invested - prev.invested);
    prev = { price: p, invested: c.invested };
    out.push({ date: c.date, value });
  }
  return out;
}

/** An index priced in USD expressed in EUR with the ECB rate (USD per EUR). */
export function inEur(usd: PriceAt[], eurusd: PriceAt[]): PriceAt[] {
  const fx = priceOn(eurusd);
  return usd.flatMap((x) => {
    const r = fx(x.date);
    return r ? [{ date: x.date, price: x.price / r }] : [];
  });
}
