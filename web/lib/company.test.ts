import { describe, expect, it } from "vitest";
import { filingTitle, filingWeight, formLabel, quarterLines, sectorRanks, yoy, type FundRow } from "./company";

describe("comparison with the sector", () => {
  const peers = [0.05, 0.1, 0.15, 0.2, 0.25].map((roic) => ({ roic_ttm: roic, net_debt_to_ebitda: roic * 10 }));
  const specs = [
    { key: "roic_ttm", label: "ROIC", higherBetter: true, kind: "pct" as const },
    { key: "net_debt_to_ebitda", label: "Deuda", higherBetter: false, kind: "x" as const },
  ];
  it("ranks higher-is-better and lower-is-better metrics", () => {
    const [roic, debt] = sectorRanks({ roic_ttm: 0.3, net_debt_to_ebitda: 0.4 }, peers, specs);
    expect(roic?.percentile).toBe(1);
    expect(debt?.percentile).toBe(1); // lowest debt of the sector
    expect(roic?.median).toBe(0.15);
  });
  it("counts ties half and needs five peers", () => {
    expect(sectorRanks({ roic_ttm: 0.15 }, peers, specs)[0]?.percentile).toBeCloseTo(0.5, 6);
    expect(sectorRanks({ roic_ttm: 0.15 }, peers.slice(0, 4), specs)[0]?.percentile).toBeNull();
    expect(sectorRanks({}, peers, specs)[0]?.value).toBeNull();
  });
});

describe("quarterly lines", () => {
  const q = (period_end: string, accepted_at: string, revenue: number): FundRow => ({ period_end, fiscal_period: "Q", accepted_at, data: { flows: { revenue, operating_income: revenue / 2, cfo: 10, capex: 4 } } });
  const rows = [q("2025-07-27", "2025-08-27", 50), q("2026-07-26", "2026-08-26", 90), q("2026-07-26", "2026-09-30", 96), q("2026-04-26", "2026-05-20", 80), { ...q("2026-01-25", "2026-02-25", 1), fiscal_period: "FY" }];
  it("keeps the latest version of each quarter, newest first", () => {
    const l = quarterLines(rows);
    expect(l.map((x) => x.period_end)).toEqual(["2026-07-26", "2026-04-26", "2025-07-27"]);
    expect(l[0]?.revenue).toBe(96);
    expect(l[0]?.fcf).toBe(6);
    expect(l[0]?.om).toBe(0.5);
  });
  it("computes year-over-year against the same quarter", () => {
    const l = quarterLines(rows);
    expect(yoy(l, "revenue", 0)).toBeCloseTo(96 / 50 - 1, 6);
    expect(yoy(l, "revenue", 1)).toBeNull();
  });
  it("labels SEC forms in Spanish", () => {
    expect(formLabel("8-K")).toBe("Hecho relevante (8-K)");
    expect(formLabel("S-1")).toBe("S-1");
  });
});

describe("8-K events", () => {
  it("names the items in Spanish and weighs them", () => {
    expect(filingTitle({ form: "8-K", items: "5.02,9.01" })).toBe("Hecho relevante: cambio de consejeros o directivos");
    expect(filingTitle({ form: "10-Q", items: null })).toBe("Informe trimestral (10-Q)");
    expect(filingTitle({ form: "NT 10-K" })).toBe("Aviso de presentación tardía (NT 10-K)");
    expect(filingWeight({ form: "8-K", items: "4.02" })).toBe("serious");
    expect(filingWeight({ form: "8-K", items: "2.02,9.01" })).toBe("event");
    expect(filingWeight({ form: "10-K", items: null })).toBe("routine");
  });
});
