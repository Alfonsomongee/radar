import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Bar } from "../charts/types";
import { evaluateRule, evaluateRules } from "./alertEngine";
import { type AlertSeriesContext, buildAlertContextFromBars, buildTargetUrl, isBarClosedAt } from "./indicators-context";
import { BTCUSDT_SEED_RULES } from "./seeds";
import { type AlertRule, type AlertTimeframe, validateConditionTree } from "./types";

const SNAPSHOT_DIR = path.resolve(process.cwd(), "../capturas/BTCUSDT/2026-12-03_2019UTC");

function readJson<T = Record<string, unknown>>(relPath: string): T {
  const full = path.join(SNAPSHOT_DIR, relPath);
  return JSON.parse(fs.readFileSync(full, "utf8")) as T;
}

type CaptureBar = { apertura_utc: string; o: number; h: number; l: number; c: number; v: number; cerrada?: boolean };

function toBar(cb: CaptureBar): Bar {
  return {
    t: Math.floor(Date.parse(cb.apertura_utc) / 1000),
    o: cb.o,
    h: cb.h,
    l: cb.l,
    c: cb.c,
    v: cb.v,
  };
}

function makeSeedRules(): AlertRule[] {
  return BTCUSDT_SEED_RULES.map((r, i) => ({
    ...r,
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  }));
}

/**
 * Loads the exact 2026-12-03_2019UTC capture JSONs into AlertSeriesContext objects
 * (index 0 = ultima_vela_cerrada, index 1 = ultima_vela abierta).
 */
function buildSnapshotContexts(overrides?: {
  livePrice?: number;
  dailyLastClosed?: boolean;
  weeklyLastClosed?: boolean;
}): Map<string, AlertSeriesContext> {
  const dMedias = readJson<{ ultima_vela: CaptureBar; ultima_vela_cerrada: CaptureBar; indicadores: Record<string, { valor_ultima_cerrada: number; valor_actual: number }> }>("1D/1D_01_medias.json");
  const dBandas = readJson<{ indicadores: { "Bandas de Bollinger (20, 2)": { valor_ultima_cerrada: { inferior: number; central_sma20: number; superior: number }; valor_actual: { inferior: number; central_sma20: number; superior: number } } } }>("1D/1D_02_bandas_stops.json");
  const dFlujo = readJson<{ indicadores: { "RVOL (20)": { valor_ultima_cerrada: number; valor_actual: number }; CVD: { valor_ultima_cerrada: number; valor_actual: number }; "Coinbase Premium": { valor_ultima_cerrada: number; valor_actual: number } } }>("1D/1D_05_flujo.json");
  const dMom = readJson<{ indicadores: { "RSI (14) y divergencias": { valor_ultima_cerrada: number; valor_actual: number }; "ATR (14)": { valor_ultima_cerrada: { abs_usd: number; pct: number }; valor_actual: { abs_usd: number; pct: number } } } }>("1D/1D_06_momentum.json");
  const dQuantT = readJson<{ indicadores: { "TSMOM escalado por volatilidad": { valor_ultima_cerrada: { trend_z: number }; valor_actual: { trend_z: number } }; "Extensión de corto plazo (vol. rezagada)": { valor_ultima_cerrada: { ext_z: number }; valor_actual: { ext_z: number } } } }>("1D/1D_07_cuant_tendencia.json");
  const dQuantL = readJson<{ indicadores: { "Volatilidad de rango (YZ / GK) + percentil": { valor_ultima_cerrada: { percentil: number }; valor_actual: { percentil: number } } } }>("1D/1D_08_cuant_liquidez.json");
  const dSmc = readJson<{ smc: { bos_choch: { tipo: string; direccion: string; precio: number; fecha: string }[]; sweeps: { precio: number; fecha: string; lado: string }[] } }>("1D/1D_04_smc.json");
  const wMedias = readJson<{ ultima_vela: CaptureBar; ultima_vela_cerrada: CaptureBar }>("1W/1W_01_medias.json");

  const dClosedBar = toBar(dMedias.ultima_vela_cerrada);
  const dOpenBar = toBar(dMedias.ultima_vela);
  const dBars = [dClosedBar, dOpenBar];
  const dLastClosed = overrides?.dailyLastClosed ?? Boolean(dMedias.ultima_vela.cerrada);

  const sma200Closed = dMedias.indicadores["SMA 200"]!.valor_ultima_cerrada;
  const sma200Open = dMedias.indicadores["SMA 200"]!.valor_actual;
  const cvdClosed = dFlujo.indicadores.CVD.valor_ultima_cerrada;
  const cvdOpen = dFlujo.indicadores.CVD.valor_actual;
  const cvdDeltaOpen = Math.round((cvdOpen - cvdClosed) * 100) / 100; // -493.23 BTC on 3-Dec open bar

  const dailyRisk = {
    atr_1d: dMom.indicadores["ATR (14)"].valor_actual.abs_usd,
    yz_percentile: dQuantL.indicadores["Volatilidad de rango (YZ / GK) + percentil"].valor_actual.percentil,
    coinbase_premium: dFlujo.indicadores["Coinbase Premium"].valor_actual,
    cvd_delta: cvdDeltaOpen,
    rvol: dFlujo.indicadores["RVOL (20)"].valor_actual,
    sma200_1d: sma200Open,
    rsi_1d: dMom.indicadores["RSI (14) y divergencias"].valor_actual,
    ext_z_1d: dQuantT.indicadores["Extensión de corto plazo (vol. rezagada)"].valor_actual.ext_z,
    tsmom_trend_z_1d: dQuantT.indicadores["TSMOM escalado por volatilidad"].valor_actual.trend_z,
    cvd_1d: cvdOpen,
  };

  const dCtx: AlertSeriesContext = {
    symbol: "BTCUSDT",
    timeframe: "1D",
    bars: dBars,
    lastBarClosed: dLastClosed,
    lastClosedIndex: dLastClosed ? 1 : 0,
    liveIndex: 1,
    livePrice: overrides?.livePrice ?? dOpenBar.c,
    metrics: {
      close: [dClosedBar.c, dOpenBar.c],
      sma200: [sma200Closed, sma200Open],
      mayer_multiple: [dClosedBar.c / sma200Closed, (overrides?.livePrice ?? dOpenBar.c) / sma200Open],
      bb_lower: [
        dBandas.indicadores["Bandas de Bollinger (20, 2)"].valor_ultima_cerrada.inferior,
        dBandas.indicadores["Bandas de Bollinger (20, 2)"].valor_actual.inferior,
      ],
      rvol: [dFlujo.indicadores["RVOL (20)"].valor_ultima_cerrada, dFlujo.indicadores["RVOL (20)"].valor_actual],
      cvd: [cvdClosed, cvdOpen],
      cvd_daily_delta: [-2500, cvdDeltaOpen],
      coinbase_premium: [
        dFlujo.indicadores["Coinbase Premium"].valor_ultima_cerrada,
        dFlujo.indicadores["Coinbase Premium"].valor_actual,
      ],
      rsi: [
        dMom.indicadores["RSI (14) y divergencias"].valor_ultima_cerrada,
        dMom.indicadores["RSI (14) y divergencias"].valor_actual,
      ],
      atr_abs: [
        dMom.indicadores["ATR (14)"].valor_ultima_cerrada.abs_usd,
        dMom.indicadores["ATR (14)"].valor_actual.abs_usd,
      ],
      tsmom_trend_z: [
        dQuantT.indicadores["TSMOM escalado por volatilidad"].valor_ultima_cerrada.trend_z,
        dQuantT.indicadores["TSMOM escalado por volatilidad"].valor_actual.trend_z,
      ],
      ext_z: [
        dQuantT.indicadores["Extensión de corto plazo (vol. rezagada)"].valor_ultima_cerrada.ext_z,
        dQuantT.indicadores["Extensión de corto plazo (vol. rezagada)"].valor_actual.ext_z,
      ],
      yz_percentile: [
        dQuantL.indicadores["Volatilidad de rango (YZ / GK) + percentil"].valor_ultima_cerrada.percentil,
        dQuantL.indicadores["Volatilidad de rango (YZ / GK) + percentil"].valor_actual.percentil,
      ],
    },
    priceIndicators: {
      bb_lower: [
        dBandas.indicadores["Bandas de Bollinger (20, 2)"].valor_ultima_cerrada.inferior,
        dBandas.indicadores["Bandas de Bollinger (20, 2)"].valor_actual.inferior,
      ],
      sma200: [sma200Closed, sma200Open],
    },
    crashRebound: [false, false],
    smcEvents: [
      ...dSmc.smc.bos_choch
        .filter((e) => e.fecha === dMedias.ultima_vela.apertura_utc)
        .map((e) => ({
          event: (e.tipo === "CHoCH" ? "choch" : "bos") as "choch" | "bos",
          direction: (e.direccion === "alcista" ? "bull" : "bear") as "bull" | "bear",
          index: 1,
          level: e.precio,
          confirmed: dLastClosed,
        })),
      ...dSmc.smc.sweeps
        .filter((s) => s.fecha === dMedias.ultima_vela.apertura_utc)
        .map((s) => ({
          event: "sweep" as const,
          direction: (s.lado === "alcista" ? "bull" : "bear") as "bull" | "bear",
          index: 1,
          level: s.precio,
          confirmed: dLastClosed,
        })),
    ],
    rsiDivergences: [],
    dailyRisk,
  };

  const intradayCtx: AlertSeriesContext = {
    ...dCtx,
    timeframe: "intraday",
    livePrice: overrides?.livePrice ?? dOpenBar.c,
  };

  const wClosedBar = toBar(wMedias.ultima_vela_cerrada);
  const wOpenBar = toBar(wMedias.ultima_vela);
  const wLastClosed = overrides?.weeklyLastClosed ?? Boolean(wMedias.ultima_vela.cerrada);
  const wCtx: AlertSeriesContext = {
    symbol: "BTCUSDT",
    timeframe: "1W",
    bars: [wClosedBar, wOpenBar],
    lastBarClosed: wLastClosed,
    lastClosedIndex: wLastClosed ? 1 : 0,
    liveIndex: 1,
    metrics: { close: [wClosedBar.c, wOpenBar.c] },
    priceIndicators: {},
    crashRebound: [false, false],
    smcEvents: [],
    rsiDivergences: [],
    dailyRisk,
  };

  return new Map<string, AlertSeriesContext>([
    ["BTCUSDT|1D", dCtx],
    ["BTCUSDT|intraday", intradayCtx],
    ["BTCUSDT|1W", wCtx],
  ]);
}

describe("alertEngine against real 2026-12-03_2019UTC capture snapshot", () => {
  const nowMs = Date.parse("2026-12-03T20:19:45.161Z");

  it("evaluates all 9 BTCUSDT seed rules accurately on the exact 2026-12-03_2019UTC snapshot", () => {
    const rules = makeSeedRules();
    const contexts = buildSnapshotContexts();
    const batch = evaluateRules(rules, contexts, { nowMs });

    const bySlug = new Map(rules.map((r, i) => [r.slug!, batch.results[i]!]));

    // Intraday DCA zones: live price is 52,574.45 -> none of Tramo 1/2/3 should fire at 20:19 UTC.
    expect(bySlug.get("btcusdt-dca-tramo-1")?.triggered).toBe(false);
    expect(bySlug.get("btcusdt-dca-tramo-2")?.triggered).toBe(false);
    expect(bySlug.get("btcusdt-dca-tramo-3")?.triggered).toBe(false);

    // 1D candle_close rules evaluate closed 2-Dec bar (58,934.83, Coinbase Prem -0.13%, RVOL 0.75, RSI 26.82):
    // Rule 4 blocked by Coinbase Premium (-0.13 < -0.05) despite price >= 55,300 & CVD > -1,192,000.
    expect(bySlug.get("btcusdt-swing-rebote-tactico")?.triggered).toBe(false);
    // Rule 6: 58,934.83 < 64,603 and no bullish CHoCH.
    expect(bySlug.get("btcusdt-swing-choch-diario")?.triggered).toBe(false);
    // Rule 7: Coinbase Premium negative.
    expect(bySlug.get("btcusdt-regimen-demanda-eeuu")?.triggered).toBe(false);
    // Rule 8 (Capitulation with absorption): open 3-Dec candle meets ALL 4 thresholds
    // (RVOL 4.54, RSI 17.69, ext_z 2.29, cvd_delta -493.23), yet candle_close MUST ignore the open candle!
    expect(bySlug.get("btcusdt-swing-capitulacion-absorcion")?.triggered).toBe(false);
    // Rule 9 (Risk brake): closed 2-Dec is 58,934.83 > 50,400.
    expect(bySlug.get("btcusdt-riesgo-freno-compra")?.triggered).toBe(false);

    // Rule 5 (1W candle_close >= 57,800): last CLOSED weekly bar is 23-Nov (close 60,013.02 >= 57,800),
    // while the 30-Nov crash bar is open (ignored by candle_close).
    const r5 = bySlug.get("btcusdt-regimen-anulacion-semanal")!;
    expect(r5.triggered).toBe(true);
    expect(r5.message?.is_provisional).toBe(false);
    expect(r5.message?.candle_time).toBe("2026-11-23T00:00:00.000Z");
    expect(r5.message?.metrics_snapshot.atr_1d).toBe(3190.67);
    expect(r5.message?.metrics_snapshot.stop_1_5x_atr).toBeCloseTo(60013.02 - 1.5 * 3190.67, 1);
  });

  it("ignores open candles in candle_close mode, and fires Rule 8 once the 3-Dec bar closes", () => {
    const rule8 = makeSeedRules().find((r) => r.slug === "btcusdt-swing-capitulacion-absorcion")!;

    const openContexts = buildSnapshotContexts({ dailyLastClosed: false });
    const resOpen = evaluateRule(rule8, openContexts.get("BTCUSDT|1D")!, { nowMs });
    expect(resOpen.triggered).toBe(false);
    expect(resOpen.reason).toBe("condition_not_met");

    const closedContexts = buildSnapshotContexts({ dailyLastClosed: true });
    const resClosed = evaluateRule(rule8, closedContexts.get("BTCUSDT|1D")!, {
      nowMs: Date.parse("2026-12-04T00:03:00.000Z"),
    });
    expect(resClosed.triggered).toBe(true);
    expect(resClosed.message?.is_provisional).toBe(false);
    expect(resClosed.message?.candle_time).toBe("2026-12-03T00:00:00.000Z");
    expect(resClosed.message?.metrics_snapshot.price).toBe(52574.45);
    expect(resClosed.message?.metrics_snapshot.rvol).toBe(4.54);
    expect(resClosed.message?.metrics_snapshot.yz_percentile).toBe(100);
  });

  it("fires DCA Tramo 1 provisionally when intraday price touches 50,855 $ and populates risk snapshot", () => {
    const rule1 = makeSeedRules().find((r) => r.slug === "btcusdt-dca-tramo-1")!;
    const contexts = buildSnapshotContexts({ livePrice: 50855 });
    const res = evaluateRule(rule1, contexts.get("BTCUSDT|intraday")!, { nowMs });

    expect(res.triggered).toBe(true);
    expect(res.message?.is_provisional).toBe(true);
    expect(res.message?.metrics_snapshot.price).toBe(50855);
    expect(res.message?.metrics_snapshot.atr_1d).toBe(3190.67);
    expect(res.message?.metrics_snapshot.stop_1_5x_atr).toBeCloseTo(50855 - 1.5 * 3190.67, 1);
    expect(res.message?.target_url).toContain("/graficos/BTCUSDT");
  });

  it("prevents duplicate messages on repeated evaluations of the same candle (idempotency)", () => {
    const rule8 = makeSeedRules().find((r) => r.slug === "btcusdt-swing-capitulacion-absorcion")!;
    const ctx = buildSnapshotContexts({ dailyLastClosed: true }).get("BTCUSDT|1D")!;
    const evalNow = Date.parse("2026-12-04T00:03:00.000Z");

    const first = evaluateRule(rule8, ctx, { nowMs: evalNow });
    expect(first.triggered).toBe(true);
    expect(first.idempotencyKey).toBeTruthy();

    const existingKeys = new Set([first.idempotencyKey!]);
    const second = evaluateRule(rule8, ctx, { nowMs: evalNow + 60_000, existingKeys });
    expect(second.triggered).toBe(false);
    expect(second.reason).toBe("duplicate");
  });

  it("enforces consecutive_bars strictly on Rule 7 (Coinbase Premium >= 0 for 2 closes)", () => {
    const rule7 = makeSeedRules().find((r) => r.slug === "btcusdt-regimen-demanda-eeuu")!;
    const makeBars = (closes: number[]): Bar[] =>
      closes.map((c, i) => ({ t: 1_796_000_000 + i * 86_400, o: c, h: c + 200, l: c - 200, c, v: 20_000 }));

    // Only 1 bar >= 0 (preceded by negative) -> must NOT fire
    const ctxOneBar: AlertSeriesContext = {
      symbol: "BTCUSDT",
      timeframe: "1D",
      bars: makeBars([52000, 53000, 54000]),
      lastBarClosed: true,
      lastClosedIndex: 2,
      liveIndex: 2,
      metrics: { close: [52000, 53000, 54000], coinbase_premium: [-0.2, -0.04, 0.05] },
      priceIndicators: {},
      crashRebound: [false, false, false],
      smcEvents: [],
      rsiDivergences: [],
    };
    expect(evaluateRule(rule7, ctxOneBar).triggered).toBe(false);

    // 2 consecutive closed bars >= 0 -> MUST fire
    const ctxTwoBars: AlertSeriesContext = {
      ...ctxOneBar,
      metrics: { close: [52000, 53000, 54000], coinbase_premium: [-0.2, 0.01, 0.08] },
    };
    const res = evaluateRule(rule7, ctxTwoBars);
    expect(res.triggered).toBe(true);
    expect(res.matchedDetails[0]).toContain("2 velas seguidas");
  });

  it("respects one_shot, cooldown_hours, snoozed_until, and risk_warning wording", () => {
    const rule9: AlertRule = {
      ...makeSeedRules().find((r) => r.slug === "btcusdt-riesgo-freno-compra")!,
      one_shot: true,
    };
    const bar: Bar = { t: Math.floor(Date.parse("2026-12-04T00:00:00Z") / 1000), o: 52500, h: 52600, l: 49900, c: 50100, v: 95_000 };
    const ctx: AlertSeriesContext = {
      symbol: "BTCUSDT",
      timeframe: "1D",
      bars: [bar],
      lastBarClosed: true,
      lastClosedIndex: 0,
      liveIndex: 0,
      metrics: { close: [50100], rvol: [2.4], cvd: [-1_195_000] },
      priceIndicators: {},
      crashRebound: [false],
      smcEvents: [],
      rsiDivergences: [],
    };

    const t0 = Date.parse("2026-12-05T00:03:00Z");
    const fired = evaluateRule(rule9, ctx, { nowMs: t0 });
    expect(fired.triggered).toBe(true);
    expect(fired.shouldDisableRule).toBe(true);
    expect(fired.message?.summary).toContain("No adelantar compras");

    // Within cooldown window -> skipped
    const cooled = evaluateRule({ ...rule9, last_triggered_at: new Date(t0).toISOString() }, ctx, { nowMs: t0 + 3_600_000 });
    expect(cooled.triggered).toBe(false);
    expect(cooled.reason).toBe("cooldown");

    // Snoozed -> skipped
    const snoozed = evaluateRule({ ...rule9, snoozed_until: new Date(t0 + 12 * 3_600_000).toISOString() }, ctx, { nowMs: t0 });
    expect(snoozed.triggered).toBe(false);
    expect(snoozed.reason).toBe("snoozed");
  });
});

describe("buildAlertContextFromBars integration with existing indicator modules", () => {
  it("computes real indicators via computeIndicators/analyzeSmc/tailRiskLottery and respects k=5 SMC confirmation", () => {
    // Construct 260 synthetic daily bars with a clear swing structure so SMA200, BB, ATR, YZ, SMC, and TailRisk all warm up.
    const startSec = Math.floor(Date.parse("2026-01-01T00:00:00Z") / 1000);
    const bars: Bar[] = [];
    for (let i = 0; i < 260; i++) {
      const wave = Math.sin(i / 6) * 4000;
      const trend = i < 220 ? 70000 - i * 40 : 61200 + (i - 220) * 350;
      const c = Math.max(20000, trend + wave);
      const h = c + 1200;
      const l = c - 1200;
      const v = 25_000 + (i % 7) * 2000;
      bars.push({ t: startSec + i * 86_400, o: c - 200, h, l, c, v, tb: v * 0.52 });
    }

    // Last bar is OPEN (nowMs = 12 hours after last bar open)
    const lastOpenSec = bars.at(-1)!.t;
    const nowMidBar = (lastOpenSec + 43_200) * 1000;
    expect(isBarClosedAt(lastOpenSec, "1D", nowMidBar)).toBe(false);
    expect(isBarClosedAt(lastOpenSec, "1D", (lastOpenSec + 86_400) * 1000)).toBe(true);

    const ctx = buildAlertContextFromBars({
      symbol: "BTCUSDT",
      timeframe: "1D",
      bars,
      nowMs: nowMidBar,
    });

    expect(ctx.lastBarClosed).toBe(false);
    expect(ctx.lastClosedIndex).toBe(258);
    expect(ctx.liveIndex).toBe(259);
    expect(ctx.metrics.sma200?.[258]).not.toBeNull();
    expect(ctx.metrics.mayer_multiple?.[258]).not.toBeNull();
    expect(ctx.metrics.yz_percentile?.[258]).not.toBeNull();
    expect(ctx.metrics.tsmom_trend_z?.[258]).not.toBeNull();
    expect(ctx.metrics.ext_z?.[258]).not.toBeNull();
    expect(ctx.dailyRisk?.atr_1d).toBeGreaterThan(0);

    // Any SMC event stamped on the open bar (259) must be marked confirmed: false
    for (const ev of ctx.smcEvents) {
      if (ev.index === 259) expect(ev.confirmed).toBe(false);
      else expect(ev.confirmed).toBe(true);
    }

    // Verify target_url encodes chart timeframe and relevant indicators cleanly
    const rule = makeSeedRules().find((r) => r.slug === "btcusdt-swing-rebote-tactico")!;
    const url = buildTargetUrl(rule);
    expect(url).toContain("/graficos/BTCUSDT");
    expect(url).toContain("bb");
    expect(url).toContain("cvd=continuous");
  });

  it("validates condition trees and rejects malformed inputs", () => {
    for (const seed of BTCUSDT_SEED_RULES) {
      expect(validateConditionTree(seed.condition_tree).ok).toBe(true);
    }
    expect(validateConditionTree({ type: "price_in_zone", min: 60000, max: 50000 }).ok).toBe(false);
    expect(validateConditionTree({ type: "metric_compare", metric: "unknown_metric", op: "gte", value: 1 }).ok).toBe(false);
    expect(validateConditionTree({ type: "and", conditions: [] }).ok).toBe(false);
    expect(validateConditionTree({ type: "metric_compare", metric: "rsi", op: "lte", value: 30, consecutive_bars: 0 }).ok).toBe(false);
  });

  it("computes monthly bar closure accurately across varying month lengths", () => {
    const feb2026 = Math.floor(Date.parse("2026-02-01T00:00:00Z") / 1000);
    expect(isBarClosedAt(feb2026, "1M" as AlertTimeframe, Date.parse("2026-02-28T23:59:59Z"))).toBe(false);
    expect(isBarClosedAt(feb2026, "1M" as AlertTimeframe, Date.parse("2026-03-01T00:00:00Z"))).toBe(true);
  });
});
