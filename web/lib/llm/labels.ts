// Plain-language names for the engine rules and for the ids of the facts an explanation cites. The model gets the
// glossary as citable facts (`ref.regla.*`, `ref.libre.escala`) so it can describe a rule without writing its internal
// id; the web uses `sourceLabel` so the reader sees «Ruptura del stop dinámico» instead of «regla:ruptura.chandelier_break».
// Pure: no network, no disk, no clock. Descriptions say what a rule measures; the numbers stay in the rule facts and PARAMS.
import { PARAMS } from "@/lib/wealth/analyzer/params";
import type { RuleLine } from "./explain";
import type { Facts } from "./integral";

export const RULE_GLOSSARY: Record<string, { name: string; plain: string }> = {
  "extension.rsi_weekly": { name: "RSI semanal", plain: "mide en una escala de 0 a 100 si el precio ha subido demasiado deprisa en las últimas semanas; más alto, más recalentado" },
  "extension.d50_atr": { name: "distancia a la media de 50 días (72 en cripto)", plain: "cuánto se ha alejado el precio de su media de las últimas 50 sesiones (72 días en cripto), medido en rangos diarios típicos (ATR); muy por encima significa estirado" },
  "extension.dist_sma200_pct": { name: "distancia a la media de 200 días (290 en cripto)", plain: "cuánto por encima de su media de 200 sesiones (290 días en cripto) cotiza el precio, en porcentaje" },
  "extension.consecutive_up_weeks": { name: "semanas seguidas al alza", plain: "cuántas semanas consecutivas lleva cerrando por encima de la anterior" },
  "agotamiento.rsi_divergence_weekly": { name: "divergencia del RSI", plain: "el precio marca un máximo nuevo pero el RSI semanal es más bajo que en el máximo anterior: la subida pierde fuerza" },
  "agotamiento.volume_climax": { name: "clímax de volumen", plain: "una semana con un volumen al menos doble de lo normal, cierre en la parte baja de su rango y máximo de 26 semanas" },
  "agotamiento.distribution_days": { name: "días de distribución", plain: "sesiones recientes (las últimas 25; 36 días en cripto, reescalados a 25) en las que el precio cae con más volumen que el día anterior; señal de que se está vendiendo con ganas" },
  "agotamiento.obv_divergence": { name: "divergencia del volumen (OBV)", plain: "el precio marca un máximo pero el flujo acumulado de volumen no lo confirma" },
  "ruptura.chandelier_break": { name: "ruptura del stop dinámico (Chandelier)", plain: "el cierre cae por debajo del máximo reciente (de las últimas 22 sesiones, 32 días en cripto) menos tres rangos diarios típicos: un retroceso mayor de lo normal desde máximos" },
  "ruptura.weekly_close_below_sma50": { name: "cierre semanal bajo la media de 50 días (72 en cripto)", plain: "el último cierre semanal queda por debajo de la media de las últimas 50 sesiones (72 días en cripto)" },
  "ruptura.weekly_close_below_sma200": { name: "cierre semanal bajo la media de 200 días (290 en cripto)", plain: "el último cierre semanal queda por debajo de la media de las últimas 200 sesiones (290 días en cripto); es la señal de ruptura de tendencia larga" },
  "fundamentales.fund_rank": { name: "calidad fundamental (FundRank)", plain: "posición de la empresa en calidad financiera frente al resto del S&P 500; más baja, peor" },
  "fundamentales.conv_rank": { name: "convicción del radar (ConvRank)", plain: "puntuación combinada de fundamentales y momentum frente al resto del S&P 500; más baja, menos atractiva" },
  "fundamentales.x5_triggered": { name: "salida por fundamentales (X5)", plain: "el radar ya ha marcado la salida por deterioro de los fundamentales" },
  "fundamentales.earnings_within_sessions": { name: "resultados inminentes", plain: "la empresa presenta resultados en los próximos días de mercado" },
  "fundamentales.radar_entry_rules_failed": { name: "fuera de las reglas de entrada del radar", plain: "hoy la empresa ya no cumpliría las reglas con las que el radar la eligió" },
  "sentimiento.vix": { name: "VIX", plain: "índice de volatilidad, el «miedo» del mercado; más alto, más nerviosismo" },
  "sentimiento.vix_vix3m": { name: "VIX frente al VIX a 3 meses", plain: "compara el miedo a corto plazo con el de tres meses; si el corto supera al largo, la tensión es inmediata" },
  "sentimiento.breadth200": { name: "amplitud del mercado", plain: "proporción de empresas del S&P 500 que cotizan sobre su media de 200 días; más baja, mercado más débil" },
};

/** One citable plain-language line per rule shown (also those without data), as `ref.regla.<component>.<rule>`. */
export function ruleGlossaryFacts(rules: RuleLine[]): Facts {
  const f: Facts = {};
  for (const r of rules) {
    const g = RULE_GLOSSARY[`${r.component}.${r.rule}`];
    if (g) f[`ref.regla.${r.component}.${r.rule}`] = `${g.name}: ${g.plain}`;
  }
  return f;
}

/** How to read the LIBRE score: what it measures and where each verdict starts (numbers from PARAMS). */
export function libreScaleFact(): Facts {
  const t = PARAMS.libre.thresholds;
  return {
    "ref.libre.escala": `La puntuación va de 0 a 100 y mide el riesgo de techo (cuánto se ha agotado o roto una subida); no dice si el activo es bueno ni cuánto va a ganar. Menos de ${t.vigilar_min}: MANTENER. De ${t.vigilar_min} a ${t.reducir_min}: VIGILAR. De ${t.reducir_min} a ${t.vender_min}: REDUCIR. ${t.vender_min} o más: VENDER, pero solo si además hay una ruptura de al menos ${t.vender_requires_ruptura_points} puntos; si no, se queda en REDUCIR`,
  };
}

/** How to read the verdicts of an index fund (ANALYZER §2): numbers from PARAMS, text in plain words. */
export function nucleoGlossaryFacts(): Facts {
  const n = PARAMS.nucleo;
  return {
    "ref.nucleo.veredictos": `Un fondo indexado no se vende porque el gráfico se vea mal: el motor nunca emite VENDER para estos fondos. Compara el peso de cada fondo en el núcleo con el objetivo que tú fijaste. MANTENER: el peso está dentro de la banda. APORTAR_AQUI: el peso está más de ${n.band_underweight_pp} puntos por debajo del objetivo; el más infraponderado es el destino de la próxima aportación. REVISAR: el peso supera el objetivo en más de ${n.band_overweight_pp} puntos (se deja de aportar a ese fondo y se revisa el objetivo, no se vende), o el valor liquidativo tiene más de ${n.nav_stale_days} días, o el coste tiene un origen pendiente, o falta el objetivo`,
  };
}

const FAMILY: [string, string][] = [
  ["pos.", "Tu posición"],
  ["tend.", "Tendencia del precio"],
  ["tec.", "Dato técnico"],
  ["met.", "Métrica de contexto"],
  ["rad.", "Estado en el radar"],
  ["esc.", "Escenario calculado por el motor"],
  ["ref.", "Definición"],
  ["news.", "Noticia"],
  ["edgar.", "Informe EDGAR"],
];

/** Reader-facing label of a fact id; the raw id stays available as a tooltip. Never throws. */
export function sourceLabel(id: string): string {
  if (id.startsWith("regla:")) {
    const g = RULE_GLOSSARY[id.slice("regla:".length)];
    return g ? g.name.charAt(0).toUpperCase() + g.name.slice(1) : "Regla del motor";
  }
  return FAMILY.find(([p]) => id.startsWith(p))?.[1] ?? "Dato";
}
