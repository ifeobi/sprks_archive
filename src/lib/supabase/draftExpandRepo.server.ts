/* Server-side context fetcher for Phase 5 draft expansion.
   Pulls the two pieces of conversational context the Sonnet expansion
   call needs:
   1. Last 2 inbound messages (ai_abbreviation + body fallback) —
      these are the "what happened just before this reply" signals.
   2. Conversation rolling summary (ai_summary) — the "what is this
      whole relationship about" context.

   Per brief: ai-abbreviated-inbox-and-voice-expansion.md §4.4 / §5
   "outbound expansion context = rolling conversation summary
    + last 2 inbound messages + voice clone draftAs()" */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getAgentDataClient } from "@/lib/supabase/agentDb.server";
import { isGroupConversation } from "@/lib/inbox/groupName";

/* Scoped to the acting operator (entity + dual-book RLS) when the agent
   route set a request client; service-role fallback otherwise. */
function getServerClient(): SupabaseClient {
  const c = getAgentDataClient();
  if (!c) throw new Error("draftExpandRepo.server: missing Supabase env.");
  return c;
}

export type ThreadLine = {
  /** "them" = the counterparty wrote it; "us" = our team replied. */
  who: "them" | "us";
  /** Message body, trimmed + capped. */
  text: string;
};

export type ExpansionContext = {
  /** Rolling per-conversation summary — "" if not yet generated. */
  rollingSummary: string;
  /** Recent exchange BOTH directions, oldest-first, auto-mail stripped — so
      the draft can answer the actual back-and-forth, not a one-liner. */
  recentThread: ThreadLine[];
  /** Full body of the newest real inbound — the message we're replying to.
      The model needs the REAL text (not its abbreviation) to be specific. */
  latestInboundFull: string;
  /** WhatsApp GROUP conversation (whatsapp-groups-inbox.md), read from the
      SAME data blob already fetched above — zero extra round-trip. Callers
      that enrich a draft with a single contact's profile (draftReply.ts)
      MUST refuse to do so when this is true: a group has no single "the
      contact", and a participant's private profile must never leak into a
      reply the whole group will see. `null` means the conversation row never
      resolved — group-ness UNKNOWN, and unknown must refuse the pull too. */
  isGroup: boolean | null;
};

/* The inbox addresses conversations by legacy id (CV-…), but the DB keys
   messages.conversation_id + conversations.id on the UUID. A legacy id passed
   straight into those queries throws "invalid input syntax for type uuid" —
   which used to be silently swallowed, leaving the expansion with ZERO thread
   context (so the draft read generic, not conversation-aware). Resolve a
   legacy id to its UUID first; a raw UUID passes through unchanged. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function fetchExpansionContext(
  conversationId: string,
): Promise<ExpansionContext> {
  const client = getServerClient();

  // Resolve to the conversation UUID + read its data blob in one go.
  let convUuid = conversationId;
  let convData: Record<string, unknown> | null = null;
  /* Whether the conversation ROW itself was found. `.maybeSingle()` returns
     null-without-error on zero rows, so without this flag an unresolvable id
     (garbled, legacy id never mirrored, row deleted) silently produced
     `isGroup: false` — read downstream as positive proof it is safe to pull a
     contact's private profile into a draft. Unknown must stay unknown. */
  let convResolved = false;
  if (UUID_RE.test(conversationId)) {
    const { data } = await client
      .from("conversations")
      .select("data")
      .eq("id", conversationId)
      .maybeSingle();
    convResolved = data != null;
    convData = (data?.data as Record<string, unknown> | undefined) ?? null;
  } else {
    const { data } = await client
      .from("conversations")
      .select("id, data")
      .eq("legacy_id", conversationId)
      .maybeSingle();
    if (data?.id) convUuid = data.id as string;
    convResolved = data != null;
    convData = (data?.data as Record<string, unknown> | undefined) ?? null;
  }

  // Pull the recent exchange BOTH directions (not just inbound, not the
  // abbreviation) so the draft can answer the real back-and-forth.
  const { data: msgData, error: msgErr } = await client
    .from("messages")
    .select("direction, body, data, sent_at")
    .eq("conversation_id", convUuid)
    .not("body", "is", null)
    .order("sent_at", { ascending: false })
    .limit(12);
  if (msgErr) {
    console.error("[fetchExpansionContext] thread lookup failed:", msgErr.message);
  }

  const rows = (msgData ?? []) as Array<{
    direction: string | null;
    body: string | null;
    data: { autoKind?: string } | null;
  }>;

  // Drop auto-mail (bounces / out-of-office) + empty bodies — they aren't
  // part of the human conversation the reply should answer.
  const useful = rows.filter((m) => {
    const ak = m.data?.autoKind;
    return ak !== "bounce" && ak !== "auto_reply" && (m.body ?? "").trim() !== "";
  });

  // The newest real inbound is the message we're replying to — full text.
  const latestInboundFull = (useful.find((m) => m.direction === "in")?.body ?? "")
    .trim()
    .slice(0, 1500);

  // Last 8 useful messages, oldest-first, tagged by side.
  const recentThread: ThreadLine[] = useful
    .slice(0, 8)
    .reverse()
    .map((m) => ({
      who: m.direction === "out" ? ("us" as const) : ("them" as const),
      text: (m.body ?? "").trim().replace(/\s+/g, " ").slice(0, 500),
    }));

  // Rolling summary lives in conversations.data.aiSummary (jsonb).
  const rollingSummary =
    typeof convData?.aiSummary === "string" ? convData.aiSummary : "";
  /* The group flag is the primary test, but a row mirrored before the worker
     stamped it is still a group — and this value is the DRAFT safety gate: a
     `false` here is read downstream as positive proof that pulling a contact's
     private profile into a reply is safe, and that reply goes to the whole
     group. Same channel-gated jid fallback the rest of the app uses.
     `null` = the conversation row itself never resolved, so group-ness is
     UNKNOWN — the gate must refuse, exactly like a thrown lookup.
     whatsapp-groups-inbox.md §2.5 / briefs/whatsapp-group-names.md */
  const isGroup = convResolved
    ? isGroupConversation(convData as Parameters<typeof isGroupConversation>[0])
    : null;

  return { rollingSummary, recentThread, latestInboundFull, isGroup };
}
