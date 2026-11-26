import "server-only";
import { createTtlCache } from "./cache";
import { ChartDataError } from "./stock-data";
import { isMacroSymbol, yahooDailyUrl } from "./macro";
import { alpacaQuotesUrl, type Quote, quoteFromYahooDaily, quotesFromAlpaca } from "./quotes";

// Server-side fetch of the watchlist quotes (stocks and ETFs): ONE Alpaca request for every symbol, cached per instance for 60 s. Read-only: nothing is written anywhere.

const TTL_MS = 60_000;
export type QuotesPayload = { quotes: Quote[]; missing: string[]; fetchedAt: string; delayMinutes: number };
const cache = createTtlCache<QuotesPayload>(TTL_MS);

export async function getQuotes(symbols: readonly string[], fetchImpl: typeof fetch = fetch): Promise<{ payload: QuotesPayload; cached: boolean }> {
  const key = [...symbols].sort().join(",");
  const { value, hit } = await cache.get(key, async () => {
    const now = Date.now();
    const macro = symbols.filter(isMacroSymbol);
    const stocks = symbols.filter((s) => !isMacroSymbol(s));
    // Macro series (VIX, yields, gold...) come from Yahoo, one small request each; a failure only leaves that symbol out (it is reported as missing).
    const macroQuotes = await Promise.all(
      macro.map(async (s) => {
        try {
          const url = yahooDailyUrl(s, now - 10 * 86_400_000, now + 86_400_000);
          if (!url) return null;
          const r = await fetchImpl(url, { headers: { "User-Agent": "radar-sp500-personal/0.1 (personal chart module)" }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
          return r.status === 200 ? quoteFromYahooDaily(await r.json().catch(() => null), s) : null;
        } catch {
          return null;
        }
      }),
    );
    const gotMacro = macroQuotes.filter((q): q is Quote => q !== null);
    const missingMacro = macro.filter((s) => !gotMacro.some((q) => q.symbol === s));
    if (stocks.length === 0) return { quotes: gotMacro, missing: missingMacro, fetchedAt: new Date(now).toISOString(), delayMinutes: 0 };
    const id = process.env.ALPACA_API_KEY_ID;
    const secret = process.env.ALPACA_API_SECRET_KEY;
    if (!id || !secret) throw new ChartDataError("Faltan ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY en el servidor", 503);
    const r = await fetchImpl(alpacaQuotesUrl(stocks, now), { headers: { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret, "User-Agent": "radar-sp500-personal/0.1 (personal chart module)" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (r.status !== 200) throw new ChartDataError(`Alpaca respondió HTTP ${r.status}`, 502);
    const json: unknown = await r.json().catch(() => null);
    const { quotes, missing } = quotesFromAlpaca(json, stocks);
    return { quotes: [...quotes, ...gotMacro], missing: [...missing, ...missingMacro], fetchedAt: new Date(now).toISOString(), delayMinutes: 15 };
  });
  return { payload: value, cached: hit };
}
