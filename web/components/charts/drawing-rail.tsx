"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { COLOR_IDS, COLOR_LABEL, DRAWING_COLORS, type Drawing } from "@/lib/charts/drawings";
import type { DrawingsApi, Tool } from "./use-drawings";

const Svg = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const ICON: Record<Tool, ReactNode> = {
  cursor: (
    <Svg>
      <path d="M5 3l11 6.5-4.8 1.3L9 15.5z" />
    </Svg>
  ),
  hline: (
    <Svg>
      <path d="M2 10h16" />
      <circle cx="10" cy="10" r="2" fill="currentColor" />
    </Svg>
  ),
  trend: (
    <Svg>
      <path d="M4 15L16 5" />
      <circle cx="4" cy="15" r="1.8" />
      <circle cx="16" cy="5" r="1.8" />
    </Svg>
  ),
  rect: (
    <Svg>
      <rect x="3.5" y="5.5" width="13" height="9" rx="1" />
    </Svg>
  ),
  frvp: (
    <Svg>
      <path d="M3.5 3.5v13M3.5 5h8M3.5 8h11M3.5 11h6M3.5 14h4" />
      <path d="M16.5 3.5v13" strokeDasharray="2 2" />
    </Svg>
  ),
  fib: (
    <Svg>
      <path d="M3 4h14M3 8h14M3 12h14M3 16h14" />
      <path d="M5 16L15 4" strokeDasharray="2 2" />
    </Svg>
  ),
};
const TOOL: { id: Tool; label: string; hint: string }[] = [
  { id: "cursor", label: "Cursor", hint: "Selecciona, arrastra y edita dibujos (Esc)" },
  { id: "hline", label: "Línea horizontal", hint: "Un clic: fija un nivel de precio" },
  { id: "trend", label: "Línea de tendencia", hint: "Dos clics: segmento entre dos puntos" },
  { id: "rect", label: "Zona", hint: "Dos clics: bloque de soporte, resistencia o acumulación" },
  { id: "frvp", label: "Perfil fijo (FRVP)", hint: "Dos clics: perfil de volumen de las velas entre ambas (POC, VAH y VAL); se recalcula en cada temporalidad. Se pueden dibujar varios" },
  { id: "fib", label: "Fibonacci", hint: "Dos clics: retroceso de Fibonacci entre el punto A (1) y el punto B (0); cálculo logarítmico si el gráfico está en escala log" },
];
const KIND_LABEL: Record<Drawing["kind"], string> = { hline: "Línea horizontal", trend: "Tendencia", rect: "Zona", fib: "Fibonacci", frvp: "Perfil fijo" };

const rail = (on: boolean) => `grid size-8 place-items-center rounded ${on ? "bg-foreground text-background" : "hover:bg-muted"} disabled:opacity-35 disabled:hover:bg-transparent`;

/** Popover opening to the right of a rail button. */
function Side({ trigger, children }: { trigger: (toggle: () => void, open: boolean) => ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {trigger(() => setOpen((o) => !o), open)}
      {open && <div className="bg-background absolute top-0 left-full z-40 ml-1.5 rounded-md border p-2 shadow-lg">{children}</div>}
    </div>
  );
}

const Sep = () => <span aria-hidden className="bg-border my-0.5 h-px w-5" />;

/** Vertical rail of drawing tools on the left of the chart: icon-only buttons with tooltips. Drawings live only in this browser (`localStorage`); nothing goes to Supabase. */
export function DrawingRail({ api }: { api: DrawingsApi }) {
  const count = api.list.length;
  const color = api.selected?.color ?? api.color;
  return (
    <div className="bg-background flex w-10 shrink-0 flex-col items-center gap-1 rounded-md border p-1" role="toolbar" aria-orientation="vertical" aria-label="Herramientas de dibujo">
      {TOOL.map((t) => (
        <button key={t.id} type="button" aria-pressed={api.tool === t.id} aria-label={t.label} title={`${t.label}. ${t.hint}`} onClick={() => api.setTool(t.id)} className={rail(api.tool === t.id)}>
          {ICON[t.id]}
        </button>
      ))}
      <Sep />
      <button type="button" aria-pressed={api.magnet} aria-label="Imán OHLC" onClick={api.toggleMagnet} className={rail(api.magnet)} title="Imán OHLC: engancha el punto al precio exacto más cercano (apertura, máximo, mínimo o cierre) de la vela. Mantén Shift para activarlo mientras dibujas o arrastras">
        <Svg>
          <path d="M4 3h3.5v7a2.5 2.5 0 005 0V3H16v7a6 6 0 01-12 0z" />
          <path d="M4 6.5h3.5M12.5 6.5H16" />
        </Svg>
      </button>
      <Side
        trigger={(toggle) => (
          <button type="button" aria-label="Color del dibujo" title="Color del dibujo (o del seleccionado)" onClick={toggle} className={rail(false)}>
            <span className="size-4 rounded-full border" style={{ backgroundColor: DRAWING_COLORS[color] }} />
          </button>
        )}
      >
        <div className="flex gap-1.5" role="group" aria-label="Color">
          {COLOR_IDS.map((c) => (
            <button key={c} type="button" aria-label={`Color ${COLOR_LABEL[c].toLowerCase()}`} aria-pressed={color === c} title={COLOR_LABEL[c]} onClick={() => api.setColor(c)} style={{ backgroundColor: DRAWING_COLORS[c] }} className={`size-6 rounded-full border-2 ${color === c ? "border-foreground" : "border-transparent"}`} />
          ))}
        </div>
      </Side>
      <Sep />
      <button type="button" aria-label="Deshacer" onClick={api.undo} disabled={!api.canUndo} className={rail(false)} title="Deshacer el último cambio (Ctrl+Z)">
        <Svg>
          <path d="M7 4L3.5 7.5 7 11" />
          <path d="M3.5 7.5H12a4.5 4.5 0 010 9H8" />
        </Svg>
      </button>
      <button type="button" aria-label="Borrar dibujo seleccionado" onClick={api.deleteSelected} disabled={!api.selected} className={rail(false)} title="Borrar el dibujo seleccionado (Supr)">
        <Svg>
          <path d="M4 6h12M8 6V4h4v2M5.5 6l.8 10h7.4l.8-10" />
        </Svg>
      </button>
      <Side
        trigger={(toggle) => (
          <button type="button" aria-label={`Borrar todos los dibujos (${count})`} onClick={toggle} disabled={count === 0} className={`${rail(false)} relative`} title="Borrar todos los dibujos de este valor (se puede deshacer)">
            <Svg>
              <path d="M3 5h9M3 9h6M3 13h4" />
              <path d="M12 12l5 5M17 12l-5 5" />
            </Svg>
            {count > 0 && <span className="bg-foreground text-background absolute -top-0.5 -right-0.5 rounded-full px-1 text-[9px] leading-4">{count}</span>}
          </button>
        )}
      >
        <ClearAll count={count} onConfirm={api.clearAll} />
      </Side>
    </div>
  );
}

function ClearAll({ count, onConfirm }: { count: number; onConfirm: () => void }) {
  return (
    <div role="alertdialog" aria-label="Confirmar borrado" className="flex w-44 flex-col gap-2 text-sm">
      <span>
        ¿Borrar {count} {count === 1 ? "dibujo" : "dibujos"}?
      </span>
      <span className="text-muted-foreground text-xs">Puedes deshacerlo con Ctrl+Z.</span>
      <button type="button" onClick={onConfirm} className="bg-foreground text-background rounded px-2 py-1">
        Sí, borrar
      </button>
    </div>
  );
}

/** Floating strip over the chart: what the active tool wants next, or the options of the selected drawing (colour, ray / extend / dashed, delete). */
export function DrawingOverlay({ api }: { api: DrawingsApi }) {
  const sel = api.selected;
  const toolMeta = TOOL.find((t) => t.id === api.tool);
  if (api.tool !== "cursor" && toolMeta) {
    const step = api.tool === "hline" ? "pincha el precio del nivel" : api.pending ? (api.tool === "fib" ? "pincha el punto B (nivel 0)" : api.tool === "frvp" ? "pincha la última vela del rango" : "pincha el segundo punto") : api.tool === "rect" ? "pincha la primera esquina" : api.tool === "fib" ? "pincha el punto A (nivel 1)" : api.tool === "frvp" ? "pincha la primera vela del rango" : "pincha el primer punto";
    return (
      <div role="status" className="bg-background/90 absolute top-2 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border px-3 py-1 text-xs shadow backdrop-blur">
        <strong>{toolMeta.label}:</strong> {step}
        <span className="text-muted-foreground">· Esc cancela{api.magnet ? " · imán activo" : ""}</span>
      </div>
    );
  }
  if (!sel) return null;
  const flag = (on: boolean) => `rounded border px-2 py-0.5 text-xs ${on ? "bg-foreground text-background" : "hover:bg-muted"}`;
  return (
    <div className="bg-background/95 absolute top-2 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border px-2.5 py-1 text-xs shadow backdrop-blur" role="toolbar" aria-label="Opciones del dibujo seleccionado">
      <span className="font-medium">{KIND_LABEL[sel.kind]}</span>
      <div className="flex gap-1" role="group" aria-label="Color">
        {COLOR_IDS.map((c) => (
          <button key={c} type="button" aria-label={`Color ${COLOR_LABEL[c].toLowerCase()}`} aria-pressed={sel.color === c} title={COLOR_LABEL[c]} onClick={() => api.setColor(c)} style={{ backgroundColor: DRAWING_COLORS[c] }} className={`size-4 rounded-full border-2 ${sel.color === c ? "border-foreground" : "border-transparent"}`} />
        ))}
      </div>
      {sel.kind === "hline" && (
        <button type="button" aria-pressed={sel.dashed} onClick={() => api.patchSelected((d) => (d.kind === "hline" ? { ...d, dashed: !d.dashed } : d))} className={flag(sel.dashed)}>
          Discontinua
        </button>
      )}
      {sel.kind === "trend" && (
        <button type="button" aria-pressed={sel.ray} onClick={() => api.patchSelected((d) => (d.kind === "trend" ? { ...d, ray: !d.ray } : d))} className={flag(sel.ray)} title="Prolonga la línea a la derecha">
          Rayo →
        </button>
      )}
      {sel.kind === "rect" && (
        <button type="button" aria-pressed={sel.extend} onClick={() => api.patchSelected((d) => (d.kind === "rect" ? { ...d, extend: !d.extend } : d))} className={flag(sel.extend)} title="Prolonga la zona a la derecha">
          Extender →
        </button>
      )}
      {sel.kind === "frvp" && (
        <button type="button" aria-pressed={sel.extendPoc} onClick={() => api.patchSelected((d) => (d.kind === "frvp" ? { ...d, extendPoc: !d.extendPoc } : d))} className={flag(sel.extendPoc)} title="Prolonga la línea del POC hasta el borde derecho del gráfico (vigila POC sin testear)">
          Extender POC →
        </button>
      )}
      {sel.kind === "fib" && (
        <>
          <button type="button" aria-pressed={sel.showExtensions} onClick={() => api.patchSelected((d) => (d.kind === "fib" ? { ...d, showExtensions: !d.showExtensions } : d))} className={flag(sel.showExtensions)} title="Añade los niveles de extensión 1.272 y 1.618">
            Extensiones
          </button>
          <button type="button" aria-pressed={sel.extendRight} onClick={() => api.patchSelected((d) => (d.kind === "fib" ? { ...d, extendRight: !d.extendRight } : d))} className={flag(sel.extendRight)} title="Prolonga los niveles a la derecha">
            Extender →
          </button>
          <button type="button" aria-pressed={sel.reversed} onClick={() => api.patchSelected((d) => (d.kind === "fib" ? { ...d, reversed: !d.reversed } : d))} className={flag(sel.reversed)} title="Intercambia los niveles 0 y 1">
            Invertir
          </button>
        </>
      )}
      <button type="button" onClick={api.deleteSelected} className="hover:bg-muted rounded border px-2 py-0.5 text-xs" title="Supr">
        Borrar
      </button>
    </div>
  );
}
