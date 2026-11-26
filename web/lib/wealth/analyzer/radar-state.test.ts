import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import type { Bar } from "./libre";
import { c4, entryRulesFailed, firedFromEvents, radarState, RADAR_STATE_PARAMS, type RadarEvent, recentScore, type ScoreRow, x5Triggered, yearAgoRow } from "./radar-state";

const bars = (n: number, f: (i: number) => number, end = "2026-11-06"): Bar[] =>
  Array.from({ length: n }, (_, i) => {
    const c = f(i);
    const d = new Date(Date.parse(`${end}T00:00:00Z`) - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { date: d, open: c, high: c + 1, low: c - 1, close: c, volume: 1000 };
  });
const up = bars(300, (i) => 100 + i * 0.2);
const down = bars(300, (i) => 200 - i * 0.2);
const score = (over: Partial<ScoreRow> = {}): ScoreRow => ({ as_of: "2026-11-04", conv_rank: 85, fund_rank: 70, mom_rank: 60, raw: { roic_ttm: 0.2, beneish_m: -3 }, ...over });

describe("mirror of strategy_a_v1.yaml", () => {
  it("the numbers used to read the radar state are the strategy's", () => {
    const y = parse(readFileSync(path.resolve(process.cwd(), "..", "pipeline", "config", "strategy_a_v1.yaml"), "utf8")) as Record<string, Record<string, unknown>>;
    const x5 = (y.exits as { X5: Record<string, number> }).X5;
    const x6 = (y.exits as { X6: Record<string, number> }).X6;
    expect(RADAR_STATE_PARAMS.selection).toEqual(y.selection);
    expect(RADAR_STATE_PARAMS.exits.X5).toEqual({ max_fund_rank: x5.max_fund_rank, min_triggers: x5.min_triggers, roic_drop_pp: x5.roic_drop_pp });
    expect(RADAR_STATE_PARAMS.exits.X6).toEqual({ max_conv_rank: x6.max_conv_rank, consecutive_weeks: x6.consecutive_weeks });
    expect(RADAR_STATE_PARAMS.universe.G7.beneish_alert).toBe((y.universe as { G7: { beneish_alert: number } }).G7.beneish_alert);
  });
});

describe("C4 and the entry selection", () => {
  it("C4 needs the three conditions and enough history", () => {
    expect(c4(up)).toBe(true);
    expect(c4(down)).toBe(false);
    expect(c4(up.slice(0, 100))).toBeNull();
  });
  it("passes only when C1-C4 all pass; any failure fails it; unknown inputs are 'sin dato' unless something already fails", () => {
    expect(entryRulesFailed(score(), "RISK_ON", up)).toBe(false);
    expect(entryRulesFailed(score({ fund_rank: 49 }), "RISK_ON", up)).toBe(true); // C2
    expect(entryRulesFailed(score({ mom_rank: 49 }), "RISK_ON", up)).toBe(true); // C3
    expect(entryRulesFailed(score(), "RISK_ON", down)).toBe(true); // C4
    expect(entryRulesFailed(score({ conv_rank: 85 }), "DEFENSIVE", up)).toBe(true); // C1 needs 90 in DEFENSIVE
    expect(entryRulesFailed(score({ conv_rank: 90 }), "DEFENSIVE", up)).toBe(false);
    expect(entryRulesFailed(score({ conv_rank: 79.9 }), "NEUTRAL", up)).toBe(true);
    expect(entryRulesFailed(null, "RISK_ON", up)).toBeNull(); // no recent row
    expect(entryRulesFailed(score(), "STRESS", up)).toBeNull(); // C1 has no threshold in STRESS
    expect(entryRulesFailed(score({ fund_rank: 10 }), "STRESS", up)).toBe(true); // but C2 already fails
    expect(entryRulesFailed(score(), "RISK_ON", up.slice(0, 100))).toBeNull(); // not enough history for C4
    expect(entryRulesFailed(score({ conv_rank: null }), "RISK_ON", up)).toBeNull();
  });
  it("a score row only counts when it is recent", () => {
    const h = [score({ as_of: "2026-10-01" }), score({ as_of: "2026-11-04" })];
    expect(recentScore(h, "2026-11-11")?.as_of).toBe("2026-11-04");
    expect(recentScore([score({ as_of: "2026-09-01" })], "2026-11-11")).toBeNull();
  });
});

describe("X5 read from the stored rows", () => {
  const hist = [score({ as_of: "2025-11-05", raw: { roic_ttm: 0.3, beneish_m: -3 } }), score()];
  it("FundRank < 30 fires on its own", () => {
    expect(x5Triggered(score({ fund_rank: 29 }), hist, "2026-11-04")).toBe(true);
    expect(x5Triggered(score({ fund_rank: 30 }), hist, "2026-11-04")).toBe(false);
  });
  it("needs 2 secondary triggers: ROIC down more than 5 pp against 52 weeks earlier AND Beneish in alert", () => {
    const roicDrop = score({ raw: { roic_ttm: 0.2, beneish_m: -3 } }); // 0.2 < 0.3 - 0.05
    expect(x5Triggered(roicDrop, hist, "2026-11-04")).toBe(false); // only one secondary
    expect(x5Triggered(score({ raw: { roic_ttm: 0.2, beneish_m: -1.5 } }), hist, "2026-11-04")).toBe(true);
    expect(x5Triggered(score({ raw: { roic_ttm: 0.28, beneish_m: -1.5 } }), hist, "2026-11-04")).toBe(false); // ROIC within 5 pp
  });
  it("N/A never triggers; unknown FundRank is 'sin dato'", () => {
    expect(x5Triggered(score({ fund_rank: null }), hist, "2026-11-04")).toBeNull();
    expect(x5Triggered(null, hist, "2026-11-04")).toBeNull();
    expect(x5Triggered(score({ raw: { beneish_m: -1.5 } }), [], "2026-11-04")).toBe(false); // no year-ago row: ROIC N/A
  });
  it("picks the weekly row closest to 52 weeks earlier, within 3 weeks", () => {
    expect(yearAgoRow(hist, "2026-11-04")?.as_of).toBe("2025-11-05");
    expect(yearAgoRow([score({ as_of: "2026-06-01" })], "2026-11-04")).toBeNull();
  });
});

describe("RADAR profile read from the stored events", () => {
  const ev = (type: string, ts: string, price: number | null = null, detail: Record<string, unknown> | null = null): RadarEvent => ({ ts, type, price, detail });
  const base = (events: RadarEvent[], over: Record<string, unknown> = {}) => radarState({
    asOf: "2026-11-06", signal: { as_of: "2026-09-04", stop0: 90 }, stopCurrent: 95, events, scores: [score()], bars: up, nextEarnings: null, ...over,
  });
  const fill = ev("TRIGGERED", "2026-09-10T13:30:00Z", 100);

  it("no exit event: MANTENER", () => {
    const s = base([fill, ev("STOP_RAISED", "2026-10-01T00:00:00Z", 95)]);
    expect([s.verdict, s.rule, s.fired]).toEqual(["MANTENER", null, []]);
  });
  it("a weekly exit event fires its rule (FUND_EXIT -> X5 -> VENDER); precedence follows STRATEGY §8", () => {
    expect(base([fill, ev("FUND_EXIT", "2026-11-04T00:00:00Z")]).rule).toBe("X5");
    const both = base([fill, ev("CONVICTION_EXIT", "2026-11-04T00:00:00Z"), ev("EARNINGS_REDUCE", "2026-11-05T00:00:00Z")]);
    expect([both.rule, both.verdict]).toEqual(["X4", "REDUCIR"]); // X4 > X6
    const stop = base([fill, ev("STOPPED", "2026-11-05T00:00:00Z", 94), ev("CLOSED", "2026-11-05T00:00:00Z", 94, { rule: "X1" })]);
    expect([stop.rule, stop.verdict, stop.closedInRadar]).toEqual(["X1", "VENDER", true]);
  });
  it("an X4 reduction counts for its week only", () => {
    expect(base([fill, ev("EARNINGS_REDUCE", "2026-11-05T00:00:00Z")]).verdict).toBe("REDUCIR");
    expect(base([fill, ev("EARNINGS_REDUCE", "2026-10-01T00:00:00Z")]).verdict).toBe("MANTENER");
  });
  it("never emits AÑADIR", () => {
    for (const events of [[fill], [fill, ev("TREND_EXIT", "2026-11-05T00:00:00Z")], [fill, ev("TIME_EXIT", "2026-11-05T00:00:00Z")]]) expect(["MANTENER", "REDUCIR", "VENDER"]).toContain(base(events).verdict);
  });
  it("proximities come from the stored stop, ranks and prices", () => {
    const s = base([fill], { bars: bars(300, (i) => (i < 299 ? 100 : 96)) });
    expect(s.proximities.X1).toBeCloseTo(1 - (96 - 95) / (100 - 90)); // 0.9
    expect(s.proximities.X5).toBe(0); // FundRank 70
    expect(s.proximities.X6).toBe(0); // ConvRank 85 -> (60-85)/20 clamped
    expect(s.proximities.X7).toBeDefined();
    expect(s.proximities.X8).toBeGreaterThanOrEqual(0);
  });
  it("says what it could not read instead of guessing", () => {
    const s = base([ev("TRIGGERED", "2026-09-10T13:30:00Z", null)], { stopCurrent: null, scores: [] });
    expect(s.notes.join(" ")).toContain("X1");
    expect(s.notes.join(" ")).toContain("X5");
  });
  it("firedFromEvents is pure over the event list", () => {
    expect(firedFromEvents([], "2026-11-06")).toEqual({ fired: [], closed: false });
  });
});
