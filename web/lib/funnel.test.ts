import { describe, expect, it } from "vitest";
import { type Funnel, failedText, funnelCounts, oneAway, stageSentence, stoppedAt, sueText } from "./funnel";

const f = (stage: Funnel["stage"], failed: string[] = [], values: Funnel["values"] = {}): Funnel => ({ stage, failed, values });

describe("weekly funnel (ADR-0015)", () => {
  it("counts members reaching each layer and failures by rule", () => {
    const rows = [
      { symbol: "A", funnel: f("G", ["G2", "G5"]) },
      { symbol: "B", funnel: f("C", ["C1"]) },
      { symbol: "C", funnel: f("C", ["C1", "C4"]) },
      { symbol: "D", funnel: f("P", ["P1"]) },
      { symbol: "E", funnel: f("S") },
      { symbol: "F", funnel: null },
    ];
    const c = funnelCounts(rows);
    expect(c?.reached).toEqual({ G: 5, C: 4, P: 2, V: 1, S: 1 });
    expect(c?.failed.C).toEqual([
      ["C1", 2],
      ["C4", 1],
    ]);
    expect(oneAway(rows).map((r) => r.symbol)).toEqual(["B", "D"]);
    expect(c && stoppedAt(c.reached, "C")).toBe(2);
    expect(c && stoppedAt(c.reached, "S")).toBe(1);
    expect(funnelCounts([{ symbol: "X", funnel: null }])).toBeNull();
  });

  it("explains where a member stopped with the values", () => {
    expect(stageSentence(f("C", ["C1", "C4"], { C1: 56.7, C4: 170 }))).toBe("Se queda en la selección: falla C1 (ConvRank 57), C4.");
    expect(failedText(f("P", ["P1", "P4"], { P1: 2.05, P4: 1.07 }))).toBe("P1 (D50 +2,1), P4 (V5/V50 1,07)");
    expect(stageSentence(f("G", ["G3"]))).toBe("Se queda en la elegibilidad: falla G3.");
    expect(stageSentence(f("S"))).toMatch(/candidata a señal/);
    expect(stageSentence(null)).toMatch(/Sin datos/);
  });

  it("SUE in words", () => {
    expect(sueText(2.6)).toBe("+2,6 (sorpresa positiva grande)");
    expect(sueText(-0.4)).toBe("−0,4");
    expect(sueText(null)).toBe("—");
  });
});
