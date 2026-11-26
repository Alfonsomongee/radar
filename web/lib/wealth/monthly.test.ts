import { describe, expect, it } from "vitest";
import { curveMonths, monthBounds, monthLabel, monthWindow, upToMonth } from "./monthly";

const c = [
  { date: "2026-09-25", value: 100, invested: 100 },
  { date: "2026-10-02", value: 101, invested: 100 },
  { date: "2026-10-30", value: 110, invested: 105 },
  { date: "2026-11-06", value: 108, invested: 105 },
];

describe("monthly report windows", () => {
  it("months newest first and the window keeps the previous month's last point as base", () => {
    expect(curveMonths(c)).toEqual(["2026-11", "2026-10", "2026-09"]);
    expect(monthWindow(c, "2026-10").map((p) => p.date)).toEqual(["2026-09-25", "2026-10-02", "2026-10-30"]);
    expect(monthWindow(c, "2026-09").map((p) => p.date)).toEqual(["2026-09-25"]);
    expect(upToMonth(c, "2026-10")).toHaveLength(3);
  });

  it("labels and bounds", () => {
    expect(monthLabel("2026-02")).toBe("febrero de 2026");
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
});
