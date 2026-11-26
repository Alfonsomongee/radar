// Deterministic context for the LLM analyses (pure). The model used to receive raw numbers without their
// meaning, so it could call a ConvRank "favorable" without knowing the entry threshold, or read MomRank 98 as
// current strength when it deliberately skips the last month. This module adds what the strategy already
// defines (glossary and thresholds, the entry selection C1-C4 computed today, the pullback setup), a few
// short-term facts, a relevance tag on headlines, and a check that every number the model quotes matches
// the fact it cites. Nothing here changes a strategy rule: it only describes them (STRATEGY §5).
import { c4, RADAR_STATE_PARAMS } from "@/lib/wealth/analyzer/radar-state";
import type { Facts, FactValue } from "./integral";

const S = RADAR_STATE_PARAMS.selection;

/** What the radar's names mean. Static text, given to the model as citable facts `ref.*`. */
export function glossaryFacts(): Facts {
  return {
    "ref.conviction": "Conviction = 55 % fundamentales + 45 % momentum y tendencia (0-100); ConvRank es su percentil entre las empresas elegibles. Los umbrales de entrada usan ConvRank, no Conviction",
    "ref.mom_rank": "MomRank = percentil del momentum 12-1 (P(t-21)/P(t-252)-1): EXCLUYE el último mes a propósito, así que puede ser muy alto justo después de una caída reciente",
    "ref.C1": `C1: ConvRank >= ${S.C1.min_conv_rank} (>= ${S.C1.min_conv_rank_defensive} en régimen DEFENSIVE) y ningún bloque sin dato`,
    "ref.C2": `C2: FundRank >= ${S.C2.min_fund_rank}`,
    "ref.C3": `C3: MomRank >= ${S.C3.min_mom_rank}`,
    "ref.C4": `C4: cierre > SMA${S.C4.sma_slow} y SMA${S.C4.sma_fast} > SMA${S.C4.sma_slow} y SMA${S.C4.sma_slow} actual > SMA${S.C4.sma_slow} de hace ${S.C4.slope_lookback_sessions} sesiones`,
    "ref.setup": "Setup de retroceso (P1-P4): la entrada exige un precio en la zona de la SMA50 (D50 entre -1,5 y +0,5 ATR) tras haber estado extendido; un precio muy por debajo de la SMA50 no es un retroceso sino una ruptura de la zona",
    "ref.X": "Salidas de una posición abierta: X1 stop, X4 resultados, X5 fundamental (FundRank < 30), X6 convicción (ConvRank < 40 dos semanas), X7 tendencia (cierre semanal bajo SMA200 dos semanas), X8 tiempo",
  };
}

type EntryInput = { conviction_rank: number | null; fund_rank: number | null; mom_rank: number | null; regime: string | null; closes: number[]; d50Atr: number | null };

const verdict = (ok: boolean | null, detail: string): string => `${ok === null ? "sin dato" : ok ? "cumple" : "no cumple"}: ${detail}`;

/** The entry selection C1-C4 and the pullback position, computed today from stored data (never a new rule). */
export function entryFacts(i: EntryInput): Facts {
  const f: Facts = {};
  const defensive = i.regime === "DEFENSIVE";
  const c1Min = defensive ? S.C1.min_conv_rank_defensive : i.regime === "NEUTRAL" || i.regime === "RISK_ON" ? S.C1.min_conv_rank : null;
  if (i.conviction_rank !== null) f["rad.entrada.C1"] = c1Min === null ? verdict(null, `ConvRank ${i.conviction_rank}; en régimen ${i.regime ?? "desconocido"} no hay umbral de entrada`) : verdict(i.conviction_rank >= c1Min, `ConvRank ${i.conviction_rank} frente a ${c1Min} (régimen ${i.regime})`);
  if (i.fund_rank !== null) f["rad.entrada.C2"] = verdict(i.fund_rank >= S.C2.min_fund_rank, `FundRank ${i.fund_rank} frente a ${S.C2.min_fund_rank}`);
  if (i.mom_rank !== null) f["rad.entrada.C3"] = verdict(i.mom_rank >= S.C3.min_mom_rank, `MomRank ${i.mom_rank} frente a ${S.C3.min_mom_rank}`);
  if (i.closes.length > 0) {
    const t = c4(i.closes.map((close) => ({ date: "", open: close, high: close, low: close, close, volume: 0 })));
    f["rad.entrada.C4"] = verdict(t, t === null ? "historia insuficiente para la SMA200" : "tendencia de largo plazo (cierre, SMA50 y pendiente de la SMA200)");
  }
  if (i.d50Atr !== null) f["rad.entrada.P1"] = verdict(i.d50Atr >= -1.5 && i.d50Atr <= 0.5, `D50 = ${i.d50Atr} ATR frente a la zona [-1,5; +0,5]${i.d50Atr < -1.5 ? " (por debajo de la zona: caída más profunda que un retroceso)" : i.d50Atr > 0.5 ? " (por encima de la zona: precio extendido)" : ""}`);
  return f;
}

/** Short-term behaviour that the 1-3 month returns hide: the last sessions, the biggest daily moves and how stale the data is. */
export function recentFacts(bars: { date: string; close: number }[], today: string): Facts {
  const f: Facts = {};
  if (bars.length < 6) return f;
  const r = (x: number) => Math.round(x * 10_000) / 10_000;
  const last = bars[bars.length - 1] as { date: string; close: number };
  const at = (n: number) => (bars[bars.length - 1 - n] as { close: number }).close;
  f["tec.ret_1d"] = r(last.close / at(1) - 1);
  f["tec.ret_5d"] = r(last.close / at(5) - 1);
  const win = bars.slice(-21);
  let worst = 0;
  let best = 0;
  let worstDate = "";
  let bestDate = "";
  for (let k = 1; k < win.length; k++) {
    const x = (win[k] as { close: number }).close / (win[k - 1] as { close: number }).close - 1;
    if (x < worst) { worst = x; worstDate = (win[k] as { date: string }).date; }
    if (x > best) { best = x; bestDate = (win[k] as { date: string }).date; }
  }
  f["tec.peor_dia_20d"] = `${r(worst)} el ${worstDate || "—"}`;
  f["tec.mejor_dia_20d"] = `${r(best)} el ${bestDate || "—"}`;
  const hi = Math.max(...win.map((b) => b.close));
  f["tec.caida_desde_max_cierre_20d"] = r(last.close / hi - 1);
  f["tec.dias_desde_ultimo_cierre"] = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last.date}T00:00:00Z`)) / 86_400_000);
  return f;
}

/** Marks a headline that does not name the company: the model must not treat it as company news. */
export function newsRelevance(headline: string, symbol: string, name: string | null): "menciona a la empresa" | "NO menciona a la empresa" {
  const h = headline.toLowerCase();
  const first = (name ?? "").toLowerCase().replace(/[.,]/g, "").split(/\s+/).find((w) => w.length > 2 && !["inc", "corp", "the", "co", "ltd", "plc", "group", "holdings"].includes(w));
  const sym = new RegExp(`(^|[^a-z])${symbol.toLowerCase().replace(/[^a-z]/g, "")}([^a-z]|$)`);
  return (first && h.includes(first)) || sym.test(h) ? "menciona a la empresa" : "NO menciona a la empresa";
}

// --- numeric check ------------------------------------------------------------------------------

const NUM = /-?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|-?\d+(?:[.,]\d+)?/g;

/** Candidate numeric readings of a text number: Spanish comma decimals and thousands separators are both tried. */
function readings(token: string): number[] {
  const t = token.replace(/\s/g, "");
  const out = new Set<number>();
  const plain = Number(t.replace(/,/g, "."));
  if (Number.isFinite(plain)) out.add(plain);
  const noThousands = Number(t.replace(/[.,](?=\d{3}(\D|$))/g, ""));
  if (Number.isFinite(noThousands)) out.add(noThousands);
  const dotThousands = Number(t.replace(/\./g, "").replace(",", "."));
  if (Number.isFinite(dotThousands)) out.add(dotThousands);
  return [...out];
}

/** Numbers a fact can legitimately be quoted as: itself, as a percentage, rounded, and in thousands/millions/billions. */
function factNumbers(v: FactValue | undefined): number[] {
  if (v === null || v === undefined || typeof v === "boolean") return [];
  const raw = typeof v === "number" ? [v] : (v.match(NUM) ?? []).flatMap(readings);
  const out: number[] = [];
  for (const x of raw) for (const k of [1, 100, 1e-3, 1e-6, 1e-9]) out.push(x * k, Math.abs(x) * k);
  return out;
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.051, 0.006 * Math.abs(b));

/**
 * Numbers in `text` that do not appear in the cited fact. Only numbers that look like measurements are checked (with decimals,
 * a % sign, or three or more digits); years, dates and small counts are ignored. Returns one message per mismatch.
 */
export function numberMismatches(text: string, source: string | string[], facts: Facts): string[] {
  const sources = (Array.isArray(source) ? source : [source]).filter((id) => facts[id] !== undefined);
  if (sources.length === 0) return [];
  const have = sources.flatMap((id) => factNumbers(facts[id]));
  const shown = sources.map((id) => `${id} (= ${String(facts[id])})`).join(" / ");
  let everywhere: number[] | null = null; // every fact, built only when the cited ones fail
  const bad: string[] = [];
  for (const m of text.matchAll(NUM)) {
    const token = m[0];
    const at = m.index ?? 0;
    const before = text[at - 1] ?? "";
    // Part of a name (SMA200, F8, C1) or a "of N" denominator (25/25, 33/100): not a quoted figure.
    if (/[\p{L}\d_/]/u.test(before)) continue;
    const after = text.slice(at + token.length).trimStart()[0];
    const measured = /[.,]\d/.test(token) || after === "%" || token.replace(/\D/g, "").length >= 3;
    if (!measured) continue;
    if (/^(19|20)\d{2}$/.test(token)) continue; // a year
    const fits = (pool: number[]) => readings(token).some((x) => pool.some((h) => near(x, h)));
    if (fits(have)) continue;
    // A real figure from another fact (e.g. SMA200 quoted next to the close) is not an invented number.
    everywhere ??= Object.values(facts).flatMap((v) => factNumbers(v));
    if (!fits(everywhere)) bad.push(`«${token}» no aparece en ${shown} ni en ningún otro dato`);
  }
  return bad;
}

/** Every evidence/factor text of a report against the fact it cites. */
export function reportMismatches(items: { text: string; source: string | string[] }[], facts: Facts): string[] {
  return items.flatMap((it) => numberMismatches(it.text, it.source, facts).map((m) => `${it.text.slice(0, 80)}…: ${m}`));
}
