import type { Bar } from "../types";
import type { Series } from "./core";
import { isIndexEtf, pos, type QuantTf } from "./quant-common";
import { yangZhang } from "./vol-regime";

// Volatility-scaled time-series momentum (blocks C and D of ADR-0018). Display only: it describes the trend, it is not a rule or an order.
// Signal: log-return over `lookback` bars skipping the latest `skip`, divided by the volatility of that horizon.
// Volatility: 1D = exponentially weighted with Finch's exact incremental recursion (and its unbiasedness correction); 1W (stocks and ETFs) = Yang-Zhang over 20 weeks.
// Weight: equities are long-only and unlevered, clamped to [0, 1]; crypto keeps the symmetric [-2, 2] cap.

export type TsmomParams = {
  lookback: number;
  skip: number;
  volCom: number;
  periodsPerYear: number;
  /** Ex-ante annual volatility the descriptive weight is scaled to. */
  targetVol: number;
  /** When set, the volatility is Yang-Zhang over this many bars instead of Finch's EWMA (weekly equities). */
  yzWindow?: number;
};
export type TsmomClass = "INDEX_ETF" | "SINGLE_STOCK" | "CRYPTO";

/** Daily parameters. */
export const TSMOM_PARAMS: Record<TsmomClass, TsmomParams> = {
  INDEX_ETF: { lookback: 252, skip: 0, volCom: 60, periodsPerYear: 252, targetVol: 0.15 },
  SINGLE_STOCK: { lookback: 231, skip: 21, volCom: 60, periodsPerYear: 252, targetVol: 0.35 },
  CRYPTO: { lookback: 28, skip: 0, volCom: 30, periodsPerYear: 365, targetVol: 0.4 },
};
/** Weekly parameters of equities (52 weeks without skip for indices, 48 weeks skipping 4 for single stocks). `volCom` is unused: the scale is Yang-Zhang over 20 weeks, annualised by sqrt(52). */
export const TSMOM_PARAMS_1W: Record<Exclude<TsmomClass, "CRYPTO">, TsmomParams> = {
  INDEX_ETF: { lookback: 52, skip: 0, volCom: 0, periodsPerYear: 52, targetVol: 0.15, yzWindow: 20 },
  SINGLE_STOCK: { lookback: 48, skip: 4, volCom: 0, periodsPerYear: 52, targetVol: 0.35, yzWindow: 20 },
};
export const TSMOM_WEIGHT_CAP = 2;
export const TSMOM_EQUITY_WEIGHT_CAP = 1;

export const tsmomParams = (cls: TsmomClass, tf: QuantTf = "1d"): TsmomParams => (tf === "1w" && cls !== "CRYPTO" ? TSMOM_PARAMS_1W[cls] : TSMOM_PARAMS[cls]);
export const tsmomClass = (symbol: string, kind: "stock" | "crypto"): TsmomClass => (kind === "crypto" ? "CRYPTO" : isIndexEtf(symbol) ? "INDEX_ETF" : "SINGLE_STOCK");

export type Tsmom = {
  cls: TsmomClass;
  tf: QuantTf;
  params: TsmomParams;
  /** Annualised volatility (fraction): EWMA of Finch (1D) or Yang-Zhang over 20 weeks (1W equities). */
  sigmaAnn: Series;
  /** R = ln(C_{t-skip} / C_{t-skip-lookback}). */
  ret: Series;
  /** R / (sigma_bar sqrt(lookback)) with sigma_bar the PER-BAR volatility (sigmaAnn / sqrt(A)): a z-score of the horizon return. Signed. */
  trendZ: Series;
  /** sign(R) x targetVol / sigmaAnn: clamped to [0, 1] for equities (long-only, no leverage) and to [-2, 2] for crypto. */
  targetWeight: Series;
};

/** Finch EWMA volatility of the log-returns. alpha = 1 / (volCom + 1). Seed at t0 = volCom: sample mean and sample variance (n - 1) of the first `volCom` returns. For t > t0:
 *   diff = r - mean;  mean += alpha diff;  v = (1 - alpha)(v + alpha diff^2);  v_unbiased = v (2 - alpha) / (2 - 2 alpha)
 * and sigma_ann = sqrt(A max(0, v_unbiased)). At t0 itself the sample variance is already unbiased, so it is used as is. */
export function ewmaVolFinch(closes: (number | null)[], volCom: number, ppy: number): Series {
  const n = closes.length;
  const out: Series = Array(n).fill(null);
  if (volCom < 2) return out;
  const r: Series = closes.map((c, i) => {
    const p = i > 0 ? closes[i - 1] : null;
    return pos(c) && pos(p) ? Math.log(c / (p as number)) : null;
  });
  // The recursion needs an unbroken run of valid returns: restart the seed after a gap.
  const alpha = 1 / (volCom + 1);
  const unb = (2 - alpha) / (2 - 2 * alpha);
  let mean = 0;
  let v = 0;
  let seeded = false;
  let run = 0;
  for (let t = 1; t < n; t++) {
    const x = r[t];
    if (x === null || x === undefined) {
      seeded = false;
      run = 0;
      continue;
    }
    run++;
    if (!seeded) {
      if (run === volCom) {
        const w = r.slice(t - volCom + 1, t + 1) as number[];
        mean = w.reduce((a, b) => a + b, 0) / volCom;
        v = w.reduce((a, b) => a + (b - mean) ** 2, 0) / (volCom - 1);
        seeded = true;
        out[t] = Math.sqrt(ppy * Math.max(0, v));
      }
      continue;
    }
    const diff = x - mean;
    mean += alpha * diff;
    v = (1 - alpha) * (v + alpha * diff * diff);
    out[t] = Math.sqrt(ppy * Math.max(0, v * unb));
  }
  return out;
}

/** Descriptive weight: sign(R) x targetVol / sigma. Equities: long-only and unlevered, clamped to [0, 1]. Crypto: clamped to [-2, 2]. */
export function tsmomWeight(R: number, sigmaAnn: number, cls: TsmomClass, targetVol: number): number {
  const raw = Math.sign(R) * (targetVol / sigmaAnn);
  return cls === "CRYPTO" ? Math.max(-TSMOM_WEIGHT_CAP, Math.min(TSMOM_WEIGHT_CAP, raw)) : Math.max(0, Math.min(TSMOM_EQUITY_WEIGHT_CAP, raw));
}

/** TSMOM of an asset class on daily or weekly bars. `override` replaces any parameter (tests, experiments). */
export function tsmomForClass(bars: Bar[], cls: TsmomClass, tf: QuantTf = "1d", override?: Partial<TsmomParams>): Tsmom {
  const params = { ...tsmomParams(cls, tf), ...override };
  const n = bars.length;
  const closes = bars.map((b) => b.c);
  const sigmaAnn = params.yzWindow ? yangZhang(bars, params.yzWindow, params.periodsPerYear) : ewmaVolFinch(closes, params.volCom, params.periodsPerYear);
  const ret: Series = Array(n).fill(null);
  const trendZ: Series = Array(n).fill(null);
  const targetWeight: Series = Array(n).fill(null);
  const { lookback, skip } = params;
  for (let t = 0; t < n; t++) {
    const a = closes[t - skip];
    const b = closes[t - skip - lookback];
    if (t - skip - lookback < 0 || !pos(a) || !pos(b)) continue;
    const R = Math.log(a / b);
    ret[t] = R;
    const s = sigmaAnn[t];
    if (s === null || s === undefined || s <= 0) continue;
    const perBar = s / Math.sqrt(params.periodsPerYear);
    trendZ[t] = R / (perBar * Math.sqrt(lookback));
    targetWeight[t] = tsmomWeight(R, s, cls, params.targetVol);
  }
  return { cls, tf, params, sigmaAnn, ret, trendZ, targetWeight };
}

export function tsmom(bars: Bar[], symbol: string, kind: "stock" | "crypto", override?: Partial<TsmomParams>, tf: QuantTf = "1d"): Tsmom {
  return tsmomForClass(bars, tsmomClass(symbol, kind), tf, override);
}
