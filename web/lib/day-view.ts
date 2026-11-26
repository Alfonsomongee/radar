// On-demand day view (day_view_requests / day_view, ADR-0016). Pure.
// The button only stores a request; a Windows task of the owner computes it. Never a signal.

export type DayViewRequest = {
  id: string;
  requested_at: string;
  requested_by: string | null;
  status: "pending" | "running" | "done" | "failed";
  started_at: string | null;
  finished_at: string | null;
  as_of: string | null;
  message: string | null;
};

const utcDay = (iso: string) => iso.slice(0, 10);

/** Whether a new request can be made now: at most one per UTC day (a failed one does not count). */
export function canRequest(reqs: DayViewRequest[], now: Date): { ok: true } | { ok: false; reason: string } {
  const today = now.toISOString().slice(0, 10);
  const r = reqs.find((x) => utcDay(x.requested_at) === today && x.status !== "failed");
  if (!r) return { ok: true };
  if (r.status === "pending") return { ok: false, reason: "Ya hay una petición de hoy esperando a que el PC la recoja." };
  if (r.status === "running") return { ok: false, reason: "La vista de hoy se está calculando." };
  return { ok: false, reason: "La vista de hoy ya está calculada: solo se permite una al día." };
}

/** Status of the latest request, in one sentence. */
export function requestStatus(r: DayViewRequest | null, now: Date): string {
  if (!r) return "Todavía no se ha pedido ninguna vista del día.";
  const mins = Math.max(0, Math.round((now.getTime() - Date.parse(r.requested_at)) / 60_000));
  switch (r.status) {
    case "pending":
      return mins >= 30
        ? `Pedida hace ${mins} min y sin recoger: comprueba que el PC está encendido con la sesión iniciada y la tarea «Radar vista del dia» programada.`
        : `Pedida hace ${mins} min; la tarea del PC la recoge en menos de 15 minutos.`;
    case "running":
      return "Calculando: precios, fundamentales y embudo (unos 5–10 minutos).";
    case "done":
      return `Calculada con el cierre del ${r.as_of ?? "?"}.`;
    case "failed":
      return `Falló: ${(r.message ?? "sin detalle").slice(0, 200)}. Puedes volver a pedirla.`;
  }
}
