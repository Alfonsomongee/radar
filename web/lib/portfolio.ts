// Real portfolio from user fills (positions, fills). Pure functions.

export type FillLike = { side: "buy" | "sell"; qty: number; price: number; fees: number; eurusd: number };

export type PositionSummary = {
  shares: number;
  avgPriceUsd: number | null; // average buy price, fees included
  costEur: number; // cost of the shares still held, EUR at each buy's EURUSD
  realizedEur: number;
};

/** Average-cost book: sells realize against the running average (in EUR, per fill FX). */
export function summarize(fills: FillLike[]): PositionSummary {
  let shares = 0;
  let costUsd = 0;
  let costEur = 0;
  let realizedEur = 0;
  for (const f of fills) {
    if (f.side === "buy") {
      shares += f.qty;
      costUsd += f.qty * f.price + f.fees;
      costEur += (f.qty * f.price + f.fees) / f.eurusd;
    } else if (shares > 0) {
      const q = Math.min(f.qty, shares);
      const unitEur = costEur / shares;
      const unitUsd = costUsd / shares;
      realizedEur += (q * f.price - f.fees) / f.eurusd - q * unitEur;
      shares -= q;
      costEur -= q * unitEur;
      costUsd -= q * unitUsd;
    }
  }
  if (shares < 1e-9) shares = 0;
  return {
    shares,
    avgPriceUsd: shares > 0 ? costUsd / shares : null,
    costEur: shares > 0 ? costEur : 0,
    realizedEur,
  };
}
