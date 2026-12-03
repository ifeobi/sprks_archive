/* Stones repository — universal inventory CRUD via Supabase.
   Schema: supabase/migrations/0006_stock.sql.
   Single table for every individually-tracked unit: single stones,
   parcels (as units), gems, jewels, mountings, findings, materials,
   metal batches, watches. `kind` discriminates.

   The pure row mappers (rowToStone / stoneToRow / normaliseStoneStatus /
   normaliseCertLab) live in ./stoneRowMap with NO Supabase imports so the
   status round-trip is unit-testable; this file owns only the I/O. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import { stampOnCreate } from "@/lib/mode/stampMode";
import { rowToStone, stoneToRow, type StoneRow } from "@/lib/supabase/stoneRowMap";
import { planStoneMerge, type StoneMergeOptions } from "@/lib/supabase/stoneMergePlan";
import type { LegacyStone } from "@/lib/supabase/stoneRowMap";

/* Re-export so existing importers (useStoneMirror, stones-overrides, …) keep
   reaching the type from `@/lib/supabase/stonesRepo` unchanged. */
export type { LegacyStone } from "@/lib/supabase/stoneRowMap";

/* PostgREST caps un-ranged selects at 1000 rows. Every stones read pages
   through in PAGE-sized chunks (same pattern as contactsRepo) — before this,
   the 1000 newest-updated rows could silently starve whole categories out of
   Parcels / Gems / Jewels reads (audit 2026-07-02). */
const PAGE = 1000;

async function fetchAllPages(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  makeQuery: () => any,
): Promise<LegacyStone[]> {
  const out: LegacyStone[] = [];
  for (let from = 0; from < 500_000; from += PAGE) {
    const { data, error } = await makeQuery()
      /* `updated_at` is NON-unique (a bulk import stamps many rows the same
         now()), so it can't be the sole page-sort key — tied rows reorder
         between .range() calls, skipping some rows and duplicating others at
         every seam. `id` (the uuid PK) is the unique tiebreaker that makes
         the order TOTAL, exactly like contactsRepo's paged read. */
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as StoneRow[];
    out.push(...rows.map((r) => rowToStone(r)));
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function fetchStones(): Promise<LegacyStone[]> {
  /* Dual-book read scope: official → blue rows only; red → everything. */
  return fetchAllPages(() =>
    withBlueScope(
      supabase().from("stones").select("*").is("deleted_at", null),
      readOfficialMode(),
    ),
  );
}

/* Kind-filtered fetch — jewels, mountings, findings, materials and
   gems all share the stones table, so each screen filters on read.
   Accepts a single kind or an array (e.g. ['jewel','watch']). */
export async function fetchStonesByKind(kind: string | string[]): Promise<LegacyStone[]> {
  const kinds = Array.isArray(kind) ? kind : [kind];
  /* Dual-book read scope: official → blue rows only; red → everything. */
  return fetchAllPages(() =>
    withBlueScope(
      supabase().from("stones").select("*").is("deleted_at", null).in("kind", kinds),
      readOfficialMode(),
    ),
  );
}

/** ONE parcel row, by the id the app uses for it.
 *
 *  The parcel writer's compare-and-swap re-reads its row on every attempt, and
 *  it used to do that by paging the ENTIRE parcel table and finding one entry —
 *  up to four full table reads for a single document that draws from two
 *  parcels and loses a race once (gate finding, 2026-07-26).
 *
 *  `rowToStone` gives a stone its operator-facing id when it has one
 *  (`legacy_id`) and its row uuid otherwise, so a caller holding a parcel id
 *  may be holding either. Try the legacy id first — that is what every real
 *  parcel on dev carries — and fall back to the uuid, which is what a parcel
 *  with no operator-facing id would have been keyed by. Same dual-book read
 *  scope and same soft-delete filter as the paged read, so a row this cannot
 *  see is a row the writer must not write. */
/* The parcel kinds the document stock path owns. Deliberately NOT gem-parcel:
   a gem parcel has its own screen and its own mirror, and routing one through
   the diamond-parcel writer would apply melee band maths to coloured stones. */
const PARCEL_STOCK_KINDS = ["parcel-natural", "parcel-lab"] as const;

export async function fetchParcelById(
  parcelId: string,
): Promise<LegacyStone | undefined> {
  const kinds = [...PARCEL_STOCK_KINDS];
  const byColumn = async (column: "legacy_id" | "id") => {
    const { data, error } = await withBlueScope(
      supabase()
        .from("stones")
        .select("*")
        .is("deleted_at", null)
        .in("kind", kinds)
        .eq(column, parcelId),
      readOfficialMode(),
    ).limit(1);
    if (error) throw error;
    const row = ((data ?? []) as StoneRow[])[0];
    return row ? rowToStone(row) : undefined;
  };
  const byLegacy = await byColumn("legacy_id");
  if (byLegacy) return byLegacy;
  /* Only a uuid can be the `id` column; asking Postgres to compare a uuid
     column against "DP26-FHDG" is a type error, not a miss. */
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parcelId)) {
    return undefined;
  }
  return byColumn("id");
}

export async function upsertStone(s: LegacyStone): Promise<void> {
  const row = stoneToRow(s);
  const sb = supabase();
  /* Dual-book colour is set at birth and preserved on edit: a new row is
     stamped the mode it's created in; an existing row keeps its stored colour
     (is_blue left untouched), so editing in red mode never re-colours it. */
  let exists = false;
  if (row.legacy_id) {
    const { data } = await sb
      .from("stones")
      .select("legacy_id")
      .eq("legacy_id", row.legacy_id)
      .maybeSingle();
    exists = !!data;
  }
  /* Do NOT blanket-revive (an earlier draft cleared deleted_at on every
     upsert): the stock screens hydrate once and keep a stale in-memory copy
     of a stone that another flow soft-deleted (e.g. consumeStoneIntoJewel
     when a loose diamond is set into a jewel), so a later edit/echo of that
     stale row would resurrect a stone already inside a finished piece —
     double-counting inventory. A soft-deleted row simply stays deleted; an
     edit to a row that's gone from every read is a harmless no-op on the
     tombstone. Genuine re-creation of a soft-deleted id is an intake concern
     that revives explicitly, not a side effect of every save. */
  const payload = stampOnCreate(row, exists, readOfficialMode());
  if (!row.legacy_id) {
    /* No operator-facing id → NULL legacy_id never conflicts, so a plain
       legacy_id upsert INSERTED a duplicate on every save. Target the row
       uuid when the item carries one; a truly id-less item is skipped (warn,
       don't throw — this primitive is shared by batch mirrors that must not
       abort the whole loop on one malformed row). */
    if (typeof s.uuid === "string" && s.uuid) {
      const { error } = await sb
        .from("stones")
        .upsert({ ...payload, id: s.uuid }, { onConflict: "id" });
      if (error) throw error;
      return;
    }
    console.warn("[stonesRepo] upsertStone skipped — item has neither a string id nor a row uuid", s);
    return;
  }
  const { error } = await sb
    .from("stones")
    .upsert(payload, { onConflict: "legacy_id" });
  if (error) throw error;
}

/** Compare-and-swap update: writes `s` ONLY if the row's `updated_at` still
    equals `expectedUpdatedAt` (the value the caller read). Returns true when the
    write landed, false when another writer changed the row first (the caller
    re-reads + retries). This is the optimistic lock that makes a read-modify-
    write on a shared pool (parcel carat draw) safe against two concurrent
    operators — without it both can read the same availability and overwrite
    each other. Bumps `updated_at` so the next CAS sees a fresh value. */
export async function updateStoneIfUnchanged(
  s: LegacyStone,
  expectedUpdatedAt: string,
): Promise<boolean> {
  if (!expectedUpdatedAt) return false; // no baseline → caller falls back
  const row = stoneToRow(s);
  const sb = supabase();
  const payload = { ...stampOnCreate(row, true, readOfficialMode()), updated_at: new Date().toISOString() };
  let q;
  if (typeof s.uuid === "string" && s.uuid) {
    /* The PRIMARY KEY, whenever the caller has it (every hydrated/fetched row
       does — rowToStone always carries the row's uuid). Targeting legacy_id
       first made a legacy-less row UNWRITABLE: stoneToRow fills legacy_id with
       s.id, and for such a row s.id IS the uuid — so the filter compared the
       uuid against a NULL legacy_id column, matched nothing, and both CAS
       attempts reported "lost" forever (review 2026-07-27). */
    q = sb.from("stones").update(payload).eq("id", s.uuid);
  } else if (row.legacy_id) {
    q = sb.from("stones").update(payload).eq("legacy_id", row.legacy_id);
  } else {
    return false;
  }
  const { data, error } = await q.eq("updated_at", expectedUpdatedAt).select("id");
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/* ─── Merge-and-CAS save (the stale whole-row save, closed) ────────────────
   `upsertStone` writes the caller's ENTIRE snapshot, last-write-wins. For a
   stock screen that hydrated minutes ago that is a real inventory hazard:
   an edit to one visible field re-writes carats, availability and the
   production-card draw list from a stale copy, which can undo a committed
   close-out transfer while its ledger row survives — the same carats then sit
   in the source parcel AND in the quarantine bucket, and the move can never be
   legitimately redone.

   `saveStoneMerged` is the safe replacement for a screen that owns only part
   of a row: re-read the row, apply ONLY the fields the operator actually
   changed (planStoneMerge — pure, unit-tested), and write it CONDITIONALLY on
   the row not having moved since that read (updateStoneIfUnchanged). A lost
   CAS re-reads and retries against the newer row; a guarded money field edited
   on a stale base is REFUSED with nothing written, so the caller can tell the
   operator instead of silently picking a number. */
export type StoneMergeSaveOutcome =
  /** No live row existed (a genuine create) — written whole. */
  | "inserted"
  /** The operator's changed fields landed on top of the current row. */
  | "merged"
  /** Nothing actually changed — no write was made. */
  | "unchanged"
  /** A guarded field was edited against a base the row has moved off. */
  | "refused-stale"
  /** The row the caller was editing is no longer readable here (soft-deleted,
      or out of the current book scope) — nothing was written. */
  | "row-gone"
  /** Another writer kept winning the CAS — nothing was written. */
  | "lost-race";

export interface StoneMergeSaveResult {
  outcome: StoneMergeSaveOutcome;
  /** Which guarded fields were stale (only on "refused-stale"). */
  fields?: string[];
}

/* Bounded like parcelCas — a contention storm must not spin forever. */
const MERGE_SAVE_ATTEMPTS = 5;

export async function saveStoneMerged(
  prev: LegacyStone | null,
  next: LegacyStone,
  opts: StoneMergeOptions & {
    /** Map the freshly-read row into the SAME field space as `prev`/`next`
        before diffing (Parcels: restore the native status word, which the
        lossy `status` column can't hold). Without it, a field the screen
        never touched would look "changed" purely because the read and the
        write speak different vocabularies. */
    normalizeFresh?: (fresh: LegacyStone) => LegacyStone;
  } = {},
): Promise<StoneMergeSaveResult> {
  const legacyId = typeof next?.id === "string" ? next.id : "";
  /* No operator-facing id → there is no row to merge onto; upsertStone owns
     the uuid/skip handling for that shape. */
  if (!legacyId) {
    await upsertStone(next);
    return { outcome: "inserted" };
  }
  for (let attempt = 0; attempt < MERGE_SAVE_ATTEMPTS; attempt++) {
    const raw = await fetchStoneByLegacyId(legacyId);
    if (!raw) {
      /* No baseline = the caller is CREATING this row, and nothing readable
         exists to clobber — insert it. */
      if (!prev) {
        await upsertStone(next);
        return { outcome: "inserted" };
      }
      /* A baseline means the caller LOADED this row and is editing it, yet it
         is no longer readable: soft-deleted, or the book scope moved (the
         read is mode-scoped, the write is not — so a blind upsert here could
         overwrite a live simulation row from official mode with a stale
         official-mode snapshot). Write nothing and let the caller say so. */
      return { outcome: "row-gone" };
    }
    const fresh = opts.normalizeFresh ? opts.normalizeFresh(raw) : raw;
    const plan = planStoneMerge(prev ?? null, next, fresh, opts);
    if (plan.action === "skip") return { outcome: "unchanged" };
    if (plan.action === "refuse") return { outcome: "refused-stale", fields: plan.fields };
    const expected = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
    /* No CAS baseline (a schema/read without updated_at): the MERGED row is
       still strictly safer than the caller's stale snapshot — write it, and
       accept the same narrow residual race parcelCas documents. */
    if (!expected) {
      await upsertStone(plan.row);
      return { outcome: "merged" };
    }
    if (await updateStoneIfUnchanged(plan.row, expected)) return { outcome: "merged" };
    /* CAS lost — someone wrote between our read and our write. Loop: re-read
       the newer row and re-apply the same operator edit on top of it. */
  }
  return { outcome: "lost-race" };
}

/** Fetch one canonical stone by its legacy id (the operator-facing id), or
    null when no live row exists yet. Used by the override mirror so a price /
    status write can merge onto the real row instead of a stale seed — see
    stones-overrides.ts. Throws on a real read error (caller decides), but a
    simple "no such row" resolves to null (a brand-new stone). */
export async function fetchStoneByLegacyId(
  legacyId: string,
): Promise<LegacyStone | null> {
  /* Same dual-book read scope as every other stones read — this was the one
     unscoped read, so an official-mode override merge could read (and then
     rewrite) a red row's content (audit 2026-07-02). */
  let q = supabase()
    .from("stones")
    .select("*")
    .eq("legacy_id", legacyId)
    .is("deleted_at", null);
  q = withBlueScope(q, readOfficialMode());
  const { data, error } = await q.maybeSingle();
  if (error) throw error;
  return data ? rowToStone(data as StoneRow) : null;
}

export async function softDeleteStone(legacyId: string): Promise<void> {
  const { error } = await supabase()
    .from("stones")
    .update({ deleted_at: new Date().toISOString() })
    .eq("legacy_id", legacyId);
  if (error) throw error;
}

/** Soft-delete that REFUSES to pass on a zero-row update.
 *
 *  A PostgREST update matching nothing resolves without error — RLS hid the
 *  row, the legacy id never existed, another company owns it. For most callers
 *  that is harmless. For the void's stock tail it is not: "the mirror resolved"
 *  is the evidence it uses to mark a line finished and clear the document's
 *  stock claim, so a zero-row soft-delete let it report a stone removed
 *  server-side when the server never saw it. Throws instead, which the engine
 *  reads as a failed mirror and leaves the claim open.
 *
 *  Deliberately a separate function: the ordinary callers' tolerance of a
 *  no-op is correct for them and must not change. */
export async function softDeleteStoneStrict(legacyId: string): Promise<void> {
  const { data, error } = await supabase()
    .from("stones")
    .update({ deleted_at: new Date().toISOString() })
    .eq("legacy_id", legacyId)
    .select("legacy_id");
  if (error) throw error;
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error(
      `[stonesRepo] softDeleteStoneStrict: no row matched legacy_id ${legacyId} — nothing was soft-deleted`,
    );
  }
}

/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   the catch-up on self-hosted Realtime drops (so stock / findings / mountings
   lists keep updating instead of going stale until a reload), with a unique
   channel name per call so multiple subscribers never collide. */
export function subscribeToStones(onChange: () => void): () => void {
  const unsubTable = subscribeTable("stones", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
