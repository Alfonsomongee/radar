import { describe, expect, it } from "vitest";
import { CALIBRATION_HORIZON, signalQuality } from "./signal-quality";

const sig = (id: string, score: number | null) => ({ id, trigger_price: 100, stop0: 90, r_usd: 10, blocked_by: null, score });
const ev = (signal_id: string, type: string, ts: string, price: number, rule?: string) => ({ signal_id, type, ts: `${ts}T20:00:00Z`, price, detail: rule ? { rule } : null });
const closedAt = (id: string, exit: number, rule = "X1") => [ev(id, "TRIGGERED", "2026-01-05", 100), ev(id, "CLOSED", "2026-01-25", exit, rule)];

describe("signal quality", () => {
  it("wins, losses, payoff, histogram, holding time and exits", () => {
    const sigs = [sig("a", 50), sig("b", 60), sig("c", 70), sig("d", 80)];
    const events = [...closedAt("a", 90), ...closedAt("b", 125, "TREND_EXIT"), ...closedAt("c", 135, "TREND_EXIT"), ev("d", "TRIGGERED", "2026-01-05", 100)];
    const q = signalQuality(sigs, events, []);
    expect(q.closed).toBe(3);
    expect(q.avgWinR).toBeCloseTo(3, 9); // (2.5 + 3.5) / 2
    expect(q.avgLossR).toBe(-1);
    expect(q.payoff).toBeCloseTo(3, 9);
    expect(q.medianR).toBe(2.5);
    expect(q.histogram.map((h) => h.n)).toEqual([0, 1, 0, 0, 1, 1]); // -1 falls in "−1R a 0"
    expect(q.medianDays).toBe(20);
    expect(q.exits[0]).toEqual({ rule: "TREND_EXIT", n: 2, avgR: 3 });
    expect(q.calibration).toBeNull(); // fewer than 9 scored
  });

  it("calibration splits the scored signals in three bands", () => {
    const sigs = Array.from({ length: 9 }, (_, i) => sig(`s${i}`, 10 * i));
    const outs = sigs.map((s, i) => ({ signal_id: s.id, horizon: CALIBRATION_HORIZON, ret_usd: 0.01 * i, ret_eur: null, spy_ret_usd: 0, spy_ret_eur: null, sector_ret_usd: null, mfe_r: null, mae_r: null }));
    const c = signalQuality(sigs, [], outs).calibration;
    expect(c?.map((b) => b.n)).toEqual([3, 3, 3]);
    expect(c?.[0]?.meanExcess).toBeCloseTo(0.01, 9);
    expect(c?.[2]?.meanExcess).toBeCloseTo(0.07, 9);
    expect(c?.[2]?.minScore).toBe(60);
  });
});
