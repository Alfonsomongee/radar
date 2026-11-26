// Synthetic builders for the wealth tests (never real statements: docs/PORTFOLIO.md §11).
import type { Instrument, Tx, TxType } from "./types";

export const EUR: Instrument = { id: "eur", kind: "efectivo", isin: null, ticker: "EUR", coingecko_id: null, name: "Euro", currency: "EUR", price_source: "none", analyzer_profile: "libre", sp500: false };
export const FUND_A: Instrument = { id: "fa", kind: "fondo", isin: "IE0000000001", ticker: null, coingecko_id: null, name: "Fondo A", currency: "EUR", price_source: "nav_gestora", analyzer_profile: "nucleo", sp500: false };
export const FUND_B: Instrument = { id: "fb", kind: "fondo", isin: "IE0000000002", ticker: null, coingecko_id: null, name: "Fondo B", currency: "EUR", price_source: "nav_gestora", analyzer_profile: "nucleo", sp500: false };
export const STOCK: Instrument = { id: "st", kind: "accion", isin: "US0000000001", ticker: "STK", coingecko_id: null, name: "Stock", currency: "USD", price_source: "alpaca", analyzer_profile: "libre", sp500: true };
export const ETH: Instrument = { id: "eth", kind: "cripto", isin: null, ticker: "ETH", coingecko_id: "ethereum", name: "Ethereum", currency: "EUR", price_source: "coingecko", analyzer_profile: "libre", sp500: false };
export const BTC: Instrument = { id: "btc", kind: "cripto", isin: null, ticker: "BTC", coingecko_id: "bitcoin", name: "Bitcoin", currency: "EUR", price_source: "coingecko", analyzer_profile: "libre", sp500: false };
export const USDT: Instrument = { id: "usdt", kind: "cripto", isin: null, ticker: "USDT", coingecko_id: "tether", name: "Tether", currency: "EUR", price_source: "coingecko", analyzer_profile: "libre", sp500: false };
export const ETF: Instrument = { id: "etf", kind: "etf", isin: "IE0000000009", ticker: "ETFX", coingecko_id: null, name: "ETF X (UCITS)", currency: "EUR", price_source: "yahoo", analyzer_profile: "libre", sp500: false };
export const INSTRUMENTS = [EUR, FUND_A, FUND_B, STOCK, ETH, BTC, USDT, ETF];

let n = 0;
export function tx(type: TxType, at: string, over: Partial<Tx> & Pick<Tx, "instrument_id" | "quantity">): Tx {
  n++;
  return {
    id: over.id ?? `t${n}`, account_id: "acc1", type, occurred_at: `${at}T12:00:00Z`, occurred_tz: "Europe/Madrid",
    price: null, price_ccy: null, counter_instrument_id: null, counter_quantity: null, fee: "0", fee_instrument_id: null,
    withholding_eur: "0", fx_eur: null, value_eur: null, value_source: null, source: "test", source_id: `s${n}`,
    status: "ok", review_reason: null, adjust_reason: null, notes: null, created_at: `${at}T12:00:0${n % 10}Z`, ...over,
  };
}

/** A purchase paid in EUR: +qty of `ins`, −eur of cash, optional fee in EUR on top. */
export function buy(at: string, ins: string, qty: string, eur: string, fee = "0", over: Partial<Tx> = {}): Tx {
  return tx("compra", at, { instrument_id: ins, quantity: qty, counter_instrument_id: "eur", counter_quantity: `-${eur}`, fee, fee_instrument_id: fee === "0" ? null : "eur", ...over });
}

export function sell(at: string, ins: string, qty: string, eur: string, fee = "0", over: Partial<Tx> = {}): Tx {
  return tx("venta", at, { instrument_id: ins, quantity: `-${qty}`, counter_instrument_id: "eur", counter_quantity: eur, fee, fee_instrument_id: fee === "0" ? null : "eur", ...over });
}

/** Element `i` of a list, failing loudly if it is missing (strict index access in tests). */
export function at<T>(xs: readonly T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new Error(`no element at ${i}`);
  return x;
}
