import "server-only";
// Facts about one S&P 500 company, built from everything the radar already stores (no new data source except the
// optional Finnhub headlines). Shared by the /ticker integral analysis and the analyzer's «Explicar», so both
// give the model the same context: glossary and thresholds, today's entry-rule status, short-term behaviour,
// news tagged by relevance, fundamentals and events.
import * as data from "@/lib/data";
import { companyNews, insiderTransactions } from "@/lib/finnhub";
import { addDays } from "@/lib/format";
import { filingTitle } from "@/lib/company";
import { lines } from "@/lib/fundamentals";
import { clusters } from "@/lib/insiders";
import { entryFacts, glossaryFacts, recentFacts } from "./context";
import { eventFacts, type Facts, fundamentalFacts, radarFacts, technicalFacts } from "./integral";

export async function companyFacts(symbol: string, today: string): Promise<{ facts: Facts; name: string | null }> {
  const [tk, bars, hist, sigs, earnings, fund, llm, regime] = await Promise.all([
    data.ticker(symbol), data.bars(symbol, addDays(today, -365 * 3 - 10)), data.scoreHistory(symbol), data.signals({ symbol }),
    data.upcomingEarnings([symbol], addDays(today, -1)), data.fundamentalsAnnual(symbol), data.llmReports(symbol), data.latestRegime(),
  ]);
  const [news, insider, sec] = await Promise.all([
    companyNews(symbol, addDays(today, -14), today).catch(() => []),
    insiderTransactions(symbol, addDays(today, -365), today).catch(() => []),
    data.recentEvents([symbol], addDays(today, -90)).catch(() => []),
  ]);
  const cur = hist[0] ?? null;
  const wl = cur ? (await data.watchlist(cur.as_of)).find((w) => w.symbol === symbol) : undefined;
  const edgar = [...llm].sort((a, b) => b.created_at.localeCompare(a.created_at)).find((r) => r.report)?.report ?? null;
  const tech = technicalFacts(bars);
  const num = (x: number | null | undefined) => (x === null || x === undefined ? null : Number(x));
  const d50 = tech["tec.d50_atr"];
  const facts: Facts = {
    ...glossaryFacts(),
    ...tech,
    ...recentFacts(bars, today),
    ...radarFacts({ current: cur, history: hist, watch: wl, signals: sigs, regime }),
    ...(cur
      ? entryFacts({ conviction_rank: num(cur.conv_rank), fund_rank: num(cur.fund_rank), mom_rank: num(cur.mom_rank), regime: regime?.state ?? null, closes: bars.map((b) => b.close), d50Atr: typeof d50 === "number" ? d50 : null })
      : {}),
    ...fundamentalFacts(lines(fund)),
    ...eventFacts({ company: { symbol, name: tk?.name ?? null }, nextEarnings: earnings[0], clusters: clusters(insider), news, edgar, secEvents: sec.map((x) => ({ date: x.filed_at ?? x.accepted_at.slice(0, 10), title: filingTitle(x) })) }),
  };
  return { facts, name: tk?.name ?? null };
}
