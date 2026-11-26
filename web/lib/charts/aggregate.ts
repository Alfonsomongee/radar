import { type Bar } from "./types";
import { sessionAt, sessionBucketStart } from "./session";

// Pure aggregations. Input must be ascending by `t`; they sort defensively and never mutate the input.

const sorted = (b: Bar[]) => [...b].sort((x, y) => x.t - y.t);

function fold(into: Bar, x: Bar): void {
  into.h = Math.max(into.h, x.h);
  into.l = Math.min(into.l, x.l);
  into.c = x.c;
  into.v += x.v;
  if (x.tb !== undefined) into.tb = (into.tb ?? 0) + x.tb;
}

/** Group consecutive bars by key; the output bar keeps the key's first open, extremes, last close, summed volume
 * and `t` = `timeOf(first, last)`. */
function groupBy(bars: Bar[], keyOf: (b: Bar) => string | number | null, timeOf: (first: Bar, last: Bar) => number): Bar[] {
  const out: Bar[] = [];
  let key: string | number | null = null;
  let first: Bar | null = null;
  for (const x of sorted(bars)) {
    const k = keyOf(x);
    if (k === null) continue;
    const last = out[out.length - 1];
    if (k !== key || !last || !first) {
      out.push({ ...x });
      key = k;
      first = x;
    } else {
      fold(last, x);
    }
    const cur = out[out.length - 1];
    if (cur && first) cur.t = timeOf(first, x);
  }
  return out;
}

/** Keep the regular session only (`ext = false`) or the 04:00-20:00 ET window (`ext = true`). */
export function filterSession(bars: Bar[], ext: boolean): Bar[] {
  return bars.filter((b) => {
    const s = sessionAt(b.t);
    return ext ? s !== "closed" : s === "regular";
  });
}

/** `minutes` buckets anchored to the session (ADR-0018): 1h = 09:30, 10:30...; 4h = 09:30-13:30 and 13:30-16:00. The source
 * granularity must divide the bucket (5, 15 or 30 minutes). Bar `t` is the bucket start. */
export function aggregateSession(bars: Bar[], minutes: number, ext: boolean): Bar[] {
  return groupBy(
    filterSession(bars, ext),
    (b) => sessionBucketStart(b.t, minutes),
    (first) => sessionBucketStart(first.t, minutes) ?? first.t,
  );
}

const isoDate = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

/** Weekly bars by ISO week (Monday start), keyed by the week's last bar (same rule as `weekly()` of /ticker). */
export function aggregateWeekly(daily: Bar[]): Bar[] {
  return groupBy(
    daily,
    (b) => {
      const d = new Date(b.t * 1000);
      return Math.floor((b.t - ((d.getUTCDay() + 6) % 7) * 86_400) / 86_400);
    },
    (_f, last) => last.t,
  );
}

export function aggregateMonthly(daily: Bar[]): Bar[] {
  return groupBy(daily, (b) => isoDate(b.t).slice(0, 7), (_f, last) => last.t);
}

/** Calendar quarters from monthly (or any finer) bars. */
export function aggregateQuarterly(monthly: Bar[]): Bar[] {
  return groupBy(
    monthly,
    (b) => {
      const d = isoDate(b.t);
      return `${d.slice(0, 4)}Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3)}`;
    },
    (_f, last) => last.t,
  );
}

/** Fixed UTC blocks of `hours` (Coinbase 4h from 1h: 00, 04, 08, 12, 16, 20 UTC). Bar `t` is the block start. */
export function aggregateUtcBlocks(bars: Bar[], hours: number): Bar[] {
  const size = hours * 3600;
  return groupBy(bars, (b) => Math.floor(b.t / size), (first) => Math.floor(first.t / size) * size);
}
