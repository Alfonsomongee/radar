// Reads the state the radar ALREADY stores (scores_weekly, signals, positions, signal_events) to answer
// the questions the analyzer asks about S&P 500 shares: does it still meet the entry selection C1-C4,
// would X5 fire, and what is the exit state of a position linked to a signal (RADAR profile).
// The strategy's exit rules X1-X8 are NOT ported: the radar remains their single source of truth and
// this module only translates what it stored. The few numbers it needs mirror
// pipeline/config/strategy_a_v1.yaml (radar-state.test.ts fails if they differ). Pure.
import { sma } from "../../indicators";
import { sessionsUntil } from "./engine";
import { type Bar, closedWeekly } from "./libre";
import { proximityStop, proximityX4, proximityX5, proximityX6, proximityX7, proximityX8, type Proximities, radarVerdict, type RadarVerdict, type XRule } from "./radar";

export const RADAR_STATE_PARAMS = {
  selection: { C1: { min_conv_rank: 80, min_conv_rank_defensive: 90 }, C2: { min_fund_rank: 50 }, C3: { min_mom_rank: 50 }, C4: { sma_fast: 50, sma_slow: 200, slope_lookback_sessions: 20 } },
  exits: { X5: { max_fund_rank: 30, min_triggers: 2, roic_drop_pp: 0.05 }, X6: { max_conv_rank: 40, consecutive_weeks: 2 } },
  universe: { G7: { beneish_alert: -1.78 } },
} as const;

const P = RADAR_STATE_PARAMS;

export type ScoreRow = { as_of: string; conv_rank: number | null; fund_rank: number | null; mom_rank: number | null; raw: Record<string, unknown> | null };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Latest score row if it is recent enough to speak for "today" (the radar runs weekly). */
export function recentScore(history: ScoreRow[], asOf: string, maxAgeDays = 14): ScoreRow | null {
  const r = [...history].sort((a, b) => b.as_of.localeCompare(a.as_of))[0];
  return r && daysBetween(r.as_of, asOf) <= maxAgeDays && daysBetween(r.as_of, asOf) >= -maxAgeDays ? r : null;
}

/** C4 (STRATEGY §5.1): C > SMA200 and SMA50 > SMA200 and SMA200_t > SMA200_{t-20}. null = not enough history. */
export function c4(bars: Bar[]): boolean | null {
  const { sma_fast: f, sma_slow: s, slope_lookback_sessions: lb } = P.selection.C4;
  const closes = bars.map((b) => b.close);
  if (closes.length < s + lb) return null;
  const sma200 = sma(closes, s);
  const last = closes.length - 1;
  const [now, prev, fast] = [sma200[last], sma200[last - lb], sma(closes, f)[last]];
  if (now == null || prev == null || fast == null) return null;
  return (closes[last] as number) > now && fast > now && now > prev;
}

/**
 * LIBRE flag `radar_entry_rules_failed`: true if today's data would fail C1-C4 as a new signal, false if it
 * passes all four, null ("sin dato") when the radar has no recent row or a needed input is missing and
 * nothing else already fails it. C1 has no threshold in STRESS (no entries at all): then it is unknown.
 */
export function entryRulesFailed(score: ScoreRow | null, regimeState: string | null, bars: Bar[]): boolean | null {
  if (!score) return null;
  const { C1, C2, C3 } = P.selection;
  const c1Min = regimeState === "DEFENSIVE" ? C1.min_conv_rank_defensive : regimeState === "NEUTRAL" || regimeState === "RISK_ON" ? C1.min_conv_rank : null;
  const checks: (boolean | null)[] = [
    c1Min === null || score.conv_rank === null ? null : score.conv_rank >= c1Min,
    score.fund_rank === null ? null : score.fund_rank >= C2.min_fund_rank,
    score.mom_rank === null ? null : score.mom_rank >= C3.min_mom_rank,
    c4(bars),
  ];
  if (checks.some((c) => c === false)) return true;
  return checks.some((c) => c === null) ? null : false;
}

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** The weekly row about 4 fiscal quarters (52 weeks) earlier: its ROIC is the value as first reported then. */
export function yearAgoRow(history: ScoreRow[], asOf: string): ScoreRow | null {
  let best: ScoreRow | null = null;
  for (const r of history) {
    const d = Math.abs(daysBetween(r.as_of, asOf) - 364);
    if (d <= 21 && (best === null || d < Math.abs(daysBetween(best.as_of, asOf) - 364))) best = r;
  }
  return best;
}

/**
 * LIBRE flag `x5_triggered` (STRATEGY §8, x5_triggers): FundRank < 30, or at least 2 secondary triggers. Of the
 * four secondaries only ROIC (against the row 52 weeks earlier) and Beneish can be read from the stored rows;
 * F-score (needs the entry value) and accruals (needs "net income TTM rising") are N/A for a share that was
 * not entered by the radar and, as in the strategy, N/A never triggers. null when FundRank is unknown.
 */
export function x5Triggered(score: ScoreRow | null, history: ScoreRow[], asOf: string): boolean | null {
  if (!score || score.fund_rank === null) return null;
  if (score.fund_rank < P.exits.X5.max_fund_rank) return true;
  const roic = num(score.raw?.roic_ttm);
  const ago = num(yearAgoRow(history, asOf)?.raw?.roic_ttm);
  const beneish = num(score.raw?.beneish_m);
  const hits = (roic !== null && ago !== null && roic < ago - P.exits.X5.roic_drop_pp ? 1 : 0) + (beneish !== null && beneish >= P.universe.G7.beneish_alert ? 1 : 0);
  return hits >= P.exits.X5.min_triggers;
}

// --- RADAR profile: exit state of a position linked to a signal -------------------------------------

export type RadarEvent = { ts: string; type: string; price: number | null; detail: Record<string, unknown> | null };
export type RadarInput = {
  asOf: string;
  signal: { as_of: string; stop0: number };
  stopCurrent: number | null;
  events: RadarEvent[];
  scores: ScoreRow[]; // history of the ticker
  bars: Bar[];
  nextEarnings: string | null;
};
export type RadarState = { verdict: RadarVerdict; rule: XRule | null; fired: XRule[]; closedInRadar: boolean; proximities: Proximities; notes: string[] };

const EVENT_RULE: Record<string, XRule> = { FUND_EXIT: "X5", CONVICTION_EXIT: "X6", TREND_EXIT: "X7", TIME_EXIT: "X8", STOPPED: "X1" };
const asRule = (x: unknown): XRule | null => (typeof x === "string" ? (EVENT_RULE[x] ?? (/^X[1-8]$/.test(x) ? (x as XRule) : null)) : null);

/** Fired rules from the events the radar stored. An X4 reduction counts for the week it happened (the order is pending). */
export function firedFromEvents(events: RadarEvent[], asOf: string): { fired: XRule[]; closed: boolean } {
  const fired = new Set<XRule>();
  let closed = false;
  for (const e of events) {
    if (e.type === "CLOSED") {
      closed = true;
      const r = asRule(e.detail?.rule);
      if (r) fired.add(r);
    }
    const r = EVENT_RULE[e.type];
    if (r) fired.add(r);
    if (e.type === "EARNINGS_REDUCE" && daysBetween(e.ts.slice(0, 10), asOf) <= 7) fired.add("X4");
  }
  return { fired: [...fired], closed };
}

/** Verdict and proximities of a RADAR position, read from the radar's stored state. */
export function radarState(i: RadarInput): RadarState {
  const { fired, closed } = firedFromEvents(i.events, i.asOf);
  const { verdict, rule } = radarVerdict(fired);
  const notes: string[] = [];
  const prox: Proximities = {};
  const fill = i.events.find((e) => e.type === "TRIGGERED")?.price ?? null;
  const closes = i.bars.map((b) => b.close);
  const close = closes[closes.length - 1];
  const r = fill !== null ? fill - i.signal.stop0 : null; // risk per share (1R)

  if (close !== undefined && fill !== null && i.stopCurrent !== null) prox.X1 = proximityStop(close, i.stopCurrent, fill, i.signal.stop0);
  else notes.push("X1: falta el stop vigente o el precio de entrada");
  const cur = recentScore(i.scores, i.asOf);
  if (cur?.fund_rank != null) prox.X5 = proximityX5(cur.fund_rank);
  else notes.push("X5: sin FundRank reciente");
  if (cur?.conv_rank != null) {
    const below = [...i.scores].sort((a, b) => b.as_of.localeCompare(a.as_of)).map((s) => s.conv_rank);
    let n = 0;
    while (n < below.length && below[n] != null && (below[n] as number) < P.exits.X6.max_conv_rank) n++;
    prox.X6 = proximityX6(cur.conv_rank, Math.min(n, P.exits.X6.consecutive_weeks));
  } else notes.push("X6: sin ConvRank reciente");
  const w = weeklyVsSma200(i.bars, i.asOf, false);
  if (w.length) {
    let below = 0;
    for (const x of [...w].reverse()) { if (x.close < x.sma) below++; else break; }
    const last = w[w.length - 1] as { close: number; sma: number };
    prox.X7 = proximityX7(last.close, last.sma, Math.min(below, 2));
  } else notes.push("X7: sin historia suficiente para la SMA200");
  if (fill !== null && r !== null && r > 0 && close !== undefined) {
    const gainR = (close - fill) / r;
    const held = i.bars.filter((b) => b.date > (i.events.find((e) => e.type === "TRIGGERED")?.ts.slice(0, 10) ?? "9999")).length;
    const mfeR = (Math.max(...i.bars.filter((b) => b.date > (i.events.find((e) => e.type === "TRIGGERED")?.ts.slice(0, 10) ?? "9999")).map((b) => b.high), fill) - fill) / r;
    prox.X4 = proximityX4(i.nextEarnings ? sessionsUntil(i.asOf, i.nextEarnings) : null, gainR);
    prox.X8 = proximityX8(held, mfeR, Math.floor(daysBetween(i.signal.as_of, i.asOf) / 7));
  } else notes.push("X4/X8: falta el precio de entrada");
  return { verdict, rule, fired, closedInRadar: closed, proximities: prox, notes };
}

/** Last `n` closed weekly closes against the DAILY SMA200 on the date of each close (STRATEGY X7). */
export function weeklyVsSma200(bars: Bar[], asOf: string, crypto: boolean, n = 2): { date: string; close: number; sma: number }[] {
  const wk = closedWeekly(bars, asOf, crypto);
  const closes = bars.map((b) => b.close);
  const s200 = sma(closes, 200);
  const out: { date: string; close: number; sma: number }[] = [];
  for (const w of wk.slice(-n)) {
    const at = bars.findIndex((b) => b.date === w.date);
    const v = at >= 0 ? s200[at] : null;
    if (v == null) return [];
    out.push({ date: w.date, close: w.close, sma: v });
  }
  return out;
}
