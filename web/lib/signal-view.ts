// How a signal reads on a card (pure): plain-language rules, why a shadow was blocked, the levels
// relative to the last close and a small SVG path. It only describes what the pipeline recorded.

/** Selection and setup rules (STRATEGY §5.1–5.2). */
export const ENTRY_LABEL: Record<string, string> = {
  C1: "Convicción alta (ConvRank ≥ 80; ≥ 90 en régimen defensivo)",
  C2: "Fundamentales suficientes (FundRank ≥ 50)",
  C3: "Momentum suficiente (MomRank ≥ 50)",
  C4: "Tendencia alcista (precio y SMA50 sobre una SMA200 que sube)",
  P1: "Precio en la zona de la SMA50 (D50 entre −1,5 y +0,5)",
  P2: "Venía extendido (máx. D50 de 20 sesiones ≥ +1,5)",
  P3: "Enfriado sin colapso (mín. RSI de 5 sesiones entre 35 y 50)",
  P4: "Volumen decreciente (V5 ≤ 0,9 · V50)",
};

/** Why a signal is a shadow (vetoes V1–V6, portfolio limits M5–M9, regime). */
export const BLOCK_LABEL: Record<string, string> = {
  V1: "resultados en las próximas 10 sesiones",
  V2: "stop demasiado lejos (R > 3 ATR o > 10 % del precio)",
  V3: "hueco bajista reciente: revisar la noticia",
  V4: "bandera de calidad de datos",
  V5: "ya hay posición u orden del mismo valor",
  V6: "venta con pérdidas del mismo valor hace menos de dos meses",
  M5: "máximo de posiciones o exposición del régimen",
  M6: "máximo por sector (3 posiciones o 30 %)",
  M7: "riesgo abierto total por encima del 8 %",
  M8: "muy correlacionada con otra posición o señal",
  M9: "máximo de entradas nuevas de la semana",
  REGIME: "el régimen no permite entradas",
};

export function blockText(code: string | null): string | null {
  if (!code) return null;
  return BLOCK_LABEL[code] ?? BLOCK_LABEL[code.toUpperCase()] ?? code;
}

type Cond = { passed: boolean | null; value?: number | null; detail?: string | null };

/** Rules of one signal in a fixed order: selection, setup, then eligibility. */
export function entryRules(conditions: Record<string, Cond> | null): { key: string; passed: boolean | null; label: string }[] {
  const order = ["C1", "C2", "C3", "C4", "P1", "P2", "P3", "P4"];
  return order.filter((k) => conditions?.[k]).map((k) => ({ key: k, passed: conditions?.[k]?.passed ?? null, label: ENTRY_LABEL[k] ?? k }));
}

export type Levels = {
  toTrigger: number | null; // trigger / last close − 1
  riskPct: number | null; // R / trigger
  riskAtr: number | null; // R / ATR14
  stopPct: number | null; // stop / trigger − 1
};

export function levels(s: { trigger_price: number; stop0: number; r_usd: number; atr: number | null }, last: number | null): Levels {
  const t = s.trigger_price;
  return {
    toTrigger: last && last > 0 ? t / last - 1 : null,
    riskPct: t > 0 ? s.r_usd / t : null,
    riskAtr: s.atr && s.atr > 0 ? s.r_usd / s.atr : null,
    stopPct: t > 0 ? s.stop0 / t - 1 : null,
  };
}

/** Polyline of closes plus the y of each level, in a w×h box that fits all of them. */
export function sparkGeometry(closes: number[], marks: number[], w: number, h: number, pad = 4): { path: string; y: (v: number) => number } | null {
  if (closes.length < 2) return null;
  const all = [...closes, ...marks.filter((m) => Number.isFinite(m))];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const span = hi - lo || 1;
  const y = (v: number) => pad + (h - 2 * pad) * (1 - (v - lo) / span);
  const step = w / (closes.length - 1);
  const path = closes.map((c, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${y(c).toFixed(1)}`).join("");
  return { path, y };
}
