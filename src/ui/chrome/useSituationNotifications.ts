"use client";

/* Shared situation notifications for the bell — fetches the current operator's
   OPEN situations (resolved_at IS NULL) from situation_notifications, subscribes
   to realtime, and filters to the operator's entity scope so an overdue OJ
   invoice never pings a BR-only diamond-desk operator.

   A SITUATION (overdue invoice, stuck shipment, inquiry awaiting reply) is the
   shared, server-written, auto-resolving counterpart to user_notifications'
   one-off @-mention events. This hook is the bell's read side of that layer;
   the always-on evaluator (next piece) is the write side.

   Honest no-op when Supabase isn't configured (legacy/dev), exactly like
   useUserNotifications. Resolves the recipient from the SIGNED-IN operator
   (useCurrentOperatorId) — never a hardcoded id — so each teammate sees their
   own situations and RLS only ever returns their rows. Resolution is automatic:
   when the evaluator sets resolved_at, realtime fires → refetch → the row drops
   out (no manual mark-read, unlike mentions). */

import { useCallback, useEffect, useMemo, useState } from "react";
import { getUser, type EntityScope } from "@/data/users";
import { supabaseConfigured } from "@/lib/supabase/client";
import { useCurrentOperatorId } from "@/lib/auth/useCurrentOperatorId";
import {
  fetchOpenSituations,
  subscribeSituations,
  type SituationNotification,
} from "@/lib/supabase/situationsRepo";

export function useSituationNotifications(explicitOperatorId?: string) {
  const sessionOperatorId = useCurrentOperatorId();
  /* null = the operator isn't resolved yet. A per-operator queue must not be
     read under a guessed identity, so every fetch + subscription below is gated
     on a real id (the situation rows carry entity-scoped previews). */
  const operatorId = explicitOperatorId ?? sessionOperatorId;
  const [items, setItems] = useState<SituationNotification[]>([]);

  const refresh = useCallback(() => {
    if (!supabaseConfigured() || !operatorId) return;
    fetchOpenSituations(operatorId)
      .then(setItems)
      .catch((err) => console.error("[situations] fetch", err));
  }, [operatorId]);

  useEffect(() => {
    if (!supabaseConfigured() || !operatorId) {
      setItems([]);
      return;
    }
    /* Delay initial fetch by 2s — bell situations are non-critical and the
       pool is already saturated by DeskStore + useOperations at mount. */
    const initTimer = setTimeout(() => refresh(), 2000);
    const unsub = subscribeSituations(operatorId, refresh);
    return () => { clearTimeout(initTimer); unsub(); };
  }, [operatorId, refresh]);

  /* Filter to the operator's entity scope. RLS already scopes rows to the
     recipient; this additionally honours which entities THIS operator works in
     so a multi-entity row mismatch (e.g. a row mis-targeted, or an operator
     whose scope narrowed) can't surface out-of-scope. Entity-less situations
     (entity == null) are always shown — they're not entity-bound. Ben's scope
     is all three, so he sees everything (owner-level), per the locked
     targeting model. */
  const scoped = useMemo(() => {
    const scope: EntityScope[] = (operatorId ? getUser(operatorId)?.entityScope : undefined) ?? [];
    return items.filter((s) => !s.entity || scope.includes(s.entity));
  }, [items, operatorId]);

  /* All scoped situations are "unread" in the count sense — they're open
     conditions needing attention, not messages you dismiss by reading. The
     bell's own open/seen logic decides the dot; this is the live open-count. */
  const openCount = scoped.length;

  return { items: scoped, openCount, refresh };
}
