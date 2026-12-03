"use client";

/* Activity page hooks — one generic buffered-list hook (used by all three
 * lenses) + a facets hook. The buffered tail NEVER yanks the page: new events
 * poll into a hidden buffer and surface only as a "N new — show" pill; applying
 * refreshes the top (fold counts update; Dossier resorts). Pausing freezes both
 * new rows and fold boundaries (the poll is gated on !paused). 8s cadence.
 *
 * These are page-only; the shared per-record HistoryDrawer keeps its own
 * useRecordHistory (untouched). */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ActivityFilter, Facets, FeedRow, DossierCard, FeedCursor, CardCursor } from "./activityTypes";
import type { HistoryRow } from "./humanize";
import { fetchFeed, fetchEvents, fetchDossier, fetchFacets, fetchSubjectCutover } from "./activityClient";

type Page<T, C> = { rows: T[]; nextCursor: C };

export type BufferedList<T> = {
  items: T[];
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
  pendingCount: number;
  applyPending: () => void;
  paused: boolean;
  setPaused: (p: boolean) => void;
};

function useBufferedList<T, C>(args: {
  filterKey: string;
  limit: number;
  fetchPage: (cursor: C | null) => Promise<Page<T, C>>;
  keyOf: (item: T) => string;
  /** strictly-newer compare: a is newer than b */
  isNewer: (a: T, b: T) => boolean;
  liveTail: boolean;
  pollMs: number;
  /** false = lens not active yet — don't fetch (keeps page load to the active
      lens + facets instead of four concurrent heavy scans). Items persist
      across disable so switching back is instant. */
  enabled: boolean;
}): BufferedList<T> {
  const { filterKey, limit, fetchPage, keyOf, isNewer, liveTail, pollMs, enabled } = args;
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<C | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const buffer = useRef<Page<T, C> | null>(null);
  const reqSeq = useRef(0);
  // keep a stable ref to the fetcher so the poll effect isn't torn down each render
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  const loadFirst = useCallback(async () => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setError(null);
    setPendingCount(0);
    try {
      const page = await fetchRef.current(null);
      if (seq !== reqSeq.current) return;
      setItems(page.rows);
      setCursor(page.nextCursor);
      setHasMore(page.rows.length >= limit && Boolean(page.nextCursor));
      buffer.current = page;
      setLoading(false);
    } catch (e) {
      if (seq !== reqSeq.current) return;
      setError(e instanceof Error ? e.message : "load failed");
      setLoading(false);
    }
  }, [limit]);

  // Load on filter change — but only while enabled; when a lens becomes
  // active later, load then (once per filterKey).
  const loadedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    if (loadedKeyRef.current === filterKey) return;
    loadedKeyRef.current = filterKey;
    void loadFirst();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, enabled]);

  const loadMore = useCallback(async () => {
    if (!cursor) return;
    const seq = ++reqSeq.current;
    setLoading(true);
    try {
      const page = await fetchRef.current(cursor);
      if (seq !== reqSeq.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map(keyOf));
        return [...prev, ...page.rows.filter((r) => !seen.has(keyOf(r)))];
      });
      setCursor(page.nextCursor);
      setHasMore(page.rows.length >= limit && Boolean(page.nextCursor));
      setLoading(false);
    } catch (e) {
      if (seq !== reqSeq.current) return;
      setError(e instanceof Error ? e.message : "load failed");
      setLoading(false);
    }
  }, [cursor, keyOf, limit]);

  // buffered live tail
  useEffect(() => {
    if (!liveTail || paused || !enabled) return;
    let stop = false;
    const tick = async () => {
      try {
        const page = await fetchRef.current(null);
        if (stop) return;
        buffer.current = page;
        setItems((cur) => {
          if (cur.length === 0) {
            // nothing on screen to disturb — surface immediately
            setCursor(page.nextCursor);
            setHasMore(page.rows.length >= limit && Boolean(page.nextCursor));
            setPendingCount(0);
            return page.rows;
          }
          const top = cur[0];
          const fresh = page.rows.filter((r) => isNewer(r, top)).length;
          setPendingCount(fresh);
          return cur; // never mutate under the reader
        });
      } catch {
        /* transient — next tick retries */
      }
    };
    const h = setInterval(tick, pollMs);
    return () => {
      stop = true;
      clearInterval(h);
    };
  }, [liveTail, paused, pollMs, limit, isNewer, filterKey, enabled]);

  const applyPending = useCallback(() => {
    const page = buffer.current;
    if (!page) return;
    setItems(page.rows);
    setCursor(page.nextCursor);
    setHasMore(page.rows.length >= limit && Boolean(page.nextCursor));
    setPendingCount(0);
  }, [limit]);

  return {
    items,
    loading,
    error,
    hasMore,
    loadMore,
    reload: () => void loadFirst(),
    pendingCount,
    applyPending,
    paused,
    setPaused,
  };
}

function feedNewer(a: FeedRow, b: FeedRow): boolean {
  if (a.at !== b.at) return a.at > b.at;
  return a.headId > b.headId;
}
function feedKey(r: FeedRow): string {
  // Per-business-day rollups carry head_id=0, so they'd all collapse to the key
  // "0" and "Show older" would drop every one past page 1 — key them by their day
  // instead, same as machine_day (review 2026-07-23).
  if (r.kind === "machine_day") return "M:" + (r.bizDay ?? r.at);
  if (r.kind === "message_day") return "MD:" + (r.bizDay ?? r.at);
  return String(r.headId);
}

export function useLogbook(
  filter: ActivityFilter,
  opts: {
    showMachine?: boolean;
    rollMessages?: boolean;
    liveTail?: boolean;
    pollMs?: number;
    enabled?: boolean;
  } = {},
) {
  const filterKey = JSON.stringify({ f: filter, m: opts.showMachine, r: opts.rollMessages });
  const showMachine = opts.showMachine ?? false;
  const rollMessages = opts.rollMessages ?? false;
  const fetchPage = useCallback(
    (cursor: FeedCursor) =>
      fetchFeed(filter, { showMachine, rollMessages, cursor: cursor ?? undefined, limit: 60 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterKey],
  );
  return useBufferedList<FeedRow, FeedCursor>({
    filterKey,
    limit: 60,
    fetchPage,
    keyOf: feedKey,
    isNewer: feedNewer,
    liveTail: opts.liveTail ?? false,
    pollMs: opts.pollMs ?? 8000,
    enabled: opts.enabled ?? true,
  });
}

function eventNewer(a: HistoryRow, b: HistoryRow): boolean {
  if (a.at !== b.at) return a.at > b.at;
  return a.id > b.id;
}

export function useLedger(
  filter: ActivityFilter,
  opts: { liveTail?: boolean; pollMs?: number; enabled?: boolean } = {},
) {
  const filterKey = JSON.stringify({ f: filter, lens: "ledger" });
  const fetchPage = useCallback(
    (cursor: FeedCursor) => fetchEvents(filter, { cursor: cursor ?? undefined, limit: 100 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterKey],
  );
  return useBufferedList<HistoryRow, FeedCursor>({
    filterKey,
    limit: 100,
    fetchPage,
    keyOf: (r) => String(r.id),
    isNewer: eventNewer,
    liveTail: opts.liveTail ?? false,
    pollMs: opts.pollMs ?? 8000,
    enabled: opts.enabled ?? true,
  });
}

function cardNewer(a: DossierCard, b: DossierCard): boolean {
  if (a.lastAt !== b.lastAt) return a.lastAt > b.lastAt;
  return a.groupKey > b.groupKey;
}

export function useDossier(
  filter: ActivityFilter,
  opts: { liveTail?: boolean; pollMs?: number; enabled?: boolean } = {},
) {
  const filterKey = JSON.stringify({ f: filter, lens: "dossier" });
  const fetchPage = useCallback(
    (cursor: CardCursor) =>
      fetchDossier(filter, { cursor: cursor ?? undefined, limit: 40 }).then((r) => ({
        rows: r.cards,
        nextCursor: r.nextCursor,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterKey],
  );
  return useBufferedList<DossierCard, CardCursor>({
    filterKey,
    limit: 40,
    fetchPage,
    keyOf: (c) => c.groupKey,
    isNewer: cardNewer,
    liveTail: opts.liveTail ?? false,
    pollMs: opts.pollMs ?? 8000,
    enabled: opts.enabled ?? true,
  });
}

/* Per-subject-kind cutover watermark — a global system constant (deploy dates),
 * so it is fetched once and module-cached. The subject feeds read it to place the
 * clean seam between the pre-cutover client-store lane and the spine lane. */
let cutoverCache: Record<string, string> | null = null;
export function useSubjectCutover(kind: string): { at: string | null; loading: boolean } {
  const [map, setMap] = useState<Record<string, string> | null>(cutoverCache);
  const [loading, setLoading] = useState(cutoverCache === null);
  useEffect(() => {
    if (cutoverCache) {
      setMap(cutoverCache);
      setLoading(false);
      return;
    }
    let stop = false;
    fetchSubjectCutover()
      .then((m) => {
        cutoverCache = m;
        if (!stop) {
          setMap(m);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!stop) setLoading(false);
      });
    return () => {
      stop = true;
    };
  }, []);
  return { at: map?.[kind] ?? null, loading };
}

/* Facets (WHO / WHAT / total / since) for the filter band. Refetched on filter
 * change; the WHO/WHAT dimensions each ignore their own filter server-side. */
export function useActivityFacets(filter: ActivityFilter): {
  facets: Facets;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const filterKey = JSON.stringify(filter);
  const [facets, setFacets] = useState<Facets>({
    who: [],
    what: {},
    total: 0,
    machineTotal: 0,
    since: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const seqRef = useRef(0);
  useEffect(() => {
    const seq = ++seqRef.current;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const f = await fetchFacets(JSON.parse(filterKey));
        if (seq === seqRef.current) {
          setFacets(f);
          setLoading(false);
        }
      } catch (e) {
        if (seq === seqRef.current) {
          setError(e instanceof Error ? e.message : "load failed");
          setLoading(false);
        }
      }
    };
    void run();
  }, [filterKey, nonce]);
  return useMemo(
    () => ({ facets, loading, error, reload: () => setNonce((n) => n + 1) }),
    [facets, loading, error],
  );
}
