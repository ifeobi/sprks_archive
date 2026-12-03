"use client";

/* ═══ AttachmentChips — compact one-line attachment row for the message feed ═══
   Every attachment is a compact outlined chip: tiny grey file-type label +
   short (AI-curated, honest-pending) name. Chips sit on ONE line; overflow
   collapses behind a "+N more" button that drops the rest in as more chip
   rows below. Hover a chip → a small popover with a content thumbnail + an
   AI summary + the source (sender · channel · date · size).

   Replaces the rich in-feed AttachmentCard cards (the per-message rendering).
   The conversation "Files & media" gallery KEEPS the rich AttachmentCard —
   you preview-in-place on hover, browse rich in the gallery.

   Approved by Ben across 5 /preview rounds, 2026-06-08 (Option A). Supersedes
   the 2026-06-05 "preview media, list documents" split. */

import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Attachment } from "@/data/conversations";
import { audioTranslationLang } from "@/data/conversations";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist"; // type-only — erased at runtime, keeps the lib lazy
import { channelKeyOf, channelMeta } from "@/ui/Icons";
import { useLocaleConfig, intlTagFor } from "@/lib/format";
import {
  AttachmentCard,
  attKind,
  attName,
  attImageSrc,
  attDownloadHref,
  formatBytes,
} from "@/ui/desk/conversation/AttachmentCard";
import { MediaMosaic, SingleMedia, isPlainMedia, HoverEnlarge } from "@/ui/desk/conversation/MediaMosaic";
import { decodeKindOf, useDecodedImage, inlineBytesKey } from "@/ui/desk/conversation/imageDecode";
import { inlineExpandKind } from "@/ui/desk/conversation/attachmentKinds";
import { InlineExpansion } from "@/ui/desk/conversation/InlineExpansion";

/* Channel tag + dot tint for the hover source line come from the shared
   channelMeta table (briefs/captures/2026-06-10-unify-channel-icons.md). */

const accentFor = (att: Attachment): string => {
  const k = attKind(att);
  const sd = att.ai?.structuredData as Record<string, unknown> | undefined;
  if (sd?.kind === "cert" || (sd?.lab && sd?.carat)) return "#6b7280";
  if (k === "image") return "#0ea5e9";
  if (k === "audio") return "#64748b";
  if (k === "video") return "#0f766e";
  if (k === "model") return "#6366f1";
  return "#dc2626";
};

/* short file-type label for the chip face (PDF / PNG / OPUS …). */
export function typeLabel(att: Attachment): string {
  const n = attName(att);
  const dot = n.lastIndexOf(".");
  const ext = dot > -1 ? n.slice(dot + 1).toUpperCase().slice(0, 4) : "";
  if (ext) return ext;
  const k = attKind(att);
  return k === "audio" ? "VOICE" : k === "image" ? "IMG" : k.toUpperCase().slice(0, 4);
}

/* short, human name. AI-curated where the worker has filled att.ai;
   honest-pending → a cleaned filename until then. */
export function chipName(att: Attachment): string {
  const sd = att.ai?.structuredData as Record<string, unknown> | undefined;
  if (sd) {
    if (sd.kind === "stone-list") {
      const n = typeof sd.rowCount === "number" ? ` · ${sd.rowCount}` : "";
      return `Stone list${n}`;
    }
    if (sd.kind === "cert" || (sd.lab && sd.carat)) {
      const bits = [sd.lab, sd.carat, sd.color, sd.clarity].filter(Boolean).map(String);
      if (bits.length) return bits.join(" ");
    }
  }
  // cleaned filename — strip extension, de-snake, collapse, truncate
  let n = attName(att).replace(/\.[a-z0-9]+$/i, "");
  n = n.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  if (n.length > 26) n = `${n.slice(0, 25).trimEnd()}…`;
  return n || "file";
}

/* Map the worker's terminal error string to a short, honest human line. Only
   reached when a file was looked at but yielded no usable text — so the card
   says WHY instead of a permanent, false "not read yet". */
function terminalReadNote(error: string): string {
  const e = error.toLowerCase();
  if (/password|encrypted|locked/.test(e)) return "Locked file — couldn't be read automatically.";
  if (/too large|exceed max|max allowed size/.test(e)) return "Too large to read automatically.";
  if (/unconvertible|unsupported|unrecognized type|could not process/.test(e))
    return "This file type can't be read automatically.";
  if (/no bytes|empty file/.test(e)) return "File isn't stored — nothing to read.";
  if (/no text/.test(e)) return "No readable text found in this file.";
  return "Couldn't be read automatically.";
}

/* hover summary — the glanceable line under the chip.
   Order matters: a real one-line description wins; audio shows its transcript
   (which reads well as a summary); certs show their structured fields; a
   non-audio doc that's been READ but not yet one-lined says so honestly (it is
   already searchable); a file the AI gave up on says WHY; otherwise "not read
   yet". Never dumps raw extracted search-text as if it were a summary. */
export function chipSummary(att: Attachment): { text: string; pending: boolean } {
  const ai = att.ai;
  const isAudio = attKind(att) === "audio";

  // 1. Real one-line description — the intended card summary (worker-written).
  if (ai?.description && ai.description.trim()) {
    return { text: ai.description.trim(), pending: false };
  }

  // 2. Audio: the transcript / translation IS the summary and reads naturally.
  if (isAudio && ai?.extractedText && ai.extractedText.trim()) {
    const t = ai.extractedText.trim();
    const body = t.length > 150 ? `${t.slice(0, 150)}…` : t;
    /* Foreign voice note: extractedText is the English translation — mark it
       so the hover summary doesn't read as the speaker's verbatim words. */
    const translatedFrom = audioTranslationLang(ai);
    return {
      text: translatedFrom ? `Auto-translated from ${translatedFrom}: ${body}` : body,
      pending: false,
    };
  }

  // 3. Structured cert fields — a compact factual line (lab · carat · …).
  const sd = ai?.structuredData as Record<string, unknown> | undefined;
  if (sd) {
    const parts = Object.entries(sd)
      .filter(([k]) => k !== "kind")
      .slice(0, 5)
      .map(([k, v]) => `${k}: ${String(v)}`);
    if (parts.length) return { text: parts.join(" · "), pending: false };
  }

  // 4. A non-audio doc/image that HAS been read (its text is on the message and
  //    searchable) but has no one-line summary yet. Show that honestly instead
  //    of dumping the raw extracted text — the worker's description pass fills
  //    this in. `description === ""` means the summariser looked and found
  //    nothing worth a line → say "read", not "coming".
  if (ai?.extractedText && ai.extractedText.trim()) {
    const describedBlank = ai.description !== undefined; // set-but-empty (trimmed above)
    return {
      text: describedBlank ? "Read — open to view the details." : "Read — one-line summary coming.",
      pending: !describedBlank,
    };
  }

  // 5. Looked at but nothing usable (locked / oversized / unsupported / blank).
  //    Honest reason beats a permanent false "not read yet".
  if (ai?.error) {
    return { text: terminalReadNote(ai.error), pending: false };
  }

  // 6. Genuinely not processed yet.
  return { text: "Not read yet — the AI will summarise this once processed.", pending: true };
}

function shortDate(iso: string, localeTag: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(localeTag, { day: "2-digit", month: "short" }) +
    " " + d.toLocaleTimeString(localeTag, { hour: "2-digit", minute: "2-digit" });
}

/* ─── real PDF first-page thumbnail (client-side, lazy, cached) ───
   The hover card prefers a worker-supplied `thumbnailUrl`. The worker only
   extracts PDF text today (no image render), so for inbound PDFs that field is
   empty and the card fell back to a faux skeleton page. But the real file IS
   reachable in the browser — `useSignedAttachments` mints a live signed URL
   onto `att.url` — so we rasterise the PDF's OWN first page with pdf.js and show
   it instead. Discipline:
     • LAZY — the Thumb only mounts while a preview is open, so this runs on
       hover, never on mount of the message feed.
     • CACHED — a module-level LRU (keyed by the attachment's stable id/path, not
       the rotating signed token) makes re-hover instant and survives re-signs.
     • CAPPED — PDFs over 25 MB (the storage limit) keep the skeleton; the render
       work itself is bounded (decode/canvas/timeout) regardless of file size.
     • SILENT FALLBACK — any fetch/parse/render/timeout error → skeleton.
     • FORWARD-COMPATIBLE — the day the worker writes a real `thumbnailUrl`, that
       branch wins above and this never runs. */
const PDF_THUMB_MAX_BYTES = 25 * 1024 * 1024; // = the 25 MB storage limit, so every stored PDF previews. The decode/canvas/timeout caps below bound the WORK regardless of file size, so this only limits the hover fetch.
const PDF_THUMB_TIMEOUT_MS = 25000; // headroom to fetch + render a large (≤25 MB) PDF on hover before falling back
const PDF_THUMB_CSS_WIDTH = 214; // matches the preview card width (PREVIEW_W)
const PDF_THUMB_CACHE_MAX = 60;  // LRU cap — a long session can't grow this unbounded
/* Hard per-side pixel ceiling for the render canvas. A PDF can declare a wildly
   tall/narrow or malformed page box that, scaled to fit our width, would size a
   multi-thousand-pixel canvas and blow up the backing store (freeze the tab)
   even while under the byte cap. We only ever show the top ~116px band anyway,
   so clamping both sides is free here and bounds the allocation to ≈ 5.6 MB. */
const PDF_THUMB_MAX_DEVICE_PX = 1400;
/* Bound the DECODE of embedded images (w×h pixels). The byte cap limits the
   compressed file, and the canvas clamp limits our output — but neither stops
   pdf.js decoding a huge compressed image (a scan bomb) at full size in the
   worker first. pdf.js skips any image past this before allocating, so a hostile
   first page can't claim GBs. 30 MP clears even a ~500 dpi A4 scan. */
const PDF_THUMB_MAX_IMAGE_PIXELS = 30_000_000;

const pdfThumbCache = new Map<string, string>();               // stableKey → jpeg dataURL
const pdfThumbInflight = new Map<string, Promise<string | null>>(); // stableKey → in-flight render (NOT the raw url — a data: pdf url can be multi-MB)
let pdfWorkerConfigured = false;

/* Stable across re-signs: the signed token rotates ~hourly but the id / storage
   path / url-without-query do not — so a rendered page stays cached. */
function pdfThumbKey(att: Attachment): string {
  const a = att as Attachment & { storagePath?: string; inlineBase64?: string };
  if (a.id) return `id:${a.id}`;
  if (typeof a.storagePath === "string" && a.storagePath) return `sp:${a.storagePath}`;
  const u = typeof a.url === "string" ? a.url.split("?")[0] : "";
  if (u) return `u:${u}`;
  /* Live message-feed inbound attachments (inboxRepo passes raw row.attachments
     straight through — no filing id-projection) can carry ONLY inlineBase64, no
     id/storagePath/url. Derive a stable, TINY key from the bytes so an inline
     email PDF still rasterises. Sample length + start + middle + end (NOT just the
     header — every PDF shares "%PDF-1.4…", so a prefix+length alone collides two
     same-size files onto ONE cache slot and shows the wrong first page). Never the
     multi-MB string; O(1) slices. */
  if (typeof a.inlineBase64 === "string" && a.inlineBase64.length) return inlineBytesKey(a.inlineBase64);
  return "";
}

function pdfThumbCachePut(key: string, val: string) {
  pdfThumbCache.set(key, val);
  if (pdfThumbCache.size > PDF_THUMB_CACHE_MAX) {
    const oldest = pdfThumbCache.keys().next().value; // Map keeps insertion order → evict oldest
    if (oldest !== undefined) pdfThumbCache.delete(oldest);
  }
}

async function rasterisePdfFirstPage(url: string): Promise<string | null> {
  const controller = new AbortController();
  // `task` / `renderTask` are hoisted so the deadline AND the outer `finally`
  // can both reach them: the timer cancels an in-flight render + tears down the
  // worker, and `finally` guarantees `task.destroy()` runs even if loading the
  // document itself rejects (corrupt / password-protected / mislabeled PDF) —
  // otherwise that worker transport would leak on every hover of a bad file.
  let task: PDFDocumentLoadingTask | null = null;
  let renderTask: RenderTask | null = null;
  // One deadline for the WHOLE operation — fetch, parse AND render. fetch alone
  // honoured the AbortController before; a slow/complex first page could still
  // render past the timeout and tie up the thread, so cancel that work too.
  const timer = setTimeout(() => {
    controller.abort();
    try { renderTask?.cancel(); } catch { /* already settled */ }
    try { void task?.destroy(); } catch { /* already destroyed */ }
  }, PDF_THUMB_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const declared = Number(res.headers.get("content-length") || 0);
    if (declared && declared > PDF_THUMB_MAX_BYTES) return null; // bail before reading the body
    const buf = await res.arrayBuffer();
    if (buf.byteLength > PDF_THUMB_MAX_BYTES) return null;

    const pdfjs = await import("pdfjs-dist");
    if (!pdfWorkerConfigured) {
      // Worker is vendored into /public (version-matched to pdfjs-dist). A static
      // path can never break the bundle; a 404 just throws here → skeleton.
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      pdfWorkerConfigured = true;
    }
    // The deadline can fire WHILE the lazy pdf.js chunk loads (slow first hover);
    // a dynamic import ignores the AbortSignal, so re-check before starting any
    // pdf work — otherwise an expired hover could still kick off a full render.
    if (controller.signal.aborted) return null;

    task = pdfjs.getDocument({ data: new Uint8Array(buf), verbosity: 0, maxImageSize: PDF_THUMB_MAX_IMAGE_PIXELS });
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const base = page.getViewport({ scale: 1 });
    if (!(base.width > 0) || !(base.height > 0)) return null; // malformed page box → skeleton
    const scale = (PDF_THUMB_CSS_WIDTH * dpr) / base.width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    // Clamp BOTH sides: an odd/huge page box must never size a giant backing
    // store. A height shorter than the page just renders the top band (which is
    // all the object-top crop shows) — pdf.js clips the rest to the canvas.
    canvas.width = Math.min(Math.max(1, Math.ceil(viewport.width)), PDF_THUMB_MAX_DEVICE_PX);
    canvas.height = Math.min(Math.max(1, Math.ceil(viewport.height)), PDF_THUMB_MAX_DEVICE_PX);
    renderTask = page.render({ canvas, viewport });
    await renderTask.promise; // pdf.js paints a white background by default
    const out = canvas.toDataURL("image/jpeg", 0.82);
    page.cleanup();
    canvas.width = 0; canvas.height = 0; // release the backing store promptly
    return out.startsWith("data:image/") ? out : null;
  } catch {
    return null; // fetch / parse / render / abort / timeout → graceful skeleton
  } finally {
    clearTimeout(timer);
    try { void task?.destroy(); } catch { /* idempotent — the timer may have already */ }
  }
}

/* Returns the rendered first-page dataURL once ready (instantly if cached),
   else null so the caller shows the skeleton. Runs only for hover-mounted,
   eligible PDFs. */
function usePdfThumbnail(att: Attachment): string | null {
  const a = att as Attachment & { thumbnailUrl?: string };
  const isPdf = attKind(att) === "pdf";
  const hasWorkerThumb =
    typeof a.thumbnailUrl === "string" && /^(?:https?:|data:|blob:)/.test(a.thumbnailUrl);
  const href = attDownloadHref(att);
  /* Rasterise an http(s) signed URL OR a self-contained data:application/pdf
     (small inbound email PDFs arrive as inlineBase64 → a data: url; fetch()
     reads those fine, so they get a real first page too instead of a skeleton). */
  const fetchUrl = href && /^(?:https?:|data:application\/pdf)/i.test(href) ? href : null;
  const tooBig = typeof att.sizeBytes === "number" && att.sizeBytes > PDF_THUMB_MAX_BYTES;
  const eligible = isPdf && !hasWorkerThumb && !!fetchUrl && !tooBig;
  const key = eligible ? pdfThumbKey(att) : "";

  /* The result is DERIVED from the module cache during render — never held in a
     state that the effect sets synchronously (that trips react-hooks/set-state-
     in-effect and double-renders). `tick` only forces a re-read of the cache once
     an async render lands; it's bumped from the promise callback, not the effect
     body, so the synchronous cache-hit / ineligible paths set no state at all. */
  const [, bump] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!eligible || !key || !fetchUrl || pdfThumbCache.has(key)) return; // nothing to render
    let active = true;
    // Dedupe concurrent/rapid re-hovers into one render — keyed by the STABLE
    // id (pdfThumbKey), never the raw url, so a multi-MB data: pdf url is never
    // parked as a Map key.
    let task = pdfThumbInflight.get(key);
    if (!task) {
      task = rasterisePdfFirstPage(fetchUrl).finally(() => pdfThumbInflight.delete(key));
      pdfThumbInflight.set(key, task);
    }
    task
      .then((out) => {
        if (!out) return;
        pdfThumbCachePut(key, out); // cache even if we unmounted → next hover is instant
        if (active) bump(); // async callback → re-read the cache on the next render
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [eligible, key, fetchUrl]);

  // Instant on a cache hit; null (→ skeleton) until the async render lands.
  return key ? pdfThumbCache.get(key) ?? null : null;
}

/* ─── content thumbnail ─── */
function Thumb({ att }: { att: Attachment }) {
  const k = attKind(att);
  /* HEIC + TIFF decode (lazy) so the hover poster shows the real photo, not the
     type-label fallback; natively-renderable images use their normal source. */
  const dec = useDecodedImage(att);
  const img = decodeKindOf(att) ? dec.url : attImageSrc(att);
  const thumb = (att as Attachment & { thumbnailUrl?: string }).thumbnailUrl;
  const pdfThumb = usePdfThumbnail(att); // real first page for hovered PDFs; null until ready
  /* If the browser can't decode the image (HEIC in Chrome), fall through to the
     faux-document placeholder (which shows the type label) instead of a broken glyph. */
  const [imgFailed, setImgFailed] = useState(false);
  if (k === "image" && img && !imgFailed)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={img} alt="" onError={() => setImgFailed(true)} className="w-full h-[116px] object-cover" />;
  if (k === "image" && decodeKindOf(att) && !dec.url && !dec.failed)
    /* HEIC/TIFF still decoding — an honest "loading" image poster, NOT the faux
       DOCUMENT skeleton below (which made an iPhone photo read as a document for
       the decode window). Decode lands → the real <img> above; decode fails →
       falls through to the honest doc skeleton with the type label. */
    return (
      <div className="w-full h-[116px] bg-gray-50 grid place-items-center text-gray-300">
        <svg width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.2" viewBox="0 0 24 24" className="animate-pulse" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <path d="M21 15l-5-5L5 21" />
        </svg>
      </div>
    );
  if (thumb && /^(?:https?:|data:|blob:)/.test(thumb))
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={thumb} alt="" className="w-full h-[116px] object-cover" />;
  if (pdfThumb)
    // real first page, top-anchored so the document header shows (not a centre crop)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={pdfThumb} alt="" className="w-full h-[116px] object-cover object-top" />;
  if (k === "audio")
    return (
      <div className="w-full h-[116px] bg-gray-50 flex items-center gap-[2px] px-3">
        {Array.from({ length: 34 }, (_, i) => (
          <div key={i} className="w-[2px] rounded-full bg-gray-400" style={{ height: 6 + ((i * 7) % 22) }} />
        ))}
      </div>
    );
  if (k === "model")
    /* 3D model (STL / 3DM) — a cube poster so the hover reads "3D model", not a
       document. The live rotatable canvas lives in the full-screen viewer. */
    return (
      <div className="w-full h-[116px] bg-gray-100 grid place-items-center text-indigo-400">
        <svg width="44" height="44" fill="none" stroke="currentColor" strokeWidth="1.2" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 2l6 3v6l-6 3-6-3V5z" />
          <path d="M2 5l6 3 6-3M8 8v7" />
        </svg>
      </div>
    );
  // faux document page — shown while a PDF's real first page is still rendering,
  // or when it's over the size cap / failed to render / isn't a previewable doc.
  const accent = accentFor(att);
  return (
    <div className="w-full h-[116px] bg-gray-100 grid place-items-center">
      <div className="bg-white border border-gray-200 rounded-sm shadow-sm px-2 py-2 w-[62%] h-[86px]">
        <div className="h-1.5 rounded bg-gray-300 w-2/3 mb-1.5" />
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="h-1 rounded bg-gray-200 mb-1" style={{ width: `${90 - i * 9}%` }} />
        ))}
        <div className="mt-2 inline-block text-[7px] font-bold px-1 py-[1px] rounded" style={{ background: `${accent}1a`, color: accent }}>
          {typeLabel(att)}
        </div>
      </div>
    </div>
  );
}

/* ─── hover preview popover ─── */
function Preview({ att, senderName, channel, createdAt, localeTag, tooLarge }: { att: Attachment; senderName: string; channel: string; createdAt: string; localeTag: string; tooLarge?: boolean }) {
  const sum = chipSummary(att);
  const chKey = channelKeyOf(channel);
  const source = (
    <div className="flex items-center gap-1 mt-1.5 text-[9.5px] text-gray-400">
      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: chKey ? channelMeta[chKey].hex : "#9ca3af" }} />
      <span className="truncate" suppressHydrationWarning>
        {[senderName, chKey ? channelMeta[chKey].short : channel, shortDate(createdAt, localeTag), formatBytes(att.sizeBytes)].filter(Boolean).join(" · ")}
      </span>
    </div>
  );
  /* Worker couldn't store the file — over the cap, or storage refused it.
     Either way there are no bytes to preview or open, so say so honestly
     (mirrors the rich NotStoredCard) instead of a faux skeleton over a chip
     that would open an empty viewer. */
  if (tooLarge)
    return (
      <div className="bg-white border border-amber-200 rounded-lg shadow-xl overflow-hidden w-[214px]">
        <div className="w-full h-[116px] bg-amber-50 grid place-items-center text-amber-400">
          <svg width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 9v4M12 17h.01" />
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
          </svg>
        </div>
        <div className="p-2.5">
          <div className="text-[11.5px] font-semibold text-gray-800 leading-tight break-words">{chipName(att)}</div>
          <div className="text-[10.5px] leading-snug mt-0.5 text-amber-700">Not stored — no file to open. Ask the sender to share it via a link.</div>
          {source}
        </div>
      </div>
    );
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-xl overflow-hidden w-[214px]">
      <Thumb att={att} />
      <div className="p-2.5">
        <div className="text-[11.5px] font-semibold text-gray-800 leading-tight break-words">{chipName(att)}</div>
        <div className={`text-[10.5px] leading-snug mt-0.5 ${sum.pending ? "text-gray-400 italic" : "text-gray-500"}`}>{sum.text}</div>
        {source}
      </div>
    </div>
  );
}

/* ─── hover preview, portalled + viewport-fixed ───
   Anchored to the chip's bounding rect and rendered into `.sprks-root` via a
   FIXED-position portal — NOT an `absolute` child of the chip. Why: the message
   feed scroller is `overflow-y-auto`, which (per the CSS overflow spec, when the
   other axis is `visible`) computes `overflow-x` to `auto` too. An absolute
   214px card poking past the scroller's right edge therefore spawned a
   horizontal scrollbar; the scrollbar shrank the feed, reflowed the row, moved
   the chip out from under the cursor, dropped the hover, hid the card, removed
   the scrollbar, restored the row — and looped many times a second (the
   reported "shake", with the rapid sub-pixel reflow reading as blur). A fixed
   portal can't grow any ancestor's scroll area, so the loop can't start. Same
   approach as Inquiries' CardHoverPreview; portal target is `.sprks-root` (not
   body) so the card inherits the dark-mode var-flip scope. */
const PREVIEW_W = 214;
const PREVIEW_H = 230; // thumb (116) + body — an estimate, only used to flip/clamp
function PreviewPortal({ att, anchorRect, senderName, channel, createdAt, localeTag, tooLarge }: { att: Attachment; anchorRect: DOMRect; senderName: string; channel: string; createdAt: string; localeTag: string; tooLarge?: boolean }) {
  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1440;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 900;
  // Prefer just below the chip; flip above only when below would overflow and
  // there's room above. Left-align to the chip, clamped so the card never runs
  // off either viewport edge.
  const below = anchorRect.bottom + 6;
  const placeAbove = below + PREVIEW_H > viewportH - 8 && anchorRect.top - 6 - PREVIEW_H > 8;
  const top = placeAbove ? anchorRect.top - 6 - PREVIEW_H : below;
  const left = Math.max(8, Math.min(anchorRect.left, viewportW - PREVIEW_W - 8));
  if (typeof document === "undefined") return null;
  const root = document.querySelector(".sprks-root") ?? document.body;
  return createPortal(
    <div style={{ position: "fixed", top, left, width: PREVIEW_W, zIndex: 60, pointerEvents: "none" }}>
      <Preview att={att} senderName={senderName} channel={channel} createdAt={createdAt} localeTag={localeTag} tooLarge={tooLarge} />
    </div>,
    root,
  );
}

/* ─── one compact chip ─── */
function Chip({ att, senderName, channel, createdAt, localeTag, onOpen, onExpand, expanded }: { att: Attachment; senderName: string; channel: string; createdAt: string; localeTag: string; onOpen?: (att: Attachment) => void; onExpand?: (att: Attachment) => void; expanded?: boolean }) {
  const href = attDownloadHref(att);
  /* A 3D / PDF / Office / text chip opens INLINE below the row (onExpand) instead
     of the full-screen viewer — the operator peeks in place. Everything else
     (an unknown "other" file) still opens full-screen / downloads. */
  const expandable = !!onExpand && inlineExpandKind(att) !== null;
  /* Worker couldn't store the file — no bytes exist to open or preview.
     The chip must be honest (amber, non-clickable, "not stored" hover) instead
     of a normal chip that opens an empty viewer. */
  /* Two ways a file has no bytes: over the worker's cap, or storage refused
     the upload. Both must take the honest not-stored path — an uploadFailed
     attachment left on the normal path renders a preview skeleton over
     nothing and opens an empty viewer. */
  const flags = att as Attachment & { tooLarge?: boolean; uploadFailed?: boolean };
  const tooLarge = flags.tooLarge === true || flags.uploadFailed === true;
  /* A PLAIN photo gets the enlarged image peek (decoded for HEIC/TIFF); a PLAIN
     video gets a poster-frame video peek. A cert / stone-list image keeps its
     data-bearing info card (lab · carat, sender, summary), and every non-media
     keeps its card too. */
  const dec = useDecodedImage(att);
  const isVideo = attKind(att) === "video";
  const previewImg = !tooLarge && isPlainMedia(att) && !isVideo ? (decodeKindOf(att) ? dec.url : attImageSrc(att)) : null;
  const previewVideo = !tooLarge && isPlainMedia(att) && isVideo ? href : null;
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  /* While the preview is up, dismiss it on any scroll or resize — a fixed
     portal doesn't follow the chip, so the chip moving means the anchor is
     stale; hiding is cleaner than a detached card chasing nothing. */
  useEffect(() => {
    if (!rect) return;
    const hide = () => setRect(null);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [rect]);
  const show = () => {
    const el = anchorRef.current;
    if (el) setRect(el.getBoundingClientRect());
  };
  const face = tooLarge ? (
    <span className="inline-flex items-center gap-1 h-[22px] px-2 rounded-md border border-amber-300 bg-amber-50 cursor-default transition-colors">
      <span className="text-[7px] font-semibold tracking-wide text-amber-500 shrink-0">{typeLabel(att)}</span>
      <span className="text-[10.5px] text-amber-700 whitespace-nowrap truncate max-w-[150px]">{chipName(att)}</span>
    </span>
  ) : (
    <span className={`inline-flex items-center gap-1 h-[22px] px-2 rounded-md border cursor-pointer transition-colors ${expanded ? "border-gray-500 bg-gray-100" : "border-gray-200 bg-white group-hover:border-gray-400 group-hover:bg-gray-50"}`}>
      <span className="text-[7px] font-semibold tracking-wide text-gray-400 shrink-0">{typeLabel(att)}</span>
      <span className="text-[10.5px] text-gray-700 whitespace-nowrap truncate max-w-[150px]">{chipName(att)}</span>
      {/* Chevron marks a chip that opens a preview IN PLACE below the row (3D /
          PDF / doc / text); it flips up when that preview is open. */}
      {expandable && (
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className={`text-gray-400 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      )}
    </span>
  );
  return (
    <span ref={anchorRef} className="group shrink-0" onMouseEnter={show} onMouseLeave={() => setRect(null)}>
      {/* Click opens the in-app attachment viewer (paged across the whole
          thread) — NOT a new browser tab. Falls back to a download link only
          when no viewer handler is wired (legacy callers). A tooLarge file has
          no stored bytes, so it's never clickable. */}
      {tooLarge ? (
        <span className="inline-flex" title={attName(att)}>{face}</span>
      ) : expandable ? (
        <button type="button" onClick={() => onExpand!(att)} title={attName(att)} aria-expanded={expanded} className="inline-flex">{face}</button>
      ) : onOpen ? (
        <button type="button" onClick={() => onOpen(att)} title={attName(att)} className="inline-flex">{face}</button>
      ) : href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" title={attName(att)} className="inline-flex">{face}</a>
      ) : (
        face
      )}
      {rect && (
        tooLarge ? <PreviewPortal att={att} anchorRect={rect} senderName={senderName} channel={channel} createdAt={createdAt} localeTag={localeTag} tooLarge />
        : previewImg ? <HoverEnlarge key={previewImg} src={previewImg} anchor={rect} />
        : previewVideo ? <HoverEnlarge key={previewVideo} src={previewVideo} video anchor={rect} />
        : <PreviewPortal att={att} anchorRect={rect} senderName={senderName} channel={channel} createdAt={createdAt} localeTag={localeTag} />
      )}
    </span>
  );
}

/* ─── the row: as many compact chips as FIT on one line, then a trailing
       "+N more" chip as the last chip on that same first row. Clicking it
       expands the rest as chip rows below (locked 2026-06-08). The visible
       count is MEASURED against the pane width via a hidden probe row +
       ResizeObserver, so "+N more" always sits inline on row 1 and never
       wraps to its own second row — supersedes the old fixed cap of 4. ─── */
const CHIP_GAP = 6; // matches gap-1.5 (0.375rem)
/* First-paint / SSR cap: useLayoutEffect (the measure) is client-only, so before
   it runs we render at most this many chips. A many-attachment message therefore
   can't blow the bubble out horizontally for the pre-measure frame; the client
   measure corrects to the real fit before paint. */
const INITIAL_FIT = 4;
export function AttachmentChips({
  attachments,
  senderName,
  channel,
  createdAt,
  onOpen,
}: {
  attachments: Attachment[];
  senderName: string;
  channel: string;
  createdAt: string;
  /** Open this attachment in the in-app viewer (paged across the thread).
      When omitted, chips fall back to a download link in a new tab. */
  onOpen?: (att: Attachment) => void;
}) {
  const [open, setOpen] = useState(false);
  const [fit, setFit] = useState(() => Math.min(attachments.length, INITIAL_FIT));
  /* Which chip (if any) is expanded into an inline preview below the row. Keyed
     by the attachment's stable id/name (not object identity — the signed-URL hook
     hands a fresh array each render). */
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  /* Escape collapses an open inline preview (listens only while one is open). */
  useEffect(() => {
    if (!expandedKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpandedKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expandedKey]);
  const rowRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  /* Hover-tooltip date follows the operator's Regional-format pick (same picker
     that drives money/number formatting) — not a hardcoded en-GB. Read once per
     attachment row, then threaded down to each chip's Preview. */
  const localeTag = intlTagFor(useLocaleConfig().effective);

  /* Stable signature of the chip set (id + rendered face per chip). The measure
     effect keys on THIS, not the attachments array identity: the signed-URL hook
     hands us a fresh array on every parent re-render, which would otherwise tear
     down + rebuild the ResizeObserver each time. We re-measure only when a chip's
     count or face actually changes — which is what moves the measured widths. */
  const chipSig = attachments
    .map((a) => `${a.id ?? a.fileName ?? ""}~${typeLabel(a)}~${chipName(a)}`)
    .join("|");

  /* Measure how many chips fit on one line, reserving room for the "+N more"
     chip when there's overflow. Runs before paint (no flicker) and on resize. */
  useLayoutEffect(() => {
    const row = rowRef.current;
    const probe = probeRef.current;
    if (!row || !probe) return;
    const measure = () => {
      const avail = row.clientWidth;
      if (!avail) return;
      const chips = Array.from(probe.querySelectorAll<HTMLElement>("[data-mchip]"));
      if (!chips.length) return;
      const moreW = probe.querySelector<HTMLElement>("[data-mmore]")?.offsetWidth ?? 0;
      // Can every chip fit with no overflow chip at all?
      let used = 0, all = 0;
      for (; all < chips.length; all++) {
        const w = used + (all ? CHIP_GAP : 0) + chips[all].offsetWidth;
        if (w > avail) break;
        used = w;
      }
      if (all === chips.length) {
        // Everything fits on one line → no overflow chip. Also clear `open`: a
        // widen-to-fit must not strand the row expanded after its only collapse
        // control (the "+N more" / "Show less" button) unmounts with the overflow.
        setFit(all);
        setOpen(false);
        return;
      }
      // Overflow — re-fit, reserving room for the trailing "+N more" chip.
      used = 0;
      let k = 0;
      for (; k < chips.length; k++) {
        const w = used + (k ? CHIP_GAP : 0) + chips[k].offsetWidth;
        if (w + CHIP_GAP + moreW > avail) break;
        used = w;
      }
      setFit(Math.max(1, k));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    return () => ro.disconnect();
  }, [chipSig]);

  if (!attachments || attachments.length === 0) return null;
  const overflow = attachments.length > fit;
  const shown = open ? attachments : attachments.slice(0, fit);
  /* Stable per-attachment key for the expand state. Prefer the id; for the rare
     id-less inbound file, fold in size + time so two files sharing a name don't
     collide onto ONE key (which would preview the wrong document). */
  const keyOf = (a: Attachment) => {
    if (a.id) return a.id;
    const name = (a as Attachment & { filename?: string }).filename ?? a.fileName ?? "";
    return `${name}:${a.sizeBytes ?? ""}:${a.createdAt ?? ""}`;
  };
  const toggleExpand = (a: Attachment) => {
    const k = keyOf(a);
    setExpandedKey((cur) => (cur === k ? null : k));
  };
  const expandedAtt = expandedKey ? attachments.find((a) => keyOf(a) === expandedKey) ?? null : null;

  return (
    <div ref={rowRef} className="relative">
      {/* Hidden probe — lays every chip + the overflow chip out at natural width
          so the visible row can show exactly as many as fit on one line. Wrapped
          in a 0×0 overflow-hidden box so this full-width row can NEVER add to the
          conversation scroller's scrollWidth (no phantom horizontal scrollbar on
          attachment-heavy threads); offsetWidth still reads natural width inside
          the clip. */}
      <div aria-hidden className="pointer-events-none absolute left-0 top-0 -z-10 h-0 w-0 overflow-hidden">
        <div
          ref={probeRef}
          className="flex items-center gap-1.5"
          style={{ width: "max-content", visibility: "hidden" }}
        >
          {attachments.map((a, i) => (
            <span data-mchip="1" key={`probe-${a.id ?? a.fileName ?? i}`} className="inline-flex items-center gap-1 h-[22px] px-2 rounded-md border">
              <span className="text-[7px] font-semibold tracking-wide shrink-0">{typeLabel(a)}</span>
              <span className="text-[10.5px] whitespace-nowrap truncate max-w-[150px]">{chipName(a)}</span>
            </span>
          ))}
          <span data-mmore="1" className="inline-flex items-center h-[22px] px-2 rounded-md border text-[10px] font-medium whitespace-nowrap">+{attachments.length} more</span>
        </div>
      </div>

      <div className={`flex items-center gap-1.5 ${open ? "flex-wrap" : "flex-nowrap"}`}>
        {shown.map((a, i) => (
          <Chip
            key={a.id ?? a.fileName ?? i}
            att={a}
            senderName={senderName}
            channel={channel}
            createdAt={createdAt}
            localeTag={localeTag}
            onOpen={onOpen}
            onExpand={toggleExpand}
            expanded={keyOf(a) === expandedKey}
          />
        ))}
        {overflow && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="shrink-0 inline-flex items-center h-[22px] px-2 rounded-md border border-gray-200 bg-white text-[10px] font-medium text-gray-500 hover:bg-gray-50 whitespace-nowrap transition-colors"
          >
            {open ? "Show less" : `+${attachments.length - fit} more`}
          </button>
        )}
      </div>
      {expandedAtt && (
        <InlineExpansion
          key={keyOf(expandedAtt)}
          att={expandedAtt}
          onOpenFull={() => onOpen?.(expandedAtt)}
          onClose={() => setExpandedKey(null)}
        />
      )}
    </div>
  );
}

/* ═══ MessageAttachments — the feed's per-message attachment row ═══
   Voice notes are special: their content is the transcript, so they render
   INLINE as the rich transcript-first player (AttachmentCard → VoiceNotePlayer)
   instead of a compact chip you'd have to open. Every other attachment type
   keeps the Ben-approved compact chip row (preview-on-hover, open-in-viewer).
   Locked with Ben 2026-06-13. Drop-in replacement for <AttachmentChips/> at
   the message-bubble call sites. */
export function MessageAttachments({
  attachments,
  senderName,
  channel,
  createdAt,
  onOpen,
  summaryShownAbove = false,
  onSolidBubble = false,
}: {
  attachments: Attachment[];
  senderName: string;
  channel: string;
  createdAt: string;
  onOpen?: (att: Attachment) => void;
  /* Passed true by the client bubble when a real AI summary is already its
     headline — voice notes then fold their transcript behind a toggle. */
  summaryShownAbove?: boolean;
  /* True when the bubble is the solid outbound one — the voice player flips to
     white-alpha inks so it reads on #0A84FF. */
  onSolidBubble?: boolean;
}) {
  if (!attachments || attachments.length === 0) return null;
  const voice = attachments.filter((a) => attKind(a) === "audio");
  const rest = attachments.filter((a) => attKind(a) !== "audio");
  /* PLAIN photos/videos render as PICTURES inline (like every messenger), not a
     row of "JPG image" chips: ≥2 as a WhatsApp-style mosaic, exactly 1 as a
     single bounded thumbnail (SingleMedia). The message's own send-status chip
     lives in the bubble header, so neither needs a status footer here. Only
     plain media shows inline: a cert/stone-list image keeps its data-bearing
     chip (lab · carat, hover summary), and PDF/STL/other stay chips below.
     (Ben 2026-07-09 — supersedes the 2026-06-08 single-photo-as-chip.) */
  const media = rest.filter(isPlainMedia);
  const useMosaic = media.length >= 2;
  const single = !useMosaic && media.length === 1 ? media[0] : null;
  const chipRow = useMosaic || single ? rest.filter((a) => !isPlainMedia(a)) : rest;
  return (
    <div className="flex flex-col gap-1.5">
      {voice.map((a, i) => (
        <AttachmentCard
          key={a.id ?? a.fileName ?? `voice-${i}`}
          att={a}
          summaryShownAbove={summaryShownAbove}
          onSolidBubble={onSolidBubble}
        />
      ))}
      {useMosaic && (
        <MediaMosaic
          items={media.map((a, i) => ({ att: a, key: String(a.id ?? a.fileName ?? i) }))}
          onOpen={onOpen}
        />
      )}
      {single && <SingleMedia att={single} onOpen={onOpen} />}
      {chipRow.length > 0 && (
        <AttachmentChips
          attachments={chipRow}
          senderName={senderName}
          channel={channel}
          createdAt={createdAt}
          onOpen={onOpen}
        />
      )}
    </div>
  );
}
