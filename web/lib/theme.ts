// Theme: "system" (default), "light" or "dark", stored in localStorage and applied as the
// `dark` class on <html> before the first paint (see THEME_SCRIPT in app/layout.tsx).

export type ThemeChoice = "system" | "light" | "dark";
export const THEME_KEY = "radar-theme";

/** Inline script for <head>: no flash of the wrong theme, follows the system while on "system". */
export const THEME_SCRIPT = `(function(){try{var k="${THEME_KEY}";var m=window.matchMedia("(prefers-color-scheme: dark)");var a=function(){var t=localStorage.getItem(k)||"system";document.documentElement.classList.toggle("dark",t==="dark"||(t==="system"&&m.matches));};a();m.addEventListener("change",a);window.__radarTheme=a;}catch(e){}})();`;

/** True when the page is drawn dark (client only). */
export function isDark(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

/** Chart colours that match the CSS tokens (canvas charts cannot read CSS variables). */
export function chartPalette(dark: boolean) {
  return dark
    ? { ink: "#f5f5f5", muted: "#8f8f8f", faint: "#3a3a3a", grid: "#1c1c1c", text: "#a3a3a3", gain: "#4fbf87", loss: "#f0685b", gainSoft: "rgba(79,191,135,0.35)", lossSoft: "rgba(240,104,91,0.35)", area: "rgba(245,245,245,0.08)" }
    : { ink: "#000000", muted: "#7a7a7a", faint: "#c9c9c9", grid: "#f2f2f2", text: "#6b6b6b", gain: "#0f7a4a", loss: "#c8372d", gainSoft: "rgba(15,122,74,0.3)", lossSoft: "rgba(200,55,45,0.3)", area: "rgba(0,0,0,0.05)" };
}

export type ChartColor = "ink" | "muted" | "faint" | "gain" | "loss" | (string & {});

/** A semantic chart colour name ("ink", "gain"...) or a literal CSS colour. */
export function chartColor(c: ChartColor, dark: boolean): string {
  const p = chartPalette(dark) as Record<string, string>;
  return p[c] ?? c;
}
