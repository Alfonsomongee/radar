// Spanish tax rules that depend on the CLASS of the asset (docs/PORTFOLIO.md §7). Orientative and
// PROVISIONAL: to be confirmed with an advisor. Pure.
import type { Instrument, InstrumentKind } from "./types";

/**
 * Only a mutual FUND can be switched ("traspaso") with tax deferral (art. 94 LIRPF). An ETF — even a
 * UCITS one — is taxed like a share and is NOT switchable: moving between ETFs is a sale plus a
 * purchase. Cash, shares and crypto are not switchable either.
 */
export const isSwitchable = (kind: InstrumentKind): boolean => kind === "fondo";

/** Error text when a fund switch involves something that is not a fund, or null when it is valid. */
export function switchKindError(from: Pick<Instrument, "kind" | "ticker" | "name">, to: Pick<Instrument, "kind" | "ticker" | "name">): string | null {
  for (const i of [from, to]) {
    if (i.kind === "etf") return `${i.ticker ?? i.name} es un ETF: tributa como una acción y no es traspasable. Regístralo como una venta y una compra.`;
    if (!isSwitchable(i.kind)) return `${i.ticker ?? i.name} no es un fondo de inversión: el traspaso (art. 94 LIRPF) solo existe entre fondos.`;
  }
  return null;
}

export type WashSaleRule = {
  /** Look-back and look-forward window around the loss-making sale. */
  window: { unit: "months" | "years"; amount: number };
  /** true when it is only an orientative notice (not clearly regulated). */
  advisoryOnly: boolean;
  label: string;
};

/**
 * Anti-churning rule for losses (art. 33.5.f LIRPF): a loss does not count if homogeneous assets are
 * bought in the window before or after the sale. The window depends on the class of the asset:
 *  - shares and ETFs (listed on official markets): 2 months before/after;
 *  - funds (not listed): 1 year before/after;
 *  - crypto: not clearly covered; shown only as a separate orientative notice.
 * PROVISIONAL: the module WARNS, it never applies the deferral by itself. Cash has no rule.
 */
export function washSaleRule(kind: InstrumentKind): WashSaleRule | null {
  switch (kind) {
    case "accion":
    case "etf":
      return { window: { unit: "months", amount: 2 }, advisoryOnly: false, label: "2 meses antes y después (valores cotizados)" };
    case "fondo":
      return { window: { unit: "years", amount: 1 }, advisoryOnly: false, label: "1 año antes y después (no cotizados)" };
    case "cripto":
      return { window: { unit: "months", amount: 2 }, advisoryOnly: true, label: "aviso orientativo aparte: la norma no cubre claramente la cripto; consulta a un asesor" };
    case "efectivo":
      return null;
  }
}

function shift(date: string, unit: "months" | "years", amount: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  const months = unit === "years" ? amount * 12 : amount;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

/** [from, to] (inclusive, YYYY-MM-DD) in which a repurchase triggers the warning for a loss on `saleDate`. */
export function washSaleWindow(kind: InstrumentKind, saleDate: string): { from: string; to: string; advisoryOnly: boolean } | null {
  const r = washSaleRule(kind);
  if (!r) return null;
  return { from: shift(saleDate, r.window.unit, -r.window.amount), to: shift(saleDate, r.window.unit, r.window.amount), advisoryOnly: r.advisoryOnly };
}
