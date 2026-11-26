import { isMacroSymbol } from "./macro";

// Symbols of the advanced chart (ADR-0018). Pure.

export const CRYPTO_SYMBOLS = ["BTCUSDT", "ETHUSDT"] as const;
export type CryptoSymbol = (typeof CRYPTO_SYMBOLS)[number];
/** Always in the quick watchlist, besides the 503 index members. */
export const FIXED_WATCHLIST = ["SPY", "SMH", "QQQ", "BTCUSDT", "ETHUSDT"] as const;
export const BENCHMARKS = ["SPY", "QQQ", "SMH", "BTCUSDT"] as const;
export type Benchmark = (typeof BENCHMARKS)[number];

export const COINBASE_PRODUCT: Record<CryptoSymbol, string> = { BTCUSDT: "BTC-USD", ETHUSDT: "ETH-USD" };

export const isCryptoSymbol = (s: string): s is CryptoSymbol => (CRYPTO_SYMBOLS as readonly string[]).includes(s);
export const isBenchmark = (s: string): s is Benchmark => (BENCHMARKS as readonly string[]).includes(s);
export const symbolKind = (s: string): "crypto" | "stock" => (isCryptoSymbol(s) ? "crypto" : "stock");

/** Canonical symbol from a URL segment, or null when it is not a valid ticker or macro alias (VIX, US10Y, XAU...). Share classes use a dot (BRK.B). */
export function normalizeSymbol(raw: string): string | null {
  const s = decodeURIComponent(raw).trim().toUpperCase().replace("-", ".");
  return isCryptoSymbol(s) || isMacroSymbol(s) || /^[A-Z]{1,5}(\.[A-Z])?$/.test(s) ? s : null;
}

/** Default benchmark of the relative-strength pane: ETH against BTC, everything else against SPY. */
export const defaultBenchmark = (symbol: string): Benchmark => (symbol === "ETHUSDT" ? "BTCUSDT" : "SPY");
