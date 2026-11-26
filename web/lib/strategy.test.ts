import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { REVIEW } from "./performance";
import { PORTFOLIO, REGIMES } from "./strategy";

type State = { max_positions: number; risk_per_trade: number; gross_exposure: number; max_new_per_week: number };
type Yaml = {
  regime: { states: Record<string, State | undefined> };
  portfolio: {
    M2: { burn_in_weeks: number; burn_in_max_risk: number };
    M6: { max_positions_per_sector: number; max_sector_notional: number };
    M7: { max_open_risk: number };
  };
  review: { min_closed_signals: number; max_expectancy_r: number };
};

const cfg = parse(
  readFileSync(fileURLToPath(new URL("../../pipeline/config/strategy_a_v1.yaml", import.meta.url)), "utf8"),
) as Yaml;

describe("web parameters mirror strategy_a_v1.yaml", () => {
  it("regime limits", () => {
    for (const [state, lim] of Object.entries(REGIMES)) {
      const y = cfg.regime.states[state];
      if (!y) throw new Error(`missing ${state}`);
      expect(lim).toEqual({
        maxPositions: y.max_positions,
        riskPerTrade: y.risk_per_trade,
        grossExposure: y.gross_exposure,
        maxNewPerWeek: y.max_new_per_week,
      });
    }
    expect(Object.keys(cfg.regime.states).sort()).toEqual(Object.keys(REGIMES).sort());
  });

  it("portfolio limits M2, M6, M7", () => {
    const p = cfg.portfolio;
    expect(PORTFOLIO).toEqual({
      burnInWeeks: p.M2.burn_in_weeks,
      burnInMaxRisk: p.M2.burn_in_max_risk,
      maxPositionsPerSector: p.M6.max_positions_per_sector,
      maxSectorNotional: p.M6.max_sector_notional,
      maxOpenRisk: p.M7.max_open_risk,
    });
  });

  it("review thresholds (§11)", () => {
    expect(REVIEW).toEqual({ minClosedSignals: cfg.review.min_closed_signals, maxExpectancyR: cfg.review.max_expectancy_r });
  });
});
