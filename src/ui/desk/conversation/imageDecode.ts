"use client";

/* ═══ imageDecode — show image formats the browser can't decode natively ═══
   Chrome has no decoder for HEIC/HEIF (iPhone photos) or TIFF (scans, faxes,
   some certs). This decodes either to a JPEG/PNG object URL client-side, lazy-
   loading the decoder ONLY when such a file is actually encountered (a feed of
   ordinary jpg/png/pdf loads nothing extra).

   Cache discipline (shared by the tile, the chip hover and the full-screen
   viewer):
     • module LRU keyed by the attachment's STABLE id / storagePath (not the
       rotating signed token) → all three surfaces share ONE decode, re-open is
       instant.
     • ONE decode per stable id even if three surfaces mount at once (in-flight
       dedupe keyed by the same stable id).
     • a transient FETCH failure (stale signed URL / blip) is NOT cached as a
       permanent failure — only a genuine decode failure is, so a re-sign retries.
     • evicted object URLs are revoked; the cap sits above what can be on screen
       so an eviction never revokes a visible image. */

import { useEffect, useReducer } from "react";
import type { Attachment } from "@/data/conversations";
import { attDownloadHref } from "@/ui/desk/conversation/AttachmentCard";

type LooseAtt = Attachment & { mimeType?: string; filename?: string; storagePath?: string };
type DecodeKind = "heic" | "tiff";

const CACHE_MAX = 48;
const cache = new Map<string, string>();                                 // stableKey → object URL
const inflight = new Map<string, Promise<string | "transient" | null>>(); // stableKey → in-flight decode
const failed = new Set<string>();                                        // stableKey → genuine decode failure

function extOf(att: Attachment): string {
  const a = att as LooseAtt;
  const name = (a.fileName ?? a.filename ?? "").toLowerCase();
  return name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
}

/** Which client-side decoder this attachment needs, or null for a natively-
    renderable image (jpg/png/webp/gif/svg/bmp/avif — the browser handles those). */
export function decodeKindOf(att: Attachment): DecodeKind | null {
  const a = att as LooseAtt;
  const mime = (a.mimeType ?? "").toLowerCase();
  const ext = extOf(att);
  if (mime === "image/heic" || mime === "image/heif" || mime === "image/heic-sequence" || mime === "image/heif-sequence" || ext === "heic" || ext === "heif") return "heic";
  if (mime === "image/tiff" || mime === "image/tif" || ext === "tiff" || ext === "tif") return "tiff";
  return null;
}

/* Stable, TINY, content-addressed key for an inline-bytes attachment that has no
   id/storagePath/url (a small inbound email file the worker delivered as
   inlineBase64). A prefix/sample would collide same-format files (every PDF opens
   "%PDF-1.4…", HEICs share the ftyp box) or any two files matching the sampled
   windows, so we hash the FULL bytes (cyrb53 — fast non-crypto 53-bit) into a
   short content key. Collision-free for distinct files, and the key is tiny (no
   multi-MB Map key). Only ever runs for the rare inline-only shape — the id /
   storagePath / url branches return first — and the worker inlines only SMALL
   files (large ones carry a storagePath), so the O(n) hash is negligible.
   Shared by decodeKey here + pdfThumbKey. */
export function inlineBytesKey(ib: string): string {
  let h1 = 0xdeadbeef ^ ib.length;
  let h2 = 0x41c6ce57 ^ ib.length;
  for (let i = 0; i < ib.length; i++) {
    const ch = ib.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  /* Emit BOTH 32-bit halves → a 64-bit content hash, plus the exact byte-length as
     an independent discriminator. A collision needs identical length AND a 64-bit
     hash clash (~1 in 1.8e19) between two id-less inline files in one open thread —
     below any real-world probability. A key with ZERO theoretical collisions is
     impossible without using the whole (multi-MB) content as the key, which is the
     anti-pattern this avoids. */
  return `ib:${ib.length}:${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/* Stable across re-signs — id / storage path / url-without-query don't rotate. */
function decodeKey(att: Attachment): string {
  const a = att as LooseAtt & { inlineBase64?: string };
  if (a.id) return `id:${a.id}`;
  if (typeof a.storagePath === "string" && a.storagePath) return `sp:${a.storagePath}`;
  const u = typeof a.url === "string" ? a.url.split("?")[0] : "";
  if (u) return `u:${u}`;
  /* Live message-feed inbound attachments can carry ONLY inlineBase64 (no
     id/storagePath/url — inboxRepo passes raw row.attachments through). Give them
     a stable, tiny key from the bytes so an inline email HEIC/TIFF actually
     decodes to the real photo instead of falling to the honest-but-wrong skeleton. */
  if (typeof a.inlineBase64 === "string" && a.inlineBase64.length) return inlineBytesKey(a.inlineBase64);
  return "";
}

function cachePut(key: string, url: string) {
  const existing = cache.get(key);
  if (existing && existing !== url) {
    try {
      URL.revokeObjectURL(existing);
    } catch {
      /* already revoked */
    }
  }
  cache.set(key, url);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value; // insertion order → evict oldest
    if (oldest !== undefined) {
      const old = cache.get(oldest);
      cache.delete(oldest);
      if (old) {
        try {
          URL.revokeObjectURL(old);
        } catch {
          /* already revoked */
        }
      }
    }
  }
}

/* "transient" = a fetch/network failure a re-sign can recover — NOT cached as
   permanently failed. null = a genuine decode failure (not a valid HEIC/TIFF). */
async function decode(url: string, kind: DecodeKind): Promise<string | "transient" | null> {
  let bytes: ArrayBuffer;
  let blob: Blob;
  try {
    const res = await fetch(url);
    if (!res.ok) return "transient";
    blob = await res.blob();
    bytes = await blob.arrayBuffer();
  } catch {
    return "transient";
  }
  try {
    if (kind === "heic") {
      const heic2any = (await import("heic2any")).default;
      const out = await heic2any({ blob, toType: "image/jpeg", quality: 0.85 });
      const jpeg = Array.isArray(out) ? out[0] : out;
      return jpeg ? URL.createObjectURL(jpeg as Blob) : null;
    }
    // tiff → decode the first page to RGBA, paint to a canvas, export a PNG blob
    const mod = await import("utif2");
    const UTIF = (mod as unknown as { default?: typeof mod }).default ?? mod;
    const ifds = UTIF.decode(bytes);
    if (!ifds.length) return null;
    const ifd = ifds[0];
    /* Cap dimensions BEFORE the big allocations — an oversized (or hostile) TIFF
       advertising huge dimensions would otherwise allocate a multi-hundred-MB RGBA
       buffer + canvas just on hover/open and freeze the tab. Read the declared
       width/height tags (t256/t257) first; bail to the honest Download fallback
       past the cap. ~40 MP clears a ~500 dpi A3 scan. */
    const TIFF_MAX_PIXELS = 40_000_000;
    const tags = ifd as unknown as { t256?: number[]; t257?: number[] };
    const declaredW = Number(tags.t256?.[0] ?? 0);
    const declaredH = Number(tags.t257?.[0] ?? 0);
    if (declaredW > 0 && declaredH > 0 && declaredW * declaredH > TIFF_MAX_PIXELS) return null;
    UTIF.decodeImage(bytes, ifd);
    const rgba = UTIF.toRGBA8(ifd);
    const w = ifd.width;
    const h = ifd.height;
    if (!w || !h || !rgba.length || w * h > TIFF_MAX_PIXELS) return null; // backstop if tags were absent
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
    return await new Promise<string | null>((resolve) => {
      canvas.toBlob((b) => resolve(b ? URL.createObjectURL(b) : null), "image/png");
    });
  } catch {
    return null; // genuine decode failure (corrupt / not really that format)
  }
}

/* Returns the decoded object URL for a HEIC/TIFF attachment (instantly if
   cached), or `{ url: null, failed }`:
     • natively-renderable / not-an-image → { url: null, failed: false } (caller ignores)
     • decoding in progress              → { url: null, failed: false } (caller shows its placeholder)
     • decoded                           → { url, failed: false }
     • no bytes / decode fail            → { url: null, failed: true }  (caller shows honest fallback) */
export function useDecodedImage(att: Attachment): { url: string | null; failed: boolean } {
  const kind = decodeKindOf(att);
  const key = kind ? decodeKey(att) : "";
  const href = attDownloadHref(att);
  /* http(s), data: AND blob: are all fetch-readable — a worker image may arrive
     as inlineBase64 (a data: URL) or a local blob:, not only a signed http URL. */
  const fetchUrl = href && /^(?:https?:|data:|blob:)/.test(href) ? href : null;

  const [, bump] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!kind || !key || !fetchUrl) return;
    if (cache.has(key) || failed.has(key)) return; // already settled
    let active = true;
    /* Dedupe by the STABLE key (not the rotating signed URL): the tile, the chip
       hover and the open viewer all decode the SAME file, so they share ONE
       decode and never leak a second object URL. */
    let task = inflight.get(key);
    if (!task) {
      task = decode(fetchUrl, kind).finally(() => inflight.delete(key));
      inflight.set(key, task);
    }
    task
      .then((res) => {
        if (res === "transient") {
          /* recoverable — leave unsettled so a later re-sign retries */
        } else if (res === null) {
          failed.add(key); // permanent — genuine bad file
        } else {
          cachePut(key, res);
        }
        if (active) bump();
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [kind, key, fetchUrl]);

  if (!kind) return { url: null, failed: false };
  if (key && cache.has(key)) return { url: cache.get(key) ?? null, failed: false };
  if (key && failed.has(key)) return { url: null, failed: true };
  /* Can't even START a decode — no fetchable bytes OR no stable key to dedupe by
     (the effect bails on either). Report `failed` honestly so a caller's "still
     decoding" placeholder can never latch forever on a file that will never
     decode. In practice every hover attachment carries an id (a non-empty key),
     so this only bites a malformed/keyless shape — but then it's honest. */
  if (!fetchUrl || !key) return { url: null, failed: true };
  return { url: null, failed: false }; // decoding…
}
