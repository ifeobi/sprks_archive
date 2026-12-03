/* ═══ forwardBundle — build the outbound payload for forwarding a supplier's
   stone to a buyer ═══

   When a broker forwards a stone a supplier sent (a photo/video + a certificate
   + a price) on to a buyer, the files are RE-SENT by reference: each carries the
   `storagePath` it already has in the shared `email-attachments` bucket, so the
   worker downloads + re-sends the original bytes — no re-upload, no re-download
   in the browser (mirrors uploadOutboundAttachments' pass-through path).

   Two things this pure function gets right so the buyer thread looks clean:

   1. ORDER. The WhatsApp send adapter sends a single queued message's
      attachments sequentially in array order, and the text body rides as the
      FIRST media's caption (image/video). So we put media (photo/video) first
      and documents (the cert PDF) after — the buyer sees the stone with its
      price, then the certificate. One queued message = one socket = guaranteed
      order (no fragile per-row staggering).

   2. PRIVACY. A supplier's original filename can name the supplier or their
      cost (e.g. "ACME-SUPPLIER-cost.pdf") and a document's filename is visible
      to the recipient on WhatsApp. We NEUTRALISE every filename to a generic
      stone-neutral name so forwarding never leaks who the stone came from.

   Pure: no React, no store, no I/O — unit-testable in isolation. */

export interface ForwardSourceAttachment {
  /** Path in the shared `email-attachments` bucket (worker re-downloads this). */
  storagePath: string;
  mimeType: string;
  sizeBytes?: number;
}

/** The shape both worker send adapters consume from `pending_messages.attachments`
    (= OutboundStoredAttachment / StoredAttachment). */
export interface ForwardBundleAttachment {
  storagePath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ForwardBundle {
  attachments: ForwardBundleAttachment[];
  /** The price / note — sent as the caption on the first photo/video. */
  body: string;
}

type Kind = "image" | "video" | "audio" | "doc";

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/3gpp": "3gp",
  // Voice notes + audio. WhatsApp voice notes arrive as audio/ogg (opus); the
  // worker re-sends audio/ogg|opus with ptt:true so they render as a real voice
  // note. Keep the true extension so the buyer's player opens it.
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "weba",
  "application/pdf": "pdf",
  // Document certs are NOT always PDF — map the common ones so the buyer's file
  // opens. Forcing '.pdf' on a docx/xlsx/STL gave them bytes that wouldn't open.
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/zip": "zip",
  "model/stl": "stl",
  "application/sla": "stl",
  "application/vnd.ms-pki.stl": "stl",
};

function kindOf(mime: string): Kind {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "doc";
}

/** Send order: media (photo/video, which carry the caption) first, then voice
    notes, then documents. Stable within a kind so the operator's selection
    order is otherwise preserved. The worker sends a message's attachments in
    array order, so this is the order the recipient sees. */
function rank(mime: string): number {
  const k = kindOf(mime);
  if (k === "doc") return 2;
  if (k === "audio") return 1;
  return 0;
}

function baseFor(kind: Kind): string {
  return kind === "image"
    ? "photo"
    : kind === "video"
      ? "video"
      : kind === "audio"
        ? "voice-note"
        : "certificate";
}

function extFor(mime: string, kind: Kind): string {
  /* Strip MIME parameters before the lookup — a WhatsApp voice note arrives as
     `audio/ogg; codecs=opus`, and the full string would miss the table and fall
     to the (lossy) fallback, misnaming parameterised audio/webm + PDFs. */
  const m = (mime || "").toLowerCase().split(";")[0].trim();
  const known = EXT_BY_MIME[m];
  if (known) return known;
  if (kind === "image") return "jpg";
  if (kind === "video") return "mp4";
  if (kind === "audio") return "ogg";
  /* Unknown doc mime: NEVER force 'pdf' (that mislabels docx/xlsx/STL/octet-stream
     bytes as a PDF that won't open). Derive a clean extension from the mime subtype
     when it's a short token (application/rtf → rtf), else a neutral 'bin'. We do
     NOT fall back to the source's original filename — it can name the supplier or
     their cost, the exact leak this module neutralises. */
  const subtype = (m.split("/")[1] ?? "").replace(/^x-/, "").replace(/[^a-z0-9]/g, "");
  return subtype && subtype.length <= 5 ? subtype : "bin";
}

/**
 * Build the `{ attachments, body }` for one forwarded bundle.
 *
 * @param sources stored attachments to forward (each must carry a storagePath)
 * @param priceText the price / note shown to the buyer (caption on the photo)
 */
export function buildForwardBundle(
  sources: ForwardSourceAttachment[],
  priceText: string,
): ForwardBundle {
  const ordered = [...sources]
    .filter((s) => typeof s?.storagePath === "string" && s.storagePath.trim() !== "")
    /* Stable sort: media before docs, original order kept inside each group. */
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s.mimeType) - rank(b.s.mimeType) || a.i - b.i)
    .map((x) => x.s);

  const perBaseCount: Record<string, number> = {};
  const attachments: ForwardBundleAttachment[] = ordered.map((s) => {
    const kind = kindOf(s.mimeType);
    const base = baseFor(kind);
    const n = (perBaseCount[base] = (perBaseCount[base] ?? 0) + 1);
    const ext = extFor(s.mimeType, kind);
    const filename = n > 1 ? `${base}-${n}.${ext}` : `${base}.${ext}`;
    return {
      storagePath: s.storagePath.trim(),
      filename,
      mimeType: s.mimeType || "application/octet-stream",
      sizeBytes: s.sizeBytes ?? 0,
    };
  });

  return { attachments, body: (priceText ?? "").trim() };
}
