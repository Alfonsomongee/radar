// Weekly funnel and context per member (scores_weekly.funnel / .context, ADR-0015). Pure.
// Informative only: nothing here is a rule of the strategy.
import { num } from "./format";

export const STAGES = ["G", "C", "P", "V", "S"] as const;
export type Stage = (typeof STAGES)[number];
export type Funnel = { stage: Stage; failed: string[]; values: Record<string, number | null> };
export type Context = {
  max21: number | null;
  max21_pct: number | null;
  near_high52: number | null;
  sue: number | null;
  si_pct: number | null;
  days_to_cover: number | null;
  dtc_pct: number | null;
  si_date: string | null;
  flags: string[];
};

export const STAGE_LABEL: Record<Stage, string> = {
  G: "Elegibilidad (G1–G7)",
  C: "Selección (C1–C4)",
  P: "Retroceso (P1–P4)",
  V: "Vetos (V1–V4)",
  S: "Señal",
};

/** Short Spanish label of the value of a failed rule (C1-C3 ranks, P1-P4 indicators). */
const VALUE_LABEL: Record<string, (v: number) => string> = {
  C1: (v) => `ConvRank ${num(v, 0)}`,
  C2: (v) => `FundRank ${num(v, 0)}`,
  C3: (v) => `MomRank ${num(v, 0)}`,
  P1: (v) => `D50 ${v > 0 ? "+" : ""}${num(v, 1)}`,
  P2: (v) => `máx. D50 ${v > 0 ? "+" : ""}${num(v, 1)}`,
  P3: (v) => `mín. RSI ${num(v, 0)}`,
  P4: (v) => `V5/V50 ${num(v, 2)}`,
};

export function failedText(f: Funnel): string {
  return f.failed
    .map((r) => {
      const v = f.values[r];
      const lab = VALUE_LABEL[r];
      return v !== null && v !== undefined && lab ? `${r} (${lab(v)})` : r;
    })
    .join(", ");
}

/** Where the member stopped this week, in one sentence. */
export function stageSentence(f: Funnel | null | undefined): string {
  if (!f) return "Sin datos del embudo esta semana.";
  if (f.stage === "S") return "Pasó todas las capas: candidata a señal (los límites del régimen pueden dejarla en sombra).";
  const where = { G: "la elegibilidad", C: "la selección", P: "el retroceso", V: "los vetos" }[f.stage];
  return f.failed.length ? `Se queda en ${where}: falla ${failedText(f)}.` : `Se queda en ${where}.`;
}

type Row = { symbol: string; funnel?: Funnel | null };

/** How many members reach each layer and how many fail each rule inside it (sorted). */
export function funnelCounts(rows: Row[]): { reached: Record<Stage, number>; failed: Record<Stage, [string, number][]> } | null {
  const withF = rows.filter((r) => r.funnel);
  if (withF.length === 0) return null;
  const reached = { G: 0, C: 0, P: 0, V: 0, S: 0 } as Record<Stage, number>;
  const fail = { G: {}, C: {}, P: {}, V: {}, S: {} } as Record<Stage, Record<string, number>>;
  for (const r of withF) {
    const f = r.funnel as Funnel;
    for (const s of STAGES.slice(0, STAGES.indexOf(f.stage) + 1)) reached[s] += 1;
    for (const k of f.failed) fail[f.stage][k] = (fail[f.stage][k] ?? 0) + 1;
  }
  const failed = Object.fromEntries(
    STAGES.map((s) => [s, Object.entries(fail[s]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es", { numeric: true }))]),
  ) as Record<Stage, [string, number][]>;
  return { reached, failed };
}

/** Members that stop at `stage` (reach it but not the next one). */
export function stoppedAt(reached: Record<Stage, number>, stage: Stage): number {
  const next = STAGES[STAGES.indexOf(stage) + 1];
  return reached[stage] - (next ? reached[next] : 0);
}

/** Members one rule away from the next layer of selection or setup (C or P with one failure). */
export function oneAway<T extends Row>(rows: T[]): T[] {
  return rows.filter((r) => r.funnel && (r.funnel.stage === "C" || r.funnel.stage === "P") && r.funnel.failed.length === 1);
}

export const FLAG_LABEL: Record<string, string> = {
  lottery: "«Lotería»: la mayor subida diaria del mes está en el 10 % más alto del universo",
  crowded_short: "Cortos masificados: días para cubrir en el 10 % más alto del universo",
  forensic: "Alarma forense en EDGAR (control interno, continuidad o reexpresión)",
  opportunistic_buy: "Compra de un directivo oportunista en los últimos 12 meses",
};

export const FLAG_SHORT: Record<string, string> = {
  lottery: "Lotería",
  crowded_short: "Cortos masificados",
  forensic: "Alarma forense",
  opportunistic_buy: "Directivo oportunista",
};

/** SUE in words: |SUE| ≥ 2 is a large surprise in the PEAD literature. */
export function sueText(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  const v = `${x >= 0 ? "+" : "−"}${num(Math.abs(x), 1)}`;
  return Math.abs(x) >= 2 ? `${v} (${x > 0 ? "sorpresa positiva grande" : "sorpresa negativa grande"})` : v;
}
