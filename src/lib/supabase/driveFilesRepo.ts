"use client";

/* Read-only repo over public.drive_files — the browsable mirror of a connected
   file source (Google Drive today). The browser NEVER calls Google: it reads
   these indexed rows. Writes are service-role-only (the indexer), so this repo
   has NO upsert/insert/delete — an RLS no-op would silently fail anyway.

   Entity scope is enforced by Postgres RLS (policy drive_files_read_scoped:
   `entity = any(current_user_entities())`), so we do NOT filter by entity here —
   the caller only ever sees rows its entity may read. A fetch returning [] can
   therefore mean "empty" OR "RLS-blinded" — which is why every fetch degrades to
   `{ entries, available }` instead of throwing, and the picker uses the
   connection's non-secret `fileCount` mirror to tell an honest "indexed but not
   visible to your entity" apart from a genuinely empty folder.

   Navigation is by `parent_source_id` (stable across rename/move — never the
   path). The connected-root folder id is NOT itself a row (the indexer walks
   FROM it) and lives in service-role-only credentials, so we derive it from the
   indexed folder set: the parent that no indexed folder claims as its own id is
   the root. See resolveDriveRoot. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import { DRIVE_THUMBNAILS_BUCKET } from "@/lib/fileSource/driveThumbnails";

/* One indexed file/folder, browser-facing (camelCase). Mirrors the columns of
   public.drive_files we actually browse on. */
export interface DriveFile {
  /** "<connectionId>:<sourceFileId>" — the table primary key. */
  id: string;
  connectionId: string;
  /** Source-native stable id (Drive fileId). Survives rename + move. */
  sourceFileId: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  /** Parent folder's source id; null at the connected root. */
  parentSourceId: string | null;
  /** Human path within the connected root, for display only — never persisted. */
  path: string | null;
  sizeBytes: number | null;
  modifiedAt: string | null;
  /** Path in the Supabase thumbnails bucket; null until a future thumbnail pass. */
  thumbnailPath: string | null;
  /** Owning entity short code (oj/br/gd), stamped by the indexer. */
  entity: string;
}

/* A PERSISTED pick. Identity is { connectionId, sourceFileId } ONLY — stable
   across rename/move. name/mimeType/path/sizeBytes are a display cache so a
   picked-files list renders without a re-fetch; they are re-resolvable from
   drive_files by id and may legitimately go stale (a Drive rename), which is
   why they never participate in identity. */
export interface DriveFileRef {
  connectionId: string;
  sourceFileId: string;
  /** Display cache (re-resolvable) — last-known name. */
  name: string;
  /** Display cache — last-known mime type (drives the type icon). */
  mimeType: string;
  /** Display cache — last-known path within the connected root. */
  path?: string;
  /** Display cache — last-known size in bytes. */
  sizeBytes?: number;
  /** ISO time the file was picked onto the record. */
  pickedAt: string;
  /** Operator who picked it (display name). */
  pickedBy?: string;
}

/** The table primary-key form of a ref/file — "<connectionId>:<sourceFileId>". */
export function driveRefId(r: { connectionId: string; sourceFileId: string }): string {
  return `${r.connectionId}:${r.sourceFileId}`;
}

/** True when two refs point at the same source file (identity only). */
export function sameDriveRef(
  a: { connectionId: string; sourceFileId: string },
  b: { connectionId: string; sourceFileId: string },
): boolean {
  return a.connectionId === b.connectionId && a.sourceFileId === b.sourceFileId;
}

/** Build a persisted ref from a browsed file. */
export function fileToRef(f: DriveFile, pickedBy?: string): DriveFileRef {
  return {
    connectionId: f.connectionId,
    sourceFileId: f.sourceFileId,
    name: f.name,
    mimeType: f.mimeType,
    path: f.path ?? undefined,
    sizeBytes: f.sizeBytes ?? undefined,
    pickedAt: new Date().toISOString(),
    pickedBy,
  };
}

const SELECT =
  "id,connection_id,source_file_id,name,mime_type,is_folder,parent_source_id,path,size_bytes,modified_at,thumbnail_path,entity";

interface DriveFileRow {
  id: string;
  connection_id: string;
  source_file_id: string;
  name: string;
  mime_type: string;
  is_folder: boolean;
  parent_source_id: string | null;
  path: string | null;
  size_bytes: number | null;
  modified_at: string | null;
  thumbnail_path: string | null;
  entity: string;
}

function rowToDriveFile(r: DriveFileRow): DriveFile {
  return {
    id: r.id,
    connectionId: r.connection_id,
    sourceFileId: r.source_file_id,
    name: r.name,
    mimeType: r.mime_type,
    isFolder: Boolean(r.is_folder),
    parentSourceId: r.parent_source_id,
    path: r.path,
    sizeBytes: typeof r.size_bytes === "number" ? r.size_bytes : null,
    modifiedAt: r.modified_at,
    thumbnailPath: r.thumbnail_path,
    entity: r.entity,
  };
}

/* Folders first, then case-insensitive name — the natural file-browser order.
   Done client-side so it's stable regardless of Postgres collation. */
function sortEntries(a: DriveFile, b: DriveFile): number {
  if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
}

export interface DriveFetch {
  entries: DriveFile[];
  /** False when Supabase is unconfigured or the query errored — lets the UI show
      an honest "couldn't load" rather than a misleading empty folder. */
  available: boolean;
}

/** Direct children of a folder. Pass rootParentId (from resolveDriveRoot) for the
    top level — null means the root is indexed with a null parent. */
export async function fetchDriveChildren(
  connectionId: string,
  parentSourceId: string | null,
): Promise<DriveFetch> {
  if (!supabaseConfigured()) return { entries: [], available: false };
  try {
    let q = supabase().from("drive_files").select(SELECT).eq("connection_id", connectionId);
    q = parentSourceId === null ? q.is("parent_source_id", null) : q.eq("parent_source_id", parentSourceId);
    const { data, error } = await q.limit(2000);
    if (error) return { entries: [], available: false };
    const entries = ((data ?? []) as unknown as DriveFileRow[]).map(rowToDriveFile).sort(sortEntries);
    return { entries, available: true };
  } catch {
    return { entries: [], available: false };
  }
}

export interface DriveFoldersFetch {
  folders: DriveFile[];
  available: boolean;
}

/** Every folder under a connection, paginated past the 1000-row PostgREST cap.
    Small for real connections (~338 for the Atelier) — powers root discovery and
    the breadcrumb trail. */
export async function fetchDriveFolders(connectionId: string): Promise<DriveFoldersFetch> {
  if (!supabaseConfigured()) return { folders: [], available: false };
  const PAGE = 1000;
  const out: DriveFile[] = [];
  try {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase()
        .from("drive_files")
        .select(SELECT)
        .eq("connection_id", connectionId)
        .eq("is_folder", true)
        .order("source_file_id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return { folders: [], available: false };
      const rows = ((data ?? []) as unknown as DriveFileRow[]).map(rowToDriveFile);
      out.push(...rows);
      if (rows.length < PAGE) break;
      if (out.length > 20000) break; // safety backstop on a pathological tree
    }
    return { folders: out, available: true };
  } catch {
    return { folders: [], available: false };
  }
}

export interface DriveRoot {
  /** The connected-root folder's source id — the parent shared by every
      top-level entry. null when the root is indexed with a null parent. */
  rootParentId: string | null;
  /** Every folder under the connection (for breadcrumbs + name lookup). */
  folders: DriveFile[];
  available: boolean;
}

/* Find the top-level parent without the service-role rootFolderId.

   The indexer walks FROM the connected root, so the root itself is never a row;
   every top-level entry carries parent_source_id = <root id>. Therefore the root
   id is the parent that no indexed FOLDER claims as its own source id — the
   "external" parent. With folders present we take the most common external
   parent (robust even if a truncated index left a stray orphan). With NO folders
   (a flat connection) we read one file's parent directly. */
export async function resolveDriveRoot(connectionId: string): Promise<DriveRoot> {
  const { folders, available } = await fetchDriveFolders(connectionId);
  if (!available) return { rootParentId: null, folders: [], available: false };

  if (folders.length > 0) {
    const folderIds = new Set(folders.map((f) => f.sourceFileId));
    const counts = new Map<string | null, number>();
    for (const f of folders) {
      const p = f.parentSourceId;
      if (p === null || !folderIds.has(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    let best: string | null = null;
    let bestN = -1;
    for (const [p, n] of counts) {
      if (n > bestN) {
        best = p;
        bestN = n;
      }
    }
    return { rootParentId: best, folders, available: true };
  }

  // Flat connection — no folders to drill into; derive root from any one file.
  if (!supabaseConfigured()) return { rootParentId: null, folders: [], available: false };
  try {
    const { data, error } = await supabase()
      .from("drive_files")
      .select("parent_source_id")
      .eq("connection_id", connectionId)
      .limit(1);
    if (error) return { rootParentId: null, folders: [], available: true };
    const p = (data?.[0]?.parent_source_id ?? null) as string | null;
    return { rootParentId: p, folders: [], available: true };
  } catch {
    return { rootParentId: null, folders: [], available: true };
  }
}

/** Name search across a whole connection (RLS-scoped). Capped — the picker shows
    a "refine your search" hint when the cap is hit. */
export async function searchDriveFiles(connectionId: string, query: string): Promise<DriveFetch> {
  const q = query.trim();
  if (!supabaseConfigured()) return { entries: [], available: false };
  if (q.length === 0) return { entries: [], available: true };
  try {
    const { data, error } = await supabase()
      .from("drive_files")
      .select(SELECT)
      .eq("connection_id", connectionId)
      .ilike("name", `%${q}%`)
      .limit(200);
    if (error) return { entries: [], available: false };
    const entries = ((data ?? []) as unknown as DriveFileRow[]).map(rowToDriveFile).sort(sortEntries);
    return { entries, available: true };
  } catch {
    return { entries: [], available: false };
  }
}

/** Realtime — re-index writes for this connection bump the caller so an open
    browser reflects a re-scan without a reload. */
export function subscribeToDriveFiles(connectionId: string, onChange: () => void): () => void {
  return resilientSubscribe({
    name: `drive_files:${connectionId}`,
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "drive_files", filter: `connection_id=eq.${connectionId}` },
        () => onChange(),
      ),
    onReconnect: () => onChange(),
  });
}

/* ─── Thumbnails ─── The bucket is PRIVATE; the browser mints short-lived signed
   URLs for ONLY the thumbnails whose drive_files row is in its entity scope (the
   storage RLS policy in migration 20260624000200 enforces exactly that — the same
   wall as the row read). We batch-sign the VISIBLE list in one request, so a
   folder of images costs one round-trip, and a thumbnail outside the operator's
   scope simply can't be signed. */

const THUMBNAIL_URL_TTL = 60 * 60 * 2; // 2h — covers a long working session so an
// already-open picker/card list doesn't 403 its thumbnails mid-use; still a short-
// lived bearer URL on a private, entity-scoped bucket.

/** Batch-mint signed URLs for a set of thumbnail object paths. Returns a map of
    path → signed URL for the ones that resolved; a path that errors (out of scope,
    missing object) is simply absent, so the caller falls back to a type icon —
    never a broken image. De-dupes input; chunks past Supabase's batch ceiling. */
export async function signThumbnailUrls(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!supabaseConfigured()) return out;
  const unique = Array.from(new Set(paths.filter((p) => typeof p === "string" && p.length > 0)));
  if (unique.length === 0) return out;
  const CHUNK = 100;
  try {
    for (let i = 0; i < unique.length; i += CHUNK) {
      const batch = unique.slice(i, i + CHUNK);
      const { data, error } = await supabase()
        .storage.from(DRIVE_THUMBNAILS_BUCKET)
        .createSignedUrls(batch, THUMBNAIL_URL_TTL);
      if (error || !data) continue;
      for (const entry of data) {
        // Supabase returns { path, signedUrl, error } per item — keep only the
        // ones that signed (an out-of-scope/missing object carries an error).
        if (entry && !entry.error && entry.signedUrl && entry.path) {
          out.set(entry.path, entry.signedUrl);
        }
      }
    }
  } catch {
    /* network/SDK error → return whatever signed; missing ones fall back to icon */
  }
  return out;
}

/* ─── Self-healing picks ─── A persisted pick is identified by {connectionId,
   sourceFileId} only; its stored name/path are a display cache that can go stale
   (a Drive rename) or dangle (the file was deleted / moved out of the connected
   folder on re-index). On load a host re-resolves each ref against drive_files by
   id, so the card shows the CURRENT name — or an honest "no longer in Drive" flag
   instead of a dead link. */

export type DriveRefResolution =
  /** Found — `file` carries the CURRENT name/path/thumbnail (use over the cache). */
  | { status: "ok"; file: DriveFile }
  /** The query succeeded but this id is absent from the operator's drive_files
   *  view — deleted on Drive, or moved out of the connected folder / their scope. */
  | { status: "missing" }
  /** Supabase unconfigured or the lookup errored — show the cached name, NO
   *  "removed" flag (a transient blip must not masquerade as a deleted file). */
  | { status: "unavailable" };

/** Re-resolve persisted picks against the live index, keyed by `driveRefId`.
    One query (`id in (...)`), RLS-scoped like every other read. */
export async function resolveDriveRefs(
  refs: { connectionId: string; sourceFileId: string }[],
): Promise<Map<string, DriveRefResolution>> {
  const result = new Map<string, DriveRefResolution>();
  const ids = Array.from(new Set(refs.map(driveRefId)));
  if (ids.length === 0) return result;
  if (!supabaseConfigured()) {
    for (const id of ids) result.set(id, { status: "unavailable" });
    return result;
  }
  try {
    const { data, error } = await supabase().from("drive_files").select(SELECT).in("id", ids);
    if (error) {
      for (const id of ids) result.set(id, { status: "unavailable" });
      return result;
    }
    const found = new Map<string, DriveFile>();
    for (const r of ((data ?? []) as unknown as DriveFileRow[]).map(rowToDriveFile)) {
      found.set(r.id, r);
    }
    for (const id of ids) {
      const file = found.get(id);
      result.set(id, file ? { status: "ok", file } : { status: "missing" });
    }
  } catch {
    for (const id of ids) result.set(id, { status: "unavailable" });
  }
  return result;
}
