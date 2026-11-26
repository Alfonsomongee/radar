// Monte Carlo fan: 5–95 % and 25–75 % bands, the median and the money put in. Plain SVG (server).
import { eur } from "@/lib/format";
import type { MonteCarlo } from "@/lib/wealth/risk";

const W = 640;
const H = 260;
const L = 64;
const B = 24;

export function FanChart({ mc }: { mc: MonteCarlo }) {
  const n = mc.years.length - 1;
  const hi = Math.max(...mc.p95, ...mc.invested);
  const lo = Math.min(0, ...mc.p5);
  const x = (i: number) => L + ((W - L - 8) * i) / Math.max(n, 1);
  const y = (v: number) => 8 + (H - B - 8) * (1 - (v - lo) / (hi - lo || 1));
  const band = (a: number[], b: number[]) => `M${a.map((v, i) => `${x(i)},${y(v)}`).join("L")}L${[...b].reverse().map((v, i) => `${x(n - i)},${y(v)}`).join("L")}Z`;
  const line = (a: number[]) => `M${a.map((v, i) => `${x(i)},${y(v)}`).join("L")}`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (hi - lo) * f);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Proyección del patrimonio: percentiles 5, 25, 50, 75 y 95 por año">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - 8} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth={1} />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
            {eur(t)}
          </text>
        </g>
      ))}
      {mc.years.map((yr, i) => (
        <text key={yr} x={x(i)} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">
          {yr === 0 ? "hoy" : `${yr} a`}
        </text>
      ))}
      <path d={band(mc.p95, mc.p5)} className="fill-foreground/[0.06]" />
      <path d={band(mc.p75, mc.p25)} className="fill-foreground/[0.12]" />
      <path d={line(mc.invested)} fill="none" className="stroke-muted-foreground" strokeWidth={1.25} strokeDasharray="4 4" />
      <path d={line(mc.p50)} fill="none" className="stroke-foreground" strokeWidth={2} />
    </svg>
  );
}
