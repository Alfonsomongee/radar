import { DEFAULT_WATCHLIST, loadWatchlist, resetWatchlist, saveWatchlist, WATCHLIST_KEY } from "@/lib/charts/watchlist";

// Browser-side store of the watchlist (one versioned `localStorage` key). Nothing is sent anywhere. Shaped for `useSyncExternalStore`: `getWatchlist` returns the SAME
// array until the stored text changes (also when another tab edits it); the server snapshot is the first-run list.

export const SERVER_WATCHLIST: string[] = [...DEFAULT_WATCHLIST];
const listeners = new Set<() => void>();
let cache: { raw: string | null; list: string[] } | null = null;
let memoryOnly: string[] | null = null; // when localStorage refuses to write (private mode, quota)

const storage = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function getWatchlist(): string[] {
  if (memoryOnly) return memoryOnly;
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(WATCHLIST_KEY) ?? null;
  } catch {
    raw = null;
  }
  if (cache && cache.raw === raw) return cache.list;
  const list = raw === null ? SERVER_WATCHLIST : loadWatchlist(storage());
  cache = { raw, list };
  return list;
}

const notify = () => {
  cache = null;
  for (const l of listeners) l();
};

export function setWatchlist(list: string[]): void {
  if (saveWatchlist(storage(), list)) memoryOnly = null;
  else memoryOnly = list;
  notify();
}

export function resetWatchlistStore(): void {
  memoryOnly = null;
  resetWatchlist(storage());
  notify();
}

export function subscribeWatchlist(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === WATCHLIST_KEY) {
      cache = null;
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}
