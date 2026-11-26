import { describe, expect, it } from "vitest";
import { rankSearch, type SearchItem } from "./search";

const items: SearchItem[] = [
  { code: "NVDA", label: "Nvidia", href: "/ticker/NVDA", kind: "Acción" },
  { code: "NVR", label: "NVR Inc.", href: "/ticker/NVR", kind: "Acción" },
  { code: "AAPL", label: "Apple Inc.", href: "/ticker/AAPL", kind: "Acción" },
  { code: "APD", label: "Air Products", href: "/ticker/APD", kind: "Acción" },
  { code: "Fiscal", label: "Informe fiscal", href: "/patrimonio/fiscal", kind: "Página" },
  { code: "Régimen", label: "Régimen de mercado", href: "/regimen", kind: "Página" },
];

describe("global search", () => {
  it("ranks exact and prefix codes before names", () => {
    expect(rankSearch(items, "nv").map((i) => i.code)).toEqual(["NVR", "NVDA"]);
    expect(rankSearch(items, "NVDA")[0]?.code).toBe("NVDA");
    expect(rankSearch(items, "apple")[0]?.code).toBe("AAPL");
  });
  it("matches words inside names and ignores accents", () => {
    expect(rankSearch(items, "products")[0]?.code).toBe("APD");
    expect(rankSearch(items, "regimen")[0]?.href).toBe("/regimen");
  });
  it("shows pages, not the whole index, before typing", () => {
    expect(rankSearch(items, "").every((i) => i.kind === "Página")).toBe(true);
  });
});
