/**
 * Wave-2 pending repo (client-side Supabase, RLS-gated) — durable mirror of the
 * `sprks.wave2-pending.v1` localStorage ledger. Reads/writes the wave2_pending
 * table (migration 20260707210000) and returns the SAME Wave2Pending shape the
 * consolidation surfaces already consume (Rule #0: live rows match the local
 * shape field-for-field).
 *
 * Lifecycle: insert on Wave-2 draft → stampWave2Paired when the operator pairs
 * an incoming PI (soft-hide: paired_doc_no set, row stays) → finalizeWave2Paired
 * when that PI COMMITS (paired_at stamped — closed, audit trail kept) OR
 * clearWave2Pairing when the paired draft is DISCARDED (paired_doc_no nulled,
 * chip returns). Never auto-paired — the operator confirms every pair.
 *
 * Entity scoping is enforced by RLS (mirrors fulfillments). Errors are thrown;
 * callers (the consolidatedShipments cache layer) catch + degrade to the local
 * cache, same as fulfillmentsRepo consumers.
 */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import type { Wave2Pending } from "@/data/consolidatedShipments";

/* ─── row ↔ model mappers ─────────────────────────────────────────────── */

type Wave2PendingRow = {
  placeholder_doc_no: string;
  sender_label: string;
  spec: string;
  carats: number | string;
  shipment_id: string;
  line_id: string;
  created_at: string;
  entity: "br" | "oj" | "gd" | null;
  paired_doc_no: string | null;
  paired_at: string | null;
};

function rowToEntry(r: Wave2PendingRow): Wave2Pending {
  return {
    placeholderDocNo: r.placeholder_doc_no,
    senderLabel: r.sender_label ?? "",
    spec: r.spec ?? "",
    carats: Number(r.carats ?? 0),
    shipmentId: r.shipment_id ?? "",
    lineId: r.line_id ?? "",
    createdAt: r.created_at ?? "",
    entity: r.entity ?? undefined,
    pairedDocNo: r.paired_doc_no ?? undefined,
    pairedAt: r.paired_at ?? undefined,
  };
}

function entryToRow(e: Wave2Pending): Record<string, unknown> {
  return {
    placeholder_doc_no: e.placeholderDocNo,
    sender_label: e.senderLabel,
    spec: e.spec,
    carats: e.carats,
    shipment_id: e.shipmentId,
    line_id: e.lineId,
    created_at: e.createdAt,
    entity: e.entity ?? null,
    paired_doc_no: e.pairedDocNo ?? null,
    paired_at: e.pairedAt ?? null,
  };
}

/* ─── reads ───────────────────────────────────────────────────────────── */

/**
 * All OPEN ledger entries the caller can see (RLS entity-scoped) — open means
 * not finalized (paired_at is null). Paired-but-not-committed entries ARE
 * returned (with pairedDocNo set) so the cache can hide their chips while still
 * knowing about them if the paired draft gets discarded. Pass `entity` to
 * narrow further; omit for everything the caller's RLS grants.
 */
export async function fetchOpenWave2Pending(entity?: "br" | "oj" | "gd"): Promise<Wave2Pending[]> {
  let q = supabase()
    .from("wave2_pending")
    .select("*")
    .is("paired_at", null)
    .order("created_at", { ascending: true });
  if (entity) q = q.eq("entity", entity);
  const { data, error } = await q;
  if (error) throw error;
  return ((data ?? []) as Wave2PendingRow[]).map(rowToEntry);
}

/* ─── writes ──────────────────────────────────────────────────────────── */

/** Insert a new pending entry (Wave-2 outcome drafted a placeholder PI).
    Upsert on the doc-no PK so a localStorage replay-then-mirror is idempotent. */
export async function insertWave2Pending(entry: Wave2Pending): Promise<void> {
  const { error } = await supabase()
    .from("wave2_pending")
    .upsert(entryToRow(entry), { onConflict: "placeholder_doc_no" });
  if (error) throw error;
}

/** Operator paired an incoming PI to the placeholder — sets paired_doc_no ONLY
    (soft-hide: the chip disappears, the entry stays open until the PI commits).
    Guarded on paired_at is null so a finalized entry can never be re-paired. */
export async function stampWave2Paired(placeholderDocNo: string, pairedDocNo: string): Promise<void> {
  const { error } = await supabase()
    .from("wave2_pending")
    .update({ paired_doc_no: pairedDocNo })
    .eq("placeholder_doc_no", placeholderDocNo)
    .is("paired_at", null);
  if (error) throw error;
}

/** The paired PI committed — stamp paired_at (final close; row kept for audit).
    Keyed by paired_doc_no: a commit of an unrelated doc matches zero rows. */
export async function finalizeWave2Paired(pairedDocNo: string): Promise<void> {
  const { error } = await supabase()
    .from("wave2_pending")
    .update({ paired_at: new Date().toISOString() })
    .eq("paired_doc_no", pairedDocNo)
    .is("paired_at", null);
  if (error) throw error;
}

/** The paired draft was DISCARDED before commit — null paired_doc_no so the
    chip returns. Only touches non-finalized rows (paired_at is null); a
    committed pairing can never be silently un-done from here. */
export async function clearWave2Pairing(pairedDocNo: string): Promise<void> {
  const { error } = await supabase()
    .from("wave2_pending")
    .update({ paired_doc_no: null })
    .eq("paired_doc_no", pairedDocNo)
    .is("paired_at", null);
  if (error) throw error;
}

/** Hard-delete an entry. NOT part of the pairing flow (which soft-closes) —
    kept for the legacy removeWave2Pending signature / manual cleanup. */
export async function deleteWave2Pending(placeholderDocNo: string): Promise<void> {
  const { error } = await supabase()
    .from("wave2_pending")
    .delete()
    .eq("placeholder_doc_no", placeholderDocNo);
  if (error) throw error;
}

/* ─── realtime ────────────────────────────────────────────────────────── */

/** Refetch-on-any-change subscription (shared channel, reconnect catch-up).
    Callback carries no payload — the caller re-hydrates via
    fetchOpenWave2Pending, same pattern as every uniform repo. */
export function subscribeWave2PendingLive(onChange: () => void): () => void {
  return subscribeTable("wave2_pending", onChange);
}
