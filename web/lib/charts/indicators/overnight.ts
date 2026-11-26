import type { Bar } from "../types";
import { ok, type Series } from "./core";
import { pos, type QuantTf, rollingZ, zWindowFor } from "./quant-common";

// Overnight / intraday decomposition (block C of ADR-0018). Display only, daily or weekly stock bars.
//   r_on(t) = ln(O_t / C_{t-1})  (close-to-open: the gap)      r_id(t) = ln(C_t / O_t)  (open-to-close)
// For weekly bars "overnight" is the weekend-and-week gap and "intraday" the weekly candle body: same arithmetic, wider horizon.

export type OvernightIntraday = {
  on: Series;
  id: Series;
  /** Rolling sums of the last `window` sessions. */
  onSum: Series;
  idSum: Series;
  /** Cumulative sums over the loaded window (they start at the first valid bar). */
  onCum: Series;
  idCum: Series;
  /** Tug-of-war: share of the last `window` sessions in which overnight and intraday went in OPPOSITE directions (r_on * r_id < 0). */
  tug: Series;
  /** The classic gap fade: share of the last `window` sessions with r_on > 0 and r_id < 0 (gap up sold during the session). */
  gapFade: Series;
  /** Causal rolling z-score of `tug` over 63 daily / 26 weekly bars (at least 21 / 12 valid values): the microstructure veto reads it on a real scale. */
  tugZ: Series;
  /** true when the z-score of `gapFade` is >= 2.5 or `gapFade` >= 0.45, with at least 21 / 12 valid values in the z-window; false otherwise (also while warming up). */
  gapFadeExtreme: boolean[];
};

export const OVERNIGHT_WINDOW = 21;
export const GAP_FADE_Z_EXTREME = 2.5;
export const GAP_FADE_SHARE_EXTREME = 0.45;

export function overnightIntraday(bars: Bar[], window = OVERNIGHT_WINDOW, tf: QuantTf = "1d"): OvernightIntraday {
  const n = bars.length;
  const mk = (): Series => Array(n).fill(null);
  const out: OvernightIntraday = { on: mk(), id: mk(), onSum: mk(), idSum: mk(), onCum: mk(), idCum: mk(), tug: mk(), gapFade: mk(), tugZ: mk(), gapFadeExtreme: Array(n).fill(false) };
  for (let i = 0; i < n; i++) {
    const b = bars[i] as Bar;
    const prev = i > 0 ? (bars[i - 1] as Bar) : null;
    if (prev && pos(b.o) && pos(prev.c)) out.on[i] = Math.log(b.o / prev.c);
    if (pos(b.o) && pos(b.c)) out.id[i] = Math.log(b.c / b.o);
  }
  let onAcc = 0;
  let idAcc = 0;
  let started = false;
  for (let i = 0; i < n; i++) {
    const a = out.on[i];
    const d = out.id[i];
    if (ok(a) && ok(d)) {
      started = true;
      onAcc += a;
      idAcc += d;
    }
    if (started) {
      out.onCum[i] = onAcc;
      out.idCum[i] = idAcc;
    }
    if (i < window) continue; // r_on needs the previous close: the first full window of valid pairs ends at index `window`
    let sOn = 0;
    let sId = 0;
    let opposite = 0;
    let fade = 0;
    let valid = true;
    for (let j = i - window + 1; j <= i; j++) {
      const x = out.on[j];
      const y = out.id[j];
      if (!ok(x) || !ok(y)) {
        valid = false;
        break;
      }
      sOn += x;
      sId += y;
      if (x * y < 0) opposite++;
      if (x > 0 && y < 0) fade++;
    }
    if (!valid) continue;
    out.onSum[i] = sOn;
    out.idSum[i] = sId;
    out.tug[i] = opposite / window;
    out.gapFade[i] = fade / window;
  }
  const z = zWindowFor(tf);
  out.tugZ = rollingZ(out.tug, z.window, z.min);
  const fadeZ = rollingZ(out.gapFade, z.window, z.min);
  for (let i = 0; i < n; i++) {
    const share = out.gapFade[i];
    if (!ok(share)) continue;
    let valid = 0;
    for (let j = Math.max(0, i - z.window + 1); j <= i; j++) if (ok(out.gapFade[j])) valid++;
    if (valid < z.min) continue;
    const zi = fadeZ[i];
    out.gapFadeExtreme[i] = (ok(zi) && zi >= GAP_FADE_Z_EXTREME) || share >= GAP_FADE_SHARE_EXTREME;
  }
  return out;
}
