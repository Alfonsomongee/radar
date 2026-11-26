// Thesis and invalidators per open position (SPEC §5 `theses`, V1).

export type Thesis = { position_id: string; thesis: string; invalidators: string[]; updated_at: string };

/** One invalidator per line (or separated by ";"), trimmed, empty ones dropped, max 10. */
export function parseInvalidators(raw: string): string[] {
  return raw
    .split(/[\n;]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);
}

/** Open positions that still have no thesis text (warning in /cartera and /). */
export function withoutThesis<P extends { id: string }>(open: P[], theses: Thesis[]): P[] {
  const written = new Set(theses.filter((t) => t.thesis.trim() !== "").map((t) => t.position_id));
  return open.filter((p) => !written.has(p.id));
}
