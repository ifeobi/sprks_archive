/* Catalog pieces repository — wires src/ui/jewels/Catalog.tsx to
   Supabase. Catalog pieces are designs (not tracked inventory units),
   so they live in their own table rather than `stones`.

   Schema: supabase/migrations/0021_catalog_pieces.sql.

   Pattern mirrors stonesRepo.ts: full CatalogPiece object stored in
   `data` jsonb, with a few hoisted columns (stage, archived) for
   fast filtering. Soft delete via deleted_at. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import { stampOnCreate } from "@/lib/mode/stampMode";
import type { CatalogPiece } from "@/data/catalog";

type CatalogPieceRow = {
  id: string;
  uuid: string;
  name: string;
  category: string;
  stage: string;
  archived: boolean;
  is_blue: boolean;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

function rowToPiece(row: CatalogPieceRow): CatalogPiece {
  /* `data` carries the full piece. Hoisted columns (stage, archived,
     name, category) are mirrored back from row in case `data` is
     missing or stale. Backend writes always include `data`. */
  const base = (row.data ?? {}) as Partial<CatalogPiece>;
  return {
    ...base,
    id: row.id,
    name: row.name,
    category: (row.category as CatalogPiece["category"]),
    stage: (row.stage as CatalogPiece["stage"]),
    archived: row.archived,
    /* Dual-book colour — surfaced so the operator UI (and the showcase publish
       guard) can tell an official piece from a red/unofficial one. The public
       projection only ever serves blue pieces. */
    isBlue: row.is_blue,
    createdAt: base.createdAt ?? row.created_at,
    updatedAt: base.updatedAt ?? row.updated_at,
    /* These are REQUIRED on CatalogPiece, so every consumer reads them raw
       (`piece.brands.slice`, `piece.tags.some`, the History tab's
       `stageHistory.length`). `data` is an untyped jsonb blob that defaults
       to '{}' and is written by several producers, so a piece can arrive
       without them — that blanks the whole Catalog, not one row. Default at
       the read boundary so the shape the type promises always holds. */
    brands: Array.isArray(base.brands) ? base.brands : [],
    stories: Array.isArray(base.stories) ? base.stories : [],
    collections: Array.isArray(base.collections) ? base.collections : [],
    tags: Array.isArray(base.tags) ? base.tags : [],
    stageHistory: Array.isArray(base.stageHistory) ? base.stageHistory : [],
    designTicketIds: Array.isArray(base.designTicketIds) ? base.designTicketIds : [],
    source: {
      ...(base.source ?? {}),
      references: Array.isArray(base.source?.references) ? base.source.references : [],
    },
  } as CatalogPiece;
}

function pieceToRow(p: CatalogPiece): Record<string, unknown> {
  /* is_blue is a column (stamped on create, preserved on edit) — keep it out of
     the `data` blob so the two can't drift. */
  const { isBlue: _isBlue, ...dataForBlob } = p;
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    stage: p.stage,
    archived: !!p.archived,
    data: dataForBlob,
  };
}

export async function fetchCatalogPieces(): Promise<CatalogPiece[]> {
  /* Dual-book read scope: official → blue rows only; red → everything.
     Paged to drain past PostgREST's ~1000-row cap (silent truncation otherwise);
     secondary order by id for stable page boundaries. */
  const PAGE = 1000;
  const official = readOfficialMode();
  const out: CatalogPiece[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase().from("catalog_pieces").select("*").is("deleted_at", null);
    q = withBlueScope(q, official);
    const { data, error } = await q
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    for (const r of rows) out.push(rowToPiece(r as CatalogPieceRow));
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function upsertCatalogPiece(p: CatalogPiece): Promise<void> {
  const row = pieceToRow(p);
  const sb = supabase();
  /* Dual-book colour set at birth, preserved on edit. */
  let exists = false;
  if (row.id) {
    const { data } = await sb
      .from("catalog_pieces")
      .select("id")
      .eq("id", row.id)
      .maybeSingle();
    exists = !!data;
  }
  const { error } = await sb
    .from("catalog_pieces")
    .upsert(stampOnCreate(row, exists, readOfficialMode()), { onConflict: "id" });
  if (error) throw error;
}

export async function softDeleteCatalogPiece(id: string): Promise<void> {
  const { error } = await supabase()
    .from("catalog_pieces")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function restoreCatalogPiece(id: string): Promise<void> {
  const { error } = await supabase()
    .from("catalog_pieces")
    .update({ deleted_at: null })
    .eq("id", id);
  if (error) throw error;
}

/* Realtime listener. Channel name suffixed with a random token so
   the hook can be called multiple times on the same page without
   Supabase rejecting duplicate-name subscriptions. */
/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   on self-hosted Realtime drops, unique channel name per call. */
export function subscribeToCatalogPieces(onChange: () => void): () => void {
  const unsubTable = subscribeTable("catalog_pieces", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
