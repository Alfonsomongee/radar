import type { CvdZone } from "./indicators/panes";
import type { Bar } from "./types";
import { aggregateMonthly, aggregateQuarterly, aggregateWeekly } from "./aggregate";

// Timeframes of the advanced chart (ADR-0018). Pure.

export const ALL_TFS = ["5m", "15m", "1h", "4h", "1d", "1w", "1M", "3M"] as const;
export type Tf = (typeof ALL_TFS)[number];
export const CRYPTO_TFS: readonly Tf[] = ["4h", "1d", "1w", "1M", "3M"];
export const TF_LABEL: Record<Tf, string> = { "5m": "5m", "15m": "15m", "1h": "1h", "4h": "4H", "1d": "1D", "1w": "1W", "1M": "1M", "3M": "3M" };

export const isTf = (x: unknown): x is Tf => typeof x === "string" && (ALL_TFS as readonly string[]).includes(x);
export const isIntraday = (tf: Tf): boolean => tf === "5m" || tf === "15m" || tf === "1h" || tf === "4h";

/** Start (Unix s, UTC) of the period a bar belongs to. Intraday: the bar itself. 1d: UTC midnight. 1w: Monday 00:00 UTC. 1M / 3M: first day of the month / quarter.
 * Used to align series of different markets (stock weeks end on Friday, crypto weeks start on Monday). */
export function periodKey(t: number, tf: Tf): number {
  if (isIntraday(tf)) return t;
  const day = Math.floor(t / 86_400) * 86_400;
  if (tf === "1d") return day;
  const d = new Date(day * 1000);
  if (tf === "1w") return day - ((d.getUTCDay() + 6) % 7) * 86_400;
  const month = tf === "1M" ? d.getUTCMonth() : Math.floor(d.getUTCMonth() / 3) * 3;
  return Date.UTC(d.getUTCFullYear(), month, 1) / 1000;
}

/** Stock bars of 1d or longer are stamped at the exchange date's UTC midnight; intraday stock bars need the New York date. Crypto is always UTC. */
export const cvdZone = (kind: "stock" | "crypto", tf: Tf): CvdZone => (kind === "stock" && isIntraday(tf) ? "ET" : "UTC");

/** The series the chart draws for `tf`, from the base series the server/browser loaded: daily bars for 1d/1w/1M/3M of stocks, native bars otherwise. */
export function viewBars(base: Bar[], tf: Tf, kind: "stock" | "crypto"): Bar[] {
  if (isIntraday(tf) || tf === "1d") return base;
  if (kind === "crypto") return tf === "3M" ? aggregateQuarterly(base) : base; // Binance klines are native weekly and monthly
  if (tf === "1w") return aggregateWeekly(base);
  const monthly = aggregateMonthly(base);
  return tf === "1M" ? monthly : aggregateQuarterly(monthly);
}

/** Replace the tail of `base` with `tail` (same-or-later bars win); used by the 5-minute refresh. */
export function replaceTail(base: Bar[], tail: Bar[]): Bar[] {
  if (!tail.length) return base;
  const from = (tail[0] as Bar).t;
  return [...base.filter((b) => b.t < from), ...tail];
}
