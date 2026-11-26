import { describe, expect, it } from "vitest";
import { shortName } from "./names";

describe("short names of holdings", () => {
  it("drops share-class noise from fund names", () => {
    expect(shortName({ ticker: null, kind: "fondo", name: "Global Developed Index (IE) Acc EUR clase A" })).toBe("Global Developed");
    expect(shortName({ ticker: null, kind: "fondo", name: "Global Small-Cap Index Fund EUR Acc" })).toBe("Global Small-Cap");
    expect(shortName({ ticker: "NVDA", kind: "accion", name: "NVIDIA Corp" })).toBe("NVIDIA Corp");
  });
});
