// The whole index in one table (pure helpers): filter, sort, and the weekly market map by sector.

export type UniverseRow = {
  symbol: string;
  name: string | null;
  sector: string | null;
  eligible: boolean | null;
  conv_rank: number | null;
  fund_rank: number | null;
  mom_rank: number | null;
  watch: boolean;
  missing: string[];
  ret1w: number | null;
};

export type UniverseFilter = { q?: string; sector?: string; eligible?: "all" | "yes" | "no" | "watch"; sort?: SortKey; dir?: "asc" | "desc" };
export type SortKey = "conv_rank" | "fund_rank" | "mom_rank" | "symbol" | "ret1w";

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function filterUniverse(rows: UniverseRow[], f: UniverseFilter): UniverseRow[] {
  const q = f.q ? fold(f.q.trim()) : "";
  const out = rows.filter(
    (r) =>
      (!q || fold(r.symbol).startsWith(q) || fold(r.name ?? "").includes(q)) &&
      (!f.sector || r.sector === f.sector) &&
      (f.eligible === undefined || f.eligible === "all" || (f.eligible === "yes" ? r.eligible === true : f.eligible === "no" ? r.eligible !== true : r.watch)),
  );
  const key = f.sort ?? "conv_rank";
  const dir = f.dir ?? (key === "symbol" ? "asc" : "desc");
  const sign = dir === "asc" ? 1 : -1;
  return out.sort((a, b) => {
    if (key === "symbol") return sign * a.symbol.localeCompare(b.symbol);
    const x = a[key];
    const y = b[key];
    if (x === null && y === null) return a.symbol.localeCompare(b.symbol);
    if (x === null) return 1; // missing values always last
    if (y === null) return -1;
    return sign * (x - y) || a.symbol.localeCompare(b.symbol);
  });
}

export type SectorMove = { sector: string; median: number | null; up: number; down: number; tiles: { symbol: string; ret: number | null }[] };

/** Return of each stock between two closes, grouped by sector (sectors by median return, best first). */
export function marketMap(rows: { symbol: string; sector: string | null }[], from: Record<string, number>, to: Record<string, number>): SectorMove[] {
  const by = new Map<string, { symbol: string; ret: number | null }[]>();
  for (const r of rows) {
    const a = from[r.symbol];
    const b = to[r.symbol];
    const ret = a && b ? b / a - 1 : null;
    const k = r.sector ?? "Sin sector";
    by.set(k, [...(by.get(k) ?? []), { symbol: r.symbol, ret }]);
  }
  const med = (xs: number[]) => {
    if (!xs.length) return null;
    const s = [...xs].sort((p, q) => p - q);
    return s.length % 2 ? (s[(s.length - 1) / 2] as number) : ((s[s.length / 2 - 1] as number) + (s[s.length / 2] as number)) / 2;
  };
  return [...by.entries()]
    .map(([sector, tiles]) => {
      const xs = tiles.map((t) => t.ret).filter((x): x is number => x !== null);
      return { sector, median: med(xs), up: xs.filter((x) => x > 0).length, down: xs.filter((x) => x < 0).length, tiles: tiles.sort((p, q) => (q.ret ?? -Infinity) - (p.ret ?? -Infinity)) };
    })
    .sort((a, b) => (b.median ?? -Infinity) - (a.median ?? -Infinity));
}

/** Watch-list names closest to the pullback setup: fewest missing rules, then smallest summed distance. */
export function nearestSetups<T extends { missing_rules: string[] | null; distance: Record<string, { distance?: number | null }> | null }>(wl: T[], n = 5): T[] {
  const gap = (w: T) => Object.values(w.distance ?? {}).reduce((s, d) => s + (typeof d.distance === "number" ? d.distance : 0), 0);
  return [...wl].sort((a, b) => (a.missing_rules?.length ?? 9) - (b.missing_rules?.length ?? 9) || gap(a) - gap(b)).slice(0, n);
}
