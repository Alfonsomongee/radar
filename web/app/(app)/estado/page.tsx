import { Section } from "@/components/ui-bits";
import type { HealthStatus } from "@/lib/health";
import { loadHealth } from "@/lib/health-data";
import { cn } from "@/lib/utils";

const BADGE: Record<HealthStatus, string> = {
  ok: "bg-gain-soft text-gain",
  aviso: "bg-warn-soft text-warn",
  error: "bg-loss-soft text-loss",
  info: "bg-muted text-foreground",
};
const LABEL: Record<HealthStatus, string> = { ok: "OK", aviso: "Aviso", error: "Error", info: "Info" };

export default async function HealthPage() {
  const checks = await loadHealth();
  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Estado del sistema</h1>
      <p className="text-muted-foreground text-sm">
        GitHub Actions no se usa: los trabajos del radar se lanzan a mano desde tu PC con <code>scripts\radar.ps1</code> (o los
        accesos <code>Radar-semanal.cmd</code>, <code>Radar-diario.cmd</code> y <code>Radar-backfill-noche.cmd</code>). Esta página
        dice qué toca hacer.
      </p>
      <Section title="Comprobaciones">
        <ul className="flex flex-col gap-2">
          {checks.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 rounded-lg border p-3 text-sm sm:flex-row sm:items-start sm:gap-3">
              <span className={cn("w-16 shrink-0 rounded px-2 py-0.5 text-center text-xs font-semibold", BADGE[c.status])}>{LABEL[c.status]}</span>
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">{c.label}</span>
                <span className="text-muted-foreground">{c.detail}</span>
                {c.action && <span>→ {c.action}</span>}
              </div>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Histórico de Tiingo (backtest)">
        <p className="text-muted-foreground text-sm">
          El progreso vive en Supabase Storage y se consulta con <code>.\scripts\radar.ps1 estado</code>. El plan gratuito permite unos
          500 símbolos al mes: una noche al mes con <code>Radar-backfill-noche.cmd</code> agota el cupo.
        </p>
      </Section>
    </>
  );
}
