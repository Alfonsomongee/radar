import type { Bar } from "../types";

/** Deterministic pseudo-random numbers in [0, 1) (no Math.random in tests). */
export function lcg(seed = 42): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const DAY = 86_400;
const T0 = Date.parse("2024-01-01T00:00:00Z") / 1000;

/** Bars from closes: open = previous close, high/low = +/- `spread` around the open/close envelope, volume constant. */
export function fromCloses(c: number[], { spread = 1, volume = 1000, step = DAY }: { spread?: number; volume?: number; step?: number } = {}): Bar[] {
  return c.map((close, i) => {
    const open = i === 0 ? close : (c[i - 1] as number);
    return { t: T0 + i * step, o: open, h: Math.max(open, close) + spread, l: Math.min(open, close) - spread, c: close, v: volume };
  });
}

/** A random walk of `n` closes starting at `start`. */
export function walk(n: number, seed = 7, start = 100, vol = 1.5): number[] {
  const r = lcg(seed);
  const out: number[] = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    p = Math.max(1, p + (r() - 0.48) * vol);
    out.push(p);
  }
  return out;
}

export const linear = (n: number, from: number, to: number): number[] => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / Math.max(1, n - 1));

export const nonNull = <T>(s: (T | null)[]): T[] => s.filter((x): x is T => x !== null);
export const firstIndex = (s: (number | null)[]): number => s.findIndex((x) => x !== null);

/** Bars hugging the close (high/low = close +/- spread, open on the side that makes falling candles bearish). Unlike `fromCloses`, adjacent bars never share
 * their extremes, so strict pivots exist (with open = previous close, every local peak ties with the next bar's high). */
export function hug(closes: number[], spread = 0.1): Bar[] {
  return closes.map((c, i) => {
    const prev = i > 0 ? (closes[i - 1] as number) : c;
    return { t: T0 + i * DAY, o: c < prev ? c + spread / 2 : c - spread / 2, h: c + spread, l: c - spread, c, v: 1000 };
  });
}
