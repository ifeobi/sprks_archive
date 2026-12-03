/* Pending Messages repository — outbound queue.
 *
 * SPRKS UI inserts a row whenever a CLIENT-direction outbound message
 * is created (Send button on the Inbox composer for a real channel —
 * email / whatsapp / livechat). The worker at worker.sprks.net picks it
 * up via realtime, dispatches via the right channel adapter, and flips
 * the row status to 'sent' or 'failed'. SPRKS UI sees that flip via
 * realtime and updates the visible message's chip (sending → sent).
 *
 * Schema: supabase/migrations/0020_pending_messages.sql.
 *
 * Team-note / internal messages SKIP this queue — they live only in
 * public.messages and never get transmitted to a real channel. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import { shouldSuppressSend } from "@/lib/messaging/liveSendOrigin";

export type OutboundChannel =
  | "whatsapp"
  | "email"
  | "livechat"
  | "sms"
  | "voice"
  | "meeting"
  | "manual";

export interface EnqueueOutboundInput {
  conversationId: string;        // legacy_id form (CV-001 etc.)
  channel: OutboundChannel;
  targetHandle: string;          // phone | email | livechat session id
  body: string;
  bodyHtml?: string | null;
  attachments?: unknown[];
  credentialId?: string | null;  // optional — null = pick first connected
  metadata?: Record<string, unknown>;
  visibleMessageId?: string | null; // public.messages row id for the chip flip
  /** Send later — ISO timestamp. Sets next_attempt_at (the worker's claim
   *  RPC only takes rows whose time has come — a 5s poll makes pickup
   *  near-exact) AND scheduled_for (the immutable intent stamp retries
   *  never move). Omit for a normal immediate send. */
  sendAt?: string;
}

export async function enqueueOutbound(input: EnqueueOutboundInput): Promise<string | null> {
  /* SAFETY GATE — a non-live instance (localhost / private / unset origin: a local
     `npm run dev`, an end-to-end test run) must never enqueue a REAL transmittable
     message: the deployed worker holds live WhatsApp/email sessions and would send it
     for real. Refuse here so no client-originated send (inbox reply, forward, agent,
     statement) can leave the wire from a test instance. A real deployed instance
     (dev.sprks.net / sprks.net) has a public origin and is unaffected. The unit-test
     runtime (jsdom origin = localhost) is exempted so send-path tests still exercise
     the enqueue. */
  if (shouldSuppressSend()) {
    console.warn("[pendingMessages] enqueue SUPPRESSED — non-live instance; nothing transmitted.");
    return null;
  }
  const { data, error } = await supabase()
    .from("pending_messages")
    .insert({
      conversation_id: input.conversationId,
      channel: input.channel,
      target_handle: input.targetHandle,
      body: input.body,
      body_html: input.bodyHtml ?? null,
      attachments: input.attachments ?? [],
      credential_id: input.credentialId ?? null,
      metadata: input.metadata ?? {},
      visible_message_id: input.visibleMessageId ?? null,
      // status / attempt_count default at DB level; next_attempt_at defaults
      // to now() for immediate sends and is the chosen time for scheduled ones.
      ...(input.sendAt ? { next_attempt_at: input.sendAt, scheduled_for: input.sendAt } : {}),
    })
    .select("id")
    .single();
  if (error) {
    console.error("[pendingMessages] enqueue failed", error);
    return null;
  }
  return (data?.id as string | undefined) ?? null;
}

/** Record an outbound that can't be transmitted because the contact has
 *  no email / phone / WhatsApp handle on file. Writes a row already in
 *  the terminal 'failed' state so the conversation's dead-letter banner
 *  surfaces it honestly (with Retry / Discard) instead of the message
 *  sitting in the thread looking sent. No worker will pick this up —
 *  Retry only becomes meaningful once the operator adds the missing
 *  number, which the reason text tells them to do.
 *
 *  (A send whose QUEUE INSERT failed is handled differently — by an
 *  in-session local mark in `localSendFailures`, NOT a second row here —
 *  because writing to this same table can duplicate a row the insert may
 *  actually have committed; see DeskStore's outbound diff-effect.) */
export async function recordUnsendableOutbound(input: {
  conversationId: string;
  channel: OutboundChannel;
  body: string;
  reason: string;
  /** Store message id so the per-message chip shows "! send failed" on
   *  the exact message, not only in the dead-letter banner. */
  clientMessageId?: string;
}): Promise<void> {
  const { error } = await supabase()
    .from("pending_messages")
    .insert({
      conversation_id: input.conversationId,
      channel: input.channel,
      target_handle: "",
      body: input.body,
      status: "failed",
      last_error: input.reason,
      metadata: input.clientMessageId
        ? { client_message_id: input.clientMessageId }
        : {},
    });
  if (error) {
    console.error("[pendingMessages] record-unsendable failed", error);
  }
}

export interface PendingMessageRow {
  id: string;
  conversation_id: string;
  channel: OutboundChannel;
  status: "queued" | "claimed" | "sent" | "failed" | "dead";
  attempt_count: number;
  last_error: string | null;
  next_attempt_at: string;
  sent_at: string | null;
  visible_message_id: string | null;
  /** Worker contract carries the originating store message id here
   *  (`client_message_id`) so the UI can map a queue row to the exact
   *  on-screen message — the Supabase messages uuid isn't known at
   *  enqueue time (server-generated by a fire-and-forget insert). */
  metadata: Record<string, unknown> | null;
  /** Send-later intent stamp (immutable — retries move next_attempt_at,
   *  never this). NULL on immediate sends. A queued row with this set is
   *  "scheduled": the thread strip + queue panel render it, and the
   *  Cockpit tile excludes it from "stuck". */
  scheduled_for: string | null;
  /** The queued body — the Scheduled strip's preview + cancel-to-draft
   *  fallback when metadata.visible_payload is absent. */
  body: string;
  target_handle: string;
  created_at: string;
}

/** True when a row is a not-yet-dispatched scheduled send — i.e. "waiting by
 *  design", the state the strip + panel Scheduled section + Cockpit tile treat
 *  as healthy (never "stuck").
 *
 *  Keyed on `next_attempt_at` (the row's ACTUAL due time), NOT the immutable
 *  `scheduled_for` intent stamp, and gated on `attempt_count === 0`. That
 *  distinction is what keeps two clocks honest:
 *    • Send now sets next_attempt_at = now → no longer future → not scheduled,
 *      so the moment the operator fires it, it counts as in-flight (and the
 *      Cockpit tile can see it stall if the worker is down) instead of staying
 *      a green "Scheduled" row while it's actually due.
 *    • A scheduled row that fails and is retrying has attempt_count > 0 (and a
 *      backoff next_attempt_at in the near future) → it drops out of "scheduled"
 *      into the failed/attention flow where it belongs, instead of re-appearing
 *      as a serene scheduled row mid-retry.
 *  scheduled_for stays required so a normal immediate send (scheduled_for null)
 *  is never mistaken for scheduled. */
export function isScheduledRow(
  r: Pick<PendingMessageRow, "status" | "scheduled_for" | "next_attempt_at" | "attempt_count">,
): boolean {
  return (
    r.status === "queued" &&
    r.scheduled_for != null &&
    r.attempt_count === 0 &&
    new Date(r.next_attempt_at).getTime() > Date.now()
  );
}

/** Subscribe to status flips on the queue. The UI uses this to flip a
 *  message row's chip from "sending..." to "sent" / "failed". */
export function subscribeToPendingMessages(onChange: (row: PendingMessageRow) => void): () => void {
  return resilientSubscribe({
    name: "pending-messages-ui",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "pending_messages" },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (payload: any) => onChange(payload.new as PendingMessageRow),
      ),
  });
}

/** One-shot fetch — used on mount to seed the UI's pending-status map. */
export async function fetchPendingForConversation(conversationId: string): Promise<PendingMessageRow[]> {
  const { data, error } = await supabase()
    .from("pending_messages")
    .select("id, conversation_id, channel, status, attempt_count, last_error, next_attempt_at, sent_at, visible_message_id, metadata, scheduled_for, body, target_handle, created_at")
    .eq("conversation_id", conversationId)
    /* 'sent' included so the delivered ✓ actually renders — without it
       the chip vanishes the instant the worker succeeds, which reads
       as "did it send?" rather than confirmation. 'dead' included so a
       permanently-failed send stays visible (the map + dead-letter banner
       already handle it) — otherwise a dead outbound message has no row at
       all and could be mistaken for "delivered" (e.g. folded into a "Sent"
       media album). */
    .in("status", ["queued", "claimed", "sent", "failed", "dead"])
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    console.error("[pendingMessages] fetch failed", error);
    return [];
  }
  return (data ?? []) as PendingMessageRow[];
}

/** Bump a failed/dead pending row back to `queued` so the worker retries.
 *  Used by the "Retry" button on the dead-letter banner.
 *  CONDITIONAL on status IN (failed, dead): a stale banner/panel could otherwise
 *  flip a row another operator already retried — now claimed or sent — back to
 *  queued, which re-sends it (duplicate message) and corrupts the audit trail.
 *  HONEST: reports false when 0 rows changed (already moved on) so the UI can
 *  say "it moved on" instead of a fake success. */
export async function retryPendingMessage(id: string): Promise<boolean> {
  /* SAFETY GATE — resetting a failed/dead row to queued+due-now hands it back to the
     live worker to TRANSMIT. Same wire-touch as a fresh enqueue, so suppress it on a
     non-live instance (localhost / private / unset origin). HONEST: false = "nothing
     made sendable" (the caller shows a warn, never a fake "re-queued"). */
  if (shouldSuppressSend()) {
    console.warn("[pendingMessages] retry SUPPRESSED — non-live instance; nothing re-queued.");
    return false;
  }
  const { data, error } = await supabase()
    .from("pending_messages")
    .update({
      status: "queued",
      attempt_count: 0,
      last_error: null,
      next_attempt_at: new Date().toISOString(),
    })
    .eq("id", id)
    .in("status", ["failed", "dead"])
    .select("id");
  if (error) {
    console.error("[pendingMessages] retry failed", error);
    return false;
  }
  return (data ?? []).length > 0;
}

export interface OutboundQueueRow {
  id: string;
  conversation_id: string;
  channel: OutboundChannel;
  status: "queued" | "claimed" | "failed" | "dead";
  target_handle: string;
  body: string;
  attempt_count: number;
  last_error: string | null;
  next_attempt_at: string;
  scheduled_for: string | null;
  created_at: string;
  metadata: Record<string, unknown> | null;
}

/** The whole outbound queue, newest first — feeds the Outbound Queue panel:
 *  scheduled sends (queued + future scheduled_for), anything in flight
 *  (queued/claimed whose time has come), and the failed/dead problem pile.
 *  'sent' rows are history, not queue — excluded. */
export async function fetchOutboundQueue(): Promise<OutboundQueueRow[]> {
  /* Abort after 8s so a slow/stalled Supabase doesn't leave the panel
     hung on "Loading…" forever. A timeout or any other failure THROWS
     (not return []) so the caller can tell "couldn't load" apart from a
     genuinely empty queue — returning [] here would let a failed read
     render the misleading "queue is clear" empty state.

     TWO reads, unioned by id. Armed scheduled sends are the OLDEST-created
     rows (parked days ahead of their send time), so a single newest-200
     window silently drops them the moment the failed/dead pile grows (a
     401-row dead pile existed on dev this week; an SMTP outage makes
     hundreds overnight) — the armed send would then be invisible and
     unmanageable while it still fires. So:
       1. SCHEDULED — EVERY non-sent scheduled send (queued / claimed / failed /
          dead, with an intent stamp), soonest first. Not just queued: a
          scheduled row that has been claimed (mid-dispatch), or failed/dead
          (its send bounced), must not vanish from BOTH queries when it's old
          and >200 newer rows exist — that's exactly the "armed send goes
          invisible" harm this split exists to prevent. Scheduled sends are a
          rare fraction of the queue, so this set is small; the queued portion
          is served by the partial index pending_messages_scheduled_idx.
       2. RECENT — the newest 200 of everything (in-flight, problems, and
          recently-created scheduled rows), for the Sending-now + Needs-
          attention sections.
     Merge + dedup by id; the panel re-sorts each section itself. */
  const cols =
    "id, conversation_id, channel, status, target_handle, body, attempt_count, last_error, next_attempt_at, scheduled_for, created_at, metadata";
  const sb = supabase();
  const [schedRes, recentRes] = await Promise.all([
    sb
      .from("pending_messages")
      .select(cols)
      .in("status", ["queued", "claimed", "failed", "dead"])
      .not("scheduled_for", "is", null)
      .order("next_attempt_at", { ascending: true })
      .limit(500)
      .abortSignal(AbortSignal.timeout(8000)),
    sb
      .from("pending_messages")
      .select(cols)
      .in("status", ["queued", "claimed", "failed", "dead"])
      .order("created_at", { ascending: false })
      .limit(200)
      .abortSignal(AbortSignal.timeout(8000)),
  ]);
  const err = schedRes.error || recentRes.error;
  if (err) {
    console.error("[pendingMessages] fetchOutboundQueue failed", err);
    throw new Error(err.message || "Outbound queue failed to load");
  }
  const byId = new Map<string, OutboundQueueRow>();
  for (const r of [
    ...((schedRes.data ?? []) as OutboundQueueRow[]),
    ...((recentRes.data ?? []) as OutboundQueueRow[]),
  ]) {
    byId.set(r.id, r);
  }
  return [...byId.values()];
}

/** Discard a failed/dead pending row — operator gives up on this send.
 *  HONEST: reports false when nothing was actually deleted (RLS denial,
 *  row already gone, or status moved on) so the UI never fakes success.
 *  Restricted to failed/dead ONLY: a dead-letter Discard must never delete a
 *  live `queued` send (a failed row another operator already requeued) — that
 *  would silently cancel a real outbound. Cancelling a scheduled/queued send is
 *  a separate, explicit action (cancelScheduledSend). */
export async function discardPendingMessage(id: string): Promise<boolean> {
  const { data, error } = await supabase()
    .from("pending_messages")
    .delete()
    .eq("id", id)
    .in("status", ["failed", "dead"])
    .select("id");
  if (error) {
    console.error("[pendingMessages] discard failed", error);
    return false;
  }
  return (data ?? []).length > 0;
}

/* ─── Send-later mutations — every one CONDITIONAL on status='queued' ───
   The worker claims a due row by flipping status queued→claimed, so
   "still queued" is the one true test for "not on its way yet". Each
   mutation matches on it and reports the affected-row count: 0 rows =
   the worker won the race (or RLS hid the row) → the caller shows an
   honest "already sending — too late", never a fake success. */

/** Cancel a scheduled send before the worker claims it. */
export async function cancelScheduledSend(id: string): Promise<boolean> {
  const { data, error } = await supabase()
    .from("pending_messages")
    .delete()
    .eq("id", id)
    .eq("status", "queued")
    .select("id");
  if (error) {
    console.error("[pendingMessages] cancel-scheduled failed", error);
    return false;
  }
  return (data ?? []).length > 0;
}

/** Move a scheduled send to a new time (intent stamp moves with it).
 *  `newMetadata` (optional) replaces the row's metadata in the same write —
 *  used to keep metadata.wake_at (the conversation snooze this send set)
 *  in step with the new time. Safe: the row is still 'queued', and the
 *  worker only writes metadata on claim/sent transitions. */
export async function rescheduleScheduledSend(
  id: string,
  newSendAt: string,
  newMetadata?: Record<string, unknown>,
): Promise<boolean> {
  /* SAFETY GATE — reschedule sets a live queued send's due time (which can move it
     EARLIER, an accelerated real send). A non-live instance must not reach into the
     live queue and re-time a real dispatch. Suppress here; HONEST false on miss.
     (Cancel/discard stay ungated — they only STOP a send, never transmit.) */
  if (shouldSuppressSend()) {
    console.warn("[pendingMessages] reschedule SUPPRESSED — non-live instance; due time unchanged.");
    return false;
  }
  const { data, error } = await supabase()
    .from("pending_messages")
    .update({
      next_attempt_at: newSendAt,
      scheduled_for: newSendAt,
      ...(newMetadata ? { metadata: newMetadata } : {}),
    })
    .eq("id", id)
    .eq("status", "queued")
    .select("id");
  if (error) {
    console.error("[pendingMessages] reschedule failed", error);
    return false;
  }
  return (data ?? []).length > 0;
}

/** The reason a queued take-back (cancel / send-now / reschedule) matched 0
 *  rows — so the UI stops telling every 0-row case "it's already on its way
 *  out" (a lie when the row was in fact cancelled elsewhere, the ghost-row
 *  case). Probes the row's live status:
 *    "gone"    → the row no longer exists → it was cancelled / discarded.
 *    "sending" → claimed or already sent → genuinely on its way / went.
 *    "unknown" → couldn't read (RLS / network) → neutral fallback message. */
export type TakeBackMiss = "gone" | "sending" | "unknown";

export async function probeTakeBackMiss(id: string): Promise<TakeBackMiss> {
  const { data, error } = await supabase()
    .from("pending_messages")
    .select("status")
    .eq("id", id)
    .maybeSingle();
  if (error) return "unknown";
  if (!data) return "gone";
  const status = (data as { status?: string }).status;
  /* Still queued but our conditional write matched 0 rows → almost certainly
     an RLS scope gap (not this operator's conversation); treat as unknown
     rather than claim it's sending. claimed/sent = truly on its way. */
  if (status === "claimed" || status === "sent") return "sending";
  return "unknown";
}

/** Fire a scheduled send immediately: making it due is all it takes —
 *  the worker's next poll (≤5s) claims it. If it was already claimed,
 *  it's literally being sent, which is what the operator asked for. */
export async function sendScheduledNow(id: string): Promise<boolean> {
  /* SAFETY GATE — making a scheduled row due-now tells the live worker to dispatch it
     immediately. Suppress on a non-live instance so a test box can't fire a real send
     early. HONEST: false = "not made due" (the caller reports the take-back miss). */
  if (shouldSuppressSend()) {
    console.warn("[pendingMessages] send-now SUPPRESSED — non-live instance; nothing made due.");
    return false;
  }
  const { data, error } = await supabase()
    .from("pending_messages")
    .update({ next_attempt_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "queued")
    .select("id");
  if (error) {
    console.error("[pendingMessages] send-now failed", error);
    return false;
  }
  return (data ?? []).length > 0;
}
