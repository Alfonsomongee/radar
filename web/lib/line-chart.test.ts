import { describe, expect, it } from "vitest";
import { normalizeLinePoints } from "./line-chart";

describe("normalizeLinePoints", () => {
  it("deduplicates identical dates keeping the last value and sorts strictly ascending", () => {
    const out = normalizeLinePoints([
      { date: "2025-05-01", value: 2.1 },
      { date: "2025-04-30", value: 1.0 },
      { date: "2025-04-30", value: 1.5 },
      { date: "2025-04-29", value: 0.9 },
    ]);
    expect(out).toEqual([
      { date: "2025-04-29", value: 0.9 },
      { date: "2025-04-30", value: 1.5 },
      { date: "2025-05-01", value: 2.1 },
    ]);
  });

  it("drops entries with empty dates or non-finite values", () => {
    const out = normalizeLinePoints([
      { date: "", value: 1 },
      { date: "2025-01-01", value: Number.NaN },
      { date: "2025-01-02", value: Number.POSITIVE_INFINITY },
      { date: "2025-01-03", value: 3.25 },
    ]);
    expect(out).toEqual([{ date: "2025-01-03", value: 3.25 }]);
  });
});
