/* ─── message delete repo — per-operator hide + WhatsApp revoke (2026-07-15) ───
   TWO honest deletes, separate from the team-comment soft-delete (deleted_at):

   (A) message_hides — PER-OPERATOR view hide. Pure local view state: hiding a
       row removes it from THIS operator's stream only, never destroys the
       business-record row, and is reversible (unhide). No outbound effect, so
       (unlike reactions/revokes) it is safe on a non-live instance.

   (B) message_revokes — the outbound WhatsApp delete-for-everyone queue. Its OWN
       table, NEVER pending_messages (the deployed worker drains that body-first
       and would deliver a revoke as a TEXT message — CONTRACT FORB-1). The
       worker RevokeQueue sends the Baileys { delete } and, on success, stamps
       messages.revoked_at → the bubble tombstones. Enqueuing one transmits a
       REAL delete over the live socket, so it carries the same shouldSuppressSend
       safety gate as setMyReaction: a non-live instance must never write one. */

import { supabase } from "@/lib/supabase/client";
import { shouldSuppressSend } from "@/lib/messaging/liveSendOrigin";

export type MessageRevokeRow = {
  id: string;
  message_id: string;
  conversation_id: string | null;
  target_external_id: string | null;
  requested_by: string;
  status: "queued" | "sent" | "failed";
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

/* ═══ (A) Per-operator hide ═══ */

/** The set of message uuids the CURRENT operator has hidden in this conversation.
    RLS scopes message_hides to `hidden_by = current_operator_id()`, so this only
    ever returns the caller's own hides. */
export async function fetchHiddenMessageIds(
  conversationUuid: string,
): Promise<Set<string>> {
  const { data, error } = await supabase()
    .from("message_hides")
    .select("message_id")
    .eq("conversation_id", conversationUuid);
  if (error) throw error;
  return new Set((data ?? []).map((r: { message_id: string }) => r.message_id));
}

/** Hide a message from the current operator's stream. Idempotent (PK
    message_id+hidden_by). `operatorId` must equal current_operator_id() or RLS
    rejects the write — that mismatch is surfaced, never swallowed. */
export async function hideMessageForOperator(args: {
  messageUuid: string;
  conversationUuid: string | null;
  operatorId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  // Fail closed BEFORE any write: an empty operator id would insert a
  // hidden_by='' row (and RLS would reject it anyway) — never touch Supabase.
  if (!args.operatorId) return { ok: false, error: "no signed-in operator" };
  const { error } = await supabase()
    .from("message_hides")
    .upsert(
      {
        message_id: args.messageUuid,
        conversation_id: args.conversationUuid,
        hidden_by: args.operatorId,
      },
      { onConflict: "message_id,hidden_by", ignoreDuplicates: true },
    );
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Un-hide (the undo path) — deletes the operator's own hide row. */
export async function unhideMessageForOperator(args: {
  messageUuid: string;
  operatorId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!args.operatorId) return { ok: false, error: "no signed-in operator" };
  const { error } = await supabase()
    .from("message_hides")
    .delete()
    .eq("message_id", args.messageUuid)
    .eq("hidden_by", args.operatorId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Realtime — the operator's own hides changing (a second device / tab hiding
    or restoring). Caller refetches on any event (rows are tiny). */
export function subscribeToHides(
  conversationUuid: string,
  onChange: () => void,
): () => void {
  const channel = supabase()
    .channel(`message-hides-${conversationUuid.slice(0, 13)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "message_hides",
        filter: `conversation_id=eq.${conversationUuid}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase().removeChannel(channel);
  };
}

/* ═══ (B) WhatsApp delete-for-everyone (revoke) ═══ */

export async function fetchRevokesForConversation(
  conversationUuid: string,
): Promise<MessageRevokeRow[]> {
  const { data, error } = await supabase()
    .from("message_revokes")
    .select("*")
    .eq("conversation_id", conversationUuid);
  if (error) throw error;
  return (data ?? []) as MessageRevokeRow[];
}

/** Queue a real WhatsApp delete-for-everyone for one outbound message. The
    worker RevokeQueue transmits it and stamps messages.revoked_at on success.
    Returns the queue row (status 'queued', or 'sent' if already revoked). */
export async function requestWhatsAppRevoke(args: {
  messageUuid: string;
  conversationUuid: string | null;
  operatorId: string;
  targetExternalId: string | null;
}): Promise<{ ok: true; row: MessageRevokeRow } | { ok: false; error: string }> {
  /* SAFETY GATE — message_revokes is a worker-drained OUTBOUND queue: a row this
     writes is transmitted over the live WhatsApp socket as a real delete-for-
     everyone. A non-live instance (localhost / private / unset origin) must never
     write one, or the deployed worker deletes a real message for a test click.
     Mirrors setMyReaction + enqueueOutbound. HONEST: ok:false so the UI never
     renders an unsent revoke as pending/done. */
  if (shouldSuppressSend()) {
    console.warn(
      "[messageRevoke] revoke SUPPRESSED — non-live instance; nothing transmitted.",
    );
    return { ok: false, error: "non-live instance — WhatsApp delete not sent" };
  }
  if (!args.operatorId) return { ok: false, error: "no signed-in operator" };

  /* One revoke row per message (unique index). A prior FAILED row is retried in
     place (flip back to queued); a 'sent' row means it's already revoked. */
  const { data: existing, error: exErr } = await supabase()
    .from("message_revokes")
    .select("*")
    .eq("message_id", args.messageUuid)
    .maybeSingle();
  if (exErr) return { ok: false, error: exErr.message };

  if (existing) {
    if ((existing as MessageRevokeRow).status === "sent") {
      return { ok: true, row: existing as MessageRevokeRow };
    }
    const { data, error } = await supabase()
      .from("message_revokes")
      .update({ status: "queued", last_error: null, requested_by: args.operatorId })
      .eq("id", (existing as MessageRevokeRow).id)
      .select("*")
      .single();
    return error
      ? { ok: false, error: error.message }
      : { ok: true, row: data as MessageRevokeRow };
  }

  const { data, error } = await supabase()
    .from("message_revokes")
    .insert({
      message_id: args.messageUuid,
      conversation_id: args.conversationUuid,
      target_external_id: args.targetExternalId,
      requested_by: args.operatorId,
      status: "queued",
    })
    .select("*")
    .single();
  /* Lost the race: a parallel tab queued the one revoke a hair earlier — the
     unique index rejects this insert. Re-read + re-queue instead of a raw
     "duplicate key" toast. */
  if (error?.code === "23505") {
    const { data: raced } = await supabase()
      .from("message_revokes")
      .select("*")
      .eq("message_id", args.messageUuid)
      .maybeSingle();
    if (raced) {
      if ((raced as MessageRevokeRow).status === "sent") {
        return { ok: true, row: raced as MessageRevokeRow };
      }
      const { data: upd, error: updErr } = await supabase()
        .from("message_revokes")
        .update({ status: "queued", last_error: null, requested_by: args.operatorId })
        .eq("id", (raced as MessageRevokeRow).id)
        .select("*")
        .single();
      return updErr
        ? { ok: false, error: updErr.message }
        : { ok: true, row: upd as MessageRevokeRow };
    }
  }
  return error
    ? { ok: false, error: error.message }
    : { ok: true, row: data as MessageRevokeRow };
}

export function subscribeToRevokes(
  conversationUuid: string,
  onChange: () => void,
): () => void {
  const channel = supabase()
    .channel(`message-revokes-${conversationUuid.slice(0, 13)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "message_revokes",
        filter: `conversation_id=eq.${conversationUuid}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase().removeChannel(channel);
  };
}
