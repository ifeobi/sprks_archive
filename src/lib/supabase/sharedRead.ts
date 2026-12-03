"use client";

/* Shared single-flight read — the lightweight analog of pendingStatusStore for
 * one-shot reads that fire more than once per chat open (the contact-intel
 * dossier and the sender-identity banner each mount / re-run and refetch the
 * SAME rows for the same conversation). Collapses those into ONE in-flight
 * request whose result every caller shares, plus a short TTL so a StrictMode
 * double-mount or a dep-churn re-run right after rides the cached value instead
 * of hitting the wire again.
 *
 * CLIENT-ONLY by construction: a module singleton cache is correct in the
 * browser (one operator, short-lived) but WRONG on the server (cross-request
 * bleed), so this is only ever wired at client call sites — never inside a repo
 * function a server route also calls.
 *
 * `force` bypasses + clears the entry (a manual refresh / a read taken right
 * after a mutation that changed the row). */

export interface SharedRead<T> {
  (key: string, fetcher: () => Promise<T>, opts?: { force?: boolean }): Promise<T>;
  /** Drop a key so the next read refetches (e.g. after a mutation). */
  invalidate(key: string): void;
}

export function makeSharedRead<T>(ttlMs = 6000): SharedRead<T> {
  const inflight = new Map<string, Promise<T>>();
  const cache = new Map<string, { at: number; value: T }>();
  /* Monotonic per-key generation. A read may only write its result into the
   * cache (or clear the in-flight slot) while its OWN generation is still the
   * current one; `force` and `invalidate` bump it.
   *
   * Without this, an orphaned read lands its stale answer AFTER the fresh one:
   * the banner mounts and starts P1, the operator sends an identity ask, the
   * refresh forces P2, P2 resolves first and caches the new state — then P1
   * resolves and overwrites it with the pre-ask value, which every caller then
   * reads for the rest of the TTL. Same shape for the contact-intel reload. */
  const generation = new Map<string, number>();

  const invalidateKey = (key: string) => {
    inflight.delete(key);
    cache.delete(key);
    generation.set(key, (generation.get(key) ?? 0) + 1);
  };

  /* Entries are only useful for `ttlMs`, but nothing ever removed them, so a long
     session that opened many threads retained one dossier/identity object per
     key for as long as the tab lived. Sweep the expired ones whenever the map
     grows past a sane working set (a few threads' worth), and if they were all
     still fresh, drop the oldest — the cache is a de-dupe window, not storage. */
  const MAX_ENTRIES = 64;
  const trim = () => {
    if (cache.size <= MAX_ENTRIES) return;
    const now = Date.now();
    for (const [k, v] of cache) if (now - v.at >= ttlMs) cache.delete(k);
    // Map iterates in insertion order, so this drops the longest-held entries.
    for (const k of cache.keys()) {
      if (cache.size <= MAX_ENTRIES) break;
      cache.delete(k);
    }
  };

  const read = ((key: string, fetcher: () => Promise<T>, opts?: { force?: boolean }) => {
    if (opts?.force) {
      invalidateKey(key);
    } else {
      const inf = inflight.get(key);
      if (inf) return inf; // ride the in-flight request
      const c = cache.get(key);
      if (c && Date.now() - c.at < ttlMs) return Promise.resolve(c.value); // fresh
    }
    const myGeneration = generation.get(key) ?? 0;
    const stillCurrent = () => (generation.get(key) ?? 0) === myGeneration;
    const p = fetcher().then(
      (value) => {
        /* Superseded reads resolve their own awaiters but touch nothing shared. */
        if (stillCurrent()) {
          cache.set(key, { at: Date.now(), value });
          inflight.delete(key);
          trim();
        }
        return value;
      },
      (err) => {
        /* A failure caches nothing — the next call retries. */
        if (stillCurrent()) inflight.delete(key);
        throw err;
      },
    );
    inflight.set(key, p);
    return p;
  }) as SharedRead<T>;

  read.invalidate = invalidateKey;

  return read;
}
