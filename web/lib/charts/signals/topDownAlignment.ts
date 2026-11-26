import { periodKey } from "../timeframes";
import { ALIGN_WEIGHT } from "./config";
import type { AssetProfile, EquitySignalState, PositionMode, SignalBar, SignalVetoFlag } from "./types";

// Strictly causal top-down alignment 1W -> 1D (block D2 of ADR-0018). The weekly regime that conditions a daily bar is the LAST FULLY CLOSED weekly bar whose week is strictly
// before the week of that daily bar: the current week, still open, is never used (a Friday close would otherwise leak into Monday-to-Thursday).

export type RadarConfluence = "ACTIVE_BULL" | "NONE" | "UNAVAILABLE";
/** What the closed weekly bar says: ACTIVE (invested), REDUCED (trimmed), BLOCKED (flat: RISK_OFF, WAIT_VETO or HOLD while flat) or UNKNOWN (weekly history still warming up). */
export type WeeklyRegime = "ACTIVE" | "REDUCED" | "BLOCKED" | "UNKNOWN";
export type AlignedAction =
  | "STAY_CASH_WAIT"
  | "EXIT_TO_CASH"
  | "HOLD_OR_WAIT"
  | "ACCUMULATE_REDUCED"
  | "EXECUTE_FULL_ENTRY"
  | "EXECUTE_SCALED_ENTRY"
  | "PARTIAL_TRIM"
  | "EXIT_POSITION"
  | "HOLD"
  | "WAIT_VETO";

export type AlignedBar = {
  time: number;
  /** Time of the weekly bar used (null when there is none yet). */
  weeklyRefTime: number | null;
  weeklyState: EquitySignalState | null;
  weeklyPositionMode: PositionMode | null;
  regime: WeeklyRegime;
  /** Share of the volatility budget the weekly regime allows: 1 (ACTIVE), 0.5 (REDUCED), 0 (BLOCKED / UNKNOWN). */
  exposureCap: number;
  dailyState: EquitySignalState;
  action: AlignedAction;
  /** Indicative weight in [0, 1] (a multiple of the daily volatility budget). */
  weight: number;
  /** The daily vetoes plus WEEKLY_BEAR_VETO when the weekly regime is BLOCKED. */
  vetos: SignalVetoFlag[];
  radar: RadarConfluence;
};

export const regimeOf = (weekly: SignalBar | null): WeeklyRegime => (!weekly || !weekly.ready ? "UNKNOWN" : weekly.positionMode === "INVESTED" ? "ACTIVE" : weekly.positionMode === "REDUCED" ? "REDUCED" : "BLOCKED");
const CAP: Record<WeeklyRegime, number> = { ACTIVE: 1, REDUCED: 0.5, BLOCKED: 0, UNKNOWN: 0 };

/** Index of the last weekly bar whose week is strictly before the week of `dayTime` (-1 when none). `weeklyTimes` ascending, each stamped inside its own week. */
export function weeklyIndexBefore(weeklyTimes: readonly number[], dayTime: number): number {
  const week = periodKey(dayTime, "1w");
  let lo = 0;
  let hi = weeklyTimes.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (periodKey(weeklyTimes[mid] as number, "1w") < week) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The matrix, for one daily bar given the closed weekly bar. Pure. `wVol` is the daily volatility budget. */
export function alignBar(daily: SignalBar, weekly: SignalBar | null, profile: AssetProfile, radarActive: boolean | null): Omit<AlignedBar, "time" | "weeklyRefTime" | "weeklyState" | "weeklyPositionMode"> {
  const regime = regimeOf(weekly);
  const radar: RadarConfluence = radarActive === null ? "UNAVAILABLE" : radarActive ? "ACTIVE_BULL" : "NONE";
  const wVol = daily.baseVolWeight ?? 0;
  const s = daily.state;
  const wasInvested = daily.prevPositionMode !== "FLAT";
  const base = { regime, exposureCap: CAP[regime], dailyState: s, radar };
  if (!daily.ready) return { ...base, action: "HOLD", weight: 0, vetos: [] };

  if (regime === "BLOCKED" || regime === "UNKNOWN") {
    const vetos: SignalVetoFlag[] = regime === "BLOCKED" ? [...daily.vetos, "WEEKLY_BEAR_VETO"] : [...daily.vetos];
    return { ...base, action: wasInvested ? "EXIT_TO_CASH" : "STAY_CASH_WAIT", weight: 0, vetos };
  }
  const vetos = [...daily.vetos];
  if (s === "RISK_OFF") return { ...base, action: wasInvested ? "EXIT_POSITION" : "STAY_CASH_WAIT", weight: 0, vetos };
  if (s === "TRIM") return { ...base, action: "PARTIAL_TRIM", weight: ALIGN_WEIGHT.trim * wVol, vetos };
  if (s === "WAIT_VETO") return { ...base, action: "WAIT_VETO", weight: 0, vetos };
  if (regime === "REDUCED") {
    if (s === "BUY_TREND") return { ...base, action: "HOLD_OR_WAIT", weight: wasInvested ? ALIGN_WEIGHT.reduced * wVol : 0, vetos };
    if (s === "ACCUMULATE") return { ...base, action: "ACCUMULATE_REDUCED", weight: ALIGN_WEIGHT.reduced * wVol, vetos };
    return { ...base, action: "HOLD", weight: Math.min(daily.indicativeWeight, ALIGN_WEIGHT.reduced * wVol), vetos };
  }
  // ACTIVE
  if (s === "BUY_TREND" || s === "ACCUMULATE") {
    const full = profile === "INDEX_ETF" || radarActive === true;
    return { ...base, action: full ? "EXECUTE_FULL_ENTRY" : "EXECUTE_SCALED_ENTRY", weight: (full ? ALIGN_WEIGHT.full : ALIGN_WEIGHT.scaled) * wVol, vetos };
  }
  return { ...base, action: "HOLD", weight: daily.indicativeWeight, vetos };
}

export type AlignInput = {
  dailyBars: { t: number }[];
  daily: SignalBar[];
  weeklyBars: { t: number }[];
  weekly: SignalBar[];
  profile: AssetProfile;
  /** Is a Radar signal active at that daily bar's time? `null` = Radar context not available. */
  radarActive: ((time: number) => boolean) | null;
};

/** Projects the weekly regime on every daily bar (see the header: last fully closed week strictly before the bar's week) and applies the matrix. */
export function alignTopDown1Wto1D(input: AlignInput): AlignedBar[] {
  const weeklyTimes = input.weeklyBars.map((b) => b.t);
  return input.daily.map((d, i) => {
    const time = (input.dailyBars[i] as { t: number }).t;
    const w = weeklyIndexBefore(weeklyTimes, time);
    const weekly = w >= 0 ? (input.weekly[w] ?? null) : null;
    const a = alignBar(d, weekly, input.profile, input.radarActive ? input.radarActive(time) : null);
    return { time, weeklyRefTime: w >= 0 ? (weeklyTimes[w] as number) : null, weeklyState: weekly?.ready ? weekly.state : null, weeklyPositionMode: weekly?.ready ? weekly.positionMode : null, ...a };
  });
}
