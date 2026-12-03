/* ═══ Outbound attachment upload — Supabase Storage ═══

   Bridges the Inbox composer to the worker's send adapters.

   The composer stages attachments as data-URIs embedded on the message row
   (embed-on-message, locked 2026-05-18) — that's what renders in the SPRKS
   thread and survives reload. But the worker's WhatsApp + email send adapters
   only transmit an attachment that carries a `storagePath` into the
   `email-attachments` Storage bucket; anything else is logged
   "attachment without storagePath — skipped". So before this helper existed,
   a reply with a photo / PDF delivered the TEXT to the client but never the
   files.

   This uploads each staged attachment's bytes to the SAME bucket the worker
   downloads from (`email-attachments` — one home for inbound + outbound media,
   every channel) and returns the exact shape both adapters already consume:
   `{ storagePath, filename, mimeType, sizeBytes }` (StoredAttachment in
   sprks-worker channels/{whatsapp,email}/adapter.ts).

   The data-URI stays on the visible message row untouched — this only produces
   the delivery copy that rides `pending_messages.attachments`.

   Path layout (mirrors the worker's inbound convention
   `<conv>/<msg>/<file>`):
     <conversationLegacyId>/outbound/<stamp>-<safe-filename>

   Bucket RLS (migration 0048) grants authenticated INSERT, so this runs from
   the browser client exactly like productionPhotoUpload / documentFileUpload —
   no service-role, no new server route. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import type { Attachment } from "@/data/conversations";

const BUCKET = "email-attachments";

/** The delivery shape both worker send adapters read from
 *  `pending_messages.attachments`. Mirrors StoredAttachment in the worker. */
export interface OutboundStoredAttachment {
  storagePath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

function safeName(name: string): string {
  return (name || "attachment").replace(/[^a-zA-Z0-9._-]/g, "_");
}

/** Decode a data-URI (or fetch a blob:/http(s) URL) into bytes. Returns null
 *  for an unusable url so the caller can fail honestly rather than upload an
 *  empty file. `fetch` handles data:, blob:, and http(s): uniformly in the
 *  browser. */
async function urlToBlob(url: string): Promise<Blob | null> {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok && /^https?:/i.test(url)) return null;
    const blob = await res.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

/** Upload every staged attachment that carries inline bytes (a data-URI) to
 *  the `email-attachments` bucket and return the StoredAttachment[] the worker
 *  consumes. Attachments that ALREADY carry a `storagePath` (forwarded inbound
 *  media, or a re-send of an already-uploaded set) pass through untouched.
 *
 *  THROWS on a genuine failure (storage unconfigured, unreadable file, upload
 *  error) so the caller surfaces an honest "not sent" instead of silently
 *  delivering text without the files. */
export async function uploadOutboundAttachments(
  attachments: Attachment[],
  conversationId: string,
): Promise<OutboundStoredAttachment[]> {
  if (!attachments || attachments.length === 0) return [];
  if (!supabaseConfigured()) {
    throw new Error(
      "Attachment storage isn't configured on this environment — the files can't be delivered.",
    );
  }
  const sb = supabase();
  const convSeg = safeName(conversationId || "conv");
  const out: OutboundStoredAttachment[] = [];

  for (const att of attachments) {
    // Already a stored path (forwarded inbound media / re-send) — pass through.
    const existing = (att as { storagePath?: string }).storagePath;
    if (typeof existing === "string" && existing.trim()) {
      out.push({
        storagePath: existing.trim(),
        filename: att.fileName || "attachment",
        mimeType: att.mimeType || "application/octet-stream",
        sizeBytes: att.sizeBytes ?? 0,
      });
      continue;
    }

    const blob = await urlToBlob(att.url);
    if (!blob) {
      throw new Error(
        `Couldn't read "${att.fileName || "attachment"}" to send — nothing was delivered.`,
      );
    }
    const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const path = `${convSeg}/outbound/${stamp}-${safeName(att.fileName)}`;
    const contentType = att.mimeType || blob.type || "application/octet-stream";
    const { error } = await sb.storage.from(BUCKET).upload(path, blob, {
      upsert: true,
      contentType,
    });
    if (error) {
      throw new Error(`Attachment upload failed: ${error.message}`);
    }
    out.push({
      storagePath: path,
      filename: att.fileName || "attachment",
      mimeType: contentType,
      sizeBytes: att.sizeBytes ?? blob.size ?? 0,
    });
  }
  return out;
}
