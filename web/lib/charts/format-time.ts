// Time labels of the chart axis. lightweight-charts has no time-zone option: stock intraday bars are shown in New York time, crypto in UTC,
// by formatting with Intl (never by shifting the timestamps). Pure.

export const ZONE = { stock: "America/New_York", crypto: "UTC" } as const;
export type ZoneKind = keyof typeof ZONE;

const cache = new Map<string, Intl.DateTimeFormat>();
const fmt = (zone: string, opts: Intl.DateTimeFormatOptions) => {
  const key = zone + JSON.stringify(opts);
  let f = cache.get(key);
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat("es-ES", { timeZone: zone, ...opts })));
  return f;
};

/** Crosshair label: date and time for intraday, date only for daily or longer. */
export function crosshairLabel(tSec: number, kind: ZoneKind, intraday: boolean): string {
  const zone = ZONE[kind];
  const d = new Date(tSec * 1000);
  if (!intraday) return fmt("UTC", { day: "2-digit", month: "short", year: "numeric" }).format(d);
  return `${fmt(zone, { day: "2-digit", month: "short" }).format(d)} ${fmt(zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d)}`;
}

/** Axis tick: `kind` follows lightweight-charts' TickMarkType (0 year, 1 month, 2 day, 3 time, 4 time with seconds). */
export function tickLabel(tSec: number, tickType: number, kind: ZoneKind, intraday: boolean): string {
  const d = new Date(tSec * 1000);
  const zone = intraday ? ZONE[kind] : "UTC";
  if (tickType === 0) return fmt(zone, { year: "numeric" }).format(d);
  if (tickType === 1) return fmt(zone, { month: "short" }).format(d);
  if (tickType === 2) return fmt(zone, { day: "numeric" }).format(d);
  return fmt(zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}
