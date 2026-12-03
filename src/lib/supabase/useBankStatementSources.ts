"use client";

/* useBankStatementSources — React hook for the bank-sender allowlist
   that feeds the email-first bank-import lane. Mirrors useChartOfAccounts:
   empty when Supabase isn't ready / unauthenticated, live + realtime
   when signed in. Entity scoping is enforced server-side by RLS
   (current_user_entities()), so the hook just reads what the session
   is allowed to see. */

import { useEffect, useState, useRef } from "react";
import { useAuth } from "@/lib/supabase/auth";
import { supabaseConfigured } from "@/lib/supabase/client";
import {
  fetchSources,
  subscribeToSources,
  type BankStatementSource,
} from "@/lib/supabase/bankStatementSourcesRepo";

export type UseBankStatementSourcesResult = {
  sources: BankStatementSource[];
  loading: boolean;
  source: "supabase" | "empty";
  refresh: () => void;
};

export function useBankStatementSources(
  options: { includeArchived?: boolean } = {},
): UseBankStatementSourcesResult {
  const auth = useAuth();
  const live = supabaseConfigured() && Boolean(auth.session);

  const [sources, setSources] = useState<BankStatementSource[]>([]);
  const [loading, setLoading] = useState<boolean>(live);
  const [tick, setTick] = useState(0);

  const hasLoadedRef = useRef(false);

  useEffect(() => {
    if (!live) {
      setSources([]);
      setLoading(false);
      hasLoadedRef.current = true;
      return;
    }

    let cancelled = false;
    if (!hasLoadedRef.current) setLoading(true);
    const timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        console.error("[useBankStatementSources] fetch timeout (15s)");
        setLoading(false);
        hasLoadedRef.current = true;
      }
    }, 15_000);

    fetchSources(options)
      .then((rows) => {
        if (!cancelled) {
          setSources(rows);
          setLoading(false);
          hasLoadedRef.current = true;
          window.clearTimeout(timeoutId);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error("[useBankStatementSources] fetch failed:", err);
          setSources([]);
          setLoading(false);
          hasLoadedRef.current = true;
          window.clearTimeout(timeoutId);
        }
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, tick, options.includeArchived]);

  useEffect(() => {
    if (!live) return;
    return subscribeToSources(() => setTick((t) => t + 1));
  }, [live]);

  return {
    sources,
    loading,
    source: live ? "supabase" : "empty",
    refresh: () => setTick((t) => t + 1),
  };
}
