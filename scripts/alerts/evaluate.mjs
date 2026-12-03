#!/usr/bin/env node
/**
 * CLI runner for automated alert evaluation (GitHub Actions, local scheduler or manual dry-run).
 * Loads `web/lib/alerts/runner.ts` via `jiti` so it reuses the exact TypeScript indicator modules.
 *
 * Usage:
 *   npm --prefix web run alerts:evaluate -- --mode intraday --timeframe intraday
 *   npm --prefix web run alerts:evaluate -- --mode candle_close --timeframe 1D
 *   npm --prefix web run alerts:evaluate -- --dry-run
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const WEB_DIR = path.join(REPO_ROOT, "web");

function loadDotEnvIfPresent(filePath) {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadDotEnvIfPresent(path.join(REPO_ROOT, ".env"));
loadDotEnvIfPresent(path.join(WEB_DIR, ".env.local"));

function parseArgs(argv) {
  const opts = { mode: "all", timeframe: "all", symbol: undefined, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--mode" && argv[i + 1]) opts.mode = argv[++i];
    else if (arg === "--timeframe" && argv[i + 1]) opts.timeframe = argv[++i];
    else if (arg === "--symbol" && argv[i + 1]) opts.symbol = argv[++i];
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--help" || arg === "-h") {
      console.log("Uso: node scripts/alerts/evaluate.mjs [--mode candle_close|intraday|all] [--timeframe 1D|1W|1M|intraday|all] [--symbol BTCUSDT] [--dry-run]");
      process.exit(0);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceKey) {
  console.error("Error: define SUPABASE_URL (o NEXT_PUBLIC_SUPABASE_URL) y SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const webRequire = createRequire(path.join(WEB_DIR, "package.json"));
const { createClient } = webRequire("@supabase/supabase-js");
const { createJiti } = webRequire("jiti");

const jiti = createJiti(import.meta.url, {
  alias: { "@": WEB_DIR },
});

const { runAlertEvaluation } = await jiti.import(path.join(WEB_DIR, "lib/alerts/runner.ts"));

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const summary = await runAlertEvaluation(supabase, opts);
console.log(JSON.stringify({ ok: true, ...opts, ...summary }, null, 2));

if (summary.errors.length > 0) {
  console.error("Errores durante la evaluación:", summary.errors);
  process.exit(1);
}
