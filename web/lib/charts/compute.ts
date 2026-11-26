import type { ChartState, IndicatorId } from "./chart-state";
import {
  abnormalDvolIlliq,
  benchmarkResidual,
  atrPane,
  atrTrailingStop,
  bandwidthReading,
  bollinger,
  cipherB,
  cvd,
  donchian,
  donchianDefaultN,
  gaussianChannel,
  logRegressionBands,
  intradaySessionRegime,
  maRibbon,
  mansfield,
  moneyFlow,
  overnightIntraday,
  premiumIndex,
  rsiPane,
  rvol,
  spreadArm,
  squeezeMomentum,
  ARM_WINDOWS,
  shortHorizonExtension,
  tailRiskLottery,
  tsmom,
  volRegime,
  waveTrend,
} from "./indicators";
import type { QuantTf } from "./indicators/quant-common";
import { cvdZone, periodKey, type Tf } from "./timeframes";
import type { Bar } from "./types";

// Computes only the indicators that are switched on (ADR-0018: no artificial limit, but no wasted work either). Pure.

export type Computed = {
  /** Only the switched-on lines; `bmsb` (SMA20/EMA21 band) only when its toggle is on. */
  ribbon?: { lines: ReturnType<typeof maRibbon>["lines"]; bmsb: ReturnType<typeof maRibbon>["bmsb"] | null };
  bb?: ReturnType<typeof bollinger> & { reading: ReturnType<typeof bandwidthReading> };
  gc?: ReturnType<typeof gaussianChannel>;
  ats?: ReturnType<typeof atrTrailingStop>;
  lrb?: ReturnType<typeof logRegressionBands>;
  cvd?: ReturnType<typeof cvd>;
  rvol?: ReturnType<typeof rvol>;
  rs?: ReturnType<typeof mansfield>;
  prem?: ReturnType<typeof premiumIndex>;
  sqz?: ReturnType<typeof squeezeMomentum>;
  wt?: ReturnType<typeof waveTrend> & { mf: ReturnType<typeof moneyFlow> };
  rsi?: ReturnType<typeof rsiPane>;
  atr?: ReturnType<typeof atrPane>;
  donch?: ReturnType<typeof donchian>;
  volreg?: ReturnType<typeof volRegime>;
  ovid?: ReturnType<typeof overnightIntraday>;
  advol?: ReturnType<typeof abnormalDvolIlliq>;
  arm?: ReturnType<typeof spreadArm>;
  tsmom?: ReturnType<typeof tsmom>;
  isr?: NonNullable<ReturnType<typeof intradaySessionRegime>>;
  shext?: ReturnType<typeof shortHorizonExtension>;
  bres?: ReturnType<typeof benchmarkResidual>;
  tail?: ReturnType<typeof tailRiskLottery>;
  cipb?: ReturnType<typeof cipherB>;
};

export type ComputeInput = {
  bars: Bar[];
  tf: Tf;
  kind: "stock" | "crypto";
  active: ReadonlySet<IndicatorId>;
  cvd: ChartState["cvd"];
  ats: ChartState["ats"];
  /** Benchmark series of the same timeframe (Mansfield). */
  bench: Bar[] | null;
  /** Coinbase candles already shaped like `tf` (premium). */
  coinbase: Bar[] | null;
  /** Ticker (index-ETF vs single-stock parameters of TSMOM and the session regime). */
  symbol?: string;
};

/** The two timeframes the block-D indicators are defined on. */
export const quantTf = (tf: Tf): QuantTf | null => (tf === "1d" || tf === "1w" ? tf : null);

const MA_IDS: IndicatorId[] = ["sma20", "ema21", "sma30", "sma50", "sma200", "bmsb"];

export function computeIndicators(i: ComputeInput): Computed {
  const out: Computed = {};
  const { bars, active } = i;
  if (!bars.length) return out;
  const closes = bars.map((b) => b.c);
  if (MA_IDS.some((id) => active.has(id))) {
    const r = maRibbon(bars);
    out.ribbon = { lines: r.lines.filter((l) => active.has(l.id)), bmsb: active.has("bmsb") ? r.bmsb : null };
  }
  if (active.has("bb")) {
    const bb = bollinger(closes);
    out.bb = { ...bb, reading: bandwidthReading(bb.bandwidthPct) };
  }
  if (active.has("gc")) out.gc = gaussianChannel(bars);
  if (active.has("ats")) out.ats = atrTrailingStop(bars, { mult: i.ats });
  if (active.has("lrb")) out.lrb = logRegressionBands(closes);
  if (active.has("cvd")) out.cvd = cvd(bars, { reset: i.cvd, zone: cvdZone(i.kind, i.tf) });
  if (active.has("rvol")) out.rvol = rvol(bars);
  if (active.has("rs") && i.bench?.length) out.rs = mansfield(bars, i.bench, (t) => periodKey(t, i.tf));
  if (active.has("prem") && i.kind === "crypto" && i.coinbase?.length) out.prem = premiumIndex(bars, i.coinbase, (t) => periodKey(t, i.tf));
  if (active.has("sqz")) out.sqz = squeezeMomentum(bars);
  if (active.has("wt")) out.wt = { ...waveTrend(bars), mf: moneyFlow(bars) };
  if (active.has("cipb")) {
    // Hidden divergences are an option of their own (`cipbh`): off by default, they are dropped here so nothing downstream can draw or mention them.
    const cb = cipherB(bars);
    out.cipb = active.has("cipbh") ? cb : { ...cb, divergences: cb.divergences.filter((d) => d.type.startsWith("REG")) };
  }
  if (active.has("rsi")) out.rsi = rsiPane(bars);
  if (active.has("atr")) out.atr = atrPane(bars);
  if (active.has("donch")) out.donch = donchian(bars, donchianDefaultN(i.kind, i.tf));
  if (active.has("volreg")) out.volreg = volRegime(bars, { tf: i.tf, kind: i.kind });
  const qtf = quantTf(i.tf);
  if (active.has("ovid") && i.kind === "stock") out.ovid = overnightIntraday(bars, undefined, qtf ?? "1d");
  if (active.has("advol")) out.advol = abnormalDvolIlliq(bars);
  if (active.has("arm")) out.arm = spreadArm(bars, ARM_WINDOWS[i.kind], qtf ?? "1d");
  if (active.has("tsmom")) out.tsmom = tsmom(bars, i.symbol ?? "", i.kind, undefined, qtf ?? "1d");
  if (qtf) {
    if (active.has("shext")) out.shext = shortHorizonExtension(bars, qtf);
    if (active.has("bres") && i.kind === "stock") out.bres = benchmarkResidual(bars, i.bench, qtf, { keyOf: (t) => periodKey(t, i.tf) });
    if (active.has("tail")) out.tail = tailRiskLottery(bars, qtf);
  }
  if (active.has("isr") && i.kind === "stock") {
    const r = intradaySessionRegime(bars, { tf: i.tf, symbol: i.symbol ?? "" });
    if (r) out.isr = r;
  }
  return out;
}
