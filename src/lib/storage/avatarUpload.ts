/* ═══ Team avatar upload — Supabase Storage (shared, team-wide) ═══

   Bucket: avatars (PUBLIC). Table: user_avatars (user_id -> public URL).
   Both created by supabase/migrations/0106_user_avatars.sql.

   This is the shared backing for src/data/avatar-photos.ts. A photo set
   here shows to the whole team on any device — the localStorage map in
   avatar-photos.ts is just an instant-paint cache mirrored from this.

   GRACEFUL DEGRADE (not honest-throw): unlike productionPhotoUpload, an
   avatar that can't reach storage must NOT break the UI — it silently
   falls back to the per-browser localStorage value. So every function
   returns null / {} / void on failure rather than throwing. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";

const BUCKET = "avatars";
const TABLE = "user_avatars";

function safeName(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, "_");
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  // Browsers resolve a data: URL through fetch() — the simplest robust
  // base64 -> Blob path, no manual atob/Uint8Array juggling.
  const res = await fetch(dataUrl);
  return res.blob();
}

/** Upload a teammate's photo (a 256x256 JPEG data URL) to the avatars
 *  bucket and record its public URL in user_avatars. Returns the stable,
 *  cache-busted public URL to store, or null when storage is unreachable
 *  (caller keeps the local data URL). */
export async function uploadAvatar(
  userId: string,
  dataUrl: string,
  /** Returns true once a newer set/remove for this id has superseded this
   *  write — checked before each server step so a stale upload can't make the
   *  bucket/table the source of truth after the user already changed it. */
  isStale?: () => boolean,
): Promise<string | null> {
  if (!supabaseConfigured()) return null;
  try {
    if (isStale?.()) return null;
    const blob = await dataUrlToBlob(dataUrl);
    if (isStale?.()) return null;
    const path = `${safeName(userId)}.jpg`;
    const sb = supabase();
    const { error: upErr } = await sb.storage.from(BUCKET).upload(path, blob, {
      upsert: true,
      contentType: "image/jpeg",
    });
    if (upErr) {
      console.warn("[avatars] bucket upload failed:", upErr.message);
      return null;
    }
    // Superseded after the bytes landed — don't let this write become the
    // shared truth in the table (the newer write owns it).
    if (isStale?.()) return null;
    const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
    // ?v= busts the CDN/browser cache when a photo is replaced at the same path.
    const url = `${data.publicUrl}?v=${Date.now()}`;
    const { error: rowErr } = await sb
      .from(TABLE)
      .upsert(
        { user_id: userId, photo_url: url, updated_at: new Date().toISOString() },
        { onConflict: "user_id" },
      );
    if (rowErr) {
      console.warn("[avatars] table upsert failed:", rowErr.message);
      return null;
    }
    return url;
  } catch (e) {
    console.warn("[avatars] upload error:", e);
    return null;
  }
}

/** Remove a teammate's photo from the bucket + the table. Best-effort, and
 *  skipped if a newer set has superseded the removal. */
export async function removeAvatar(
  userId: string,
  isStale?: () => boolean,
): Promise<void> {
  if (!supabaseConfigured()) return;
  try {
    if (isStale?.()) return;
    const sb = supabase();
    await sb.storage.from(BUCKET).remove([`${safeName(userId)}.jpg`]);
    if (isStale?.()) return;
    await sb.from(TABLE).delete().eq("user_id", userId);
  } catch (e) {
    console.warn("[avatars] remove error:", e);
  }
}

/** Fetch every teammate's photo URL. The shared source of truth read once
 *  at startup to seed the local cache. Returns the map on success (which may
 *  be an empty {} for a genuinely empty table) or `null` when the fetch
 *  FAILED (network/RLS/schema) — the caller must NOT treat a failure as
 *  "the table is empty" and prune the local cache. */
export async function fetchAllAvatars(): Promise<Record<string, string> | null> {
  if (!supabaseConfigured()) return null;
  try {
    const sb = supabase();
    const { data, error } = await sb.from(TABLE).select("user_id, photo_url");
    if (error || !data) return null;
    const map: Record<string, string> = {};
    for (const row of data as { user_id: string; photo_url: string }[]) {
      if (row.user_id && row.photo_url) map[row.user_id] = row.photo_url;
    }
    return map;
  } catch {
    return null;
  }
}
