import type { Computed } from "./compute";
import { divergencesUpTo, rvolLevel } from "./indicators";
import type { Bar } from "./types";

// Short text readings of the active indicators at one bar (legend of the chart). Pure; Spanish UI text.

export type Readout = { id: string; label: string; value: string; tone: "up" | "down" | "warn" | "muted"; /** Discreet explanation shown as a tooltip. */ hint?: string };

export const CVD_ESTIMATE_HINT = "Aproximación heurística intravela sobre barras de tiempo (no es order flow L2). Para liquidez y flujo en renta variable, mira Volumen anormal + Amihud.";

const f = (x: number, d = 2) => x.toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (x: number, d = 2) => `${x > 0 ? "+" : ""}${f(x, d)}`;
const compact = (x: number) => (Math.abs(x) >= 1e9 ? `${f(x / 1e9)} G` : Math.abs(x) >= 1e6 ? `${f(x / 1e6)} M` : Math.abs(x) >= 1e3 ? `${f(x / 1e3)} k` : f(x, 0));
const at = (s: (number | null)[] | undefined, i: number): number | null => (s && typeof s[i] === "number" ? (s[i] as number) : null);

const DIV_LABEL = { REG_BULL: "alcista", REG_BEAR: "bajista", HID_BULL: "oculta alcista", HID_BEAR: "oculta bajista" } as const;

/** Readings at bar `idx` of `view` (the last bar when hovering nothing). Indicators that are off, or still warming up at that bar, are left out. */
export function buildReadouts(view: Bar[], c: Computed, idx: number, ctx: { benchLabel?: string } = {}): Readout[] {
  const out: Readout[] = [];
  const last = idx === view.length - 1;
  const bar = view[idx];
  for (const l of c.ribbon?.lines ?? []) {
    const v = at(l.values, idx);
    if (v !== null) out.push({ id: l.id, label: l.label, value: `${f(v)} ${l.slope[idx] === "up" ? "▲" : l.slope[idx] === "down" ? "▼" : "•"}`, tone: l.slope[idx] === "up" ? "up" : l.slope[idx] === "down" ? "down" : "muted" });
  }
  const bw = at(c.bb?.bandwidthPct, idx);
  if (bw !== null) {
    const r = c.bb?.reading;
    out.push({ id: "bb", label: "Bandwidth", value: `${f(bw)} %${last && r ? ` · ${r.state}${r.percentile === null ? "" : ` (p${Math.round(r.percentile)})`}` : ""}`, tone: last && r?.state === "compresión" ? "warn" : "muted" });
  }
  const lrb = at(c.lrb?.mid, idx);
  if (lrb !== null && c.lrb?.r2 != null) out.push({ id: "lrb", label: "Regresión log (descriptiva)", value: `R² ${f(c.lrb.r2)}`, tone: "muted" });
  const gc = c.gc?.dir[idx];
  if (gc) out.push({ id: "gc", label: "Gaussian", value: gc === "up" ? "alcista ▲" : "bajista ▼", tone: gc === "up" ? "up" : "down" });
  const stop = at(c.ats?.stop, idx);
  if (stop !== null && bar) out.push({ id: "ats", label: "Stop ATR", value: `${f(stop)} (${signed(((stop - bar.c) / bar.c) * 100, 1)} %)`, tone: c.ats?.dir[idx] === "up" ? "up" : "down" });
  const rv = at(c.rvol, idx);
  if (rv !== null) {
    const lvl = rvolLevel(rv);
    out.push({ id: "rvol", label: "RVOL", value: `${f(rv)}×${lvl && lvl !== "normal" ? ` · ${lvl}` : ""}`, tone: lvl === "clímax" ? "down" : lvl === "alto" ? "warn" : "muted" });
  }
  const cv = at(c.cvd?.values, idx);
  if (cv !== null) out.push({ id: "cvd", label: c.cvd?.estimated ? "CVD (Est.)" : "CVD", value: compact(cv), tone: cv >= 0 ? "up" : "down", ...(c.cvd?.estimated ? { hint: CVD_ESTIMATE_HINT } : {}) });
  const rs = at(c.rs, idx);
  if (rs !== null) out.push({ id: "rs", label: `RS Mansfield${ctx.benchLabel ? ` vs ${ctx.benchLabel}` : ""}`, value: signed(rs, 1), tone: rs >= 0 ? "up" : "down" });
  const pr = at(c.prem, idx);
  if (pr !== null) out.push({ id: "prem", label: "Premium Coinbase (USD vs USDT)", value: `${signed(pr, 3)} %`, tone: pr >= 0 ? "up" : "down" });
  const sq = at(c.sqz?.val, idx);
  if (sq !== null) out.push({ id: "sqz", label: "Squeeze", value: `${c.sqz?.state[idx] === "on" ? "comprimido · " : ""}mom ${signed(sq)}`, tone: c.sqz?.state[idx] === "on" ? "warn" : sq >= 0 ? "up" : "down" });
  const w1 = at(c.wt?.wt1, idx);
  const w2 = at(c.wt?.wt2, idx);
  if (w1 !== null && w2 !== null) out.push({ id: "wt", label: "WaveTrend", value: `${f(w1, 1)} / ${f(w2, 1)}`, tone: w1 >= w2 ? "up" : "down" });
  const cb = c.cipb;
  const c1 = at(cb?.wt1, idx);
  const c2 = at(cb?.wt2, idx);
  if (cb && c1 !== null && c2 !== null) {
    const recent = divergencesUpTo(cb.divergences, idx)
      .filter((d) => idx - d.p2Index <= 30)
      .at(-1);
    const flow = at(cb.mfi, idx);
    const cross = cb.bullCross[idx] ? " · cruce ▲" : cb.bearCross[idx] ? " · cruce ▼" : "";
    out.push({
      id: "cipb",
      label: "Cipher B",
      value: `WT ${f(c1, 1)} / ${f(c2, 1)}${flow === null ? "" : ` · MF ${f(flow, 1)}`}${cross}${recent ? ` · div. ${DIV_LABEL[recent.type]}` : ""}`,
      tone: recent ? "warn" : c1 >= c2 ? "up" : "down",
      hint: "Compuesto heurístico visual, independiente del motor cuantitativo. Las divergencias aparecen 3 barras después de su segundo pivote y no se repintan.",
    });
  }
  const r = at(c.rsi?.rsi, idx);
  if (r !== null) {
    const divs = (c.rsi?.divergences ?? []).filter((d) => d.confirmedIndex <= idx && idx - d.toIndex <= 30);
    out.push({ id: "rsi", label: "RSI 14", value: `${f(r, 1)}${divs.length ? ` · div. ${divs[divs.length - 1]?.kind === "bullish" ? "alcista" : "bajista"}` : ""}`, tone: divs.length ? "warn" : r >= 70 ? "down" : r <= 30 ? "up" : "muted" });
  }
  const a = at(c.atr?.abs, idx);
  if (a !== null) out.push({ id: "atr", label: "ATR 14", value: `${f(a)} · ${f(at(c.atr?.pct, idx) ?? 0, 2)} %`, tone: "muted" });
  out.push(...quantReadouts(c, idx, !!bar, ctx));
  return out;
}

/** Readings of the quantitative indicators of block C. */
function quantReadouts(c: Computed, idx: number, hasBar: boolean, ctx: { benchLabel?: string }): Readout[] {
  const out: Readout[] = [];
  const dn = c.donch;
  const gh = at(dn?.gh, idx);
  if (dn && gh !== null) {
    const bo = dn.breakout[idx];
    out.push({ id: "donch", label: `Donchian ${dn.n}`, value: `GH ${f(gh)}${bo === 1 ? " · ruptura ▲" : bo === -1 ? " · ruptura ▼" : ""}`, tone: bo === 1 ? "up" : bo === -1 ? "down" : "muted", hint: "GH = cierre / máximo de las últimas N barras (1 = en máximos)" });
  }
  const vr = c.volreg;
  const vv = at(vr?.values, idx);
  if (vr && vv !== null) {
    const p = at(vr.pct, idx);
    out.push({ id: "volreg", label: `Vol ${vr.estimator}`, value: `${f(vv * 100, 1)} %${p === null ? "" : ` · p${Math.round(p)}`}`, tone: p !== null && p >= 80 ? "warn" : "muted", hint: vr.estimator === "YZ" ? `Yang-Zhang (${vr.n}), anualizada` : `Garman-Klass (${vr.n}), anualizada; ignora el hueco overnight` });
  }
  const ov = c.ovid;
  const onS = at(ov?.onSum, idx);
  const idS = at(ov?.idSum, idx);
  if (ov && onS !== null && idS !== null) out.push({ id: "ovid", label: "Overnight / intradía (21)", value: `${signed(onS * 100, 1)} % / ${signed(idS * 100, 1)} % · tug ${f((at(ov.tug, idx) ?? 0) * 100, 0)} %${at(ov.tugZ, idx) === null ? "" : ` (z ${signed(at(ov.tugZ, idx) as number, 1)})`}${ov.gapFadeExtreme[idx] ? " · gap-fade extremo" : ""}`, tone: ov.gapFadeExtreme[idx] ? "warn" : "muted", hint: "Suma de 21 sesiones. Tug = % de sesiones con overnight e intradía de signo contrario (z frente a 63 barras; 26 en 1W). Gap-fade extremo: z ≥ 2,5 o ≥ 45 % de sesiones" });
  const ad = c.advol;
  const eta = at(ad?.eta, idx);
  const z = at(ad?.illiqZ, idx);
  if (ad && (eta !== null || z !== null)) {
    const alert = ad.highTurnoverAlert[idx] === true;
    out.push({ id: "advol", label: "Vol. anormal / Amihud", value: `${eta === null ? "—" : `η ${signed(eta, 2)}`} · ILLIQ z ${z === null ? "—" : signed(z, 1)}${alert ? " · rotación alta" : ""}`, tone: alert ? "warn" : "muted", hint: "η > 0,7 o percentil de volumen ≥ 80: régimen de rotación alta (la reversión a corto plazo suele volverse momento)" });
  }
  const ar = at(c.arm?.bps, idx);
  if (ar !== null) {
    const p = at(c.arm?.pct, idx);
    const az = at(c.arm?.arSpreadZ, idx);
    out.push({ id: "arm", label: "Spread AR", value: `${f(ar, 1)} pb${p === null ? "" : ` · p${Math.round(p)}`}${az === null ? "" : ` · z ${signed(az, 1)}`}`, tone: (p !== null && p >= 80) || (az !== null && az >= 2.5) ? "warn" : "muted", hint: "Abdi-Ranaldo consistente: termómetro relativo de tensión de liquidez. z = desviación frente a las últimas 63 barras (26 en 1W)" });
  }
  const tz = at(c.tsmom?.trendZ, idx);
  if (c.tsmom && tz !== null) {
    const w = at(c.tsmom.targetWeight, idx);
    const crypto = c.tsmom.cls === "CRYPTO";
    out.push({
      id: "tsmom",
      label: `TSMOM ${c.tsmom.tf === "1w" ? "1W" : "1D"}`,
      value: `z ${signed(tz, 1)}${w === null ? "" : ` · peso ${crypto ? signed(w, 2) : f(w, 2)}`}`,
      tone: tz >= 0 ? "up" : "down",
      hint: `Peso descriptivo con σ objetivo ${f(c.tsmom.params.targetVol * 100, 0)} %, ${crypto ? "acotado a [−2, 2]" : "long-only en [0, 1] (sin apalancamiento)"}: no es una orden`,
    });
  }
  const ext = at(c.shext?.extZ, idx);
  if (c.shext && ext !== null) {
    out.push({ id: "shext", label: `Extensión ${c.shext.k} barras`, value: `z ${signed(ext, 2)} · ${signed((at(c.shext.kBarLogReturn, idx) ?? 0) * 100, 1)} %${ext >= 1.25 ? " · retroceso" : ext <= -2 ? " · sobreextendido" : ""}`, tone: ext >= 1.25 ? "up" : ext <= -2 ? "warn" : "muted", hint: `−R / (σ rezagada √k): positivo = retroceso, negativo = sobreextensión alcista. σ de ${c.shext.w} barras que terminan ${c.shext.k} barras atrás, sin solape` });
  }
  const br = c.bres;
  const beta = at(br?.beta, idx);
  if (br && beta !== null) {
    const iv = at(br.ivolRegAnn, idx);
    const ratio = at(br.ivolRatio, idx);
    const rm = at(br.resMomZ, idx);
    out.push({
      id: "bres",
      label: `Beta${ctx.benchLabel ? ` vs ${ctx.benchLabel}` : ""}`,
      value: `${f(beta, 2)}${iv === null ? "" : ` · IVOL ${f(iv * 100, 0)} %`}${ratio === null ? "" : ` (×${f(ratio, 2)})`}${rm === null ? "" : ` · mom. res. z ${signed(rm, 2)}`}`,
      tone: ratio !== null && ratio >= 1.8 ? "warn" : rm !== null && rm < 0 ? "down" : rm !== null && rm > 0 ? "up" : "muted",
      hint: `OLS de ${br.params.betaWindowW} barras. IVOL = desviación de los residuos anualizada; el factor entre paréntesis compara la IVOL de ${br.params.shortIvolWindow} barras con la de la ventana larga. Momento residual: ${br.params.residualWindowL} barras, saltando ${br.params.skipBars}`,
    });
  }
  const mx = at(c.tail?.maxReturnMean, idx);
  if (c.tail && mx !== null) {
    const pct = at(c.tail.maxReturnPct, idx);
    const dd = at(c.tail.drawdownFromPeak, idx);
    const ui = at(c.tail.ulcerIndex, idx);
    const cr = c.tail.bearReboundPrecondition[idx] === true;
    out.push({
      id: "tail",
      label: "Tail risk",
      value: `MAX ${f(mx * 100, 1)} %${pct === null ? "" : ` · p${Math.round(pct * 100)}`}${dd === null ? "" : ` · DD ${signed(dd * 100, 1)} %`}${ui === null ? "" : ` · UI ${f(ui, 1)}`}${cr ? " · rebote tras caída" : ""}`,
      tone: cr || (pct !== null && pct >= 0.9) ? "warn" : "muted",
      hint: "MAX: media de los mayores retornos de la ventana (demanda tipo lotería; p ≥ 90 = sobrecalentado). DD: caída desde el máximo de 252 barras (104 en 1W). UI: Ulcer Index, descriptivo. Rebote tras caída: venía de un mercado bajista y sube ≥ 8 % en el horizonte corto",
    });
  }
  const isr = c.isr?.latest;
  if (c.isr && isr && hasBar) {
    const fmt = (x: number | null) => (x === null ? "—" : signed(x, 2));
    const etf = c.isr.assetType === "INDEX_ETF";
    out.push({
      id: "isr",
      label: `Sesión ${etf ? "ETF" : "acción"}`,
      value: etf ? `ONFH z ${fmt(isr.onfhZ)} · ROD z ${fmt(isr.rodZ)}${isr.lean ? ` · sesgo ${isr.lean}` : ""}` : `−ROD3 z ${fmt(isr.rod3Inv)}${isr.cautionHighVol ? " · cautela: vol. alta" : ""}`,
      tone: "muted",
      hint: etf ? "Hipótesis de continuación (Gao et al.; el régimen 0DTE puede alterarla). Solo horario regular." : "Hipótesis empírica de reversión del cierre (Baltussen, Da y Soebhag). Solo horario regular.",
    });
  }
  return out;
}
