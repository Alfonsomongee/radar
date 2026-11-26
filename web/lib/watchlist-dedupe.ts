/** Filters to preferredRunId when present, then deduplicates watchlist rows by symbol preserving order. */
export function dedupeWatchlist<T extends { symbol: string; run_id?: string | null }>(
  items: readonly T[],
  preferredRunId?: string | null,
): T[] {
  const pool =
    preferredRunId && items.some((x) => x.run_id === preferredRunId)
      ? items.filter((x) => x.run_id === preferredRunId)
      : items;
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of pool) {
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    out.push(item);
  }
  return out;
}
