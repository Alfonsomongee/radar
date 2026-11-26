// Risk of one instrument computed only from our own stored prices (pf_prices): no external source.
// Pure. Derived and recalculated on every page load (nothing stored), like the verdict measurement.

export type Close = { date: string; close: number };

export type RiskMetrics = {
  asOf: string;
  firstDate: string;
  /** Annualised volatility of daily log returns over the last 365 calendar days, in %. */
  volatilityPct: number | null;
  /** Worst peak-to-trough fall over the whole stored history, in % (negative), and its dates. */
  maxDrawdownPct: number | null;
  maxDrawdownFrom: string | null;
  maxDrawdownTo: string | null;
  /** Fall from the highest close to the last close, in % (0 at a new high). */
  currentDrawdownPct: number | null;
  /** Total return over 1 year, annualised over 3 and 5 years, in %; null without enough history. */
  return1yPct: number | null;
  return3yAnnPct: number | null;
  return5yAnnPct: number | null;
};

const DAY = 86_400_000;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Close on `date` or the latest one before it; null if the series starts after `date` (+ 7 days slack). */
export function closeOnOrBefore(xs: Close[], date: string): Close | null {
  let best: Close | null = null;
  for (const x of xs) {
    if (x.date <= date) best = x;
    else break;
  }
  if (!best) return null;
  return t(date) - t(best.date) <= 7 * DAY ? best : null;
}

/** `crypto` trades every day: 365 periods a year; everything else 252. */
export function riskMetrics(input: Close[], crypto: boolean): RiskMetrics | null {
  const xs = input.filter((x) => Number.isFinite(x.close) && x.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  const first = xs[0];
  const last = xs[xs.length - 1];
  if (xs.length < 2 || !first || !last) return null;
  const yearAgo = new Date(t(last.date) - 365 * DAY).toISOString().slice(0, 10);

  const window = xs.filter((x) => x.date >= yearAgo);
  const rets: number[] = [];
  for (let i = 1; i < window.length; i++) {
    const a = window[i - 1];
    const b = window[i];
    if (a && b) rets.push(Math.log(b.close / a.close));
  }
  let volatilityPct: number | null = null;
  if (rets.length >= 20) {
    const m = rets.reduce((s, x) => s + x, 0) / rets.length;
    const v = rets.reduce((s, x) => s + (x - m) ** 2, 0) / (rets.length - 1);
    volatilityPct = r2(Math.sqrt(v) * Math.sqrt(crypto ? 365 : 252) * 100);
  }

  let peak: Close = first;
  let mdd = 0;
  let from: string | null = null;
  let to: string | null = null;
  for (const x of xs) {
    if (x.close > peak.close) peak = x;
    const dd = x.close / peak.close - 1;
    if (dd < mdd) {
      mdd = dd;
      from = peak.date;
      to = x.date;
    }
  }
  const currentDrawdownPct = r2((last.close / peak.close - 1) * 100);

  const back = (years: number) => closeOnOrBefore(xs, new Date(t(last.date) - Math.round(years * 365.25) * DAY).toISOString().slice(0, 10));
  const ann = (years: number): number | null => {
    const b = back(years);
    if (!b) return null;
    const total = last.close / b.close;
    return r2((years === 1 ? total - 1 : total ** (1 / years) - 1) * 100);
  };
  return {
    asOf: last.date,
    firstDate: first.date,
    volatilityPct,
    maxDrawdownPct: r2(mdd * 100),
    maxDrawdownFrom: from,
    maxDrawdownTo: to,
    currentDrawdownPct,
    return1yPct: ann(1),
    return3yAnnPct: ann(3),
    return5yAnnPct: ann(5),
  };
}

/** Ratio of two series on their common dates (e.g. ETH/BTC), ascending. */
export function ratioSeries(a: Close[], b: Close[]): Close[] {
  const bm = new Map(b.map((x) => [x.date, x.close]));
  return a
    .filter((x) => bm.has(x.date) && (bm.get(x.date) ?? 0) > 0)
    .map((x) => ({ date: x.date, close: x.close / (bm.get(x.date) as number) }))
    .sort((p, q) => p.date.localeCompare(q.date));
}

/** Change in % of a series over `days` calendar days (last vs the close on or before that date). */
export function changePct(xs: Close[], days: number): number | null {
  const last = xs[xs.length - 1];
  if (!last) return null;
  const b = closeOnOrBefore(xs, new Date(t(last.date) - days * DAY).toISOString().slice(0, 10));
  return b ? r2((last.close / b.close - 1) * 100) : null;
}
