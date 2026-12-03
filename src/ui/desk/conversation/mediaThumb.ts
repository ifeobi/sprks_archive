/* mediaThumb — thumb-first source + aspect reservation for inbox media.
 *
 * The worker stamps a ~480px webp thumbnail path + the original pixel
 * dimensions onto an inbound image attachment (2026-07-24), and the signing
 * batch mints a signed URL for the thumb into `thumbUrl` alongside the original
 * `url`. These pure helpers let a tile/bubble paint the LIGHT thumb while the
 * viewer opens the FULL original — and reserve the correct aspect before the
 * image loads, killing the late layout shift.
 *
 * Graceful by construction: an attachment WITHOUT a stamped thumb (pre-worker
 * history, non-images, a thumb that failed to generate) has no `thumbUrl` and
 * no dims, so every helper falls straight through to today's behaviour. */

import type { Attachment } from "@/data/conversations";

/** The signed thumbnail URL for an image attachment, when the worker stamped one
 *  AND the signing batch has minted it — else null. */
export function thumbSrc(att: Attachment): string | null {
  const t = att.thumbUrl;
  return typeof t === "string" && t.length > 0 ? t : null;
}

/** Display source for an inline tile/bubble: the light thumb when available,
 *  else the full-original source the caller already resolved (today's source).
 *  The caller passes the resolved original so all the data-URI / decode logic
 *  stays in one place (attImageSrc); this only chooses thumb-vs-original. */
export function thumbFirstSrc(att: Attachment, originalSrc: string | null): string | null {
  return thumbSrc(att) ?? originalSrc;
}

/** Aspect ratio (width / height) from the worker's stamped ORIGINAL dimensions,
 *  for reserving tile/bubble height before the image loads. null when unknown
 *  (pre-thumbnail history / non-image) → the caller keeps today's layout. */
export function reservedAspect(att: Attachment): number | null {
  const w = att.width;
  const h = att.height;
  if (typeof w === "number" && typeof h === "number" && w > 0 && h > 0) return w / h;
  return null;
}
