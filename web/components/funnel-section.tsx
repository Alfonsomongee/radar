import { List, ListRow, Monogram } from "@/components/ui/data";
import { Section } from "@/components/ui-bits";
import { num } from "@/lib/format";
import { type Funnel, STAGE_LABEL, STAGES, failedText, funnelCounts, oneAway, stoppedAt } from "@/lib/funnel";

type Row = { symbol: string; funnel?: Funnel | null; conv_rank: number | null };

/** Funnel of a cross section (ADR-0015): members reaching each layer, the rules that stop the most,
 * and who is one rule away. Shared by /semana (weekly) and /dia (on-demand day view, ADR-0016). */
export function FunnelSection({ rows, nameOf, title, aside, note }: { rows: Row[]; nameOf: Map<string, string | null>; title: string; aside: string; note: React.ReactNode }) {
  const fc = funnelCounts(rows);
  if (!fc) return null;
  const near = oneAway(rows).sort((a, b) => (b.conv_rank ?? 0) - (a.conv_rank ?? 0));
  return (
    <Section title={title} aside={aside}>
      <div className="flex flex-col gap-3">
        {STAGES.map((st) => {
          const n = fc.reached[st];
          const top = fc.failed[st].slice(0, 4);
          return (
            <div key={st} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span>{st === "G" ? "Miembros del índice" : `Pasan a ${STAGE_LABEL[st].toLowerCase()}`}</span>
                <span className="tabular-nums">{n}</span>
              </div>
              <div className="bg-muted h-1.5 rounded-full">
                <div className="bg-foreground/70 h-1.5 rounded-full" style={{ width: `${(100 * n) / Math.max(fc.reached.G, 1)}%` }} />
              </div>
              {top.length > 0 && (
                <p className="text-muted-foreground text-xs">
                  Se quedan aquí {stoppedAt(fc.reached, st)}; reglas que más fallan: {top.map(([r, c]) => `${r} ${c}`).join(" · ")}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {near.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm">A una sola regla de la siguiente capa ({near.length})</summary>
          <List>
            {near.slice(0, 25).map((r) => (
              <ListRow
                key={r.symbol}
                href={`/ticker/${encodeURIComponent(r.symbol)}`}
                lead={<Monogram text={r.symbol} />}
                title={
                  <>
                    <span className="font-medium">{r.symbol}</span> <span className="text-muted-foreground">{nameOf.get(r.symbol) ?? ""}</span>
                  </>
                }
                meta={r.funnel ? `${r.funnel.stage === "C" ? "Selección" : "Retroceso"}: falla ${failedText(r.funnel)}` : undefined}
                sub={<span className="text-muted-foreground">ConvRank {num(r.conv_rank, 0)}</span>}
              />
            ))}
          </List>
        </details>
      )}
      <p className="text-muted-foreground text-xs">{note}</p>
    </Section>
  );
}
