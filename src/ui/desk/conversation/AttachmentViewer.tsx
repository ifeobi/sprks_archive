"use client";

/* ═══ AttachmentViewer — full-screen in-app attachment lightbox ═══
   Opening an attachment (from an in-feed chip or the Files & media gallery)
   opens this full-screen popup OVER the app — it never opens a new browser
   tab. A big centred preview (PDF / image / video / voice) with ‹ › side
   arrows + ← → keys + a bottom thumbnail strip pages through EVERY file in
   the thread, so you can flip a whole KYC bundle / cert + photo + invoice
   without leaving SPRKS. Download / open-in-tab stay as explicit buttons.

   Replaces the docked side panel — Ben wanted the extra space + a gallery
   filmstrip (2026-06-08). Supersedes Option C from the /preview round. */

import { useState, useEffect, useCallback } from "react";
import type { Attachment } from "@/data/conversations";
import { audioTranslationLang } from "@/data/conversations";
import {
  attKind,
  attName,
  attImageSrc,
  attDownloadHref,
  formatBytes,
  VoiceWaveform,
} from "@/ui/desk/conversation/AttachmentCard";
import { chipName, chipSummary, typeLabel } from "@/ui/desk/conversation/AttachmentChips";
/* Static import is cheap: ModelViewer's heavy three.js + rhino3dm imports live
   inside its effect, so they load only when a model is actually opened. */
import { ModelViewer } from "@/ui/desk/conversation/ModelViewer";
/* Static import is cheap: OfficeView's heavy parsers (docx-preview / xlsx /
   pptx-preview) live inside its effects, so they load only when a doc is opened. */
import { OfficeView } from "@/ui/desk/conversation/OfficeView";
import { decodeKindOf, useDecodedImage } from "@/ui/desk/conversation/imageDecode";
import { isTextLike, isOfficeLike } from "@/ui/desk/conversation/attachmentKinds";

function shortDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return (
    d.toLocaleDateString(undefined, { day: "2-digit", month: "short" }) +
    " " +
    d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
  );
}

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

/* small thumbnail for the bottom filmstrip */
function Thumb({ att, className = "" }: { att: Attachment; className?: string }) {
  const img = attImageSrc(att) ?? (attKind(att) === "image" ? attDownloadHref(att) : null);
  /* HEIC / undecodable image → fall back to the typeLabel chip, not a broken glyph. */
  const [failed, setFailed] = useState(false);
  if (img && !failed)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={img} alt="" onError={() => setFailed(true)} className={`object-cover ${className}`} />;
  const accent = accentFor(att);
  return (
    <div className={`grid place-items-center bg-gray-100 ${className}`}>
      <span className="text-[8px] font-bold px-1 py-0.5 rounded" style={{ background: `${accent}22`, color: accent }}>
        {typeLabel(att)}
      </span>
    </div>
  );
}

/* Text-like + office-like detection now lives in the shared `attachmentKinds`
   module (one source of truth for the full-screen viewer AND the in-feed inline
   expansion), imported above. */

/* Fetches a text file and shows it inline in a read-only scroll panel. Rendered
   as text content (never innerHTML), so an inbound file can't inject markup.
   Capped so a giant log can't freeze the tab. */
const TEXT_VIEW_MAX = 500_000; // ~500 KB of characters
function TextView({ href }: { href: string }) {
  const [text, setText] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [errored, setErrored] = useState(false);
  useEffect(() => {
    let active = true;
    fetch(href)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        if (!active) return;
        setTruncated(t.length > TEXT_VIEW_MAX);
        setText(t.slice(0, TEXT_VIEW_MAX));
      })
      .catch(() => active && setErrored(true));
    return () => {
      active = false;
    };
  }, [href]);
  return (
    <div className="bg-white rounded-lg shadow-2xl overflow-hidden flex flex-col" style={{ width: "min(900px, 100%)", height: "100%" }}>
      <pre className="flex-1 overflow-auto p-4 m-0 text-[12px] leading-relaxed text-gray-800 whitespace-pre-wrap break-words font-mono">
        {errored ? "Couldn't load this file." : text ?? "Loading…"}
      </pre>
      {truncated && (
        <div className="shrink-0 text-[10px] text-amber-700 bg-amber-50 border-t border-amber-100 px-4 py-1.5">
          Showing the first part of a large file — Download for the whole thing.
        </div>
      )}
    </div>
  );
}

/* the rendered file body, per type */
function ViewerBody({ att }: { att: Attachment }) {
  const k = attKind(att);
  const href = attDownloadHref(att);
  const img = attImageSrc(att) ?? (k === "image" ? href : null);
  /* Original-language transcript kept by the worker (ai-trust #1) — lets the
     operator read the speaker's real words, not just the English translation.
     Hook stays above the early returns (rules-of-hooks). */
  const audioOriginal = att.ai?.originalText?.trim();
  const [showOriginal, setShowOriginal] = useState(false);
  /* When the browser can't decode the file (an HEVC/AVI video), the <img>/
     <video> error — fall through to the honest "can't preview this format —
     download / open in tab" panel instead of a broken element. */
  const [mediaError, setMediaError] = useState(false);
  /* HEIC + TIFF (no native Chrome decoder) are decoded to an object URL on open;
     while decoding we show a quiet placeholder, on failure the honest fallback.
     Hook stays above the early returns (rules-of-hooks). */
  const dec = useDecodedImage(att);
  const decError = decodeKindOf(att) !== null && dec.failed;

  if (k === "image" && decodeKindOf(att) !== null) {
    if (dec.url)
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={dec.url} alt={attName(att)} className="max-w-full max-h-full object-contain rounded shadow-2xl" />;
    if (!dec.failed)
      return (
        <div className="px-6 py-10 bg-white rounded-lg shadow-2xl text-[12px] text-gray-400 flex items-center gap-2">
          <span className="w-3 h-3 rounded-full border-2 border-gray-300 border-t-gray-500 animate-spin" /> Decoding photo…
        </div>
      );
    /* decode failed → fall through to the honest fallback below */
  } else if (k === "image" && img && !mediaError) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={img} alt={attName(att)} onError={() => setMediaError(true)} className="max-w-full max-h-full object-contain rounded shadow-2xl" />;
  }

  if (k === "pdf" && href && !href.startsWith("data:") && !mediaError)
    /* Native browser PDF viewer — same render as opening the file, kept in
       SPRKS. No sandbox: it's the user's own document and Chrome's PDF
       plugin needs to run. A `data:` PDF (the storage-outage inline-base64
       path) won't render reliably in an iframe, so it short-circuits to the
       honest download card below instead of a blank box. */
    return (
      <div className="bg-white rounded-lg shadow-2xl overflow-hidden" style={{ width: "min(960px, 100%)", height: "100%" }}>
        <iframe title={attName(att)} src={href} onError={() => setMediaError(true)} className="w-full h-full border-0" />
      </div>
    );

  if (k === "audio" && href)
    return (
      <div className="w-full max-w-[520px] bg-white rounded-lg shadow-2xl border border-gray-200 p-5">
        <VoiceWaveform href={href} durationSec={att.durationSec} large />
        {att.ai?.extractedText &&
          (audioTranslationLang(att.ai) ? (
            /* Foreign note: extractedText is the English machine-translation,
               not the speaker's verbatim words — label it + point to the
               player above as the original. ai-honesty-labels Option C. */
            <div className="border-t border-gray-100 mt-4 pt-4">
              <div className="text-[9px] font-semibold uppercase tracking-wide text-sky-600 mb-1 flex items-center gap-1">
                <span aria-hidden>🌐</span> Auto-translated from {audioTranslationLang(att.ai)}
              </div>
              <div className="text-[12.5px] text-gray-600 leading-relaxed whitespace-pre-wrap">
                {att.ai.extractedText}
              </div>
              {audioOriginal ? (
                <div className="mt-1.5">
                  <button
                    type="button"
                    onClick={() => setShowOriginal((v) => !v)}
                    className="text-[10px] text-sky-600 hover:text-sky-700 font-medium inline-flex items-center gap-0.5"
                  >
                    ↳ {showOriginal ? "Hide original" : "Show original"}
                    <span className="text-gray-400 font-normal">· {audioTranslationLang(att.ai)}</span>
                  </button>
                  {showOriginal && (
                    <div className="mt-1 border-l-2 border-gray-200 pl-2 text-[12px] text-gray-500 italic leading-relaxed whitespace-pre-wrap">
                      {audioOriginal}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-[9px] text-gray-400 italic mt-1">
                  AI translation — play above to hear the original.
                </div>
              )}
            </div>
          ) : (
            <div className="text-[12.5px] text-gray-600 italic leading-relaxed border-t border-gray-100 mt-4 pt-4 whitespace-pre-wrap">
              &ldquo;{att.ai.extractedText}&rdquo;
              {att.ai.language && <span className="not-italic text-gray-400"> · {att.ai.language}</span>}
            </div>
          ))}
      </div>
    );

  if (k === "video" && href && !mediaError)
    // eslint-disable-next-line jsx-a11y/media-has-caption
    return <video src={href} controls preload="metadata" onError={() => setMediaError(true)} className="max-w-full max-h-full rounded shadow-2xl bg-black" />;

  if (k === "model" && href)
    /* Live 3D canvas (orbit / zoom / pan) — three.js + rhino3dm load lazily on
       open. ModelViewer renders its own honest Download fallback if it can't
       parse the file. */
    return <ModelViewer att={att} />;

  if (k !== "image" && k !== "pdf" && k !== "audio" && k !== "video" && k !== "model" && isOfficeLike(att) && href)
    /* Word / Excel / PowerPoint → rendered inline client-side (docx-preview /
       SheetJS / pptx-preview), lazy-loaded on open. OfficeView shows its own
       honest Download fallback for legacy/ODF formats or a file that won't parse. */
    return <OfficeView att={att} />;

  if (k !== "image" && k !== "pdf" && k !== "audio" && k !== "video" && isTextLike(att) && href)
    /* Plain-text files (txt / md / log / csv / code) shown inline, read-only. */
    return <TextView href={href} />;

  /* stl / other / no-bytes-yet / a format the browser can't decode — honest:
     no inline preview, but always a download + open-in-tab escape. */
  const undecodable = (mediaError || decError) && !!href; // a type the browser refused (incl. a HEIC/TIFF that wouldn't decode)
  return (
    <div className="text-center px-6 py-10 bg-white rounded-lg shadow-2xl">
      <div className="w-16 h-16 rounded-xl bg-gray-100 grid place-items-center mx-auto mb-3 text-gray-400 text-2xl">◈</div>
      <div className="text-[13px] font-medium text-gray-800 break-all max-w-[360px]">{attName(att)}</div>
      <div className="text-[11px] text-gray-400 mt-0.5">
        {k === "model" ? "3D model" : k.toUpperCase()} · {formatBytes(att.sizeBytes)}
        {href
          ? undecodable
            ? k === "image"
              ? " · can't show this format in the browser"
              : " · can't play this format in the browser"
            : " · can't preview this format here"
          : " · still processing — preview soon"}
      </div>
      {href && (
        <div className="mt-3 flex items-center justify-center gap-2">
          <a
            href={href}
            download={attName(att)}
            className="inline-block text-[11px] px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
          >
            Download
          </a>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block text-[11px] px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
          >
            Open in new tab
          </a>
        </div>
      )}
    </div>
  );
}

export function AttachmentViewer({
  attachments,
  startIndex,
  onClose,
  onReply,
  onComment,
  filingFor,
}: {
  attachments: Attachment[];
  startIndex: number;
  onClose: () => void;
  /** Reply to / comment on the SPECIFIC picture being viewed — resolves the
      current attachment's owning message (stamped `messageId`) so an operator
      can answer one photo out of a burst, not just the whole message. The
      caller anchors the composer; the viewer closes after firing. */
  onReply?: (messageId: string) => void;
  onComment?: (messageId: string) => void;
  /** Conversation-level filing (2026-07-04): resolve the CURRENT attachment to
      its needs-filing state. null → not fileable from here (outbound, or no
      exact filing key). Unfiled → a "File this" action (the caller opens the
      filing drawer; the viewer closes). Filed → a quiet "Filed ✓" mark. */
  filingFor?: (att: Attachment) => { filed: boolean; filedTo?: string; open: () => void } | null;
}) {
  const [i, setI] = useState(startIndex);
  const count = attachments.length;
  const att = attachments[i];
  const go = useCallback(
    (d: number) => setI((p) => (p + d + count) % count),
    [count],
  );

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [go, onClose]);

  if (!att) return null;
  const href = attDownloadHref(att);
  const msgId = att.messageId;
  const sum = chipSummary(att);
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const sideBtn =
    "w-10 h-10 shrink-0 grid place-items-center rounded-full bg-white/10 hover:bg-white/20 text-white text-2xl leading-none disabled:opacity-0";
  const actionCls =
    "text-[11px] px-2.5 py-1 rounded-md border border-white/25 text-white/80 hover:bg-white/10";

  return (
    /* Click the dark backdrop (anywhere not the chrome) to close. */
    <div className="fixed inset-0 z-[60] bg-black/85 flex flex-col" onClick={onClose} role="dialog" aria-modal="true" aria-label="Attachment viewer">
      {/* top bar */}
      <div className="shrink-0 h-12 flex items-center gap-3 px-4 text-white/90" onClick={stop}>
        <span className="text-[13px] font-medium truncate" title={attName(att)}>{chipName(att)}</span>
        {count > 1 && <span className="text-[11px] text-white/40 tabular-nums shrink-0">{i + 1} / {count}</span>}
        <div className="ml-auto flex items-center gap-2">
          {onReply && msgId && (
            <button
              type="button"
              onClick={() => { onReply(msgId); onClose(); }}
              className={actionCls}
              title="Reply to this picture"
            >
              ↩ Reply
            </button>
          )}
          {onComment && msgId && (
            <button
              type="button"
              onClick={() => { onComment(msgId); onClose(); }}
              className={actionCls}
              title="Comment internally on this picture"
            >
              Comment
            </button>
          )}
          {(() => {
            const f = filingFor?.(att);
            if (!f) return null;
            return f.filed ? (
              <span
                className="text-[11px] px-2.5 py-1 rounded-md border border-emerald-400/30 text-emerald-300/90"
                title={f.filedTo ? `Filed to ${f.filedTo}` : "Filed"}
              >
                Filed ✓
              </span>
            ) : (
              <button
                type="button"
                onClick={() => { f.open(); onClose(); }}
                className={actionCls}
                title="File this to a client + piece"
              >
                File this
              </button>
            );
          })()}
          {href && <a href={href} download={attName(att)} className={actionCls}>Download</a>}
          {href && <a href={href} target="_blank" rel="noopener noreferrer" className={actionCls}>Open in tab</a>}
          <button type="button" onClick={onClose} className="w-8 h-8 grid place-items-center rounded-md text-white/70 hover:bg-white/10 text-xl leading-none" aria-label="Close">×</button>
        </div>
      </div>

      {/* preview row: ‹ arrow · big preview + caption · › arrow */}
      <div className="flex-1 flex items-center min-h-0 px-3">
        <button type="button" onClick={(e) => { stop(e); go(-1); }} className={sideBtn} disabled={count < 2} aria-label="Previous">‹</button>
        <div className="flex-1 h-full min-w-0 py-3 px-3 flex flex-col">
          <div className="flex-1 min-h-0 grid place-items-center" onClick={stop}>
            {/* Key by attachment so per-attachment state (the "show original"
                toggle + the decode-error fallback) resets when paging to a
                different file. Include the paging index + name so worker
                attachments that lack a stable `id` still remount per file
                (else a HEIC/unsupported video's error state would leak onto the
                next no-id file and hide its valid preview). */}
            <ViewerBody key={`${i}-${att.id ?? attName(att)}`} att={att} />
          </div>
          <div className="shrink-0 text-center mt-3 px-4" onClick={stop}>
            <span className={`text-[12.5px] ${sum.pending ? "italic text-white/45" : "text-white/85"}`}>
              {sum.pending ? sum.text : `✦ ${sum.text}`}
            </span>
            <div className="text-[10.5px] text-white/40 mt-0.5" suppressHydrationWarning>
              {[shortDate(att.createdAt), formatBytes(att.sizeBytes)].filter(Boolean).join(" · ")}
            </div>
          </div>
        </div>
        <button type="button" onClick={(e) => { stop(e); go(1); }} className={sideBtn} disabled={count < 2} aria-label="Next">›</button>
      </div>

      {/* bottom filmstrip */}
      {count > 1 && (
        <div className="shrink-0 h-[72px] flex items-center gap-2 px-4 overflow-x-auto justify-center" onClick={stop}>
          {attachments.map((a, idx) => (
            <button
              key={a.id ?? a.fileName ?? idx}
              type="button"
              onClick={() => setI(idx)}
              title={chipName(a)}
              className={`h-12 w-12 shrink-0 rounded-md overflow-hidden border-2 transition ${idx === i ? "border-gray-300 ring-2 ring-accent-ring/40" : "border-white/15 opacity-55 hover:opacity-100"}`}
            >
              <Thumb att={a} className="w-full h-full" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
