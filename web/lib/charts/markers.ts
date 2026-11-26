import { type SignalEvent, signalState } from "@/lib/signals";
import type { Tf } from "./timeframes";

// "Señales Radar" overlay (read-only): markers of the signals the pipeline logged for a ticker. Pure; the data comes from `signals` / `signal_events`.

export type OverlayMarker = { date: string; text: string; kind: "signal" | "fill" | "exit" };
export type SignalLike = { id: string; as_of: string; blocked_by: string | null; stop0: number };

/** Same wording as /ticker: signal (or shadow with the rule that blocked it), the buy fill, and the exit with its rule. */
export function signalMarkers(sigs: SignalLike[], events: SignalEvent[]): OverlayMarker[] {
  const out: OverlayMarker[] = [];
  for (const s of sigs) {
    out.push({ date: s.as_of, text: s.blocked_by ? `sombra ${s.blocked_by}` : "señal", kind: "signal" });
    const st = signalState(s.stop0, events.filter((e) => e.signal_id === s.id));
    if (st.fillDate) out.push({ date: st.fillDate, text: "compra", kind: "fill" });
    if (st.exitDate) out.push({ date: st.exitDate, text: st.exitRule ?? "salida", kind: "exit" });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Largest distance (days) between a marker date and the bar that carries it, per timeframe (a monthly bar is stamped at the month's last session). */
export const SNAP_DAYS: Record<Tf, number> = { "5m": 5, "15m": 5, "1h": 5, "4h": 5, "1d": 5, "1w": 7, "1M": 35, "3M": 100 };

/** Time of the first bar at or after `date` (UTC midnight), or null when the date is before the data or after the last bar by more than the tolerance. `times` ascending. */
export function snapToBar(times: number[], date: string, tf: Tf): number | null {
  if (!times.length) return null;
  const d = Date.parse(`${date}T00:00:00Z`) / 1000;
  const tol = SNAP_DAYS[tf] * 86_400;
  if (d < (times[0] as number) - tol) return null;
  let lo = 0;
  let hi = times.length - 1;
  if ((times[hi] as number) < d) return d - (times[hi] as number) <= 86_400 ? (times[hi] as number) : null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] as number) >= d) hi = mid;
    else lo = mid + 1;
  }
  return times[lo] as number;
}
