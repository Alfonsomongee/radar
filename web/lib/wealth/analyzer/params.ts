// analyzer-v1 numbers (PROVISIONAL). Mirror of pipeline/config/analyzer_rules_v1.yaml, which is the
// source of truth: params.test.ts fails if the two ever differ. Changing a number needs analyzer-v2 + ADR.

export type LinearRule = { kind: "linear"; lo: number; hi: number; points: number };
export type FlagRule = { kind: "flag"; points: number; sessions?: number };
export type Rule = LinearRule | FlagRule;
export type Component = { max_points: number; applies_to?: "sp500"; rules: Record<string, Rule> };

export const RULES_VERSION = "analyzer-v1";

export const PARAMS = {
  version: RULES_VERSION,
  status: "PROVISIONAL",
  nucleo: {
    verdicts: ["MANTENER", "APORTAR_AQUI", "REVISAR"],
    band_underweight_pp: 2.0,
    band_overweight_pp: 5.0,
    nav_stale_days: 5,
    review_on_cost_incident: true,
    review_without_target: true,
  },
  radar: {
    verdicts: ["MANTENER", "REDUCIR", "VENDER"],
    near_trigger_proximity: 0.75,
    fired_verdict: { X1: "VENDER", X2: "VENDER", X4: "REDUCIR", X5: "VENDER", X6: "VENDER", X7: "VENDER", X8: "VENDER" },
  },
  libre: {
    verdicts: ["MANTENER", "VIGILAR", "REDUCIR", "VENDER"],
    scoring: { missing_data: "zero_points", denominator: "applicable_components" },
    thresholds: { vigilar_min: 35, reducir_min: 55, vender_min: 75, vender_requires_ruptura_points: 10 },
    components: {
      extension: {
        max_points: 25,
        rules: {
          rsi_weekly: { kind: "linear", lo: 65.0, hi: 80.0, points: 7 },
          d50_atr: { kind: "linear", lo: 1.5, hi: 4.5, points: 7 },
          dist_sma200_pct: { kind: "linear", lo: 0.2, hi: 0.5, points: 6 },
          consecutive_up_weeks: { kind: "linear", lo: 5, hi: 10, points: 5 },
        },
      },
      agotamiento: {
        max_points: 25,
        rules: {
          rsi_divergence_weekly: { kind: "flag", points: 8 },
          volume_climax: { kind: "flag", points: 6 },
          distribution_days: { kind: "linear", lo: 3, hi: 7, points: 6 },
          obv_divergence: { kind: "flag", points: 5 },
        },
      },
      ruptura: {
        max_points: 25,
        rules: {
          chandelier_break: { kind: "flag", points: 10 },
          weekly_close_below_sma50: { kind: "flag", points: 8 },
          weekly_close_below_sma200: { kind: "flag", points: 7 },
        },
      },
      fundamentales: {
        max_points: 15,
        applies_to: "sp500",
        rules: {
          fund_rank: { kind: "linear", lo: 50.0, hi: 25.0, points: 4 },
          conv_rank: { kind: "linear", lo: 50.0, hi: 25.0, points: 3 },
          x5_triggered: { kind: "flag", points: 4 },
          earnings_within_sessions: { kind: "flag", points: 2, sessions: 3 },
          radar_entry_rules_failed: { kind: "flag", points: 2 },
        },
      },
      sentimiento: {
        max_points: 10,
        rules: {
          vix: { kind: "linear", lo: 20.0, hi: 35.0, points: 4 },
          vix_vix3m: { kind: "linear", lo: 1.0, hi: 1.15, points: 3 },
          breadth200: { kind: "linear", lo: 0.5, hi: 0.3, points: 3 },
        },
      },
    } as Record<string, Component>,
  },
  calendar: { stock_sessions_per_year: 252, crypto_days_per_year: 365 },
  tracking: {
    horizons_weeks: [4, 13, 26],
    benchmark: "SPY_EUR",
    sell_episode: { verdict: "VENDER", ends_on: ["MANTENER", "POSICION_CERRADA"], measured_from: "first_sell_date" },
    review_min_sell_episodes: 30,
    review_alpha: 0.1,
  },
} as const;
