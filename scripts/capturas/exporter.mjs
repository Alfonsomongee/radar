// Builds per-capture JSON exports and the consolidated manifest.json / manifest.md.
// All numeric indicator values come directly from the app's own computed state without recalculation.

const INDICATOR_LABEL = {
  sma20: "SMA 20",
  ema21: "EMA 21",
  sma30: "SMA 30",
  sma50: "SMA 50",
  sma200: "SMA 200",
  bmsb: "Banda de soporte (SMA20/EMA21)",
  bb: "Bandas de Bollinger (20, 2)",
  gc: "Gaussian Channel (144)",
  ats: "ATR Trailing Stop",
  lrb: "Regresión logarítmica (descriptiva)",
  avwap: "Anchored VWAP",
  avb1: "Bandas ±1σ",
  avb2: "Bandas ±2σ",
  vp: "Volume Profile",
  smc_bos: "BOS / CHoCH",
  smc_strong: "Strong High / Weak Low",
  smc_fvg: "Fair Value Gaps (sin mitigar)",
  smc_ob: "Order Blocks recientes",
  smc_sweep: "Liquidity Sweeps",
  hud: "HUD de riesgo",
  cvd: "CVD",
  rvol: "RVOL (20)",
  rs: "Fuerza relativa Mansfield",
  prem: "Coinbase Premium",
  sqz: "Squeeze Momentum",
  rsi: "RSI (14) y divergencias",
  atr: "ATR (14)",
  donch: "Donchian + proximidad a máximos",
  volreg: "Volatilidad de rango (YZ / GK) + percentil",
  advol: "Volumen anormal + Amihud",
  arm: "Spread Abdi-Ranaldo (AR_M)",
  tsmom: "TSMOM escalado por volatilidad",
  shext: "Extensión de corto plazo (vol. rezagada)",
  tail: "Tail risk: MAX(5), drawdown y Ulcer",
};

export const round2 = (x) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const iso = (tSec) => (typeof tSec === "number" && Number.isFinite(tSec) ? new Date(tSec * 1000).toISOString() : null);

function slope5(series, idx) {
  if (!Array.isArray(series) || idx < 5) return null;
  const a = series[idx];
  const b = series[idx - 5];
  return typeof a === "number" && Number.isFinite(a) && typeof b === "number" && Number.isFinite(b) ? round2((a - b) / 5) : null;
}

function slope5Scaled(series, idx, factor) {
  if (!Array.isArray(series) || idx < 5) return null;
  const a = series[idx];
  const b = series[idx - 5];
  return typeof a === "number" && Number.isFinite(a) && typeof b === "number" && Number.isFinite(b) ? round2(((a - b) * factor) / 5) : null;
}

const mapMaSlope = (s) => (s === "up" ? "alcista" : s === "down" ? "bajista" : s === "flat" ? "plano" : null);

export function buildCaptureJson({ captureCfg, exportData, snapshot, tfMeta, anchorResolved }) {
  const bars = exportData.bars ?? [];
  const lastIdx = bars.length - 1;
  const cerrada = Boolean(tfMeta?.cerrada);
  const closedIdx = cerrada ? lastIdx : Math.max(0, lastIdx - 1);
  const lastBar = bars[lastIdx];
  const closedBar = bars[closedIdx];
  const vis = exportData.visibleRange ?? { fromIndex: 0, toIndex: lastIdx, fromTs: bars[0]?.t, toTs: lastBar?.t };
  const active = new Set(exportData.active ?? []);
  const c = exportData.computed ?? {};
  const avisos = [];

  if (!snapshot.closesMatchedAcrossTfs) {
    avisos.push(`El precio de cierre de la última vela difirió mínimamente entre temporalidades al capturar el snapshot REST (${JSON.stringify(Object.fromEntries(Object.entries(snapshot.lastCandleMetaByTf).map(([k, v]) => [k, v?.c])))}), congelado para toda la ejecución.`);
  }

  const indicadores = {};

  for (const id of ["sma20", "ema21", "sma30", "sma50", "sma200"]) {
    if (!active.has(id)) continue;
    const line = c.ribbon?.lines?.find((l) => l.id === id);
    const period = id === "sma20" ? 20 : id === "ema21" ? 21 : id === "sma30" ? 30 : id === "sma50" ? 50 : 200;
    const vClosed = line ? round2(line.values[closedIdx]) : null;
    const vCur = line ? round2(line.values[lastIdx]) : null;
    indicadores[INDICATOR_LABEL[id]] = {
      parametros: { periodo: period, tipo: id === "ema21" ? "EMA" : "SMA" },
      valor_ultima_cerrada: vClosed,
      valor_actual: vCur,
      pendiente_5_barras: line ? slope5(line.values, closedIdx) : null,
      estado: line ? mapMaSlope(line.slope[lastIdx]) : null,
    };
    if (vClosed === null || vCur === null) avisos.push(`${INDICATOR_LABEL[id]} sin datos suficientes en la barra final (warmup).`);
  }

  if (active.has("bmsb")) {
    const b = c.ribbon?.bmsb;
    const mid = b ? b.upper.map((u, i) => (typeof u === "number" && typeof b.lower[i] === "number" ? (u + b.lower[i]) / 2 : null)) : [];
    const upLast = b ? round2(b.upper[lastIdx]) : null;
    const loLast = b ? round2(b.lower[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.bmsb] = {
      parametros: { sma: 20, ema: 21 },
      valor_ultima_cerrada: b ? { superior: round2(b.upper[closedIdx]), inferior: round2(b.lower[closedIdx]) } : null,
      valor_actual: b ? { superior: upLast, inferior: loLast } : null,
      pendiente_5_barras: slope5(mid, closedIdx),
      estado:
        upLast !== null && loLast !== null && lastBar
          ? lastBar.c > upLast
            ? "precio por encima"
            : lastBar.c < loLast
              ? "precio por debajo"
              : "precio dentro de banda"
          : null,
    };
  }

  if (active.has("bb")) {
    const bb = c.bb;
    indicadores[INDICATOR_LABEL.bb] = {
      parametros: { periodo: 20, desviaciones: 2, linea_central: "SMA 20 (incluida en BB)" },
      valor_ultima_cerrada: bb
        ? {
            superior: round2(bb.upper[closedIdx]),
            central_sma20: round2(bb.mid[closedIdx]),
            inferior: round2(bb.lower[closedIdx]),
            bandwidth_pct: round2(bb.bandwidthPct[closedIdx]),
          }
        : null,
      valor_actual: bb
        ? {
            superior: round2(bb.upper[lastIdx]),
            central_sma20: round2(bb.mid[lastIdx]),
            inferior: round2(bb.lower[lastIdx]),
            bandwidth_pct: round2(bb.bandwidthPct[lastIdx]),
          }
        : null,
      pendiente_5_barras: bb ? slope5(bb.mid, closedIdx) : null,
      estado: bb?.reading ? `${bb.reading.state}${bb.reading.percentile !== null ? ` (p${Math.round(bb.reading.percentile)})` : ""}` : null,
    };
    if (captureCfg.id === "1M_01_medias_bandas") {
      avisos.push("Bandas de Bollinger (20, 2) ya dibujan su línea central SMA 20 ('BB'), por lo que no se añade SMA 20 duplicada.");
    }
  }

  if (active.has("lrb")) {
    const lrb = c.lrb;
    const b1 = lrb?.bands?.[0];
    const b2 = lrb?.bands?.[1];
    indicadores[INDICATOR_LABEL.lrb] = {
      parametros: { muestra_completa: true, bandas_sigma: [1, 2], r2: round2(lrb?.r2) },
      valor_ultima_cerrada: lrb
        ? {
            central: round2(lrb.mid[closedIdx]),
            "+1σ": round2(b1?.upper[closedIdx]),
            "-1σ": round2(b1?.lower[closedIdx]),
            "+2σ": round2(b2?.upper[closedIdx]),
            "-2σ": round2(b2?.lower[closedIdx]),
          }
        : null,
      valor_actual: lrb
        ? {
            central: round2(lrb.mid[lastIdx]),
            "+1σ": round2(b1?.upper[lastIdx]),
            "-1σ": round2(b1?.lower[lastIdx]),
            "+2σ": round2(b2?.upper[lastIdx]),
            "-2σ": round2(b2?.lower[lastIdx]),
          }
        : null,
      pendiente_5_barras: lrb ? slope5(lrb.mid, closedIdx) : null,
      estado: typeof lrb?.slopePerBar === "number" ? (lrb.slopePerBar >= 0 ? "pendiente log positiva" : "pendiente log negativa") : null,
    };
    avisos.push("Regresión logarítmica descriptiva ajustada sobre toda la muestra cargada (no point-in-time).");
  }

  if (active.has("donch")) {
    const d = c.donch;
    const bo = d?.breakout?.[lastIdx];
    indicadores[INDICATOR_LABEL.donch] = {
      parametros: { n: d?.n ?? 20 },
      valor_ultima_cerrada: d
        ? {
            superior: round2(d.upper[closedIdx]),
            medio: round2(d.mid[closedIdx]),
            inferior: round2(d.lower[closedIdx]),
            proximidad_max_gh: round2(d.gh[closedIdx]),
          }
        : null,
      valor_actual: d
        ? {
            superior: round2(d.upper[lastIdx]),
            medio: round2(d.mid[lastIdx]),
            inferior: round2(d.lower[lastIdx]),
            proximidad_max_gh: round2(d.gh[lastIdx]),
          }
        : null,
      pendiente_5_barras: d ? slope5(d.mid, closedIdx) : null,
      estado: bo === 1 ? "ruptura alcista" : bo === -1 ? "ruptura bajista" : bo === 0 ? "dentro del canal" : null,
    };
  }

  if (active.has("gc")) {
    const g = c.gc;
    const dir = g?.dir?.[lastIdx];
    indicadores[INDICATOR_LABEL.gc] = {
      parametros: { periodo: 144, polos: 4, multiplicador: 1.414 },
      valor_ultima_cerrada: g
        ? {
            superior: round2(g.upper[closedIdx]),
            central: round2(g.mid[closedIdx]),
            inferior: round2(g.lower[closedIdx]),
          }
        : null,
      valor_actual: g
        ? {
            superior: round2(g.upper[lastIdx]),
            central: round2(g.mid[lastIdx]),
            inferior: round2(g.lower[lastIdx]),
          }
        : null,
      pendiente_5_barras: g ? slope5(g.mid, closedIdx) : null,
      estado: dir === "up" ? "verde (alcista)" : dir === "down" ? "rojo (bajista)" : null,
    };
  }

  if (active.has("ats")) {
    const a = c.ats;
    const dir = a?.dir?.[lastIdx];
    indicadores[INDICATOR_LABEL.ats] = {
      parametros: { periodo: 14, multiplicador: exportData.state?.ats ?? 2 },
      valor_ultima_cerrada: a ? round2(a.stop[closedIdx]) : null,
      valor_actual: a ? round2(a.stop[lastIdx]) : null,
      pendiente_5_barras: a ? slope5(a.stop, closedIdx) : null,
      estado: dir === "up" ? "alcista (stop debajo)" : dir === "down" ? "bajista (stop encima)" : null,
    };
  }

  if (active.has("rsi")) {
    const r = c.rsi;
    const vCur = r ? round2(r.rsi[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.rsi] = {
      parametros: { periodo: 14, ma_periodo: 14, pivotes_lr: [5, 5] },
      valor_ultima_cerrada: r ? round2(r.rsi[closedIdx]) : null,
      valor_actual: vCur,
      pendiente_5_barras: r ? slope5(r.rsi, closedIdx) : null,
      estado: {
        zona: vCur === null ? null : vCur >= 70 ? "sobrecompra" : vCur <= 30 ? "sobreventa" : "neutral",
        ma_14_ultima_cerrada: r ? round2(r.ma[closedIdx]) : null,
        ma_14_actual: r ? round2(r.ma[lastIdx]) : null,
      },
    };
  }

  if (active.has("sqz")) {
    const s = c.sqz;
    indicadores[INDICATOR_LABEL.sqz] = {
      parametros: { longitud: 20, bb_mult: 2, kc_mult: 1.5 },
      valor_ultima_cerrada: s ? round2(s.val[closedIdx]) : null,
      valor_actual: s ? round2(s.val[lastIdx]) : null,
      pendiente_5_barras: s ? slope5(s.val, closedIdx) : null,
      estado: s ? `squeeze ${s.state[lastIdx] ?? "none"} · color ${s.color[lastIdx] ?? "none"}` : null,
    };
  }

  if (active.has("rs")) {
    const rs = c.rs;
    const vClosed = Array.isArray(rs) ? round2(rs[closedIdx]) : null;
    const vCur = Array.isArray(rs) ? round2(rs[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.rs] = {
      parametros: { benchmark: exportData.state?.bench ?? "SPY", periodo: 52 },
      valor_ultima_cerrada: vClosed,
      valor_actual: vCur,
      pendiente_5_barras: Array.isArray(rs) ? slope5(rs, closedIdx) : null,
      estado: vCur === null ? null : vCur >= 0 ? "superando al benchmark" : "por debajo del benchmark",
    };
    if (exportData.benchError) {
      avisos.push(`Fuerza relativa Mansfield no disponible (${exportData.benchError}); valores exportados como null.`);
    } else if (snapshot.spy?.bars?.length) {
      avisos.push("Benchmark SPY para Mansfield RS obtenido del endpoint público de Yahoo Finance (sin credenciales ni clave de Alpaca).");
    }
  }

  if (active.has("tail")) {
    const t = c.tail;
    const tf = exportData.tf;
    const params = tf === "1w" ? { max_window: 26, top_m: 3, dd_window: 104, ulcer_window: 13 } : { max_window: 63, top_m: 5, dd_window: 252, ulcer_window: 21 };
    const ddScaled = (i) => (typeof t?.drawdownFromPeak?.[i] === "number" ? round2(t.drawdownFromPeak[i] * 100) : null);
    const maxScaled = (i) => (typeof t?.maxReturnMean?.[i] === "number" ? round2(t.maxReturnMean[i] * 100) : null);
    const pctScaled = (i) => (typeof t?.maxReturnPct?.[i] === "number" ? round2(t.maxReturnPct[i] * 100) : null);
    indicadores[INDICATOR_LABEL.tail] = {
      parametros: params,
      valor_ultima_cerrada: t
        ? {
            max_pct: maxScaled(closedIdx),
            max_percentil: pctScaled(closedIdx),
            drawdown_pct: ddScaled(closedIdx),
            ulcer_index: round2(t.ulcerIndex[closedIdx]),
          }
        : null,
      valor_actual: t
        ? {
            max_pct: maxScaled(lastIdx),
            max_percentil: pctScaled(lastIdx),
            drawdown_pct: ddScaled(lastIdx),
            ulcer_index: round2(t.ulcerIndex[lastIdx]),
          }
        : null,
      pendiente_5_barras: t ? slope5Scaled(t.drawdownFromPeak, closedIdx, 100) : null,
      estado: t?.bearReboundPrecondition?.[lastIdx] === true ? "precondición rebote tras caída" : "normal",
    };
    if (tf === "1w") {
      avisos.push("En 1W, la implementación oficial de Tail risk usa MAX(3) sobre ventana de 26 semanas y Ulcer de 13 semanas (en 1D usa MAX(5)/63d).");
    }
  }

  if (active.has("rvol")) {
    const rv = c.rvol;
    const vCur = Array.isArray(rv) ? round2(rv[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.rvol] = {
      parametros: { periodo: 20 },
      valor_ultima_cerrada: Array.isArray(rv) ? round2(rv[closedIdx]) : null,
      valor_actual: vCur,
      pendiente_5_barras: Array.isArray(rv) ? slope5(rv, closedIdx) : null,
      estado: vCur === null ? null : vCur > 2.5 ? "clímax" : vCur > 1.5 ? "alto" : "normal",
    };
  }

  if (active.has("cvd")) {
    const cv = c.cvd;
    const vCur = cv ? round2(cv.values[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.cvd] = {
      parametros: { reset: exportData.state?.cvd ?? "continuous", estimado: Boolean(cv?.estimated), fuente: cv?.estimated ? "aproximación intravela" : "taker-buy Binance" },
      valor_ultima_cerrada: cv ? round2(cv.values[closedIdx]) : null,
      valor_actual: vCur,
      pendiente_5_barras: cv ? slope5(cv.values, closedIdx) : null,
      estado: vCur === null ? null : vCur >= 0 ? "acumulación neta positiva" : "distribución neta negativa",
    };
  }

  if (active.has("prem")) {
    const pr = c.prem;
    const vCur = Array.isArray(pr) ? round2(pr[lastIdx]) : null;
    const vClosed = Array.isArray(pr) ? round2(pr[closedIdx]) : null;
    indicadores[INDICATOR_LABEL.prem] = {
      parametros: { par_coinbase: "BTC-USD", unidad: "%" },
      valor_ultima_cerrada: vClosed,
      valor_actual: vCur,
      pendiente_5_barras: Array.isArray(pr) ? slope5(pr, closedIdx) : null,
      estado: vCur === null ? "sin dato en la barra" : vCur >= 0 ? "prima positiva (USD > USDT)" : "descuento (USD < USDT)",
    };
    if (exportData.premiumError) {
      avisos.push(`Coinbase Premium con error (${exportData.premiumError}).`);
    } else if (vCur === null) {
      avisos.push("Coinbase Premium es null en la última vela diaria (vela aún no disponible en Coinbase al instante del snapshot).");
    }
  }

  if (active.has("atr")) {
    const a = c.atr;
    indicadores[INDICATOR_LABEL.atr] = {
      parametros: { periodo: 14 },
      valor_ultima_cerrada: a ? { abs_usd: round2(a.abs[closedIdx]), pct: round2(a.pct[closedIdx]) } : null,
      valor_actual: a ? { abs_usd: round2(a.abs[lastIdx]), pct: round2(a.pct[lastIdx]) } : null,
      pendiente_5_barras: a ? slope5(a.abs, closedIdx) : null,
      estado: null,
    };
  }

  if (active.has("tsmom")) {
    const ts = c.tsmom;
    const zCur = ts ? round2(ts.trendZ[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.tsmom] = {
      parametros: ts?.params ?? null,
      valor_ultima_cerrada: ts
        ? {
            trend_z: round2(ts.trendZ[closedIdx]),
            peso_objetivo: round2(ts.targetWeight[closedIdx]),
            sigma_anual_pct: typeof ts.sigmaAnn[closedIdx] === "number" ? round2(ts.sigmaAnn[closedIdx] * 100) : null,
          }
        : null,
      valor_actual: ts
        ? {
            trend_z: zCur,
            peso_objetivo: round2(ts.targetWeight[lastIdx]),
            sigma_anual_pct: typeof ts.sigmaAnn[lastIdx] === "number" ? round2(ts.sigmaAnn[lastIdx] * 100) : null,
          }
        : null,
      pendiente_5_barras: ts ? slope5(ts.trendZ, closedIdx) : null,
      estado: zCur === null ? null : zCur >= 0 ? "sesgo alcista" : "sesgo bajista",
    };
  }

  if (active.has("shext")) {
    const sh = c.shext;
    const zCur = sh ? round2(sh.extZ[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.shext] = {
      parametros: sh ? { k: sh.k, w: sh.w } : null,
      valor_ultima_cerrada: sh
        ? {
            ext_z: round2(sh.extZ[closedIdx]),
            retorno_k_pct: typeof sh.kBarLogReturn[closedIdx] === "number" ? round2(sh.kBarLogReturn[closedIdx] * 100) : null,
          }
        : null,
      valor_actual: sh
        ? {
            ext_z: zCur,
            retorno_k_pct: typeof sh.kBarLogReturn[lastIdx] === "number" ? round2(sh.kBarLogReturn[lastIdx] * 100) : null,
          }
        : null,
      pendiente_5_barras: sh ? slope5(sh.extZ, closedIdx) : null,
      estado: zCur === null ? null : zCur >= 1.25 ? "retroceso" : zCur <= -2 ? "sobreextendido alcista" : "neutral",
    };
  }

  if (active.has("volreg")) {
    const vr = c.volreg;
    const pCur = vr ? round2(vr.pct[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.volreg] = {
      parametros: vr ? { estimador: vr.estimator, ventana: vr.n, periodos_por_anio: vr.periodsPerYear } : null,
      valor_ultima_cerrada: vr
        ? {
            vol_anual_pct: typeof vr.values[closedIdx] === "number" ? round2(vr.values[closedIdx] * 100) : null,
            percentil: round2(vr.pct[closedIdx]),
          }
        : null,
      valor_actual: vr
        ? {
            vol_anual_pct: typeof vr.values[lastIdx] === "number" ? round2(vr.values[lastIdx] * 100) : null,
            percentil: pCur,
          }
        : null,
      pendiente_5_barras: vr ? slope5Scaled(vr.values, closedIdx, 100) : null,
      estado: pCur === null ? null : pCur >= 80 ? "volatilidad alta (>=p80)" : pCur <= 20 ? "volatilidad comprimida (<=p20)" : "régimen normal",
    };
  }

  if (active.has("advol")) {
    const ad = c.advol;
    indicadores[INDICATOR_LABEL.advol] = {
      parametros: { lag_eta: 5, amihud_ventana: 21, z_ventana: 63 },
      valor_ultima_cerrada: ad
        ? {
            eta: round2(ad.eta[closedIdx]),
            amihud_illiq_z: round2(ad.illiqZ[closedIdx]),
            vol_percentil: round2(ad.volPct[closedIdx]),
          }
        : null,
      valor_actual: ad
        ? {
            eta: round2(ad.eta[lastIdx]),
            amihud_illiq_z: round2(ad.illiqZ[lastIdx]),
            vol_percentil: round2(ad.volPct[lastIdx]),
          }
        : null,
      pendiente_5_barras: ad ? slope5(ad.eta, closedIdx) : null,
      estado: ad?.highTurnoverAlert?.[lastIdx] === true ? "alerta rotación alta" : "normal",
    };
  }

  if (active.has("arm")) {
    const ar = c.arm;
    const pCur = ar ? round2(ar.pct[lastIdx]) : null;
    const zCur = ar ? round2(ar.arSpreadZ[lastIdx]) : null;
    indicadores[INDICATOR_LABEL.arm] = {
      parametros: ar ? { ventana: ar.w } : null,
      valor_ultima_cerrada: ar
        ? {
            spread_pb: round2(ar.bps[closedIdx]),
            percentil: round2(ar.pct[closedIdx]),
            z_score: round2(ar.arSpreadZ[closedIdx]),
          }
        : null,
      valor_actual: ar
        ? {
            spread_pb: round2(ar.bps[lastIdx]),
            percentil: pCur,
            z_score: zCur,
          }
        : null,
      pendiente_5_barras: ar ? slope5(ar.bps, closedIdx) : null,
      estado: (pCur !== null && pCur >= 80) || (zCur !== null && zCur >= 2.5) ? "tensión de liquidez elevada" : "normal",
    };
  }

  if (active.has("hud") && exportData.hud) {
    const h = exportData.hud;
    const lvl = (id) => h.levels.find((x) => x.id === id);
    indicadores[INDICATOR_LABEL.hud] = {
      parametros: { atr_periodo: 14, rangos_atr: [1.5, 2] },
      valor_ultima_cerrada: null,
      valor_actual: {
        cierre: round2(h.close),
        atr_14_usd: round2(h.atr?.abs),
        atr_14_pct: round2(h.atr?.pct),
        vol_anual_pct: round2(h.vol?.annualPct),
        vol_percentil: round2(h.vol?.percentile),
        rango_1_5x_atr: h.ranges[0] ? [round2(h.ranges[0].lo), round2(h.ranges[0].hi)] : null,
        rango_2_0x_atr: h.ranges[1] ? [round2(h.ranges[1].lo), round2(h.ranges[1].hi)] : null,
        distancia_sma50_pct: round2(lvl("sma50")?.pct),
        distancia_sma200_pct: round2(lvl("sma200")?.pct),
        distancia_ultimo_avwap_pct: round2(lvl("avwap")?.pct),
      },
      pendiente_5_barras: null,
      estado: "activo (solo última vela)",
    };
  }

  const out = {
    symbol: exportData.symbol,
    timeframe: captureCfg.timeframe,
    escala: exportData.scale === "log" ? "log" : "lineal",
    rango_visible: {
      desde: iso(vis.fromTs ?? bars[vis.fromIndex]?.t),
      hasta: iso(vis.toTs ?? bars[vis.toIndex]?.t),
    },
    generado_utc: snapshot.snapshotIsoUtc,
    precio_ultimo: round2(lastBar?.c),
    ultima_vela: lastBar
      ? {
          apertura_utc: iso(lastBar.t),
          o: round2(lastBar.o),
          h: round2(lastBar.h),
          l: round2(lastBar.l),
          c: round2(lastBar.c),
          v: round2(lastBar.v),
          cerrada,
        }
      : null,
    ultima_vela_cerrada: closedBar
      ? {
          apertura_utc: iso(closedBar.t),
          o: round2(closedBar.o),
          h: round2(closedBar.h),
          l: round2(closedBar.l),
          c: round2(closedBar.c),
          v: round2(closedBar.v),
        }
      : null,
  };

  if (Object.keys(indicadores).length > 0) {
    out.indicadores = indicadores;
  }

  if (active.has("avwap")) {
    const line = exportData.layers?.avwaps?.[0];
    const av = line?.avwap;
    const anchorBar = line ? bars[line.anchorIndex] : null;
    out.avwap = {
      ancla_fecha: anchorBar ? iso(anchorBar.t) : anchorResolved?.anchorDateIso ?? null,
      ancla_precio: av && line ? round2(av.vwap[line.anchorIndex]) : null,
      ancla_extremo: anchorResolved ? round2(anchorResolved.extremePrice) : null,
      ancla_criterio: anchorResolved?.note ?? null,
      vwap: av ? round2(av.vwap[lastIdx]) : null,
      "+1σ": av ? round2(av.upper1[lastIdx]) : null,
      "-1σ": av ? round2(av.lower1[lastIdx]) : null,
      "+2σ": av ? round2(av.upper2[lastIdx]) : null,
      "-2σ": av ? round2(av.lower2[lastIdx]) : null,
    };
  }

  if (active.has("vp")) {
    const vp = exportData.volumeProfile;
    if (vp) {
      out.volume_profile = {
        rango: {
          desde: iso(bars[vp.fromIndex]?.t),
          hasta: iso(bars[vp.toIndex]?.t),
          modo: exportData.state?.vpm === "fr" ? "fijo" : "visible",
        },
        poc: round2(vp.poc),
        vah: round2(vp.vah),
        val: round2(vp.val),
        lvn: vp.rows
          .filter((r) => r.node === "lvn")
          .map((r) => ({
            desde: round2(r.lo),
            hasta: round2(r.hi),
            precio_medio: round2((r.lo + r.hi) / 2),
            volumen: round2(r.volume),
          })),
      };
    } else {
      out.volume_profile = { rango: null, poc: null, vah: null, val: null, lvn: [] };
      avisos.push("Volume Profile sin datos suficientes en el rango seleccionado.");
    }
  }

  if (["smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep"].some((id) => active.has(id))) {
    const smc = exportData.layers?.smc;
    const smcOut = {};
    if (active.has("smc_bos")) {
      smcOut.bos_choch = (smc?.structure ?? []).slice(-8).map((e) => ({
        tipo: e.type,
        direccion: e.dir === "bull" ? "alcista" : "bajista",
        precio: round2(e.level),
        fecha: iso(bars[e.index]?.t),
      }));
    }
    if (active.has("smc_strong")) {
      const top = smc?.levels?.top;
      const bottom = smc?.levels?.bottom;
      smcOut.strong_high = top?.label === "Strong High" ? { precio: round2(top.price), fecha: iso(bars[top.index]?.t) } : null;
      smcOut.weak_low = bottom?.label === "Weak Low" ? { precio: round2(bottom.price), fecha: iso(bars[bottom.index]?.t) } : null;
      if (top && top.label !== "Strong High") smcOut.weak_high = { precio: round2(top.price), fecha: iso(bars[top.index]?.t) };
      if (bottom && bottom.label !== "Weak Low") smcOut.strong_low = { precio: round2(bottom.price), fecha: iso(bars[bottom.index]?.t) };
      if (smcOut.strong_high === null && smcOut.weak_low === null && (top || bottom)) {
        avisos.push("Estructura SMC actual alcista: los niveles trailing activos son Weak High y Strong Low (en lugar de Strong High / Weak Low).");
      }
    }
    if (active.has("smc_fvg")) {
      smcOut.fvg_sin_mitigar = (smc?.fvg ?? [])
        .filter((g) => g.mitigatedIndex === null)
        .slice(-6)
        .map((g) => ({
          desde: round2(g.bottom),
          hasta: round2(g.top),
          direccion: g.dir === "bull" ? "alcista" : "bajista",
          fecha: iso(bars[g.startIndex]?.t),
        }));
    }
    if (active.has("smc_ob")) {
      const openOb = (smc?.orderBlocks ?? []).filter((o) => o.mitigatedIndex === null);
      const recentOb = [...openOb.filter((o) => o.dir === "bull").slice(-2), ...openOb.filter((o) => o.dir === "bear").slice(-2)].sort((a, b) => a.index - b.index);
      smcOut.order_blocks = recentOb.map((o) => ({
        desde: round2(o.bottom),
        hasta: round2(o.top),
        direccion: o.dir === "bull" ? "alcista" : "bajista",
        fecha: iso(bars[o.index]?.t),
      }));
    }
    if (active.has("smc_sweep")) {
      smcOut.sweeps = (smc?.sweeps ?? []).slice(-6).map((s) => ({
        precio: round2(s.level),
        extremo: round2(s.extreme),
        fecha: iso(bars[s.index]?.t),
        lado: s.dir === "bull" ? "alcista" : "bajista",
      }));
    }
    out.smc = smcOut;
  }

  if (active.has("rsi")) {
    const divs = (c.rsi?.divergences ?? []).filter((d) => d.toIndex >= vis.fromIndex);
    out.divergencias = divs.map((d) => ({
      indicador: "RSI (14)",
      tipo: d.kind === "bullish" ? "alcista" : "bajista",
      fechas: [iso(bars[d.fromIndex]?.t), iso(bars[d.toIndex]?.t)],
      confirmada: d.confirmedIndex <= closedIdx,
    }));
  }

  out.avisos = avisos;
  return out;
}

const fmtMadrid = (ms) =>
  new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ms));

const fmtEs = (v) => (typeof v === "number" ? v.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");

export function buildManifest({ symbol, snapshot, results, outDirRelative }) {
  const byTf = {};
  for (const tfLabel of ["1M", "1W", "1D"]) {
    const tfKey = tfLabel === "1M" ? "1M" : tfLabel.toLowerCase();
    const tfResults = results.filter((r) => r.capture.timeframe === tfLabel);
    if (!tfResults.length) continue;
    const meta = snapshot.lastCandleMetaByTf[tfKey];
    const firstJson = tfResults[0].json;

    const findInd = (name) => {
      for (const r of tfResults) {
        if (r.json.indicadores?.[name]) return r.json.indicadores[name];
      }
      return null;
    };
    const findBlock = (key) => {
      for (const r of tfResults) {
        if (r.json[key]) return r.json[key];
      }
      return null;
    };

    const sma20 = findInd(INDICATOR_LABEL.sma20);
    const ema21 = findInd(INDICATOR_LABEL.ema21);
    const sma30 = findInd(INDICATOR_LABEL.sma30);
    const sma50 = findInd(INDICATOR_LABEL.sma50);
    const sma200 = findInd(INDICATOR_LABEL.sma200);
    const bmsb = findInd(INDICATOR_LABEL.bmsb);
    const bb = findInd(INDICATOR_LABEL.bb);
    const rsi = findInd(INDICATOR_LABEL.rsi);
    const ats = findInd(INDICATOR_LABEL.ats);
    const rvol = findInd(INDICATOR_LABEL.rvol);
    const cvd = findInd(INDICATOR_LABEL.cvd);
    const prem = findInd(INDICATOR_LABEL.prem);
    const tsmom = findInd(INDICATOR_LABEL.tsmom);
    const volreg = findInd(INDICATOR_LABEL.volreg);
    const tail = findInd(INDICATOR_LABEL.tail);
    const avwap = findBlock("avwap");
    const vp = findBlock("volume_profile");

    byTf[tfLabel] = {
      ultima_vela_cerrada: firstJson.ultima_vela_cerrada,
      ultima_vela: firstJson.ultima_vela,
      estado_ultima_vela: meta?.cerrada ? "cerrada" : "en_curso",
      ultimo_cierre: firstJson.precio_ultimo,
      medias: {
        sma20_bb: sma20?.valor_actual ?? bb?.valor_actual?.central_sma20 ?? null,
        ema21: ema21?.valor_actual ?? null,
        sma30: sma30?.valor_actual ?? null,
        sma50: sma50?.valor_actual ?? null,
        sma200: sma200?.valor_actual ?? null,
        banda_sma20_ema21: bmsb?.valor_actual ?? null,
      },
      rsi: rsi?.valor_actual ?? null,
      avwap: avwap
        ? {
            ancla_fecha: avwap.ancla_fecha,
            ancla_precio: avwap.ancla_precio,
            ancla_extremo: avwap.ancla_extremo,
            vwap: avwap.vwap,
            "+1σ": avwap["+1σ"],
            "-1σ": avwap["-1σ"],
            "+2σ": avwap["+2σ"],
            "-2σ": avwap["-2σ"],
          }
        : null,
      volume_profile: vp
        ? {
            rango: vp.rango,
            poc: vp.poc,
            vah: vp.vah,
            val: vp.val,
          }
        : null,
      trailing_stop: ats ? { valor: ats.valor_actual, estado: ats.estado } : null,
      rvol: rvol?.valor_actual ?? null,
      cvd: cvd?.valor_actual ?? null,
      coinbase_premium: prem?.valor_actual ?? null,
      tsmom: tsmom?.valor_actual ?? null,
      percentil_yz: volreg?.valor_actual?.percentil ?? null,
      drawdown_pct: tail?.valor_actual?.drawdown_pct ?? null,
      ulcer: tail?.valor_actual?.ulcer_index ?? null,
    };
  }

  const anclas = results
    .filter((r) => r.json.avwap)
    .map((r) => ({
      archivo: r.relativePng,
      timeframe: r.capture.timeframe,
      ancla_fecha: r.json.avwap.ancla_fecha,
      ancla_precio_hlc3: r.json.avwap.ancla_precio,
      ancla_extremo: r.json.avwap.ancla_extremo,
      criterio: r.json.avwap.ancla_criterio,
    }));

  const volumeProfiles = results
    .filter((r) => r.json.volume_profile)
    .map((r) => ({
      archivo: r.relativePng,
      timeframe: r.capture.timeframe,
      rango: r.json.volume_profile.rango,
      poc: r.json.volume_profile.poc,
      vah: r.json.volume_profile.vah,
      val: r.json.volume_profile.val,
    }));

  const manifestJson = {
    symbol,
    directorio: outDirRelative,
    generado_utc: snapshot.snapshotIsoUtc,
    generado_madrid: fmtMadrid(snapshot.snapshotTimeMs),
    snapshot_congelado: true,
    websocket_pausado: true,
    cierres_identicos_entre_tfs: snapshot.closesMatchedAcrossTfs,
    precio_ultimo_por_tf: Object.fromEntries(Object.entries(snapshot.lastCandleMetaByTf).map(([k, v]) => [k, round2(v?.c)])),
    velas_estado: Object.fromEntries(
      Object.entries(snapshot.lastCandleMetaByTf).map(([k, v]) => [
        k,
        v ? { apertura_utc: v.apertura_utc, cierre_utc: new Date(v.closeTimeMs).toISOString(), cerrada: v.cerrada, c: round2(v.c) } : null,
      ]),
    ),
    anclas,
    volume_profiles: volumeProfiles,
    archivos: results.map((r) => ({
      timeframe: r.capture.timeframe,
      png: r.relativePng,
      json: r.relativeJson,
      descripcion: r.capture.description,
      avisos: r.json.avisos,
    })),
    resumen_por_temporalidad: byTf,
  };

  const md = [];
  md.push(`# Manifiesto de capturas — ${symbol}`);
  md.push("");
  md.push(`- **Ejecución (UTC):** ${snapshot.snapshotIsoUtc}`);
  md.push(`- **Ejecución (Madrid):** ${fmtMadrid(snapshot.snapshotTimeMs)}`);
  md.push(`- **Precio del snapshot:** ${Object.entries(manifestJson.precio_ultimo_por_tf).map(([k, v]) => `${k.toUpperCase()}: ${fmtEs(v)} USD`).join(" · ")}`);
  md.push(`- **Snapshot congelado / WebSocket:** Sí (datos públicos REST congelados al inicio; WebSocket bloqueado durante toda la ejecución).`);
  md.push("");
  md.push("## Estado de la última vela por temporalidad");
  md.push("");
  md.push("| Temporalidad | Apertura UTC | Cierre UTC | Estado | Cierre |");
  md.push("|---|---|---|---|---|");
  for (const tfKey of ["1M", "1w", "1d"]) {
    const v = manifestJson.velas_estado[tfKey];
    if (!v) continue;
    md.push(`| ${tfKey.toUpperCase()} | ${v.apertura_utc} | ${v.cierre_utc} | **${v.cerrada ? "Cerrada" : "En curso"}** | ${fmtEs(v.c)} |`);
  }
  md.push("");
  md.push("## Anclas de Anchored VWAP y rangos de Volume Profile");
  md.push("");
  for (const a of anclas) {
    md.push(`- **${a.timeframe} (${a.archivo}):** Ancla \`${a.ancla_fecha}\` · Precio HLC3 inicial: **${fmtEs(a.ancla_precio_hlc3)}** · Extremo vela: **${fmtEs(a.ancla_extremo)}** (${a.criterio})`);
  }
  for (const vp of volumeProfiles) {
    md.push(`- **${vp.timeframe} VP (${vp.archivo}):** Modo \`${vp.rango?.modo}\` · \`${vp.rango?.desde}\` → \`${vp.rango?.hasta}\` · POC **${fmtEs(vp.poc)}** · VAH **${fmtEs(vp.vah)}** · VAL **${fmtEs(vp.val)}**`);
  }
  md.push("");
  md.push("## Archivos generados");
  md.push("");
  for (const r of results) {
    md.push(`- \`${r.relativePng}\` + \`${r.relativeJson}\`: ${r.capture.description}`);
  }
  md.push("");
  md.push("## Tabla resumen por temporalidad");
  md.push("");
  const tfsPresent = Object.keys(byTf);
  md.push(`| Métrica | ${tfsPresent.join(" | ")} |`);
  md.push(`|---|${tfsPresent.map(() => "---").join("|")}|`);
  const row = (label, fn) => md.push(`| ${label} | ${tfsPresent.map((t) => fn(byTf[t])).join(" | ")} |`);
  row("Último cierre (en curso/actual)", (d) => fmtEs(d.ultimo_cierre));
  row("Última vela cerrada", (d) => fmtEs(d.ultima_vela_cerrada?.c));
  row("SMA 20 (o central BB)", (d) => fmtEs(d.medias.sma20_bb));
  row("EMA 21", (d) => fmtEs(d.medias.ema21));
  row("SMA 30", (d) => fmtEs(d.medias.sma30));
  row("SMA 50", (d) => fmtEs(d.medias.sma50));
  row("SMA 200", (d) => fmtEs(d.medias.sma200));
  row("Banda SMA20/EMA21", (d) => (d.medias.banda_sma20_ema21 ? `${fmtEs(d.medias.banda_sma20_ema21.inferior)} – ${fmtEs(d.medias.banda_sma20_ema21.superior)}` : "—"));
  row("RSI (14)", (d) => fmtEs(d.rsi));
  row("AVWAP", (d) => fmtEs(d.avwap?.vwap));
  row("AVWAP ±1σ", (d) => (d.avwap ? `${fmtEs(d.avwap["-1σ"])} / ${fmtEs(d.avwap["+1σ"])}` : "—"));
  row("AVWAP ±2σ", (d) => (d.avwap ? `${fmtEs(d.avwap["-2σ"])} / ${fmtEs(d.avwap["+2σ"])}` : "—"));
  row("POC / VAH / VAL", (d) => (d.volume_profile ? `${fmtEs(d.volume_profile.poc)} / ${fmtEs(d.volume_profile.vah)} / ${fmtEs(d.volume_profile.val)}` : "—"));
  row("ATR Trailing Stop", (d) => (d.trailing_stop ? `${fmtEs(d.trailing_stop.valor)} (${d.trailing_stop.estado})` : "—"));
  row("RVOL (20)", (d) => fmtEs(d.rvol));
  row("CVD", (d) => fmtEs(d.cvd));
  row("Coinbase Premium (%)", (d) => fmtEs(d.coinbase_premium));
  row("TSMOM (z / peso)", (d) => (d.tsmom ? `z ${fmtEs(d.tsmom.trend_z)} · peso ${fmtEs(d.tsmom.peso_objetivo)}` : "—"));
  row("Percentil YZ", (d) => fmtEs(d.percentil_yz));
  row("Drawdown (%)", (d) => fmtEs(d.drawdown_pct));
  row("Ulcer Index", (d) => fmtEs(d.ulcer));
  md.push("");

  const allAvisos = [...new Set(results.flatMap((r) => r.json.avisos.map((a) => `[${r.capture.id}] ${a}`)))];
  if (allAvisos.length) {
    md.push("## Avisos y notas");
    md.push("");
    for (const a of allAvisos) md.push(`- ${a}`);
    md.push("");
  }

  return { manifestJson, manifestMd: md.join("\n") };
}
