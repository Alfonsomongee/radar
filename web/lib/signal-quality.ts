// Quality of the radar's signals (PROPUESTA_MEJORAS_2, R5), pure: distribution of results in R,
// average win and loss, time in position, exits by rule, and calibration of the ConvictionScore
// (do higher scores do better?). Descriptive; reviews of the strategy go through STRATEGY §11.
import { type OutcomeLike, resultR, type SignalLike } from "./performance";
import type { SignalEvent } from "./signals";

export const R_BINS = [
  { label: "< −1R", lo: -Infinity, hi: -1 },
  { label: "−1R a 0", lo: -1, hi: 0 },
  { label: "0 a +1R", lo: 0, hi: 1 },
  { label: "+1R a +2R", lo: 1, hi: 2 },
  { label: "+2R a +3R", lo: 2, hi: 3 },
  { label: "≥ +3R", lo: 3, hi: Infinity },
] as const;

export const CALIBRATION_HORIZON = 63; // sessions
export const MIN_CALIBRATION = 9; // three per band at least

type QSignal = SignalLike & { score: number | null };

export type Quality = {
  closed: number;
  avgWinR: number | null;
  avgLossR: number | null;
  payoff: number | null; // avg win / |avg loss|
  medianR: number | null;
  bestR: number | null;
  worstR: number | null;
  histogram: { label: string; n: number }[];
  medianDays: number | null; // calendar days from fill to exit
  exits: { rule: string; n: number; avgR: number }[];
  calibration: { band: string; n: number; minScore: number; maxScore: number; meanR: number | null; meanExcess: number | null }[] | null;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}
const days = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 86_400_000);

export function signalQuality(sigs: QSignal[], events: SignalEvent[], outs: OutcomeLike[]): Quality {
  const by = new Map<string, SignalEvent[]>();
  for (const e of events) by.set(e.signal_id, [...(by.get(e.signal_id) ?? []), e]);
  const rOf = new Map<string, number>();
  const hold: number[] = [];
  const exits = new Map<string, number[]>();
  for (const s of sigs) {
    const ev = by.get(s.id) ?? [];
    const r = resultR(s, ev);
    if (r === null) continue;
    rOf.set(s.id, r);
    const t = ev.find((e) => e.type === "TRIGGERED");
    const c = ev.find((e) => e.type === "CLOSED");
    if (t && c) hold.push(days(t.ts, c.ts));
    const rule = typeof c?.detail?.rule === "string" ? (c.detail.rule as string) : "otra";
    exits.set(rule, [...(exits.get(rule) ?? []), r]);
  }
  const rs = [...rOf.values()];
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r < 0);
  const avgWinR = mean(wins);
  const avgLossR = mean(losses);

  const excessOf = new Map<string, number>();
  for (const o of outs) {
    if (o.horizon === CALIBRATION_HORIZON && o.ret_usd != null && o.spy_ret_usd != null) excessOf.set(o.signal_id, o.ret_usd - o.spy_ret_usd);
  }
  const scored = sigs.filter((s): s is QSignal & { score: number } => s.score !== null && (rOf.has(s.id) || excessOf.has(s.id))).sort((a, b) => a.score - b.score);
  let calibration: Quality["calibration"] = null;
  if (scored.length >= MIN_CALIBRATION) {
    const k = scored.length;
    const cuts = [0, Math.floor(k / 3), Math.floor((2 * k) / 3), k];
    calibration = ["Puntuación baja", "Media", "Alta"].map((band, i) => {
      const g = scored.slice(cuts[i], cuts[i + 1]);
      return {
        band,
        n: g.length,
        minScore: (g[0] as { score: number }).score,
        maxScore: (g[g.length - 1] as { score: number }).score,
        meanR: mean(g.flatMap((s) => (rOf.has(s.id) ? [rOf.get(s.id) as number] : []))),
        meanExcess: mean(g.flatMap((s) => (excessOf.has(s.id) ? [excessOf.get(s.id) as number] : []))),
      };
    });
  }

  return {
    closed: rs.length,
    avgWinR,
    avgLossR,
    payoff: avgWinR !== null && avgLossR !== null && avgLossR < 0 ? avgWinR / -avgLossR : null,
    medianR: median(rs),
    bestR: rs.length ? Math.max(...rs) : null,
    worstR: rs.length ? Math.min(...rs) : null,
    histogram: R_BINS.map((b) => ({ label: b.label, n: rs.filter((r) => r >= b.lo && r < b.hi).length })),
    medianDays: median(hold),
    exits: [...exits].map(([rule, xs]) => ({ rule, n: xs.length, avgR: mean(xs) as number })).sort((a, b) => b.n - a.n),
    calibration,
  };
}
