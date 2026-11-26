import { SubmitButton } from "@/components/submit-button";
import { ThemeSwitch } from "@/components/theme-switch";
import { Section, Table, Td, inputCls } from "@/components/ui-bits";
import * as data from "@/lib/data";
import { addDays, pct } from "@/lib/format";
import { PORTFOLIO, REGIME_LABEL, REGIMES, type RegimeState } from "@/lib/strategy";
import { saveSettings } from "./actions";

export default async function SettingsPage({ searchParams }: PageProps<"/ajustes">) {
  const [sp, cfg, pos] = await Promise.all([searchParams, data.settings(), data.positions()]);
  const capital = cfg.capital_eur ?? "";
  const rodaje = typeof cfg.rodaje_until === "string" ? cfg.rodaje_until : "";
  const first = pos.map((p) => p.opened_at).sort()[0];
  const suggested = first ? addDays(first, PORTFOLIO.burnInWeeks * 7) : null;
  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Ajustes</h1>
      {sp.ok && <p className="text-sm text-gain">Guardado. El pipeline lo usará en la próxima ejecución semanal.</p>}

      <Section title="Apariencia">
        <ThemeSwitch />
      </Section>
      <Section title="Satélite">
        <form action={saveSettings} className="flex max-w-md flex-col gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Capital del satélite (€, M1)
            <input name="capital_eur" type="number" step="any" min="0" defaultValue={String(capital)} className={inputCls} />
            <span className="text-muted-foreground text-xs">Sin capital, las señales no llevan tamaño y solo se aplican M5 y M9.</span>
          </label>
          <label className="flex flex-col gap-1">
            Fin del rodaje (M2: riesgo máx. 0,5 %)
            <input name="rodaje_until" type="date" defaultValue={rodaje} className={inputCls} />
            <span className="text-muted-foreground text-xs">
              Primera operación + {PORTFOLIO.burnInWeeks} semanas{suggested ? `: ${suggested}` : ""}.
            </span>
          </label>
          <SubmitButton pending="Guardando" className="bg-foreground text-background h-9 rounded-md disabled:opacity-60">
            Guardar
          </SubmitButton>
        </form>
      </Section>

      <Section title="Riesgo por régimen (A-1.0, solo lectura)">
        <Table head={["Régimen", "Máx. posiciones", "Riesgo/operación", "Exposición bruta", "Entradas/semana"]}>
          {(Object.keys(REGIMES) as RegimeState[]).map((k) => (
            <tr key={k}>
              <Td>{REGIME_LABEL[k]}</Td>
              <Td>{REGIMES[k].maxPositions}</Td>
              <Td>{pct(REGIMES[k].riskPerTrade, 2)}</Td>
              <Td>{pct(REGIMES[k].grossExposure, 0)}</Td>
              <Td>{REGIMES[k].maxNewPerWeek}</Td>
            </tr>
          ))}
        </Table>
        <p className="text-muted-foreground text-xs">
          V6 (regla de los dos meses) está activado en `strategy_a_v1.yaml`. Cambiar riesgos o vetos es cambiar la estrategia: requiere un ADR.
        </p>
      </Section>
    </>
  );
}
