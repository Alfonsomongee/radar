import Link from "next/link";
import { worstStatus } from "@/lib/health";
import { loadHealth } from "@/lib/health-data";

/** One line on the panel when something needs a manual run or a button press (details in /estado). */
export async function HealthBanner() {
  const checks = await loadHealth().catch(() => null);
  if (!checks) return null;
  const worst = worstStatus(checks);
  if (worst === "ok") return null;
  const n = checks.filter((c) => c.status === "error" || c.status === "aviso").length;
  const cls = worst === "error" ? "border-loss text-loss dark:text-loss" : "border-warn text-warn dark:text-warn";
  return (
    <Link href="/estado" className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>
      Estado del sistema: {n} {n === 1 ? "punto requiere" : "puntos requieren"} atención → ver /estado
    </Link>
  );
}
