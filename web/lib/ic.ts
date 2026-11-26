// Live information coefficient (STRATEGY §11): Spearman rank correlation, per weekly
// cross-section, between ConvictionScore (and each block z) and the forward return over
// `review.ic_horizon_weeks` (13). Pure functions. Informational: it does NOT flip the strategy
// to "en revisión" (the exact trigger wording is an open question, see ROADMAP notes).

export const IC_HORIZON_WEEKS = 13;
export const IC_WINDOW_WEEKS = 26;
export const FACTORS = ["conviction", "Z_Q", "Z_V", "Z_S", "Z_M", "Z_T"] as const;
export type Factor = (typeof FACTORS)[number];

export const FACTOR_LABEL: Record<Factor, string> = {
  conviction: "ConvictionScore",
  Z_Q: "Calidad (Z_Q)",
  Z_V: "Valoración (Z_V)",
  Z_S: "Solidez (Z_S)",
  Z_M: "Momentum (Z_M)",
  Z_T: "Tendencia (Z_T)",
};

/** Average ranks (ties share the mean rank), 1-based. */
export function ranks(xs: number[]): number[] {
  const sorted = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(xs.length).fill(0);
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]?.v === sorted[i]?.v) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[sorted[k]?.i ?? 0] = r;
    i = j + 1;
  }
  return out;
}

/** Spearman rho; null with fewer than 3 pairs or no variance on either side. */
export function spearman(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 3) return null;
  const a = ranks(x);
  const b = ranks(y);
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = (a[i] ?? 0) - ma;
    const db = (b[i] ?? 0) - mb;
    sab += da * db;
    saa += da ** 2;
    sbb += db ** 2;
  }
  return saa === 0 || sbb === 0 ? null : sab / Math.sqrt(saa * sbb);
}

export type ScoreLike = { symbol: string; eligible: boolean; conviction: number | null; z: Record<string, number | null> | null };
export type IcWeek = { as_of: string; n: number; ic: Record<Factor, number | null> };

const value = (s: ScoreLike, f: Factor): number | null => (f === "conviction" ? s.conviction : (s.z?.[f] ?? null));

/** Forward return per symbol from two close snapshots (start and end of the horizon). */
export function forwardReturns(start: Record<string, number>, end: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [sym, p0] of Object.entries(start)) {
    const p1 = end[sym];
    if (p0 > 0 && p1 !== undefined && p1 > 0) out[sym] = p1 / p0 - 1;
  }
  return out;
}

/** IC of each factor over the eligible universe of one week. */
export function icWeek(asOf: string, scores: ScoreLike[], fwd: Record<string, number>): IcWeek {
  const elig = scores.filter((s) => s.eligible && fwd[s.symbol] !== undefined);
  const ic = {} as Record<Factor, number | null>;
  for (const f of FACTORS) {
    const pairs = elig.flatMap((s) => {
      const v = value(s, f);
      const r = fwd[s.symbol];
      return v === null || !Number.isFinite(v) || r === undefined ? [] : [{ v, r }];
    });
    ic[f] = spearman(pairs.map((p) => p.v), pairs.map((p) => p.r));
  }
  return { as_of: asOf, n: elig.length, ic };
}

export type IcSummary = { weeks: number; mean: number | null; nonPositiveStreak: number };

/** Mean IC over the last `window` weeks and the trailing run of weeks with IC <= 0 (oldest first). */
export function summarizeIc(series: (number | null)[], window = IC_WINDOW_WEEKS): IcSummary {
  const v = series.filter((x): x is number => x !== null);
  const last = v.slice(-window);
  let streak = 0;
  for (let i = v.length - 1; i >= 0 && (v[i] ?? 1) <= 0; i--) streak++;
  return { weeks: v.length, mean: last.length ? last.reduce((s, x) => s + x, 0) / last.length : null, nonPositiveStreak: streak };
}
