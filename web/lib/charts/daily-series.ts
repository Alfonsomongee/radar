import { checkSplitCoherence, type Coherence, mergeDailyTail } from "./merge";
import { ALPACA_HISTORY_START } from "./providers";
import type { Bar } from "./types";

// Resolution of the daily series of a stock (ADR-0018 §2). Pure: the Alpaca fetcher is injected, so the fallback paths are
// testable offline. Stored history (`prices_daily`) wins where it exists; Alpaca only completes the tail; and when the two
// disagree by more than 1 % the module falls back to the FULL Alpaca series instead of mixing them.

export type DailyOrigin = "supabase+alpaca" | "alpaca" | "alpaca-fallback" | "supabase-stale";

export type DailyResult = {
  bars: Bar[];
  origin: DailyOrigin;
  /** Text of the badge. */
  label: string;
  delayMinutes: number;
  /** Sentence for the user when something degraded, else null. */
  note: string | null;
  coherence: Coherence | null;
};

export type StoredBar = { date: string; open: number; high: number; low: number; close: number; volume: number };

export const storedToBars = (rows: StoredBar[]): Bar[] =>
  rows.map((r) => ({ t: Date.parse(`${r.date}T00:00:00Z`) / 1000, o: r.open, h: r.high, l: r.low, c: r.close, v: r.volume }));

const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const ALPACA = { label: "Alpaca SIP · −15 min", delayMinutes: 15 };

/** `mode: "tail"` (1D with stored history) completes the stored series; `"full"` (1W, 1M, 3M) always uses Alpaca from 2016, because
 * 156 stored weeks do not warm up a weekly SMA200 or the Gaussian Channel. */
export async function resolveDailySeries(p: { stored: Bar[]; mode: "tail" | "full"; fetchAlpaca: (since: string) => Promise<Bar[]> }): Promise<DailyResult> {
  const { stored } = p;
  const last = stored.length ? (stored[stored.length - 1] as Bar) : null;
  try {
    if (p.mode === "full" || !last) {
      const bars = await p.fetchAlpaca(ALPACA_HISTORY_START);
      if (!bars.length) throw new Error("Alpaca devolvió 0 velas diarias");
      return { bars, origin: "alpaca", ...ALPACA, note: null, coherence: last ? checkSplitCoherence(stored, bars) : null };
    }
    const tail = await p.fetchAlpaca(addDays(day(last.t), -7)); // one week of overlap to verify splits
    const m = mergeDailyTail(stored, tail);
    if (m.merged) return { bars: m.bars, origin: "supabase+alpaca", label: "Supabase + Alpaca", delayMinutes: ALPACA.delayMinutes, note: null, coherence: m.coherence };
    const full = await p.fetchAlpaca(ALPACA_HISTORY_START);
    if (!full.length) throw new Error("Alpaca devolvió 0 velas diarias");
    const pct = (m.coherence.maxRelDiff * 100).toFixed(1).replace(".", ",");
    return {
      bars: full,
      origin: "alpaca-fallback",
      label: "Alpaca SIP (histórico completo)",
      delayMinutes: ALPACA.delayMinutes,
      note: `Supabase y Alpaca difieren un ${pct} % (${m.coherence.worstDate ?? "?"}): posible split. Se usa solo Alpaca.`,
      coherence: m.coherence,
    };
  } catch (e) {
    if (!last) throw e;
    return {
      bars: stored,
      origin: "supabase-stale",
      label: "Supabase (Alpaca no disponible)",
      delayMinutes: 0,
      note: `Alpaca no respondió: los datos llegan hasta ${day(last.t)}.`,
      coherence: null,
    };
  }
}
