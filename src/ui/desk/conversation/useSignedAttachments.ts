"use client";

/* useSignedAttachments — turn a message's private-bucket attachments into
 * viewable media.
 *
 * Why this exists:
 *   Worker-ingested inbound media (email/WhatsApp photos, PDFs, voice
 *   notes) and AI-sent outbound media are stored in the private
 *   `email-attachments` Supabase bucket. The message row keeps only
 *   metadata + a `storagePath` (migration 0048) — NO inline bytes, NO
 *   url. AttachmentCard can render bytes (compose-time data-URI uploads)
 *   or http urls, but it can't reach a private bucket, so those
 *   attachments showed a blank placeholder / non-openable card.
 *
 *   This hook mints a short-lived signed URL for every storagePath-only
 *   attachment and injects it onto `.url`, so AttachmentCard's existing
 *   image / pdf / audio / video / file rendering lights up with zero
 *   changes to the card itself.
 *
 * Cost discipline:
 *   - Attachments that already carry usable bytes (data-URI, http, inline
 *     base64 — demo/seed/compose rows) pass through untouched.
 *   - When nothing needs signing, the SAME array reference is returned and
 *     NO network call is made — the common no-media bubble pays nothing.
 *   - Signing runs once per distinct set of storage paths (keyed), so a
 *     re-render from the resulting state update does not refetch.
 *   - THREAD BATCH (2026-07-24): inside a ConversationPanel every message
 *     bubble used to fire its OWN signing RPC while the panel ALSO batch-
 *     signed the whole thread — a 20-image thread hit the storage signer
 *     ~20 times plus a duplicate panel batch. Bubbles now read a single
 *     thread-level signed map (ThreadSignedUrlContext) the panel builds in
 *     ONE batched call, so an open fires ~1 signing call, not ~N. */

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Attachment } from "@/data/conversations";
import { getAttachmentSignedUrls } from "@/logic/api/attachments";

/* Worker-ingested attachments arrive in the channel NormalizedAttachment
 * shape — { filename, mimeType, sizeBytes, storagePath } — which the UI
 * Attachment type doesn't formally declare. Read the extra fields through
 * this loose view; this is a system boundary (data written by the worker). */
type LooseAtt = Attachment & { storagePath?: string; inlineBase64?: string };

/** True when the attachment can already be rendered/opened without a
 *  signed URL — a data:/http(s)/blob: url, or inline base64 bytes. */
function hasUsableSrc(a: LooseAtt): boolean {
  if (typeof a.url === "string" && /^(?:https?:|data:|blob:)/.test(a.url)) return true;
  if (typeof a.inlineBase64 === "string" && a.inlineBase64.length > 0) return true;
  return false;
}

function storagePathOf(a: LooseAtt): string {
  return typeof a.storagePath === "string" ? a.storagePath.trim() : "";
}

/** The worker-generated thumbnail sibling path, if this attachment carries one.
 *  It always lives in the same private bucket as the original, so it always
 *  needs signing when present. */
function thumbPathOf(a: Attachment): string {
  return typeof a.thumbPath === "string" ? a.thumbPath.trim() : "";
}

/** True when this attachment needs a signed URL before it can render. */
function needsSigning(a: Attachment): boolean {
  const la = a as LooseAtt;
  return !hasUsableSrc(la) && storagePathOf(la).length > 0;
}

/** Every private-bucket path a set needs signed: the originals that need a
 *  signed URL PLUS any worker-generated thumbnail siblings. Deduped, so a path
 *  shared across bubbles/messages — or a repeated thumb — signs exactly once.
 *  This is the seam that keeps a thread open at ONE batched signing call even
 *  now that tiles paint thumbnails (the thumb URLs ride the same createSignedUrls
 *  trip as the originals). Exported for tests. */
export function signablePathsOf(attachments: Attachment[]): string[] {
  const paths = new Set<string>();
  for (const a of attachments) {
    if (needsSigning(a)) {
      const p = storagePathOf(a as LooseAtt);
      if (p) paths.add(p);
    }
    const tp = thumbPathOf(a);
    if (tp) paths.add(tp);
  }
  return Array.from(paths);
}

/** Stable empty array — passing this to a signer means "nothing to sign" while
 *  keeping a constant identity so no effect churns. */
const NO_ATTACHMENTS: Attachment[] = [];

/* ── Signing primitive: attachments → { storagePath: signedUrl } map ──
   Signs every private-bucket-only path in ONE batched createSignedUrls call,
   re-signs ~5 min before the 1h TTL, and retries a transient failure. Paths are
   deduped so one path repeated across attachments is signed once. */
export function useSignedAttachmentMap(
  attachments: Attachment[],
): Record<string, string> {
  /* Distinct set of paths needing signing — originals AND worker thumbnail
     siblings — deduped (a path repeated across bubbles/messages signs once);
     recomputed each render — cheap. One batched call still covers the whole
     thread. */
  const pathsToSign = signablePathsOf(attachments);

  /* Stable key so the effect only refetches when the actual set of paths
     changes — not on every render, and not when our own setState fires. The
     key is ONLY a change-detector: the effect signs the real `pathsRef`
     array, never a re-split of this string, because a storagePath can legally
     contain the join delimiter and splitting it back apart would corrupt the
     path (and sign the wrong file). */
  const signKey = pathsToSign.join("|");
  const pathsRef = useRef<string[]>(pathsToSign);
  pathsRef.current = pathsToSign;

  const [urlMap, setUrlMap] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paths = pathsRef.current;
    if (paths.length === 0) {
      setUrlMap((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    /* Sign now, then re-sign ~5 min before the 1h TTL expires. Without this,
       a thread left open longer than the TTL keeps stale tokens and every
       image/audio/video 403s mid-session. The interval stays below
       DEFAULT_TTL_SECONDS (3600) in logic/api/attachments.ts — keep in sync
       if that TTL changes. Only runs while the component is mounted. */
    const RESIGN_MS = 55 * 60 * 1000;
    /* A transient signing failure (network/env blip) shouldn't strand media
       on an expiring URL for the full window — retry soon instead. */
    const RETRY_MS = 60 * 1000;
    const sign = async () => {
      const signed = await getAttachmentSignedUrls(paths);
      if (cancelled) return;
      const allOk = paths.every((_, i) => !!signed[i]);
      /* Merge, don't replace: prefer the freshly-signed URL but keep the prior
         one for any path that failed this round, so a transient miss doesn't
         blank already-rendered media. Built from the CURRENT paths only, so
         URLs from a previous attachment set don't accumulate. */
      setUrlMap((prev) => {
        const next: Record<string, string> = {};
        paths.forEach((p, i) => {
          const carried = signed[i] || prev[p];
          if (carried) next[p] = carried;
        });
        return next;
      });
      timer = setTimeout(() => void sign(), allOk ? RESIGN_MS : RETRY_MS);
    };
    void sign();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [signKey]);

  return urlMap;
}

/** Inject signed URLs from a path→url map onto attachments. PURE. Returns the
 *  SAME array reference when nothing is signable (the old no-op fast path);
 *  otherwise a mapped array where each private-bucket attachment whose URL is
 *  known gets `.url`, and every other attachment (already-usable, or not yet
 *  signed) passes through untouched so its card keeps its graceful placeholder
 *  until the URL arrives or if signing fails. */
export function applySignedUrls(
  attachments: Attachment[],
  urlMap: Record<string, string>,
): Attachment[] {
  // Signable = the original needs a signed URL, OR the attachment carries a
  // worker thumbnail sibling to sign. When neither is true anywhere, return the
  // SAME array reference (the no-op fast path — the common no-media bubble).
  if (!attachments.some((a) => needsSigning(a) || thumbPathOf(a).length > 0)) {
    return attachments;
  }
  return attachments.map((a) => {
    const la = a as LooseAtt;
    const p = storagePathOf(la);
    const tp = thumbPathOf(a);
    const nextUrl = p && !hasUsableSrc(la) && urlMap[p] ? urlMap[p] : undefined;
    const nextThumb = tp && urlMap[tp] ? urlMap[tp] : undefined;
    // Untouched (neither the original nor the thumb resolved this round) → keep
    // the same object so its card holds its graceful placeholder and React sees
    // a stable identity.
    if (nextUrl === undefined && nextThumb === undefined) return a;
    const out: Attachment = { ...a };
    if (nextUrl !== undefined) out.url = nextUrl;
    if (nextThumb !== undefined) out.thumbUrl = nextThumb;
    return out;
  });
}

/** Per-message signing — filing tray / filing drawer / preview surfaces, and
 *  the fallback when a bubble renders OUTSIDE a thread. Behaviour identical to
 *  before: mint signed URLs for this set, inject them, no-op when nothing needs
 *  signing. */
export function useSignedAttachments(attachments: Attachment[]): Attachment[] {
  const urlMap = useSignedAttachmentMap(attachments);
  return applySignedUrls(attachments, urlMap);
}

/* ── Thread-level batch (2026-07-24) ──
   ConversationPanel signs EVERY attachment across the open thread in ONE
   batched call (useSignedAttachmentMap) and provides the resulting path→url map
   here. Each message bubble reads it instead of firing its own signing RPC, so
   an open with N image bubbles fires ~1 signing call, not ~N + a duplicate
   panel batch. `null` = not inside a panel (preview / Combine transcript / any
   standalone bubble) → the bubble signs its own set. */
export const ThreadSignedUrlContext = createContext<Record<string, string> | null>(
  null,
);

/** Bubble-side signer. Uses the thread-level batched map when rendered inside a
 *  ConversationPanel; otherwise signs this bubble's own attachments. Hook order
 *  is stable — the context read AND the own-signer both run every render; inside
 *  a panel the own-signer is handed NO_ATTACHMENTS so it does ZERO network work,
 *  and the returned attachments come from the shared thread map. */
export function useThreadSignedAttachments(
  attachments: Attachment[],
): Attachment[] {
  const threadMap = useContext(ThreadSignedUrlContext);
  const ownSigned = useSignedAttachments(threadMap ? NO_ATTACHMENTS : attachments);
  return threadMap ? applySignedUrls(attachments, threadMap) : ownSigned;
}
