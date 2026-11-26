import { describe, expect, it } from "vitest";
import { ALIGN_WEIGHT } from "../config";
import { alignBar, alignTopDown1Wto1D, regimeOf, weeklyIndexBefore } from "../topDownAlignment";
import { radarActiveFn } from "../radar";
import type { AssetProfile, EquitySignalState, PositionMode, SignalBar } from "../types";

const sb = (o: Partial<SignalBar> = {}): SignalBar => ({
  time: 0,
  ready: true,
  state: "HOLD",
  prevPositionMode: "FLAT",
  positionMode: "FLAT",
  vetos: [],
  voteSum: null,
  trailingStop: null,
  hardStopBreached: false,
  baseVolWeight: 0.6,
  indicativeWeight: 0,
  ...o,
});
const weekly = (state: EquitySignalState, positionMode: PositionMode): SignalBar => sb({ state, positionMode });
const WVOL = 0.6;

describe("weekly regime", () => {
  it("is read from the position mode of the closed weekly bar", () => {
    expect(regimeOf(weekly("BUY_TREND", "INVESTED"))).toBe("ACTIVE");
    expect(regimeOf(weekly("ACCUMULATE", "INVESTED"))).toBe("ACTIVE");
    expect(regimeOf(weekly("HOLD", "INVESTED"))).toBe("ACTIVE");
    expect(regimeOf(weekly("TRIM", "REDUCED"))).toBe("REDUCED");
    expect(regimeOf(weekly("HOLD", "REDUCED"))).toBe("REDUCED");
    expect(regimeOf(weekly("RISK_OFF", "FLAT"))).toBe("BLOCKED");
    expect(regimeOf(weekly("WAIT_VETO", "FLAT"))).toBe("BLOCKED");
    expect(regimeOf(weekly("HOLD", "FLAT"))).toBe("BLOCKED");
    expect(regimeOf(null)).toBe("UNKNOWN");
    expect(regimeOf(sb({ ready: false }))).toBe("UNKNOWN");
  });
});

describe("matrix 1W -> 1D with Radar context", () => {
  const entry = (state: EquitySignalState, prev: PositionMode = "FLAT", o: Partial<SignalBar> = {}) => sb({ state, prevPositionMode: prev, positionMode: state === "BUY_TREND" || state === "ACCUMULATE" ? "INVESTED" : prev, ...o });

  it("1W RISK_OFF or HOLD (FLAT) blocks every daily entry: exposureCap 0 and the weekly bear veto", () => {
    for (const w of [weekly("RISK_OFF", "FLAT"), weekly("HOLD", "FLAT"), weekly("WAIT_VETO", "FLAT")]) {
      for (const s of ["BUY_TREND", "ACCUMULATE"] as const) {
        for (const profile of ["INDEX_ETF", "SINGLE_STOCK"] as AssetProfile[]) {
          const a = alignBar(entry(s), w, profile, true);
          expect(a.exposureCap).toBe(0);
          expect(a.weight).toBe(0);
          expect(a.action).toBe("STAY_CASH_WAIT");
          expect(a.vetos).toContain("WEEKLY_BEAR_VETO");
        }
      }
    }
  });
  it("blocked and already invested -> EXIT_TO_CASH; the daily vetoes are kept next to the weekly one", () => {
    const a = alignBar(entry("HOLD", "INVESTED", { vetos: ["LIQUIDITY_STRESS"], positionMode: "INVESTED" }), weekly("RISK_OFF", "FLAT"), "SINGLE_STOCK", false);
    expect(a.action).toBe("EXIT_TO_CASH");
    expect(a.vetos).toEqual(["LIQUIDITY_STRESS", "WEEKLY_BEAR_VETO"]);
    expect(a.weight).toBe(0);
  });
  it("an unknown weekly regime also blocks, but without claiming a bearish weekly veto", () => {
    const a = alignBar(entry("BUY_TREND"), null, "SINGLE_STOCK", true);
    expect(a.regime).toBe("UNKNOWN");
    expect(a.exposureCap).toBe(0);
    expect(a.vetos).not.toContain("WEEKLY_BEAR_VETO");
  });

  it("1W TRIM / HOLD (REDUCED): a daily BUY_TREND becomes HOLD_OR_WAIT (half the budget if already invested, nothing if flat) and ACCUMULATE is reduced", () => {
    for (const w of [weekly("TRIM", "REDUCED"), weekly("HOLD", "REDUCED")]) {
      const flat = alignBar(entry("BUY_TREND", "FLAT"), w, "SINGLE_STOCK", true);
      expect(flat).toMatchObject({ action: "HOLD_OR_WAIT", weight: 0, exposureCap: 0.5 });
      const inv = alignBar(entry("BUY_TREND", "INVESTED"), w, "INDEX_ETF", false);
      expect(inv).toMatchObject({ action: "HOLD_OR_WAIT" });
      expect(inv.weight).toBeCloseTo(0.5 * WVOL, 12);
      const acc = alignBar(entry("ACCUMULATE"), w, "SINGLE_STOCK", true);
      expect(acc.action).toBe("ACCUMULATE_REDUCED");
      expect(acc.weight).toBeCloseTo(0.5 * WVOL, 12);
    }
  });

  it("1W invested: ETFs execute the full entry; stocks need an active Radar signal for 1.0 x wVol, otherwise 0.75 x wVol", () => {
    const w = weekly("BUY_TREND", "INVESTED");
    for (const s of ["BUY_TREND", "ACCUMULATE"] as const) {
      const etf = alignBar(entry(s), w, "INDEX_ETF", null);
      expect(etf.action).toBe("EXECUTE_FULL_ENTRY");
      expect(etf.weight).toBeCloseTo(ALIGN_WEIGHT.full * WVOL, 12);
      const bull = alignBar(entry(s), w, "SINGLE_STOCK", true);
      expect(bull).toMatchObject({ action: "EXECUTE_FULL_ENTRY", radar: "ACTIVE_BULL", exposureCap: 1 });
      expect(bull.weight).toBeCloseTo(1.0 * WVOL, 12);
      const none = alignBar(entry(s), w, "SINGLE_STOCK", false);
      expect(none).toMatchObject({ action: "EXECUTE_SCALED_ENTRY", radar: "NONE" });
      expect(none.weight).toBeCloseTo(0.75 * WVOL, 12);
    }
    expect(alignBar(entry("BUY_TREND"), w, "SINGLE_STOCK", null).radar).toBe("UNAVAILABLE");
  });
  it("1W invested: a daily TRIM is a partial trim (half the budget) and a daily RISK_OFF an exit", () => {
    const w = weekly("HOLD", "INVESTED");
    expect(alignBar(sb({ state: "TRIM", prevPositionMode: "INVESTED", positionMode: "REDUCED" }), w, "INDEX_ETF", null)).toMatchObject({ action: "PARTIAL_TRIM", weight: 0.5 * WVOL });
    expect(alignBar(sb({ state: "RISK_OFF", prevPositionMode: "INVESTED", positionMode: "FLAT" }), w, "INDEX_ETF", null)).toMatchObject({ action: "EXIT_POSITION", weight: 0 });
    // a RISK_OFF while already flat has nothing to exit
    expect(alignBar(sb({ state: "RISK_OFF" }), w, "INDEX_ETF", null).action).toBe("STAY_CASH_WAIT");
    expect(alignBar(sb({ state: "WAIT_VETO" }), w, "SINGLE_STOCK", false).action).toBe("WAIT_VETO");
  });
  it("a daily HOLD keeps the weight of its own position, capped by the regime", () => {
    const inv = sb({ state: "HOLD", prevPositionMode: "INVESTED", positionMode: "INVESTED", indicativeWeight: WVOL });
    expect(alignBar(inv, weekly("BUY_TREND", "INVESTED"), "INDEX_ETF", null)).toMatchObject({ action: "HOLD", weight: WVOL });
    expect(alignBar(inv, weekly("TRIM", "REDUCED"), "INDEX_ETF", null)).toMatchObject({ action: "HOLD", weight: 0.5 * WVOL });
  });
  it("a bar that is not ready aligns to nothing", () => {
    expect(alignBar(sb({ ready: false }), weekly("BUY_TREND", "INVESTED"), "INDEX_ETF", null)).toMatchObject({ action: "HOLD", weight: 0, vetos: [] });
  });
});

describe("weekly lookup: only the last fully closed week strictly before the daily bar's week", () => {
  const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 1000;
  // weekly bars are stamped on the last session of their week
  const weeklyTimes = [day("2023-12-22"), day("2023-12-29"), day("2024-01-05"), day("2024-01-12")];
  it("Monday to Friday of a week reference the PREVIOUS week, never their own", () => {
    for (const d of ["2024-01-08", "2024-01-09", "2024-01-10", "2024-01-11", "2024-01-12"]) expect(weeklyIndexBefore(weeklyTimes, day(d))).toBe(2); // week of 2024-01-05
    expect(weeklyIndexBefore(weeklyTimes, day("2024-01-05"))).toBe(1); // the Friday itself does not see its own weekly close
    expect(weeklyIndexBefore(weeklyTimes, day("2024-01-15"))).toBe(3);
  });
  it("a holiday-shortened week and the weekend are handled by the week key", () => {
    const wk = [day("2023-12-29"), day("2024-01-05")];
    expect(weeklyIndexBefore(wk, day("2024-01-06"))).toBe(0); // Saturday and Sunday still belong to the week of Jan 1: its own close (Jan 5) is not used yet
    expect(weeklyIndexBefore(wk, day("2024-01-07"))).toBe(0);
    expect(weeklyIndexBefore(wk, day("2024-01-08"))).toBe(1);
    expect(weeklyIndexBefore([day("2024-01-02")], day("2024-01-03"))).toBe(-1); // same week: nothing closed yet
    expect(weeklyIndexBefore([], day("2024-01-03"))).toBe(-1);
  });

  it("alignTopDown1Wto1D projects the weekly regime of the earlier week onto every daily bar", () => {
    const dailyDates = ["2024-01-04", "2024-01-05", "2024-01-08", "2024-01-12", "2024-01-15"];
    const dailyBars = dailyDates.map((d) => ({ t: day(d) }));
    const daily = dailyDates.map((d) => sb({ time: day(d), state: "BUY_TREND", positionMode: "INVESTED" }));
    const weeklyBars = [{ t: day("2023-12-29") }, { t: day("2024-01-05") }, { t: day("2024-01-12") }];
    const wk = [weekly("RISK_OFF", "FLAT"), weekly("BUY_TREND", "INVESTED"), weekly("RISK_OFF", "FLAT")];
    const a = alignTopDown1Wto1D({ dailyBars, daily, weeklyBars, weekly: wk, profile: "INDEX_ETF", radarActive: null });
    expect(a.map((x) => x.weeklyRefTime)).toEqual([day("2023-12-29"), day("2023-12-29"), day("2024-01-05"), day("2024-01-05"), day("2024-01-12")]);
    expect(a.map((x) => x.regime)).toEqual(["BLOCKED", "BLOCKED", "ACTIVE", "ACTIVE", "BLOCKED"]);
    // Friday 2024-01-12 weekly is RISK_OFF, but the daily bar of that same Friday still sees the ACTIVE week of 2024-01-05: no look-ahead
    expect(a[3]?.action).toBe("EXECUTE_FULL_ENTRY");
    expect(a[4]?.action).toBe("STAY_CASH_WAIT"); // a daily bar that was already flat entering (prevPositionMode FLAT in the helper)
  });
});

describe("Radar context", () => {
  const day = (s: string) => Date.parse(`${s}T12:00:00Z`) / 1000;
  const m = (date: string, kind: "signal" | "fill" | "exit", text = "señal") => ({ date, kind, text });
  it("active from the signal until its exit; shadow signals never count", () => {
    const f = radarActiveFn([m("2024-03-01", "signal"), m("2024-03-04", "fill", "compra"), m("2024-04-10", "exit", "stop"), m("2024-05-02", "signal", "sombra V3")]);
    expect(f(day("2024-02-28"))).toBe(false);
    expect(f(day("2024-03-01"))).toBe(true);
    expect(f(day("2024-03-20"))).toBe(true);
    expect(f(day("2024-04-10"))).toBe(false);
    expect(f(day("2024-05-20"))).toBe(false);
    expect(radarActiveFn([])(day("2024-05-20"))).toBe(false);
  });
});
