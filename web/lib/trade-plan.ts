// Trade arithmetic for the ticker page, pure. The strategy has no fixed profit target (STRATEGY §8):
// the scenarios in R are reference points to size expectations, not sale prices.

export type TradeInput = { shares: number; buy: number; sell: number; feesUsd: number; eurusd: number | null; r: number | null };
export type TradeResult = { costUsd: number; grossUsd: number; netUsd: number; netEur: number | null; ret: number | null; rMultiple: number | null };

/** Result of buying `shares` at `buy` and selling them at `sell`, net of the total fees (USD). */
export function tradeResult(t: TradeInput): TradeResult {
  const costUsd = t.shares * t.buy;
  const grossUsd = t.shares * (t.sell - t.buy);
  const netUsd = grossUsd - t.feesUsd;
  return {
    costUsd,
    grossUsd,
    netUsd,
    netEur: t.eurusd && t.eurusd > 0 ? netUsd / t.eurusd : null,
    ret: costUsd > 0 ? netUsd / (costUsd + t.feesUsd / 2) : null,
    rMultiple: t.r && t.r > 0 ? (t.sell - t.buy) / t.r : null,
  };
}

export const R_SCENARIOS = [
  { key: "stop", label: "Salta el stop inicial", mult: -1 },
  { key: "1r", label: "+1R", mult: 1 },
  { key: "1.5r", label: "+1,5R (el stop sube a la compra, X3)", mult: 1.5 },
  { key: "2r", label: "+2R", mult: 2 },
  { key: "3r", label: "+3R", mult: 3 },
] as const;

/** Sale price of each R scenario from the buy price and R (USD per share). */
export function scenarioPrice(buy: number, r: number, mult: number): number {
  return buy + mult * r;
}
