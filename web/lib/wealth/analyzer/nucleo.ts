// NUCLEO profile (docs/ANALYZER.md §2): index funds. Never emits VENDER: a fund is not sold because
// its chart looks bad; the question is which fund gets the next contribution. Pure.
import { PARAMS } from "./params";

export type NucleoVerdict = "MANTENER" | "APORTAR_AQUI" | "REVISAR";
export type NucleoInput = {
  id: string;
  weightPct: number; // current weight inside the core (market value / core value), 0-100
  targetPct: number | null; // target_allocation, null = not defined
  navAgeDays: number | null; // age of the latest NAV, null = no price
  costIncident: boolean; // cost with pending origin or unconfirmed switch
};
export type NucleoResult = { id: string; verdict: NucleoVerdict; rule: "N1" | "N2" | "N3" | "N4" | "N5" | null; deviationPp: number | null; why: string };

/** Precedence N3 > N4 > N5 > N2 > N1 > MANTENER. Among several N1, only the most underweight gets the contribution. */
export function analyzeNucleo(funds: NucleoInput[]): NucleoResult[] {
  const p = PARAMS.nucleo;
  const dev = (f: NucleoInput) => (f.targetPct === null ? null : f.weightPct - f.targetPct);
  const first = funds.map((f): NucleoResult => {
    const d = dev(f);
    if (f.navAgeDays === null || f.navAgeDays > p.nav_stale_days) {
      return { id: f.id, verdict: "REVISAR", rule: "N3", deviationPp: d, why: f.navAgeDays === null ? "sin precio del fondo" : `valor liquidativo de hace ${f.navAgeDays} días (máx. ${p.nav_stale_days})` };
    }
    if (p.review_on_cost_incident && f.costIncident) return { id: f.id, verdict: "REVISAR", rule: "N4", deviationPp: d, why: "coste con origen pendiente o traspaso sin confirmar" };
    if (p.review_without_target && d === null) return { id: f.id, verdict: "REVISAR", rule: "N5", deviationPp: null, why: "define tu asignación objetivo" };
    if (d !== null && d > p.band_overweight_pp) return { id: f.id, verdict: "REVISAR", rule: "N2", deviationPp: d, why: `${d.toFixed(1)} pp sobre el objetivo (banda ${p.band_overweight_pp}): deja de aportar hasta volver a la banda` };
    if (d !== null && d < -p.band_underweight_pp) return { id: f.id, verdict: "APORTAR_AQUI", rule: "N1", deviationPp: d, why: `${(-d).toFixed(1)} pp bajo el objetivo` };
    return { id: f.id, verdict: "MANTENER", rule: null, deviationPp: d, why: "dentro de la banda" };
  });
  const under = first.filter((r) => r.rule === "N1");
  const dest = under.reduce<NucleoResult | null>((m, r) => (m === null || (r.deviationPp as number) < (m.deviationPp as number) ? r : m), null);
  return first.map((r) => (r.rule === "N1" && r !== dest ? { ...r, verdict: "MANTENER", rule: null, why: `${r.why}; la próxima aportación va a otro fondo más infraponderado` } : r));
}
