import "server-only";
import { SECTIONS } from "@/components/shell/nav";
import type { SearchItem } from "@/components/shell/search";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

/** Everything the global search can open: the pages, your holdings and the 503 stocks of the index. */
export async function searchIndex(): Promise<SearchItem[]> {
  await requireUser();
  const s = await createClient();
  const [t, i] = await Promise.all([
    s.from("tickers").select("symbol,name").order("symbol"),
    s.from("pf_instruments").select("id,ticker,name,kind").neq("kind", "efectivo"),
  ]);
  const pages: SearchItem[] = SECTIONS.flatMap((sec) =>
    (sec.pages.length ? sec.pages : [{ href: sec.href, label: sec.label }]).map((p) => ({ code: p.label, label: sec.id === "inicio" ? "Inicio" : `${sec.label} · ${p.label}`, href: p.href, kind: "Página" })),
  );
  const holdings: SearchItem[] = ((i.data ?? []) as { id: string; ticker: string | null; name: string }[]).map((x) => ({ code: x.ticker ?? "Fondo", label: x.name, href: `/patrimonio/${x.id}`, kind: "Patrimonio" }));
  const stocks: SearchItem[] = ((t.data ?? []) as { symbol: string; name: string | null }[]).map((x) => ({ code: x.symbol, label: x.name ?? x.symbol, href: `/ticker/${encodeURIComponent(x.symbol)}`, kind: "Acción" }));
  return [...pages, ...holdings, ...stocks];
}
