// Shared types of the advanced charting module (ADR-0018). Pure: no network, no clock, no disk.

/** One candle. `t` is Unix seconds (UTC) of the bar start; daily-or-longer bars use UTC midnight of the exchange date.
 * `tb` = taker-buy base volume (Binance only; real CVD). */
export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number };

export const INTRADAY_TFS = ["5m", "15m", "1h", "4h"] as const;
export type IntradayTf = (typeof INTRADAY_TFS)[number];
/** Timeframes the server route can return. `1w`, `1M` and `3M` are aggregated from `1d` (client and server share the code). */
export const ROUTE_TFS = [...INTRADAY_TFS, "1d"] as const;
export type RouteTf = (typeof ROUTE_TFS)[number];

export type StockSource = "alpaca" | "yahoo";

/** What the badge needs to say about the data (ADR-0018 §4). */
export type SourceInfo = { source: StockSource; delayMinutes: number; label: string };

export type ChartPayload = {
  symbol: string;
  tf: RouteTf;
  ext: boolean;
  source: StockSource;
  delayMinutes: number;
  label: string;
  fetchedAt: string;
  bars: Bar[];
};
