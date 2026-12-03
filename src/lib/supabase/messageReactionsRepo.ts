/* ─── message_reactions repo — conversation-reply-actions v3 (2026-07-06) ───
   Live reaction state per message + the outbound queue the worker drains.

   Semantics (WhatsApp's): ONE live reaction per actor identity per message —
   a new emoji replaces yours, empty removes. Outbound team rows insert as
   'queued' (the reactions worker sends over the thread's own socket and
   flips to 'sent'/'failed'); inbound client rows arrive from the worker as
   'sent'. The UI must render queued as PENDING — never as delivered
   (CONTRACT FORB-2).

   The one-live-per-actor unique index uses a coalesce() expression, which
   PostgREST upsert can't target — so writes here are select-then-write
   (an operator racing themselves just re-applies the same reaction). */

import { supabase } from "@/lib/supabase/client";
import { shouldSuppressSend } from "@/lib/messaging/liveSendOrigin";

export type MessageReactionRow = {
  id: string;
  message_id: string;
  conversation_id: string | null;
  emoji: string;
  actor: "team" | "client";
  reacted_by: string | null;
  status: "queued" | "sent" | "failed";
  target_external_id: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export async function fetchReactionsForConversation(
  conversationUuid: string,
): Promise<MessageReactionRow[]> {
  const { data, error } = await supabase()
    .from("message_reactions")
    .select("*")
    .eq("conversation_id", conversationUuid);
  if (error) throw error;
  return (data ?? []) as MessageReactionRow[];
}

/** Set / replace / remove ("" emoji) the CURRENT OPERATOR's reaction on a
    message. Returns the resulting row (null when a removal had nothing to
    remove) — the caller patches its local map with exactly this truth. */
export async function setMyReaction(args: {
  messageUuid: string;
  conversationUuid: string | null;
  emoji: string;
  userId: string;
  targetExternalId: string | null;
}): Promise<{ ok: true; row: MessageReactionRow | null } | { ok: false; error: string }> {
  /* SAFETY GATE — message_reactions is a worker-drained OUTBOUND queue: a row this
     writes as status:'queued' is transmitted over the live WhatsApp socket exactly
     like a pending_messages send. A non-live instance (localhost / private / unset
     origin: a local `npm run dev`, an end-to-end test) must never write one, or the
     deployed worker sends a real reaction for a test tap. Suppress every reaction
     write here (mirrors enqueueOutbound + performIdentityAsk). HONEST: ok:false so
     the UI never renders the reaction as applied/pending. A real deployed instance
     (public origin) is unaffected; the unit-test runtime is exempted. */
  if (shouldSuppressSend()) {
    console.warn("[messageReactions] reaction SUPPRESSED — non-live instance; nothing transmitted.");
    return { ok: false, error: "non-live instance — reaction not sent" };
  }
  /* There is exactly ONE team reaction per message — the operator's WhatsApp
     line is a single identity whether the reaction was made in-app (carries an
     operator uuid) or on the phone (echoed in with reacted_by = null). Match by
     (message, team) REGARDLESS of reacted_by, so an app tap collapses into the
     phone-echo row instead of inserting a second one (the "👍 2 from one guy"
     double-count, fixed 2026-07-12). The one-team-per-message unique index is
     the DB backstop. */
  const { data: existing, error: exErr } = await supabase()
    .from("message_reactions")
    .select("*")
    .eq("message_id", args.messageUuid)
    .eq("actor", "team")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (exErr) return { ok: false, error: exErr.message };

  if (args.emoji === "") {
    if (!existing) return { ok: true, row: null };
    /* Removal must be DELIVERED (WhatsApp needs an empty react sent), so it
       becomes a queued ''-emoji row the worker sends then deletes. A row that
       never went out (still queued/failed) can just be dropped locally. */
    if (existing.status === "sent") {
      const { data, error } = await supabase()
        .from("message_reactions")
        .update({ emoji: "", status: "queued", last_error: null })
        .eq("id", existing.id)
        .select("*")
        .single();
      return error
        ? { ok: false, error: error.message }
        : { ok: true, row: data as MessageReactionRow };
    }
    const { error } = await supabase()
      .from("message_reactions")
      .delete()
      .eq("id", existing.id);
    return error ? { ok: false, error: error.message } : { ok: true, row: null };
  }

  if (existing) {
    const { data, error } = await supabase()
      .from("message_reactions")
      .update({
        emoji: args.emoji,
        status: "queued",
        last_error: null,
        reacted_by: args.userId, // claim it — this operator is reacting now
        target_external_id: args.targetExternalId,
      })
      .eq("id", existing.id)
      .select("*")
      .single();
    return error
      ? { ok: false, error: error.message }
      : { ok: true, row: data as MessageReactionRow };
  }

  const { data, error } = await supabase()
    .from("message_reactions")
    .insert({
      message_id: args.messageUuid,
      conversation_id: args.conversationUuid,
      emoji: args.emoji,
      actor: "team",
      reacted_by: args.userId,
      status: "queued",
      target_external_id: args.targetExternalId,
    })
    .select("*")
    .single();
  /* Lost the race: a phone-echo (or a parallel operator) created the one team
     row a hair earlier, so the one-per-message unique index rejects this insert.
     Re-apply as an update instead of surfacing a raw "duplicate key" toast. */
  if (error?.code === "23505") {
    const { data: raced } = await supabase()
      .from("message_reactions")
      .select("id")
      .eq("message_id", args.messageUuid)
      .eq("actor", "team")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (raced?.id) {
      const { data: upd, error: updErr } = await supabase()
        .from("message_reactions")
        .update({
          emoji: args.emoji,
          status: "queued",
          last_error: null,
          reacted_by: args.userId,
          target_external_id: args.targetExternalId,
        })
        .eq("id", raced.id)
        .select(
          "id, message_id, conversation_id, emoji, actor, reacted_by, status, target_external_id, last_error, created_at, updated_at",
        )
        .single();
      return updErr
        ? { ok: false, error: updErr.message }
        : { ok: true, row: upd as MessageReactionRow };
    }
  }
  return error
    ? { ok: false, error: error.message }
    : { ok: true, row: data as MessageReactionRow };
}

/** Realtime — any change to this conversation's reactions (a client reacting
    live, the worker flipping queued→sent). Caller refetches on any event
    (rows are tiny; a per-event merge isn't worth the drift risk). */
export function subscribeToReactions(
  conversationUuid: string,
  onChange: () => void,
): () => void {
  const channel = supabase()
    .channel(`message-reactions-${conversationUuid.slice(0, 13)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "message_reactions",
        filter: `conversation_id=eq.${conversationUuid}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase().removeChannel(channel);
  };
}
