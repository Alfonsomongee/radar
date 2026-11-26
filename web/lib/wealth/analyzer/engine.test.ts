import { describe, expect, it } from "vitest";
import type { Ohlcv } from "../../indicators";
import { analyzeLibre, type LibreInput, sessionsUntil } from "./engine";

const market = { vix: null, vixRatio: 1.1, breadth: 0.4, asOf: "2026-11-11" };
/** `n` daily closes, one a day (7 days a week), ending on a Sunday so the last week is closed. */
function daily(n: number, f: (i: number) => number): Ohlcv[] {
  const end = Date.parse("2026-11-08T00:00:00Z"); // Sunday
  return Array.from({ length: n }, (_, i) => {
    const c = f(i);
    return { date: new Date(end - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10), open: c, high: c, low: c, close: c, volume: 0 };
  });
}
const base = (over: Partial<LibreInput>): LibreInput => ({ instrumentId: "x", crypto: true, sp500: false, bars: daily(400, (i) => 100 + i * 0.5), coverage: "close", market, ...over });

describe("analyzeLibre", () => {
  it("crypto with closing prices only: the denominator stays 85 and OHLC/volume rules are 'sin dato'", () => {
    const a = analyzeLibre(base({}));
    expect(a?.profile).toBe("libre");
    expect(a?.detail.denominator).toBe(85);
    const noData = a?.detail.noData as string[];
    for (const r of ["agotamiento.volume_climax", "agotamiento.distribution_days", "agotamiento.obv_divergence", "ruptura.chandelier_break", "extension.d50_atr", "sentimiento.vix"]) expect(noData).toContain(r);
    expect(noData.some((r) => r.startsWith("fundamentales"))).toBe(false);
  });

  it("a steady uptrend is extended but not broken: it never reaches VENDER", () => {
    const a = analyzeLibre(base({}));
    expect(["MANTENER", "VIGILAR"]).toContain(a?.verdict);
  });

  it("a S&P 500 company adds the fundamentals component to the denominator (100)", () => {
    const a = analyzeLibre(base({ crypto: false, sp500: true, ranks: { fundRank: 20, convRank: 30, asOf: "2026-11-11" }, earningsDate: "2026-11-10" }));
    expect(a?.detail.denominator).toBe(100);
    const rules = a?.detail.rules as { component: string; rule: string; value: unknown; points: number | null }[];
    const fr = rules.find((r) => r.rule === "fund_rank");
    expect([fr?.value, fr?.points]).toEqual([20, 4]);
    expect(rules.find((r) => r.rule === "earnings_within_sessions")?.points).toBe(2); // 2 sessions away
    expect(rules.find((r) => r.rule === "x5_triggered")?.points).toBeNull(); // not connected: sin dato
  });

  it("no bars, no analysis", () => {
    expect(analyzeLibre(base({ bars: [] }))).toBeNull();
  });
});

describe("sessionsUntil", () => {
  it("counts Mon-Fri days after the start date", () => {
    expect(sessionsUntil("2026-11-06", "2026-11-09")).toBe(1); // Fri -> Mon
    expect(sessionsUntil("2026-11-09", "2026-11-13")).toBe(4);
    expect(sessionsUntil("2026-11-09", "2026-11-09")).toBe(0);
  });
});
