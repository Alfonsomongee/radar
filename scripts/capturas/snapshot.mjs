// Acquires a single frozen public market-data snapshot (Binance, Coinbase, Yahoo SPY) with zero credentials.

const BINANCE_BASES = ["https://data-api.binance.vision", "https://api.binance.com"];
const COINBASE_BASE = "https://api.exchange.coinbase.com";
const UA = "radar-sp500-personal/0.1 (capture snapshot)";

const COINBASE_SYMBOL_MAP = {
  BTCUSDT: "BTC-USD",
  ETHUSDT: "ETH-USD",
};

const TF_TO_BINANCE_INTERVAL = {
  "1M": "1M",
  "1W": "1w",
  "1w": "1w",
  "1D": "1d",
  "1d": "1d",
  "4H": "4h",
  "4h": "4h",
};

export function normalizeTf(tf) {
  if (tf === "1w" || tf === "1W") return "1w";
  if (tf === "1d" || tf === "1D") return "1d";
  if (tf === "1M") return "1M";
  if (tf === "4h" || tf === "4H") return "4h";
  return tf;
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, { headers: { "User-Agent": UA, ...headers }, signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

function parseBinanceRawBars(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const k of raw) {
    if (!Array.isArray(k) || k.length < 7) continue;
    const ms = Number(k[0]);
    const o = Number(k[1]);
    const h = Number(k[2]);
    const l = Number(k[3]);
    const c = Number(k[4]);
    const v = Number(k[5]);
    const closeTimeMs = Number(k[6]);
    const tb = k[9] !== undefined ? Number(k[9]) : undefined;
    if (![ms, o, h, l, c, v].every(Number.isFinite)) continue;
    if (!(o > 0 && h > 0 && l > 0 && c > 0 && v >= 0 && h >= l)) continue;
    out.push({ t: ms / 1000, o, h, l, c, v, closeTimeMs, ...(Number.isFinite(tb) ? { tb } : {}) });
  }
  const byT = new Map();
  for (const b of out) byT.set(b.t, b);
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

async function fetchBinancePage(symbol, interval, endTimeMs) {
  let lastErr = null;
  for (const base of BINANCE_BASES) {
    try {
      const q = new URLSearchParams({ symbol, interval, limit: "1000" });
      if (endTimeMs !== undefined) q.set("endTime", String(endTimeMs));
      const url = `${base}/api/v3/klines?${q}`;
      const json = await fetchJson(url);
      if (Array.isArray(json)) return json;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`Binance failed (${symbol} ${interval}): ${lastErr?.message ?? "unknown error"}`);
}

function parseCoinbaseRaw(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const k of raw) {
    if (!Array.isArray(k) || k.length < 6) continue;
    const [t, l, h, o, c, v] = k.map(Number);
    if (![t, l, h, o, c, v].every(Number.isFinite)) continue;
    if (!(o > 0 && h > 0 && l > 0 && c > 0 && v >= 0)) continue;
    out.push({ t, o, h, l, c, v });
  }
  const byT = new Map();
  for (const b of out) byT.set(b.t, b);
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

function parseYahooDaily(json) {
  const r = json?.chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!r?.timestamp || !q) return [];
  const off = Number.isFinite(r?.meta?.gmtoffset) ? r.meta.gmtoffset : 0;
  const byT = new Map();
  r.timestamp.forEach((ts, i) => {
    const o = Number(q.open?.[i]);
    const h = Number(q.high?.[i]);
    const l = Number(q.low?.[i]);
    const c = Number(q.close?.[i]);
    const vRaw = q.volume?.[i];
    const v = Number.isFinite(Number(vRaw)) ? Number(vRaw) : 0;
    if (![ts, o, h, l, c].every(Number.isFinite)) return;
    if (!(o > 0 && h > 0 && l > 0 && c > 0 && v >= 0 && h >= l)) return;
    const t = Math.floor((ts + off) / 86_400) * 86_400;
    byT.set(t, { t, o, h, l, c, v });
  });
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

export async function acquireFrozenSnapshot(symbol, neededTfs, { needCoinbase = false, needSpy = false } = {}) {
  const normalizedTfs = [...new Set(neededTfs.map(normalizeTf))];
  let latestPages = new Map();
  let snapshotTimeMs = Date.now();
  let closesMatch = false;

  // Fetch the latest pages of all needed timeframes simultaneously so they share the closest possible market instant.
  for (let attempt = 0; attempt < 3; attempt++) {
    snapshotTimeMs = Date.now();
    const entries = await Promise.all(
      normalizedTfs.map(async (tf) => {
        const interval = TF_TO_BINANCE_INTERVAL[tf];
        const raw = await fetchBinancePage(symbol, interval, undefined);
        return [tf, raw];
      }),
    );
    latestPages = new Map(entries);
    const lastCloses = entries.map(([, raw]) => Number(raw[raw.length - 1]?.[4]));
    closesMatch = lastCloses.every((c) => c === lastCloses[0]);
    if (closesMatch) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  // Fetch older historical page(s) when needed (e.g. 1d takes 2 pages in useCryptoFeed).
  const rawPagesByTf = {};
  const barsByTf = {};
  const lastCandleMetaByTf = {};

  for (const tf of normalizedTfs) {
    const interval = TF_TO_BINANCE_INTERVAL[tf];
    const newestRaw = latestPages.get(tf) ?? [];
    const pages = [newestRaw];
    if (tf === "1d" && newestRaw.length === 1000) {
      const endMs = Number(newestRaw[0][0]) - 1;
      const olderRaw = await fetchBinancePage(symbol, interval, endMs);
      if (olderRaw.length) pages.push(olderRaw);
    }
    rawPagesByTf[tf] = pages; // [newestPage, olderPage...]
    const allParsed = parseBinanceRawBars(pages.flat());
    barsByTf[tf] = allParsed;
    const last = allParsed[allParsed.length - 1];
    lastCandleMetaByTf[tf] = last
      ? {
          t: last.t,
          apertura_utc: new Date(last.t * 1000).toISOString(),
          closeTimeMs: last.closeTimeMs,
          cerrada: snapshotTimeMs > last.closeTimeMs,
          o: last.o,
          h: last.h,
          l: last.l,
          c: last.c,
          v: last.v,
        }
      : null;
  }

  // Coinbase public daily candles (for Coinbase Premium)
  let coinbase = { bars: [], rawWindows: [], error: null };
  if (needCoinbase) {
    try {
      const product = COINBASE_SYMBOL_MAP[symbol] ?? "BTC-USD";
      const dBars = barsByTf["1d"] ?? [];
      const firstT = dBars[0]?.t ?? Math.floor(snapshotTimeMs / 1000) - 86_400 * 1000;
      const nowSec = Math.floor(snapshotTimeMs / 1000);
      const gran = 86400;
      const fromSec = Math.max(firstT, nowSec - gran * 300 * 8);
      const span = gran * 300;
      const rawWindows = [];
      for (let end = nowSec; end > fromSec; end -= span) {
        const start = Math.max(fromSec, end - span);
        const iso = (s) => new Date(s * 1000).toISOString().replace(/\.\d+Z$/, "Z");
        const url = `${COINBASE_BASE}/products/${product}/candles?granularity=${gran}&start=${iso(start)}&end=${iso(end)}`;
        const json = await fetchJson(url);
        rawWindows.push({ startSec: start, endSec: end, raw: json });
        await new Promise((r) => setTimeout(r, 150));
      }
      const parsed = parseCoinbaseRaw(rawWindows.flatMap((w) => (Array.isArray(w.raw) ? w.raw : [])));
      coinbase = { bars: parsed, rawWindows, error: null };
    } catch (e) {
      coinbase = { bars: [], rawWindows: [], error: e instanceof Error ? e.message : String(e) };
    }
  }

  // Public Yahoo Finance SPY daily candles (for Mansfield RS benchmark without Alpaca keys)
  let spy = { bars: [], error: null, source: "https://query1.finance.yahoo.com/v8/finance/chart/SPY" };
  if (needSpy) {
    try {
      const fromSec = Math.floor(Date.parse("2016-01-01T00:00:00Z") / 1000);
      const toSec = Math.floor(snapshotTimeMs / 1000) + 86_400;
      const q = new URLSearchParams({ period1: String(fromSec), period2: String(toSec), interval: "1d", includePrePost: "false" });
      const json = await fetchJson(`${spy.source}?${q}`);
      const bars = parseYahooDaily(json);
      if (!bars.length) throw new Error("Yahoo SPY returned 0 bars");
      spy = { bars, error: null, source: spy.source };
    } catch (e) {
      spy = { bars: [], error: e instanceof Error ? e.message : String(e), source: spy.source };
    }
  }

  return {
    symbol,
    snapshotTimeMs,
    snapshotIsoUtc: new Date(snapshotTimeMs).toISOString(),
    closesMatchedAcrossTfs: closesMatch,
    rawPagesByTf,
    barsByTf,
    lastCandleMetaByTf,
    coinbase,
    spy,
  };
}

export function resolveAnchor(bars, spec) {
  if (!bars?.length || !spec) return null;
  if (spec.type === "min_low_in_range") {
    const fromT = Date.parse(`${spec.from}T00:00:00Z`) / 1000;
    const toT = Date.parse(`${spec.to}T23:59:59Z`) / 1000;
    let best = null;
    let bestIdx = -1;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (b.t >= fromT && b.t <= toT && (!best || b.l < best.l)) {
        best = b;
        bestIdx = i;
      }
    }
    if (!best) throw new Error(`Anchor min_low_in_range not found in ${spec.from}..${spec.to}`);
    return {
      anchorT: best.t,
      anchorIndex: bestIdx,
      anchorDateIso: new Date(best.t * 1000).toISOString(),
      extremeType: "low",
      extremePrice: best.l,
      candle: best,
      note: `${spec.label} · vela ${new Date(best.t * 1000).toISOString().slice(0, 10)} (mínimo ${best.l})`,
    };
  }
  if (spec.type === "all_time_high") {
    let best = null;
    let bestIdx = -1;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (!best || b.h > best.h) {
        best = b;
        bestIdx = i;
      }
    }
    if (!best) throw new Error("Anchor all_time_high not found");
    return {
      anchorT: best.t,
      anchorIndex: bestIdx,
      anchorDateIso: new Date(best.t * 1000).toISOString(),
      extremeType: "high",
      extremePrice: best.h,
      candle: best,
      note: `${spec.label} · semana ${new Date(best.t * 1000).toISOString().slice(0, 10)} (máximo ${best.h})`,
    };
  }
  if (spec.type === "max_high_before_date") {
    const refT = Date.parse(`${spec.referenceDate}T00:00:00Z`) / 1000;
    let refIdx = bars.findIndex((b) => b.t === refT);
    if (refIdx === -1) {
      // Fallback: nearest bar at or before referenceDate
      for (let i = bars.length - 1; i >= 0; i--) {
        if (bars[i].t <= refT) {
          refIdx = i;
          break;
        }
      }
    }
    if (refIdx <= 0) throw new Error(`Reference candle ${spec.referenceDate} not found for anchor`);
    const refCandle = bars[refIdx];
    const startIdx = Math.max(0, refIdx - spec.lookbackDays);
    let best = null;
    let bestIdx = -1;
    for (let i = startIdx; i < refIdx; i++) {
      const b = bars[i];
      if (!best || b.h > best.h) {
        best = b;
        bestIdx = i;
      }
    }
    if (!best) throw new Error("Anchor max_high_before_date not found");
    return {
      anchorT: best.t,
      anchorIndex: bestIdx,
      anchorDateIso: new Date(best.t * 1000).toISOString(),
      extremeType: "high",
      extremePrice: best.h,
      candle: best,
      referenceCandle: {
        date: new Date(refCandle.t * 1000).toISOString(),
        low: refCandle.l,
        close: refCandle.c,
      },
      lookbackWindow: {
        desde: new Date(bars[startIdx].t * 1000).toISOString(),
        hasta: new Date(bars[refIdx - 1].t * 1000).toISOString(),
        barras: refIdx - startIdx,
      },
      note: `${spec.label} · vela ${new Date(best.t * 1000).toISOString().slice(0, 10)} (máximo ${best.h})`,
    };
  }
  throw new Error(`Unknown anchor spec type: ${spec.type}`);
}
