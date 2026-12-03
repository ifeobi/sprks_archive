/* Hook — keeps a live map of pending_messages rows keyed by their
 * visible_message_id. The Inbox uses this to render per-message
 * "sending…" / "sent ✓" / "stalled" / "failed" chips, and to surface
 * the dead-letter retry banner.
 *
 * One subscription per signed-in session, scoped to the active
 * conversation. Drains on conversation switch to avoid memory churn. */

"use client";

import { useEffect, useState } from "react";
import { subscribePendingStatus } from "@/lib/supabase/pendingStatusStore";
import {
  isScheduledRow,
  type OutboundChannel,
  type PendingMessageRow,
} from "@/lib/supabase/pendingMessagesRepo";
import {
  getLocalSendFailures,
  subscribeLocalSendFailures,
} from "@/lib/supabase/localSendFailures";
import {
  isScheduledTakenBack,
  subscribeScheduledTakebacks,
} from "@/lib/supabase/scheduledTakebacks";

export interface PendingStatusMap {
  /** Map keyed by the originating message's id (public.messages.id) →
   *  the latest pending_messages row for it. */
  byMessageId: Map<string, PendingMessageRow>;
  /** Any row in 'failed' or 'dead' that the UI should surface as a
   *  banner. Sorted newest first. */
  failed: PendingMessageRow[];
  /** Send-later rows still waiting for their time (queued + future
   *  scheduled_for), soonest first — drives the thread's Scheduled strip.
   *  A scheduled send has NO visible message until the worker dispatches
   *  it, so this list is the strip's only data source. */
  scheduled: PendingMessageRow[];
}

const EMPTY: PendingStatusMap = { byMessageId: new Map(), failed: [], scheduled: [] };

export function usePendingStatusMap(conversationId: string | null): PendingStatusMap {
  const [map, setMap] = useState<PendingStatusMap>(EMPTY);

  useEffect(() => {
    if (!conversationId) {
      setMap(EMPTY);
      return;
    }
    let cancelled = false;
    /* Last DB rows we fetched, kept so a client-side failure change can
       re-merge without another round-trip. */
    let lastRows: PendingMessageRow[] = [];

    const buildMap = (rows: PendingMessageRow[]): PendingStatusMap => {
      const byMessageId = new Map<string, PendingMessageRow>();
      const failed: PendingMessageRow[] = [];
      for (const r of rows) {
        /* Prefer the store message id the enqueue stamped into
           metadata.client_message_id — that's what the chat row looks
           up by. Fall back to visible_message_id (the Supabase uuid)
           for rows written by a path that set it instead. */
        const metaId =
          r.metadata && typeof r.metadata === "object"
            ? (r.metadata as Record<string, unknown>).client_message_id
            : undefined;
        const key =
          (typeof metaId === "string" && metaId) || r.visible_message_id;
        if (key) byMessageId.set(String(key), r);
        if (r.status === "failed" || r.status === "dead") failed.push(r);
      }
      /* Overlay client-side send-queue failures the DB never recorded — the
         insert that would have created the row is the very thing that failed,
         so the dead-letter fallback (same table) can't surface it either. A
         real row always wins: if a pending row DID land for the message, that
         durable truth supersedes the local mark and we skip the synthetic.
         Synthetic rows light the per-message "! send failed" chip AND show in
         the dead-letter banner — they're tagged `local_only` (id `local-fail:…`)
         so the banner's Resend re-enqueues from the saved payload instead of
         re-queueing a DB row that doesn't exist. */
      for (const lf of getLocalSendFailures(conversationId)) {
        if (byMessageId.has(lf.messageId)) continue;
        const synthetic: PendingMessageRow = {
          id: `local-fail:${lf.messageId}`,
          conversation_id: conversationId,
          channel: lf.channel as OutboundChannel,
          status: "failed",
          attempt_count: 0,
          last_error: lf.reason,
          next_attempt_at: new Date(lf.at).toISOString(),
          sent_at: null,
          visible_message_id: null,
          metadata: { client_message_id: lf.messageId, local_only: true },
          scheduled_for: null,
          body: lf.body ?? "",
          target_handle: lf.targetHandle ?? "",
          created_at: new Date(lf.at).toISOString(),
        };
        byMessageId.set(lf.messageId, synthetic);
        failed.push(synthetic);
      }
      // Newest failed first — operator sees the freshest break first.
      failed.sort((a, b) => b.next_attempt_at.localeCompare(a.next_attempt_at));
      // Scheduled soonest first — the next send tops the strip. Overlay the
      // cross-surface tombstones: a row cancelled / fired from the Outbound
      // panel (or another tab) is a DELETE/flip this filtered channel never
      // delivers, so without this the strip would keep a phantom row.
      const scheduled = rows
        .filter(isScheduledRow)
        .filter((r) => !isScheduledTakenBack(r.id))
        .sort((a, b) => a.next_attempt_at.localeCompare(b.next_attempt_at));
      return { byMessageId, failed, scheduled };
    };

    const rebuild = () => {
      if (!cancelled) setMap(buildMap(lastRows));
    };

    /* Paint any EXISTING local failures for this conversation right away — don't
       wait for the initial network fetch to resolve before a known "! send
       failed" shows (e.g. switching back to a conversation that already has
       one). The fetch below then folds in the DB rows. */
    rebuild();

    /* Shared per-conversation pending state — ONE fetch + ONE realtime channel
       for this conversation across EVERY usePendingStatusMap instance (the
       thread's SingleStreamChat AND its ScheduledSendsStrip both mount this
       hook; before this, each fired its own fetch + channel + reconcile-on-
       subscribe refetch → ~4+ duplicate pending reads per open). The manager
       owns the fetch, the resilient channel (per-conversation filter, reconnect
       reconcile, reconcile-on-subscribe race-closer) and the one-time clearing
       of a superseded local "! send failed" mark; this hook just derives its own
       overlay map from the shared rows. The manager hands us its current rows
       synchronously on subscribe (possibly [] pre-fetch), then again per fetch. */
    const unsubShared = subscribePendingStatus(conversationId, (rows) => {
      if (cancelled) return;
      lastRows = rows;
      rebuild();
    });

    /* Re-merge when a client-side send failure is recorded or cleared — no DB
       round-trip, just rebuild from the rows we already hold. */
    const unsubLocal = subscribeLocalSendFailures(rebuild);
    /* Re-merge when a scheduled send is taken back from any surface, so the
       phantom-row case (cancel from the panel while this thread is open) hides
       instantly without waiting for a DB event this filtered channel won't get. */
    const unsubTakebacks = subscribeScheduledTakebacks(rebuild);

    return () => {
      cancelled = true;
      unsubShared();
      unsubLocal();
      unsubTakebacks();
    };
  }, [conversationId]);

  return map;
}
