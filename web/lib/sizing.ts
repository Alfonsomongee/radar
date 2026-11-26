// Position size and portfolio checks M2-M7, M9 (STRATEGY §7). Port of
// pipeline/src/radar/strategy/sizing.py for the /cartera calculator. Pure functions.
// Money: capital in EUR (M1); prices, stops and R in USD; eurusd = USD per EUR.
// M8 needs return series and M10 the equity history: the weekly pipeline applies them
// and records the result in signals.blocked_by, which the page shows next to this check.

import { PORTFOLIO, REGIMES, type RegimeState } from "./strategy";

export type Holding = {
  symbol: string;
  sector: string;
  shares: number;
  price: number; // market price (positions) or trigger (pending entries), USD
  stop: number; // current stop, USD
};

export type SizingInput = {
  regime: RegimeState;
  burnIn: boolean;
  capitalEur: number;
  eurusd: number;
  trigger: number;
  stop0: number;
  sector: string;
  holdings: Holding[];
  newThisWeek: number; // entries already accepted in the signal's week (M9)
};

export type Check = { rule: string; passed: boolean; text: string };

export type SizingResult = {
  risk: number;
  weight: number;
  shares: number;
  rUsd: number;
  notionalUsd: number;
  notionalEur: number;
  riskEur: number;
  limitedBy: "risk" | "weight" | null;
  checks: Check[];
  ok: boolean;
};

const EPS = 1e-9;

export function riskPerTrade(regime: RegimeState, burnIn: boolean): number {
  // rule: M2
  const r = REGIMES[regime].riskPerTrade;
  return burnIn ? Math.min(r, PORTFOLIO.burnInMaxRisk) : r;
}

export function targetWeight(regime: RegimeState): number {
  // rule: M3
  const g = REGIMES[regime];
  return g.maxPositions === 0 ? 0 : g.grossExposure / g.maxPositions;
}

export function shares(
  capitalEur: number,
  risk: number,
  weight: number,
  eurusd: number,
  rUsd: number,
  trigger: number,
): number {
  // rule: M4
  if (rUsd <= 0 || trigger <= 0 || capitalEur <= 0) return 0;
  const byRisk = (capitalEur * risk * eurusd) / rUsd;
  const byWeight = (capitalEur * weight * eurusd) / trigger;
  return Math.max(0, Math.floor(Math.min(byRisk, byWeight) + EPS));
}

const notionalEur = (hs: Holding[], eurusd: number, sector?: string) =>
  hs.filter((h) => sector === undefined || h.sector === sector).reduce((s, h) => s + h.shares * h.price, 0) /
  eurusd;

export const openRiskEur = (hs: Holding[], eurusd: number) =>
  // rule: M7
  hs.reduce((s, h) => s + Math.max(0, h.price - h.stop) * h.shares, 0) / eurusd;

const pct = (x: number) => `${(x * 100).toFixed(1)} %`;

export function size(x: SizingInput): SizingResult {
  const g = REGIMES[x.regime];
  const risk = riskPerTrade(x.regime, x.burnIn);
  const weight = targetWeight(x.regime);
  const rUsd = x.trigger - x.stop0;
  const n = shares(x.capitalEur, risk, weight, x.eurusd, rUsd, x.trigger);
  const cap = x.capitalEur;
  const costEur = (n * x.trigger) / x.eurusd;
  let limitedBy: SizingResult["limitedBy"] = null;
  if (n > 0) {
    const byRisk = (cap * risk * x.eurusd) / rUsd;
    const byWeight = (cap * weight * x.eurusd) / x.trigger;
    limitedBy = byRisk <= byWeight ? "risk" : "weight";
  }

  const gross = notionalEur(x.holdings, x.eurusd) + costEur;
  const inSector = x.holdings.filter((h) => h.sector === x.sector).length;
  const sectorNotional = notionalEur(x.holdings, x.eurusd, x.sector) + costEur;
  const openRisk = openRiskEur(x.holdings, x.eurusd) + (n * Math.max(0, rUsd)) / x.eurusd;

  const checks: Check[] = [
    { rule: "M4", passed: n > 0, text: n > 0 ? `${n} acciones` : "el tamaño sale 0: no se opera" },
    {
      rule: "M5",
      passed: x.holdings.length + 1 <= g.maxPositions && gross <= g.grossExposure * cap + EPS,
      text: `${x.holdings.length + 1} de ${g.maxPositions} posiciones; exposición ${pct(gross / cap)} de ${pct(g.grossExposure)}`,
    },
    {
      rule: "M6",
      passed:
        inSector + 1 <= PORTFOLIO.maxPositionsPerSector &&
        sectorNotional <= PORTFOLIO.maxSectorNotional * cap + EPS,
      text: `${inSector + 1} de ${PORTFOLIO.maxPositionsPerSector} en el sector; ${pct(sectorNotional / cap)} de ${pct(PORTFOLIO.maxSectorNotional)}`,
    },
    {
      rule: "M7",
      passed: openRisk <= PORTFOLIO.maxOpenRisk * cap + EPS,
      text: `riesgo abierto ${pct(openRisk / cap)} de ${pct(PORTFOLIO.maxOpenRisk)}`,
    },
    {
      rule: "M9",
      passed: g.maxNewPerWeek > 0 && x.newThisWeek < g.maxNewPerWeek,
      text: `${x.newThisWeek + 1} de ${g.maxNewPerWeek} entradas esta semana`,
    },
  ];

  return {
    risk,
    weight,
    shares: n,
    rUsd,
    notionalUsd: n * x.trigger,
    notionalEur: costEur,
    riskEur: (n * Math.max(0, rUsd)) / x.eurusd,
    limitedBy,
    checks,
    ok: checks.every((c) => c.passed),
  };
}
