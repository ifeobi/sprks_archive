/* Reconcile repository — bulk-match unlinked conversations → phonebook contacts
 *
 * Powers the Reconcile surface (new-client onboarding: when a client connects
 * WhatsApp/email, the worker auto-backfills history as UNLINKED conversations;
 * matching that flood to the phonebook is the gap this closes).
 *
 * Backend: migration 0109_reconcile_bulk_match.sql
 *   match_unlinked_conversations — entity-aware bulk queue (one best candidate +
 *     a TIER per unlinked, non-parked conversation). 'certain' = exact identity
 *     AND right entity (bulk-acceptable); 'fuzzy' = everything else (hand-review).
 *   reconcile_link   — accept a match (sets contact_id, audited under data.reconcile)
 *   reconcile_unlink — reverse an accept
 *   reconcile_park   — sticky "skip / no match" so the row drops from the queue
 *
 * AUTO-LINK (migration 0171, relaxes lock 0062 for the 'certain' tier ONLY): a
 * 'certain' match is a unique exact email/number hit in the right entity that also
 * passes the shared-mailbox guard (0169/0170) — the one case a human click adds
 * nothing — so it now links on its own (reconcile_autolink_certain, reason
 * 'auto-certain'). 'fuzzy' STILL requires the operator. Auto-links are visible
 * (list_recent_autolinks) and reversible (reconcile_undo_autolink — a GUARDED undo
 * that no-ops if the row was changed since, so it can never erase a later manual fix).
 */

"use client";

import { supabase } from "@/lib/supabase/client";

/* ─── Types ──────────────────────────────────────────────────────── */

export type ReconcileTier = "certain" | "fuzzy" | "none";

export type ReconcileMatchReason =
  | "email_exact"
  | "phone_exact"
  | "email_domain"
  | "name_similarity";

export type ReconcileCandidate = {
  conversationId: string;
  conversationLegacyId: string | null;
  entity: string;
  channel: string | null;
  senderName: string;
  senderHandle: string;
  bestContactId: string | null;
  bestContactLegacyId: number | null;
  bestContactName: string | null;
  bestContactEmail: string | null;
  bestContactPhone: string | null;
  bestContactCompany: string | null;
  /** 0–1. Higher = more likely the right person. */
  confidence: number;
  matchReason: ReconcileMatchReason | null;
  tier: ReconcileTier;
  /** How many phonebook candidates scored above threshold for this sender. */
  candidateCount: number;
  /** How many contacts own this sender's exact key (migration 0170). >4 = a shared
   *  inbox / switchboard the matcher deliberately won't auto-link — the UI says so. */
  senderSharedOwners: number;
};

/* Row shape returned by the match_unlinked_conversations RPC (migration 0109). */
type QueueRow = {
  conversation_id: string;
  conversation_legacy_id: string | null;
  entity: string;
  channel: string | null;
  sender_name: string | null;
  sender_handle: string;
  best_contact_id: string | null;
  best_contact_legacy_id: number | null;
  best_contact_name: string | null;
  best_contact_email: string | null;
  best_contact_phone: string | null;
  best_contact_company: string | null;
  confidence: number;
  match_reason: ReconcileMatchReason | null;
  tier: ReconcileTier;
  candidate_count: number;
  sender_shared_owners: number | null;
};

function rowToCandidate(r: QueueRow): ReconcileCandidate {
  return {
    conversationId: r.conversation_id,
    conversationLegacyId: r.conversation_legacy_id ?? null,
    entity: r.entity,
    channel: r.channel ?? null,
    senderName: r.sender_name ?? r.sender_handle,
    senderHandle: r.sender_handle,
    bestContactId: r.best_contact_id ?? null,
    bestContactLegacyId: r.best_contact_legacy_id ?? null,
    bestContactName: r.best_contact_name ?? null,
    bestContactEmail: r.best_contact_email ?? null,
    bestContactPhone: r.best_contact_phone ?? null,
    bestContactCompany: r.best_contact_company ?? null,
    confidence: r.confidence,
    matchReason: r.match_reason ?? null,
    tier: r.tier,
    candidateCount: r.candidate_count,
    senderSharedOwners: r.sender_shared_owners ?? 0,
  };
}

/* ─── fetchReconcileQueue ────────────────────────────────────────── */

/** The bulk match queue: every unlinked, non-parked conversation with a
 *  phonebook candidate, scored + tiered. Entity-scoped when `entity` given.
 *
 *  Fan-out: ONE RPC PER ENTITY, in parallel, merged client-side. The whole-set
 *  call walked ~5.7k unlinked × the phonebook in one statement — 279s under
 *  the old function, ~10s even after the 2026-07-02 set-based rewrite — and
 *  the authenticated role's 8s statement_timeout killed it every time (the
 *  Reconcile screen showed "Couldn't load the match queue" permanently on
 *  real data volumes). Per-entity slices are a few seconds each, run
 *  concurrently, and one slow entity can't take the whole queue down. */
export async function fetchReconcileQueue(opts?: {
  /** Restrict to these entities (the operator's scope). null = no restriction. */
  entities?: string[] | null;
  minConfidence?: number;
  limit?: number;
}): Promise<ReconcileCandidate[]> {
  const sb = supabase();
  /* Resolve the slice list: the caller's scope, else every entity that
     actually has unlinked rows (cheap distinct — always matches reality,
     no hardcoded brand list to drift). */
  let entities = (opts?.entities ?? []).filter(Boolean);
  if (entities.length === 0) {
    const { data: ents, error: entsErr } = await sb
      .from("conversations")
      .select("entity")
      .is("contact_id", null)
      // only entities that actually have worth-filing rows (we've replied) —
      // mirrors the matcher's gate so discovery doesn't spin up empty slices.
      .not("last_outbound_at", "is", null)
      .not("entity", "is", null);
    if (entsErr) {
      /* ONLY swallow the specific migration-gap (the `last_outbound_at` column
         not present yet): code can ship before the migration is applied (dev
         deploys don't auto-apply), and an empty queue beats a crashed screen
         until the migration lands. Any OTHER failure — a VPS timeout, an RLS
         rejection, a stale schema cache — must NOT masquerade as "nothing to
         file" (that hides real work); surface it like before. */
      const msg = (entsErr.message ?? "").toLowerCase();
      const isMigrationGap =
        entsErr.code === "42703" || // undefined_column
        (msg.includes("last_outbound_at") && msg.includes("does not exist"));
      if (isMigrationGap) {
        console.warn("[reconcile] last_outbound_at not migrated yet — showing empty queue", entsErr);
        return [];
      }
      console.warn("[reconcile] entity slice discovery failed", entsErr);
      throw new Error(entsErr.message);
    }
    entities = Array.from(
      new Set(((ents ?? []) as Array<{ entity: string | null }>).map((r) => r.entity ?? "")),
    ).filter(Boolean);
  }
  if (entities.length === 0) return [];

  const perSlice = await Promise.allSettled(
    entities.map(async (ent) => {
      const { data, error } = await sb.rpc("match_unlinked_conversations", {
        p_entities: [ent],
        p_min_confidence: opts?.minConfidence ?? 0.3,
        p_limit: opts?.limit ?? 1000,
      });
      if (error) throw new Error(`${ent}: ${error.message}`);
      return (data as QueueRow[] | null) ?? [];
    }),
  );

  const failed = perSlice.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  if (failed.length === perSlice.length) {
    console.warn("[reconcile] every entity slice failed", failed[0]?.reason);
    throw new Error(String(failed[0]?.reason ?? "match queue failed"));
  }
  if (failed.length > 0) {
    /* Partial queue beats a dead screen; the banner's unlinked COUNT stays
       honest (it counts rows, not this queue), so missed senders remain
       advertised and a reload retries the failed slice. */
    console.warn(
      `[reconcile] ${failed.length}/${perSlice.length} entity slices failed`,
      failed.map((f) => String(f.reason)),
    );
  }

  const merged = perSlice.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  /* Re-apply the RPC's tier → confidence → name ordering across the merge,
     and the overall cap the single call used to enforce. */
  const tierRank = (t: string) => (t === "certain" ? 0 : t === "fuzzy" ? 1 : 2);
  merged.sort(
    (a, b) =>
      tierRank(a.tier) - tierRank(b.tier) ||
      (b.confidence ?? 0) - (a.confidence ?? 0) ||
      (a.sender_name ?? "").localeCompare(b.sender_name ?? ""),
  );
  return merged.slice(0, opts?.limit ?? 1000).map(rowToCandidate);
}

/* ─── countUnlinked ──────────────────────────────────────────────── */

/** Head count of the conversations that are actually WORTH reconciling — drives
 *  the first-run banner nudge. "Worth reconciling" = unlinked + non-parked + WE'VE
 *  replied at least once (a real two-way relationship, not a one-off inbound
 *  stranger who will never be a phonebook contact) + an attested inbound sender to
 *  match on. Delegates to count_reconcile_worth_filing, which shares the SAME
 *  source predicate + read gates as match_unlinked_conversations, so the banner
 *  can never advertise a row the Reconcile panel is unable to show. */
export async function countUnlinked(entities?: string[] | null): Promise<number> {
  const scope = (entities ?? []).filter(Boolean);
  const { data, error } = await supabase().rpc("count_reconcile_worth_filing", {
    p_entities: scope.length > 0 ? scope : null,
  });
  if (error) {
    console.warn("[reconcile] countUnlinked failed", error);
    return 0;
  }
  return typeof data === "number" ? data : Number(data ?? 0);
}

/* ─── acceptReconcileMatch ───────────────────────────────────────── */

/** Accept a match: set contact_id + stamp an on-row audit trail (reversible).
 *  `viaBulk` records whether it came from the certain-tier bulk-accept. */
export async function acceptReconcileMatch(p: {
  conversationId: string;
  contactId: string;
  confidence?: number | null;
  reason?: string | null;
  viaBulk?: boolean;
}): Promise<void> {
  const { error } = await supabase().rpc("reconcile_link", {
    p_conversation_id: p.conversationId,
    p_contact_id: p.contactId,
    p_confidence: p.confidence ?? null,
    p_reason: p.reason ?? null,
    p_via_bulk: p.viaBulk ?? false,
  });
  if (error) throw new Error(`acceptReconcileMatch: ${error.message}`);
}

/* ─── unlinkReconcileMatch ───────────────────────────────────────── */

/** Reverse an accept — sets contact_id back to null. */
export async function unlinkReconcileMatch(conversationId: string): Promise<void> {
  const { error } = await supabase().rpc("reconcile_unlink", {
    p_conversation_id: conversationId,
  });
  if (error) throw new Error(`unlinkReconcileMatch: ${error.message}`);
}

/* ─── parkConversation ───────────────────────────────────────────── */

/** Sticky "skip / no match" — drops the row from the queue without linking. */
export async function parkConversation(
  conversationId: string,
  parked = true,
): Promise<void> {
  const { error } = await supabase().rpc("reconcile_park", {
    p_conversation_id: conversationId,
    p_parked: parked,
  });
  if (error) throw new Error(`parkConversation: ${error.message}`);
}

/* ─── appendContactAddress ───────────────────────────────────────── */

/** Record a just-linked sender's email/phone ON the existing contact — sets the
 *  primary field if empty, else appends to the multi-address list. Idempotent +
 *  access-gated server-side (migration 0166). Returns whether anything was NEWLY
 *  saved, so the caller can word the toast honestly. Best-effort: the link is the
 *  critical action; an address-save failure is surfaced, never fatal. */
export async function appendContactAddress(
  contactId: string,
  addr: { email?: string | null; phone?: string | null },
): Promise<{ savedEmail: boolean; savedPhone: boolean }> {
  const { data, error } = await supabase().rpc("append_contact_address", {
    p_contact: contactId,
    p_email: addr.email ?? null,
    p_phone: addr.phone ?? null,
  });
  if (error) throw new Error(`appendContactAddress: ${error.message}`);
  const r = (data ?? {}) as { email?: string; phone?: string };
  const saved = (v?: string) => v === "added" || v === "set-primary";
  return { savedEmail: saved(r.email), savedPhone: saved(r.phone) };
}

/* ─── Auto-link the 'certain' tier (migration 0171) ──────────────────── */

/** A persisted record of a machine-linked ('auto-certain') conversation — the
 *  source for the reconcile panel's "Auto-linked recently" review (survives reload /
 *  panel-closed / another operator, because it reads the on-row audit, not memory). */
export type RecentAutolink = {
  conversationId: string;
  conversationLegacyId: string | null;
  contactId: string | null;
  contactName: string | null;
  senderHandle: string | null;
  channel: string | null;
  entity: string;
  linkedAt: string | null;
  /** Machine reason: 'auto-certain' (exact match) or 'auto-create-extracted'
   *  (card minted from the chat). Picks the right guarded undo in the panel. */
  reason: string | null;
};

/** Whether auto-link is switched on (inbox.reconcile.autolinkCertain, default ON).
 *  Centralised here so every trigger site honours the kill-switch without re-reading
 *  config. Fail-OPEN to the documented default if settings are unreachable. */
async function autolinkEnabled(): Promise<boolean> {
  try {
    const res = await fetch("/api/settings/inbox.reconcile", { credentials: "include" });
    const json = (await res.json().catch(() => ({}))) as { value?: { autolinkCertain?: boolean } };
    return json.value?.autolinkCertain !== false;
  } catch {
    return true;
  }
}

/* Coalesce concurrent callers + throttle rapid re-runs. The three trigger sites
   (Inbox banner, Desk nudge, Reconcile panel) plus every remount would otherwise each
   re-run the full matcher + link loop, often 2–3× at once for one navigation. One real
   pass per window; an in-flight pass is shared; the explicit Reconcile panel passes
   { force } to always run fresh. Module-level = per browser tab, which is the right grain. */
let _autolinkInflight: Promise<{ linked: number }> | null = null;
let _autolinkLastRunAt = 0;
const AUTOLINK_THROTTLE_MS = 60_000;

/** Link every tier='certain' unlinked conversation to its single exact match with
 *  no operator click (reason 'auto-certain'). Reuses the audited, reversible
 *  reconcile_link path server-side; runs under the caller's RLS so it only ever
 *  links conversations the operator can already see. Already-linked rows are skipped
 *  server-side. Throttled + coalesced (see above) so calling it on every inbox load is
 *  cheap. Best-effort: a failure is logged, never thrown (auto-link must never break
 *  inbox loading). Pass { force: true } from the explicit Reconcile surface.
 *
 *  ONE RPC PER ENTITY SLICE, in parallel — never one whole-scope call. The matcher
 *  runs 3-4s per entity but ~64s for the whole set under authenticated RLS, and the
 *  API kills any statement at 8s — the whole-set form silently timed out on EVERY
 *  inbox load from 2026-06-21 to 2026-07-03 (2 links ever, 305 certain matches
 *  sitting unlinked). Mirrors fetchReconcileQueue's per-entity fan-out, including
 *  its entity discovery when the caller has no explicit scope. A failed slice is
 *  logged and skipped; surviving slices still link (partial beats nothing). */
export async function autolinkCertain(
  entities?: string[] | null,
  opts?: { force?: boolean },
): Promise<{ linked: number }> {
  if (_autolinkInflight) return _autolinkInflight; // a pass is running — share it
  if (!opts?.force && Date.now() - _autolinkLastRunAt < AUTOLINK_THROTTLE_MS) {
    return { linked: 0 }; // a passive trigger ran recently — skip the heavy pass
  }
  _autolinkInflight = (async () => {
    try {
      if (!(await autolinkEnabled())) return { linked: 0 };
      const sb = supabase();
      /* Resolve the slice list the same way fetchReconcileQueue does: the
         caller's scope, else every entity that actually has unlinked rows. */
      let slices = (entities ?? []).filter(Boolean);
      if (slices.length === 0) {
        const { data: ents, error: entsErr } = await sb
          .from("conversations")
          .select("entity")
          .is("contact_id", null)
          // Mirror fetchReconcileQueue's gate: only entities with worth-filing
          // rows (we've replied). Without it we spin up a matcher slice per
          // entity that has ONLY never-replied strangers — wasted round-trips
          // against the 8s-timeout VPS, and the matcher self-filters them anyway.
          .not("last_outbound_at", "is", null)
          .not("entity", "is", null);
        if (entsErr) {
          console.warn("[reconcile] autolink entity discovery failed", entsErr);
          return { linked: 0 };
        }
        slices = Array.from(
          new Set(((ents ?? []) as Array<{ entity: string | null }>).map((r) => r.entity ?? "")),
        ).filter(Boolean);
      }
      if (slices.length === 0) return { linked: 0 };

      /* TWO slices at a time, not all at once: a big slice runs ~3.5s alone but
         seven concurrent matcher passes contend for the same small VPS and the
         slowest crosses the 8s statement timeout (observed live: one 500 out of
         seven parallel calls). Batched, every slice stays well inside the
         ceiling; a linking pass is background work — wall-clock doesn't matter. */
      let linked = 0;
      for (let i = 0; i < slices.length; i += 2) {
        const batch = slices.slice(i, i + 2);
        const perSlice = await Promise.allSettled(
          batch.map(async (ent) => {
            const { data, error } = await sb.rpc("reconcile_autolink_certain", {
              p_entities: [ent],
              p_limit: 500,
            });
            if (error) throw new Error(`${ent}: ${error.message}`);
            return (data as unknown[] | null)?.length ?? 0;
          }),
        );
        for (const r of perSlice) {
          if (r.status === "fulfilled") linked += r.value;
          else console.warn("[reconcile] autolink slice failed", r.reason);
        }
      }
      return { linked };
    } finally {
      _autolinkLastRunAt = Date.now();
      _autolinkInflight = null;
    }
  })();
  return _autolinkInflight;
}

/** Recent auto-links (default: last 7 days) for the "Auto-linked recently" review. */
export async function listRecentAutolinks(
  entities?: string[] | null,
  hours = 168,
  limit = 50,
): Promise<RecentAutolink[]> {
  const { data, error } = await supabase().rpc("list_recent_autolinks", {
    p_entities: entities && entities.length > 0 ? entities : null,
    p_hours: hours,
    p_limit: limit,
  });
  if (error) {
    console.warn("[reconcile] listRecentAutolinks failed", error);
    return [];
  }
  type Row = {
    conversation_id: string;
    conversation_legacy_id: string | null;
    contact_id: string | null;
    contact_name: string | null;
    sender_handle: string | null;
    channel: string | null;
    entity: string;
    linked_at: string | null;
    match_reason: string | null;
  };
  return ((data as Row[] | null) ?? []).map((r) => ({
    conversationId: r.conversation_id,
    conversationLegacyId: r.conversation_legacy_id ?? null,
    contactId: r.contact_id ?? null,
    contactName: r.contact_name ?? null,
    senderHandle: r.sender_handle ?? null,
    channel: r.channel ?? null,
    entity: r.entity,
    reason: r.match_reason ?? null,
    linkedAt: r.linked_at ?? null,
  }));
}

/** Reverse an auto-link — GUARDED: only undoes if the conversation is STILL linked to
 *  `expectedContactId` AND still marked 'auto-certain'. Returns false (a no-op) if the
 *  operator has since re-linked it, so a stale "Undo" can never erase a manual fix. */
export async function undoAutolink(
  conversationId: string,
  expectedContactId: string,
): Promise<boolean> {
  const { data, error } = await supabase().rpc("reconcile_undo_autolink", {
    p_conversation_id: conversationId,
    p_expected_contact: expectedContactId,
  });
  if (error) throw new Error(`undoAutolink: ${error.message}`);
  return data === true;
}
