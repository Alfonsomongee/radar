import { describe, expect, it } from "vitest";
import { parseInvalidators, withoutThesis } from "./theses";

describe("parseInvalidators", () => {
  it("splits lines and semicolons, trims and drops empties", () => {
    expect(parseInvalidators("margen < 40 %\n\n  deuda > 3x ; cierra ICFR  ")).toEqual(["margen < 40 %", "deuda > 3x", "cierra ICFR"]);
  });
  it("keeps at most 10", () => {
    expect(parseInvalidators(Array.from({ length: 15 }, (_, i) => `r${i}`).join("\n"))).toHaveLength(10);
  });
});

describe("withoutThesis", () => {
  it("flags open positions with no or blank thesis", () => {
    const open = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const th = [
      { position_id: "a", thesis: "calidad barata", invalidators: [], updated_at: "" },
      { position_id: "b", thesis: "  ", invalidators: ["x"], updated_at: "" },
    ];
    expect(withoutThesis(open, th).map((p) => p.id)).toEqual(["b", "c"]);
  });
});
