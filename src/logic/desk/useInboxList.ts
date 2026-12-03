"use client";

/* Inbox list — server-side pagination + search, one page at a time.

   Replaces the old "drain the whole 2-year inbox into memory on mount"
   model that used to live in DeskStore. Each page is a direct DB fetch
   (newest-first, 2-year cutoff, filters + search applied server-side); the
   bucket counts come from the SAME filters so the "Page N / M" denominator
   is honest. Fetched rows are hydrated into DeskStore (merge, never evict)
   so the open conversation + the bucketer keep working after you page away.

   Buckets are grouped client-side from the returned page (display only) —
   paging walks the whole filtered inbox by recency. Paging through a single
   bucket to its own end (per-bucket server scoping) is a deliberate
   follow-up; so is moving the computed needs-owner / sub-tag refinements
   server-side. See briefs/inbox-auto-sorter-spec.md siblings. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Conversation } from "@/data/conversations";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { supabaseConfigured } from "@/lib/supabase/client";
import { coalesceTrailing } from "@/lib/coalesce";
import {
  fetchInboxPage,
  fetchInboxBucketCounts,
  resolveSearchContactIds,
  subscribeToConversations,
  planConversationsRealtimeFilter,
  consumeSelfWriteEcho,
  bucketOfRow,
  effectiveCategory,
  type InboxFilters,
  type InboxBucketTotals,
  type ConversationChangeEvent,
} from "@/lib/supabase/inboxRepo";

/* Bigger bite = asks the DB less often as you scroll. Paired with an early
   (background) prefetch in the list UI, a load lands before you reach it, so
   scrolling feels seamless rather than "load 50 · wait · load 50 · wait". */
export const INBOX_PAGE_SIZE = 100;
const SEARCH_DEBOUNCE_MS = 300;
const EMPTY_TOTALS: InboxBucketTotals = {
  needs_action: 0,
  needs_action_fresh: 0,
  snoozed: 0,
  caught_up: 0,
  noise: 0,
  spam: 0,
  total: 0,
};

/* Hard ceiling on a single fetch so a hung request can't spin the loading
   state forever — it rejects and falls into the retry / error path. */
const FETCH_TIMEOUT_MS = 12_000;
/* The first-page load is retried with growing backoff before any error is
   surfaced. Most blips (a dropped packet, a brief server hiccup) self-heal
   within a try or two, so the operator never sees the failure. */
const RESET_MAX_ATTEMPTS = 4;
const RESET_BACKOFF_MS = [0, 800, 1800, 3500];

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("request timed out")), ms),
    ),
  ]);
}

/* ── Remember-last-view cache ──────────────────────────────────────────────
   The last successfully-loaded first page (per operator scope) is mirrored to
   localStorage so a cold open paints the inbox INSTANTLY from it — then the
   live page overwrites it — instead of a blank wait. It also means a flaky or
   dropped connection still shows real mail rather than nothing. Best-effort:
   any read/write failure (quota, private mode, corrupt JSON) silently no-ops
   and the inbox just falls back to a normal load. */
const CACHE_PREFIX = "sprks.inbox.lastview.v1::";
const CACHE_MAX_ROWS = 60;
type CachedView = { rows: Conversation[]; totals: InboxBucketTotals };
function readLastView(scopeKey: string): CachedView | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + scopeKey);
    if (!raw) return null;
    const p = JSON.parse(raw) as { rows?: unknown; totals?: unknown };
    if (!Array.isArray(p.rows) || p.rows.length === 0) return null;
    return {
      rows: p.rows as Conversation[],
      totals: (p.totals as InboxBucketTotals) ?? EMPTY_TOTALS,
    };
  } catch {
    return null;
  }
}
function writeLastView(scopeKey: string, rows: Conversation[], totals: InboxBucketTotals) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      CACHE_PREFIX + scopeKey,
      JSON.stringify({ rows: rows.slice(0, CACHE_MAX_ROWS), totals, savedAt: Date.now() }),
    );
  } catch {
    /* quota / private mode — the cache is purely an optimisation */
  }
}

/* Append a freshly-fetched page to the rows already in hand, skipping any ids
   we already hold (windows can overlap when new mail shifts recency). Keeping
   loads append-only is what stops each "load more" from getting bigger — and
   therefore slower — the deeper the operator scrolls. */
function mergeAppend(prev: Conversation[], batch: Conversation[]): Conversation[] {
  if (prev.length === 0) return batch;
  const seen = new Set(prev.map((c) => c.id));
  const additions = batch.filter((c) => !seen.has(c.id));
  return additions.length ? [...prev, ...additions] : prev;
}

/* Does a loaded row land in an active pile (Needs action / Caught up)? Mirrors
   getConversationBucket's verdict-first logic minus the contact blocked/muted
   overlay — exactly like the server bucket count — so "loaded active" lines up
   with the `needs_action + caught_up` totals the eager-load compares against. */
function isActiveRow(c: Conversation): boolean {
  try {
    const ev = effectiveCategory(c.verdict ?? null, c.category ?? null, c.categoryConfirmed === true);
    const owes = c.categoryConfirmed === true ? undefined : (c.owes ?? undefined);
    /* Stored sender standing — the SAME 5th arg the server count and DeskStore
       bucketer pass, so this active-count mirror stays in parity. Without it a
       known sender's outreach thread buckets caught_up server-side but noise
       here, so loadedActive never reaches targetActive and the eager-loader
       keeps pulling background pages on every inbox open. */
    const standing =
      (c as { senderStanding?: { value?: string } | null }).senderStanding?.value ?? null;
    const bucket = bucketOfRow(
      String(c.state ?? "").toLowerCase(),
      Array.isArray(c.tags) ? c.tags : [],
      ev,
      owes,
      standing,
    );
    return bucket === "needs_action" || bucket === "caught_up";
  } catch {
    return false;
  }
}

/* Eager-load ceiling: how many rows we'll auto-pull in the background on open
   to complete the active piles before stopping. Bounds the work so a very large
   inbox can't drain itself — active items skew recent, so it rarely gets hit.
   Counted in ROWS (real loaded data), not page bumps — the page counter can run
   ahead of the data under React's dev double-render and trip the cap early. */
const ACTIVE_EAGER_MAX_ROWS = 900;

export type UseInboxList = {
  /** Current page's conversations (already hydrated into DeskStore). */
  rows: Conversation[];
  /** 0-based page index. */
  page: number;
  totalPages: number;
  totals: InboxBucketTotals;
  loading: boolean;
  /** False until the FIRST page fetch has resolved (success, empty, or the
   *  not-configured short-circuit). Lets the list show a loading skeleton on
   *  open instead of flashing the "no conversations match" empty state while
   *  the very first response is still in flight. */
  hasLoaded: boolean;
  /** True when the latest first-page load FAILED every retry (network, server,
   *  or timeout). Drives a "Couldn't load — Retry" panel instead of the empty
   *  state, so a failed load never reads as an empty inbox. */
  error: boolean;
  /** Re-run the first-page load from scratch (also clears `error`). */
  retry: () => void;
  /** Browser is currently offline (navigator.onLine === false). */
  offline: boolean;
  /** True while the rows on screen come from the remembered-last-view cache and
   *  the live first page hasn't resolved yet — drives an "updating…" hint. */
  fromCache: boolean;
  /** True when more conversations exist beyond what's currently loaded. */
  hasMore: boolean;
  /** Append the next page to the loaded list (no-op while loading / at end). */
  loadMore: () => void;
  filters: InboxFilters;
  /** Raw search box value (responsive); committed into filters after a pause. */
  searchInput: string;
  setSearch: (s: string) => void;
  setFilters: (patch: Partial<InboxFilters>) => void;
  setPage: (p: number) => void;
  next: () => void;
  prev: () => void;
};

export function useInboxList(): UseInboxList {
  const store = useDeskStore();
  /* Hydrate via a ref — the store ctx identity changes every render, so it
     must never sit in the fetch effect's deps or the page would refetch on
     every render. Mirrors DeskStore's own loadConvMsgsRef pattern. */
  const hydrateRef = useRef(store.hydrateConversations);
  hydrateRef.current = store.hydrateConversations;
  /* Operator entity scope — resolved by DeskStore from the current user. Held
     in a ref (the array identity changes every render) and folded into the
     fetch so the paged list + counts both stay within scope. A stable string
     key drives the refetch when the operator (and thus scope) changes. */
  const allowedRef = useRef(store.inboxAllowedEntities);
  allowedRef.current = store.inboxAllowedEntities;
  const allowedKey = (store.inboxAllowedEntities ?? ["*"]).join(",");
  /* Operator per-LINE scope — the WhatsApp lines the current user may see,
     resolved by DeskStore. Same ref + stable-key machinery as entity scope so a
     grant change forces a page-0 refetch + cache-key change. undefined = no line
     narrowing (admins). The combined scopeKey drives every cache/reset/query key
     so an entity OR line scope change invalidates together. */
  const lineAllowedRef = useRef(store.inboxAllowedLineIds);
  lineAllowedRef.current = store.inboxAllowedLineIds;
  const lineAllowedKey = (store.inboxAllowedLineIds ?? ["*"]).join(",");
  const scopeKey = `${allowedKey}|${lineAllowedKey}`;
  /* Server-side entity scope for the realtime channel (W1.3): a non-"br"
     operator's conversations subscription is narrowed to `entity=in.(codes)` so
     a worker write to an entity they never list no longer wakes their inbox.
     null = unfiltered (admins + any "br"-inclusive scope, where null-entity rows
     must still arrive). Keyed on allowedKey so it's a STABLE string identity that
     only changes when the entity scope changes — driving a resubscribe (below)
     without re-running the effect every render. Line scope isn't foldable into a
     single realtime filter, so it stays governed by the post-event refetch. */
  const realtimeFilter = useMemo(
    () => planConversationsRealtimeFilter(store.inboxAllowedEntities),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allowedKey],
  );

  const [filters, setFiltersState] = useState<InboxFilters>({});
  const [searchInput, setSearchInput] = useState("");
  const [page, setPageState] = useState(0);
  const [rows, setRows] = useState<Conversation[]>([]);
  const [totals, setTotals] = useState<InboxBucketTotals>(EMPTY_TOTALS);
  const [loading, setLoading] = useState(false);
  /* First-response latch — see UseInboxList.hasLoaded. */
  const [hasLoaded, setHasLoaded] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  /* Bumped instead of refreshTick when a coalesced realtime batch is ONLY our
     own bucket-MOVING self-echoes (snooze / archive / category / spam /
     standing): those skip the page-0 refetch but still need the pile-count
     chips repainted (the totals come from the server, not local rows). */
  const [countsTick, setCountsTick] = useState(0);
  /* Reliability state. `error` flips true only after the first-page load has
     failed every retry; `retryTick` lets the Retry button (and a reconnect)
     force a fresh reset load; `offline` mirrors navigator.onLine. */
  const [error, setError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [offline, setOffline] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const errorRef = useRef(false);
  errorRef.current = error;

  /* Debounced search — typing updates `searchInput` immediately (box stays
     responsive) but only commits into `filters.search` after a pause, so we
     don't hit the DB on every keystroke. Committing resets to page 0. */
  const setSearch = useCallback((s: string) => setSearchInput(s), []);
  useEffect(() => {
    const id = window.setTimeout(() => {
      setFiltersState((f) => ((f.search ?? "") === searchInput ? f : { ...f, search: searchInput }));
      setPageState(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const setFilters = useCallback((patch: Partial<InboxFilters>) => {
    setFiltersState((f) => ({ ...f, ...patch }));
    setPageState(0);
  }, []);
  const setPage = useCallback((p: number) => setPageState(Math.max(0, p)), []);
  const next = useCallback(() => setPageState((p) => p + 1), []);
  const prev = useCallback(() => setPageState((p) => Math.max(0, p - 1)), []);

  /* Soft-scroll paging — APPEND, never re-fetch the whole window.

     One effect, two loads:
       • RESET (filters / search / operator scope changed) → fetch page 0 and
         REPLACE rows + refresh the bucket counts.
       • MORE  (page index bumped by loadMore) → fetch just that page's slice
         and APPEND it (deduped). Each load costs a constant one page, so it
         never gets slower the deeper you scroll (the old growing-window did).
     `isReset` is detected from the query key, so a reset replaces correctly
     even if `page` state hasn't settled to 0 yet. A monotonic request id drops
     stale responses if the user pages fast. */
  const filtersKey = JSON.stringify(filters);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  /* The live (filters + entity scope + line scope) identity, read from refs so
     it is current at any point — including inside an async callback whose effect
     only depends on refreshTick. Same shape as the reset's `${filtersKey}|${scopeKey}`
     so a background refresh can tell whether the operator has since switched. */
  const queryKeyFromRefs = useCallback(
    () =>
      `${JSON.stringify(filtersRef.current)}|${(allowedRef.current ?? ["*"]).join(",")}|${(lineAllowedRef.current ?? ["*"]).join(",")}`,
    [],
  );
  const prevQueryKeyRef = useRef<string | null>(null);
  const reqRef = useRef(0);
  /* Latest loaded count — drives the append OFFSET (instead of page × size) so
     a page index that jumps by 2 (eager prefetch + scroll firing together) can
     never skip a slice and leave a gap in the loaded rows. */
  const rowsLenRef = useRef(0);
  rowsLenRef.current = rows.length;
  /* The query key whose data currently populates `rows`/`totals`. The eager
     effect reads it to skip a pass while a reset fetch is still in flight —
     otherwise it sees stale rows + a stale `loading=false` (the reset's
     setLoading hasn't committed yet) and bumps `page`, superseding the reset
     and appending the new query's rows onto the old ones. */
  const loadedQueryKeyRef = useRef<string | null>(null);

  /* Manual retry — clear the error and force the next run to be a full reset
     (null-out the last query key so it's treated as fresh, not an append). */
  const retry = useCallback(() => {
    prevQueryKeyRef.current = null;
    setError(false);
    setRetryTick((t) => t + 1);
  }, []);

  /* Cold-open seed — paint the remembered last view INSTANTLY (mount only), so
     the inbox is never blank while the first live page loads (and stays useful
     on a dead connection). The live reset below overwrites it on arrival. */
  const seededRef = useRef(false);
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    const cached = readLastView(scopeKey);
    if (!cached) return;
    hydrateRef.current(cached.rows);
    setRows((prev) => (prev.length === 0 ? cached.rows : prev));
    setTotals((prev) => (prev.total === 0 ? cached.totals : prev));
    setFromCache(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Operator-scope change resets paging to the top (filters/search already do
     this via setFilters/setSearch). Keeps the loadMore offset math honest. */
  useEffect(() => {
    setPageState(0);
  }, [scopeKey]);

  useEffect(() => {
    if (!supabaseConfigured()) {
      /* No backend wired (legacy / sandbox) — nothing will ever load, so
         resolve the latch immediately rather than show a forever-skeleton. */
      setHasLoaded(true);
      return;
    }
    const queryKey = `${filtersKey}|${scopeKey}`;
    const isReset = prevQueryKeyRef.current !== queryKey;
    prevQueryKeyRef.current = queryKey;
    const offset = isReset ? 0 : rowsLenRef.current;
    const myReq = ++reqRef.current;
    let cancelled = false;
    const isCurrent = () => !cancelled && myReq === reqRef.current;
    setLoading(true);
    if (isReset) setError(false); // a fresh query clears any prior failure
    /* Fold the operator's entity scope into the query so the list + counts
       only ever cover conversations the user can see (no list-vs-count drift,
       no cross-entity leakage). undefined scope = no narrowing (see all). */
    const scoped: InboxFilters = {
      ...filters,
      allowedEntities: allowedRef.current,
      allowedLineIds: lineAllowedRef.current,
    };
    void (async () => {
      let lastErr: unknown = null;
      /* Linked-contact arm of the search — resolve the matching contact ids
         ONCE per query and feed the SAME lists to the page fetch and the
         bucket counts. Without this a linked contact was unfindable by name
         (only unlinked senders were searchable). Failure degrades to "no
         contact matches" inside the resolver — never blocks the search. */
      if (scoped.search?.trim()) {
        const hits = await resolveSearchContactIds(scoped.search);
        if (!isCurrent()) return;
        scoped.searchContactUuids = hits.uuids;
        scoped.searchContactLegacyIds = hits.legacyIds;
      }
      /* Only the first-page RESET retries + surfaces an error. A failed
         "load more" leaves the rows already on screen untouched; the scroll
         sentinel re-fires it later. */
      const maxAttempts = isReset ? RESET_MAX_ATTEMPTS : 1;
      for (let i = 0; i < maxAttempts; i++) {
        if (!isCurrent()) return;
        if (i > 0) {
          await new Promise((r) => setTimeout(r, RESET_BACKOFF_MS[i] ?? 3500));
          if (!isCurrent()) return;
        }
        /* allSettled (not all) so the list + counts fail INDEPENDENTLY: if only
           the count query dies we still show the messages and keep the last
           good totals, instead of blanking the whole inbox. Each call is
           timeout-bounded so a hung request can't stall forever.
           Counts run on RESET only: the bucket totals are a scan of the whole
           in-cutoff set (2,700+ rows = 3 requests per call), and appending
           page 4-of-9 cannot change the DB total — the eager-load used to pay
           that whole scan up to 9× per inbox open (2026-07-07 perf audit).
           Realtime refreshes still re-pull counts (new mail DOES change them). */
        const [pageRes, countRes] = await Promise.allSettled([
          withTimeout(fetchInboxPage(scoped, INBOX_PAGE_SIZE, offset), FETCH_TIMEOUT_MS),
          isReset
            ? withTimeout(fetchInboxBucketCounts(scoped), FETCH_TIMEOUT_MS)
            : Promise.resolve(null),
        ]);
        if (!isCurrent()) return;
        if (pageRes.status === "fulfilled") {
          const batch = pageRes.value as Conversation[];
          hydrateRef.current(batch);
          setRows((prev) => (isReset ? batch : mergeAppend(prev, batch)));
          if (countRes.status === "fulfilled" && countRes.value) {
            setTotals(countRes.value);
            /* Remember this view for the next cold open — reset page only, with
               real counts (never blank totals) AND only the UNFILTERED inbox.
               Caching a search/narrowed result would restore a stale subset as
               "the inbox" on the next open with an empty search box. */
            if (isReset && !filters.search?.trim()) {
              writeLastView(scopeKey, batch, countRes.value);
            }
          } else if (isReset) {
            /* Page loaded but the counts query failed — recover the totals in
               the background so pile counts + pagination self-correct instead
               of sticking at stale/zero. */
            setRefreshTick((t) => t + 1);
          }
          loadedQueryKeyRef.current = queryKey;
          setError(false);
          setFromCache(false); // live data is now on screen
          setLoading(false);
          setHasLoaded(true);
          return; // success
        }
        lastErr = pageRes.reason;
      }
      if (!isCurrent()) return;
      console.error("[useInboxList] page load failed after retries:", lastErr);
      setLoading(false);
      setHasLoaded(true);
      if (isReset) setError(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [filtersKey, page, scopeKey, retryTick]);

  /* Offline awareness + reconnect recovery. Mirror navigator.onLine into state
     (drives the "You're offline" strip) and, when the connection returns AFTER
     a failed load, force a fresh retry. A HEALTHY reconnect is already handled
     by the realtime channel's onReconnect catch-up, so we only force-retry out
     of the error state. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => {
      const online = window.navigator.onLine;
      setOffline(!online);
      if (online && errorRef.current) retry();
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [retry]);

  /* Realtime subscription — bump a tick on any conversation change.
     Coalesced 1.5s: a worker sync burst (N conversation writes in seconds)
     used to fire N background page+counts refreshes — each counts call a
     full 2,700-row scan (2026-07-07 perf audit: the conversations storm).
     One trailing tick per burst; nothing is dropped (trailing catch-up).

     SELF-ECHO SUPPRESSION (invariant mirrored in inboxRepo's self-write
     registry): every event accumulates into `pending`; on the trailing flush we
     classify the whole batch. A batch of ONLY our own optimistic writes
     (mark-read on chat open, etc.) needs NO refetch — the local store already
     reflects them. A bucket-moving self-echo still refreshes the cheap counts
     (chips come from the server totals) while skipping page-0. ANY foreign event
     — INSERT / DELETE, an unregistered UPDATE, a registered-but-expired one, or
     the no-descriptor reconnect / mode-flip sentinel — forces the full page-0 +
     counts refetch, exactly as before.

     Consume ONE echo PER EVENT (not per unique id): if two UPDATEs for the SAME
     conversation land in one window — our mark-read echo AND a coworker's inbound
     to that open thread — the first consumes our registration, the second finds
     none and reads as foreign → refetch. De-duping ids first would have collapsed
     both into one "self" verdict and swallowed the coworker's update until the
     next unrelated event (Claude ship-review, 2026-07-24). A duplicated echo of
     our OWN single write (reconnect replay) instead costs one harmless extra
     refetch — the safe direction. */
  useEffect(() => {
    if (!supabaseConfigured()) return;
    const pending: (ConversationChangeEvent | undefined)[] = [];
    const runner = coalesceTrailing(() => {
      const batch = pending.splice(0, pending.length);
      let foreign = batch.length === 0; // defensive: empty batch → refetch
      let bucketMoving = false;
      for (const e of batch) {
        if (!e || e.eventType !== "UPDATE" || !e.id) {
          foreign = true; // INSERT / DELETE / reconnect+mode sentinel / no id
          continue;
        }
        const { echo, bucketMoving: moved } = consumeSelfWriteEcho(e.id);
        if (!echo) foreign = true; // unregistered / expired / already-consumed
        else if (moved) bucketMoving = true;
      }
      if (foreign) setRefreshTick((t) => t + 1);
      else if (bucketMoving) setCountsTick((t) => t + 1);
      // else: batch was ONLY non-bucket-moving self-echoes → skip everything
    }, 1500);
    const unsub = subscribeToConversations(
      (event) => {
        pending.push(event);
        runner.trigger();
      },
      /* W1.3 — narrow the channel to the operator's entities server-side. A
         scope change flips realtimeFilter's string identity → this effect
         re-runs → the old channel tears down and a new one subscribes with the
         new filter. The self-echo classification above is unchanged: the filter
         only reduces WHICH events arrive. */
      { filter: realtimeFilter },
    );
    return () => {
      runner.cancel();
      pending.length = 0;
      unsub();
    };
  }, [realtimeFilter]);

  /* Realtime refresh — BACKGROUND (no loading flag): re-read the newest page
     and merge it into the rows already loaded, by id. A new inbound shows up
     and recent rows update without yanking scroll or re-fetching the whole
     accumulated list. Display order is re-sorted per bucket downstream, so the
     merge order here doesn't matter. */
  useEffect(() => {
    if (refreshTick === 0 || !supabaseConfigured()) return;
    let cancelled = false;
    const scoped: InboxFilters = {
      ...filtersRef.current,
      allowedEntities: allowedRef.current,
      allowedLineIds: lineAllowedRef.current,
    };
    /* Query identity at the moment this refresh STARTED (filters + entity scope
       + line scope). A refresh is a slow round-trip — its bucket-count arm is a
       full multi-request scan of the whole in-cutoff set — and it is NOT torn
       down when the operator changes filters (its cleanup only fires on the next
       tick / unmount). Without a guard a refresh begun under one brand (e.g.
       'aa') resolves AFTER a switch back to another ('br') and merges the stale
       brand's rows into the new list, which never evicts them again — the exact
       "switch back and the old brand's conversations stick" bug. */
    const keyAtStart = queryKeyFromRefs();
    /* Stale — drop this refresh's page/counts — when EITHER:
         • the live filter/scope has moved off keyAtStart (its rows are for a
           brand the operator has left), OR
         • the rows currently on screen aren't from keyAtStart yet — a reset for
           the newly-selected filter is still in flight, so merging page-0 in now
           would briefly union two brands until the reset lands.
       loadedQueryKeyRef is the query whose rows populate `rows`; this mirrors the
       eager loader's own provenance gate. Both checks read live refs, so they
       stay correct inside this async callback (its effect only deps refreshTick).
       Mirrors the reset fetch's request-id drop — the refresh path had neither. */
    const isStale = () =>
      cancelled ||
      queryKeyFromRefs() !== keyAtStart ||
      loadedQueryKeyRef.current !== keyAtStart;
    void (async () => {
      try {
        /* Same linked-contact search arm as the main fetch — a realtime
           refresh during an active search must read the SAME rows or a new
           inbound would flicker in/out of the result list. */
        if (scoped.search?.trim()) {
          const hits = await resolveSearchContactIds(scoped.search);
          if (isStale()) return;
          scoped.searchContactUuids = hits.uuids;
          scoped.searchContactLegacyIds = hits.legacyIds;
        }
        const [fresh, counts] = await Promise.all([
          fetchInboxPage(scoped, INBOX_PAGE_SIZE, 0),
          fetchInboxBucketCounts(scoped),
        ]);
        if (isStale()) return;
        hydrateRef.current(fresh as Conversation[]);
        setRows((prev) => {
          const byId = new Map(prev.map((c) => [c.id, c]));
          for (const c of fresh as Conversation[]) byId.set(c.id, c);
          return [...byId.values()];
        });
        setTotals(counts);
      } catch (err) {
        if (!cancelled) console.error("[useInboxList] realtime refresh failed:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  /* Counts-only refresh — a bucket-MOVING self-echo (snooze / archive / move /
     spam / standing) skips the page-0 refetch but must still repaint the
     pile-count chips, which read the server totals (not recomputed from local
     rows). Cheap now: ONE inbox_bucket_counts RPC, no `conversations select *`.
     The row itself already moved piles locally (getConversationBucket reads the
     optimistically-patched store). Same staleness guard as the full refresh so a
     brand switch mid-flight can't merge stale counts. */
  useEffect(() => {
    if (countsTick === 0 || !supabaseConfigured()) return;
    let cancelled = false;
    const scoped: InboxFilters = {
      ...filtersRef.current,
      allowedEntities: allowedRef.current,
      allowedLineIds: lineAllowedRef.current,
    };
    const keyAtStart = queryKeyFromRefs();
    const isStale = () =>
      cancelled ||
      queryKeyFromRefs() !== keyAtStart ||
      loadedQueryKeyRef.current !== keyAtStart;
    void (async () => {
      try {
        /* Resolve the same search arm the full refresh does, so the counts
           reflect an active search identically (a bucket-moving self-write can
           happen while a search is committed). */
        if (scoped.search?.trim()) {
          const hits = await resolveSearchContactIds(scoped.search);
          if (isStale()) return;
          scoped.searchContactUuids = hits.uuids;
          scoped.searchContactLegacyIds = hits.legacyIds;
        }
        const counts = await fetchInboxBucketCounts(scoped);
        if (isStale()) return;
        setTotals(counts);
      } catch (err) {
        if (!cancelled) console.error("[useInboxList] counts-only refresh failed:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countsTick]);

  const totalPages = Math.max(1, Math.ceil(totals.total / INBOX_PAGE_SIZE));

  /* More to load when fewer rows are in hand than the (scoped, filtered) DB
     total. Drives the infinite-scroll sentinel + the "all caught up" footer.
     When the total is UNKNOWN (counts failed → 0), don't kill pagination: if we
     got a full page there's almost certainly more, so keep loading enabled. */
  const hasMore = totals.total > 0 ? rows.length < totals.total : rows.length >= INBOX_PAGE_SIZE;
  const loadMore = useCallback(() => {
    if (loading || !hasMore) return;
    setPageState((p) => p + 1);
  }, [loading, hasMore]);

  /* Eager-load the active piles on open. After each load settles, if Needs
     action + Caught up aren't fully in hand yet, pull the next page in the
     BACKGROUND (no spinner — the operator sits at the top) until they're
     complete, so scrolling those piles never waits. Capped by
     ACTIVE_EAGER_MAX_PAGES so a huge inbox can't drain itself; the giant
     Noise / Spam piles stay lazy (only their recent overlap rides along). */
  const eagerDoneRef = useRef(false);
  useEffect(() => {
    eagerDoneRef.current = false; // a new query (filters / scope / line) re-arms it
  }, [filtersKey, scopeKey]);
  useEffect(() => {
    if (loading || eagerDoneRef.current) return;
    /* Skip while a reset fetch is still in flight: `rows`/`totals` may still be
       from the PREVIOUS query (the reset's setLoading(true) hasn't committed,
       so `loading` reads stale-false here), and bumping `page` now would
       supersede the reset request and append the new query onto stale rows. */
    if (loadedQueryKeyRef.current !== `${filtersKey}|${scopeKey}`) return;
    // Totals not loaded yet → wait for the first fetch; do NOT give up (hasMore
    // is falsely false while total is still 0, which used to disable eager).
    if (totals.total === 0) return;
    const targetActive = totals.needs_action + totals.caught_up;
    if (targetActive === 0) {
      eagerDoneRef.current = true;
      return;
    }
    if (!hasMore || rows.length >= ACTIVE_EAGER_MAX_ROWS) {
      eagerDoneRef.current = true;
      return;
    }
    const loadedActive = rows.reduce((n, c) => n + (isActiveRow(c) ? 1 : 0), 0);
    if (loadedActive >= targetActive) {
      eagerDoneRef.current = true;
      return;
    }
    setPageState((p) => p + 1); // background: pull the next page
  }, [rows, totals, loading, page, hasMore]);

  return {
    rows,
    page,
    totalPages,
    totals,
    loading,
    hasLoaded,
    error,
    retry,
    offline,
    fromCache,
    hasMore,
    loadMore,
    filters,
    searchInput,
    setSearch,
    setFilters,
    setPage,
    next,
    prev,
  };
}
