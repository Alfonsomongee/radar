import { describe, expect, it } from "vitest";
import { dateShort, eurSigned, moneyCompact, pctSigned, tone } from "./format";

const nb = (s: string) => s.replace(/ | /g, " ");

describe("compact formats", () => {
  it("writes big amounts as M$ and mil M$", () => {
    expect(nb(moneyCompact(12_152_000_000))).toBe("12,15 mil M$");
    expect(nb(moneyCompact(2_560_000))).toBe("2,56 M$");
    expect(nb(moneyCompact(-345_000_000))).toBe("−345 M$");
    expect(nb(moneyCompact(48_312, "€"))).toBe("48.312 €");
  });
  it("signs changes with a real minus", () => {
    expect(nb(pctSigned(0.0256))).toBe("+2,6 %");
    expect(nb(pctSigned(-0.031))).toBe("−3,1 %");
    expect(nb(eurSigned(1204.1))).toBe("+1.204 €");
    expect(tone(-1)).toBe("loss");
    expect(tone(0)).toBe("flat");
    expect(tone(-0.0001)).toBe("flat"); // shown as 0,0 %: no colour
    expect(nb(pctSigned(-0.0001))).toBe("0,0 %");
  });
  it("dates in short Spanish form", () => {
    expect(dateShort("2026-11-04")).toBe("4 nov 2026");
    expect(dateShort("2026-09-17", false)).toBe("17 sept");
  });
});
