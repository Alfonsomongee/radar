// Analyzer engine glue (docs/ANALYZER.md §4-§5): turns the data of one position into a stored-ready
// analysis. Pure: the Server Action gathers the data and inserts the result.
import { type Bar, type Coverage, libreScore, libreVerdict, priceValues, type Values } from "./libre";
import { PARAMS, RULES_VERSION } from "./params";

export type Market = { vix: number | null; vixRatio: number | null; breadth: number | null; asOf: string | null };
export type LibreInput = {
  instrumentId: string;
  crypto: boolean;
  sp500: boolean;
  bars: Bar[];
  coverage: Coverage;
  ranks?: { fundRank: number | null; convRank: number | null; asOf: string | null };
  earningsDate?: string | null; // next results date of an S&P 500 company; null/undefined = unknown
  /** Read from the radar's stored state (radar-state.ts): X5 would fire / C1-C4 would fail today. null = sin dato. */
  flags?: { x5: boolean | null; entryFailed: boolean | null };
  market: Market;
};
export type Analysis = {
  instrumentId: string;
  profile: "nucleo" | "radar" | "libre";
  verdict: string;
  score: number | null;
  asOf: string;
  rulesVersion: string;
  detail: Record<string, unknown>;
};

/** Mon-Fri days after `from` up to and including `to` (0 if `to` is not later). Exchange holidays are ignored. */
export function sessionsUntil(from: string, to: string): number {
  let n = 0;
  for (let t = Date.parse(`${from}T00:00:00Z`) + 86_400_000; t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && d !== 6) n++;
  }
  return n;
}

export function analyzeLibre(i: LibreInput): Analysis | null {
  const lastBar = i.bars[i.bars.length - 1];
  if (!lastBar) return null;
  const asOf = lastBar.date;
  const values: Values = priceValues(i.bars, asOf, { crypto: i.crypto, coverage: i.coverage });
  const m = i.market;
  values.sentimiento = { vix: m.vix, vix_vix3m: m.vixRatio, breadth200: m.breadth };
  if (i.sp500) {
    const within = PARAMS.libre.components.fundamentales?.rules.earnings_within_sessions;
    const sessions = within && "sessions" in within ? (within.sessions ?? 3) : 3;
    values.fundamentales = {
      fund_rank: i.ranks?.fundRank ?? null,
      conv_rank: i.ranks?.convRank ?? null,
      // Read from the radar's stored rows; without a recent row they stay "sin dato", never guessed.
      x5_triggered: i.flags?.x5 ?? null,
      radar_entry_rules_failed: i.flags?.entryFailed ?? null,
      earnings_within_sessions: i.earningsDate ? sessionsUntil(asOf, i.earningsDate) <= sessions && i.earningsDate >= asOf : null,
    };
  }
  const s = libreScore(values, i.sp500);
  const verdict = libreVerdict(s.score, s.byComponent.ruptura ?? 0);
  return {
    instrumentId: i.instrumentId,
    profile: "libre",
    verdict,
    score: Math.round(s.score * 100) / 100,
    asOf,
    rulesVersion: RULES_VERSION,
    detail: {
      points: s.points,
      denominator: s.denominator,
      byComponent: s.byComponent,
      rules: s.rules,
      noData: s.noData,
      coverage: i.coverage,
      dataDates: { prices: asOf, market: m.asOf, ranks: i.ranks?.asOf ?? null },
    },
  };
}
