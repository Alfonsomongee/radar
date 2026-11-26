// Devil's-advocate review of a new signal (signal_reviews, ADR-0016). Pure.
// Informative only (O4): it never changes the signal; the decision and its reason go to the journal.

export type Severity = "low" | "medium" | "high";
export type Objection = { objection: string; severity: Severity; kind: string; source: string };
export type SignalReview = {
  objections: Objection[];
  strongest: string;
  checks_before_executing: string[];
  no_material_objection: boolean;
  confidence: Severity;
};
export type ReviewRow = {
  signal_id: string;
  symbol: string;
  as_of: string;
  model: string;
  prompt_version: string;
  sources: { source: string; title: string }[] | null;
  review: SignalReview | null;
  error: string | null;
  created_at: string;
};

export const SEVERITY_LABEL: Record<Severity, string> = { high: "alta", medium: "media", low: "baja" };

export const KIND_LABEL: Record<string, string> = {
  accounting: "Contabilidad",
  legal_regulatory: "Legal o regulatorio",
  guidance_demand: "Previsiones o demanda",
  balance_sheet: "Balance y deuda",
  governance: "Gobierno corporativo",
  competition: "Competencia",
  event: "Hecho relevante",
  market_context: "Contexto de mercado",
  other: "Otro",
};

const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** Objections, most severe first. */
export function sortedObjections(r: SignalReview): Objection[] {
  return [...r.objections].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}

/** «2 altas, 1 media» or «sin objeciones materiales». */
export function reviewHeadline(r: SignalReview | null): string {
  if (!r) return "Revisión no disponible";
  if (r.no_material_objection || r.objections.length === 0) return "Sin objeciones materiales";
  const n = (s: Severity) => r.objections.filter((o) => o.severity === s).length;
  const parts = (["high", "medium", "low"] as const).filter((s) => n(s) > 0).map((s) => `${n(s)} ${SEVERITY_LABEL[s]}${n(s) > 1 ? "s" : ""}`);
  return `Objeciones: ${parts.join(", ")}`;
}

/** Where a cited label comes from, for the reader («10-Q 2026-10-30, Part II Item 1A…»). */
export function sourceTitle(row: ReviewRow, label: string): string {
  return row.sources?.find((s) => label.includes(s.source))?.title ?? label;
}
