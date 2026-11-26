// System health for /estado: turns "when did each piece last run / last get data" into checks with a
// status and the action that fixes it. Pure: no I/O, no clock (the caller passes `now`).
// GitHub Actions is not available (billing), so the jobs are run by hand with scripts/radar.ps1.

export type HealthStatus = "ok" | "aviso" | "error" | "info";
export type Check = { id: string; label: string; status: HealthStatus; detail: string; action?: string };

export type HealthInput = {
  now: Date;
  runs: { kind: string; as_of: string | null; status: string; started_at: string }[];
  /** Last session stored in prices_daily (radar). */
  lastMarketDate: string | null;
  /** Radar positions open or signals still pending: the daily job only matters when there are some. */
  liveSignals: number;
  /** Wealth module: latest price date per priced instrument (funds publish NAV with a delay). */
  wealthPrices: { name: string; kind: string; lastDate: string | null }[];
  lastAnalysisAt: string | null;
  llm: { spentUsd: number; budgetUsd: number; configured: boolean };
};

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const parseDay = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`);

/** Weekdays strictly after `from` up to and including `to` (US holidays ignored: thresholds leave room). */
export function weekdaysBetween(from: string, to: string): number {
  let n = 0;
  for (let t = parseDay(from) + DAY; t <= parseDay(to); t += DAY) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/** Last weekday strictly before `now` (the US session that should be closed and published). */
export function expectedSession(now: Date): string {
  let t = parseDay(isoDay(now)) - DAY;
  while ([0, 6].includes(new Date(t).getUTCDay())) t -= DAY;
  return isoDay(new Date(t));
}

const daysAgo = (iso: string, now: Date) => Math.floor((now.getTime() - Date.parse(iso)) / DAY);
const ago = (n: number) => (n <= 0 ? "hoy" : n === 1 ? "hace 1 día" : `hace ${n} días`);

const RUN_WEEKLY = "Doble clic en scripts\\Radar-semanal.cmd (o .\\scripts\\radar.ps1 semanal)";
const RUN_DAILY = "Doble clic en scripts\\Radar-diario.cmd (o .\\scripts\\radar.ps1 diario)";

export function healthChecks(i: HealthInput): Check[] {
  const out: Check[] = [];
  const latest = (kind: string) =>
    i.runs.filter((r) => r.kind === kind).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];

  // Weekly run (scoring, signals, ledger): due every Monday 08:00 Madrid, on Friday's close.
  const w = latest("weekly");
  if (!w) {
    out.push({ id: "weekly", label: "Ejecución semanal", status: "error", detail: "Nunca se ha ejecutado.", action: RUN_WEEKLY });
  } else {
    const d = daysAgo(w.started_at, i.now);
    const status: HealthStatus = w.status !== "ok" ? "error" : d > 13 ? "error" : d > 7 ? "aviso" : "ok";
    out.push({
      id: "weekly",
      label: "Ejecución semanal",
      status,
      detail: `Última ${ago(d)} (semana de ${w.as_of ?? "?"}, estado ${w.status}).`,
      action: status === "ok" ? undefined : RUN_WEEKLY,
    });
  }

  // Daily run: stops, entries and earnings alerts. Only needed with live signals or positions.
  const dly = latest("daily");
  if (i.liveSignals === 0) {
    out.push({
      id: "daily",
      label: "Ejecución diaria",
      status: "info",
      detail: `No hay señales pendientes ni posiciones del radar: no hace falta.${dly ? ` Última ${ago(daysAgo(dly.started_at, i.now))}.` : ""}`,
    });
  } else {
    const d = dly ? weekdaysBetween(isoDay(new Date(dly.started_at)), isoDay(i.now)) : null;
    const status: HealthStatus = d === null || d > 2 ? "error" : d > 1 ? "aviso" : "ok";
    out.push({
      id: "daily",
      label: "Ejecución diaria",
      status,
      detail: `${i.liveSignals} señales o posiciones vivas. ${dly ? `Última ${ago(daysAgo(dly.started_at, i.now))}.` : "Nunca se ha ejecutado."}`,
      action: status === "ok" ? undefined : RUN_DAILY,
    });
  }

  // Market prices published by the radar.
  const exp = expectedSession(i.now);
  if (!i.lastMarketDate) {
    out.push({ id: "market", label: "Precios del S&P 500", status: "error", detail: "Sin precios publicados.", action: RUN_WEEKLY });
  } else {
    const behind = weekdaysBetween(i.lastMarketDate, exp);
    const status: HealthStatus = behind > 6 ? "error" : behind > 2 ? "aviso" : "ok";
    out.push({
      id: "market",
      label: "Precios del S&P 500",
      status,
      detail: `Última sesión ${i.lastMarketDate}${behind > 0 ? ` (${behind} sesiones de retraso frente a ${exp})` : ""}.`,
      action: status === "ok" ? undefined : RUN_WEEKLY,
    });
  }

  // Wealth prices: funds publish NAV one or two days late; everything else should be current.
  const stale = i.wealthPrices
    .map((p) => {
      const behind = p.lastDate ? weekdaysBetween(p.lastDate, exp) : Infinity;
      const limit = p.kind === "fondo" ? 4 : 2;
      return { ...p, behind, limit };
    })
    .filter((p) => p.behind > p.limit);
  out.push({
    id: "wealth-prices",
    label: "Precios del patrimonio",
    status: i.wealthPrices.length === 0 ? "info" : stale.length ? "aviso" : "ok",
    detail:
      i.wealthPrices.length === 0
        ? "No hay instrumentos con precio."
        : stale.length
          ? `Desactualizados: ${stale.map((p) => `${p.name} (${p.lastDate ?? "sin precio"})`).join(", ")}.`
          : `${i.wealthPrices.length} instrumentos al día.`,
    action: stale.length ? "Pulsa «Actualizar precios» en /patrimonio" : undefined,
  });

  // Analyzer: verdicts are only useful when fresh.
  if (!i.lastAnalysisAt) {
    out.push({ id: "analyzer", label: "Analizador del patrimonio", status: "aviso", detail: "Nunca se ha analizado.", action: "Pulsa «Analizar» en /patrimonio/analizador" });
  } else {
    const d = daysAgo(i.lastAnalysisAt, i.now);
    out.push({
      id: "analyzer",
      label: "Analizador del patrimonio",
      status: d > 14 ? "aviso" : "ok",
      detail: `Último análisis ${ago(d)}.`,
      action: d > 14 ? "Pulsa «Analizar» en /patrimonio/analizador" : undefined,
    });
  }

  // LLM: monthly hard cap shared by the pipeline analyst, /ticker and the analyzer explanations.
  if (!i.llm.configured) {
    out.push({ id: "llm", label: "Modelo de lenguaje", status: "aviso", detail: "Sin configurar en este entorno (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL)." });
  } else {
    const share = i.llm.budgetUsd > 0 ? i.llm.spentUsd / i.llm.budgetUsd : 0;
    out.push({
      id: "llm",
      label: "Presupuesto del modelo (mes)",
      status: i.llm.budgetUsd > 0 && share >= 1 ? "error" : share >= 0.8 ? "aviso" : "ok",
      detail:
        i.llm.budgetUsd > 0
          ? `${i.llm.spentUsd.toFixed(2)} de ${i.llm.budgetUsd.toFixed(2)} USD (${Math.round(share * 100)} %).`
          : "Solo plan gratuito (sin presupuesto de pago: «a fondo» desactivado).",
    });
  }
  return out;
}

export const worstStatus = (cs: Check[]): HealthStatus =>
  cs.some((c) => c.status === "error") ? "error" : cs.some((c) => c.status === "aviso") ? "aviso" : "ok";
