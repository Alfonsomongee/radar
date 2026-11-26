// Cost of each filter (STRATEGY §10 shadows): what the signals blocked by each veto, limit or
// the regime did afterwards, against the actionable ones. Pure. A signal blocked by several
// rules ("M5,M9") counts for each. Data to measure the filters before any ADR, never a rule.
import { type OutcomeLike, type SignalLike, summarize } from "./performance";
import type { SignalEvent } from "./signals";

export const COST_HORIZON = 63; // sessions (~13 weeks), one of the stored outcome horizons
export const MIN_SAMPLE = 20; // below this, no verdict

export type FilterCost = {
  key: string; // "operable" or the rule code
  signals: number;
  closed: number;
  expectancyR: number | null;
  n: number; // signals with an outcome at COST_HORIZON
  excess: number | null; // mean return − SPY (USD) at COST_HORIZON
  diff: number | null; // excess − excess of the actionable signals
  t: number | null; // Welch t of that difference
  verdict: "insuficiente" | "cuesta" | "protege" | "sin diferencia" | null;
};

function stats(xs: number[]) {
  const n = xs.length;
  const mean = n ? xs.reduce((a, b) => a + b, 0) / n : null;
  const v = n > 1 && mean !== null ? xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : null;
  return { n, mean, v };
}

/** Welch t statistic of mean(a) − mean(b); null without two values on each side. */
export function welch(a: number[], b: number[]): number | null {
  const x = stats(a);
  const y = stats(b);
  if (x.mean === null || y.mean === null || x.v === null || y.v === null) return null;
  const se = Math.sqrt(x.v / x.n + y.v / y.n);
  return se > 0 ? (x.mean - y.mean) / se : null;
}

export function ruleCodes(blockedBy: string | null): string[] {
  if (blockedBy === null) return ["operable"];
  return blockedBy.split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
}

export function filterCosts(sigs: (SignalLike & { id: string })[], events: SignalEvent[], outs: OutcomeLike[]): FilterCost[] {
  const excessOf = new Map<string, number>();
  for (const o of outs) {
    if (o.horizon === COST_HORIZON && o.ret_usd != null && o.spy_ret_usd != null) excessOf.set(o.signal_id, o.ret_usd - o.spy_ret_usd);
  }
  const groups = new Map<string, (SignalLike & { id: string })[]>();
  for (const s of sigs) for (const k of ruleCodes(s.blocked_by)) groups.set(k, [...(groups.get(k) ?? []), s]);
  const xs = (g: (SignalLike & { id: string })[]) => g.flatMap((s) => (excessOf.has(s.id) ? [excessOf.get(s.id) as number] : []));
  const base = xs(groups.get("operable") ?? []);
  const baseMean = stats(base).mean;
  const keys = [...groups.keys()].sort((a, b) => (a === "operable" ? -1 : b === "operable" ? 1 : a.localeCompare(b)));
  return keys.map((key) => {
    const g = groups.get(key) ?? [];
    const sm = summarize(g, events);
    const e = xs(g);
    const st = stats(e);
    const isBase = key === "operable";
    const diff = !isBase && st.mean !== null && baseMean !== null ? st.mean - baseMean : null;
    const t = isBase ? null : welch(e, base);
    let verdict: FilterCost["verdict"] = null;
    if (!isBase) {
      if (e.length < MIN_SAMPLE || base.length < MIN_SAMPLE || t === null) verdict = "insuficiente";
      else if (t >= 2) verdict = "cuesta"; // blocked signals did better: the filter costs return
      else if (t <= -2) verdict = "protege";
      else verdict = "sin diferencia";
    }
    return { key, signals: g.length, closed: sm.closed, expectancyR: sm.expectancyR, n: st.n, excess: st.mean, diff, t, verdict };
  });
}
