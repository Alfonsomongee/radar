import { describe, expect, it } from "vitest";
import { activePage, activeSection } from "./nav";

describe("navigation", () => {
  it("maps every route to its section", () => {
    expect(activeSection("/").id).toBe("inicio");
    expect(activeSection("/ticker/NVDA").id).toBe("radar");
    expect(activeSection("/semana/2026-11-13").id).toBe("radar");
    expect(activeSection("/alertas").id).toBe("radar");
    expect(activeSection("/patrimonio/fiscal").id).toBe("patrimonio");
    expect(activeSection("/ajustes").id).toBe("sistema");
  });
  it("picks the most specific page", () => {
    const s = activeSection("/patrimonio/fiscal");
    expect(activePage("/patrimonio/fiscal", s)?.label).toBe("Fiscal");
    expect(activePage("/patrimonio", s)?.label).toBe("Resumen");
    expect(activePage("/patrimonio/NVDA-id", s)?.label).toBe("Resumen");
  });
});
