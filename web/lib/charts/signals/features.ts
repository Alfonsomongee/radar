import { benchmarkResidual } from "../indicators/benchmarkResidual";
import { atr, ema, type Series, sma } from "../indicators/core";
import { abnormalDvolIlliq, ARM_WINDOWS, spreadArm } from "../indicators/liquidity";
import { OVERNIGHT_WINDOW, overnightIntraday } from "../indicators/overnight";
import type { QuantTf } from "../indicators/quant-common";
import { shortHorizonExtension } from "../indicators/shortHorizonExtension";
import { tailRiskLottery } from "../indicators/tailRiskLottery";
import { tsmomForClass } from "../indicators/tsmom";
import { volRegime } from "../indicators/vol-regime";
import { periodKey } from "../timeframes";
import type { Bar } from "../types";
import type { AssetProfile, SignalFeatures, SignalTimeframe } from "./types";

// Feature extraction of the signal engine: reuses the block C / D indicators as they are. Every one of them reads bars <= t at bar t (each has its own prefix test), so a feature
// vector never sees the future and the engine inherits point-in-time behaviour.

export const quantTfOf = (tf: SignalTimeframe): QuantTf => (tf === "1W" ? "1w" : "1d");

const at = (s: Series | undefined, i: number): number | null => {
  const v = s?.[i];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

export function buildSignalFeatures(input: { bars: Bar[]; bench: Bar[] | null; tf: SignalTimeframe; profile: AssetProfile }): SignalFeatures[] {
  const { bars, bench, tf, profile } = input;
  const qt = quantTfOf(tf);
  const closes = bars.map((b) => b.c);
  const s20 = sma(closes, 20);
  const e21 = ema(closes, 21);
  const s50 = sma(closes, 50);
  const s200 = sma(closes, 200);
  const a14 = atr(bars, 14);
  const vol = volRegime(bars, { tf: qt, kind: "stock" });
  const ts = tsmomForClass(bars, profile, qt);
  const res = profile === "SINGLE_STOCK" && bench ? benchmarkResidual(bars, bench, qt, { keyOf: (t) => periodKey(t, qt) }) : null;
  const ad = abnormalDvolIlliq(bars);
  const ext = shortHorizonExtension(bars, qt);
  const arm = spreadArm(bars, ARM_WINDOWS.stock, qt);
  const ov = overnightIntraday(bars, OVERNIGHT_WINDOW, qt);
  const tail = tailRiskLottery(bars, qt);
  const support = (i: number): number | null => {
    const a = at(s20, i);
    const b = at(e21, i);
    return a !== null && b !== null ? Math.max(a, b) : null;
  };

  return bars.map((b, i) => {
    const pct = at(vol.pct, i);
    return {
      time: b.t,
      close: Number.isFinite(b.c) && b.c > 0 ? b.c : null,
      prevClose: i > 0 && Number.isFinite((bars[i - 1] as Bar).c) ? (bars[i - 1] as Bar).c : null,
      low: Number.isFinite(b.l) ? b.l : null,
      sma20: at(s20, i),
      ema21: at(e21, i),
      sma50: at(s50, i),
      sma200: at(s200, i),
      prevSma50: at(s50, i - 1),
      prevSma200: at(s200, i - 1),
      atr14: at(a14, i),
      yzAnn: at(vol.values, i),
      yzPct: pct === null ? null : pct / 100,
      tsmomTrendZ: at(ts.trendZ, i),
      resMomZ: at(res?.resMomZ, i),
      ivolRatio: at(res?.ivolRatio, i),
      eta: at(ad.eta, i),
      highTurnoverAlert: ad.highTurnoverAlert[i] ?? null,
      shortExtZ: at(ext.extZ, i),
      amihudZ: at(ad.illiqZ, i),
      arSpreadZ: at(arm.arSpreadZ, i),
      tugZ: at(ov.tugZ, i),
      gapFadeExtreme: ov.gapFadeExtreme[i] === true,
      maxReturnPct: at(tail.maxReturnPct, i),
      bearReboundPrecondition: tail.bearReboundPrecondition[i] ?? null,
      supportHigh: support(i),
      prevSupportHigh: i > 0 ? support(i - 1) : null,
    };
  });
}
