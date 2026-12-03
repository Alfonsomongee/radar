// The four sections of the app and their pages. One source for the top bar, the
// section tabs and the mobile bottom bar.

export type NavPage = { href: string; label: string };
export type NavSection = { id: "inicio" | "radar" | "patrimonio" | "sistema"; label: string; href: string; pages: NavPage[]; match: string[] };

export const SECTIONS: NavSection[] = [
  { id: "inicio", label: "Inicio", href: "/", pages: [], match: [] },
  {
    id: "radar",
    label: "Radar",
    href: "/semana",
    pages: [
      { href: "/semana", label: "Semana" },
      { href: "/dia", label: "Vista del día" },
      { href: "/senales", label: "Señales" },
      { href: "/universo", label: "Universo" },
      { href: "/graficos/SPY", label: "Gráficos" },
      { href: "/alertas", label: "Alertas" },
      { href: "/regimen", label: "Régimen" },
      { href: "/cartera", label: "Cartera del radar" },
      { href: "/rendimiento", label: "Rendimiento" },
    ],
    match: ["/semana", "/dia", "/senales", "/universo", "/graficos", "/alertas", "/regimen", "/cartera", "/rendimiento", "/ticker"],
  },
  {
    id: "patrimonio",
    label: "Patrimonio",
    href: "/patrimonio",
    pages: [
      { href: "/patrimonio", label: "Resumen" },
      { href: "/patrimonio/riesgo", label: "Riesgo" },
      { href: "/patrimonio/analizador", label: "Analizador" },
      { href: "/patrimonio/aportar", label: "Aportar" },
      { href: "/patrimonio/objetivo", label: "Objetivo" },
      { href: "/patrimonio/diario", label: "Diario" },
      { href: "/patrimonio/informe", label: "Informe" },
      { href: "/patrimonio/fiscal", label: "Fiscal" },
    ],
    match: ["/patrimonio"],
  },
  {
    id: "sistema",
    label: "Sistema",
    href: "/estado",
    pages: [
      { href: "/estado", label: "Estado" },
      { href: "/ajustes", label: "Ajustes" },
    ],
    match: ["/estado", "/ajustes"],
  },
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

export function activeSection(path: string): NavSection {
  return SECTIONS.find((s) => s.match.some((m) => under(path, m))) ?? (SECTIONS[0] as NavSection);
}

/** The most specific page of the section that contains `path` (so /patrimonio/fiscal wins over /patrimonio). */
export function activePage(path: string, section: NavSection): NavPage | undefined {
  return [...section.pages].sort((a, b) => b.href.length - a.href.length).find((p) => under(path, p.href));
}
