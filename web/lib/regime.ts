// /regimen helpers: SMA series and sector relative strength. Pure functions.
import { sma } from "./indicators";

export type Close = { date: string; close: number };

export function withSma(c: Close[], n: number): { date: string; close: number; sma: number | null }[] {
  const m = sma(
    c.map((x) => x.close),
    n,
  );
  return c.map((x, i) => ({ ...x, sma: m[i] ?? null }));
}

/** Return over the last `sessions` sessions (null without enough history). */
export function ret(c: Close[], sessions: number): number | null {
  const last = c[c.length - 1];
  const base = c[c.length - 1 - sessions];
  return last && base && base.close > 0 ? last.close / base.close - 1 : null;
}

/** Relative strength vs a benchmark: difference of returns over the same window. */
export function relative(asset: Close[], bench: Close[], sessions: number): number | null {
  const a = ret(asset, sessions);
  const b = ret(bench, sessions);
  return a === null || b === null ? null : a - b;
}

/** Ratio series asset/bench on common dates, rebased to 100 at the first date. */
export function ratioSeries(asset: Close[], bench: Close[]): { date: string; value: number }[] {
  const b = new Map(bench.map((x) => [x.date, x.close]));
  const pts = asset.flatMap((x) => {
    const y = b.get(x.date);
    return y ? [{ date: x.date, value: x.close / y }] : [];
  });
  const base = pts[0]?.value;
  return base ? pts.map((p) => ({ date: p.date, value: (100 * p.value) / base })) : [];
}
