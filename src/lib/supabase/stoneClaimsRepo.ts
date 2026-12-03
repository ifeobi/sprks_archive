/* ═══ Stone-claim repo (Supabase) ═══
   Per briefs/sales-negotiations-hold-release.md Phase 1.
   Mirrors the local stone-claim store in `stone_claims` + audit log
   in `stone_claim_actions`. Lets Sara (BR) and Ben (BR) see each
   other's claims on the same stone in real time, and lets Marcel
   (OJ) see BR-led claims on OJ-owned stones.

   Pattern: claim writes are awaited and THROW on failure so UI call
   sites (create / release on the Singles band, the override prompt)
   can roll back their optimistic state and toast honestly instead of
   leaving a successful-looking UI on top of a write that never landed.
   Background call sites that must not interrupt the viewer (expiry
   sweep, nudge audit, escalation-on-commit) catch + warn where they
   call. Hydrate on mount via fetchActiveClaims*. Realtime subscribe
   via subscribeStoneClaimsLive.
*/

"use client";

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import { computeExpiresAt } from "@/data/stoneClaims";
import type {
  EntityCode,
  StoneClaim,
  StoneClaimAction,
  StoneClaimActionDetail,
  StoneClaimActionKind,
  StoneClaimReleaseReason,
  StoneClaimStatus,
} from "@/data/stoneClaims";
// (EntityCode is also re-exported for direct call sites — kept here as a value-ish import position for clarity.)

/* ═══ Row shapes (snake_case from DB) ═══ */

type StoneClaimRow = {
  id: string;
  stone_id: string;
  entity: EntityCode;
  claimant_operator_id: string;
  claimant_name: string;
  contact_id: string;
  contact_name: string;
  inquiry_id: string | null;
  ticket_id: string | null;
  claimed_at: string;
  last_activity_at: string;
  expires_at: string;
  status: StoneClaimStatus;
  release_reason: StoneClaimReleaseReason | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

type StoneClaimActionRow = {
  id: string;
  claim_id: string;
  stone_id: string;
  actor_id: string;
  actor_name: string;
  at: string;
  kind: StoneClaimActionKind;
  detail: StoneClaimActionDetail | null;
  entity: EntityCode | null;
  created_at: string;
};

/* ═══ Row ↔ domain mappers ═══ */

function rowToClaim(row: StoneClaimRow): StoneClaim {
  return {
    id: row.id,
    stoneId: row.stone_id,
    entity: row.entity,
    claimantOperatorId: row.claimant_operator_id,
    claimantName: row.claimant_name,
    contactId: row.contact_id,
    contactName: row.contact_name,
    inquiryId: row.inquiry_id ?? undefined,
    ticketId: row.ticket_id ?? undefined,
    claimedAt: row.claimed_at,
    lastActivityAt: row.last_activity_at,
    expiresAt: row.expires_at,
    status: row.status,
    releaseReason: row.release_reason ?? undefined,
    notes: row.notes ?? undefined,
  };
}

function claimToRow(claim: StoneClaim): Omit<StoneClaimRow, "created_at" | "updated_at"> {
  return {
    id: claim.id,
    stone_id: claim.stoneId,
    entity: claim.entity,
    claimant_operator_id: claim.claimantOperatorId,
    claimant_name: claim.claimantName,
    contact_id: claim.contactId,
    contact_name: claim.contactName,
    inquiry_id: claim.inquiryId ?? null,
    ticket_id: claim.ticketId ?? null,
    claimed_at: claim.claimedAt,
    last_activity_at: claim.lastActivityAt,
    expires_at: claim.expiresAt,
    status: claim.status,
    release_reason: claim.releaseReason ?? null,
    notes: claim.notes ?? null,
  };
}

function rowToAction(row: StoneClaimActionRow): StoneClaimAction {
  return {
    id: row.id,
    claimId: row.claim_id,
    stoneId: row.stone_id,
    actorId: row.actor_id,
    actorName: row.actor_name,
    at: row.at,
    kind: row.kind,
    detail: row.detail ?? undefined,
    entity: row.entity ?? undefined,
  };
}

/* ═══ Claim writes — awaited, throw on failure ═══ */

/** Create or update a claim. THROWS on RLS / table-missing / network
    failure so the caller can roll back its optimistic insert — the old
    silent catch left a "Claim created" toast on top of a write that
    never landed and vanished on reload. */
export async function upsertStoneClaim(claim: StoneClaim): Promise<void> {
  const { error } = await supabase()
    .from("stone_claims")
    .upsert(claimToRow(claim), { onConflict: "id" });
  if (error) {
    console.warn("[stoneClaimsRepo] upsert failed:", error.message);
    throw new Error(error.message);
  }
}

/** Patch a single field — used by status flips (release, escalate, expire)
    and last_activity_at resets. Avoids stomping fields the caller doesn't
    own this turn. THROWS on failure (see upsertStoneClaim). */
export async function patchStoneClaim(
  claimId: string,
  patch: Partial<{
    status: StoneClaimStatus;
    releaseReason: StoneClaimReleaseReason;
    lastActivityAt: string;
    expiresAt: string;
    notes: string;
  }>,
): Promise<void> {
  const row: Record<string, string | null> = {};
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.releaseReason !== undefined) row.release_reason = patch.releaseReason;
  if (patch.lastActivityAt !== undefined) row.last_activity_at = patch.lastActivityAt;
  if (patch.expiresAt !== undefined) row.expires_at = patch.expiresAt;
  if (patch.notes !== undefined) row.notes = patch.notes;

  const { error } = await supabase()
    .from("stone_claims")
    .update(row)
    .eq("id", claimId);
  if (error) {
    console.warn("[stoneClaimsRepo] patch failed:", error.message);
    throw new Error(error.message);
  }
}

/** Flip a claim to expired ONLY if it is still active AND actually past its
    expiry — a guarded, idempotent write. Any same-entity viewer (not just the
    claimant) calls this on the expiry tick so a lapsed claim stops lingering
    "active" for Cockpit + the sell-gate. The status='active' + expires_at<now
    guard is load-bearing: a plain patch-by-id would let a stale viewer clobber
    a claim another operator just released or a commit just escalated (Codex
    spar 2026-07-04). No match → no-op, so concurrent viewers are safe. */
export async function expireStoneClaimIfDue(claimId: string): Promise<void> {
  const { error } = await supabase()
    .from("stone_claims")
    .update({ status: "expired" })
    .eq("id", claimId)
    .eq("status", "active")
    .lt("expires_at", new Date().toISOString());
  if (error) {
    console.warn("[stoneClaimsRepo] expireStoneClaimIfDue failed:", error.message);
    throw new Error(error.message);
  }
}

/* ═══ Claim reads ═══ */

/** All active + recently-lapsed claims on a single stone. Drives the
    Active negotiations band on the Singles detail panel. "Recently lapsed"
    = expired within the last 24h so the band still shows the recency
    signal to a freshly arriving operator. */
export async function fetchClaimsForStone(stoneId: string): Promise<StoneClaim[]> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase()
    .from("stone_claims")
    .select("*")
    .eq("stone_id", stoneId)
    .or(`status.eq.active,status.eq.escalated,and(status.eq.expired,expires_at.gte.${cutoff}),and(status.eq.released,updated_at.gte.${cutoff})`)
    .order("claimed_at", { ascending: false });
  if (error) {
    console.warn("[stoneClaimsRepo] fetchClaimsForStone failed:", error.message);
    return [];
  }
  return (data as StoneClaimRow[]).map(rowToClaim);
}

/** All active claims visible to the signed-in user. Drives the Cockpit
    Active Claims tile. RLS handles the entity scope (and the cross-entity
    claimant escape hatch). */
export async function fetchActiveClaims(): Promise<StoneClaim[]> {
  const { data, error } = await supabase()
    .from("stone_claims")
    .select("*")
    .eq("status", "active")
    .order("claimed_at", { ascending: false });
  if (error) {
    console.warn("[stoneClaimsRepo] fetchActiveClaims failed:", error.message);
    return [];
  }
  return (data as StoneClaimRow[]).map(rowToClaim);
}

/** Active claims belonging to the signed-in operator. Drives the
    operator-scoped Cockpit view ("My list"). */
export async function fetchMyActiveClaims(operatorId: string): Promise<StoneClaim[]> {
  const { data, error } = await supabase()
    .from("stone_claims")
    .select("*")
    .eq("status", "active")
    .eq("claimant_operator_id", operatorId)
    .order("claimed_at", { ascending: false });
  if (error) {
    console.warn("[stoneClaimsRepo] fetchMyActiveClaims failed:", error.message);
    return [];
  }
  return (data as StoneClaimRow[]).map(rowToClaim);
}

/** All claims whose expires_at has passed but are still 'active' — the
    cron tick reads this to flip them to 'expired'. */
export async function fetchClaimsDueForExpiry(now: string = new Date().toISOString()): Promise<StoneClaim[]> {
  const { data, error } = await supabase()
    .from("stone_claims")
    .select("*")
    .eq("status", "active")
    .lt("expires_at", now)
    .order("expires_at", { ascending: true });
  if (error) {
    console.warn("[stoneClaimsRepo] fetchClaimsDueForExpiry failed:", error.message);
    return [];
  }
  return (data as StoneClaimRow[]).map(rowToClaim);
}

/* ═══ Audit-log writes — awaited, throw on failure ═══ */

/** Insert one audit action. THROWS on failure so mutation paths can
    refuse to claim success (create / release / override all await this);
    background sweeps catch + warn at their call site instead. */
export async function insertClaimAction(action: StoneClaimAction): Promise<void> {
  const { error } = await supabase()
    .from("stone_claim_actions")
    .upsert(
      {
        id: action.id,
        claim_id: action.claimId,
        stone_id: action.stoneId,
        actor_id: action.actorId,           // trigger overrides with auth.uid()
        actor_name: action.actorName,
        at: action.at,
        kind: action.kind,
        detail: action.detail ?? null,
        entity: action.entity ?? null,
      },
      { onConflict: "id" },
    );
  if (error) {
    console.warn("[stoneClaimsRepo] insertClaimAction failed:", error.message);
    throw new Error(error.message);
  }
}

/** Fetch the audit timeline for a single claim, newest first. */
export async function fetchActionsForClaim(claimId: string): Promise<StoneClaimAction[]> {
  const { data, error } = await supabase()
    .from("stone_claim_actions")
    .select("*")
    .eq("claim_id", claimId)
    .order("at", { ascending: false });
  if (error) {
    console.warn("[stoneClaimsRepo] fetchActionsForClaim failed:", error.message);
    return [];
  }
  return (data as StoneClaimActionRow[]).map(rowToAction);
}

/** Fetch all audit actions for a stone — used by the stone-detail
    history view to show every claim that touched this stone. */
export async function fetchActionsForStone(stoneId: string): Promise<StoneClaimAction[]> {
  const { data, error } = await supabase()
    .from("stone_claim_actions")
    .select("*")
    .eq("stone_id", stoneId)
    .order("at", { ascending: false });
  if (error) {
    console.warn("[stoneClaimsRepo] fetchActionsForStone failed:", error.message);
    return [];
  }
  return (data as StoneClaimActionRow[]).map(rowToAction);
}

/* ═══ Realtime subscriptions ═══ */

/** Subscribe to realtime changes on stone_claims. Callback fires for
    INSERT, UPDATE, and DELETE; consumers reconcile by id. */
export function subscribeStoneClaimsLive(
  cb: (event: { type: "insert" | "update" | "delete"; claim: StoneClaim | null; id: string }) => void,
): () => void {
  /* Routed through resilientSubscribe's build escape hatch — it consumes
     payload.new/.old + branches on eventType, so it is NOT a subscribeTable
     candidate. Reconnects on self-hosted Realtime drops. No onReconnect: this
     delivers one changed row per event; there's nothing to replay on reconnect
     (the consumer reconciles by id from its own state). resilientSubscribe
     gives each call a unique channel name, which is the original 2026-05-24
     hotfix — Supabase multiplexes by name and a duplicate-named second
     subscriber's `.on(...)` throws "cannot add postgres_changes callbacks after
     subscribe()", crashing the render boundary (blank page on stone click). */
  return resilientSubscribe({
    name: "stone_claims",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "stone_claims" },
        (payload: {
          eventType?: string;
          new?: Record<string, unknown>;
          old?: Record<string, unknown>;
        }) => {
          const evt = payload.eventType ?? "INSERT";
          if (evt === "DELETE") {
            const old = payload.old as StoneClaimRow | undefined;
            if (old) cb({ type: "delete", claim: null, id: old.id });
            return;
          }
          const row = payload.new as StoneClaimRow | undefined;
          if (!row) return;
          cb({
            type: evt === "UPDATE" ? "update" : "insert",
            claim: rowToClaim(row),
            id: row.id,
          });
        },
      ),
  });
}

/* ═══ Escalation hook — fired from commitDraft for PF + SI ═══

   When a Pro Forma or Sale doc commits against a stone, any active
   claim on that stone gets flipped to `escalated` with the right
   reason. The active claim's clock stops; the band shows "Pro Forma
   sent — awaiting reply" until the doc is paid / cancelled / voided.

   Per briefs/sales-negotiations-hold-release.md Phase 6.
*/

export async function escalateClaimsOnDocCommit(args: {
  stoneIds: string[];
  docNo: string;
  docSubtype: "PF" | "SI";
  actorId: string;
  actorName: string;
  entity?: EntityCode;
}): Promise<void> {
  const { stoneIds, docNo, docSubtype, actorId, actorName, entity } = args;
  if (stoneIds.length === 0) return;
  const releaseReason = docSubtype === "PF" ? "escalated_to_pf" : "escalated_to_sale";
  /* Fetch active claims for all affected stones in one round trip. */
  const { data, error } = await supabase()
    .from("stone_claims")
    .select("*")
    .in("stone_id", stoneIds)
    .eq("status", "active");
  if (error) {
    console.warn("[stoneClaimsRepo] escalate fetch failed:", error.message);
    return;
  }
  const rows = (data as StoneClaimRow[]).map(rowToClaim);
  if (rows.length === 0) return;
  const now = new Date().toISOString();
  for (const claim of rows) {
    /* Best-effort per claim — the writes throw now, but one failed
       escalation must not abort the loop or bubble into the doc-commit
       path (draftDocumentStore fires this void, no catch). */
    try {
      await patchStoneClaim(claim.id, {
        status: "escalated",
        releaseReason,
      });
      await insertClaimAction({
        id: `sca-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        claimId: claim.id,
        stoneId: claim.stoneId,
        actorId,
        actorName,
        at: now,
        kind: "escalated",
        detail: {
          targetDocId: docNo,
          releaseReason,
        },
        entity: claim.entity,
      });
    } catch (err) {
      console.warn("[stoneClaimsRepo] escalate write failed:", (err as Error).message);
    }
  }
  /* eslint-disable-next-line no-console */
  console.log(`[stoneClaimsRepo] escalated ${rows.length} claim(s) on commit of ${docNo}`);
  void entity;
  void actorName;
}

/* Inverse of escalateClaimsOnDocCommit. When a PF/SI that escalated a
   stone's claim is VOIDED, the negotiation reopens — flip any "escalated"
   claim on the doc's stones back to "active" so its clock resumes and the
   expiry sweep (which only selects status="active") can eventually lapse it.
   Without this, an escalated claim on a voided doc was stranded forever
   (never expired, never released). Best-effort + fire-and-forget: a write
   failure must not block the void. */
export async function deEscalateClaimsOnDocVoid(args: {
  stoneIds: string[];
  docNo: string;
}): Promise<void> {
  const { stoneIds, docNo } = args;
  if (stoneIds.length === 0) return;
  const { data, error } = await supabase()
    .from("stone_claims")
    .select("*")
    .in("stone_id", stoneIds)
    .eq("status", "escalated");
  if (error) {
    console.warn("[stoneClaimsRepo] de-escalate fetch failed:", error.message);
    return;
  }
  const rows = (data as StoneClaimRow[]).map(rowToClaim);
  if (rows.length === 0) return;
  const now = new Date().toISOString();
  for (const claim of rows) {
    try {
      /* Reopen with a FRESH ttl. A claim escalated long ago has an expiresAt
         in the past; flipping to "active" without refreshing it would make the
         band's expiry sweep lapse it on the very next tick (SingleClaimsBand
         auto-expires any active claim whose expiresAt < now). */
      await patchStoneClaim(claim.id, {
        status: "active",
        lastActivityAt: now,
        expiresAt: computeExpiresAt(now, claim.entity),
      });
    } catch (err) {
      console.warn("[stoneClaimsRepo] de-escalate write failed:", (err as Error).message);
    }
  }
  /* eslint-disable-next-line no-console */
  console.log(`[stoneClaimsRepo] de-escalated ${rows.length} claim(s) on void of ${docNo}`);
}

/** Subscribe to realtime INSERTs on stone_claim_actions. Used by the
    audit-timeline drawer to update live as other operators act. */
export function subscribeStoneClaimActionsLive(
  cb: (action: StoneClaimAction) => void,
): () => void {
  /* Build escape hatch (INSERT stream consuming payload.new) — reconnects on
     drops, unique channel name per call. No onReconnect (event stream). */
  return resilientSubscribe({
    name: "stone_claim_actions",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "stone_claim_actions" },
        (payload: { new?: Record<string, unknown> }) => {
          const row = payload.new as StoneClaimActionRow | undefined;
          if (row) cb(rowToAction(row));
        },
      ),
  });
}
