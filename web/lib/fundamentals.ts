// 10-year fundamentals table for /ticker (fundamentals_annual). Pure functions.

export type PeriodData = {
  flows: Record<string, number | null>;
  balance: Record<string, number | null>;
  sources: Record<string, string>;
};
export type PeriodRow = { period_end: string; fiscal_period: "FY" | "TTM"; data: PeriodData };

const n = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? null : x);

/** DATA §5.3, port of features/fundamentals.py total_debt. */
export function totalDebt(b: Record<string, number | null>): number | null {
  const g = (k: string) => n(b[k]);
  if (g("long_term_debt_total") !== null) {
    return (g("long_term_debt_total") ?? 0) + (g("short_term_borrowings") ?? 0) + (g("commercial_paper") ?? 0);
  }
  if (g("long_term_debt_noncurrent") === null && g("debt_current") === null) return null;
  const current =
    g("debt_current") ?? (g("long_term_debt_current") ?? 0) + (g("short_term_borrowings") ?? 0) + (g("commercial_paper") ?? 0);
  return current + (g("long_term_debt_noncurrent") ?? 0);
}

export type FundamentalLine = {
  end: string;
  kind: "FY" | "TTM";
  revenue: number | null;
  operatingIncome: number | null;
  operatingMargin: number | null;
  netIncome: number | null;
  cfo: number | null;
  capex: number | null;
  fcf: number | null;
  fcfMargin: number | null;
  totalDebt: number | null;
  cash: number | null;
  equity: number | null;
  dilutedShares: number | null;
  sources: Record<string, string>;
};

export function lines(rows: PeriodRow[]): FundamentalLine[] {
  return [...rows]
    .sort((a, b) => a.period_end.localeCompare(b.period_end) || (a.fiscal_period === "TTM" ? 1 : -1))
    .map(({ period_end, fiscal_period, data }) => {
      const f = (k: string) => n(data.flows?.[k]);
      const b = (k: string) => n(data.balance?.[k]);
      const rev = f("revenue");
      const oi = f("operating_income");
      const cfo = f("cfo");
      const capex = f("capex");
      const fcf = cfo !== null && capex !== null ? cfo - capex : null;
      return {
        end: period_end,
        kind: fiscal_period,
        revenue: rev,
        operatingIncome: oi,
        operatingMargin: rev && oi !== null ? oi / rev : null,
        netIncome: f("net_income"),
        cfo,
        capex,
        fcf,
        fcfMargin: rev && fcf !== null ? fcf / rev : null,
        totalDebt: totalDebt(data.balance ?? {}),
        cash: b("cash_and_equivalents"),
        equity: b("total_equity"),
        dilutedShares: f("diluted_shares"),
        sources: data.sources ?? {},
      };
    });
}
