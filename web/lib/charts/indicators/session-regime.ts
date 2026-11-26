import { etParts, REGULAR_END, REGULAR_START } from "../session";
import type { Tf } from "../timeframes";
import type { Bar } from "../types";
import { ok, type Series } from "./core";
import { isIndexEtf, pos, sampleVariance } from "./quant-common";

// Intraday session regime (block C of ADR-0018). Display only. Stocks on 5m / 15m bars, REGULAR trading hours only (09:30-16:00 ET): pre/post bars are ignored.
//
// Definitions (returns are logs, prices are the CLOSE of the bar that ends at the stated time; "prev close" = the last regular close of the previous session):
//   r_ONFH  = ln(P_10:00 / prev close)          overnight + first half hour (Gao, Han, Li & Zhou 2018)
//   r_ROD   = ln(P_15:30 / prev close)          rest of day up to the last half hour (Baltussen, Da, Lammers & Martens 2021)
//   r_ROD3  = ln(P_15:00 / prev close)          ON + first half hour + middle of the day (Baltussen, Da & Soebhag, end-of-day reversal)
// Each is divided by sigmaPrior, the standard deviation of the daily close-to-close log returns of the last 20 COMPLETE sessions before the day.
//   INDEX_ETF   -> continuation hypothesis: the sign of r_ONFH / r_ROD leans the same way for the last half hour (`lean`).
//   SINGLE_STOCK -> reversal hypothesis: the signal is -r_ROD3 / sigmaPrior (the last half hour tends to go against the day).
// A session with fewer bars than a full day (half-day or missing data) is omitted, except the latest one while it is still in progress.

export type AssetType = "INDEX_ETF" | "SINGLE_STOCK";
export type SessionStat = {
  date: string;
  startIndex: number;
  endIndex: number;
  barsInSession: number;
  complete: boolean;
  /** The latest session when it is not complete yet (stats use what has already printed). */
  inProgress: boolean;
  /** An earlier session with fewer bars than expected: skipped. */
  omitted: boolean;
  prevClose: number | null;
  sigmaPrior: number | null;
  onfh: number | null;
  rod: number | null;
  rod3: number | null;
  onfhZ: number | null;
  rodZ: number | null;
  /** -r_ROD3 / sigmaPrior. */
  rod3Inv: number | null;
  /** INDEX_ETF: both r_ONFH and r_ROD point the same way -> that direction for the last half hour. */
  lean: "alcista" | "bajista" | null;
  /** SINGLE_STOCK: the 20-session volatility is high (annualised above `HIGH_VOL_ANNUAL`): idiosyncratic noise can swamp the reversal. */
  cautionHighVol: boolean;
};

export type SessionRegime = {
  assetType: AssetType;
  barMinutes: number;
  expectedBars: number;
  sessions: SessionStat[];
  /** Per-bar series (null outside the regular session and before each measure is known), constant within a day after it prints. */
  onfhZ: Series;
  rodZ: Series;
  rod3Inv: Series;
  latest: SessionStat | null;
};

export const SESSION_SIGMA_DAYS = 20;
export const HIGH_VOL_ANNUAL = 0.5;
const MINUTES: Partial<Record<Tf, number>> = { "5m": 5, "15m": 15 };

export const isSessionRegimeTf = (tf: Tf): boolean => tf === "5m" || tf === "15m";
export const expectedRthBars = (barMinutes: number): number => (REGULAR_END - REGULAR_START) / barMinutes;

export function intradaySessionRegime(bars: Bar[], { tf, symbol }: { tf: Tf; symbol: string }): SessionRegime | null {
  const barMinutes = MINUTES[tf];
  if (!barMinutes) return null;
  const expected = expectedRthBars(barMinutes);
  const n = bars.length;
  const mk = (): Series => Array(n).fill(null);
  const result: SessionRegime = { assetType: isIndexEtf(symbol) ? "INDEX_ETF" : "SINGLE_STOCK", barMinutes, expectedBars: expected, sessions: [], onfhZ: mk(), rodZ: mk(), rod3Inv: mk(), latest: null };

  // 1) regular-hours bars grouped by New York date
  type Rth = { idx: number; start: number };
  const days: { date: string; rth: Rth[] }[] = [];
  for (let i = 0; i < n; i++) {
    const { date, minutes } = etParts((bars[i] as Bar).t);
    if (minutes < REGULAR_START || minutes >= REGULAR_END) continue;
    const last = days[days.length - 1];
    if (last && last.date === date) last.rth.push({ idx: i, start: minutes });
    else days.push({ date, rth: [{ idx: i, start: minutes }] });
  }

  const priceAt = (rth: Rth[], endMinute: number): number | null => {
    const hit = rth.find((x) => x.start === endMinute - barMinutes);
    const c = hit ? (bars[hit.idx] as Bar).c : null;
    return pos(c) ? c : null;
  };
  const lastClose = (rth: Rth[]): number | null => {
    const l = rth[rth.length - 1];
    const c = l ? (bars[l.idx] as Bar).c : null;
    return pos(c) ? c : null;
  };

  const completeCloses: number[] = []; // closes of complete sessions so far (for sigmaPrior)
  let prevClose: number | null = null;
  days.forEach((day, k) => {
    const complete = day.rth.length === expected;
    const isLast = k === days.length - 1;
    const stat: SessionStat = {
      date: day.date,
      startIndex: (day.rth[0] as Rth).idx,
      endIndex: (day.rth[day.rth.length - 1] as Rth).idx,
      barsInSession: day.rth.length,
      complete,
      inProgress: !complete && isLast,
      omitted: !complete && !isLast,
      prevClose,
      sigmaPrior: null,
      onfh: null,
      rod: null,
      rod3: null,
      onfhZ: null,
      rodZ: null,
      rod3Inv: null,
      lean: null,
      cautionHighVol: false,
    };
    if (!stat.omitted) {
      // volatility of the last 20 complete sessions BEFORE this day (needs 21 closes)
      if (completeCloses.length > SESSION_SIGMA_DAYS) {
        const w = completeCloses.slice(-(SESSION_SIGMA_DAYS + 1));
        const rets = w.slice(1).map((c, i) => Math.log(c / (w[i] as number)));
        const sd = Math.sqrt(sampleVariance(rets));
        stat.sigmaPrior = sd > 0 ? sd : null;
      }
      const lnRet = (at: number): number | null => {
        const p = priceAt(day.rth, at);
        return p !== null && prevClose !== null ? Math.log(p / prevClose) : null;
      };
      stat.onfh = lnRet(REGULAR_START + 30);
      stat.rod = lnRet(REGULAR_END - 30);
      stat.rod3 = lnRet(REGULAR_END - 60);
      const sd = stat.sigmaPrior;
      if (sd !== null) {
        stat.onfhZ = stat.onfh === null ? null : stat.onfh / sd;
        stat.rodZ = stat.rod === null ? null : stat.rod / sd;
        stat.rod3Inv = stat.rod3 === null ? null : -stat.rod3 / sd;
        stat.cautionHighVol = sd * Math.sqrt(252) > HIGH_VOL_ANNUAL;
      }
      if (ok(stat.onfh) && ok(stat.rod) && Math.sign(stat.onfh) === Math.sign(stat.rod) && stat.onfh !== 0) stat.lean = stat.onfh > 0 ? "alcista" : "bajista";
      // per-bar series: a measure is known from the bar that closes at its time
      for (const x of day.rth) {
        if (stat.onfhZ !== null && x.start >= REGULAR_START + 30 - barMinutes) result.onfhZ[x.idx] = stat.onfhZ;
        if (stat.rodZ !== null && x.start >= REGULAR_END - 30 - barMinutes) result.rodZ[x.idx] = stat.rodZ;
        if (stat.rod3Inv !== null && x.start >= REGULAR_END - 60 - barMinutes) result.rod3Inv[x.idx] = stat.rod3Inv;
      }
    }
    const close = lastClose(day.rth);
    if (complete && close !== null) completeCloses.push(close);
    // The next day's "previous close": a complete day, or an early-close day that traded at least until 12:30 ET (a data hole before that leaves it unknown).
    const reachedEarlyClose = (day.rth[day.rth.length - 1] as Rth).start >= 12 * 60 + 30 - barMinutes;
    prevClose = close !== null && (complete || (stat.omitted && reachedEarlyClose)) ? close : null;
    result.sessions.push(stat);
  });
  result.latest = result.sessions[result.sessions.length - 1] ?? null;
  return result;
}
