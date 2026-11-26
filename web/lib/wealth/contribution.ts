// «Aportación inteligente»: how to split a new contribution between the core funds so that the weights end
// as close as possible to the target allocation, buying only (never selling: selling funds is taxed).
// Same idea as rule N1 of the analyzer (the most underweight fund first), extended to an amount.
// Minimises the sum of squared deviations from target with a_i >= 0 and sum a_i = amount (water-filling):
// a_i = max(0, t_i * T - v_i - λ), with λ found by bisection. Pure.

export type FundValue = { id: string; valueEur: number };
export type FundTarget = { id: string; targetPct: number };
export type Allocation = { id: string; amountEur: number; beforePct: number; afterPct: number; targetPct: number };
export type Plan = { allocations: Allocation[]; amountEur: number; unassignedEur: number; warnings: string[] };

export function planContribution(values: FundValue[], targets: FundTarget[], amountEur: number, opts: { minOrderEur?: number; stepEur?: number } = {}): Plan {
  const step = opts.stepEur ?? 1;
  const minOrder = opts.minOrderEur ?? 0;
  const warnings: string[] = [];
  const tgt = new Map(targets.map((t) => [t.id, t.targetPct]));
  const sumTargets = targets.reduce((s, t) => s + t.targetPct, 0);
  if (Math.abs(sumTargets - 100) > 0.01) warnings.push(`Los objetivos del núcleo suman ${sumTargets.toFixed(2)} %, no 100 %: el reparto se hace sobre esos pesos normalizados.`);
  const ids = [...new Set([...values.map((v) => v.id), ...targets.map((t) => t.id)])];
  const val = new Map(values.map((v) => [v.id, Math.max(0, v.valueEur)]));
  const w = (id: string) => (sumTargets > 0 ? (tgt.get(id) ?? 0) / sumTargets : 0);
  for (const id of ids) if (!tgt.has(id)) warnings.push("Hay un fondo del núcleo sin objetivo: no recibe aportación.");

  const before = ids.reduce((s, id) => s + (val.get(id) ?? 0), 0);
  const total = before + Math.max(0, amountEur);
  const gap = (id: string) => w(id) * total - (val.get(id) ?? 0);

  let raw = new Map<string, number>();
  if (amountEur > 0 && sumTargets > 0) {
    const fill = (lambda: number) => new Map(ids.map((id) => [id, w(id) > 0 ? Math.max(0, gap(id) - lambda) : 0]));
    const sum = (m: Map<string, number>) => [...m.values()].reduce((s, x) => s + x, 0);
    let lo = Math.min(0, ...ids.map(gap)) - amountEur;
    let hi = Math.max(0, ...ids.map(gap));
    for (let k = 0; k < 200; k++) {
      const mid = (lo + hi) / 2;
      if (sum(fill(mid)) > amountEur) lo = mid;
      else hi = mid;
    }
    raw = fill(hi);
    // Orders below the broker's minimum are dropped and the money goes to the rest (repeat until stable).
    if (minOrder > 0) {
      for (let k = 0; k < ids.length; k++) {
        const small = [...raw.entries()].filter(([, a]) => a > 0 && a < minOrder).sort((a, b) => a[1] - b[1])[0];
        if (!small) break;
        raw.set(small[0], 0);
        const rest = ids.filter((id) => (raw.get(id) ?? 0) > 0);
        const restGap = rest.reduce((s, id) => s + Math.max(0, gap(id)), 0);
        const free = amountEur - sum(raw);
        for (const id of rest) raw.set(id, (raw.get(id) ?? 0) + (restGap > 0 ? (free * Math.max(0, gap(id))) / restGap : free / rest.length));
      }
    }
  }

  // Round down to the step, then hand out the remaining whole steps by largest remainder: the total never
  // exceeds the amount (what does not fit in a whole step stays unassigned).
  const units = amountEur > 0 ? Math.floor(amountEur / step + 1e-9) : 0;
  const base = new Map(ids.map((id) => [id, Math.floor((raw.get(id) ?? 0) / step + 1e-9)]));
  let left = units - [...base.values()].reduce((s, x) => s + x, 0);
  const byRemainder = ids
    .filter((id) => (raw.get(id) ?? 0) > 0)
    .sort((x, y) => (raw.get(y) ?? 0) / step - (base.get(y) ?? 0) - ((raw.get(x) ?? 0) / step - (base.get(x) ?? 0)));
  for (let k = 0; left > 0 && byRemainder.length; k++, left--) {
    const id = byRemainder[k % byRemainder.length] as string;
    base.set(id, (base.get(id) ?? 0) + 1);
  }
  const rounded = new Map(ids.map((id) => [id, (base.get(id) ?? 0) * step]));
  const assigned = [...rounded.values()].reduce((s, x) => s + x, 0);
  const allocations = ids
    .map((id) => {
      const v0 = val.get(id) ?? 0;
      const a = rounded.get(id) ?? 0;
      return {
        id,
        amountEur: a,
        beforePct: before > 0 ? (v0 / before) * 100 : 0,
        afterPct: before + assigned > 0 ? ((v0 + a) / (before + assigned)) * 100 : 0,
        targetPct: w(id) * 100,
      };
    })
    .sort((a, b) => b.amountEur - a.amountEur);
  return { allocations, amountEur, unassignedEur: Math.max(0, amountEur - assigned), warnings: [...new Set(warnings)] };
}

/**
 * Real (look-through) exposure to one company: the shares held directly plus the part of each fund invested
 * in it (weight typed from the factsheet). Returns null when no fund has the weight recorded.
 */
export function lookThrough(directEur: number, funds: { valueEur: number; weightPct: number | null }[], totalEur: number): { directEur: number; viaFundsEur: number; totalEur: number; pctOfWealth: number | null } | null {
  const known = funds.filter((f) => f.weightPct !== null);
  if (!known.length) return null;
  const via = known.reduce((s, f) => s + (f.valueEur * (f.weightPct as number)) / 100, 0);
  const sum = directEur + via;
  return { directEur, viaFundsEur: via, totalEur: sum, pctOfWealth: totalEur > 0 ? (sum / totalEur) * 100 : null };
}
