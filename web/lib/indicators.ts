// Chart indicators (STRATEGY §2.4), for display only: the rules use the pipeline's
// values stored in signals and scores_weekly. Arrays aligned to the input; null = warm-up.

export type Ohlcv = { date: string; open: number; high: number; low: number; close: number; volume: number };

export function sma(x: number[], n: number): (number | null)[] {
  const out: (number | null)[] = Array(x.length).fill(null);
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    s += x[i]!;
    if (i >= n) s -= x[i - n]!;
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

/** Wilder smoothing with alpha = 1/n, seeded with the mean of the first n values. */
function wilder(x: number[], n: number, start: number): (number | null)[] {
  const out: (number | null)[] = Array(x.length).fill(null);
  if (x.length - start < n) return out;
  let v = 0;
  for (let i = start; i < start + n; i++) v += x[i]!;
  v /= n;
  out[start + n - 1] = v;
  for (let i = start + n; i < x.length; i++) {
    v = v + (x[i]! - v) / n;
    out[i] = v;
  }
  return out;
}

export function atr(b: Ohlcv[], n = 14): (number | null)[] {
  // TR from the second bar (needs C-1)
  const tr = b.map((x, i) =>
    i === 0 ? 0 : Math.max(x.high - x.low, Math.abs(x.high - b[i - 1]!.close), Math.abs(x.low - b[i - 1]!.close)),
  );
  return wilder(tr, n, 1);
}

export function rsi(c: number[], n = 14): (number | null)[] {
  const gain = c.map((x, i) => (i === 0 ? 0 : Math.max(0, x - c[i - 1]!)));
  const loss = c.map((x, i) => (i === 0 ? 0 : Math.max(0, c[i - 1]! - x)));
  const g = wilder(gain, n, 1);
  const l = wilder(loss, n, 1);
  return g.map((gi, i) => {
    const li = l[i];
    if (gi === null || li === null || li === undefined) return null;
    if (li === 0) return gi > 0 ? 100 : 50;
    return 100 - 100 / (1 + gi / li);
  });
}

export function d50(b: Ohlcv[]): (number | null)[] {
  const c = b.map((x) => x.close);
  const m = sma(c, 50);
  const a = atr(b, 14);
  return c.map((x, i) => {
    const mi = m[i];
    const ai = a[i];
    return mi == null || ai == null || ai === 0 ? null : (x - mi) / ai;
  });
}

/** Weekly bars (ISO week, keyed by the week's last session). */
export function weekly(b: Ohlcv[]): Ohlcv[] {
  const out: Ohlcv[] = [];
  let key = "";
  for (const x of b) {
    const d = new Date(`${x.date}T00:00:00Z`);
    const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
    const last = out[out.length - 1];
    if (monday !== key || !last) {
      out.push({ ...x });
      key = monday;
    } else {
      last.date = x.date;
      last.high = Math.max(last.high, x.high);
      last.low = Math.min(last.low, x.low);
      last.close = x.close;
      last.volume += x.volume;
    }
  }
  return out;
}
