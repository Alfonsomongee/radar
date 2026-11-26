import type { Bar } from "../types";
import { ema, hlc3, ok, pivotIndexes, type Series, sma } from "./core";

// VuManChu Cipher B (+ Divergences), block E1 of ADR-0018. A visual, heuristic composite of WaveTrend, a RSI+MFI "money flow" wave and WT2 divergences. It is
// INDEPENDENT of the quantitative signal engine (block D2): nothing here feeds a decision. Pure and causal: every value at bar i only reads bars <= i.
// Divergences are built from pivots confirmed `k` bars later, so a divergence is announced at `confirmedAtIndex` and never changes afterwards (no repainting).

export const CIPHER_B = {
  /** WaveTrend channel / average length and the signal SMA. */
  n1: 9,
  n2: 12,
  maLen: 3,
  /** Money flow: SMA(period) of ((close - open) / (high - low)) * mult, shifted down by posY. */
  mfiPeriod: 60,
  mfiMult: 150,
  mfiPosY: 2.5,
  /** WT2 levels that mark overbought / oversold crosses as "strong". */
  overbought: 53,
  oversold: -53,
  /** Pivot confirmation delay (bars to the right), bars to the left, and the allowed distance between two consecutive pivots. */
  pivotRight: 3,
  pivotLeft: 3,
  minGap: 5,
  maxGap: 60,
} as const;

export type CipherBParams = { n1: number; n2: number; maLen: number; mfiPeriod: number; mfiMult: number; mfiPosY: number; overbought: number; oversold: number; pivotRight: number; pivotLeft: number; minGap: number; maxGap: number };

export type DivergenceType = "REG_BULL" | "REG_BEAR" | "HID_BULL" | "HID_BEAR";
export type CipherBDivergence = {
  type: DivergenceType;
  /** The two WT2 pivots (time, WT2 value) and the bar indexes they sit on. */
  p1Time: number;
  p1Value: number;
  p1Index: number;
  p2Time: number;
  p2Value: number;
  p2Index: number;
  /** Price compared at the pivots: low for bullish, high for bearish (the bar the WT2 pivot sits on). */
  p1Price: number;
  p2Price: number;
  /** First bar at which the divergence is known (second pivot index + `pivotRight`). It never changes afterwards. */
  confirmedAtIndex: number;
};

export type CipherB = {
  wt1: Series;
  wt2: Series;
  /** wt1 - wt2 (the amber wave). */
  wtVwap: Series;
  /** Money-flow wave (RSI+MFI of Cipher B), already shifted by `mfiPosY`. */
  mfi: Series;
  /** WT1 crossing above / below WT2 at that bar. */
  bullCross: boolean[];
  bearCross: boolean[];
  /** The same crosses when WT2 is oversold (<= -53) / overbought (>= 53). */
  strongBull: boolean[];
  strongBear: boolean[];
  divergences: CipherBDivergence[];
  params: CipherBParams;
};

/** WaveTrend of Cipher B: ap = hlc3; esa = EMA(ap, n1); de = EMA(|ap - esa|, n1); ci = de < 1e-10 ? 0 : (ap - esa) / (0.015 de); wt1 = EMA(ci, n2); wt2 = SMA(wt1, maLen). */
export function cipherBWaveTrend(bars: Bar[], p: Pick<CipherBParams, "n1" | "n2" | "maLen"> = CIPHER_B): { wt1: Series; wt2: Series; wtVwap: Series } {
  const ap = hlc3(bars);
  const esa = ema(ap, p.n1);
  const de = ema(
    ap.map((x, i) => (ok(x) && ok(esa[i]) ? Math.abs(x - (esa[i] as number)) : null)),
    p.n1,
  );
  const ci: Series = ap.map((x, i) => {
    const e = esa[i];
    const d = de[i];
    if (!ok(x) || !ok(e) || !ok(d)) return null;
    return d < 1e-10 ? 0 : (x - e) / (0.015 * d);
  });
  const wt1 = ema(ci, p.n2);
  const wt2 = sma(wt1, p.maLen);
  return { wt1, wt2, wtVwap: wt1.map((v, i) => (ok(v) && ok(wt2[i]) ? v - (wt2[i] as number) : null)) };
}

/** RSI+MFI money flow: SMA(period) of the bar's body relative to its range, times `mult`, minus `posY`. A flat bar (high = low) contributes 0; null while warming up
 * or when a bar has non-finite values. Never NaN / Infinity. */
export function cipherBMoneyFlow(bars: Bar[], { mfiPeriod = CIPHER_B.mfiPeriod, mfiMult = CIPHER_B.mfiMult, mfiPosY = CIPHER_B.mfiPosY }: Partial<Pick<CipherBParams, "mfiPeriod" | "mfiMult" | "mfiPosY">> = {}): Series {
  const barMf: Series = bars.map((b) => (ok(b.o) && ok(b.c) && ok(b.h) && ok(b.l) ? (b.h === b.l ? 0 : ((b.c - b.o) / (b.h - b.l)) * mfiMult) : null));
  return sma(barMf, mfiPeriod).map((v) => (ok(v) ? v - mfiPosY : null));
}

/** Regular and hidden divergences between consecutive WT2 pivots of the same kind that are `minGap`..`maxGap` bars apart.
 * - Pivot: STRICT extreme of WT2 over [i - left, i + right]; it only exists from bar i + right on (causal, no repainting).
 * - Price is compared at the bar of each pivot: the low for bullish, the high for bearish.
 * - Regular bullish: lower price low, higher WT2 low, first pivot below zero. Regular bearish: higher price high, lower WT2 high, first pivot above zero.
 * - Hidden bullish: higher price low, lower WT2 low, first pivot below zero. Hidden bearish: lower price high, higher WT2 high, first pivot above zero.
 * Ordered by confirmation bar. */
export function cipherBDivergences(bars: Bar[], wt2: Series, { pivotLeft = CIPHER_B.pivotLeft, pivotRight = CIPHER_B.pivotRight, minGap = CIPHER_B.minGap, maxGap = CIPHER_B.maxGap }: Partial<Pick<CipherBParams, "pivotLeft" | "pivotRight" | "minGap" | "maxGap">> = {}): CipherBDivergence[] {
  const out: CipherBDivergence[] = [];
  const scan = (kind: "low" | "high") => {
    const px = pivotIndexes(wt2, kind, pivotLeft, pivotRight);
    for (let j = 1; j < px.length; j++) {
      const a = px[j - 1] as number;
      const z = px[j] as number;
      const gap = z - a;
      const [wa, wz] = [wt2[a], wt2[z]];
      const [ba, bz] = [bars[a], bars[z]];
      if (gap < minGap || gap > maxGap || !ok(wa) || !ok(wz) || !ba || !bz) continue;
      const [pa, pz] = kind === "low" ? [ba.l, bz.l] : [ba.h, bz.h];
      if (!ok(pa) || !ok(pz)) continue;
      let type: DivergenceType | null = null;
      if (kind === "low" && wa < 0) type = pz < pa && wz > wa ? "REG_BULL" : pz > pa && wz < wa ? "HID_BULL" : null;
      if (kind === "high" && wa > 0) type = pz > pa && wz < wa ? "REG_BEAR" : pz < pa && wz > wa ? "HID_BEAR" : null;
      if (type) out.push({ type, p1Time: ba.t, p1Value: wa, p1Index: a, p2Time: bz.t, p2Value: wz, p2Index: z, p1Price: pa, p2Price: pz, confirmedAtIndex: z + pivotRight });
    }
  };
  scan("low");
  scan("high");
  return out.sort((x, y) => x.confirmedAtIndex - y.confirmedAtIndex || x.p2Index - y.p2Index);
}

export function cipherB(bars: Bar[], overrides: Partial<CipherBParams> = {}): CipherB {
  const params: CipherBParams = { ...CIPHER_B, ...overrides };
  const { wt1, wt2, wtVwap } = cipherBWaveTrend(bars, params);
  const mfi = cipherBMoneyFlow(bars, params);
  const n = bars.length;
  const bullCross: boolean[] = Array(n).fill(false);
  const bearCross: boolean[] = Array(n).fill(false);
  const strongBull: boolean[] = Array(n).fill(false);
  const strongBear: boolean[] = Array(n).fill(false);
  for (let i = 1; i < n; i++) {
    const [a, b, c, d] = [wt1[i - 1], wt2[i - 1], wt1[i], wt2[i]];
    if (!ok(a) || !ok(b) || !ok(c) || !ok(d)) continue;
    if (a <= b && c > d) {
      bullCross[i] = true;
      strongBull[i] = d <= params.oversold;
    } else if (a >= b && c < d) {
      bearCross[i] = true;
      strongBear[i] = d >= params.overbought;
    }
  }
  const divergences = cipherBDivergences(bars, wt2, params);
  return { wt1, wt2, wtVwap, mfi, bullCross, bearCross, strongBull, strongBear, divergences, params };
}

/** Divergences that are known by bar `idx` (confirmed on or before it): what a reading at that bar may mention. */
export const divergencesUpTo = (list: readonly CipherBDivergence[], idx: number): CipherBDivergence[] => list.filter((d) => d.confirmedAtIndex <= idx);
