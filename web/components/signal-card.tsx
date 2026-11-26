// One signal as a card: what to place (trigger, limit, stop), where it sits against the price,
// and the yes/no of each rule. Server component; the mini chart is plain SVG.
import Link from "next/link";
import { Monogram } from "@/components/ui/data";
import { Pass } from "@/components/ui-bits";
import type { Signal } from "@/lib/data";
import { dateShort, num, pct, pctSigned, usd } from "@/lib/format";
import { blockText, entryRules, levels, sparkGeometry } from "@/lib/signal-view";

const W = 280;
const H = 96;

function LevelsSpark({ closes, trigger, limit, stop }: { closes: number[]; trigger: number; limit: number; stop: number }) {
  const g = sparkGeometry(closes, [trigger, limit, stop], W, H);
  if (!g) return <div className="text-muted-foreground flex h-24 items-center text-xs">Sin precios recientes.</div>;
  const line = (v: number, cls: string, dash?: string) => <line x1={0} x2={W} y1={g.y(v)} y2={g.y(v)} className={cls} strokeWidth={1} strokeDasharray={dash} />;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full" preserveAspectRatio="none" role="img" aria-label="Últimos 60 cierres con activación, límite y stop">
      {line(limit, "stroke-muted-foreground", "2 3")}
      {line(trigger, "stroke-foreground", "4 3")}
      {line(stop, "stroke-loss", "4 3")}
      <path d={g.path} fill="none" className="stroke-foreground" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function SignalCard({ s, name, closes, status }: { s: Signal; name?: string | null; closes: number[]; status?: string }) {
  const last = closes.at(-1) ?? null;
  const l = levels(s, last);
  const rules = entryRules(s.conditions);
  const shadow = s.blocked_by !== null;
  return (
    <article className="flex flex-col gap-4 rounded-xl border p-4 md:p-5">
      <header className="flex items-start gap-3">
        <Monogram text={s.symbol} />
        <div className="min-w-0 flex-1">
          <Link href={`/ticker/${encodeURIComponent(s.symbol)}`} className="text-[17px] font-medium underline-offset-4 hover:underline">
            {s.symbol}
          </Link>
          <div className="text-muted-foreground truncate text-[13px]">{[name, s.sector].filter(Boolean).join(" · ") || "—"}</div>
        </div>
        <div className="text-right">
          <div className={shadow ? "bg-warn-soft text-warn rounded-full px-2.5 py-0.5 text-xs" : "bg-gain-soft text-gain rounded-full px-2.5 py-0.5 text-xs"}>
            {status ?? (shadow ? `Sombra · ${s.blocked_by}` : "Operable")}
          </div>
          <div className="text-muted-foreground mt-1 text-xs tabular-nums">Puntuación {num(s.score, 1)}</div>
        </div>
      </header>

      {shadow && <p className="text-sm">No se opera: {blockText(s.blocked_by)}. Se registra igual para medir lo que cuesta el filtro.</p>}

      <div className="grid gap-4 md:grid-cols-[1fr_1.1fr]">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <div>
            <dt className="text-muted-foreground text-[13px]">Activación</dt>
            <dd className="tabular-nums">{usd(s.trigger_price)}</dd>
            {l.toTrigger !== null && <dd className="text-muted-foreground text-xs">{pctSigned(l.toTrigger)} sobre el último cierre</dd>}
          </div>
          <div>
            <dt className="text-muted-foreground text-[13px]">Límite</dt>
            <dd className="tabular-nums">{usd(s.limit_price)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-[13px]">Stop inicial</dt>
            <dd className="text-loss tabular-nums">{usd(s.stop0)}</dd>
            {l.stopPct !== null && <dd className="text-muted-foreground text-xs">{pctSigned(l.stopPct)} desde la activación</dd>}
          </div>
          <div>
            <dt className="text-muted-foreground text-[13px]">Riesgo por acción (R)</dt>
            <dd className="tabular-nums">{usd(s.r_usd)}</dd>
            <dd className="text-muted-foreground text-xs">
              {pct(l.riskPct)} del precio{l.riskAtr !== null ? ` · ${num(l.riskAtr, 1)} ATR` : ""}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-[13px]">Acciones teóricas</dt>
            <dd className="tabular-nums">{s.theo_shares ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-[13px]">Válida hasta</dt>
            <dd>{dateShort(s.valid_until)}</dd>
          </div>
        </dl>
        <div className="flex flex-col gap-1">
          <LevelsSpark closes={closes} trigger={s.trigger_price} limit={s.limit_price} stop={s.stop0} />
          <div className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
            <span>— cierre</span>
            <span>┄ activación</span>
            <span className="text-loss">┄ stop</span>
            <span>· · límite</span>
          </div>
        </div>
      </div>

      {rules.length > 0 && (
        <ul className="grid gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-2">
          {rules.map((r) => (
            <li key={r.key} className="flex gap-2">
              <span className="w-4 shrink-0">
                <Pass ok={r.passed} />
              </span>
              <span>
                <span className="font-medium">{r.key}</span> <span className="text-muted-foreground">{r.label}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {s.vetoes && s.vetoes.length > 0 && (
        <p className="text-muted-foreground text-xs">Vetos activos: {s.vetoes.map((v) => `${v} (${blockText(v)})`).join("; ")}</p>
      )}
      {!shadow && (
        <Link href={`/cartera?senal=${s.id}#alta`} className="self-start rounded-lg border px-3 py-1.5 text-sm hover:bg-muted">
          Registrar compra
        </Link>
      )}
    </article>
  );
}
