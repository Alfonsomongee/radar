// Factor attribution of the radar (pure): weekly returns of an equal-weight basket of the model
// portfolio's triggered signals, regressed on the US Fama-French five factors plus momentum.
// The alpha is what the radar adds beyond a quality-and-momentum ETF. Context, never a rule.
import type { SignalLike } from "./performance";
import type { SignalEvent } from "./signals";

export const MIN_ATTRIBUTION_WEEKS = 26;

type Close = { date: string; close: number };
export type BasketLeg = { symbol: string; fill: number; fillDay: string; exit?: { px: number; day: string } };

/** Triggered actionable signals as legs (an X4 half sale is ignored: the basket is equal-weight). */
export function basketLegs(sigs: (SignalLike & { symbol: string })[], events: SignalEvent[]): BasketLeg[] {
  return sigs.flatMap((s) => {
    if (s.blocked_by !== null) return [];
    const ev = events.filter((e) => e.signal_id === s.id);
    const t = ev.find((e) => e.type === "TRIGGERED");
    if (!t || t.price == null) return [];
    const c = ev.find((e) => e.type === "CLOSED");
    return [{ symbol: s.symbol, fill: t.price, fillDay: t.ts.slice(0, 10), exit: c && c.price != null ? { px: c.price, day: c.ts.slice(0, 10) } : undefined }];
  });
}

function closeOn(series: Close[] | undefined, day: string): number | null {
  let v: number | null = null;
  for (const c of series ?? []) {
    if (c.date > day) break;
    v = c.close;
  }
  return v;
}

/** Equal-weight return of the legs held in each week ending on `weeks[k]` (k ≥ 1); null when
 * no leg was held (cash weeks are left out of the regression, not counted as zero). */
export function basketReturns(legs: BasketLeg[], closes: Record<string, Close[]>, weeks: string[]): (number | null)[] {
  return weeks.slice(1).map((end, k) => {
    const start = weeks[k] as string;
    const rs: number[] = [];
    for (const l of legs) {
      if (l.fillDay > end || (l.exit && l.exit.day <= start)) continue;
      const p0 = l.fillDay > start ? l.fill : closeOn(closes[l.symbol], start);
      const p1 = l.exit && l.exit.day <= end ? l.exit.px : closeOn(closes[l.symbol], end);
      if (p0 && p1) rs.push(p1 / p0 - 1);
    }
    return rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null;
  });
}

/** Weekly returns of a value curve with contributions (Modified Dietz, flow at mid-week). */
export function curveReturns(points: { value: number; invested: number }[]): (number | null)[] {
  return points.slice(1).map((b, k) => {
    const a = points[k] as { value: number; invested: number };
    const f = b.invested - a.invested;
    const base = a.value + f / 2;
    return base > 0 ? (b.value - a.value - f) / base : null;
  });
}
