import { type Drawing, drawingsKey, loadDrawings, saveDrawings } from "@/lib/charts/drawings";

// Browser-side store of the drawings (one `localStorage` key per symbol, ADR-0018 §C2). Nothing is sent anywhere: zero writes to Supabase.
// Shaped for `useSyncExternalStore`: `getDrawings` returns the SAME array until the stored text changes (also when another tab edits it).

export const NO_DRAWINGS: Drawing[] = [];
type Entry = { raw: string | null; list: Drawing[] };
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
let memoryOnly: Map<string, Drawing[]> | null = null; // used when localStorage refuses to write (private mode, quota)

const storage = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function getDrawings(symbol: string): Drawing[] {
  const mem = memoryOnly?.get(symbol);
  if (mem) return mem;
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(drawingsKey(symbol)) ?? null;
  } catch {
    raw = null;
  }
  const hit = cache.get(symbol);
  if (hit && hit.raw === raw) return hit.list;
  const list = raw === null ? NO_DRAWINGS : loadDrawings(storage(), symbol);
  cache.set(symbol, { raw, list });
  return list;
}

export function setDrawings(symbol: string, list: Drawing[]): void {
  if (saveDrawings(storage(), symbol, list)) memoryOnly?.delete(symbol);
  else (memoryOnly ??= new Map()).set(symbol, list);
  cache.delete(symbol);
  for (const l of listeners) l();
}

export function subscribeDrawings(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith("radar:charts:drawings:")) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}
