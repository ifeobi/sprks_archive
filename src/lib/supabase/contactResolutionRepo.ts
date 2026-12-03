/* Contact resolution repository — D1 unknown-sender flow
 *
 * DATA SOURCE (canonical): conversation.data.unlinkedSender
 *   The worker (inboundWriter.ts) creates every inbound conversation with
 *   contact_id = null and stores the sender in conversation.data.unlinkedSender:
 *     { name: string, handle: string, channel: 'email' | 'whatsapp' | ... }
 *
 *   Once the operator links the thread, contact_id is set on the conversation
 *   and thread_key carries it forward — future messages from the same handle
 *   reuse the same conversation automatically (no re-matching ever).
 *
 * Three operations:
 *   fetchCandidatesForConversation  — score existing contacts against the sender
 *   linkConversationToContact       — set contact_id on the conversation
 *   createContactAndLink            — mint a new contact and link
 */

"use client";

import { supabase } from "@/lib/supabase/client";
import { isGroupJidShape } from "@/lib/inbox/groupName";

/* ─── Types ──────────────────────────────────────────────────────── */

export type ContactCandidate = {
  uuid: string;
  legacyId: number | null;
  name: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  /** 0–1. Higher = more likely to be the right person. */
  confidence: number;
  matchReason: "email_exact" | "email_domain" | "phone_exact" | "phone_partial" | "name_similarity";
};

export type CandidateResult =
  | { alreadyLinked: true }
  | {
      alreadyLinked: false;
      senderHandle: string;
      senderName: string | null;
      candidates: ContactCandidate[];
    };

export type NewContactInput = {
  name: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  ents?: string[];
};

/* ─── fetchCandidatesForConversation ─────────────────────────────── */

/** Row shape returned by the match_contacts RPC (migration 0086). */
type MatchRow = {
  contact_id: string;
  legacy_id: number | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  confidence: number;
  match_reason: ContactCandidate["matchReason"];
};

export async function fetchCandidatesForConversation(
  conversationUuid: string,
): Promise<CandidateResult> {
  const { data: conv, error: convErr } = await supabase()
    .from("conversations")
    .select("contact_id, data")
    .eq("id", conversationUuid)
    .maybeSingle();

  if (convErr || !conv) return { alreadyLinked: true };

  // Already linked — nothing to resolve.
  if (conv.contact_id) return { alreadyLinked: true };

  // Read sender from canonical source.
  const unlinked = ((conv.data ?? {}) as Record<string, unknown>)["unlinkedSender"] as
    | { name?: string; handle?: string; channel?: string }
    | undefined;

  const handle = unlinked?.handle?.trim().toLowerCase() ?? "";
  if (!handle) return { alreadyLinked: true };

  const channel = unlinked?.channel ?? "";
  const senderName = unlinked?.name ?? handle;

  const isEmail = channel === "email" || handle.includes("@");
  const senderEmail = isEmail ? handle : null;
  const senderPhone = !isEmail ? handle : null;

  // Deterministic match runs in Postgres (match_contacts RPC, migration 0086):
  // exact email + exact/partial phone + trigram name similarity. No 2000-row
  // client pull, and it scales as the contacts table grows. Suggestions only —
  // the operator still approves the link in the UnlinkedSenderBanner (the
  // backend never auto-links; locked decision, migration 0062). The RPC already
  // filters to confidence ≥ 0.3, sorts best-first, and caps at p_limit.
  const { data: rows, error: matchErr } = await supabase().rpc("match_contacts", {
    p_email: senderEmail,
    p_phone: senderPhone,
    p_name: senderName,
    p_limit: 5,
    p_min_confidence: 0.3,
  });

  if (matchErr) console.warn("[contactResolution] match_contacts failed", matchErr);

  const candidates: ContactCandidate[] = ((rows as MatchRow[] | null) ?? []).map((r) => ({
    uuid: r.contact_id,
    legacyId: r.legacy_id ?? null,
    name: r.name ?? "",
    email: r.email ?? null,
    phone: r.phone ?? null,
    whatsapp: r.whatsapp ?? null,
    confidence: r.confidence,
    matchReason: r.match_reason,
  }));

  return {
    alreadyLinked: false,
    senderHandle: handle,
    senderName: senderName || null,
    candidates,
  };
}

/* ─── linkConversationToContact ──────────────────────────────────── */

export async function linkConversationToContact(
  conversationUuid: string,
  targetContactUuid: string,
): Promise<{ legacyId: number | null }> {
  /* A WhatsApp GROUP conversation must never be linked to a single contact
     (whatsapp-groups-inbox.md, locked decision #3 — a group represents many
     people, not one; contact_id stays permanently null). Guarded HERE, at
     the actual write, not just at UI trigger points — an independent review
     (2026-07-23) found nothing stopped this before: the unlinked-sender
     banner rendered normally for a group and this function had no check at
     all, so an operator could link a group to a contact card through
     completely normal UI actions (the banner, or the Reconcile queue). */
  const { data: convGuard, error: convGuardErr } = await supabase()
    .from("conversations")
    .select("data")
    .eq("id", conversationUuid)
    .single();
  if (convGuardErr) {
    throw new Error(`linkConversationToContact: conversation lookup failed — ${convGuardErr.message}`);
  }
  /* A group is never one person. The flag is the primary test, but a row
     mirrored before the worker started stamping it is still a group — and
     linking one would write a contact_id onto a multi-party thread (or create a
     bogus contact from its jid first). The handle is the fallback proof, same
     rule the UI uses (src/lib/inbox/groupName.ts). */
  assertNotAGroup(convGuard?.data as Record<string, unknown> | null);

  const { data: target, error: targetErr } = await supabase()
    .from("contacts")
    .select("id, legacy_id")
    .eq("id", targetContactUuid)
    .single();

  if (targetErr || !target) {
    throw new Error(`linkConversationToContact: target not found — ${targetErr?.message}`);
  }

  const legacyId = (target.legacy_id as number | null) ?? null;

  const { error: convErr } = await supabase()
    .from("conversations")
    .update({ contact_id: targetContactUuid, contact_legacy_id: legacyId })
    .eq("id", conversationUuid);

  if (convErr) {
    throw new Error(`linkConversationToContact: update failed — ${convErr.message}`);
  }

  return { legacyId };
}

/** Reverse a linkConversationToContact — clears the thread's contact so it
 *  returns to the unknown-sender queue.
 *
 *  GUARDED: only clears while the thread STILL points at the contact we
 *  filed it to. If someone re-filed it in the meantime, this is a no-op and
 *  returns false, so an undo can never silently steal a newer decision. The
 *  caller must honour the false and NOT claim the undo succeeded — the same
 *  honesty rule undoAutoCreatedLink and unparkJunk already follow. */
export async function unlinkConversationFromContact(
  conversationUuid: string,
  expectedContactUuid: string,
): Promise<boolean> {
  const { data, error } = await supabase()
    .from("conversations")
    .update({ contact_id: null, contact_legacy_id: null })
    .eq("id", conversationUuid)
    .eq("contact_id", expectedContactUuid)
    .select("id");

  if (error) throw new Error(`unlinkConversationFromContact: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

/* ─── createContactAndLink ───────────────────────────────────────── */

/** A group is never one person. The worker flag is the primary test; a row
 *  mirrored before it existed is still a group, recognised by its jid — but the
 *  handle SHAPE alone is not proof, because "@g.us" is an ordinary email domain
 *  and `redacted@example.invalid` is a perfectly linkable address. Channel-gated, matching
 *  src/lib/inbox/groupName.ts. Throws; never returns false. */
function assertNotAGroup(data: Record<string, unknown> | null): void {
  const sender = data?.unlinkedSender as { handle?: unknown; channel?: unknown } | undefined;
  const handle = sender?.handle;
  const channel = sender?.channel ?? data?.primaryChannel;
  const isGroupJid =
    channel === "whatsapp" && typeof handle === "string" && isGroupJidShape(handle);
  if (data?.isGroup === true || isGroupJid) {
    /* Operation-neutral wording: this throw reaches the operator's toast
       verbatim from BOTH the link path and the create-card preflight — naming
       a function they never invoked read as a different failure. */
    throw new Error(
      "Refused — a WhatsApp group conversation cannot be linked to a single contact",
    );
  }
}

export async function createContactAndLink(
  conversationUuid: string,
  input: NewContactInput,
): Promise<{ uuid: string; legacyId: number | null }> {
  /* Preflight BEFORE the insert. The link step refuses a group, but by then the
     contact row exists — so "Create card" on a group left an orphan behind, and
     every retry made another while the UI reported failure. */
  const { data: preflight, error: preflightErr } = await supabase()
    .from("conversations")
    .select("data")
    .eq("id", conversationUuid)
    .single();
  if (preflightErr) {
    throw new Error(`createContactAndLink: conversation lookup failed — ${preflightErr.message}`);
  }
  assertNotAGroup(preflight?.data as Record<string, unknown> | null);

  const { data: created, error: createErr } = await supabase()
    .from("contacts")
    .insert({
      name: input.name,
      email: input.email ?? null,
      phone: input.phone ?? null,
      whatsapp: input.whatsapp ?? null,
      ents: input.ents ?? ["br"],
      status: "amber",
      data: { name: input.name },
    })
    .select("id, legacy_id")
    .single();

  if (createErr || !created) {
    throw new Error(`createContactAndLink: insert failed — ${createErr?.message}`);
  }

  const { legacyId } = await linkConversationToContact(
    conversationUuid,
    created.id as string,
  );

  return { uuid: created.id as string, legacyId };
}

/* ─── countHandleOwners ──────────────────────────────────────────────
 * How many contacts own this exact handle (migration 0170's
 * contact_handle_owner_count). The unlinked-sender banner uses it to spot a shared
 * inbox / switchboard (info@ …) — a handle owned by many people the matcher won't
 * auto-link to anyone — and explain why no confident match appears. Best-effort:
 * a failed count just suppresses the note (returns 0), never an error. */
export async function countHandleOwners(handle: string): Promise<number> {
  const trimmed = handle?.trim();
  if (!trimmed) return 0;
  const { data, error } = await supabase().rpc("contact_handle_owner_count", {
    p_handle: trimmed,
  });
  if (error) {
    console.warn("[contactResolution] contact_handle_owner_count failed", error);
    return 0;
  }
  return (data as number | null) ?? 0;
}
