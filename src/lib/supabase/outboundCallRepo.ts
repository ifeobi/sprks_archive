/* Outbound call-back log — attempt-then-promote writes on public.messages.
 *
 * Lane B of outbound call-back (src/docs/briefs/outbound-callback-from-sprks.md).
 * The BROWSER is the originator, so the FE writes the honest call record:
 *   1. insertOutboundCallAttempt — ONE message row per dial, status "attempted",
 *      written + AWAITED BEFORE the SIP INVITE (CONTRACT INV-4/FORB-2/PERS-1).
 *   2. promoteOutboundCall — patches THAT SAME row (by external_id) as the SIP
 *      lifecycle advances: connecting → answered(+answeredAt) → final
 *      (answered+durationSec | no_answer | failed). Never fabricates "answered"
 *      (CONTRACT INV-5/PERS-2).
 *
 * The row follows the existing voice message contract (channel "voice", direction
 * "out", conversation_id = the open thread's uuid, unique external_id
 * "voice-out:<clientDialId>", eventType/eventPayload in the data blob). It writes
 * the SAME columns messageToRow writes, so inboxRepo.rowToMessage rehydrates it
 * correctly on reload (eventType/eventPayload ride the `data` spread) — one
 * correctly-ordered outbound call bubble, from Supabase, survives a reload
 * (PERS-3). The open-thread realtime subscription echoes both the INSERT and the
 * UPDATE, so the bubble appears + promotes live without any local optimistic copy
 * (so no double-render, no CDR-ingest duplicate — the stable external_id dedupes
 * any future outbound-CDR writer too, FORB-4).
 *
 * Mirrors the inboxRepo write idioms; kept as its own module so the outbound path
 * is self-contained. NO SIP secret is ever read/written here (FORB-5). */

"use client";

import { supabase } from "@/lib/supabase/client";
import {
  buildAttemptEventPayload,
  buildPromotedEventPayload,
  type OutboundCallFacts,
  type OutboundLogStatus,
} from "@/ui/chrome/softphone/outgoingCall";

export type OutboundWriteResult = { ok: boolean; error?: string; duplicate?: boolean };

/** external_id for the attempt row — the stable client dial id key (CONTRACT
 *  INV-4). A future outbound-CDR ingest MUST reuse this to patch, never insert a
 *  second row (FORB-4). */
export function outboundExternalId(clientDialId: string): string {
  return `voice-out:${clientDialId}`;
}

/** Stable UI/message id (= legacy_id) so the INSERT echo and every UPDATE echo
 *  merge onto ONE bubble in the open-thread stream (id-keyed hydrate). Distinct
 *  from the CM-<n> counter ids, so it never perturbs the mint counter. */
function outboundMessageId(clientDialId: string): string {
  return `oc-${clientDialId}`;
}

/** Human body line (last_message_preview / fallback text) — the bubble itself
 *  renders from eventPayload, so this is secondary, but kept honest per status. */
function outboundBody(facts: OutboundCallFacts, status: OutboundLogStatus, durationSec?: number): string {
  const callee = facts.contactName?.trim() || facts.toNumber;
  const base = `Outbound call — ${callee} · ${facts.lineLabel}`;
  switch (status) {
    case "answered":
      return typeof durationSec === "number" && durationSec > 0
        ? `${base} · ${Math.floor(durationSec / 60)}m ${durationSec % 60}s`
        : base;
    case "no_answer":
      return `${base} · No answer`;
    case "failed":
      return `${base} · Failed`;
    default:
      return base;
  }
}

/** TRUE for a Postgres unique-violation on external_id — a double-click, retry,
 *  or CDR echo that raced onto the same clientDialId. Read as idempotent success
 *  (the row already landed), never a placebo failure (mirrors logInboundCall's
 *  isCallIdDuplicate). */
function isExternalIdDuplicate(err: unknown): boolean {
  const s = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (s.includes("23505") || s.includes("duplicate key")) && s.includes("external_id");
}

/**
 * The set of CURRENT statuses from which a promote to `next` may write — the
 * monotonic + terminal rule expressed as a WHERE predicate (CONTRACT
 * INV-5/PERS-2/AC-7, finding 4). Applied atomically in the UPDATE, so a
 * concurrent status change between our read and write makes the write a no-op
 * (never reverts a decided call):
 *   • → connecting : only from 'attempted'.
 *   • → answered   : from 'attempted' | 'connecting' | 'answered' (duration refine).
 *   • → no_answer / failed : from 'attempted' | 'connecting' (never reopen a terminal).
 */
function allowedPrevStatuses(next: string): string[] {
  switch (next) {
    case "connecting":
      return ["attempted"];
    case "answered":
      return ["attempted", "connecting", "answered"];
    case "no_answer":
    case "failed":
      return ["attempted", "connecting"];
    default:
      return ["attempted"];
  }
}

/** The message row this build writes — the SAME columns messageToRow writes so
 *  rowToMessage rehydrates it. eventType + eventPayload live in `data` (the blob
 *  rowToMessage spreads first), which is what carries them across a reload. */
function buildRow(params: {
  conversationUuid: string;
  facts: OutboundCallFacts;
  eventPayload: Record<string, unknown>;
  body: string;
  senderName?: string | null;
  senderHandle?: string | null;
  fromUserId?: string | null;
}): Record<string, unknown> {
  const { conversationUuid, facts, eventPayload, body, senderName, senderHandle, fromUserId } = params;
  const id = outboundMessageId(facts.clientDialId);
  const externalId = outboundExternalId(facts.clientDialId);
  const messageData: Record<string, unknown> = {
    id,
    conversationId: conversationUuid,
    channel: "voice",
    direction: "out",
    visibility: "team",
    eventType: "outbound_call",
    eventPayload,
    body,
    externalId,
    createdAt: facts.startedAt,
    ...(senderName ? { senderName } : {}),
    ...(fromUserId ? { fromUserId } : {}),
  };
  return {
    legacy_id: id,
    conversation_id: conversationUuid,
    channel: "voice",
    direction: "out",
    body,
    sender_name: senderName ?? null,
    sender_handle: senderHandle ?? null,
    external_id: externalId,
    sent_at: facts.startedAt,
    data: messageData,
  };
}

/**
 * INSERT the attempt row (status "attempted"). AWAIT this and require ok:true
 * BEFORE sending the SIP INVITE (CONTRACT INV-4/FORB-2): a persistence failure
 * must remain visible and must NOT dial. A unique-violation on external_id (a
 * double-click that raced) is idempotent success, not a second row (EDGE-3).
 */
export async function insertOutboundCallAttempt(params: {
  conversationUuid: string;
  facts: OutboundCallFacts;
  senderName?: string | null;
  senderHandle?: string | null;
  fromUserId?: string | null;
}): Promise<OutboundWriteResult> {
  // conversation_id is NOT NULL (CONTRACT INV-4/AUTH-2) — reject a blank/whitespace
  // thread id BEFORE any Supabase call, so a mis-resolved thread never inserts a
  // dangling row (and the dial that awaits this fails closed, no INVITE).
  if (!params.conversationUuid || !params.conversationUuid.trim()) {
    return { ok: false, error: "no conversation to log the call onto" };
  }
  const eventPayload = buildAttemptEventPayload(params.facts);
  const body = outboundBody(params.facts, "attempted");
  const row = buildRow({ ...params, eventPayload, body });
  try {
    const { error } = await supabase().from("messages").insert(row);
    if (error) {
      if (isExternalIdDuplicate(error)) return { ok: true, duplicate: true };
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    if (isExternalIdDuplicate(err)) return { ok: true, duplicate: true };
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * PROMOTE the attempt row (patch by external_id) as the SIP lifecycle advances.
 * Rebuilds the WHOLE payload from the captured facts (no read-modify-write race)
 * and updates the same row. Verifies a row was actually touched (.select) — a
 * 0-row update means the row isn't there/isn't ours, which must surface, never a
 * silent success (CONTRACT PERS-2/FORB-3). "answered" is only ever passed after a
 * real SIP media-established event (the provider gates that — INV-5).
 */
export async function promoteOutboundCall(params: {
  facts: OutboundCallFacts;
  status: Exclude<OutboundLogStatus, "attempted">;
  answeredAtIso?: string;
  endedAtIso?: string;
  durationSec?: number;
}): Promise<OutboundWriteResult> {
  const eventPayload = buildPromotedEventPayload(params.facts, {
    status: params.status,
    answeredAt: params.answeredAtIso,
    endedAt: params.endedAtIso,
    durationSec: params.durationSec,
  });
  const externalId = outboundExternalId(params.facts.clientDialId);
  /* Does THIS promote carry terminal facts of its own? A mid-call "answered"
     refine carries neither an end time nor a duration.

     Merging the payload is not enough on its own: the read and the update are two
     round trips, so a terminal write that lands between them makes the merge base
     stale, and because 'answered' is an allowed previous status the duration-less
     update would still succeed and wipe the settled row (Codex ship-gate
     2026-07-25). So a duration-less "answered" is not allowed to touch a row that
     already reached 'answered' — the WHERE predicate excludes it, the update
     matches 0 rows, and it is correctly read as superseded. */
  const carriesTerminalFacts =
    params.endedAtIso !== undefined ||
    (Number.isInteger(params.durationSec) && (params.durationSec as number) >= 0);
  const allowed =
    params.status === "answered" && !carriesTerminalFacts
      ? ["attempted", "connecting"]
      : allowedPrevStatuses(params.status);
  try {
    // Read the CURRENT row's data blob so identity fields (id, conversationId,
    // channel, senderName…) are preserved and ONLY eventPayload + body change.
    const { data: existing, error: readErr } = await supabase()
      .from("messages")
      .select("data")
      .eq("external_id", externalId)
      .maybeSingle();
    if (readErr) return { ok: false, error: readErr.message };
    if (!existing) {
      return { ok: false, error: "the outbound call row isn't saved — nothing to promote" };
    }
    const prevData = ((existing as { data?: Record<string, unknown> }).data ?? {}) as Record<string, unknown>;
    /* MERGE the payload, never rebuild it. `answered → answered` is an allowed
       transition (a duration refine), and a mid-call promote carries no endedAt
       or durationSec — so rebuilding from facts alone ERASED the terminal facts
       the hangup had already written, and the call log lost its duration. The
       builder omits absent keys, so this spread keeps whatever is already
       recorded and lets genuinely new values win. */
    const prevPayload = (prevData.eventPayload ?? {}) as Record<string, unknown>;
    const mergedPayload = { ...prevPayload, ...eventPayload };
    /* The body sentence must describe the MERGED record, otherwise a refine that
       carries no duration would rewrite "Answered · 4m 12s" back to "Answered". */
    const mergedDuration =
      typeof mergedPayload.durationSec === "number" ? mergedPayload.durationSec : undefined;
    const body = outboundBody(params.facts, params.status, mergedDuration);
    const nextData = { ...prevData, eventPayload: mergedPayload, body };
    // ATOMIC monotonic guard (finding 4): the WHERE predicate — not a JS check on
    // the stale read — decides the write. A concurrent status change between the
    // read above and this update makes it match 0 rows, so it can never revert a
    // decided call. `.select("id")` reports what was actually touched.
    const { data: touched, error } = await supabase()
      .from("messages")
      .update({ data: nextData, body })
      .eq("external_id", externalId)
      .in("data->eventPayload->>status", allowed)
      .select("id");
    if (error) return { ok: false, error: error.message };
    if (touched && touched.length > 0) return { ok: true };
    // 0 rows — distinguish SUPERSEDED (status advanced past our predicate → this
    // promote is a no-op, ok:true) from a GENUINE failure (row gone / RLS-hidden
    // while the status is still one we should have matched → surface it). Probe
    // only on this failure path.
    const { data: nowRow, error: probeErr } = await supabase()
      .from("messages")
      .select("data")
      .eq("external_id", externalId)
      .maybeSingle();
    if (probeErr) return { ok: false, error: probeErr.message };
    if (!nowRow) {
      return { ok: false, error: "the outbound call row isn't saved (or isn't yours) — nothing changed" };
    }
    const nowStatus = String(
      ((((nowRow as { data?: Record<string, unknown> }).data ?? {}).eventPayload as { status?: unknown } | undefined)
        ?.status) ?? "attempted",
    );
    // Advanced past our predicate → a concurrent writer won → superseded no-op.
    if (!allowed.includes(nowStatus)) return { ok: true };
    // Status is still one our predicate covers, yet 0 rows → the write was blocked
    // for another reason (RLS / the row vanished) → an honest failure.
    return { ok: false, error: "the outbound call row isn't saved (or isn't yours) — nothing changed" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
