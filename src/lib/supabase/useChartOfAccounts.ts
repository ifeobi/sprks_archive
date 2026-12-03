"use client";

/* useChartOfAccounts — React hook for the GL chart. Pre-seeded with
   36 BR starter accounts in migration 0017; emergent additions via
   the Account Creation Modal. Mirrors the useAccountingEntries
   fallback pattern: empty when Supabase isn't ready. */

import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/supabase/auth";
import { supabaseConfigured } from "@/lib/supabase/client";
import {
  fetchAccounts,
  subscribeToAccounts,
  type ChartOfAccount,
} from "@/lib/supabase/chartOfAccountsRepo";

export type UseChartOfAccountsResult = {
  accounts: ChartOfAccount[];
  loading: boolean;
  source: "supabase" | "empty";
  refresh: () => void;
};

export function useChartOfAccounts(options: { includeArchived?: boolean } = {}): UseChartOfAccountsResult {
  const auth = useAuth();
  const live = supabaseConfigured() && Boolean(auth.session);

  const [accounts, setAccounts] = useState<ChartOfAccount[]>([]);
  const [loading, setLoading] = useState<boolean>(live);
  const [tick, setTick] = useState(0);

  /* See useAccountingEntries — once the first fetch settles, refetches
     from realtime ticks run in the background without flipping the UI
     to a loading state. */
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    if (!live) {
      setAccounts([]);
      setLoading(false);
      hasLoadedRef.current = true;
      return;
    }
    let cancelled = false;
    if (!hasLoadedRef.current) setLoading(true);
    const timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        console.error("[useChartOfAccounts] fetch timeout (15s) — aborting wait");
        setLoading(false);
        hasLoadedRef.current = true;
      }
    }, 15_000);
    fetchAccounts({ includeArchived: options.includeArchived })
      .then((rows) => {
        window.clearTimeout(timeoutId);
        if (!cancelled) {
          setAccounts(rows);
          setLoading(false);
          hasLoadedRef.current = true;
        }
      })
      .catch((err) => {
        window.clearTimeout(timeoutId);
        if (!cancelled) {
          console.error("[useChartOfAccounts] fetch failed:", err);
          setAccounts([]);
          setLoading(false);
          hasLoadedRef.current = true;
        }
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [live, tick, options.includeArchived]);

  useEffect(() => {
    if (!live) return;
    return subscribeToAccounts(() => setTick((t) => t + 1));
  }, [live]);

  return useMemo<UseChartOfAccountsResult>(
    () => ({
      accounts,
      loading,
      source: live ? "supabase" : "empty",
      refresh: () => setTick((t) => t + 1),
    }),
    [accounts, loading, live],
  );
}
