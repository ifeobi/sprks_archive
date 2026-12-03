/* ═══ Frecency — usage-weighted section ranking ═══
   Tracks how often and how recently each nav section is visited.
   Score = frequency × recency_weight, where recency decays by half
   every 7 days. Persisted in localStorage. */

const STORAGE_KEY = "sprks.frecency.v1";
const HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000; // 90 days — prune stale entries

type FrecencyEntry = {
  /** Number of visits. */
  count: number;
  /** Timestamp of last visit. */
  lastMs: number;
};

type FrecencyStore = Record<string, FrecencyEntry>;

function load(): FrecencyStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as FrecencyStore;
  } catch {
    return {};
  }
}

function save(store: FrecencyStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* quota exceeded — silent */
  }
}

/** Remove entries older than MAX_AGE_MS to prevent unbounded growth. */
function prune(store: FrecencyStore): FrecencyStore {
  const cutoff = Date.now() - MAX_AGE_MS;
  const pruned: FrecencyStore = {};
  for (const [id, entry] of Object.entries(store)) {
    if (entry.lastMs >= cutoff) pruned[id] = entry;
  }
  return pruned;
}

/** Record a navigation event. Call on every handleNavigate in Chrome. */
export function recordVisit(navId: string): void {
  let store = load();
  store = prune(store); // clean up stale entries on each visit
  store[navId] = {
    count: (store[navId]?.count ?? 0) + 1,
    lastMs: Date.now(),
  };
  save(store);
}

/** Compute frecency score for a single entry.
    score = count × 2^(-(now - lastMs) / halfLife)
    Recent visits dominate; old visits decay exponentially. */
function score(entry: FrecencyEntry): number {
  const ageMs = Date.now() - entry.lastMs;
  const decay = Math.pow(2, -ageMs / HALF_LIFE_MS);
  return entry.count * decay;
}

/** Return the top N nav IDs ranked by frecency score, descending. */
export function topByFrecency(n: number): string[] {
  const store = load();
  const entries = Object.entries(store);
  if (entries.length === 0) return [];
  return entries
    .map(([id, entry]) => ({ id, score: score(entry) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((e) => e.id);
}

/** Get the frecency store for display purposes (e.g. Settings debug). */
export function getFrecencyStore(): FrecencyStore {
  return load();
}
