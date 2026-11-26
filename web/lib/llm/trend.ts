// Trend context for the explanation of LIBRE positions (BTC, ETH, shares outside the radar). The engine's LIBRE score
// measures top risk (exhaustion and confirmed weekly breaks), not trend, so it can say MANTENER while the price is
// already below its long average. These facts describe the trend so the explanation can show both readings side by side.
// They are context only: they never change the verdict, add no rule and no threshold (the windows are the ones the
// analyzer already uses: 200 sessions, 290 days for crypto, 12 months). Pure: no network, no disk, no clock.
//
// Sources of the glossary. READ IN FULL (2026-11-18): Moskowitz, Ooi & Pedersen 2012 (JFE 104); Daniel & Moskowitz 2016
// (NBER w20439 working paper); Liu & Tsyvinski (NBER w24877, Aug 2018 working paper; published RFS 34(6) 2021);
// Hurst, Ooi & Pedersen (AQR white paper, 1880-2013); Zhu & Zhou 2009 (JFE 92); Neely, Rapach, Tu & Zhou 2014 (Mgmt Sci);
// Sullivan, Timmermann & White 1999 (J Finance 54). ABSTRACT ONLY (full text not reachable: SSRN 403, MIT 429, publisher
// 403): Kaminski & Lo 2014, Detzel et al. 2021, Zarattini, Pagani & Barbon 2025, and the Arefev SSRN preprint. Claims about
// those four go no further than what their abstracts say. Working-paper numbers may differ from the published versions.
import { equivalentWindow } from "@/lib/wealth/analyzer/libre";
import { sma } from "@/lib/indicators";
import type { Facts } from "./integral";

export type TrendBar = { date: string; close: number };

const r4 = (x: number) => Math.round(x * 10_000) / 10_000;
const pct = (x: number) => `${Math.round(x * 10_000) / 100} %`;

/** Descriptive trend facts `tend.*` from daily closes (ascending). Only what the history allows: no invented values. */
export function trendFacts(bars: TrendBar[], crypto: boolean): Facts {
  const n = equivalentWindow(200, crypto); // 200 sessions, 290 days for crypto (ANALYZER §4.3)
  if (bars.length < n) return {};
  const closes = bars.map((b) => b.close);
  const avg = sma(closes, n);
  const last = closes.length - 1;
  const mean = avg[last];
  const close = closes[last];
  if (mean === null || mean === undefined || close === undefined || mean === 0) return {};
  const dist = close / mean - 1;

  const ret = (sessions: number): number | null => {
    const past = closes[last - equivalentWindow(sessions, crypto)];
    return past !== undefined && past !== 0 ? close / past - 1 : null;
  };
  const ret12 = ret(252); // 252 sessions, 365 days for crypto

  const k = equivalentWindow(21, crypto);
  const before = avg[last - k];
  const slope = before !== null && before !== undefined && before !== 0 ? mean / before - 1 : null;

  // The sign of the past return over 1, 3 and 12 months: the three look-backs Hurst, Ooi & Pedersen combine in their
  // century-long study. Descriptive only: it is not their strategy and it does not feed the verdict.
  const ret1 = ret(21);
  const ret3 = ret(63);
  const horizons: [string, number | null][] = [["1 mes", ret1], ["3 meses", ret3], ["12 meses", ret12]];
  // Fall from the highest close of the last 12 months (252 sessions, 365 days for crypto).
  const yearBars = equivalentWindow(252, crypto);
  const topClose = last >= yearBars ? Math.max(...closes.slice(last - yearBars)) : null;
  const fromTop = topClose !== null && topClose !== 0 ? close / topClose - 1 : null;
  const known = horizons.filter((h): h is [string, number] => h[1] !== null);
  const positive = known.filter(([, v]) => v > 0).length;
  const signals = known.length === 0 ? null : `${positive} de ${known.length} positivas: ${known.map(([name, v]) => `${name} ${v > 0 ? "positivo" : "negativo"}`).join(", ")}`;

  const where = `precio ${dist >= 0 ? "por encima" : "por debajo"} de su media de ${n} días (${pct(dist)})`;
  let estado: string;
  if (ret12 === null) estado = `sin rendimiento a 12 meses (historia insuficiente); ${where}`;
  else if (dist >= 0 && ret12 > 0) estado = `alcista: ${where}; rendimiento a 12 meses ${pct(ret12)}`;
  else if (dist < 0 && ret12 < 0) estado = `bajista: ${where}; rendimiento a 12 meses ${pct(ret12)}`;
  else if (dist < 0) estado = `mixta, el precio ha caído bajo su media aunque el año sigue en positivo: ${where}; rendimiento a 12 meses ${pct(ret12)}`;
  else estado = `mixta, el precio está sobre su media pero el año sigue en negativo: ${where}; rendimiento a 12 meses ${pct(ret12)}`;

  return {
    "tend.ventana_media_dias": n,
    "tend.media_larga": r4(mean),
    "tend.dist_media_larga": r4(dist),
    "tend.cambio_media_larga": slope === null ? null : r4(slope),
    "tend.rend_1m": ret1 === null ? null : r4(ret1),
    "tend.rend_3m": ret3 === null ? null : r4(ret3),
    "tend.rend_12m": ret12 === null ? null : r4(ret12),
    "tend.caida_desde_maximo_12m": fromTop === null ? null : r4(fromTop),
    "tend.senales_positivas": signals,
    "tend.estado": estado,
  };
}

/**
 * Crypto trades every day, so the engine measures it with calendar-equivalent windows (72 / 290 / 32 days instead of 50 / 200 / 22
 * sessions, ANALYZER §4.3). The generic technical facts count plain bars (200 bars = 200 days) and carry stock labels («1m» = 21
 * bars, «52w» = 252 bars), which for crypto contradict both the engine and the `tend.*` facts: the explanation quoted «10,1 % under
 * the 200-day average» next to «8,75 % under the 290-day average». For crypto those facts are dropped; `tend.*` replaces them.
 */
const SESSION_WINDOW_FACTS = [
  "tec.ret_1m", "tec.ret_3m", "tec.ret_6m", "tec.ret_12m", "tec.sma50", "tec.sma200", "tec.dist_sma50", "tec.dist_sma200",
  "tec.d50_atr", "tec.chandelier_22_3", "tec.high_52w", "tec.low_52w", "tec.below_high_52w", "tec.above_low_52w",
];
export function dropSessionWindowFacts(f: Facts): Facts {
  const out: Facts = { ...f };
  for (const k of SESSION_WINDOW_FACTS) delete out[k];
  return out;
}

/**
 * What the research says, for the model to cite (`ref.*`): historical averages as the papers state them, with their limits.
 * The crypto-specific lines only go to crypto positions; the doubts and the rebound caution go to every LIBRE position.
 */
export function trendGlossaryFacts(crypto = false): Facts {
  const f: Facts = {
    "ref.tendencia":
      "Tendencia = precio frente a su media móvil larga y rendimiento de los últimos 12 meses. Qué dice la investigación (promedios históricos de carteras diversificadas, no garantías para este activo): " +
      "Moskowitz, Ooi y Pedersen (2012), con 58 futuros de índices bursátiles, divisas, materias primas y bonos entre 1985 y 2009, tomaron posición según el signo del rendimiento de los 12 meses anteriores, ajustando por volatilidad: dio rentabilidad positiva en los 58 contratos (52 distintos de cero con un 5 % de significación). La tendencia se mantiene hasta cerca de un año y después se revierte en parte, y la estrategia sufrió pérdidas fuertes cuando una crisis terminó y los mercados giraron (marzo a mayo de 2009). " +
      "Hurst, Ooi y Pedersen (versión AQR, 1880-2013) combinan señales de 1, 3 y 12 meses en 67 mercados simulados: Sharpe neto de costes y comisiones de 0,77, con una caída máxima del 26,3 % que tardó 45 meses, desde el máximo, en recuperarse; los propios autores advierten de que antes de los futuros las series son simuladas y no afirman que fuera operable en el siglo XIX. " +
      "Zhu y Zhou (2009) muestran que una regla de media móvil aporta valor cuando los rendimientos son predecibles (con un paseo aleatorio no lo hace), y Neely y coautores (2014) encuentran que reglas de media móvil, momentum y volumen predicen la prima de riesgo mensual del S&P 500 entre 1960 y 2008 tan bien como variables macroeconómicas o mejor, sobre todo cerca de los máximos del ciclo económico",
    "ref.tendencia_dudas":
      "Dudas sobre las reglas técnicas: Sullivan, Timmermann y White (1999) probaron 7.846 reglas en el Dow Jones entre 1897 y 1996. En 1897-1986 algunas ganaban al benchmark incluso corrigiendo el sesgo de haber probado muchas reglas, pero en 1987-1996 no hubo evidencia de valor económico. Moraleja: que una regla funcione en una muestra no garantiza que siga funcionando, y cuantas más reglas se prueban más fácil es encontrar alguna por azar",
    "ref.motor_vs_tendencia":
      "La puntuación LIBRE del motor mide riesgo de techo (agotamiento y rupturas confirmadas con el cierre semanal), no la tendencia. " +
      "Por eso el motor puede decir MANTENER con el precio ya por debajo de su media larga diaria, o dar una puntuación alta con el precio todavía en tendencia alcista: son dos lecturas distintas y pueden darse a la vez",
    "ref.stops":
      "Stops y rupturas: Kaminski y Lo (2014) muestran que un stop solo reduce pérdidas si el precio tiene inercia (momentum o cambios de régimen); si el precio fuera un paseo aleatorio, un stop solo saca de activos con rentabilidad esperada positiva. Su análisis mide rentabilidad y no ajusta por riesgo",
    "ref.rebotes":
      "Caídas fuertes: Daniel y Moskowitz (2016), con acciones de EE. UU. entre 1927 y 2013, encuentran que 14 de las 15 peores rentabilidades mensuales de la estrategia de momentum (comprar ganadoras y vender perdedoras) llegaron cuando el mercado llevaba dos años en pérdidas y todas en meses de subida del mercado; entre marzo y mayo de 2009 las perdedoras subieron un 163 %. Esas pérdidas se acumulan durante meses y no son un salto de un día. " +
      "No es un estudio de un solo activo: solo recuerda que tras una caída fuerte ni un RSI bajo ni la caída acumulada permiten deducir que el rebote vaya a llegar o que la caída vaya a seguir",
  };
  if (crypto) {
    f["ref.tendencia_cripto"] =
      "Tendencia en cripto: Liu y Tsyvinski (documento de trabajo del NBER de 2018; publicado en 2021) encuentran momentum de serie temporal a escala de días y semanas (de 1 a 4 semanas) en Bitcoin (desde 2011), Ripple (desde 2013) y Ethereum (desde 2015, con un efecto menos significativo que en Bitcoin y Ripple); no es evidencia a 12 meses. " +
      "Detzel y coautores (2021) afirman en su resumen que el cociente entre el precio y su media móvil predice el rendimiento diario de Bitcoin, también fuera de muestra. " +
      "En sentido contrario, un preprint reciente de SSRN (Arefev, sin revisión por pares) señala que el efecto de momentum en cripto entre 2016 y 2023 no se distingue de cero y que es negativo tras julio de 2020. La historia de la cripto es corta y la evidencia, mixta";
  }
  return f;
}
