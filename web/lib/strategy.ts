// Strategy A-1.0 parameters the web needs (STRATEGY §6-§7). They mirror
// pipeline/config/strategy_a_v1.yaml; strategy.test.ts fails if they drift apart.

export type RegimeState = "STRESS" | "DEFENSIVE" | "NEUTRAL" | "RISK_ON";

export type RegimeLimits = {
  maxPositions: number;
  riskPerTrade: number;
  grossExposure: number;
  maxNewPerWeek: number;
};

export const REGIMES: Record<RegimeState, RegimeLimits> = {
  STRESS: { maxPositions: 0, riskPerTrade: 0, grossExposure: 0, maxNewPerWeek: 0 },
  DEFENSIVE: { maxPositions: 6, riskPerTrade: 0.005, grossExposure: 0.5, maxNewPerWeek: 2 },
  NEUTRAL: { maxPositions: 9, riskPerTrade: 0.0075, grossExposure: 0.75, maxNewPerWeek: 3 },
  RISK_ON: { maxPositions: 12, riskPerTrade: 0.01, grossExposure: 1, maxNewPerWeek: 4 },
};

export const PORTFOLIO = {
  burnInWeeks: 8, // rule: M2
  burnInMaxRisk: 0.005, // rule: M2
  maxPositionsPerSector: 3, // rule: M6
  maxSectorNotional: 0.3, // rule: M6
  maxOpenRisk: 0.08, // rule: M7
} as const;

export const REGIME_LABEL: Record<RegimeState, string> = {
  STRESS: "Estrés",
  DEFENSIVE: "Defensivo",
  NEUTRAL: "Neutral",
  RISK_ON: "Riesgo activado",
};

export function isRegimeState(s: unknown): s is RegimeState {
  return typeof s === "string" && s in REGIMES;
}

/** Exit and event names shown in Spanish (STRATEGY §8, SPEC §4.3). */
export const EVENT_LABEL: Record<string, string> = {
  PENDING: "pendiente",
  TRIGGERED: "ejecutada",
  EXPIRED: "caducada",
  GAPPED_OVER: "hueco sobre el límite",
  INVALIDATED: "invalidada",
  STOP_RAISED: "stop subido",
  BE: "stop a break-even (X3)",
  EARNINGS_REDUCE: "venta de la mitad (X4)",
  STOPPED: "stop alcanzado",
  CLOSED: "cerrada",
};

export const EXIT_LABEL: Record<string, string> = {
  X1: "stop (X1/X2)",
  FUND_EXIT: "deterioro fundamental (X5)",
  CONVICTION_EXIT: "pérdida de convicción (X6)",
  TREND_EXIT: "pérdida de tendencia (X7)",
  TIME_EXIT: "tiempo (X8)",
};
