// Investor attention log (attention_weekly, ADR-0016). Pure. Context only, never a rule.
import { num } from "./format";

export type Attention = {
  as_of: string;
  symbol: string;
  wiki_article: string | null;
  wiki_views_7d: number | null;
  wiki_base_7d: number | null;
  wiki_abnormal: number | null;
  wiki_abnormal_pct: number | null;
  news_7d: number | null;
  news_capped: boolean | null;
  news_pct: number | null;
};

/** «12.400 visitas (×2,3 su media de un año, percentil 97)». */
export function wikiText(a: Attention | null | undefined): string {
  if (!a || a.wiki_views_7d === null) return "—";
  const v = num(a.wiki_views_7d, 0);
  if (a.wiki_abnormal === null) return `${v} visitas`;
  const ratio = Math.exp(a.wiki_abnormal);
  const pct = a.wiki_abnormal_pct === null ? "" : `, percentil ${num(a.wiki_abnormal_pct, 0)}`;
  return `${v} visitas (×${num(ratio, 1)} su media de un año${pct})`;
}

/** «38 titulares (percentil 64)»; «más de 1.465» when Finnhub's cap cut the answer. */
export function newsText(a: Attention | null | undefined): string {
  if (!a || a.news_7d === null) return "—";
  const n = `${a.news_capped ? "más de " : ""}${num(a.news_7d, 0)} titulares`;
  return a.news_pct === null ? n : `${n} (percentil ${num(a.news_pct, 0)})`;
}

/** Wikipedia URL of the article. */
export function wikiUrl(a: Attention): string | null {
  return a.wiki_article ? `https://en.wikipedia.org/wiki/${encodeURIComponent(a.wiki_article)}` : null;
}
