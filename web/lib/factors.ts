// Factor exposure (pure): weekly regression of an asset's excess return on the Fama-French five
// factors plus momentum (Kenneth French Data Library). It describes style; it is never a rule.

export const FACTORS = ["mkt_rf", "smb", "hml", "rmw", "cma", "mom"] as const;
export type FactorKey = (typeof FACTORS)[number];
export type FactorDay = { date: string; rf: number } & Record<FactorKey, number>;

export const FACTOR_LABEL: Record<FactorKey, string> = {
  mkt_rf: "Mercado",
  smb: "Tamaño",
  hml: "Valor",
  rmw: "Rentabilidad",
  cma: "Inversión",
  mom: "Momentum",
};

/** What a significant loading means, by sign. */
export const FACTOR_MEANING: Record<Exclude<FactorKey, "mkt_rf">, [string, string]> = {
  smb: ["empresas pequeñas", "empresas grandes"],
  hml: ["empresas baratas (valor)", "empresas caras (crecimiento)"],
  rmw: ["empresas muy rentables", "empresas poco rentables"],
  cma: ["empresas que invierten poco", "empresas que invierten mucho"],
  mom: ["lo que viene subiendo (momentum)", "lo que viene cayendo"],
};

/** Factor returns compounded per week ending on each of `weeks` (after the first); weeks with
 * no factor day are dropped (null). */
export function weeklyFactors(days: FactorDay[], weeks: string[]): (FactorDay | null)[] {
  const out: (FactorDay | null)[] = [];
  let i = 0;
  while (i < days.length && (days[i] as FactorDay).date <= (weeks[0] ?? "")) i++;
  for (const w of weeks.slice(1)) {
    const acc: Record<string, number> = { rf: 1, ...Object.fromEntries(FACTORS.map((f) => [f, 1])) };
    let n = 0;
    while (i < days.length && (days[i] as FactorDay).date <= w) {
      const d = days[i] as FactorDay;
      for (const k of [...FACTORS, "rf"] as const) acc[k] = (acc[k] as number) * (1 + d[k]);
      n++;
      i++;
    }
    out.push(n ? ({ date: w, ...Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, v - 1])) } as FactorDay) : null);
  }
  return out;
}

/** Solves A x = b (Gauss-Jordan with partial pivoting); null if singular. */
export function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i] as number]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs((m[r] as number[])[c] as number) > Math.abs((m[p] as number[])[c] as number)) p = r;
    if (Math.abs((m[p] as number[])[c] as number) < 1e-14) return null;
    [m[c], m[p]] = [m[p] as number[], m[c] as number[]];
    const piv = (m[c] as number[])[c] as number;
    for (let k = c; k <= n; k++) (m[c] as number[])[k] = ((m[c] as number[])[k] as number) / piv;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = (m[r] as number[])[c] as number;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) (m[r] as number[])[k] = ((m[r] as number[])[k] as number) - f * ((m[c] as number[])[k] as number);
    }
  }
  return m.map((row) => row[n] as number);
}

export type Ols = { coef: number[]; t: number[]; r2: number; n: number };

/** OLS with intercept: y = c0 + Σ ck·xk. Columns of `x` are the regressors. */
export function ols(y: number[], x: number[][]): Ols | null {
  const n = y.length;
  const k = x.length + 1;
  if (n <= k + 5) return null;
  const col = (j: number, i: number) => (j === 0 ? 1 : ((x[j - 1] as number[])[i] as number));
  const xtx = Array.from({ length: k }, (_, a) => Array.from({ length: k }, (_, b) => y.reduce((s, _v, i) => s + col(a, i) * col(b, i), 0)));
  const xty = Array.from({ length: k }, (_, a) => y.reduce((s, v, i) => s + col(a, i) * v, 0));
  const coef = solve(xtx, xty);
  if (!coef) return null;
  const fit = y.map((_, i) => coef.reduce((s, c, j) => s + c * col(j, i), 0));
  const my = y.reduce((s, v) => s + v, 0) / n;
  const sse = y.reduce((s, v, i) => s + (v - (fit[i] as number)) ** 2, 0);
  const sst = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const s2 = sse / (n - k);
  const t = coef.map((c, j) => {
    const e = Array.from({ length: k }, (_, i) => (i === j ? 1 : 0));
    const inv = solve(xtx, e);
    const se = inv ? Math.sqrt(Math.max(s2 * (inv[j] as number), 0)) : NaN;
    return se > 0 ? c / se : NaN;
  });
  return { coef, t, r2: sst > 0 ? 1 - sse / sst : 0, n };
}

export type Exposure = { loadings: Record<FactorKey, number>; t: Record<FactorKey, number>; alphaWeekly: number; alphaT: number; r2: number; weeks: number };

/** Exposure of weekly simple returns `r` (same weeks as `f`) to the six factors. */
export function exposure(r: (number | null)[], f: (FactorDay | null)[], minWeeks = 52): Exposure | null {
  const idx = r.map((v, i) => (v !== null && f[i] ? i : -1)).filter((i) => i >= 0);
  if (idx.length < minWeeks) return null;
  const y = idx.map((i) => (r[i] as number) - (f[i] as FactorDay).rf);
  const x = FACTORS.map((k) => idx.map((i) => (f[i] as FactorDay)[k]));
  const o = ols(y, x);
  if (!o) return null;
  return {
    loadings: Object.fromEntries(FACTORS.map((k, j) => [k, o.coef[j + 1] as number])) as Record<FactorKey, number>,
    t: Object.fromEntries(FACTORS.map((k, j) => [k, o.t[j + 1] as number])) as Record<FactorKey, number>,
    alphaWeekly: o.coef[0] as number,
    alphaT: o.t[0] as number,
    r2: o.r2,
    weeks: o.n,
  };
}

/** Weighted average of loadings (exposures add up linearly). */
export function blend(parts: { weight: number; e: Exposure }[]): Record<FactorKey, number> | null {
  const w = parts.reduce((s, p) => s + p.weight, 0);
  if (w <= 0) return null;
  return Object.fromEntries(FACTORS.map((k) => [k, parts.reduce((s, p) => s + p.weight * p.e.loadings[k], 0) / w])) as Record<FactorKey, number>;
}

/** Plain-language tilts: loadings with |t| ≥ 2 and |β| ≥ 0.1, strongest first. */
export function tilts(e: Exposure): string[] {
  return (Object.keys(FACTOR_MEANING) as Exclude<FactorKey, "mkt_rf">[])
    .filter((k) => Math.abs(e.t[k]) >= 2 && Math.abs(e.loadings[k]) >= 0.1)
    .sort((a, b) => Math.abs(e.loadings[b]) - Math.abs(e.loadings[a]))
    .map((k) => FACTOR_MEANING[k][e.loadings[k] > 0 ? 0 : 1]);
}

/** Tilts of a blended set of loadings (no t-stats): |β| ≥ 0.15, strongest first, at most two. */
export function styleTilts(l: Record<FactorKey, number>): string[] {
  return (Object.keys(FACTOR_MEANING) as Exclude<FactorKey, "mkt_rf">[])
    .filter((k) => Math.abs(l[k]) >= 0.15)
    .sort((a, b) => Math.abs(l[b]) - Math.abs(l[a]))
    .slice(0, 2)
    .map((k) => FACTOR_MEANING[k][l[k] > 0 ? 0 : 1]);
}
