// Decision journal (PROPUESTA_MEJORAS_2, P6), pure: reviews due at 3, 6 and 12 months, the hit
// rate of the reviewed decisions and the disposition effect (Odean, 1998): whether you realise
// gains sooner than losses. Context for you, never a rule of the strategy.

export const REVIEW_MONTHS = [3, 6, 12] as const;
export type ReviewMonths = (typeof REVIEW_MONTHS)[number];
export const OUTCOMES = ["acertada", "fallida", "pronto", "no_aplica"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const OUTCOME_LABEL: Record<Outcome, string> = {
  acertada: "se cumplió la tesis",
  fallida: "no se cumplió",
  pronto: "aún es pronto",
  no_aplica: "no aplica",
};
export const ACTIONS = ["compra", "venta", "mantener", "otra"] as const;
export type Action = (typeof ACTIONS)[number];

export type JournalEntry = {
  id: string;
  decided_at: string;
  scope: "radar" | "patrimonio";
  action: Action;
  symbol: string;
  price: number | null;
  currency: string | null;
  thesis: string;
  sell_if: string;
  horizon_months: number | null;
  confidence: number | null;
};
export type JournalReview = { journal_id: string; due_months: ReviewMonths; reviewed_at: string; outcome: Outcome; price: number | null; note: string };

/** Same day `n` months later (clamped to the month's last day): 2026-01-31 + 1 → 2026-02-28. */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export type DueReview = { entry: JournalEntry; months: ReviewMonths; due: string };

/** Reviews whose date has come and that are not written yet, oldest first. */
export function dueReviews(entries: JournalEntry[], reviews: JournalReview[], today: string): DueReview[] {
  const done = new Set(reviews.map((r) => `${r.journal_id}:${r.due_months}`));
  return entries
    .flatMap((e) => REVIEW_MONTHS.map((months) => ({ entry: e, months, due: addMonths(e.decided_at, months) })))
    .filter((x) => x.due <= today && !done.has(`${x.entry.id}:${x.months}`))
    .sort((a, b) => a.due.localeCompare(b.due));
}

/** Next review date of an entry (null when the three are written). */
export function nextReview(entry: JournalEntry, reviews: JournalReview[]): { months: ReviewMonths; due: string } | null {
  const done = new Set(reviews.filter((r) => r.journal_id === entry.id).map((r) => r.due_months));
  const m = REVIEW_MONTHS.find((x) => !done.has(x));
  return m ? { months: m, due: addMonths(entry.decided_at, m) } : null;
}

/** Share of decisions judged right, counting each decision by its latest conclusive review. */
export function hitRate(reviews: JournalReview[]): { rate: number | null; judged: number } {
  const last = new Map<string, JournalReview>();
  for (const r of reviews) {
    if (r.outcome !== "acertada" && r.outcome !== "fallida") continue;
    const prev = last.get(r.journal_id);
    if (!prev || r.due_months > prev.due_months) last.set(r.journal_id, r);
  }
  const xs = [...last.values()];
  return { rate: xs.length ? xs.filter((r) => r.outcome === "acertada").length / xs.length : null, judged: xs.length };
}

export type SaleDay = {
  date: string;
  realized: { id: string; gain: number }[]; // positions sold that day (gain in EUR, sign is what counts)
  paper: { id: string; gain: number }[]; // positions held and not sold that day, at that day's price
};

export type Disposition = { pgr: number | null; plr: number | null; effect: number | null; days: number; rg: number; rl: number; pg: number; pl: number };

/** Odean's PGR − PLR. PGR = realised gains / (realised + paper gains); PLR likewise for losses.
 * A positive effect means you sell winners more readily than losers. Zero-gain cases are skipped. */
export function dispositionEffect(days: SaleDay[]): Disposition {
  let rg = 0;
  let rl = 0;
  let pg = 0;
  let pl = 0;
  for (const d of days) {
    for (const x of d.realized) {
      if (x.gain > 0) rg++;
      else if (x.gain < 0) rl++;
    }
    for (const x of d.paper) {
      if (x.gain > 0) pg++;
      else if (x.gain < 0) pl++;
    }
  }
  const pgr = rg + pg ? rg / (rg + pg) : null;
  const plr = rl + pl ? rl / (rl + pl) : null;
  return { pgr, plr, effect: pgr !== null && plr !== null ? pgr - plr : null, days: days.length, rg, rl, pg, pl };
}
