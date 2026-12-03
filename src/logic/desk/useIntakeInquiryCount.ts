"use client";

/* Always-on sidebar intake-badge count, decoupled from the full inquiries set.
   The Chrome badge was `deals.filter(stage==="intake").length`, which forced the
   whole ~3000-row `deals` array to load on every page. This hook fetches the
   SAME number as a cheap server HEAD count (countIntakeInquiries — identical
   scope: deleted_at IS NULL + dual-book + RLS) and refreshes it on any inquiry
   change or dual-book mode flip, so inquiries can load lazily (desk-only) while
   the badge stays accurate everywhere.

   Returns `undefined` when Supabase isn't configured (legacy/offline dev) or
   before the first fetch — the caller falls back to the in-memory seed count so
   nothing regresses off-Supabase. A FAILED count also stays `undefined` (never
   0) and is retried on a bounded ladder: with inquiries lazily loaded, a zero
   from this hook must always mean a real zero. */

import { useEffect, useState } from "react";
import { useAuth as useSupabaseAuth } from "@/lib/supabase/auth";
import { supabaseConfigured } from "@/lib/supabase/client";
import {
  countIntakeInquiries,
  subscribeToInquiries,
} from "@/lib/supabase/inquiriesRepo";

export function useIntakeInquiryCount(): number | undefined {
  const supaAuth = useSupabaseAuth();
  const [count, setCount] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) {
      setCount(undefined);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let haveCount = false;
    /* Bounded retry ladder for a FAILED count. Before this, a failure just kept
       the "last good value" — but on the FIRST request there is no last good
       value, so `count` stayed undefined and the caller fell back to the
       in-memory inquiries array. That array is now lazily loaded (empty on every
       non-desk surface), so a single transient boot failure rendered the badge
       as a confident 0 — indefinitely, until some unrelated realtime event
       happened to fire a recount. Retry instead; a failure must never read as a
       real zero. Separate timer from the realtime debounce so neither cancels
       the other. */
    const RETRY_MS = [1000, 2000, 4000, 8000, 30000];
    const refresh = (attempt = 0) => {
      countIntakeInquiries()
        .then((n) => {
          if (cancelled) return;
          haveCount = true;
          setCount(n);
        })
        .catch(() => {
          /* Keep the last good value (or undefined → caller's fallback) and
             climb the ladder. Never setCount(0) here. */
          if (cancelled || attempt >= RETRY_MS.length) return;
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!cancelled) refresh(attempt + 1);
          }, RETRY_MS[attempt]);
        });
    };
    refresh();
    /* Last resort once the ladder is exhausted: a tab coming back to the
       foreground / a link coming back online re-tries — but ONLY while we still
       have no count and no retry is already pending, so a healthy badge never
       pays for these listeners and the ladders can't stack. */
    const retryIfEmpty = () => {
      if (cancelled || haveCount || retryTimer) return;
      if (document.visibilityState !== "visible") return;
      refresh();
    };
    window.addEventListener("online", retryIfEmpty);
    document.addEventListener("visibilitychange", retryIfEmpty);
    /* Coalesce a burst of inquiry writes into one recount (mirrors the store's
       inquiries realtime debounce). */
    const unsub = subscribeToInquiries(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 1500);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener("online", retryIfEmpty);
      document.removeEventListener("visibilitychange", retryIfEmpty);
      unsub();
    };
  }, [supaAuth.session]);

  return count;
}
