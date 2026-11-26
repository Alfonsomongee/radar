import { describe, expect, it } from "vitest";
import type { RuleLine } from "./explain";
import { scenarioFacts } from "./scenarios";

// Position from the reported case: 24 of 85 points (28.24), MANTENER.
const rules: RuleLine[] = [
  { component: "extension", rule: "rsi_weekly", value: 50, points: 0, max: 7, threshold: "65 → 80" },
  { component: "agotamiento", rule: "distribution_days", value: 7.64, points: 6, max: 6, threshold: "3 → 7" },
  { component: "agotamiento", rule: "volume_climax", value: null, points: null, max: 6, threshold: "se cumple" },
  { component: "ruptura", rule: "chandelier_break", value: true, points: 10, max: 10, threshold: "se cumple" },
  { component: "ruptura", rule: "weekly_close_below_sma50", value: true, points: 8, max: 8, threshold: "se cumple" },
  { component: "ruptura", rule: "weekly_close_below_sma200", value: false, points: 0, max: 7, threshold: "se cumple" },
];

describe("scenarioFacts", () => {
  const f = scenarioFacts(rules, 85);

  it("computes the score if an inactive flag were met, with the engine verdict for that score", () => {
    expect(f["esc.ruptura.weekly_close_below_sma200"]).toBe("Si se cumpliera (+7 puntos): puntuación 36.47 sobre 100, veredicto VIGILAR (ahora MANTENER)");
  });
  it("computes the score if an active flag stopped being met", () => {
    expect(f["esc.ruptura.weekly_close_below_sma50"]).toBe("Si dejara de cumplirse (-8 puntos): puntuación 18.82 sobre 100, veredicto MANTENER (ahora MANTENER)");
  });
  it("a linear rule below its maximum says what value would give it all its points", () => {
    expect(f["esc.extension.rsi_weekly.max"]).toBe("Si llegara a 80 (+7 puntos): puntuación 36.47 sobre 100, veredicto VIGILAR (ahora MANTENER)");
  });
  it("a linear rule with points says what value would take them away", () => {
    expect(f["esc.agotamiento.distribution_days.cero"]).toBe("Si volviera a 3 (-6 puntos): puntuación 21.18 sobre 100, veredicto MANTENER (ahora MANTENER)");
  });
  it("skips rules without data (sin dato) and rules that are already at the extreme of every direction", () => {
    expect(f["esc.agotamiento.volume_climax"]).toBeUndefined();
  });
  it("returns nothing for a profile with no rules (NUCLEO / RADAR)", () => {
    expect(scenarioFacts([], 100)).toEqual({});
  });
  it("respects «VENDER needs a break»: 75 points without a break is REDUCIR, with the Chandelier break it is VENDER", () => {
    const r = (component: string, rule: string, points: number, max: number, flag = true): RuleLine => ({ component, rule, value: flag ? points > 0 : points, points, max, threshold: flag ? "se cumple" : "1 → 2" });
    const sp500: RuleLine[] = [
      r("extension", "rsi_weekly", 7, 7, false), r("extension", "d50_atr", 7, 7, false), r("extension", "dist_sma200_pct", 6, 6, false), r("extension", "consecutive_up_weeks", 5, 5, false),
      r("agotamiento", "rsi_divergence_weekly", 8, 8), r("agotamiento", "volume_climax", 6, 6), r("agotamiento", "distribution_days", 6, 6, false), r("agotamiento", "obv_divergence", 5, 5),
      r("fundamentales", "fund_rank", 4, 4, false), r("fundamentales", "conv_rank", 3, 3, false), r("fundamentales", "x5_triggered", 4, 4), r("fundamentales", "earnings_within_sessions", 2, 2), r("fundamentales", "radar_entry_rules_failed", 2, 2),
      r("sentimiento", "vix", 4, 4, false), r("sentimiento", "vix_vix3m", 3, 3, false), r("sentimiento", "breadth200", 3, 3, false),
      r("ruptura", "chandelier_break", 0, 10),
    ];
    const g = scenarioFacts(sp500, 100);
    expect(g["esc.ruptura.chandelier_break"]).toBe("Si se cumpliera (+10 puntos): puntuación 85 sobre 100, veredicto VENDER (ahora REDUCIR)");
  });
});
