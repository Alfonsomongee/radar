import type { Bar } from "../types";
import type { Series } from "./core";
import { pos, type QuantTf, rollingRank } from "./quant-common";

// Lottery demand, drawdown and crash-rebound precondition (block D of ADR-0018). Display only. Point-in-time: the value at bar t only reads bars <= t.
//   simple returns R_i = C_i / C_{i-1} - 1
//   MAX(m)   = mean of the `topM` largest simple returns of the last `maxWindow` bars       (lottery-like payoff: Bali, Cakici & Whitelaw)
//   maxReturnPct = position (0..1) of MAX among its own last `percentileWindow` values, once `minPercentileBars` exist
//   drawdownFromPeak = C_t / max(C over the last `ddWindow` bars) - 1  (<= 0)
//   ulcerIndex = sqrt(mean over the last `ulcerWindow` bars of (100 dd)^2)   (descriptive)
//   bearReboundPrecondition = (C_{t-1} < C_{max(0, t-bearWindow)} or dd_{t-1} <= -20 %) and C_t / C_{t-reboundK} - 1 >= 8 %

export type TailRiskParams = { maxWindow: number; topM: number; percentileWindow: number; minPercentileBars: number; ddWindow: number; ulcerWindow: number; bearWindow: number; reboundK: number };
export const TAIL_RISK_PARAMS: Record<QuantTf, TailRiskParams> = {
  "1d": { maxWindow: 63, topM: 5, percentileWindow: 252, minPercentileBars: 21, ddWindow: 252, ulcerWindow: 21, bearWindow: 504, reboundK: 21 },
  "1w": { maxWindow: 26, topM: 3, percentileWindow: 104, minPercentileBars: 13, ddWindow: 104, ulcerWindow: 13, bearWindow: 104, reboundK: 4 },
};
export const BEAR_DRAWDOWN = -0.2;
export const REBOUND_MIN = 0.08;

export type TailRisk = {
  /** Mean of the `topM` largest simple returns of the window (a fraction: 0.10 = 10 %). */
  maxReturnMean: Series;
  /** Position of `maxReturnMean` among its own last `percentileWindow` values, in [0, 1]. */
  maxReturnPct: Series;
  drawdownFromPeak: Series;
  ulcerIndex: Series;
  /** null while there is not enough history (or a price is not positive). */
  bearReboundPrecondition: (boolean | null)[];
};

export function tailRiskLottery(bars: Bar[], tf: QuantTf = "1d", override?: Partial<TailRiskParams>): TailRisk {
  const p = { ...TAIL_RISK_PARAMS[tf], ...override };
  const n = bars.length;
  const mk = (): Series => Array(n).fill(null);
  const out: TailRisk = { maxReturnMean: mk(), maxReturnPct: mk(), drawdownFromPeak: mk(), ulcerIndex: mk(), bearReboundPrecondition: Array(n).fill(null) };
  const c = bars.map((b) => b.c);
  const ret: Series = c.map((x, i) => (i > 0 && pos(x) && pos(c[i - 1]) ? x / (c[i - 1] as number) - 1 : null));

  for (let t = p.maxWindow; t < n; t++) {
    const w: number[] = [];
    for (let j = t - p.maxWindow + 1; j <= t; j++) {
      const x = ret[j];
      if (x === null || x === undefined) break;
      w.push(x);
    }
    if (w.length < p.maxWindow || p.topM < 1 || p.topM > p.maxWindow) continue;
    w.sort((a, b) => b - a);
    out.maxReturnMean[t] = w.slice(0, p.topM).reduce((a, b) => a + b, 0) / p.topM;
  }
  out.maxReturnPct = rollingRank(out.maxReturnMean, p.percentileWindow, p.minPercentileBars).map((x) => (x === null ? null : x / 100));

  for (let t = 0; t < n; t++) {
    const cur = c[t];
    if (!pos(cur)) continue;
    let peak = Number.NEGATIVE_INFINITY;
    let valid = true;
    for (let j = Math.max(0, t - p.ddWindow + 1); j <= t; j++) {
      const x = c[j];
      if (!pos(x)) {
        valid = false;
        break;
      }
      peak = Math.max(peak, x);
    }
    if (valid) out.drawdownFromPeak[t] = cur / peak - 1;
  }
  for (let t = p.ulcerWindow - 1; t < n; t++) {
    let s = 0;
    let valid = true;
    for (let j = t - p.ulcerWindow + 1; j <= t; j++) {
      const dd = out.drawdownFromPeak[j];
      if (dd === null || dd === undefined) {
        valid = false;
        break;
      }
      s += (100 * dd) ** 2;
    }
    if (valid) out.ulcerIndex[t] = Math.sqrt(s / p.ulcerWindow);
  }
  for (let t = Math.max(1, p.reboundK); t < n; t++) {
    const prev = c[t - 1];
    const ref = c[Math.max(0, t - p.bearWindow)];
    const back = c[t - p.reboundK];
    const cur = c[t];
    const ddPrev = out.drawdownFromPeak[t - 1];
    if (!pos(cur) || !pos(prev) || !pos(ref) || !pos(back) || ddPrev === null || ddPrev === undefined) continue;
    const wasBear = prev < ref || ddPrev <= BEAR_DRAWDOWN;
    out.bearReboundPrecondition[t] = wasBear && cur / back - 1 >= REBOUND_MIN;
  }
  return out;
}
