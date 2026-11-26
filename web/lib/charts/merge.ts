import type { Bar } from "./types";

// Reconciliation of the stored daily series (`prices_daily`, split-adjusted) with Alpaca `adjustment=split`.

const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

export type Coherence = { ok: boolean; overlap: number; maxRelDiff: number; worstDate: string | null };

/** Compares closes of the same date in both series. `ok = false` when any day differs by more than `tol` (default 1 %):
 * a split applied by only one side (NVDA 10:1) shows up as a ~900 % gap. With no overlapping day there is no evidence: `ok` stays true. */
export function checkSplitCoherence(base: Bar[], other: Bar[], tol = 0.01): Coherence {
  const ref = new Map(base.map((b) => [day(b.t), b.c]));
  let overlap = 0;
  let maxRelDiff = 0;
  let worstDate: string | null = null;
  for (const b of other) {
    const d = day(b.t);
    const c = ref.get(d);
    if (c === undefined || c <= 0) continue;
    overlap++;
    const rel = Math.abs(b.c - c) / c;
    if (rel > maxRelDiff) {
      maxRelDiff = rel;
      worstDate = d;
    }
  }
  return { ok: maxRelDiff <= tol, overlap, maxRelDiff, worstDate };
}

export type TailMerge = { bars: Bar[]; coherence: Coherence; appended: number; merged: boolean };

/** Appends the Alpaca bars dated AFTER the last stored day (the stored history always wins). If the overlap is incoherent
 * nothing is mixed (`merged = false`, `bars` = base) and the caller must use the full Alpaca series instead. */
export function mergeDailyTail(base: Bar[], tail: Bar[], tol = 0.01): TailMerge {
  const coherence = checkSplitCoherence(base, tail, tol);
  if (!coherence.ok) return { bars: base, coherence, appended: 0, merged: false };
  const last = base.length ? (base[base.length - 1] as Bar).t : -Infinity;
  const extra = tail.filter((b) => b.t > last);
  return { bars: [...base, ...extra], coherence, appended: extra.length, merged: true };
}
