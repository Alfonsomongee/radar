// Row types of the wealth module (supabase/migrations/20261113100000_wealth_ledger.sql).
// Every numeric column arrives as a decimal STRING (selected with ::text), never as a JS number.

export const TX_TYPES = [
  "compra", "venta", "aportacion", "retirada", "nomina_entrada", "dividendo", "interes", "retencion",
  "comision", "traspaso_salida", "traspaso_entrada", "envio", "recepcion", "recompensa", "staking",
  "airdrop", "permuta", "ajuste",
] as const;
export type TxType = (typeof TX_TYPES)[number];

export const TX_LABEL: Record<TxType, string> = {
  compra: "Compra", venta: "Venta", aportacion: "Aportación", retirada: "Retirada", nomina_entrada: "Nómina",
  dividendo: "Dividendo", interes: "Interés", retencion: "Retención", comision: "Comisión",
  traspaso_salida: "Traspaso (salida)", traspaso_entrada: "Traspaso (entrada)", envio: "Envío",
  recepcion: "Recepción", recompensa: "Recompensa", staking: "Staking", airdrop: "Airdrop",
  permuta: "Permuta", ajuste: "Ajuste",
};

export type InstrumentKind = "fondo" | "accion" | "etf" | "cripto" | "efectivo";
export type PriceSource = "alpaca" | "coingecko" | "yahoo" | "nav_gestora" | "manual" | "none";

export type Instrument = {
  id: string;
  kind: InstrumentKind;
  isin: string | null;
  ticker: string | null;
  coingecko_id: string | null;
  name: string;
  currency: string;
  price_source: PriceSource;
  analyzer_profile: "nucleo" | "radar" | "libre";
  sp500: boolean;
  price_symbol?: string | null; // provider symbol (Yahoo, Alpaca) or ECB:EURUSD for the FX pseudo-instrument
};

export type Account = {
  id: string;
  entity: string;
  name: string;
  kind: "broker" | "banco" | "exchange" | "wallet" | "radar";
  currency: string;
  bucket: "vida" | "medio" | "largo";
  status: "active" | "closed" | "to_confirm";
  notes: string | null;
};

export type Tx = {
  id: string;
  account_id: string;
  type: TxType;
  occurred_at: string; // ISO UTC
  occurred_tz: string;
  instrument_id: string;
  quantity: string; // signed
  price: string | null;
  price_ccy: string | null;
  counter_instrument_id: string | null;
  counter_quantity: string | null; // signed
  fee: string;
  fee_instrument_id: string | null;
  withholding_eur: string;
  fx_eur: string | null;
  value_eur: string | null;
  value_source: string | null;
  source: string;
  source_id: string;
  status: "ok" | "revisar";
  review_reason: string | null;
  adjust_reason: string | null;
  notes: string | null;
  created_at: string;
};

export type TransferLink = {
  id: string;
  kind: "own_transfer" | "fund_switch";
  out_tx: string;
  in_tx: string | null;
  quantity_out: string;
  quantity_in: string | null;
  status: "confirmed" | "proposed" | "unmatched";
};

export type PricePoint = { instrument_id: string; date: string; price: string; currency: string; source: string; is_stale: boolean };
