import type { Bar } from "../types";
import { atr, ok, pivotIndexes } from "./core";

// SMC Lite and Liquidity Sweeps (block B of ADR-0018): pure, display-only detection. None of it feeds the strategy.
//
// NO REPAINTING. Every swing is a pivot confirmed `SMC_PIVOT_K` bars after it happened: a pivot high at bar p needs the highs of the next k bars to be
// lower, so it is only KNOWN at the close of bar p + k, and it is never used before that. Every event below (structure break, FVG, order block, sweep) is
// stamped with the bar where it was completed (`index`) and uses only bars up to that one: appending bars never changes or removes an earlier event
// (a test checks this on random data). The price of that honesty is lag: a swing label appears k bars late.

/** Bars on each side that confirm a pivot (the "k" of the module). Pivots are strict extremes of [i - k, i + k]. */
export const SMC_PIVOT_K = 5;
/** Order-block candle search: how many bars back from the leg extreme to look for the last opposite-colour candle. */
export const OB_LOOKBACK = 5;
/** Smaller gaps than this fraction of ATR(14) are not reported as fair value gaps (noise). */
export const FVG_MIN_ATR = 0.1;

export type SmcPivot = { index: number; price: number; kind: "high" | "low"; confirmedIndex: number };
export type StructureEvent = { type: "BOS" | "CHoCH"; dir: "bull" | "bear"; /** Broken swing price. */ level: number; swingIndex: number; /** Bar whose CLOSE broke it. */ index: number };
export type Fvg = { dir: "bull" | "bear"; top: number; bottom: number; /** Bar that completed the 3-candle pattern. */ index: number; startIndex: number; /** First later bar that filled it (null = open). */ mitigatedIndex: number | null };
export type OrderBlock = { dir: "bull" | "bear"; top: number; bottom: number; /** The order-block candle. */ index: number; /** Structure break that created it. */ breakIndex: number; mitigatedIndex: number | null };
export type Sweep = { dir: "bull" | "bear"; /** Swept swing price. */ level: number; pivotIndex: number; index: number; /** Wick extreme beyond the level. */ extreme: number };
export type SmcLevel = { price: number; index: number; label: "Strong High" | "Weak High" | "Strong Low" | "Weak Low" };
export type SmcAnalysis = {
  k: number;
  pivots: SmcPivot[];
  structure: StructureEvent[];
  /** Trailing extremes since the last structure break; bearish: Strong High + Weak Low, bullish: Weak High + Strong Low. */
  levels: { trend: 1 | -1 | 0; top: SmcLevel | null; bottom: SmcLevel | null };
  fvg: Fvg[];
  orderBlocks: OrderBlock[];
  sweeps: Sweep[];
};

type Live = { index: number; price: number; active: boolean };

export function analyzeSmc(bars: Bar[], { k = SMC_PIVOT_K, fvgMinAtr = FVG_MIN_ATR }: { k?: number; fvgMinAtr?: number } = {}): SmcAnalysis {
  const n = bars.length;
  const highs = bars.map((b) => b.h);
  const lows = bars.map((b) => b.l);
  const ph = pivotIndexes(highs, "high", k, k);
  const pl = pivotIndexes(lows, "low", k, k);
  const pivots: SmcPivot[] = [
    ...ph.map((i) => ({ index: i, price: (bars[i] as Bar).h, kind: "high" as const, confirmedIndex: i + k })),
    ...pl.map((i) => ({ index: i, price: (bars[i] as Bar).l, kind: "low" as const, confirmedIndex: i + k })),
  ].sort((a, b) => a.confirmedIndex - b.confirmedIndex || a.index - b.index);
  const byConfirm = new Map<number, SmcPivot[]>();
  for (const p of pivots) byConfirm.set(p.confirmedIndex, [...(byConfirm.get(p.confirmedIndex) ?? []), p]);

  // ---- market structure (BOS / CHoCH) and liquidity sweeps, one pass ----
  const structure: StructureEvent[] = [];
  const sweeps: Sweep[] = [];
  let trend: 1 | -1 | 0 = 0;
  let lastHigh: Live | null = null;
  let lastLow: Live | null = null;
  const openHighs: Live[] = []; // confirmed pivot highs not yet swept or broken (sweep candidates)
  const openLows: Live[] = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i] as Bar;
    // sweeps use only pivots confirmed BEFORE this bar
    if (ok(b.c) && ok(b.h) && ok(b.l)) {
      for (let j = openHighs.length - 1; j >= 0; j--) {
        const p = openHighs[j] as Live;
        if (b.h > p.price) {
          if (b.c < p.price) sweeps.push({ dir: "bear", level: p.price, pivotIndex: p.index, index: i, extreme: b.h });
          openHighs.splice(j, 1); // swept (closed back inside) or broken (closed beyond): either way the level is consumed
        }
      }
      for (let j = openLows.length - 1; j >= 0; j--) {
        const p = openLows[j] as Live;
        if (b.l < p.price) {
          if (b.c > p.price) sweeps.push({ dir: "bull", level: p.price, pivotIndex: p.index, index: i, extreme: b.l });
          openLows.splice(j, 1);
        }
      }
    }
    // pivots confirmed at the close of this bar become usable from now on
    for (const p of byConfirm.get(i) ?? []) {
      const live: Live = { index: p.index, price: p.price, active: true };
      if (p.kind === "high") {
        lastHigh = live;
        openHighs.push({ ...live });
      } else {
        lastLow = live;
        openLows.push({ ...live });
      }
    }
    if (!ok(b.c)) continue;
    if (lastHigh?.active && b.c > lastHigh.price) {
      structure.push({ type: trend === -1 ? "CHoCH" : "BOS", dir: "bull", level: lastHigh.price, swingIndex: lastHigh.index, index: i });
      lastHigh.active = false;
      trend = 1;
    } else if (lastLow?.active && b.c < lastLow.price) {
      structure.push({ type: trend === 1 ? "CHoCH" : "BOS", dir: "bear", level: lastLow.price, swingIndex: lastLow.index, index: i });
      lastLow.active = false;
      trend = -1;
    }
  }

  // ---- Strong / Weak High and Low: trailing extremes since the last structure break ----
  let top: SmcLevel | null = null;
  let bottom: SmcLevel | null = null;
  const lastEv = structure[structure.length - 1];
  if (lastEv) {
    let hi = -Infinity;
    let hiIdx = lastEv.index;
    let lo = Infinity;
    let loIdx = lastEv.index;
    for (let i = lastEv.index; i < n; i++) {
      const b = bars[i] as Bar;
      if (ok(b.h) && b.h > hi) [hi, hiIdx] = [b.h, i];
      if (ok(b.l) && b.l < lo) [lo, loIdx] = [b.l, i];
    }
    if (Number.isFinite(hi) && Number.isFinite(lo)) {
      top = { price: hi, index: hiIdx, label: trend === -1 ? "Strong High" : "Weak High" };
      bottom = { price: lo, index: loIdx, label: trend === -1 ? "Weak Low" : "Strong Low" };
    }
  }

  // ---- fair value gaps (3-candle imbalance), with mitigation ----
  const a = atr(bars, 14);
  const fvg: Fvg[] = [];
  for (let i = 2; i < n; i++) {
    const [b0, b2] = [bars[i - 2] as Bar, bars[i] as Bar];
    if (![b0.h, b0.l, b2.h, b2.l].every(ok)) continue;
    const minGap = ok(a[i]) ? fvgMinAtr * (a[i] as number) : 0;
    if (b2.l > b0.h && b2.l - b0.h > minGap) fvg.push({ dir: "bull", bottom: b0.h, top: b2.l, index: i, startIndex: i - 2, mitigatedIndex: null });
    else if (b2.h < b0.l && b0.l - b2.h > minGap) fvg.push({ dir: "bear", top: b0.l, bottom: b2.h, index: i, startIndex: i - 2, mitigatedIndex: null });
  }
  for (const g of fvg) {
    for (let j = g.index + 1; j < n; j++) {
      const b = bars[j] as Bar;
      if (g.dir === "bull" ? ok(b.l) && b.l <= g.bottom : ok(b.h) && b.h >= g.top) {
        g.mitigatedIndex = j;
        break;
      }
    }
  }

  // ---- order blocks: the last opposite-colour candle of the leg that produced each structure break ----
  const orderBlocks: OrderBlock[] = [];
  for (const ev of structure) {
    const bull = ev.dir === "bull";
    let m = ev.swingIndex; // extreme of the leg between the broken swing and the break bar
    for (let i = ev.swingIndex; i <= ev.index; i++) {
      const b = bars[i] as Bar;
      if (bull ? b.l < (bars[m] as Bar).l : b.h > (bars[m] as Bar).h) m = i;
    }
    let c = m;
    for (let i = m; i >= Math.max(0, m - OB_LOOKBACK); i--) {
      const b = bars[i] as Bar;
      if (bull ? b.c < b.o : b.c > b.o) {
        c = i;
        break;
      }
    }
    const cb = bars[c] as Bar;
    const ob: OrderBlock = { dir: ev.dir, top: cb.h, bottom: cb.l, index: c, breakIndex: ev.index, mitigatedIndex: null };
    for (let j = ev.index + 1; j < n; j++) {
      const b = bars[j] as Bar;
      if (bull ? ok(b.c) && b.c < ob.bottom : ok(b.c) && b.c > ob.top) {
        ob.mitigatedIndex = j;
        break;
      }
    }
    orderBlocks.push(ob);
  }

  return { k, pivots, structure, levels: { trend, top, bottom }, fvg, orderBlocks, sweeps };
}

/** The `max` most recent still-open fair value gaps (newest last). */
export const openFvgs = (s: SmcAnalysis, max = 6): Fvg[] => s.fvg.filter((g) => g.mitigatedIndex === null).slice(-max);
/** The `max` most recent unmitigated order blocks per side (newest last). */
export function recentOrderBlocks(s: SmcAnalysis, perSide = 2): OrderBlock[] {
  const open = s.orderBlocks.filter((o) => o.mitigatedIndex === null);
  return [...open.filter((o) => o.dir === "bull").slice(-perSide), ...open.filter((o) => o.dir === "bear").slice(-perSide)].sort((a, b) => a.index - b.index);
}
