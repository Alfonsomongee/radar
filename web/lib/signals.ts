// Signal state as seen from its immutable events (signal_events), for the web.

export type SignalEvent = {
  signal_id: string;
  ts: string;
  type: string;
  price: number | null;
  detail: Record<string, unknown> | null;
};

export type SignalStatus = "pendiente" | "abierta" | "cerrada" | "caducada" | "invalidada";

export type SignalState = {
  status: SignalStatus;
  fillPrice: number | null;
  fillDate: string | null;
  stop: number; // broker stop: last STOP_RAISED, else Stop_0
  exitPrice: number | null;
  exitDate: string | null;
  exitRule: string | null;
  halfSold: boolean; // X4
};

/** Folds the events of one signal. Order-independent within a day: CLOSED and the
 * terminal states win over TRIGGERED, the highest STOP_RAISED is the current stop. */
export function signalState(stop0: number, events: SignalEvent[]): SignalState {
  const by = (t: string) => events.filter((e) => e.type === t);
  const trig = by("TRIGGERED")[0];
  const closed = by("CLOSED")[0];
  const raised = by("STOP_RAISED")
    .map((e) => e.price)
    .filter((p): p is number => p !== null);
  let status: SignalStatus = "pendiente";
  if (closed) status = "cerrada";
  else if (by("INVALIDATED").length) status = "invalidada";
  else if (by("EXPIRED").length || by("GAPPED_OVER").length) status = "caducada";
  else if (trig) status = "abierta";
  const rule = closed?.detail?.rule;
  return {
    status,
    fillPrice: trig?.price ?? null,
    fillDate: trig?.ts.slice(0, 10) ?? null,
    stop: raised.length ? Math.max(stop0, ...raised) : stop0,
    exitPrice: closed?.price ?? null,
    exitDate: closed?.ts.slice(0, 10) ?? null,
    exitRule: typeof rule === "string" ? rule : null,
    halfSold: by("EARNINGS_REDUCE").length > 0,
  };
}

/** Distance from price to stop in R (K3: R = trigger - Stop_0). */
export function distanceR(price: number, stop: number, r: number): number | null {
  return r > 0 ? (price - stop) / r : null;
}
