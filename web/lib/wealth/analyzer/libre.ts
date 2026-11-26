// LIBRE profile (docs/ANALYZER.md §4): exhaustion / ceiling-risk score 0-100. Pure: no network, no disk,
// no clock. Aggregation mirrors pipeline/src/radar/wealth/libre_score.py (same fixtures in the tests).
//
// Contract of the denominator: it depends ONLY on the asset class (100 for S&P 500 companies, 85 for the
// rest). A missing datum scores 0 points over that same denominator and is listed as "sin dato".
import { atr, type Ohlcv, rsi, sma, weekly } from "../../indicators";
import { type Component, PARAMS, type Rule } from "./params";

export type Value = number | boolean | null | undefined; // null/undefined = no datum
export type Values = Record<string, Record<string, Value>>;
export type LibreVerdict = "MANTENER" | "VIGILAR" | "REDUCIR" | "VENDER";

export type RuleResult = { component: string; rule: string; value: number | boolean | null; points: number | null; max: number; threshold: string };
export type LibreScore = { points: number; denominator: number; score: number; byComponent: Record<string, number>; noData: string[]; rules: RuleResult[] };

const COMPONENTS = PARAMS.libre.components as Record<string, Component>;

/** Points of one rule; null = "sin dato" (the caller adds 0 and lists it). */
export function rulePoints(rule: Rule, value: Value): number | null {
  if (value === null || value === undefined) return null;
  if (rule.kind === "flag") return value ? rule.points : 0;
  const frac = (Number(value) - rule.lo) / (rule.hi - rule.lo); // hi < lo => descending rule
  return rule.points * Math.min(1, Math.max(0, frac));
}

const thresholdText = (r: Rule) => (r.kind === "flag" ? "se cumple" : `${r.lo} → ${r.hi}`);

export function libreScore(values: Values, sp500: boolean): LibreScore {
  let total = 0;
  let denominator = 0;
  const byComponent: Record<string, number> = {};
  const noData: string[] = [];
  const rules: RuleResult[] = [];
  for (const [cname, comp] of Object.entries(COMPONENTS)) {
    if (comp.applies_to === "sp500" && !sp500) continue; // the only thing that may shrink the denominator
    denominator += comp.max_points;
    let got = 0;
    for (const [rname, rule] of Object.entries(comp.rules)) {
      const v = values[cname]?.[rname];
      const p = rulePoints(rule, v);
      if (p === null) noData.push(`${cname}.${rname}`);
      else got += p;
      rules.push({ component: cname, rule: rname, value: v === undefined ? null : v, points: p, max: rule.points, threshold: thresholdText(rule) });
    }
    byComponent[cname] = got;
    total += got;
  }
  return { points: total, denominator, score: (100 * total) / denominator, byComponent, noData, rules };
}

export function libreVerdict(score: number, rupturaPoints: number): LibreVerdict {
  const t = PARAMS.libre.thresholds;
  if (score < t.vigilar_min) return "MANTENER";
  if (score < t.reducir_min) return "VIGILAR";
  if (score < t.vender_min) return "REDUCIR";
  return rupturaPoints >= t.vender_requires_ruptura_points ? "VENDER" : "REDUCIR"; // exhaustion without a confirmed break
}

// --- calendar contract (ANALYZER §4.3) ---------------------------------------------------------

/** Daily bars that cover the same economic horizon as `sessions` stock sessions (crypto trades 24/7). */
export function equivalentWindow(sessions: number, crypto: boolean): number {
  if (!crypto) return sessions;
  const c = PARAMS.calendar;
  return Math.floor((sessions * c.crypto_days_per_year) / c.stock_sessions_per_year + 0.5);
}

/** A count taken over `window` daily bars, rescaled to the original `sessions` window. */
export const countPerOriginalWindow = (count: number, sessions: number, window: number) => (count * sessions) / window;

// --- indicator values from price bars -----------------------------------------------------------

export type Bar = Ohlcv;
export type Coverage = "ohlcv" | "close"; // close = only closing prices (OHLC and volume rules are "sin dato")

/** Weekly bars that are already closed at `asOf` (stocks close on Friday, crypto on Sunday UTC). */
export function closedWeekly(bars: Bar[], asOf: string, crypto: boolean): Bar[] {
  const w = weekly(bars);
  const last = w[w.length - 1];
  if (!last) return w;
  const monday = (d: string) => {
    const x = new Date(`${d}T00:00:00Z`);
    return new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  };
  const dow = (new Date(`${asOf}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  const sameWeek = monday(last.date) === monday(asOf);
  const closed = !sameWeek || (crypto ? dow === 6 : dow >= 4);
  return closed ? w : w.slice(0, -1);
}

const last = <T>(x: (T | null)[]): T | null => (x.length ? (x[x.length - 1] ?? null) : null);

function wilderAtr(b: Bar[], n: number) {
  return last(atr(b, n));
}

/**
 * Values of every LIBRE rule that price bars can give. Anything that needs data the bars do not have
 * (volume, high/low, enough history) is null = "sin dato". Rank / market rules are added by the caller.
 */
export function priceValues(bars: Bar[], asOf: string, opts: { crypto: boolean; coverage: Coverage }): Values {
  const { crypto, coverage } = opts;
  const full = coverage === "ohlcv";
  const win = (n: number) => equivalentWindow(n, crypto);
  const closes = bars.map((b) => b.close);
  const c = closes[closes.length - 1];
  const wk = closedWeekly(bars, asOf, crypto);
  const wc = wk.map((b) => b.close);
  const wrsi = rsi(wc, 14);

  const out: Values = { extension: {}, agotamiento: {}, ruptura: {} };
  const ext = out.extension as Record<string, Value>;
  const exh = out.agotamiento as Record<string, Value>;
  const rup = out.ruptura as Record<string, Value>;

  // --- extension
  ext.rsi_weekly = last(wrsi);
  const smaD = (n: number) => last(sma(closes, n));
  const m50 = smaD(win(50));
  const a14 = full ? wilderAtr(bars, win(14)) : null;
  ext.d50_atr = c !== undefined && m50 !== null && a14 !== null && a14 !== 0 ? (c - m50) / a14 : null;
  const m200 = smaD(win(200));
  ext.dist_sma200_pct = c !== undefined && m200 !== null ? c / m200 - 1 : null;
  if (wc.length >= 2) {
    let n = 0;
    for (let i = wc.length - 1; i >= 1 && (wc[i] as number) > (wc[i - 1] as number); i--) n++;
    ext.consecutive_up_weeks = n;
  } else ext.consecutive_up_weeks = null;

  // --- exhaustion
  exh.rsi_divergence_weekly = rsiDivergence(wc, wrsi);
  exh.volume_climax = full ? volumeClimax(wk) : null;
  exh.distribution_days = full ? distributionDays(bars, win(25)) : null;
  exh.obv_divergence = full ? obvDivergence(bars, wk) : null;

  // --- break
  rup.chandelier_break = full ? chandelierBreak(bars, win(22)) : null;
  // STRATEGY §8 (X7): the last CLOSED weekly close against the DAILY SMA50 / SMA200 on the date of that close
  // (not a 50/200-week average: that would need 4 years of history).
  const wLast = wk[wk.length - 1];
  const at = wLast ? bars.findIndex((b) => b.date === wLast.date) : -1;
  const dailySma = (n: number) => (at >= 0 ? (sma(closes, win(n))[at] ?? null) : null);
  const s50 = dailySma(50);
  const s200 = dailySma(200);
  rup.weekly_close_below_sma50 = wLast && s50 !== null ? wLast.close < s50 : null;
  rup.weekly_close_below_sma200 = wLast && s200 !== null ? wLast.close < s200 : null;
  return out;
}

/**
 * New 26-week closing high with a weekly RSI lower than at the previous price high. The previous high is
 * the highest local peak of the window (a close above the weeks on both sides), so a continuous climb is
 * never compared with its own previous week. No earlier peak = no divergence.
 */
function rsiDivergence(wc: number[], wrsi: (number | null)[]): boolean | null {
  const n = wc.length;
  if (n < 26) return null;
  const from = n - 26;
  const lastClose = wc[n - 1] as number;
  const rNow = wrsi[n - 1];
  if (rNow === null || rNow === undefined) return null;
  if (!(lastClose > Math.max(...wc.slice(from, n - 1)))) return false; // not a new 26-week high
  let peak = -1;
  for (let j = from + 1; j <= n - 2; j++) {
    const v = wc[j] as number;
    if (v > (wc[j - 1] as number) && v >= (wc[j + 1] as number) && (peak < 0 || v >= (wc[peak] as number))) peak = j;
  }
  if (peak < 0) return false;
  const rPrev = wrsi[peak];
  if (rPrev === null || rPrev === undefined) return null;
  return rNow < rPrev;
}

/** Weekly volume >= 2x the 20-week mean, close in the lower 40 % of the weekly range, 26-week high. */
function volumeClimax(wk: Bar[]): boolean | null {
  const n = wk.length;
  if (n < 21 || wk.every((b) => b.volume === 0)) return null;
  const w = wk[n - 1] as Bar;
  const prev = wk.slice(n - 21, n - 1);
  const avg = prev.reduce((s, b) => s + b.volume, 0) / 20;
  const range = w.high - w.low;
  const lowerClose = range > 0 && (w.close - w.low) / range <= 0.4;
  const highs = wk.slice(Math.max(0, n - 26)).map((b) => b.high);
  return w.volume >= 2 * avg && lowerClose && w.high >= Math.max(...highs);
}

/** Sessions of the last `window` that close -0.2 % or worse on higher volume than the previous session, on the 25-bar scale. */
function distributionDays(bars: Bar[], window: number): number | null {
  if (bars.length < window + 1 || bars.every((b) => b.volume === 0)) return null;
  let count = 0;
  for (let i = bars.length - window; i < bars.length; i++) {
    const b = bars[i] as Bar;
    const p = bars[i - 1] as Bar;
    if (b.close / p.close - 1 <= -0.002 && b.volume > p.volume) count++;
  }
  return countPerOriginalWindow(count, 25, window);
}

/** 13-week closing high without a 13-week high in OBV (cumulative: +volume on up days, -volume on down days). */
function obvDivergence(bars: Bar[], wk: Bar[]): boolean | null {
  if (wk.length < 13 || bars.every((b) => b.volume === 0)) return null;
  const obv: Record<string, number> = {};
  let acc = 0;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i] as Bar;
    const p = bars[i - 1] as Bar;
    acc += b.close > p.close ? b.volume : b.close < p.close ? -b.volume : 0;
    obv[b.date] = acc;
  }
  const tail = wk.slice(-13);
  const o = tail.map((w) => obv[w.date]);
  if (o.some((x) => x === undefined)) return null;
  const closes = tail.map((w) => w.close);
  const priceHigh = (closes[12] as number) >= Math.max(...closes);
  const obvHigh = (o[12] as number) >= Math.max(...(o as number[]));
  return priceHigh && !obvHigh;
}

/** Close below the Chandelier: highest high of the window minus 3 x ATR over the same window (strategy/stops.py). */
function chandelierBreak(bars: Bar[], window: number): boolean | null {
  if (bars.length < window + 1) return null;
  const a = wilderAtr(bars, window);
  if (a === null) return null;
  const hh = Math.max(...bars.slice(-window).map((b) => b.high));
  return (bars[bars.length - 1] as Bar).close < hh - 3 * a;
}
