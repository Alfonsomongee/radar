export type LinePoint = { date: string; value: number };

/** Keeps finite numeric points, deduplicates identical dates (last wins), and sorts strictly ascending by ISO date. */
export function normalizeLinePoints(points: readonly LinePoint[]): LinePoint[] {
  const byDate = new Map<string, number>();
  for (const p of points) {
    if (!p.date || !Number.isFinite(p.value)) continue;
    byDate.set(p.date, p.value);
  }
  return Array.from(byDate.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, value]) => ({ date, value }));
}
