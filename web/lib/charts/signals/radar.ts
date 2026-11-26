import type { OverlayMarker } from "../markers";

// Read-only context from the Radar overlay: is a pipeline signal (not a shadow one) active at a given time? The pipeline's signal log is never written or interpreted
// here; the engine only asks "has the Radar got this stock on a live signal?" to scale a 1W -> 1D entry (ACTIVE_BULL = full budget, otherwise 75 %).

const ORDER: Record<OverlayMarker["kind"], number> = { signal: 0, fill: 1, exit: 2 };
const isoDate = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);

/** `active(time)` is true when the latest Radar event on or before that date is a (non-shadow) signal or its fill, and false after its exit or when there is none. Exits are not
 * tied to a signal id in the overlay markers, so overlapping signals of one stock are read as one running position. */
export function radarActiveFn(markers: readonly OverlayMarker[]): (time: number) => boolean {
  const events = markers
    .filter((m) => m.kind !== "signal" || !m.text.startsWith("sombra"))
    .map((m) => ({ date: m.date, kind: m.kind }))
    .sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind]);
  return (time: number) => {
    const d = isoDate(time);
    let last: OverlayMarker["kind"] | null = null;
    for (const e of events) {
      if (e.date > d) break;
      last = e.kind;
    }
    return last === "signal" || last === "fill";
  };
}
