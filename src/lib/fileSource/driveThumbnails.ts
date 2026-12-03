/* Shared constants for the Drive thumbnail cache.
 *
 * Safe to import from BOTH the browser (driveFilesRepo) and the server (the
 * indexer + the byte route): pure constants/helpers, no runtime deps, no
 * client- or server-only imports. Keeps the bucket name + object-path shape in
 * ONE place so the indexer (writer), the storage RLS policy (join target), and
 * the browser (signed-URL reader) can never drift apart.
 */

/** The private Supabase Storage bucket the indexer caches thumbnails into.
 *  Read is entity-scoped by the storage.objects RLS policy in migration
 *  20260624000200; writes are service-role-only (the indexer). */
export const DRIVE_THUMBNAILS_BUCKET = "drive-thumbnails";

/** Hard ceiling on bytes the "Open in SPRKS" byte route will stream. The picker
 *  hides/disables in-app open for an indexed file larger than this (it would only
 *  413) and falls back to the Drive link; the route enforces the same cap on the
 *  real stream. Kept here so client + server can't drift. Matches ModelViewer's
 *  in-browser tessellation cap. */
export const DRIVE_PREVIEW_MAX_BYTES = 64 * 1024 * 1024;

/** Deterministic object path for a file's cached thumbnail. The indexer writes
 *  here AND stamps drive_files.thumbnail_path with the SAME value; the storage
 *  RLS policy joins storage.objects.name → drive_files.thumbnail_path. Drive ids
 *  are URL-safe ([A-Za-z0-9_-]) and connection ids are slug-safe, so the path
 *  never needs escaping. The ".jpg" suffix is nominal — the stored bytes are
 *  whatever image Drive returned, and browsers sniff the real type for <img>. */
export function thumbnailObjectPath(connectionId: string, sourceFileId: string): string {
  return `${connectionId}/${sourceFileId}.jpg`;
}
