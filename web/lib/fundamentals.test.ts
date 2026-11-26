import { describe, expect, it } from "vitest";
import { lines, totalDebt } from "./fundamentals";

describe("fundamentals table", () => {
  it("total debt follows DATA §5.3", () => {
    expect(totalDebt({ long_term_debt_total: 100, short_term_borrowings: 10, commercial_paper: 5 })).toBe(115);
    expect(totalDebt({ long_term_debt_noncurrent: 80, long_term_debt_current: 20, short_term_borrowings: 1 })).toBe(101);
    expect(totalDebt({ long_term_debt_noncurrent: 80, debt_current: 7 })).toBe(87);
    expect(totalDebt({ short_term_borrowings: 0 })).toBeNull();
    expect(totalDebt({ debt_current: 0, long_term_debt_noncurrent: 0 })).toBe(0);
  });

  it("lines: order, FCF and margins", () => {
    const l = lines([
      { period_end: "2026-09-30", fiscal_period: "TTM", data: { flows: { revenue: 200, cfo: 50, capex: 10 }, balance: {}, sources: { total_debt: "reported_zero" } } },
      { period_end: "2025-12-31", fiscal_period: "FY", data: { flows: { revenue: 100, operating_income: 20 }, balance: {}, sources: {} } },
    ]);
    expect(l.map((x) => x.kind)).toEqual(["FY", "TTM"]);
    expect(l[0]?.operatingMargin).toBe(0.2);
    expect(l[1]?.fcf).toBe(40);
    expect(l[1]?.fcfMargin).toBe(0.2);
    expect(l[1]?.sources.total_debt).toBe("reported_zero");
  });
});
