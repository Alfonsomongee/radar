import type { Bar } from "./types";

/** Typical distance between bars (median of the gaps; one day when there is no gap to measure). Used to project beyond the loaded range. */
export function medianStep(bars: readonly Bar[]): number {
  if (bars.length < 2) return 86_400;
  const gaps: number[] = [];
  for (let i = 1; i < bars.length; i++) gaps.push((bars[i] as Bar).t - (bars[i - 1] as Bar).t);
  gaps.sort((a, b) => a - b);
  const m = gaps[Math.floor(gaps.length / 2)] as number;
  return m > 0 ? m : 86_400;
}
