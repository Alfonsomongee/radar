// Five-block radar (quality, value, safety, momentum, trend): Φ(z) as a percentile.

const BLOCKS = [
  ["quality", "Calidad"],
  ["value", "Valor"],
  ["safety", "Seguridad"],
  ["momentum", "Momentum"],
  ["trend", "Tendencia"],
] as const;

/** Standard normal CDF (Abramowitz-Stegun 7.1.26), enough for display. */
export function phi(z: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export function BlockRadar({ z }: { z: Record<string, number | null> | null }) {
  const R = 90;
  const cx = 130;
  const cy = 115;
  const pt = (i: number, r: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / BLOCKS.length;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
  };
  const vals = BLOCKS.map(([k]) => (z?.[k] === null || z?.[k] === undefined ? null : phi(z[k] as number)));
  const poly = vals.map((v, i) => pt(i, R * (v ?? 0)).join(",")).join(" ");
  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 260 230" className="h-56 w-64" role="img" aria-label="Radar de bloques">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <polygon key={f} points={BLOCKS.map((_, i) => pt(i, R * f).join(",")).join(" ")} className="fill-none stroke-border" />
        ))}
        {BLOCKS.map(([k, label], i) => {
          const [x, y] = pt(i, R + 14);
          return (
            <text key={k} x={x} y={y} textAnchor="middle" dominantBaseline="middle" className="fill-current text-[10px]">
              {label}
            </text>
          );
        })}
        <polygon points={poly} className="fill-foreground/10 stroke-foreground" />
      </svg>
      <table className="text-sm tabular-nums">
        <tbody>
          {BLOCKS.map(([k, label], i) => (
            <tr key={k}>
              <td className="pr-3">{label}</td>
              <td className="pr-3 text-right">z {z?.[k] === null || z?.[k] === undefined ? "N/A" : (z[k] as number).toFixed(2)}</td>
              <td className="text-right">{vals[i] === null ? "" : `P${Math.round((vals[i] as number) * 100)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
