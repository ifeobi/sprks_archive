"use client";

/* ═══ Legacy ID → UUID lookup helper ═══
 *
 * SPRKS still uses string/number legacy IDs in many places (contacts
 * use `legacy_id: number`, stones use `legacy_id: text` like "DS25-HXL1",
 * documents use `legacy_id: text` like "SI26-087"). The universal
 * `accounting_entries` table has uuid foreign keys to these — so when
 * the cascade fires from a legacy-id context (document commit, work
 * order completion, BankLedger fast entry), we need to translate the
 * legacy id to the real uuid.
 *
 * This module caches the lookups in memory (module-level Maps) +
 * provides async lookup helpers that fetch+cache on miss. Cheap +
 * thread-safe enough for the SPRKS scale.
 */

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";

/* ─── Module-level caches ─── */

const contactCache = new Map<number, string>(); // legacy contact id (number) → uuid
const stoneCache = new Map<string, string>();   // legacy stone id (text) → uuid
const documentCache = new Map<string, string>(); // legacy doc number → uuid
const parcelCache = new Map<string, string>();  // legacy parcel id → uuid

/* ─── Public API ─── */

export async function lookupContactUuid(legacyContactId: number | undefined | null): Promise<string | null> {
  if (legacyContactId === undefined || legacyContactId === null) return null;
  const cached = contactCache.get(legacyContactId);
  if (cached) return cached;
  try {
    const { data, error } = await supabase()
      .from("contacts")
      .select("id")
      .eq("legacy_id", legacyContactId)
      .maybeSingle();
    if (error || !data) return null;
    contactCache.set(legacyContactId, data.id);
    return data.id;
  } catch (err) {
    console.warn("[legacyIdLookup] contact lookup failed:", err);
    return null;
  }
}

export async function lookupStoneUuid(legacyStoneId: string | undefined | null): Promise<string | null> {
  if (!legacyStoneId) return null;
  const cached = stoneCache.get(legacyStoneId);
  if (cached) return cached;
  try {
    const { data, error } = await supabase()
      .from("stones")
      .select("id")
      .eq("legacy_id", legacyStoneId)
      .maybeSingle();
    if (error || !data) return null;
    stoneCache.set(legacyStoneId, data.id);
    return data.id;
  } catch (err) {
    console.warn("[legacyIdLookup] stone lookup failed:", err);
    return null;
  }
}

export async function lookupParcelUuid(legacyParcelId: string | undefined | null): Promise<string | null> {
  if (!legacyParcelId) return null;
  const cached = parcelCache.get(legacyParcelId);
  if (cached) return cached;
  try {
    const { data, error } = await supabase()
      .from("parcel_bags")
      .select("id")
      .eq("legacy_id", legacyParcelId)
      .maybeSingle();
    if (error || !data) return null;
    parcelCache.set(legacyParcelId, data.id);
    return data.id;
  } catch (err) {
    console.warn("[legacyIdLookup] parcel lookup failed:", err);
    return null;
  }
}

export async function lookupDocumentUuid(
  legacyDocNumber: string | undefined | null,
  entity?: string,
): Promise<string | null> {
  if (!legacyDocNumber) return null;
  /* The human doc number is only unique PER entity — BR/OJ/GD each mint their
     own "SI26-300" (the client format omits the entity, and every entity's
     sequence starts at the same number) — so the cache key AND the query MUST
     be entity-scoped. Without it a multi-entity user (Ben) could resolve another
     company's document and run the cascade's idempotency / void-reversal against
     the WRONG books. */
  const cacheKey = `${entity ?? "*"}:${legacyDocNumber}`;
  const cached = documentCache.get(cacheKey);
  if (cached) return cached;
  try {
    /* Resolve by legacy_doc_no FIRST, then fall back to doc_no. (The previous
       `legacy_id` column does NOT exist on `documents`, so the old lookup always
       returned null — silently disabling the cascade's idempotency check AND
       void-reversal, which let a re-fired post double-hit the ledger.) The order
       matters: a cascade always looks a doc up by its own client number, which is
       stored in legacy_doc_no after a server re-mint; within one entity that
       client number can equal a DIFFERENT row's doc_no, so an unordered match
       could attach the cascade to the wrong document. legacy-first avoids that. */
    const findBy = async (column: "legacy_doc_no" | "doc_no"): Promise<{ id: string } | null> => {
      let q = supabase().from("documents").select("id").eq(column, legacyDocNumber);
      if (entity) q = q.eq("entity", entity);
      const { data, error } = await q.limit(1);
      if (error) return null;
      return ((data ?? [])[0] as { id: string } | undefined) ?? null;
    };
    const row = (await findBy("legacy_doc_no")) ?? (await findBy("doc_no"));
    if (!row) return null;
    documentCache.set(cacheKey, row.id);
    return row.id;
  } catch (err) {
    console.warn("[legacyIdLookup] document lookup failed:", err);
    return null;
  }
}

/* ─── Reverse direction ─── */

export async function lookupContactLegacyId(uuid: string): Promise<number | null> {
  for (const [legacy, id] of contactCache) {
    if (id === uuid) return legacy;
  }
  try {
    const { data, error } = await supabase()
      .from("contacts")
      .select("legacy_id")
      .eq("id", uuid)
      .maybeSingle();
    if (error || !data?.legacy_id) return null;
    contactCache.set(data.legacy_id, uuid);
    return data.legacy_id as number;
  } catch (err) {
    console.warn("[legacyIdLookup] reverse contact lookup failed:", err);
    return null;
  }
}

/* ─── Cache invalidation ─── */

export function clearLegacyIdCache(): void {
  contactCache.clear();
  stoneCache.clear();
  documentCache.clear();
  parcelCache.clear();
}

/* Selective invalidation — call when a specific entity's legacy_id
   changes, to avoid wiping the whole cache. */

export function invalidateContact(legacyContactId: number): void {
  contactCache.delete(legacyContactId);
}

export function invalidateStone(legacyStoneId: string): void {
  stoneCache.delete(legacyStoneId);
}

export function invalidateDocument(legacyDocNumber: string): void {
  documentCache.delete(legacyDocNumber);
}

export function invalidateParcel(legacyParcelId: string): void {
  parcelCache.delete(legacyParcelId);
}

/* Auto-invalidate when the page subscribes to realtime contact / stone
   / document / parcel updates. Mount this once at app boot (e.g. in a
   top-level provider) — it listens to the four tables' realtime
   channels and invalidates the corresponding cache entry on any row
   change. Returns an unsubscribe function.

   Fix #7 (audit 2026-05-17): also subscribes to auth state changes
   and wipes the entire cache on SIGNED_OUT / SIGNED_IN. This stops
   one user's resolved ids from leaking into the next user's session
   on shared devices, and forces a fresh fetch with the new user's
   RLS context. */

export function subscribeToLegacyIdInvalidations(): () => void {
  const client = supabase();
  /* Multi-table on ONE channel + consumes payload.old/.new → routes through
     resilientSubscribe's build escape hatch (NOT subscribeTable). It reconnects
     on self-hosted Realtime drops; onReconnect wipes the whole cache, which is
     the correct catch-up for an invalidation subscriber — any legacy_id rename
     missed while the socket was dark can't linger as a stale resolution. */
  const stopChannel = resilientSubscribe({
    name: "legacy-id-invalidation",
    build: (ch) =>
      ch
        .on("postgres_changes", { event: "*", schema: "public", table: "contacts" }, (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => {
          const oldLegacy = payload.old?.legacy_id as number | undefined;
          const newLegacy = payload.new?.legacy_id as number | undefined;
          if (oldLegacy !== undefined) contactCache.delete(oldLegacy);
          if (newLegacy !== undefined && newLegacy !== oldLegacy) contactCache.delete(newLegacy);
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "stones" }, (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => {
          const oldLegacy = payload.old?.legacy_id as string | undefined;
          const newLegacy = payload.new?.legacy_id as string | undefined;
          if (oldLegacy) stoneCache.delete(oldLegacy);
          if (newLegacy && newLegacy !== oldLegacy) stoneCache.delete(newLegacy);
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "documents" }, (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => {
          const oldLegacy = payload.old?.legacy_id as string | undefined;
          const newLegacy = payload.new?.legacy_id as string | undefined;
          if (oldLegacy) documentCache.delete(oldLegacy);
          if (newLegacy && newLegacy !== oldLegacy) documentCache.delete(newLegacy);
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "parcel_bags" }, (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => {
          const oldLegacy = payload.old?.legacy_id as string | undefined;
          const newLegacy = payload.new?.legacy_id as string | undefined;
          if (oldLegacy) parcelCache.delete(oldLegacy);
          if (newLegacy && newLegacy !== oldLegacy) parcelCache.delete(newLegacy);
        }),
    onReconnect: () => clearLegacyIdCache(),
  });

  /* Fix #7 — wipe caches on user-session change. */
  const authSub = client.auth.onAuthStateChange((event: string) => {
    if (event === "SIGNED_OUT" || event === "SIGNED_IN" || event === "USER_UPDATED") {
      clearLegacyIdCache();
    }
  });

  return () => {
    stopChannel();
    authSub.data.subscription.unsubscribe();
  };
}
