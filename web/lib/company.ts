// Company page helpers (pure): eligibility labels, comparison with the sector, quarterly lines,
// SEC filing labels. They describe what the radar already computed; no new rule lives here.

/** Plain-language name of each eligibility rule (STRATEGY §3, G1–G7). */
export const G_LABEL: Record<string, string> = {
  G1: "Universo y liquidez (miembro del índice, fuera de financieras e inmobiliarias, ≥ 260 sesiones, ADV50 ≥ 20 M$)",
  G2: "Datos suficientes y al día (≥ 5 ejercicios, último informe ≤ 200 días, sin banderas)",
  G3: "Rentable y genera caja (EBIT y flujo operativo TTM > 0)",
  G4: "Solvencia (deuda neta/EBITDA ≤ 3,5 y cobertura de intereses ≥ 4)",
  G5: "Piotroski ≥ 4",
  G6: "Dilución controlada (acciones diluidas: CAGR a 3 años ≤ 5 %)",
  G7: "Sin doble alarma forense (Beneish y accruals)",
};

export type MetricSpec = { key: string; label: string; higherBetter: boolean; kind: "pct" | "x" | "n" };

/** Metrics compared with the sector, all from metrics_snapshot (STRATEGY §4.2 names). */
export const SECTOR_METRICS: MetricSpec[] = [
  { key: "roic_ttm", label: "ROIC", higherBetter: true, kind: "pct" },
  { key: "gp_assets", label: "Beneficio bruto / activos", higherBetter: true, kind: "pct" },
  { key: "om_ttm", label: "Margen operativo", higherBetter: true, kind: "pct" },
  { key: "fcf_margin", label: "Margen de caja libre", higherBetter: true, kind: "pct" },
  { key: "F5", label: "Rentabilidad de la caja libre (FCF/EV)", higherBetter: true, kind: "pct" },
  { key: "F6", label: "EBIT / EV", higherBetter: true, kind: "pct" },
  { key: "net_debt_to_ebitda", label: "Deuda neta / EBITDA", higherBetter: false, kind: "x" },
  { key: "diluted_shares_cagr_3y", label: "Variación de acciones (3 años, anual)", higherBetter: false, kind: "pct" },
];

export type SectorRank = { key: string; label: string; kind: MetricSpec["kind"]; value: number | null; median: number | null; percentile: number | null; n: number };

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/**
 * Where the company stands among its sector peers for each metric: percentile in [0, 1] where 1 is
 * the best of the sector (direction from `higherBetter`), ties counted half. Needs ≥ 5 peers with data.
 */
export function sectorRanks(target: Record<string, unknown>, peers: Record<string, unknown>[], specs: MetricSpec[] = SECTOR_METRICS): SectorRank[] {
  return specs.map((s) => {
    const v = target[s.key];
    const xs = peers.map((p) => p[s.key]).filter(finite).sort((a, b) => a - b);
    const median = xs.length ? (xs.length % 2 ? (xs[(xs.length - 1) / 2] as number) : ((xs[xs.length / 2 - 1] as number) + (xs[xs.length / 2] as number)) / 2) : null;
    if (!finite(v) || xs.length < 5) return { key: s.key, label: s.label, kind: s.kind, value: finite(v) ? v : null, median, percentile: null, n: xs.length };
    const below = xs.filter((x) => x < v).length;
    const equal = xs.filter((x) => x === v).length;
    const p = (below + equal / 2) / xs.length;
    return { key: s.key, label: s.label, kind: s.kind, value: v, median, percentile: s.higherBetter ? p : 1 - p, n: xs.length };
  });
}

export type FundRow = { period_end: string; fiscal_period: string; accepted_at: string; data: { flows?: Record<string, number | null> } };
export type QuarterLine = { period_end: string; revenue: number | null; operating_income: number | null; net_income: number | null; fcf: number | null; om: number | null };

/** Last `n` quarters as first published-or-restated (latest accepted version of each period), newest first. */
export function quarterLines(rows: FundRow[], n = 8): QuarterLine[] {
  const latest = new Map<string, FundRow>();
  for (const r of rows) {
    if (r.fiscal_period !== "Q") continue;
    const cur = latest.get(r.period_end);
    if (!cur || r.accepted_at > cur.accepted_at) latest.set(r.period_end, r);
  }
  return [...latest.values()]
    .sort((a, b) => b.period_end.localeCompare(a.period_end))
    .slice(0, n)
    .map((r) => {
      const f = r.data.flows ?? {};
      const g = (k: string) => (finite(f[k]) ? (f[k] as number) : null);
      const rev = g("revenue");
      const ebit = g("operating_income");
      const cfo = g("cfo");
      const capex = g("capex");
      return { period_end: r.period_end, revenue: rev, operating_income: ebit, net_income: g("net_income"), fcf: cfo !== null && capex !== null ? cfo - capex : null, om: rev && ebit !== null ? ebit / rev : null };
    });
}

/** Year-over-year change of a quarterly line (same quarter a year earlier, ±20 days). */
export function yoy(lines: QuarterLine[], key: "revenue" | "operating_income" | "net_income" | "fcf", i: number): number | null {
  const cur = lines[i];
  if (!cur) return null;
  const t = Date.parse(cur.period_end) - 365 * 86_400_000;
  const prev = lines.find((l) => Math.abs(Date.parse(l.period_end) - t) <= 20 * 86_400_000);
  const a = cur[key];
  const b = prev?.[key];
  return a === null || b === null || b === undefined || b === 0 ? null : (a - b) / Math.abs(b);
}

const FORM: Record<string, string> = {
  "10-K": "Informe anual (10-K)",
  "10-K/A": "Informe anual corregido (10-K/A)",
  "10-KT": "Informe de transición (10-KT)",
  "10-Q": "Informe trimestral (10-Q)",
  "10-Q/A": "Informe trimestral corregido (10-Q/A)",
  "8-K": "Hecho relevante (8-K)",
};
export const formLabel = (f: string) => FORM[f] ?? f;

/** 8-K items kept by the pipeline (EVENT_ITEMS), in plain Spanish. */
export const ITEM_LABEL: Record<string, string> = {
  "1.01": "acuerdo material",
  "1.02": "fin de un acuerdo material",
  "1.03": "quiebra o administración concursal",
  "2.01": "compra o venta de activos relevante",
  "2.02": "resultados",
  "2.05": "costes de reestructuración",
  "2.06": "deterioro de activos",
  "3.01": "aviso de exclusión de cotización",
  "4.01": "cambio de auditor",
  "4.02": "los estados financieros anteriores dejan de ser fiables",
  "5.01": "cambio de control",
  "5.02": "cambio de consejeros o directivos",
};

/** Items that deserve attention beyond routine news (amber in the web). */
export const SERIOUS_ITEMS = new Set(["1.03", "3.01", "4.01", "4.02", "5.01"]);

export type FilingLike = { form: string; items?: string | null };

/** "Hecho relevante: cambio de consejeros o directivos" — the human title of one filing. */
export function filingTitle(f: FilingLike): string {
  if (f.form === "NT 10-K" || f.form === "NT 10-Q") return `Aviso de presentación tardía (${f.form})`;
  const items = (f.items ?? "").split(",").map((x) => x.trim()).filter((x) => ITEM_LABEL[x]);
  if (!items.length) return formLabel(f.form);
  return `Hecho relevante: ${items.map((i) => ITEM_LABEL[i]).join(", ")}`;
}

/** How much a filing matters for the "Hoy" list: serious, event or routine. */
export function filingWeight(f: FilingLike): "serious" | "event" | "routine" {
  if (f.form.startsWith("NT ")) return "serious";
  const items = (f.items ?? "").split(",").map((x) => x.trim());
  if (items.some((i) => SERIOUS_ITEMS.has(i))) return "serious";
  return items.some((i) => ITEM_LABEL[i]) ? "event" : "routine";
}
