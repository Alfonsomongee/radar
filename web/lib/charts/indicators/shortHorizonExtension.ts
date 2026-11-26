import type { Bar } from "../types";
import type { Series } from "./core";
import { pos, type QuantTf, sampleVariance } from "./quant-common";

// Short-horizon extension scaled by LAGGED volatility (block D of ADR-0018). Display only. Point-in-time: the value at bar t only reads bars <= t.
//
// Log-returns r_i = ln(C_i / C_{i-1}). For a horizon of k bars and a strictly lagged, non-overlapping window of W returns:
//   R_{t,k}    = ln(C_t / C_{t-k})
//   s_lag(t)   = sample standard deviation (W - 1) of r_j over j in [t-k-W+1, t-k]     (the window ends where the k-bar move starts: no overlap, no self-inclusion)
//   extZ_t     = - R_{t,k} / (s_lag(t) sqrt(k))
// Positive = pullback of the last k bars (a "reversal" candidate); negative = bullish over-extension. The sign convention is the opposite of the return on purpose.

export type ShortExtParams = { lookbackK: number; laggedVolWindowW: number };
/** k = 5 / W = 20 daily bars; k = 4 / W = 12 weekly bars. */
export const SHORT_EXT_PARAMS: Record<QuantTf, ShortExtParams> = { "1d": { lookbackK: 5, laggedVolWindowW: 20 }, "1w": { lookbackK: 4, laggedVolWindowW: 12 } };
export const SHORT_EXT_MIN_SD = 1e-8;

export type ShortHorizonExtension = {
  k: number;
  w: number;
  /** R_{t,k}: log-return of the last k bars. */
  kBarLogReturn: Series;
  /** s_lag(t): PER-BAR (not annualised) sample volatility of the W returns that end k bars ago. */
  laggedVol: Series;
  /** - R / (s_lag sqrt(k)). */
  extZ: Series;
};

export function shortHorizonExtension(bars: Bar[], tf: QuantTf = "1d", override?: Partial<ShortExtParams>): ShortHorizonExtension {
  const { lookbackK: k, laggedVolWindowW: w } = { ...SHORT_EXT_PARAMS[tf], ...override };
  const n = bars.length;
  const kBarLogReturn: Series = Array(n).fill(null);
  const laggedVol: Series = Array(n).fill(null);
  const extZ: Series = Array(n).fill(null);
  if (k < 1 || w < 2) return { k, w, kBarLogReturn, laggedVol, extZ };
  for (let t = k + w; t < n; t++) {
    // every close in [t-k-W, t-k] (W returns need W + 1 closes) and the close at t must be positive
    let valid = pos((bars[t] as Bar).c);
    for (let i = t - k - w; valid && i <= t - k; i++) valid = pos((bars[i] as Bar).c);
    if (!valid) continue;
    const r: number[] = [];
    for (let j = t - k - w + 1; j <= t - k; j++) r.push(Math.log((bars[j] as Bar).c / (bars[j - 1] as Bar).c));
    const s = Math.sqrt(sampleVariance(r));
    const R = Math.log((bars[t] as Bar).c / (bars[t - k] as Bar).c);
    kBarLogReturn[t] = R;
    laggedVol[t] = s;
    if (s >= SHORT_EXT_MIN_SD) extZ[t] = -R / (s * Math.sqrt(k));
  }
  return { k, w, kBarLogReturn, laggedVol, extZ };
}
