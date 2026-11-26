// Risk of today's mix (pure): a weekly history of the current weights, how much of the risk each
// position carries, historical and hypothetical stress, and a Monte Carlo of the next years with
// your contributions. Everything in EUR. It describes risk; it never recommends a trade.

import type { CurvePoint } from "./period";

export type Pt = { date: string; price: number };

/** Last price on or before `d` (series ascending), or null before the first one. */
export function priceAt(s: Pt[], d: string): number | null {
  let lo = 0;
  let hi = s.length - 1;
  let best: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = s[mid] as Pt;
    if (p.date <= d) {
      best = p.price;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/** A USD series in EUR with the ECB fixing (USD per EUR); days without a fixing use the last one. */
export function usdToEur(usd: Pt[], eurusd: Pt[]): Pt[] {
  return usd.flatMap((x) => {
    const r = priceAt(eurusd, x.date);
    return r ? [{ date: x.date, price: x.price / r }] : [];
  });
}

/** Fridays (ISO) from the first one on or after `from` up to `to`. */
export function fridays(from: string, to: string): string[] {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7));
  const out: string[] = [];
  while (d.toISOString().slice(0, 10) <= to) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 7);
  }
  return out;
}

/** Weekly simple returns on `weeks` (null where the series has no price at either end). */
export function weeklyReturns(s: Pt[], weeks: string[]): (number | null)[] {
  const first = s[0]?.date;
  return weeks.slice(1).map((w, i) => {
    const prev = weeks[i] as string;
    if (!first || prev < first) return null;
    const a = priceAt(s, prev);
    const b = priceAt(s, w);
    return a && b ? b / a - 1 : null;
  });
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);

/** OLS beta of `y` on `x` over the weeks where both exist (null with fewer than `minObs`). */
export function beta(y: (number | null)[], x: (number | null)[], minObs = 26): number | null {
  const pairs = y.flatMap((v, i) => (v !== null && x[i] !== null && x[i] !== undefined ? [[v, x[i] as number]] : []));
  if (pairs.length < minObs) return null;
  const my = mean(pairs.map((p) => p[0] as number));
  const mx = mean(pairs.map((p) => p[1] as number));
  let cov = 0;
  let vx = 0;
  for (const [a, b] of pairs as [number, number][]) {
    cov += (a - my) * (b - mx);
    vx += (b - mx) ** 2;
  }
  return vx > 0 ? cov / vx : null;
}

export type Asset = { id: string; weight: number; returns: (number | null)[]; cash?: boolean };

/** Fills each asset's missing weeks with beta × market (its "proxy" part); cash returns 0. */
export function fillWithBeta(assets: Asset[], market: (number | null)[]): { filled: number[][]; proxied: Record<string, number>; betas: Record<string, number | null> } {
  const proxied: Record<string, number> = {};
  const betas: Record<string, number | null> = {};
  const filled = assets.map((a) => {
    if (a.cash) return market.map(() => 0);
    const b = beta(a.returns, market);
    betas[a.id] = b;
    let n = 0;
    const out = a.returns.map((r, i) => {
      if (r !== null) return r;
      n++;
      return b !== null && market[i] !== null && market[i] !== undefined ? b * (market[i] as number) : 0;
    });
    proxied[a.id] = n;
    return out;
  });
  return { filled, proxied, betas };
}

export function covariance(m: number[][]): number[][] {
  const mu = m.map(mean);
  const n = m[0]?.length ?? 0;
  return m.map((a, i) => m.map((b, j) => (n > 1 ? a.reduce((s, x, k) => s + (x - (mu[i] as number)) * ((b[k] as number) - (mu[j] as number)), 0) / (n - 1) : 0)));
}

/** Portfolio volatility (same unit as cov) and each asset's share of the variance (sums to 1). */
export function riskContributions(w: number[], cov: number[][]): { vol: number; share: number[] } {
  const sw = cov.map((row) => row.reduce((s, c, j) => s + c * (w[j] as number), 0));
  const variance = w.reduce((s, x, i) => s + x * (sw[i] as number), 0);
  return { vol: Math.sqrt(Math.max(variance, 0)), share: w.map((x, i) => (variance > 0 ? (x * (sw[i] as number)) / variance : 0)) };
}

/** Largest fall from a previous peak of a value path (negative fraction, 0 if none). */
export function maxDrawdown(values: number[]): { dd: number; peakAt: number; troughAt: number } {
  let peak = values[0] ?? 0;
  let p = 0;
  let best = { dd: 0, peakAt: 0, troughAt: 0 };
  values.forEach((v, i) => {
    if (v > peak) {
      peak = v;
      p = i;
    }
    const dd = peak > 0 ? v / peak - 1 : 0;
    if (dd < best.dd) best = { dd, peakAt: p, troughAt: i };
  });
  return best;
}

/** Growth path of weekly portfolio returns (start 1). */
export function path(r: number[]): number[] {
  const out = [1];
  for (const x of r) out.push((out[out.length - 1] as number) * (1 + x));
  return out;
}

export type Scenario = { key: string; label: string; from: string; to: string };

/** Episodes inside the price history we have (since late 2021). */
export const SCENARIOS: Scenario[] = [
  { key: "2022", label: "2022: inflación y subidas de tipos", from: "2022-01-03", to: "2022-10-12" },
  { key: "ftx", label: "Noviembre de 2022: quiebra de FTX", from: "2022-11-04", to: "2022-11-21" },
  { key: "yen", label: "Agosto de 2024: salida del carry del yen", from: "2024-07-16", to: "2024-08-05" },
  { key: "aranceles", label: "Abril de 2025: aranceles", from: "2025-02-19", to: "2025-04-08" },
];

export type StressRow = { id: string; move: number; approx: boolean };

/** Each asset's move over the episode: its own prices when it has them, else beta × market. */
export function scenarioMoves(sc: Scenario, assets: { id: string; series: Pt[]; beta: number | null; cash?: boolean }[], market: Pt[]): StressRow[] {
  const m0 = priceAt(market, sc.from);
  const m1 = priceAt(market, sc.to);
  const mMove = m0 && m1 ? m1 / m0 - 1 : null;
  return assets.map((a) => {
    if (a.cash) return { id: a.id, move: 0, approx: false };
    const has = (a.series[0]?.date ?? "9999") <= sc.from;
    const p0 = has ? priceAt(a.series, sc.from) : null;
    const p1 = has ? priceAt(a.series, sc.to) : null;
    if (p0 && p1) return { id: a.id, move: p1 / p0 - 1, approx: false };
    return { id: a.id, move: a.beta !== null && mMove !== null ? a.beta * mMove : 0, approx: true };
  });
}

/** Deterministic PRNG (mulberry32) so the page and the tests see the same paths. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(u: () => number): number {
  const a = Math.max(u(), 1e-12);
  return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * u());
}

/** Student-t draw with `df` degrees of freedom, scaled to variance 1 (fat tails). */
export function studentT(u: () => number, df: number): number {
  let chi = 0;
  for (let i = 0; i < df; i++) chi += normal(u) ** 2;
  return normal(u) / Math.sqrt(chi / df) / Math.sqrt(df / (df - 2));
}

export type MonteCarlo = {
  years: number[];
  p5: number[];
  p25: number[];
  p50: number[];
  p75: number[];
  p95: number[];
  invested: number[]; // start value + contributions to date
  belowInvested: number; // share of paths that end under the money put in
  month1Loss5: number; // 1-month loss at the 5th percentile, no contributions (fraction, negative)
};

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return (s[lo] as number) + ((s[hi] as number) - (s[lo] as number)) * (i - lo);
};

/** Monthly log-returns with drift `mu` (annual, arithmetic) and volatility `sigma` (annual), fat
 * tails (t, df 5); `monthly` EUR added at each month end. Percentiles at each whole year. */
export function monteCarlo(o: { value: number; monthly: number; mu: number; sigma: number; years: number; paths?: number; seed?: number; df?: number }): MonteCarlo {
  const n = o.paths ?? 2000;
  const df = o.df ?? 5;
  const u = rng(o.seed ?? 7);
  const m = o.years * 12;
  const drift = (Math.log(1 + o.mu) - (o.sigma * o.sigma) / 2) / 12;
  const s = o.sigma / Math.sqrt(12);
  const atYear: number[][] = Array.from({ length: o.years + 1 }, () => []);
  const first: number[] = [];
  for (let k = 0; k < n; k++) {
    let v = o.value;
    atYear[0]?.push(v);
    for (let t = 1; t <= m; t++) {
      const g = Math.exp(drift + s * studentT(u, df));
      if (t === 1) first.push(g - 1);
      v = v * g + o.monthly;
      if (t % 12 === 0) atYear[t / 12]?.push(v);
    }
  }
  const years = atYear.map((_, i) => i);
  const invested = years.map((y) => o.value + o.monthly * 12 * y);
  const last = atYear[o.years] ?? [];
  return {
    years,
    p5: atYear.map((xs) => q(xs, 0.05)),
    p25: atYear.map((xs) => q(xs, 0.25)),
    p50: atYear.map((xs) => q(xs, 0.5)),
    p75: atYear.map((xs) => q(xs, 0.75)),
    p95: atYear.map((xs) => q(xs, 0.95)),
    invested,
    belowInvested: last.length ? last.filter((v) => v < (invested[o.years] as number)).length / last.length : 0,
    month1Loss5: first.length ? q(first, 0.05) : 0,
  };
}

/** Average monthly net contribution of the last 12 months of the curve (EUR, ≥ 0). */
export function recentMonthly(curve: CurvePoint[]): number {
  const last = curve[curve.length - 1];
  if (!last) return 0;
  const d = new Date(`${last.date}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  const from = d.toISOString().slice(0, 10);
  const first = curve.find((c) => c.date >= from);
  if (!first || first === last) return 0;
  const months = Math.max((Date.parse(last.date) - Date.parse(first.date)) / (30.44 * 86_400_000), 1);
  return Math.max((last.invested - first.invested) / months, 0);
}

/**
 * Weights of the same assets if each class were at its target: inside a class the assets keep
 * their current proportions. Classes with a target but no asset are reported in `missing` (their
 * weight cannot be modelled and the rest is renormalised).
 */
export function reweight(values: number[], classes: string[], targetsPct: Map<string, number>): { weights: number[]; missing: string[] } {
  const byClass = new Map<string, number>();
  classes.forEach((c, i) => byClass.set(c, (byClass.get(c) ?? 0) + (values[i] ?? 0)));
  const missing = [...targetsPct.entries()].filter(([c, t]) => t > 0 && !(byClass.get(c) ?? 0)).map(([c]) => c);
  const raw = values.map((v, i) => {
    const c = classes[i] as string;
    const t = targetsPct.get(c) ?? 0;
    const cv = byClass.get(c) ?? 0;
    return cv > 0 ? (t / 100) * (v / cv) : 0;
  });
  const s = raw.reduce((a, b) => a + b, 0);
  return { weights: s > 0 ? raw.map((x) => x / s) : raw, missing };
}
