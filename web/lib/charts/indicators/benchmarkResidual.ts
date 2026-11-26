import type { Bar } from "../types";
import type { Series } from "./core";
import { pos, type QuantTf, sampleVariance } from "./quant-common";

// Rolling beta, idiosyncratic volatility and residual momentum against a benchmark (block D of ADR-0018). Display only. Point-in-time: the value at bar t only reads bars <= t.
//
// Both series are joined by period key with a strict inner join (an asset bar without a benchmark bar of the same period is dropped; nothing is carried forward). On the joined
// bars, y_j = ln(A_j / A_{j-1}) and x_j = ln(B_j / B_{j-1}). At each t >= W (beta window), OLS over [t-W+1, t]:
//   beta = Sxy / Sxx,  alpha = mean(y) - beta mean(x),  SSE = max(0, Syy - beta Sxy),  sigma_eps = sqrt(SSE / (W - 2)),  ivolRegAnn = sigma_eps sqrt(F)
//   ivolShortAnn = sample stdev (n - 1) of e_j = y_j - beta x_j over the last `shortIvolWindow` bars, annualised;  ivolRatio = ivolShortAnn / ivolRegAnn
//   resMomZ (t >= W + skip): with t_end = t - skip, sum of (y_j - alpha_{t_end} - beta_{t_end} x_j) over [t_end-L+1, t_end] / (sigma_eps(t_end) sqrt(L))
// The regression of t_end only uses bars <= t_end, so skipping the latest bars never lets the recent past leak into the residual-momentum estimate.

export type BenchResidualParams = { betaWindowW: number; residualWindowL: number; skipBars: number; shortIvolWindow: number; annualizationFactor: number };
export const BENCH_RESIDUAL_PARAMS: Record<QuantTf, BenchResidualParams> = {
  "1d": { betaWindowW: 126, residualWindowL: 63, skipBars: 5, shortIvolWindow: 21, annualizationFactor: 252 },
  "1w": { betaWindowW: 52, residualWindowL: 26, skipBars: 1, shortIvolWindow: 12, annualizationFactor: 52 },
};
export const RESIDUAL_MIN_SXX = 1e-12;
export const RESIDUAL_MIN_SIGMA = 1e-8;

export type BenchmarkResidual = {
  params: BenchResidualParams;
  /** Number of asset bars that found a benchmark bar of the same period. */
  joined: number;
  beta: Series;
  /** Intercept per bar x F. */
  alphaAnn: Series;
  /** sigma_eps x sqrt(F): idiosyncratic volatility of the whole beta window. */
  ivolRegAnn: Series;
  ivolShortAnn: Series;
  /** ivolShortAnn / ivolRegAnn (null when the regression volatility is 0). */
  ivolRatio: Series;
  resMomZ: Series;
};

type Fit = { beta: number; alpha: number; sigma: number; degenerate: boolean };

export function benchmarkResidual(
  asset: Bar[],
  bench: Bar[] | null,
  tf: QuantTf = "1d",
  opts: { keyOf?: (t: number) => number; override?: Partial<BenchResidualParams> } = {},
): BenchmarkResidual {
  const params = { ...BENCH_RESIDUAL_PARAMS[tf], ...opts.override };
  const n = asset.length;
  const mk = (): Series => Array(n).fill(null);
  const out: BenchmarkResidual = { params, joined: 0, beta: mk(), alphaAnn: mk(), ivolRegAnn: mk(), ivolShortAnn: mk(), ivolRatio: mk(), resMomZ: mk() };
  if (!bench?.length) return out;
  const keyOf = opts.keyOf ?? ((t: number) => t);
  const benchByKey = new Map<number, number>();
  for (const b of bench) if (pos(b.c)) benchByKey.set(keyOf(b.t), b.c);

  // strict inner join, in asset order
  const idx: number[] = [];
  const la: number[] = [];
  const lb: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (asset[i] as Bar).c;
    const b = benchByKey.get(keyOf((asset[i] as Bar).t));
    if (!pos(a) || b === undefined) continue;
    idx.push(i);
    la.push(Math.log(a));
    lb.push(Math.log(b));
  }
  const m = idx.length;
  out.joined = m;
  const { betaWindowW: W, residualWindowL: L, skipBars: skip, shortIvolWindow: Wi, annualizationFactor: F } = params;
  if (W < 3 || m <= W) return out;
  const y: number[] = [0];
  const x: number[] = [0];
  for (let j = 1; j < m; j++) {
    y.push((la[j] as number) - (la[j - 1] as number));
    x.push((lb[j] as number) - (lb[j - 1] as number));
  }

  const fits: (Fit | null)[] = Array(m).fill(null);
  for (let t = W; t < m; t++) {
    let xb = 0;
    let yb = 0;
    for (let j = t - W + 1; j <= t; j++) {
      xb += x[j] as number;
      yb += y[j] as number;
    }
    xb /= W;
    yb /= W;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (let j = t - W + 1; j <= t; j++) {
      const dx = (x[j] as number) - xb;
      const dy = (y[j] as number) - yb;
      sxx += dx * dx;
      sxy += dx * dy;
      syy += dy * dy;
    }
    if (sxx < RESIDUAL_MIN_SXX) continue; // a flat benchmark has no beta
    let beta = sxy / sxx;
    let alpha = yb - beta * xb;
    const sigma = Math.sqrt(Math.max(0, syy - beta * sxy) / (W - 2));
    // Zero residual volatility. The asset IS the benchmark (beta 1, no alpha): pin it exactly. Any other perfect fit keeps its own beta and alpha.
    const degenerate = sigma < RESIDUAL_MIN_SIGMA;
    if (degenerate && Math.abs(beta - 1) < 1e-6) {
      beta = 1;
      alpha = 0;
    }
    fits[t] = { beta, alpha, sigma: degenerate ? 0 : sigma, degenerate };
    const o = idx[t] as number;
    out.beta[o] = beta;
    out.alphaAnn[o] = alpha * F;
    out.ivolRegAnn[o] = degenerate ? 0 : sigma * Math.sqrt(F);
    if (degenerate) {
      out.ivolShortAnn[o] = 0;
      continue;
    }
    if (Wi >= 2 && t - Wi + 1 >= 1) {
      const e: number[] = [];
      for (let j = t - Wi + 1; j <= t; j++) e.push((y[j] as number) - beta * (x[j] as number));
      out.ivolShortAnn[o] = Math.sqrt(sampleVariance(e) * F);
      const reg = out.ivolRegAnn[o] as number;
      out.ivolRatio[o] = reg > 0 ? (out.ivolShortAnn[o] as number) / reg : null;
    }
  }

  for (let t = W + skip; t < m; t++) {
    const tEnd = t - skip;
    const fit = fits[tEnd];
    if (!fit || fit.degenerate || tEnd - L + 1 < 1) continue;
    let s = 0;
    for (let j = tEnd - L + 1; j <= tEnd; j++) s += (y[j] as number) - fit.alpha - fit.beta * (x[j] as number);
    out.resMomZ[idx[t] as number] = s / (fit.sigma * Math.sqrt(L));
  }
  return out;
}
