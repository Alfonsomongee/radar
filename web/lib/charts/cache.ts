// Per-instance TTL cache with in-flight de-duplication (best effort on serverless; one user, so enough). Failures are not cached.
export function createTtlCache<T>(ttlMs: number, now: () => number = Date.now) {
  const done = new Map<string, { at: number; value: T }>();
  const inflight = new Map<string, Promise<T>>();
  return {
    async get(key: string, load: () => Promise<T>): Promise<{ value: T; hit: boolean }> {
      const hit = done.get(key);
      if (hit && now() - hit.at < ttlMs) return { value: hit.value, hit: true };
      let p = inflight.get(key);
      if (!p) {
        p = load()
          .then((value) => {
            done.set(key, { at: now(), value });
            return value;
          })
          .finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      return { value: await p, hit: false };
    },
    clear() {
      done.clear();
      inflight.clear();
    },
  };
}
