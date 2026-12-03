"use client";

/* Identity-autopilot repository — the UI's read/undo surface over the sender
 * autopilot (brief: unlinked-sender-autopilot, migration 20260711200000).
 *
 * The PIPELINE lives in sprks-worker (identityPipeline): certain auto-link at
 * arrival, AI extraction → auto-create flagged contacts, fuzzy proposals, the
 * once-ever "who are you" ask, junk park. This repo only READS its state table
 * (sender_identity_state — RLS: visible exactly where the caller can read the
 * conversation) and drives the two operator actions that belong in the UI:
 *   · undoAutoCreatedLink — guarded reverse of an extraction-created contact
 *     (server no-ops if anything was manually changed since; never erases a fix)
 *   · requestIdentityAsk — the manual "Ask who they are" button; goes through
 *     the server route (service key) because the claim RPCs are deliberately
 *     NOT executable by authenticated (the once-EVER-per-sender guard lives
 *     server-side; see the migration's grants).
 */

import { supabase } from "@/lib/supabase/client";
import { isGroupConversation } from "@/lib/inbox/groupName";

export type IdentityPipelineState =
  | "pending"
  | "extracted"
  | "proposed"
  | "asked"
  | "answered"
  | "filed_auto"
  | "parked_junk";

export type IdentityExtraction = {
  name?: string | null;
  company?: string | null;
  city?: string | null;
  role?: string | null;
  language?: string | null;
  confidence?: number | null;
  introduced?: boolean | null;
};

export type IdentityProposal = {
  contactUuid?: string | null;
  contactName?: string | null;
  confidence?: number | null;
  rationale?: string | null;
};

export type IdentityState = {
  conversationId: string;
  state: IdentityPipelineState;
  extraction: IdentityExtraction | null;
  proposal: IdentityProposal | null;
  askClaimedAt: string | null;
  askSentAt: string | null;
  askLang: string | null;
  askError: string | null;
  updatedAt: string | null;
};

type Row = {
  conversation_id: string;
  state: string;
  extraction: IdentityExtraction | null;
  proposal: IdentityProposal | null;
  /** Junk verdict / park PROPOSAL — see TriageJunk below. */
  junk: Record<string, unknown> | null;
  ask_claimed_at: string | null;
  ask_sent_at: string | null;
  ask_lang: string | null;
  ask_error: string | null;
  updated_at: string | null;
};

const rowToState = (r: Row): IdentityState => ({
  conversationId: r.conversation_id,
  state: (r.state as IdentityPipelineState) ?? "pending",
  extraction: r.extraction ?? null,
  proposal: r.proposal ?? null,
  askClaimedAt: r.ask_claimed_at,
  askSentAt: r.ask_sent_at,
  askLang: r.ask_lang,
  askError: r.ask_error,
  updatedAt: r.updated_at,
});

const COLS =
  "conversation_id, state, extraction, proposal, ask_claimed_at, ask_sent_at, ask_lang, ask_error, updated_at";

/** One conversation's pipeline state — null when the pipeline hasn't touched it. */
export async function fetchIdentityState(conversationUuid: string): Promise<IdentityState | null> {
  const { data, error } = await supabase()
    .from("sender_identity_state")
    .select(COLS)
    .eq("conversation_id", conversationUuid)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? rowToState(data as Row) : null;
}

/** The "Asked who they are" digest bucket: senders the autopilot messaged
 *  (or answered back), newest first, joined with the conversation's sender
 *  identity so the panel can render without N+1 lookups. */
export type AskedDigestRow = IdentityState & {
  senderName: string | null;
  senderHandle: string | null;
  entity: string | null;
};

export async function listAskedRecently(opts?: {
  entities?: string[] | null;
  hours?: number;
  limit?: number;
}): Promise<AskedDigestRow[]> {
  const hours = Math.max(1, opts?.hours ?? 168);
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  let q = supabase()
    .from("sender_identity_state")
    .select(`${COLS}, conversations!inner(entity, data)`)
    .in("state", ["asked", "answered"])
    .gte("ask_sent_at", since)
    .order("ask_sent_at", { ascending: false })
    .limit(opts?.limit ?? 50);
  if (opts?.entities && opts.entities.length > 0) {
    q = q.in("conversations.entity", opts.entities);
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as unknown as Row & {
      conversations: { entity: string | null; data: { unlinkedSender?: { name?: string; handle?: string } } | null };
    };
    const sender = row.conversations?.data?.unlinkedSender;
    return {
      ...rowToState(row),
      senderName: sender?.name ?? null,
      senderHandle: sender?.handle ?? null,
      entity: row.conversations?.entity ?? null,
    };
  });
}

/** Junk the autopilot parked (reversible) — same join, for the digest. */
export async function listJunkParked(opts?: {
  entities?: string[] | null;
  hours?: number;
  limit?: number;
}): Promise<AskedDigestRow[]> {
  const hours = Math.max(1, opts?.hours ?? 168);
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  let q = supabase()
    .from("sender_identity_state")
    .select(`${COLS}, conversations!inner(entity, data)`)
    .eq("state", "parked_junk")
    .gte("updated_at", since)
    .order("updated_at", { ascending: false })
    .limit(opts?.limit ?? 50);
  if (opts?.entities && opts.entities.length > 0) {
    q = q.in("conversations.entity", opts.entities);
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as unknown as Row & {
      conversations: { entity: string | null; data: { unlinkedSender?: { name?: string; handle?: string } } | null };
    };
    const sender = row.conversations?.data?.unlinkedSender;
    return {
      ...rowToState(row),
      senderName: sender?.name ?? null,
      senderHandle: sender?.handle ?? null,
      entity: row.conversations?.entity ?? null,
    };
  });
}

/* ── Triage queue (the unknown-senders viewer) ───────────────────────────────
 * Brief: unknown-senders-cycle.md §4 / P2. One query over the unlinked set with
 * the pipeline's take embedded, partitioned into the two buckets the viewer
 * shows: REAL PEOPLE (still to file) and JUNK (auto-parked robots + the AI's
 * park PROPOSALS awaiting a tap).
 *
 * Reads BOTH row shapes on purpose. Rows written before the propose-only
 * hardening carry the legacy proposal ({contactUuid,…}) and were auto-parked;
 * rows written after carry proposal.kind ('link' | 'create') and junk.proposed.
 * The viewer must be correct during the window where both exist. */

export type TriageBucket = "people" | "junk";

export type TriageProposal = IdentityProposal & {
  kind?: "link" | "create" | string | null;
  source?: string | null;
  /* create-proposal fields */
  name?: string | null;
  company?: string | null;
  city?: string | null;
  role?: string | null;
};

export type TriageJunk = {
  isJunk?: boolean | null;
  reason?: string | null;
  source?: string | null;
  /** true = a PROPOSAL awaiting a tap (never auto-parked). */
  proposed?: boolean | null;
  /** true = the deterministic transport-evidence lane parked it (no AI). */
  deterministic?: boolean | null;
  /** true = a human un-parked once; never re-propose. */
  overridden?: boolean | null;
};

/** The curator's 4-layer take (unknown-senders P3) — written by the worker's
 *  classify pass, every id already validated against the server catalogues. */
export type TriageTake = {
  typeMain?: string | null;
  typeSub?: string | null;
  verticals?: string[];
  rolePrimary?: string | null;
  roleHats?: string[];
  sellTagIds?: string[];
  buyTagIds?: string[];
  rapnet?: "unknown" | "mostly_on" | "mostly_off" | string | null;
  country?: string | null;
  confidence?: number | null;
  evidence?: Array<{ quote: string; field?: string | null }>;
  generatedAt?: string | null;
};

export type TriageRow = {
  conversationId: string;
  conversationLegacyId: string | null;
  entity: string | null;
  credentialId: string | null;
  senderName: string | null;
  senderHandle: string | null;
  channel: string | null;
  lastMessageAt: string | null;
  preview: string | null;
  parked: boolean;
  state: IdentityPipelineState | null;
  extraction: IdentityExtraction | null;
  proposal: TriageProposal | null;
  junk: TriageJunk | null;
  take: TriageTake | null;
  askSentAt: string | null;
};

type ConvRow = {
  id: string;
  legacy_id: string | null;
  entity: string | null;
  credential_id: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  data: {
    unlinkedSender?: { name?: string; handle?: string; channel?: string };
    reconcileParked?: boolean | string;
  } | null;
  sender_identity_state:
    | ((Pick<Row, "state" | "extraction" | "proposal" | "junk" | "ask_sent_at"> & { take?: TriageTake | null }) | null)[]
    | (Pick<Row, "state" | "extraction" | "proposal" | "junk" | "ask_sent_at"> & { take?: TriageTake | null })
    | null;
};

/** A park PROPOSAL is junk the AI flagged but never acted on — it belongs in the
 *  Junk tab awaiting confirmation, NOT in the people list. */
const isParkProposal = (j: TriageJunk | null): boolean => j?.proposed === true;

/** Every unlinked sender active in the window, with the curator's take, split
 *  into the viewer's two buckets. Recent-first. */
export async function fetchTriageQueue(opts?: {
  entities?: string[] | null;
  days?: number;
  limit?: number;
}): Promise<{ people: TriageRow[]; junk: TriageRow[] }> {
  const days = Math.max(1, opts?.days ?? 30);
  const since = new Date(Date.now() - days * 24 * 3600_000).toISOString();
  let q = supabase()
    .from("conversations")
    .select(
      "id, legacy_id, entity, credential_id, last_message_at, last_message_preview, data, sender_identity_state(state, extraction, proposal, junk, take, ask_sent_at)",
    )
    .is("contact_id", null)
    .neq("state", "archived")
    /* Exclude groups SERVER-side so they never consume limit slots — a page
       of groups must not crowd real unknown senders out of the 300. Rows
       mirrored before the flag existed pass here (null) and are caught by
       the client-side sweep below. */
    .or("data->>isGroup.is.null,data->>isGroup.neq.true")
    .gt("last_message_at", since)
    .order("last_message_at", { ascending: false })
    .limit(opts?.limit ?? 300);
  if (opts?.entities && opts.entities.length > 0) q = q.in("entity", opts.entities);

  const { data, error } = await q;
  if (error) throw new Error(error.message);

  /* A WhatsApp GROUP is permanently unlinked by design (whatsapp-groups-
     inbox.md, locked decision #3) — it can never be filed to a contact, so it
     is not an "unknown sender" awaiting identification and would sit in this
     queue forever. Same test every other surface uses. */
  const rows: TriageRow[] = ((data ?? []) as unknown as ConvRow[])
    .filter((c) => {
      const d = c.data as {
        isGroup?: boolean;
        primaryChannel?: string;
        unlinkedSender?: { handle?: string; channel?: string };
      } | null;
      return !isGroupConversation({
        isGroup: d?.isGroup === true,
        primaryChannel: d?.primaryChannel,
        unlinkedSender: d?.unlinkedSender,
      });
    })
    .map((c) => {
    // The embed arrives as an array (1-1 by PK) — normalise either shape.
    const s = Array.isArray(c.sender_identity_state)
      ? (c.sender_identity_state[0] ?? null)
      : c.sender_identity_state;
    const sender = c.data?.unlinkedSender;
    return {
      conversationId: c.id,
      conversationLegacyId: c.legacy_id,
      entity: c.entity,
      credentialId: c.credential_id,
      senderName: sender?.name ?? null,
      senderHandle: sender?.handle ?? null,
      channel: sender?.channel ?? null,
      lastMessageAt: c.last_message_at,
      preview: c.last_message_preview,
      parked: String(c.data?.reconcileParked ?? "") === "true",
      state: (s?.state as IdentityPipelineState | undefined) ?? null,
      extraction: s?.extraction ?? null,
      proposal: (s?.proposal as TriageProposal | null) ?? null,
      junk: (s?.junk as TriageJunk | null) ?? null,
      take: (s?.take as TriageTake | null) ?? null,
      askSentAt: s?.ask_sent_at ?? null,
    };
  });

  const junk = rows.filter((r) => r.parked || r.state === "parked_junk" || isParkProposal(r.junk));
  const people = rows.filter((r) => !junk.includes(r));
  return { people, junk };
}

/** What the curator concluded, in one line the viewer can badge. Derived so it
 *  reads correctly for BOTH the legacy and the propose-only row shapes. */
export function triageTake(r: TriageRow): { label: string; tone: "prop" | "miss" | "junk" | "sent" } {
  if (isParkProposal(r.junk)) return { label: "Looks like junk — confirm?", tone: "junk" };
  if (r.state === "parked_junk") {
    return r.junk?.deterministic
      ? { label: "Robot address — parked", tone: "junk" }
      : { label: "Parked as junk", tone: "junk" };
  }
  if (r.askSentAt) return { label: "Asked — awaiting reply", tone: "sent" };
  if (r.proposal?.kind === "link" || r.proposal?.contactUuid) {
    return { label: `Likely ${r.proposal.contactName ?? "an existing contact"}`, tone: "prop" };
  }
  if (r.proposal?.kind === "create" || (r.extraction?.introduced && r.extraction?.name)) {
    return { label: "Introduced themselves", tone: "prop" };
  }
  if (r.extraction?.company && !r.extraction?.name) return { label: "No person name", tone: "miss" };
  if (r.extraction?.name && !r.extraction?.company) return { label: "Missing company", tone: "miss" };
  return { label: "Nothing stated yet", tone: "miss" };
}

/** Which identity fields we already hold vs. still missing — the "What we know"
 *  block. Pure display helper. */
export function triageKnownGaps(r: TriageRow): { known: string[]; gaps: string[] } {
  const x = r.extraction;
  const isEmail = (r.senderHandle ?? "").includes("@");
  const known: string[] = [];
  const gaps: string[] = [];
  (x?.name ? known : gaps).push("name");
  (x?.company ? known : gaps).push("company");
  (x?.city ? known : gaps).push("city");
  (x?.role ? known : gaps).push("role");
  if (isEmail) {
    known.push("email");
    gaps.push("phone");
  } else if (r.senderHandle) {
    known.push(r.channel === "whatsapp" ? "whatsapp" : "phone");
    gaps.push("email");
  }
  if (x?.language) known.push("language");
  gaps.push("tags");
  return { known, gaps };
}

/** Guarded undo for an extraction-created contact: unlinks the thread, parks it
 *  against re-grab, soft-deletes the AI-minted card — ONLY while nothing was
 *  manually changed since. Returns true iff it actually reversed. */
export async function undoAutoCreatedLink(conversationUuid: string, expectedContactUuid: string): Promise<boolean> {
  const { data, error } = await supabase().rpc("undo_auto_created_link", {
    p_conversation_id: conversationUuid,
    p_expected_contact: expectedContactUuid,
  });
  if (error) throw new Error(error.message);
  return data === true;
}

/** Reverse a junk auto-park (digest undo) — server route un-parks AND marks the
 *  pipeline state human-overridden so the sweep never re-parks this sender. */
export async function unparkJunk(
  conversationUuid: string,
): Promise<{ ok: boolean; changed?: boolean; reason?: string }> {
  const res = await fetch("/api/identity/unpark", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId: conversationUuid }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    changed?: boolean;
    error?: string;
  };
  if (!res.ok || !json.ok) return { ok: false, reason: json.error ?? `failed_${res.status}` };
  // Surface the server's honest no-op: changed:false means the thread had already
  // advanced past parked_junk (stale digest row / double-click), so nothing was
  // reversed — the caller must NOT claim success (ship-gate #6).
  return { ok: true, changed: json.changed !== false };
}

/** Manual "Ask who they are" — server route holds the claim machinery (the
 *  once-EVER-per-sender guard) + enqueues the translated message on the
 *  conversation's own line. Returns the send state for the banner. */
/** The exact draft the server would send — the operator must read THIS, not a
 *  client-side guess, or they can approve text that never leaves. */
export async function fetchIdentityAskDraft(
  conversationUuid: string,
): Promise<{ ok: boolean; lang?: string; body?: string; reason?: string }> {
  const res = await fetch(`/api/identity/ask?conversationId=${encodeURIComponent(conversationUuid)}`);
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    lang?: string;
    body?: string;
    error?: string;
  };
  if (!res.ok || !json.ok) return { ok: false, reason: json.error ?? `failed_${res.status}` };
  return { ok: true, lang: json.lang, body: json.body };
}

/* ── Light-link release (P3) — the second release lane. Same honest-state
 * discipline as the ask: the draft is SERVER-resolved (real link included), the
 * release binds to the language shown, cancel refuses once the worker claimed
 * the row, and a thrown fetch reports unknown, never a comforting lie. */

export type CheckLinkDraft = {
  ok: boolean;
  lang?: string;
  body?: string;
  scope?: "intro" | "person";
  url?: string;
  reason?: string;
};

export async function fetchCheckLinkDraft(conversationUuid: string): Promise<CheckLinkDraft> {
  const res = await fetch(`/api/identity/release-link?conversationId=${encodeURIComponent(conversationUuid)}`);
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    lang?: string;
    body?: string;
    scope?: "intro" | "person";
    url?: string;
    error?: string;
  };
  if (!res.ok || !json.ok) return { ok: false, reason: json.error ?? `failed_${res.status}` };
  return { ok: true, lang: json.lang, body: json.body, scope: json.scope, url: json.url };
}

export async function releaseCheckLink(
  conversationUuid: string,
  shownLang?: string | null,
  shownScope?: string | null,
): Promise<{ ok: boolean; reason?: string; pendingId?: string | null; sent?: boolean; sendSkipped?: string | null }> {
  const res = await fetch("/api/identity/release-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversationId: conversationUuid,
      shownLang: shownLang ?? null,
      shownScope: shownScope ?? null,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    pendingId?: string | null;
    sent?: boolean;
    sendSkipped?: string | null;
  };
  if (!res.ok || !json.ok) return { ok: false, reason: json.error ?? `failed_${res.status}` };
  return { ok: true, pendingId: json.pendingId ?? null, sent: json.sent === true, sendSkipped: json.sendSkipped ?? null };
}

export async function cancelCheckLink(
  pendingId: string,
  conversationUuid: string,
): Promise<{ ok: boolean; reason?: string }> {
  try {
    const res = await fetch("/api/identity/release-link/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pendingId, conversationUuid }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) return { ok: false, reason: json.error ?? `failed_${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

export async function requestIdentityAsk(
  conversationUuid: string,
  shownLang?: string | null,
): Promise<{ ok: boolean; reason?: string; pendingId?: string | null }> {
  const res = await fetch("/api/identity/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId: conversationUuid, shownLang: shownLang ?? null }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    pendingId?: string | null;
  };
  if (!res.ok || !json.ok) return { ok: false, reason: json.error ?? `failed_${res.status}` };
  return { ok: true, pendingId: json.pendingId ?? null };
}

/** Take back a released ask while it's still inside its grace window. The server
 *  deletes the queued row and releases the once-ever claim atomically, and
 *  refuses (409) once the worker has claimed or sent it — so a false "cancelled"
 *  is impossible. */
export async function cancelIdentityAsk(
  pendingId: string,
  conversationUuid: string,
): Promise<{ ok: boolean; reason?: string }> {
  /* A THROWN fetch (offline, dropped connection) must not read as "cancelled" —
     the message may still be sitting in the queue about to go. Report the
     unknown honestly instead. */
  try {
    const res = await fetch("/api/identity/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pendingId, conversationUuid }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) return { ok: false, reason: json.error ?? `failed_${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}
