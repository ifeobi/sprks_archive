/* Shared pending-status source — ONE fetch + ONE realtime channel per
 * conversation, multiplexed across every usePendingStatusMap subscriber.
 *
 * Why this exists:
 *   A single open thread mounts usePendingStatusMap TWICE — once in
 *   SingleStreamChat (the per-message delivery chips) and once in
 *   ScheduledSendsStrip (the send-later strip) — for the SAME conversation.
 *   Each instance used to run its own fetchPendingForConversation + its own
 *   resilientChannel subscription + its own reconcile-on-subscribe refetch, so
 *   a single chat open fired ~4+ duplicate pending_messages reads (the inbox
 *   speed audit measured 8–10 in a window). This manager collapses them: the
 *   FIRST subscriber for a conversation opens the fetch + channel, later ones
 *   ride the same rows, and the LAST to leave tears it down. Behaviour is
 *   identical — same rows, same reconcile semantics — only de-duplicated.
 *
 *   The per-subscriber overlay derivation (local send-failure synthetics,
 *   scheduled takebacks → the map shape the UI reads) stays in the hook; only
 *   the SHARED work (the DB read, the channel, and the one-time clearing of a
 *   superseded local "! send failed" mark) lives here. */

"use client";

import { subscribeTable } from "@/lib/supabase/resilientChannel";
import {
  fetchPendingForConversation,
  type PendingMessageRow,
} from "@/lib/supabase/pendingMessagesRepo";
import { clearLocalSendFailure } from "@/lib/supabase/localSendFailures";

type RowsListener = (rows: PendingMessageRow[]) => void;

interface Manager {
  rows: PendingMessageRow[];
  listeners: Set<RowsListener>;
  stopChannel: () => void;
  /* In-flight coalescing: the initial fetch, the reconcile-on-subscribe and a
     reconnect reconcile all fire around open — while one read is in flight, a
     second request is folded into a single trailing refetch instead of racing
     the wire. A genuinely later change (after the read settles) fetches fresh. */
  inFlight: Promise<void> | null;
  refetchQueued: boolean;
}

const managers = new Map<string, Manager>();

function applyRows(m: Manager, rows: PendingMessageRow[]): void {
  m.rows = rows;
  /* A real pending row supersedes the in-session local "! send failed" mark for
     good — clear it (same key buildMap maps a row by: client_message_id, else
     visible_message_id), so a later Discard of that row can't resurrect a
     dismissed chip. Done ONCE per fetch here, not per subscriber. */
  for (const r of rows) {
    const metaId =
      r.metadata && typeof r.metadata === "object"
        ? (r.metadata as Record<string, unknown>).client_message_id
        : undefined;
    const key = (typeof metaId === "string" && metaId) || r.visible_message_id;
    if (key) clearLocalSendFailure(String(key));
  }
  for (const fn of m.listeners) fn(rows);
}

function doFetch(conversationId: string, m: Manager): void {
  if (m.inFlight) {
    m.refetchQueued = true;
    return;
  }
  m.inFlight = fetchPendingForConversation(conversationId)
    .then((rows) => {
      /* Guard against a torn-down manager (last subscriber left mid-flight). */
      if (managers.get(conversationId) === m) applyRows(m, rows);
    })
    .catch(() => {
      /* fetchPendingForConversation already logs + returns [] on error; nothing
         to surface here. */
    })
    .finally(() => {
      m.inFlight = null;
      if (m.refetchQueued && managers.get(conversationId) === m) {
        m.refetchQueued = false;
        doFetch(conversationId, m);
      }
    });
}

/** Subscribe to a conversation's pending_messages rows. `listener` is called
 *  immediately with whatever rows are already held (possibly [] before the
 *  first fetch resolves — the caller paints its local-only state meanwhile),
 *  then again on every fetch. Returns an unsubscribe that releases the shared
 *  fetch + channel once the last subscriber leaves. */
export function subscribePendingStatus(
  conversationId: string,
  listener: RowsListener,
): () => void {
  let m = managers.get(conversationId);
  if (!m) {
    const created: Manager = {
      rows: [],
      listeners: new Set(),
      stopChannel: () => {},
      inFlight: null,
      refetchQueued: false,
    };
    managers.set(conversationId, created);
    m = created;
    /* Initial fetch + subscription — the old hook's setup, but ONCE per
       conversation. Routed through resilientChannel (per-conversation row
       filter, reconnect reconcile, reconcile-on-subscribe to close the
       fetch↔subscribe race a row landing between fetch and SUBSCRIBED would
       otherwise miss). */
    doFetch(conversationId, created);
    created.stopChannel = subscribeTable(
      "pending_messages",
      () => doFetch(conversationId, created),
      {
        filter: `conversation_id=eq.${conversationId}`,
        onReconnect: () => doFetch(conversationId, created),
        reconcileOnSubscribe: true,
      },
    );
  }
  m.listeners.add(listener);
  listener(m.rows);
  return () => {
    const mgr = managers.get(conversationId);
    if (!mgr) return;
    mgr.listeners.delete(listener);
    if (mgr.listeners.size === 0) {
      mgr.stopChannel();
      managers.delete(conversationId);
    }
  };
}
