// Ranking for the global search (pure, tested). Code prefix first, then name prefix, then contains.

export type SearchItem = { code: string; label: string; href: string; kind: string };

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function rankSearch(items: SearchItem[], query: string, limit = 12): SearchItem[] {
  const q = fold(query.trim());
  if (!q) return items.filter((i) => i.kind !== "Acción").slice(0, limit);
  const scored: { it: SearchItem; s: number }[] = [];
  for (const it of items) {
    const code = fold(it.code);
    const label = fold(it.label);
    const s = code === q ? 0 : code.startsWith(q) ? 1 : label.startsWith(q) ? 2 : label.split(/\s+/).some((w) => w.startsWith(q)) ? 3 : label.includes(q) || code.includes(q) ? 4 : -1;
    if (s >= 0) scored.push({ it, s });
  }
  return scored.sort((a, b) => a.s - b.s || a.it.code.length - b.it.code.length || a.it.code.localeCompare(b.it.code)).slice(0, limit).map((x) => x.it);
}
