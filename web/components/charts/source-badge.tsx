"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => undefined;

/** Time of the last update in the VISITOR's time zone. It is rendered only on the client (the server snapshot is empty), so the server's time zone
 * (UTC on Vercel) never disagrees with the browser's and hydration stays clean. */
function useLocalTime(iso: string | null): string | null {
  return useSyncExternalStore(
    noop,
    () => (iso ? new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : null),
    () => null,
  );
}

/** Honest data badge (ADR-0018 §4): the real source, its delay and the last update; degraded situations get their own sentence. */
export function SourceBadge({ label, fetchedAt, status, note, live }: { label: string; fetchedAt: string | null; status?: string | null; note?: string | null; live?: boolean }) {
  const time = useLocalTime(fetchedAt);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="bg-muted inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-medium" title="Fuente real de las velas y retraso">
        <span aria-hidden className={`inline-block size-1.5 rounded-full ${live ? "bg-green-500" : "bg-muted-foreground"}`} />
        {label}
      </span>
      {time && <span className="text-muted-foreground">Actualizado a las {time}</span>}
      {status && <span className="text-muted-foreground">{status}</span>}
      {note && (
        <span role="status" className="text-amber-600">
          {note}
        </span>
      )}
    </div>
  );
}
