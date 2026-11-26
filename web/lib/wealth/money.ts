// Money helpers for the wealth module (docs/PORTFOLIO.md principle 2): never `number` for money.
// Amounts travel as decimal strings (PostgREST numerics are cast with ::text) and are computed
// with decimal.js at 40 significant digits, enough for 18-decimal crypto quantities.
import Decimal from "decimal.js";

export const Dec = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });
export type Dec = InstanceType<typeof Dec>;

export const ZERO = new Dec(0);

export function D(x: string | number | Dec | null | undefined): Dec {
  if (x === null || x === undefined || x === "") return ZERO;
  return new Dec(x);
}

export function sum(xs: Iterable<Dec>): Dec {
  let s = ZERO;
  for (const x of xs) s = s.plus(x);
  return s;
}

/** Plain decimal string (never exponent notation), for storing or showing exact values. */
export function str(x: Dec): string {
  return x.toFixed();
}

/** EUR amount rounded to cents for display only. */
export function eur2(x: Dec): string {
  return x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/** A quantity is "zero" when it is below the dust threshold (rounding noise of 18 decimals). */
export const DUST = new Dec("1e-12");
export function isDust(x: Dec): boolean {
  return x.abs().lt(DUST);
}
