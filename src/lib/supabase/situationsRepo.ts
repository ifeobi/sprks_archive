/* Situation-notifications repository — the shared per-person "something needs
   me" layer for the bell. A SITUATION is an auto-resolving condition the
   company shares (an overdue invoice, a stuck shipment, an inquiry awaiting a
   reply), as opposed to user_notifications' one-off @-mention EVENTS.

   READ-ONLY from the app: situations are written exclusively by the always-on
   evaluator over the service-role path (next piece), so this repo only fetches
   the current operator's OPEN rows + subscribes to realtime. RLS
   (situation_notifications_recipient_read, migration 0108) guarantees a
   recipient can only ever read their own rows, so the .eq filter here is a
   query convenience, not the authorization boundary.

   Mirrors notificationsRepo's shape (rowToX rehydration + a resilient
   subscribe). Schema: supabase/migrations/0108_situation_notifications.sql */

"use client";

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";

/** Which live signal raised the situation. Matches the source check on the
    table; the evaluator sets it, the bell groups/labels by it.

    NOTE (control-plane alerts, FE 0134): the evaluator now also writes
    'budget' + 'hot_inquiry' situations. They are intentionally NOT in this union yet
    so NotificationBell's exhaustive SOURCE_LABEL stays the bell owner's call
    (src/ui = Ben). rowToSituation casts source through, so budget/lead rows
    still flow to the bell at runtime (carrying their title/body) — they just
    have no source-tag label until Ben adds 'budget'|'hot_inquiry' here + to
    SOURCE_LABEL + an `inbox:` jump in resolveJumpTarget. Flagged in
    src/docs/briefs/critical-alerts-build-2026-06-17.md. */
export type SituationSource =
  | "wo"
  | "inquiry"
  | "payment"
  | "movement"
  | "approval";

/** Routine < Attention < Urgent — drives bell ranking + (later) urgent-only
    phone push. Same three buckets the client ops queue uses. */
export type SituationSeverity = "Routine" | "Attention" | "Urgent";

export type SituationEntity = "br" | "oj" | "gd";

export type SituationNotification = {
  id: string;
  recipientOperatorId: string;
  source: SituationSource;
  /** Stable per-situation key (e.g. "wo-alert:WO26-901"). */
  dedupeKey: string;
  severity: SituationSeverity;
  /** Owning entity, or undefined for cross-/no-entity situations. */
  entity?: SituationEntity;
  title: string;
  body?: string;
  /** Deep-link target the bell resolves (resolveJumpTarget). */
  jumpTo?: string;
  /** First-seen (ISO). */
  createdAt: string;
  updatedAt: string;
  /** ISO when handled, or undefined while still open. */
  resolvedAt?: string;
};

type SituationRow = {
  id: string;
  recipient_operator_id: string;
  source: string;
  dedupe_key: string;
  severity: string;
  entity: string | null;
  title: string;
  body: string | null;
  jump_to: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

function rowToSituation(r: SituationRow): SituationNotification {
  return {
    id: r.id,
    recipientOperatorId: r.recipient_operator_id,
    source: r.source as SituationSource,
    dedupeKey: r.dedupe_key,
    severity: r.severity as SituationSeverity,
    entity: (r.entity as SituationEntity | null) ?? undefined,
    title: r.title,
    body: r.body ?? undefined,
    jumpTo: r.jump_to ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    resolvedAt: r.resolved_at ?? undefined,
  };
}

/** Fetch this operator's OPEN situations (resolved_at IS NULL), newest first.
    The partial index situation_notifications_open_idx serves exactly this
    query. Resolved rows are excluded here so a handled situation drops from
    the bell the next fetch; realtime (below) drops it live in between. */
export async function fetchOpenSituations(
  recipientOperatorId: string,
  limit = 50,
): Promise<SituationNotification[]> {
  const { data, error } = await supabase()
    .from("situation_notifications")
    .select("*")
    .eq("recipient_operator_id", recipientOperatorId)
    .is("resolved_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`fetchOpenSituations: ${error.message}`);
  return ((data ?? []) as SituationRow[]).map(rowToSituation);
}

/** Live updates for one recipient — fires onChange on any insert/update/delete
    of their rows so the bell re-fetches. A resolve is an UPDATE (resolved_at
    set), so the refetch (which filters resolved_at IS NULL) makes the row
    disappear; a new situation is an INSERT, so it appears. Filtered to the
    recipient so a teammate's situations never wake this bell. */
export function subscribeSituations(
  recipientOperatorId: string,
  onChange: () => void,
): () => void {
  return resilientSubscribe({
    name: `situations-${recipientOperatorId}`,
    build: (ch) =>
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "situation_notifications",
          filter: `recipient_operator_id=eq.${recipientOperatorId}`,
        },
        () => onChange(),
      ),
    /* On reconnect after a drop, re-fetch so situations raised/resolved while
       the socket was down are reconciled (catch-up). */
    onReconnect: onChange,
  });
}
