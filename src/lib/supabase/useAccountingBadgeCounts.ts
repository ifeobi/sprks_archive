"use client";

/* useAccountingBadgeCounts — sidebar accounting badge counts for Chrome.tsx.

   Replaces the two `useAccountingEntries({ status })` reads the shell used to
   run on every load, which shipped ~2400 rows to the browser just to count
   them client-side (the accounting fetch-timeout + console error Ife saw on the
   slow staging DB; a silent waste in prod). This calls the
   accounting_badge_counts() RPC instead — counts are computed in the DB and a
   handful of integers come back.

   Same lifecycle contract as useAccountingEntries:
   - Supabase NOT configured / not signed in → all counts 0 (legacy mode).
   - Configured + signed in → RPC fetch + realtime refetch on any table change.

   Dual-book: passes the live readOfficialMode() flag, so badges respect the
   operator's blue/red view exactly as the old withBlueScope reads did. The
   realtime subscription (subscribeToEntries) already folds in official-mode
   changes, so a mode flip re-fetches with the new flag automatically. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/supabase/auth";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { subscribeToEntries } from "@/lib/supabase/accountingEntriesRepo";
import { readOfficialMode } from "@/lib/mode/officialMode";

type Entity = "br" | "oj" | "gd";

type BadgeRow = {
  entity: string;
  unmatched_bank: number | string;
  unmatched_all: number | string;
  exception_all: number | string;
};

type EntityCounts = { unmatchedBank: number; unmatchedAll: number; exceptionAll: number };

const ZERO: EntityCounts = { unmatchedBank: 0, unmatchedAll: 0, exceptionAll: 0 };

export type UseAccountingBadgeCountsResult = {
  /** Distinct unmatched bank transactions for an entity (Bank Ledger badge). */
  unmatchedBank: (entity: Entity) => number;
  /** Reconciliation queue for an entity = unmatched + exception transactions. */
  reconQueue: (entity: Entity) => number;
  loading: boolean;
  source: "supabase" | "empty";
  refresh: () => void;
};

export function useAccountingBadgeCounts(): UseAccountingBadgeCountsResult {
  const auth = useAuth();
  const live = supabaseConfigured() && Boolean(auth.session);

  const [counts, setCounts] = useState<Record<string, EntityCounts>>({});
  const [loading, setLoading] = useState<boolean>(live);
  const [tick, setTick] = useState(0);

  /* Keep prior counts on screen during a background realtime refetch — only
     the very first fetch shows the loading state. Mirrors useAccountingEntries. */
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    if (!live) {
      setCounts({});
      setLoading(false);
      hasLoadedRef.current = true;
      return;
    }
    let cancelled = false;
    let activeController: AbortController | null = null;
    const firstLoad = !hasLoadedRef.current;
    if (firstLoad) setLoading(true);

    /* One RPC attempt guarded by an abort-based safety net. Resolves to
       { timedOut:true } if the net fires, { data } on success, or rethrows a
       real error. The RPC is a tiny aggregate (~3 int rows), so a slow response
       is cold-connection latency on the staging DB — not query cost. */
    const FETCH_TIMEOUT_MS = 15_000;
    const attempt = (): Promise<{ data: BadgeRow[] | null; timedOut: boolean }> => {
      const controller = new AbortController();
      activeController = controller;
      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, FETCH_TIMEOUT_MS);
      return supabase()
        .rpc("accounting_badge_counts", { p_official: readOfficialMode() })
        .abortSignal(controller.signal)
        .then(({ data, error }: { data: BadgeRow[] | null; error: unknown }) => {
          window.clearTimeout(timeoutId);
          if (timedOut) return { data: null, timedOut: true };
          if (error) throw error;
          return { data, timedOut: false };
        })
        .catch((err: unknown): { data: BadgeRow[] | null; timedOut: boolean } => {
          window.clearTimeout(timeoutId);
          if (timedOut || (err as { name?: string })?.name === "AbortError") {
            return { data: null, timedOut: true };
          }
          throw err;
        });
    };

    (async () => {
      try {
        /* Cold-start race: the first RPC after idle can exceed 15s on the
           under-resourced staging DB (measured ~13.6s to return an empty
           result); the very next call is warm (sub-second). A timeout is a cold
           connection, not a failure — retry once before giving up. */
        let res = await attempt();
        if (res.timedOut && !cancelled) res = await attempt();
        if (cancelled) return;

        if (res.timedOut) {
          /* Both attempts lost the cold-start race. Only a first load warns
             (nothing prior to show); a background realtime tick stays silent and
             keeps the last-good counts — invisible, self-heals on the next tick.
             console.warn (not error) so a handled timeout doesn't surface as a
             Next.js dev error overlay. */
          if (firstLoad) {
            console.warn(
              `[useAccountingBadgeCounts] RPC timeout (${FETCH_TIMEOUT_MS / 1000}s ×2) — showing empty until next refresh`,
            );
          }
          setLoading(false);
          hasLoadedRef.current = true;
          return;
        }

        const next: Record<string, EntityCounts> = {};
        for (const r of (res.data ?? []) as BadgeRow[]) {
          next[r.entity] = {
            unmatchedBank: Number(r.unmatched_bank) || 0,
            unmatchedAll: Number(r.unmatched_all) || 0,
            exceptionAll: Number(r.exception_all) || 0,
          };
        }
        setCounts(next);
        setLoading(false);
        hasLoadedRef.current = true;
      } catch (err: unknown) {
        if (cancelled) return;
        if ((err as { name?: string })?.name !== "AbortError") {
          /* warn, not error — the failure is handled by the stale-while-refetch
             fallback below, so it must not trip the dev error overlay. */
          console.warn("[useAccountingBadgeCounts] RPC failed:", err);
        }
        /* Stale-while-refetch: a transient error on a realtime-triggered refresh
           must NOT wipe known counts to zero — empty badges read as "clean books"
           and would HIDE pending reconciliation/exception work. Only clear on a
           first-load failure, where there's nothing prior to preserve; otherwise
           keep the last-good counts on screen until the next successful refetch. */
        if (!hasLoadedRef.current) setCounts({});
        setLoading(false);
        hasLoadedRef.current = true;
      }
    })();

    return () => {
      cancelled = true;
      activeController?.abort();
    };
  }, [live, tick]);

  /* Realtime — any accounting_entries change (or an official-mode flip, which
     subscribeToEntries folds in) re-runs the RPC. Debounced 800ms so a burst
     of writes doesn't stack concurrent calls. */
  useEffect(() => {
    if (!live) return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const handler = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => setTick((t) => t + 1), 800);
    };
    const unsub = subscribeToEntries(handler);
    return () => {
      unsub();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [live]);

  const unmatchedBank = useCallback(
    (entity: Entity) => (counts[entity] ?? ZERO).unmatchedBank,
    [counts],
  );
  const reconQueue = useCallback(
    (entity: Entity) => {
      const c = counts[entity] ?? ZERO;
      return c.unmatchedAll + c.exceptionAll;
    },
    [counts],
  );

  return useMemo<UseAccountingBadgeCountsResult>(
    () => ({
      unmatchedBank,
      reconQueue,
      loading,
      source: live ? "supabase" : "empty",
      refresh: () => setTick((t) => t + 1),
    }),
    [unmatchedBank, reconQueue, loading, live],
  );
}
