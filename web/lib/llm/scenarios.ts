// What-if scenarios for the LIBRE score, computed by the engine and handed to the model as citable facts
// (`esc.*`). The model used to do this arithmetic itself ("if X happens the score would be 36,47 %"), and the
// number check then flagged those figures because they appear in no fact. Here the new score and the engine
// verdict for it come from the same functions as the real verdict, so the model only has to quote them.
// Pure: no network, no disk, no clock. Nothing here is a new rule: it re-applies the existing ones.
import { libreVerdict } from "@/lib/wealth/analyzer/libre";
import { type Component, PARAMS } from "@/lib/wealth/analyzer/params";
import type { RuleLine } from "./explain";
import type { Facts } from "./integral";

const COMPONENTS = PARAMS.libre.components as Record<string, Component>;
const f2 = (x: number) => (Math.round(x * 100) / 100).toString();
const signed = (x: number) => `${x >= 0 ? "+" : "-"}${f2(Math.abs(x))}`;

/** Facts `esc.<component>.<rule>[.max|.cero]`: the score and verdict if one rule changed. Empty without LIBRE rules. */
export function scenarioFacts(rules: RuleLine[], denominator: number): Facts {
  const f: Facts = {};
  const scored = rules.filter((r) => r.points !== null);
  if (scored.length === 0 || denominator <= 0) return f;
  const total = scored.reduce((s, r) => s + (r.points as number), 0);
  const ruptura = scored.filter((r) => r.component === "ruptura").reduce((s, r) => s + (r.points as number), 0);
  const now = libreVerdict((100 * total) / denominator, ruptura);

  const outcome = (rule: RuleLine, delta: number) => {
    const score = (100 * (total + delta)) / denominator;
    const newRuptura = ruptura + (rule.component === "ruptura" ? delta : 0);
    return `puntuación ${f2(score)} sobre 100, veredicto ${libreVerdict(score, newRuptura)} (ahora ${now})`;
  };

  for (const r of scored) {
    const def = COMPONENTS[r.component]?.rules[r.rule];
    if (!def) continue;
    const points = r.points as number;
    const id = `esc.${r.component}.${r.rule}`;
    const eps = 1e-9;
    if (def.kind === "flag") {
      f[id] = points > eps ? `Si dejara de cumplirse (${signed(-points)} puntos): ${outcome(r, -points)}` : `Si se cumpliera (${signed(def.points)} puntos): ${outcome(r, def.points)}`;
      continue;
    }
    if (points < def.points - eps) f[`${id}.max`] = `Si llegara a ${def.hi} (${signed(def.points - points)} puntos): ${outcome(r, def.points - points)}`;
    if (points > eps) f[`${id}.cero`] = `Si volviera a ${def.lo} (${signed(-points)} puntos): ${outcome(r, -points)}`;
  }
  return f;
}
