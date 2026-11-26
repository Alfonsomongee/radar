import { pct } from "@/lib/format";

// Greys from ink to faint: categories are told apart by shade, colour stays reserved for gains/losses.
const SHADES = ["bg-foreground", "bg-foreground/70", "bg-foreground/45", "bg-foreground/25", "bg-foreground/12"];

/** One horizontal stacked bar with its legend: the share of each part of a whole. */
export function AllocationBar({ parts, label }: { parts: { key: string; label: string; value: number }[]; label: string }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  const rows = parts.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  if (total <= 0) return null;
  return (
    <figure className="flex flex-col gap-3">
      <div role="img" aria-label={`${label}: ${rows.map((r) => `${r.label} ${pct(r.value / total)}`).join(", ")}`} className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full">
        {rows.map((r, i) => (
          <div key={r.key} className={SHADES[Math.min(i, SHADES.length - 1)]} style={{ width: `${(100 * r.value) / total}%` }} />
        ))}
      </div>
      <figcaption className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {rows.map((r, i) => (
          <span key={r.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={`size-2 rounded-full ${SHADES[Math.min(i, SHADES.length - 1)]}`} />
            {r.label} <span className="text-muted-foreground tabular-nums">{pct(r.value / total)}</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
