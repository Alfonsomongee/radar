import { describe, expect, it } from "vitest";
import { classifiedPurchases, classifyInsider, clusters, type InsiderTx, purchases } from "./insiders";

const t = (name: string, d: string, code = "P", change = 100): InsiderTx => ({
  name,
  change,
  transactionCode: code,
  transactionDate: d,
  transactionPrice: 10,
});

describe("insider clusters (V1)", () => {
  it("only open-market purchases count", () => {
    expect(purchases([t("A", "2026-01-01", "S"), t("B", "2026-01-02", "M"), t("C", "2026-01-03")])).toHaveLength(1);
  });

  it("three distinct buyers within 30 days", () => {
    const c = clusters([t("A", "2026-01-01"), t("B", "2026-01-15"), t("C", "2026-01-30"), t("A", "2026-01-31")]);
    expect(c).toHaveLength(1);
    expect(c[0]?.insiders.sort()).toEqual(["A", "B", "C"]);
  });

  it("no cluster when spread out or repeated buyer", () => {
    expect(clusters([t("A", "2026-01-01"), t("B", "2026-01-15"), t("C", "2026-03-01")])).toHaveLength(0);
    expect(clusters([t("A", "2026-01-01"), t("A", "2026-01-02"), t("B", "2026-01-03")])).toHaveLength(0);
  });
});

describe("opportunistic vs routine insiders (Cohen, Malloy and Pomorski)", () => {
  const hist = (name: string, dates: string[], code = "S") => dates.map((d) => t(name, d, code));

  it("routine: same calendar month in each of the three previous years", () => {
    const tx = [...hist("R", ["2023-03-10", "2024-03-12", "2025-03-05", "2025-08-01"]), t("R", "2026-05-01")];
    expect(classifyInsider(tx, "R", 2026)).toBe("rutinario");
  });

  it("opportunistic: traded every year, never in a repeated month", () => {
    const tx = [...hist("O", ["2023-01-10", "2024-06-12", "2025-11-05"]), t("O", "2026-05-01")];
    expect(classifyInsider(tx, "O", 2026)).toBe("oportunista");
    expect(classifiedPurchases(tx)[0]?.kind).toBe("oportunista");
  });

  it("without history: a year with no open-market trade (options and gifts do not count)", () => {
    const tx = [...hist("N", ["2023-01-10", "2025-11-05"]), t("N", "2024-01-10", "M"), t("N", "2026-05-01")];
    expect(classifyInsider(tx, "N", 2026)).toBe("sin historial");
    expect(classifyInsider([{ ...t("D", "2023-02-01"), isDerivative: true }, ...hist("D", ["2024-02-01", "2025-02-01"])], "D", 2026)).toBe("sin historial");
  });

  it("classifies each purchase with the history before its own year", () => {
    const tx = [...hist("R", ["2022-03-10", "2023-03-12", "2024-03-05"]), t("R", "2025-03-02"), t("R", "2026-07-01")];
    const out = classifiedPurchases(tx);
    expect(out.map((p) => [p.transactionDate, p.kind])).toEqual([
      ["2026-07-01", "rutinario"], // 2023, 2024 and 2025 all in March (the 2025 buy counts)
      ["2025-03-02", "rutinario"],
    ]);
  });
});
