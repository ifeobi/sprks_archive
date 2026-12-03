/* Carats Parcels ↔ stones-table status round-trip (pure, unit-testable).

   Parcels key their UI off a NATIVE status vocabulary — ACTIVE / WORK /
   ON MEMO / ALLOCATED / BLOCKED / SOLD / ARCHIVED, plus the lifecycle
   terminals SPLIT / MERGED — which the shared `stones` table can't hold
   verbatim: `stoneToRow` normalises it into the strict CHECK enum
   (avl-ins / memo-out / sold / archived …) and `rowToStone` overwrites the
   object's top-level `status` with that enum on read.

   So the precise word would be lost on every reload — a SOLD or ARCHIVED
   parcel rounding back to "available" and re-appearing in the active list /
   slipping past the terminal-status sell guards. The fix mirrors the
   documentsRepo convention: `stoneToRow` preserves the raw value under
   `data.uiStatus`, and this module reads it back on hydrate. The reverse-map
   of the lossy column is a fallback only for legacy rows written before the
   uiStatus round-trip existed. */

import type { LegacyStone } from "@/lib/supabase/stonesRepo";

/* The full parcel status surface (the ParcelStatus union in
   @/data/status/parcels plus the two lifecycle terminals SPLIT / MERGED that
   the screen's hide-filter keys off but the tone table doesn't carry). */
const PARCEL_STATUSES = new Set<string>([
  "ACTIVE",
  "WORK",
  "ON MEMO",
  "ON PF", // parcel staged on a Pro Forma (parcelOutStatus → "ON PF")
  "ALLOCATED",
  "BLOCKED",
  "SOLD",
  "ARCHIVED",
  "SPLIT",
  "MERGED",
]);

/* Lossy reverse of normaliseStoneStatus, used ONLY when a row predates the
   data.uiStatus round-trip (no native value preserved). It cannot recover the
   pairs that share a bucket — reserved covers ALLOCATED + BLOCKED, archived
   covers ARCHIVED + SPLIT + MERGED — so it returns the most common member.
   Every NEW write carries uiStatus, so this degraded path only ever touches
   pre-fix rows. */
const STONE_ENUM_TO_PARCEL: Record<string, string> = {
  "avl-ins": "ACTIVE",
  "avl-dl": "ACTIVE",
  "sold": "SOLD",
  "memo-out": "ON MEMO",
  "consignment-out": "ON MEMO",
  "wo-out": "WORK",
  "lab-out": "WORK",
  "reserved": "ALLOCATED",
  "written-off": "ARCHIVED",
  "archived": "ARCHIVED",
};

/* The toRow mapper handed to useStoneMirror. Passes the parcel's REAL native
   status (never `sc` — parcels have none; the old effect's `sc ?? "AVL-INS"`
   was what flipped SOLD/ARCHIVED parcels to available). stoneToRow normalises
   it for the queryable column AND stamps it verbatim into data.uiStatus. */
export function parcelToRow<
  T extends { id: string; status: string; synthetic?: boolean; entity?: string },
>(p: T): LegacyStone {
  return {
    ...p,
    kind: p.synthetic ? "parcel-lab" : "parcel-natural",
    /* Persist the parcel's OWN entity (OJ parcels stamp "oj"); coalesce a
       missing entity to "br" so legacy un-stamped rows keep their scope.
       Without this an OJ parcel would silently persist as a BR row. */
    entity: p.entity ?? "br",
    status: p.status,
  };
}

/* ── What the Parcels screen may and may not author on a save ──────────────
   The screen mirrors its whole in-memory row back to `stones` on every edit.
   A parcel is a SHARED POOL, though — the reservation layer, the close-out
   transaction and other operators all write the same row — so a whole-row
   save from a screen that hydrated minutes ago can undo their work. These two
   lists are the policy handed to stonesRepo.saveStoneMerged: */

/** Money fields the screen MAY edit (split / sort / correction all write
    them), but only against a base the database still holds. If the live row
    has moved off the value the edit was derived from, the save is refused
    rather than guessed — the operator's number was computed from the old
    balance, and writing it would erase whatever landed in between. */
export const PARCEL_INVENTORY_GUARD_FIELDS = ["ct", "avail"] as const;

/** Fields the Parcels screen must NEVER author — always taken from the live
    row. `prodCardDraws` is written only by the production reservation layer
    (reserve / free / consume) and by `closeout_move_parcel_draw`, which
    REMOVES a draw as it moves the melee into the quarantine bucket. A stale
    copy of this array is exactly what resurrects a draw the database already
    settled: the bucket keeps the credit, the ledger says already-applied, and
    the same carats end up counted twice with no legitimate way to redo the
    move. The screen has no UI for it, so it has nothing to lose here.
    `prodCardConsumptions` joins it for the same reason (2026-07-29): the
    atelier completion RPC reads that array as its proof that THIS card holds
    the melee, so a stale whole-blob save from this screen would erase the
    database guard's own evidence and strand the card. */
export const PARCEL_SERVER_OWNED_FIELDS = ["prodCardDraws", "prodCardConsumptions"] as const;

/* Recover a parcel's native display status from a hydrated stone row. Prefers
   the verbatim value preserved in data.uiStatus (present on every row written
   since the round-trip landed); falls back to reverse-mapping the lossy status
   column for legacy rows; defaults to ACTIVE for an unknown / missing value
   rather than dropping the parcel. */
export function parcelStatusFromStone(row: {
  uiStatus?: unknown;
  status?: unknown;
}): string {
  const native =
    typeof row.uiStatus === "string" ? row.uiStatus.trim().toUpperCase() : "";
  if (native && PARCEL_STATUSES.has(native)) return native;
  const col = typeof row.status === "string" ? row.status.trim().toLowerCase() : "";
  return STONE_ENUM_TO_PARCEL[col] ?? "ACTIVE";
}
