// LLM analyst report (SPEC §7). Qualitative context only: it never feeds the strategy.

export type Level = "low" | "medium" | "high";

export type AnalystReport = {
  business_model: string;
  revenue_drivers: { driver: string; share_hint: string; source: string }[];
  moat: { type: string; evidence: string; durability: Level; source: string };
  key_risks: { risk: string; severity: Level; new_vs_prior_year: boolean; source: string }[];
  last_quarter: { summary: string; guidance_change: "raised" | "maintained" | "lowered" | "none"; source: string };
  bull_case: string[];
  bear_case: string[];
  thesis_invalidators: string[];
  red_flags: string[];
  confidence: Level;
};

export type LlmRow = {
  symbol: string;
  accession_nos: string[];
  model: string;
  prompt_version: string;
  report: AnalystReport | null;
  error: string | null;
  created_at: string;
};

export const LEVEL_LABEL: Record<Level, string> = { low: "baja", medium: "media", high: "alta" };

export const GUIDANCE_LABEL: Record<AnalystReport["last_quarter"]["guidance_change"], string> = {
  raised: "eleva previsiones",
  maintained: "mantiene previsiones",
  lowered: "rebaja previsiones",
  none: "sin cambios de previsiones indicados",
};

const SECTION_LABEL: Record<string, string> = {
  Item1: "10-K Item 1",
  Item1A: "Item 1A",
  Item7: "10-K Item 7",
  Item2: "10-Q Item 2",
  "Ex99.1": "8-K Ex. 99.1",
};

/** "0000320193-26-000026#Item1A" -> readable label and accession number. */
export function sourceRef(source: string): { label: string; accession: string | null } {
  const m = /(\d{10}-\d{2}-\d{6})#([\w.]+)/.exec(source);
  if (!m) return { label: source, accession: null };
  const [, accession, section] = m as unknown as [string, string, string];
  return { label: `${SECTION_LABEL[section] ?? section} · ${accession}`, accession };
}

/** The latest row decides: if its analysis failed, the page says "no disponible"
 * (SPEC §7) instead of showing an older report for different filings. */
export function latest(rows: LlmRow[]): LlmRow | null {
  return [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}
