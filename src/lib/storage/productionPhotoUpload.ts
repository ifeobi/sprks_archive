/* ═══ Production card photo upload — Supabase Storage ═══

   Bucket: production-photos. Created by
   supabase/migrations/0095_production_photos_storage.sql.
   Path layout: <entity>/<cardId>/<safe-original-filename>

   HONEST-ERROR DIVERGENCE from documentFileUpload.ts: when Supabase is
   NOT configured this helper THROWS instead of returning a mock blob.
   The Production "+ Upload" button was a placebo toast for weeks
   (brief production-make-it-work §5) — a silent mock would just be the
   same lie with extra steps. The UI surfaces the thrown message as an
   error toast so the operator knows nothing was stored. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";

const BUCKET = "production-photos";

export type ProductionPhoto = {
  /** Bucket-relative storage path — used to request signed URLs. */
  path: string;
  /** Original filename for display. */
  fileName: string;
  /** MIME type — drives preview rendering (image thumb vs file row). */
  mime: string;
  /** Bytes for the size badge. */
  sizeBytes: number;
  /** ISO timestamp. */
  uploadedAt: string;
  /** Display name of the signed-in operator who dropped it. */
  uploadedBy?: string;
};

export type ProductionPhotoUploadOpts = {
  entity: "br" | "oj" | "gd";
  cardId: string;
  uploadedBy?: string;
};

function safeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

/** Upload a single file to the production-photos bucket. Returns the
 *  metadata blob to push into the card's `photos` array (persisted in
 *  production_cards.data via the normal card upsert). Throws with a
 *  plain-language message when storage is unavailable. */
export async function uploadProductionPhoto(
  file: File,
  opts: ProductionPhotoUploadOpts,
): Promise<ProductionPhoto> {
  if (!supabaseConfigured()) {
    throw new Error(
      "Photo storage isn't configured on this environment — nothing was uploaded.",
    );
  }
  /* Unique object key per upload. With a name-only path + upsert:true, two
     different files that share a name on the same card (image.png, IMG_0001.jpg
     after a phone counter reset) would silently overwrite each other's bytes.
     The timestamp+token segment guarantees a fresh key; the original name is
     kept in metadata (fileName) for display. */
  const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `${opts.entity}/${opts.cardId}/${stamp}-${safeName(file.name)}`;
  const sb = supabase();
  const { error } = await sb.storage.from(BUCKET).upload(path, file, {
    upsert: true,
    contentType: file.type || undefined,
  });
  if (error) {
    throw new Error(`Photo upload failed: ${error.message}`);
  }
  return {
    path,
    fileName: file.name,
    mime: file.type || "application/octet-stream",
    sizeBytes: file.size,
    uploadedAt: new Date().toISOString(),
    uploadedBy: opts.uploadedBy,
  };
}

/** Fetch a signed URL for an uploaded photo (private bucket). */
export async function getProductionPhotoUrl(
  path: string,
  ttlSeconds = 3600,
): Promise<string | null> {
  if (!supabaseConfigured()) return null;
  const sb = supabase();
  const { data, error } = await sb.storage
    .from(BUCKET)
    .createSignedUrl(path, ttlSeconds);
  if (error) return null;
  return data.signedUrl;
}

/** Remove a photo from storage. Caller removes it from the card's
 *  `photos` array afterwards. */
export async function removeProductionPhoto(path: string): Promise<void> {
  if (!supabaseConfigured()) return;
  const sb = supabase();
  const { error } = await sb.storage.from(BUCKET).remove([path]);
  if (error) {
    throw new Error(`Remove failed: ${error.message}`);
  }
}
