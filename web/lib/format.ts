// Spanish number and date formatting for the UI.

const nf = (d: number) => new Intl.NumberFormat("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: "always" });

export function num(x: number | null | undefined, digits = 2): string {
  return x === null || x === undefined || !Number.isFinite(x) ? "—" : nf(digits).format(x);
}

export function usd(x: number | null | undefined, digits = 2): string {
  return x === null || x === undefined ? "—" : `${num(x, digits)} $`;
}

export function eur(x: number | null | undefined, digits = 0): string {
  return x === null || x === undefined ? "—" : `${num(x, digits)} €`;
}

export function pct(x: number | null | undefined, digits = 1): string {
  return x === null || x === undefined ? "—" : `${num(x * 100, digits)} %`;
}

export function date(s: string | null | undefined): string {
  if (!s) return "—";
  const [y, m, d] = s.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** ISO date (YYYY-MM-DD) n days before/after s. */
export function addDays(s: string, n: number): string {
  const t = new Date(`${s.slice(0, 10)}T00:00:00Z`).getTime() + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];

/** "14 nov 2026" (or "14 nov" with year=false). */
export function dateShort(s: string | null | undefined, year = true): string {
  if (!s) return "—";
  const [y, m, d] = s.slice(0, 10).split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? m}${year ? ` ${y}` : ""}`;
}

/** Signed percentage with a real minus sign: "+2,4 %", "−3,1 %". */
export function pctSigned(x: number | null | undefined, digits = 1): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  const r = Math.round(Math.abs(x) * 100 * 10 ** digits);
  const v = num(Math.abs(x) * 100, digits);
  return `${r === 0 ? "" : x > 0 ? "+" : "−"}${v} %`;
}

/** Signed amount: "+1.204 €", "−35 €". */
export function eurSigned(x: number | null | undefined, digits = 0): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  return `${x > 0 ? "+" : x < 0 ? "−" : ""}${num(Math.abs(x), digits)} €`;
}

/** Large amounts in the Spanish style: 12152000000 -> "12,15 mil M$", 2560000 -> "2,56 M$". */
export function moneyCompact(x: number | null | undefined, unit = "$"): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  const a = Math.abs(x);
  const sign = x < 0 ? "−" : "";
  if (a >= 1e9) return `${sign}${num(a / 1e9, 2)} mil M${unit}`;
  if (a >= 1e6) return `${sign}${num(a / 1e6, a >= 1e8 ? 0 : 2)} M${unit}`;
  if (a >= 1e3) return `${sign}${num(a, 0)} ${unit}`;
  return `${sign}${num(a, 2)} ${unit}`;
}

/** Tone of a change: gain, loss or flat. */
export function tone(x: number | null | undefined, eps = 5e-4): "gain" | "loss" | "flat" {
  return x === null || x === undefined || !Number.isFinite(x) || Math.abs(x) < eps ? "flat" : x > 0 ? "gain" : "loss";
}

/** ISO date `days` calendar days before `iso` (UTC). */
export function daysBefore(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}
