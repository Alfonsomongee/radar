// Target allocation and deviation in percentage points (docs/PORTFOLIO.md §8, ANALYZER.md §2).
// Scopes: 'nucleo' (weights of the core funds), 'bucket' (vida | medio | largo) and 'type'.
// The weights of one scope must add up to 100 %: otherwise the page shows an explicit warning.
import { D, type Dec, ZERO } from "./money";

export type TargetRow = { scope: "nucleo" | "bucket" | "type"; scope_id: string; target_pct: string; valid_from: string };

export const TARGET_TOLERANCE = D("0.0001"); // pp; target_pct has 4 decimals

/** The target in force on `asOf` for every (scope, id): the latest valid_from not after it. */
export function currentTargets(rows: TargetRow[], asOf: string): TargetRow[] {
  const best = new Map<string, TargetRow>();
  for (const r of rows) {
    if (r.valid_from > asOf) continue;
    const k = `${r.scope}|${r.scope_id}`;
    const cur = best.get(k);
    if (!cur || r.valid_from > cur.valid_from) best.set(k, r);
  }
  return [...best.values()];
}

export type ScopeCheck = { scope: TargetRow["scope"]; sum: Dec; ok: boolean; count: number };

/** Sum of the targets of each scope present in `rows` and whether it is 100 %. */
export function checkTargets(rows: TargetRow[]): ScopeCheck[] {
  const sums = new Map<TargetRow["scope"], { sum: Dec; count: number }>();
  for (const r of rows) {
    const cur = sums.get(r.scope) ?? { sum: ZERO, count: 0 };
    sums.set(r.scope, { sum: cur.sum.plus(D(r.target_pct)), count: cur.count + 1 });
  }
  return [...sums.entries()].map(([scope, { sum, count }]) => ({ scope, sum, count, ok: sum.minus(100).abs().lte(TARGET_TOLERANCE) }));
}

export type Deviation = { id: string; actualPct: Dec; targetPct: Dec | null; diffPp: Dec | null };

/**
 * Deviation in pp = actual weight − target. `values` are market values per id (any currency unit,
 * same for all); the weight is value / Σ values. Ids with a target but no value count as 0 %.
 * An id without a target has `targetPct = null` (the analyzer treats it as "define tu objetivo").
 */
export function deviations(values: Map<string, Dec>, targets: TargetRow[]): Deviation[] {
  let total = ZERO;
  for (const v of values.values()) total = total.plus(v);
  const tgt = new Map(targets.map((t) => [t.scope_id, D(t.target_pct)]));
  const ids = new Set([...values.keys(), ...tgt.keys()]);
  const out: Deviation[] = [];
  for (const id of ids) {
    const actual = total.isZero() ? ZERO : (values.get(id) ?? ZERO).div(total).times(100);
    const target = tgt.get(id) ?? null;
    out.push({ id, actualPct: actual, targetPct: target, diffPp: target === null ? null : actual.minus(target) });
  }
  return out.sort((a, b) => (b.diffPp?.abs() ?? ZERO).comparedTo(a.diffPp?.abs() ?? ZERO));
}

export type Band = { lowerPct: number; upperPct: number; outside: boolean };

/** Rebalancing band "5/25": ±5 pp or ±25 % of the target, whichever is smaller (a 4 % target
 * gets ±1 pp, a 60 % target ±5 pp). Outside the band it is time to act (with new money first). */
export function band(actualPct: number, targetPct: number): Band {
  const w = Math.min(5, 0.25 * targetPct);
  const lowerPct = Math.max(0, targetPct - w);
  const upperPct = Math.min(100, targetPct + w);
  return { lowerPct, upperPct, outside: actualPct < lowerPct - 1e-9 || actualPct > upperPct + 1e-9 };
}

/**
 * Money needed to bring an underweight class back to its target **without selling**: contribute C
 * so that every class ends at or above target. With total T and class values v, it is the largest
 * v_k / t_k − T over the classes with a target > 0 (0 if none is over its target).
 */
export function contributionToTarget(values: Map<string, number>, targetsPct: Map<string, number>): { amount: number; split: Map<string, number> } {
  const total = [...values.values()].reduce((s, v) => s + v, 0);
  let need = total;
  for (const [k, t] of targetsPct) if (t > 0) need = Math.max(need, (values.get(k) ?? 0) / (t / 100));
  const amount = Math.max(0, need - total);
  const split = new Map<string, number>();
  for (const [k, t] of targetsPct) {
    const x = (t / 100) * need - (values.get(k) ?? 0);
    if (x > 1e-9) split.set(k, x);
  }
  return { amount, split };
}
