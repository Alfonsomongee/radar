#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildCaptureJson, buildManifest } from "./exporter.mjs";
import { acquireFrozenSnapshot, normalizeTf, resolveAnchor } from "./snapshot.mjs";

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..");
const WEB_DIR = path.join(REPO_ROOT, "web");
const CONFIG_PATH = path.join(SCRIPT_DIR, "capturas.config.json");

const OVERLAY_IDS = new Set(["sma20", "ema21", "sma30", "sma50", "sma200", "bmsb", "bb", "gc", "ats", "lrb", "donch"]);
const PANE_IDS = new Set(["cvd", "rvol", "rs", "prem", "sqz", "wt", "rsi", "atr", "volreg", "ovid", "advol", "arm", "tsmom", "isr", "shext", "bres", "tail", "cipb", "cipbh"]);

function parseArgs(argv) {
  const args = { symbol: null, solo: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--symbol" && argv[i + 1]) args.symbol = argv[++i].toUpperCase();
    else if (a.startsWith("--symbol=")) args.symbol = a.slice(9).toUpperCase();
    else if (a === "--solo" && argv[i + 1]) args.solo = argv[++i];
    else if (a.startsWith("--solo=")) args.solo = a.slice(7);
    else if (a === "--out" && argv[i + 1]) args.out = argv[++i];
    else if (a.startsWith("--out=")) args.out = a.slice(6);
  }
  if (!args.symbol && process.env.npm_config_symbol) args.symbol = String(process.env.npm_config_symbol).toUpperCase();
  if (!args.solo && process.env.npm_config_solo) args.solo = String(process.env.npm_config_solo);
  if (!args.out && process.env.npm_config_out) args.out = String(process.env.npm_config_out);
  return args;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 3099;
      srv.close(() => resolve(port));
    });
  });
}

function formatUtcFolder(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}UTC`;
}

function validateCaptures(captures, forbidden) {
  const forbSet = new Set(forbidden ?? []);
  for (const c of captures) {
    if (!/^[A-Za-z0-9_-]+$/.test(c.id)) throw new Error(`Invalid capture filename id: ${c.id}`);
    for (const id of c.ind) {
      if (forbSet.has(id)) throw new Error(`Forbidden indicator "${id}" in capture ${c.id}`);
    }
    const overlayCount = c.ind.filter((id) => OVERLAY_IDS.has(id)).length;
    const paneCount = c.ind.filter((id) => PANE_IDS.has(id)).length;
    if (overlayCount > 4) throw new Error(`Too many overlays (${overlayCount} > 4) in ${c.id}`);
    if (paneCount > 3) throw new Error(`Too many lower panes (${paneCount} > 3) in ${c.id}`);
  }
}

async function waitForServer(url, proc, logs) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Next.js server exited early with code ${proc.exitCode}\n${logs.join("")}`);
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      if (res.ok) return;
    } catch {
      /* waiting for startup */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for Next.js dev server at ${url}\n${logs.join("")}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));
  const symbol = args.symbol || config.defaultSymbol || "BTCUSDT";

  let captures = config.captures;
  if (args.solo) {
    const wanted = new Set(
      args.solo
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    );
    captures = captures.filter((c) => wanted.has(c.timeframe.toUpperCase()));
    if (!captures.length) throw new Error(`No captures match --solo=${args.solo}`);
  }

  validateCaptures(captures, config.forbiddenIndicators);

  const neededTfs = captures.map((c) => c.timeframe);
  const needCoinbase = captures.some((c) => c.ind.includes("prem"));
  const needSpy = captures.some((c) => c.ind.includes("rs"));

  console.log(`[capturas] Freezing public market snapshot for ${symbol} (${[...new Set(neededTfs)].join(", ")})...`);
  const snapshot = await acquireFrozenSnapshot(symbol, neededTfs, { needCoinbase, needSpy });
  console.log(`[capturas] Snapshot frozen at ${snapshot.snapshotIsoUtc} (SPY=${snapshot.spy.bars.length} bars, Coinbase=${snapshot.coinbase.bars.length} bars)`);

  const outBase = args.out
    ? path.resolve(process.env.INIT_CWD || process.cwd(), args.out)
    : path.join(REPO_ROOT, "capturas", symbol, formatUtcFolder(snapshot.snapshotTimeMs));
  await fs.mkdir(outBase, { recursive: true });
  for (const tfLabel of [...new Set(captures.map((c) => c.timeframe))]) {
    await fs.mkdir(path.join(outBase, tfLabel), { recursive: true });
  }

  const port = await getFreePort();
  const nextBin = path.join(WEB_DIR, "node_modules", "next", "dist", "bin", "next");
  const serverLogs = [];
  const serverProc = spawn(process.execPath, [nextBin, "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: WEB_DIR,
    env: {
      ...process.env,
      RADAR_CAPTURE_MODE: "1",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProc.stdout?.on("data", (d) => serverLogs.push(String(d)));
  serverProc.stderr?.on("data", (d) => serverLogs.push(String(d)));

  let browser = null;
  try {
    const baseUrl = `http://127.0.0.1:${port}/capture/${encodeURIComponent(symbol)}?tf=${encodeURIComponent(normalizeTf(captures[0].timeframe))}&ind=`;
    console.log(`[capturas] Starting Next.js capture server on 127.0.0.1:${port}...`);
    await waitForServer(baseUrl, serverProc, serverLogs);

    const pwPath = pathToFileURL(path.join(WEB_DIR, "node_modules", "playwright", "index.mjs")).href;
    const { chromium } = await import(pwPath);
    browser = await chromium.launch({ headless: true });

    const context = await browser.newContext({
      viewport: { width: config.viewport.width, height: config.viewport.height },
      deviceScaleFactor: config.viewport.deviceScaleFactor ?? 2,
      locale: "es-ES",
      timezoneId: "UTC",
    });

    await context.addInitScript((theme) => {
      try {
        window.localStorage.setItem("radar-theme", theme);
      } catch {
        /* ignore */
      }
    }, config.theme || "dark");

    // Intercept public API routes with the frozen snapshot and block WebSockets so every capture uses identical data.
    await context.route("https://**/api/v3/klines*", async (route) => {
      const u = new URL(route.request().url());
      const interval = u.searchParams.get("interval") || "1d";
      const tfKey = normalizeTf(interval);
      const endTime = u.searchParams.get("endTime");
      const pages = snapshot.rawPagesByTf[tfKey] || [];
      const payload = endTime ? (pages[1] ?? []) : (pages[0] ?? []);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    await context.route("https://api.exchange.coinbase.com/products/*/candles*", async (route) => {
      if (snapshot.coinbase.error && !snapshot.coinbase.bars.length) {
        await route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ message: snapshot.coinbase.error }) });
        return;
      }
      const u = new URL(route.request().url());
      const startIso = u.searchParams.get("start");
      const endIso = u.searchParams.get("end");
      const startSec = startIso ? Math.floor(Date.parse(startIso) / 1000) : 0;
      const endSec = endIso ? Math.floor(Date.parse(endIso) / 1000) : Number.MAX_SAFE_INTEGER;
      const slice = snapshot.coinbase.bars
        .filter((b) => b.t >= startSec && b.t <= endSec)
        .sort((a, b) => b.t - a.t)
        .slice(0, 300)
        .map((b) => [b.t, b.l, b.h, b.o, b.c, b.v]);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(slice),
      });
    });

    await context.route("**/api/chart-data*", async (route) => {
      const u = new URL(route.request().url());
      const sym = u.searchParams.get("symbol");
      if (sym === "SPY" && snapshot.spy.bars.length) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            cached: false,
            symbol: "SPY",
            tf: "1d",
            ext: false,
            source: "yahoo",
            delayMinutes: 0,
            label: "Yahoo Finance · SPY público",
            fetchedAt: snapshot.snapshotIsoUtc,
            bars: snapshot.spy.bars,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, error: snapshot.spy.error || "Benchmark no disponible" }),
      });
    });

    await context.route("wss://**", (route) => route.abort());

    const page = await context.newPage();
    page.on("pageerror", (err) => console.error(`[pageerror] ${err.message}`));
    await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForFunction(() => Boolean(window.__radarCapture), { timeout: 60_000 });
    await page.addStyleTag({ content: "nextjs-portal, #__next-build-watcher, [data-nextjs-toast], [data-nextjs-dialog-overlay] { display: none !important; }" });

    const results = [];
    for (const c of captures) {
      const tfInternal = normalizeTf(c.timeframe);
      const tfBars = snapshot.barsByTf[tfInternal] ?? [];
      const tfMeta = snapshot.lastCandleMetaByTf[tfInternal];
      const anchorResolved = c.anchor ? resolveAnchor(tfBars, c.anchor) : null;

      let vpm = "vr";
      let vpr = null;
      if (c.vpRange?.mode === "fr" && tfBars.length) {
        vpm = "fr";
        if (c.vpRange.type === "full") {
          vpr = [tfBars[0].t, tfBars[tfBars.length - 1].t];
        } else if (c.vpRange.fromDate) {
          const fromSec = Math.floor(Date.parse(`${c.vpRange.fromDate}T00:00:00Z`) / 1000);
          const toSec = c.vpRange.to === "latest" || !c.vpRange.to ? tfBars[tfBars.length - 1].t : Math.floor(Date.parse(`${c.vpRange.to}T00:00:00Z`) / 1000);
          vpr = [fromSec, toSec];
        }
      }

      const visibleRange = c.visibleRange
        ? {
            ...(c.visibleRange.full ? { full: true } : {}),
            ...(c.visibleRange.fromDate ? { fromTs: Math.floor(Date.parse(`${c.visibleRange.fromDate}T00:00:00Z`) / 1000) } : {}),
            ...(c.visibleRange.toDate ? { toTs: Math.floor(Date.parse(`${c.visibleRange.toDate}T00:00:00Z`) / 1000) } : {}),
            ...(typeof c.visibleRange.lastBars === "number" ? { lastBars: c.visibleRange.lastBars } : {}),
          }
        : null;

      const bridgeCfg = {
        tf: tfInternal,
        scale: c.scale,
        ind: c.ind,
        bench: c.bench ?? "SPY",
        cvd: c.cvd ?? "session",
        ats: c.ats ?? 2,
        av: anchorResolved ? [anchorResolved.anchorT] : [],
        vpm,
        vpr,
        visibleRange,
        hudPosition: c.hudPosition ?? "top-left",
        candleClosed: tfMeta ? tfMeta.cerrada : null,
      };

      const targetSeq = await page.evaluate((cfg) => window.__radarCapture.applyConfig(cfg), bridgeCfg);
      await page.waitForFunction(
        (seq) => {
          const s = window.__radarCapture?.getStatus();
          return Boolean(s && s.ready && s.configSeq === seq && s.paintedConfigSeq === seq);
        },
        targetSeq,
        { timeout: 45_000 },
      );

      // Ensure web fonts and two animation frames have flushed to canvas before capturing.
      await page.evaluate(
        () =>
          document.fonts.ready.then(
            () =>
              new Promise((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(resolve));
              }),
          ),
      );

      const exportData = await page.evaluate(() => window.__radarCapture.getExportData());
      const pngPath = path.join(outBase, c.timeframe, `${c.id}.png`);
      const jsonPath = path.join(outBase, c.timeframe, `${c.id}.json`);

      await page.screenshot({ path: pngPath, type: "png" });
      const jsonOut = buildCaptureJson({ captureCfg: c, exportData, snapshot, tfMeta, anchorResolved });
      await fs.writeFile(jsonPath, `${JSON.stringify(jsonOut, null, 2)}\n`, "utf8");

      const relPng = path.posix.join(c.timeframe, `${c.id}.png`);
      const relJson = path.posix.join(c.timeframe, `${c.id}.json`);
      console.log(`[capturas] OK ${relPng} (${exportData.bars.length} bars, ${c.ind.length} inds)`);
      results.push({ capture: c, json: jsonOut, relativePng: relPng, relativeJson: relJson });
    }

    const outRel = path.relative(REPO_ROOT, outBase) || outBase;
    const { manifestJson, manifestMd } = buildManifest({ symbol, snapshot, results, outDirRelative: outRel });
    await fs.writeFile(path.join(outBase, "manifest.json"), `${JSON.stringify(manifestJson, null, 2)}\n`, "utf8");
    await fs.writeFile(path.join(outBase, "manifest.md"), `${manifestMd}\n`, "utf8");

    console.log(`[capturas] Done! Output: ${outBase} (${results.length} captures + manifest.json + manifest.md)`);
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (serverProc.exitCode === null) {
      serverProc.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 1000));
      if (serverProc.exitCode === null) serverProc.kill("SIGKILL");
    }
  }
}

main().catch((err) => {
  console.error(`[capturas] ERROR: ${err?.stack || err}`);
  process.exit(1);
});
