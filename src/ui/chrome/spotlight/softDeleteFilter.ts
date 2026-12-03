/* ═══ Spotlight / @-picker — soft-delete filters (Team v3 · stage 8) ═══
 *
 * The Spotlight corpus + the Team @-picker must not offer records that have been
 * soft-deleted. Each store marks deletion its OWN way (read from the real shapes,
 * never guessed):
 *   · stones   — archive sentinel status code `VRT-PO` / DB enum `archived`
 *                (src/data/stones.ts `isArchivedStatus`; archiving is the soft-remove).
 *   · parcels  — `status === "ARCHIVED"` (src/data/parcels.ts rows).
 *   · contacts — `deleted_at` (mapped to `archived` / `deletedAt` in contactsRepo;
 *                a live fetch already excludes them, this is belt-and-braces for the
 *                seed path + realtime rows).
 *
 * One computation path: searchIndex.ts AND its unit test both call these — the
 * @-picker can never drift from what the test proves. Pure (no React). */

import { isArchivedStatus } from "@/data/stones";

/** A stone is indexable unless archived (the soft-remove sentinel). */
export function isIndexableStone(s: { sc?: string | null }): boolean {
  return !isArchivedStatus(s.sc);
}

/** A parcel is indexable unless its status is the ARCHIVED sentinel (case-insensitive). */
export function isIndexableParcel(p: { status?: string | null }): boolean {
  return String(p.status ?? "").toUpperCase() !== "ARCHIVED";
}

/** A contact is indexable unless soft-deleted. The live contactsRepo maps
    `deleted_at` → `archived: deleted_at !== null` + `deletedAt`; the seed rows carry
    neither, so they stay indexable. */
export function isIndexableContact(c: { archived?: boolean | null; deletedAt?: string | null; deleted_at?: string | null }): boolean {
  return !(c.archived === true || c.deletedAt != null || c.deleted_at != null);
}
