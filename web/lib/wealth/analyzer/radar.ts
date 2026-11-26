// RADAR profile (docs/ANALYZER.md §3): positions linked to a signal. The analyzer adds no rule and
// changes no threshold: it translates the exit state the strategy already computes (STRATEGY §8) into a
// verdict, and measures how close each rule is to firing. There is no AÑADIR here (veto V5). Pure.
import { PARAMS } from "./params";

export type XRule = "X1" | "X2" | "X4" | "X5" | "X6" | "X7" | "X8";
export type RadarVerdict = "MANTENER" | "REDUCIR" | "VENDER";

/** STRATEGY §8 precedence among exits that fire together. */
const PRECEDENCE: XRule[] = ["X1", "X2", "X5", "X4", "X7", "X6", "X8"];

export function radarVerdict(fired: ReadonlySet<XRule> | XRule[]): { verdict: RadarVerdict; rule: XRule | null } {
  const set = new Set(fired);
  const rule = PRECEDENCE.find((r) => set.has(r)) ?? null;
  return rule === null ? { verdict: "MANTENER", rule: null } : { verdict: PARAMS.radar.fired_verdict[rule] as RadarVerdict, rule };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** X1 / X2: how far the close has fallen from the entry towards the stop (1 = at or below the stop). */
export function proximityStop(close: number, stop: number, entryClose: number, stop0: number): number {
  const risk = entryClose - stop0;
  if (risk <= 0) return 0;
  return clamp01(1 - (close - stop) / risk);
}

/** X4 earnings: 1 with results tomorrow and unrealised gain < +1R; else 1 - sessions / 5 (same gain test); 0 if gain >= +1R. */
export function proximityX4(sessionsToEarnings: number | null, gainR: number): number {
  if (sessionsToEarnings === null || gainR >= 1) return 0;
  if (sessionsToEarnings <= 1) return 1;
  return clamp01(1 - sessionsToEarnings / 5);
}

/** X5 fundamental: 1 if FundRank < 30, else (50 - FundRank) / 20. */
export const proximityX5 = (fundRank: number): number => (fundRank < 30 ? 1 : clamp01((50 - fundRank) / 20));

/** X6 conviction: ConvRank < 40 on two consecutive t = 1; on one = 0.75; else (60 - ConvRank) / 20. */
export function proximityX6(convRank: number, consecutiveBelow40: number): number {
  if (consecutiveBelow40 >= 2) return 1;
  if (consecutiveBelow40 === 1) return 0.75;
  return clamp01((60 - convRank) / 20);
}

/** X7 trend: weekly close under SMA200 on two consecutive t = 1; on one = 0.75; else 1 - (close/SMA200 - 1) / 0.10. */
export function proximityX7(weeklyClose: number, sma200: number, consecutiveBelow: number): number {
  if (consecutiveBelow >= 2) return 1;
  if (consecutiveBelow === 1) return 0.75;
  return clamp01(1 - (weeklyClose / sma200 - 1) / 0.1);
}

/** X8 time: max of (a) sessions held / 40 while MFE < 1R and (b) weeks since the signal / 52. */
export function proximityX8(sessionsHeld: number, mfeR: number, weeksSinceSignal: number): number {
  return clamp01(Math.max(mfeR < 1 ? sessionsHeld / 40 : 0, weeksSinceSignal / 52));
}

export type Proximities = Partial<Record<XRule, number>>;

/** Rules above `near_trigger_proximity`, closest first. Informative: they never produce a verdict by themselves. */
export function nearTrigger(p: Proximities): { rule: XRule; proximity: number }[] {
  return (Object.entries(p) as [XRule, number][])
    .filter(([, v]) => v > PARAMS.radar.near_trigger_proximity)
    .map(([rule, proximity]) => ({ rule, proximity }))
    .sort((a, b) => b.proximity - a.proximity);
}
