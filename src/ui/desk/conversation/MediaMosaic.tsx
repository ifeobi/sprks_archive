"use client";

/* ═══ MediaMosaic — WhatsApp-style aspect-aware media collage ═══
   A burst of photos/videos rendered as ONE compact collage instead of a stack
   of "JPG image" chips or one bubble per photo. Tile spans vary by count
   (1 = full, 2 = halves, 3 = hero + two stacked, 4 = 2×2, 5 = 3+2, 6 = 2×3);
   7+ shows 6 tiles with a "+N" overlay on the last. Total height is constant
   (~176px) regardless of count, so a 10-photo burst takes no more room than 2.

   Pure + presentational — no store/auth dependency, so it renders identically
   in a bubble, an album, or a no-auth preview. Images use <img>; videos use a
   real <video> first-frame poster + a play badge (clicking opens the viewer,
   which plays with controls). Reuses the shared attachment helpers verbatim so
   kind-detection + URL resolution match the rest of the feed.

   Used by:
     - MessageAttachments (one message with ≥2 image/video attachments)
     - PhotoAlbumBubble    (a folded run of consecutive media-only messages)
   Locked with Ben 2026-06-23 (Option B from the media-burst /preview). */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Attachment } from "@/data/conversations";
import {
  attKind,
  attImageSrc,
  attDownloadHref,
  attName,
} from "@/ui/desk/conversation/AttachmentCard";
import { decodeKindOf, useDecodedImage } from "@/ui/desk/conversation/imageDecode";
import { useInlineWake } from "@/ui/desk/conversation/inlineMediaGovernor";
import { useZoomPan } from "@/ui/desk/conversation/useZoomPan";
import { thumbSrc, thumbFirstSrc, reservedAspect } from "@/ui/desk/conversation/mediaThumb";

/* Corner control that opens the full-screen viewer from a live tile — the
   "enlarge" escape that used to be the tile's ONLY gesture. Hover-revealed on a
   mouse (stays uncluttered), but ALWAYS visible on a touch screen — there's no
   hover on a phone, so a hover-only escape would be unreachable there. */
function ExpandBadge({ onOpen, size = 22 }: { onOpen: () => void; size?: number }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className="absolute top-1 right-1 z-10 grid place-items-center rounded-md bg-black/45 text-white opacity-0 transition-opacity group-hover/tile:opacity-100 group-hover/single:opacity-100 focus:opacity-100 [@media(pointer:coarse)]:opacity-100"
      style={{ width: size, height: size }}
      title="Open full screen"
      aria-label="Open full screen"
    >
      <svg width={size * 0.55} height={size * 0.55} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
      </svg>
    </button>
  );
}

/* A "plain" photo/video: image OR video carrying NO structured cert/stone data.
   A cert screenshot or graded-stone image renders a data-bearing chip (lab ·
   carat · colour, "Stone list · N") + hover summary — folding it into an
   anonymous mosaic would hide that read. Shared by the album detector
   (SingleStreamChat) and the in-bubble path (MessageAttachments) so both keep
   data-bearing media as chips and only mosaic the plain media. */
export function isPlainMedia(att: Attachment): boolean {
  const k = attKind(att);
  if (k !== "image" && k !== "video") return false;
  /* A file the worker couldn't store has NO bytes — a mosaic/album tile
     would render an empty/broken frame. Keep it out of the collage so it falls
     to the honest amber "not stored" chip instead. */
  const f = att as { tooLarge?: boolean; uploadFailed?: boolean };
  if (f.tooLarge === true || f.uploadFailed === true) return false;
  const sd = (att as { ai?: { structuredData?: Record<string, unknown> } }).ai
    ?.structuredData;
  if (
    sd &&
    (sd.kind === "cert" || sd.kind === "stone-list" || (sd.lab && sd.carat))
  )
    return false;
  return true;
}

/* A WhatsApp "GIF": a video the worker flagged `isGif` (gifPlayback) — a silent,
   looping MP4. These autoplay + loop muted in the feed (WhatsApp parity) instead
   of the tap-to-play poster every other video gets. A file too large to store has
   no bytes to loop, so it falls back to the normal (honest) card. */
export function attIsGif(att: Attachment): boolean {
  return (
    attKind(att) === "video" &&
    (att as { isGif?: boolean }).isGif === true &&
    (att as { tooLarge?: boolean }).tooLarge !== true
  );
}

export type MosaicItem = {
  att: Attachment;
  /** DOM id for the tile so a quoted-reply / event-rail jump still resolves to
      the exact source message (only the FIRST tile of a given message gets one). */
  anchorId?: string;
  /** Stable React key (falls back to att.id / index). */
  key?: string;
};

/* [colSpan, rowSpan] per tile on a 6-column × 2-row grid. */
const PATTERNS: Record<number, Array<[number, number]>> = {
  1: [[6, 2]],
  2: [[3, 2], [3, 2]],
  3: [[3, 2], [3, 1], [3, 1]],
  4: [[3, 1], [3, 1], [3, 1], [3, 1]],
  5: [[2, 1], [2, 1], [2, 1], [3, 1], [3, 1]],
  6: [[2, 1], [2, 1], [2, 1], [2, 1], [2, 1], [2, 1]],
};

/* Roomy, bounded width — fills most of the conversation column without a single
   photo going billboard-huge. Tiles scale square-ish: the grid is 2 rows of 1fr
   inside a per-count aspect-ratio box, so widening the mosaic grows the tiles
   instead of stretching them. (A fixed width also avoids the w-full-inside-an
   -inline-block collapse that rendered the mosaic as a ~100px sliver.) */
export const MOSAIC_W = 480;
const ASPECT: Record<number, string> = {
  1: "4 / 3",
  2: "2 / 1",
  3: "1 / 1",
  4: "1 / 1",
  5: "3 / 2",
  6: "3 / 2",
};
/** Tiles shown before the rest collapse behind a "+N" overlay. Exported so a
    caller folding many messages (PhotoAlbumBubble) can keep its jump-anchor
    bookkeeping in sync with what actually renders. */
export const MOSAIC_MAX_VISIBLE = 6;

function fmtDuration(sec: number | undefined): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function PlayBadge({ small }: { small?: boolean }) {
  const d = small ? 28 : 36;
  return (
    <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
      <span
        className="rounded-full bg-black/55 flex items-center justify-center"
        style={{ width: d, height: d }}
      >
        <svg width={small ? 13 : 16} height={small ? 13 : 16} viewBox="0 0 16 16" fill="white" aria-hidden="true">
          <path d="M5 3.5v9l8-4.5z" />
        </svg>
      </span>
    </span>
  );
}

/* Hover-to-enlarge — a floating peek of a photo (or a video's poster frame) so an
   operator can glance at it without clicking open the full-screen viewer. FIXED
   portal into `.sprks-root` (same anti-shake approach as the chip hover: an
   absolute child would grow the feed scroller and loop). pointer-events:none so
   it never eats the hover. A peek, not a full view — kept modest (Ben 2026-06-29:
   the old 760 cap read as "too large"); clicking the chip still opens it big. */
export function HoverEnlarge({ src, anchor, video = false }: { src: string; anchor: DOMRect; video?: boolean }) {
  /* Hook first, before the SSR early-return, so the order never changes. Reset
     per hover happens naturally: the caller unmounts this on mouse-leave. */
  const [failed, setFailed] = useState(false);
  if (typeof document === "undefined") return null;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const maxW = Math.min(vw * 0.7, 420);
  const maxH = Math.min(vh * 0.7, 420);
  // Left-anchor to the tile, clamped so the box never runs off either edge.
  const left = Math.max(8, Math.min(anchor.left, vw - maxW - 8));
  // Prefer just below the tile; flip above when there isn't room below.
  let top = anchor.bottom + 10;
  if (top + maxH > vh - 8) top = Math.max(8, anchor.top - 10 - maxH);
  const root = document.querySelector(".sprks-root") ?? document.body;
  /* If the browser can't decode the media — an unplayable codec (avi / mkv /
     HEVC-in-mov) or an expired / 404 signed URL — show an honest poster instead
     of a black box (video) or a broken-image glyph (photo). Every sibling
     surface (mosaic Tile, ImageCard, VideoCard) guards this; this peek must too. */
  const content = failed ? (
    video ? (
      <span
        className="flex flex-col items-center justify-center gap-2 rounded-lg shadow-2xl ring-1 ring-black/10 bg-gray-900 text-gray-300"
        style={{ width: Math.min(maxW, 240), height: Math.min(maxH, 150) }}
      >
        <span className="rounded-full bg-white/15 flex items-center justify-center" style={{ width: 40, height: 40 }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="white" aria-hidden="true">
            <path d="M5 3.5v9l8-4.5z" />
          </svg>
        </span>
        <span className="text-[11px]">Video — open to play</span>
      </span>
    ) : (
      <span
        className="flex flex-col items-center justify-center gap-2 rounded-lg shadow-2xl ring-1 ring-black/10 bg-white border border-gray-200 text-gray-400"
        style={{ width: Math.min(maxW, 220), height: Math.min(maxH, 140) }}
      >
        <svg width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <path d="M21 15l-5-5L5 21" />
        </svg>
        <span className="text-[11px]">Preview unavailable</span>
      </span>
    )
  ) : video ? (
    <span className="relative block">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- muted poster-frame peek; playback happens in the viewer */}
      <video
        src={src}
        muted
        playsInline
        preload="metadata"
        /* nudge to the first real frame so the peek shows a poster, not black */
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (v.currentTime === 0) {
            try {
              v.currentTime = 0.1;
            } catch {
              /* seeking not ready — the play badge still marks it a video */
            }
          }
        }}
        onError={() => setFailed(true)}
        style={{ maxWidth: maxW, maxHeight: maxH }}
        className="block rounded-lg shadow-2xl ring-1 ring-black/10 bg-black object-contain"
      />
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-full bg-black/55 flex items-center justify-center" style={{ width: 44, height: 44 }}>
          <svg width="18" height="18" viewBox="0 0 16 16" fill="white" aria-hidden="true">
            <path d="M5 3.5v9l8-4.5z" />
          </svg>
        </span>
      </span>
    </span>
  ) : (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={src}
      alt=""
      onError={() => setFailed(true)}
      style={{ maxWidth: maxW, maxHeight: maxH }}
      className="block rounded-lg shadow-2xl ring-1 ring-black/10 bg-white object-contain"
    />
  );
  return createPortal(
    <div style={{ position: "fixed", top, left, zIndex: 70, pointerEvents: "none" }}>
      {content}
    </div>,
    root,
  );
}

/* ═══ InlineVideo — a video that PLAYS in the tile ═══
   One persistent <video> element: a muted first-frame poster until tapped, then
   the SAME element gains native controls and plays. Playing the existing element
   from inside the tap handler keeps the browser's user-activation, so it starts
   even unmuted — a freshly-mounted `autoPlay` element is blocked by autoplay
   policy. Governed by the shared wake registry (caps concurrent players;
   auto-sleeps when scrolled far away), and pauses cleanly on sleep. `fill` covers
   the whole cell (a mosaic tile); otherwise it's the lone-video bounded box. */
function InlineVideo({
  href,
  name,
  dur,
  fill,
  onOpen,
  onError,
}: {
  href: string;
  name: string;
  dur?: string;
  fill?: boolean;
  onOpen: () => void;
  onError: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const { active, wake } = useInlineWake("video", wrapRef);

  /* Pause when the governor sleeps this tile (cap eviction / scrolled far away).
     The declarative muted/controls follow `active`; this only stops playback. */
  useEffect(() => {
    const v = videoRef.current;
    if (!v || active) return;
    try {
      v.pause();
    } catch {
      /* element torn down */
    }
  }, [active]);

  /* Tap to play: wake, then play the SAME element synchronously in the gesture.
     At this instant the element is still `muted` (React hasn't re-rendered yet),
     so play() is always allowed; the re-render then unmutes a playing video,
     which no policy blocks. */
  const start = () => {
    wake();
    const v = videoRef.current;
    if (v) {
      const p = v.play();
      if (p && typeof p.catch === "function")
        p.catch(() => {
          /* still blocked (rare) — the native controls are right there to tap */
        });
    }
  };

  return (
    <div ref={wrapRef} className={`relative ${fill ? "h-full w-full" : "block"} group/tile group/single`}>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- inbound clip, no captions track */}
      <video
        ref={videoRef}
        src={href}
        muted={!active}
        controls={active}
        playsInline
        preload="metadata"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (!active && v.currentTime === 0) {
            try {
              v.currentTime = 0.1;
            } catch {
              /* not seekable yet — the play badge still marks it a video */
            }
          }
        }}
        onError={onError}
        className={fill ? "absolute inset-0 h-full w-full object-cover" : "block"}
        /* Non-fill (lone clip): bound the video's OWN height (not just the wrapper's
           overflow-clip) so a tall portrait phone video keeps its native control bar
           visible — height:auto + maxHeight shrinks it aspect-true, never cropped. */
        style={fill ? undefined : { width: "100%", maxWidth: SINGLE_MAX_W, maxHeight: SINGLE_MAX_H, height: "auto" }}
      />
      {!active && (
        <button
          type="button"
          onClick={start}
          className="absolute inset-0 cursor-pointer"
          title={`Play ${name}`}
          aria-label={`Play ${name}`}
        >
          <PlayBadge small={fill} />
        </button>
      )}
      <ExpandBadge onOpen={onOpen} size={fill ? 22 : 24} />
      {!active && dur && (
        <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1 text-[9px] font-medium leading-tight text-white pointer-events-none">
          {dur}
        </span>
      )}
    </div>
  );
}

/* ═══ InlineGif — a WhatsApp "GIF" that AUTOPLAYS + loops in the feed ═══
   A GIF arrives as a silent MP4 flagged `isGif`. Unlike a normal clip (poster +
   play badge, tap to play), it loops muted on its own the moment it scrolls into
   view — WhatsApp parity. Still governed: it's a real <video> decode, so the
   shared wake registry (kind "gif", auto-wake) caps how many run at once and
   freezes the overflow to a poster; it auto-sleeps when scrolled away. No
   controls, no play badge — just a small "GIF" tag and the ⤢ enlarge escape.
   `fill` covers a mosaic cell; otherwise it's the lone-clip bounded box. */
function InlineGif({
  href,
  fill,
  onOpen,
  onError,
}: {
  href: string;
  fill?: boolean;
  onOpen: () => void;
  onError: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  /* Autoplay REFUSED (iOS Low Power Mode / an embedded webview still blocks a
     muted loop). Without this the GIF would sit frozen with no controls and no
     badge — silently dead. Falling back to a tap-to-play badge keeps it
     playable instead of hiding the failure (Codex review 2026-07-25). The badge
     tracks CONFIRMED playback: it clears only when a play() actually resolves
     (so a still-refused retry keeps it), and a later successful autoplay —
     scroll out/in, a user gesture elsewhere, a signed-URL refresh — clears a
     stale badge instead of leaving it over a running GIF (review round 2). */
  const [blocked, setBlocked] = useState(false);
  /* `noQueue: blocked` keeps a refused tile out of the freed-slot queue, so a
     refuse-everything environment can't promotion-loop (see the governor). */
  const { active, wake, sleep } = useInlineWake("gif", wrapRef, { auto: true, noQueue: blocked });

  /* A refusal (not AbortError — that's a pause/src-swap racing the play, a
     normal interruption) shows the badge AND releases the governor slot: a
     frozen tile must never hold a slot it can't use, or it evicts genuinely
     playing GIFs while showing nothing (review round 3). */
  const refuse = (err: unknown) => {
    const name = (err as { name?: string } | null)?.name;
    if (name === "AbortError") return;
    setBlocked(true);
    sleep();
  };

  /* Play while awake (visible + under the concurrency cap), pause otherwise.
     `href` is a deliberate dependency: signed attachment URLs are re-minted
     every 55 minutes, and swapping a <video>'s src RESETS it to paused — an
     `active`-only effect would leave a long-open thread's GIF frozen. */
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (active) {
      const p = v.play();
      if (p && typeof p.then === "function") {
        p.then(() => setBlocked(false)).catch(refuse);
      }
    } else {
      try {
        v.pause();
      } catch {
        /* element torn down */
      }
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps -- refuse is stable-enough (setState + sleep, both stable); listing it would re-run playback every render */
  }, [active, href]);

  /* Tap fallback for a refused autoplay. `wake()` first, so the tile re-enters
     the GOVERNOR (registration + cap + scroll-away pause) instead of playing
     ungoverned — an evicted-but-blocked tile tapped directly would otherwise
     keep decoding off the books (review round 2). Playing the still-muted
     element synchronously inside the gesture keeps the user activation, same
     trick as InlineVideo. The badge clears only when playback truly starts;
     a retry that's STILL refused undoes the wake so the dead tile doesn't
     hold (or steal) a slot (review round 3). */
  const startBlocked = () => {
    wake();
    const v = videoRef.current;
    if (!v) return;
    const p = v.play();
    if (p && typeof p.then === "function") {
      p.then(() => setBlocked(false)).catch(refuse);
    } else {
      /* ancient browsers: play() returns undefined — assume it started */
      setBlocked(false);
    }
  };

  return (
    <div ref={wrapRef} className={`relative ${fill ? "h-full w-full" : "block"} group/tile group/single`}>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- muted looping GIF, no audio track */}
      <video
        ref={videoRef}
        src={href}
        muted
        loop
        playsInline
        preload="metadata"
        onLoadedMetadata={(e) => {
          /* Seek off frame-0 so a not-yet-woken GIF shows a real poster, not black. */
          const v = e.currentTarget;
          if (!active && v.currentTime === 0) {
            try {
              v.currentTime = 0.1;
            } catch {
              /* not seekable yet — the GIF tag still marks it */
            }
          }
        }}
        onError={onError}
        className={fill ? "absolute inset-0 h-full w-full object-cover" : "block"}
        style={fill ? undefined : { width: "100%", maxWidth: SINGLE_MAX_W, maxHeight: SINGLE_MAX_H, height: "auto" }}
      />
      {/* Autoplay refused → give the GIF a real way to start. Tapping counts as
          user activation, so play() from inside the handler is always allowed. */}
      {blocked && (
        <button
          type="button"
          onClick={startBlocked}
          className="absolute inset-0 cursor-pointer"
          title="Play GIF"
          aria-label="Play GIF"
        >
          <PlayBadge small={fill} />
        </button>
      )}
      <ExpandBadge onOpen={onOpen} size={fill ? 22 : 24} />
      <span className="absolute bottom-1 left-1 rounded bg-black/55 px-1 text-[9px] font-semibold leading-tight tracking-wide text-white pointer-events-none">
        GIF
      </span>
    </div>
  );
}

function Tile({
  att,
  anchorId,
  onOpen,
  overlay,
}: {
  att: Attachment;
  anchorId?: string;
  onOpen?: (att: Attachment) => void;
  /** when set, dim the tile and show "+N" (the burst overflows the grid) */
  overlay?: number;
}) {
  const kind = attKind(att);
  const isVideo = kind === "video";
  const isGif = attIsGif(att);
  /* HEIC + TIFF have no browser-native poster — decode them (lazy) and use that;
     natively-renderable images use their normal source. */
  const dec = useDecodedImage(att);
  const full = attImageSrc(att);
  /* Thumb-first: paint the worker's light ~480px webp thumbnail when the entry
     has one; opening the tile still loads the full original (att.url, unchanged
     — onOpen hands the viewer this same att). No thumb (pre-worker history /
     non-image) → the full source, exactly as before. */
  const thumb = decodeKindOf(att) ? null : thumbSrc(att);
  const [thumbFailed, setThumbFailed] = useState(false);
  const img = decodeKindOf(att) ? dec.url : thumbFailed ? full : thumbFirstSrc(att, full);
  const href = attDownloadHref(att);
  const dur = fmtDuration(att.durationSec);
  /* A format the browser can't decode (HEIC photo in Chrome, an HEVC/AVI video)
     must NOT show the broken-image glyph or a dead black box. On <img>/<video>
     error we fall back to the neutral placeholder; the tile stays tappable and
     the viewer it opens offers an honest "can't play here — download". */
  const [failed, setFailed] = useState(false);
  const showVideo = isVideo && !!href && !failed;
  const showImg = !isVideo && !!img && !failed;
  const isOverflow = overlay != null && overlay > 0;
  const openFull = () => onOpen?.(att);

  /* A GIF tile (not the +N overflow) autoplays + loops muted in the cell — no
     tap. Every other playable video tile shows a poster + play badge and plays
     on tap. The +N tile and photos stay gallery jumps. */
  if (showVideo && href && !isOverflow && isGif) {
    return (
      <div id={anchorId} className="relative h-full w-full overflow-hidden bg-gray-100">
        <InlineGif href={href} fill onOpen={openFull} onError={() => setFailed(true)} />
      </div>
    );
  }
  if (showVideo && href && !isOverflow) {
    return (
      <div id={anchorId} className="relative h-full w-full overflow-hidden bg-gray-100">
        <InlineVideo href={href} name={attName(att)} dur={dur} fill onOpen={openFull} onError={() => setFailed(true)} />
      </div>
    );
  }

  /* Everything else — a photo, a +N overflow tile (poster only), or a file the
     browser can't decode — is one button that opens the full-screen gallery. */
  return (
    <button
      id={anchorId}
      type="button"
      onClick={openFull}
      className="relative block h-full w-full overflow-hidden bg-gray-100 cursor-pointer group/tile"
      title={isVideo ? `Play ${attName(att)}` : `Open ${attName(att)}`}
      aria-label={isVideo ? `Play ${attName(att)}` : `Open ${attName(att)}`}
    >
      {showImg ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={img ?? undefined}
          alt=""
          loading="lazy"
          onError={() => {
            /* A thumb that won't decode falls back to the full original before
               giving up — a stamped thumb almost always implies a good original. */
            if (thumb && full && full !== thumb && !thumbFailed && img === thumb) setThumbFailed(true);
            else setFailed(true);
          }}
          className="absolute inset-0 h-full w-full object-cover transition-transform group-hover/tile:scale-[1.03]"
        />
      ) : showVideo ? (
        /* eslint-disable-next-line jsx-a11y/media-has-caption -- +N overflow poster frame only */
        <video
          src={href ?? undefined}
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (v.currentTime === 0) {
              try {
                v.currentTime = 0.1;
              } catch {
                /* not seekable yet */
              }
            }
          }}
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-gray-300">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path d="M21 15l-5-5L5 21" />
          </svg>
        </span>
      )}
      {isOverflow && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white text-[17px] font-medium pointer-events-none">
          +{overlay}
        </span>
      )}
    </button>
  );
}

export function MediaMosaic({
  items,
  onOpen,
  footer,
  className = "",
}: {
  items: MosaicItem[];
  onOpen?: (att: Attachment) => void;
  /** optional row under the grid (e.g. "N photos · Sent ✓" for a folded album) */
  footer?: React.ReactNode;
  className?: string;
}) {
  const total = items.length;
  if (total === 0) return null;

  const visibleCount = Math.min(total, MOSAIC_MAX_VISIBLE);
  const pattern = PATTERNS[visibleCount] ?? PATTERNS[MOSAIC_MAX_VISIBLE];
  const visible = items.slice(0, visibleCount);
  const overflow = total - visibleCount; // shown as "+N" on the last visible tile

  return (
    <div className={`inline-block max-w-full ${className}`} style={{ width: MOSAIC_W }}>
      <div
        className="grid grid-cols-6 grid-rows-2 gap-1 overflow-hidden rounded-xl"
        style={{ aspectRatio: ASPECT[visibleCount] ?? "3 / 2" }}
      >
        {visible.map((it, i) => {
          const [colSpan, rowSpan] = pattern[i] ?? [2, 1];
          const isLast = i === visibleCount - 1;
          return (
            <div
              key={it.key ?? it.att.id ?? i}
              style={{ gridColumn: `span ${colSpan}`, gridRow: `span ${rowSpan}` }}
            >
              <Tile
                att={it.att}
                anchorId={it.anchorId}
                onOpen={onOpen}
                overlay={isLast && overflow > 0 ? overflow : undefined}
              />
            </div>
          );
        })}
      </div>
      {footer}
    </div>
  );
}

/* ═══ SingleMedia — ONE photo/video shown inline as its own thumbnail ═══
   A lone image/video renders as a real (bounded) picture the way every
   messenger shows a single photo — not a "JPG image" chip you have to open.
   Bounded so a photo never goes billboard-huge and a tall cert scan can't run
   the bubble off-screen; unlike a mosaic tile it keeps the photo's OWN aspect
   (no crop). Tapping opens the full-screen viewer. Used by MessageAttachments
   when a message carries exactly one plain photo/video; the ≥2 case still uses
   MediaMosaic. Locked with Ben 2026-07-09 (supersedes single-photo-as-chip). */
export const SINGLE_MAX_W = 280;
/* Height ceiling for a lone photo — a very tall image (a long screenshot / a
   full-page scan sent as a plain photo) is CLIPPED to this height by the
   wrapper's overflow-hidden (top shown, tap opens the full image) rather than
   rendering thousands of px tall and swallowing the thread. The image itself
   keeps height:auto so it's never squashed — only the wrapper bounds it. */
const SINGLE_MAX_H = 420;

export function SingleMedia({
  att,
  onOpen,
}: {
  att: Attachment;
  onOpen?: (att: Attachment) => void;
}) {
  const kind = attKind(att);
  const isVideo = kind === "video";
  const isGif = attIsGif(att);
  /* HEIC/TIFF have no browser-native poster — decode (lazy) and use that;
     natively-renderable images use their normal source. (Same as a mosaic Tile.) */
  const dec = useDecodedImage(att);
  const needsDecode = !!decodeKindOf(att);
  const full = attImageSrc(att);
  /* Thumb-first (same rule as a mosaic Tile): paint the light thumbnail, open
     the full original. No thumb → the full source, exactly as before. */
  const thumb = needsDecode ? null : thumbSrc(att);
  const [thumbFailed, setThumbFailed] = useState(false);
  const img = needsDecode ? dec.url : thumbFailed ? full : thumbFirstSrc(att, full);
  /* Worker-stamped original dimensions → reserve the photo's aspect before it
     loads, so the thread doesn't jump when the picture arrives (composes with
     SingleStreamChat's measured-height cache). null → today's layout. */
  const aspect = reservedAspect(att);
  const href = attDownloadHref(att);
  const dur = fmtDuration(att.durationSec);
  const [failed, setFailed] = useState(false);
  const showVideo = isVideo && !!href && !failed;
  const showImg = !isVideo && !!img && !failed;
  /* A lone photo zooms IN PLACE — tap toggles fit ⇄ magnified, drag pans when
     zoomed. Hook stays above the early returns (rules-of-hooks). */
  const zoom = useZoomPan();

  /* No usable pixels. Tell the cases apart so we never flash a false error nor
     spin forever:
       • no stored bytes at all (a never-downloaded WhatsApp stub) → honest
         "didn't download";
       • an errored source, or a HEIC/TIFF the browser genuinely can't decode
         (decodeFailed) → honest "Preview unavailable" (tap opens the viewer);
       • otherwise the bytes exist and their signed URL / decode is still
         resolving → neutral "loading" skeleton.
     The decodeFailed arm is load-bearing: without it an undecodable HEIC (bytes
     present, so it isn't a stub) would pulse "Loading…" forever. */
  if (!showImg && !showVideo) {
    const a = att as { storagePath?: string; inlineBase64?: string; url?: string };
    /* A USABLE url = one attImageSrc would actually render (data:image or
       http(s)). A storagePath whose signed URL hasn't been minted yet is not
       usable *yet* — bytes exist, they're just still resolving. */
    const hasUsableUrl =
      typeof a.url === "string" && /^(data:image\/|https?:\/\/)/.test(a.url);
    const hasBytes = !!(a.storagePath || a.inlineBase64 || hasUsableUrl);
    /* Only a GENUINE decode failure (we HAD a source and it wouldn't decode) is
       honest. A HEIC/TIFF whose signed URL isn't minted yet ALSO reports
       dec.failed ("can't even start"), but that's transient — it must read as
       "Loading…", not a false "Preview unavailable" flash on the most common
       inbound file type (an iPhone photo). Gate on a usable url so the error
       only shows once decoding actually had something to chew on. */
    const decodeFailed = needsDecode && dec.failed && hasUsableUrl;
    const noBytes = !hasBytes;
    const honest = failed || decodeFailed || noBytes;
    const label = noBytes
      ? isVideo
        ? "Video didn't download"
        : "Photo didn't download"
      : "Preview unavailable";
    /* While the photo's signed URL is still resolving, reserve its REAL display
       box from the worker-stamped dimensions so the loaded image doesn't shove
       the thread down. Honest errors + unknown-dims keep the old fixed box. */
    const reserve = ((): { width: number; height: number } => {
      if (honest || !aspect) return { width: 200, height: 130 };
      const w = Math.min(SINGLE_MAX_W, att.width ?? SINGLE_MAX_W);
      const h = Math.min(SINGLE_MAX_H, Math.max(1, Math.round(w / aspect)));
      return { width: w, height: h };
    })();
    return (
      <button
        type="button"
        onClick={() => onOpen?.(att)}
        className="flex flex-col items-center justify-center gap-1.5 self-start rounded-xl border border-gray-200 bg-gray-50 text-gray-400"
        style={reserve}
        title={honest ? label : "Loading…"}
        aria-label={honest ? label : "Loading media"}
      >
        {honest ? (
          <>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="M21 15l-5-5L5 21" />
            </svg>
            <span className="text-[11px] font-medium">{label}</span>
          </>
        ) : (
          <span className="text-[11px] animate-pulse">Loading…</span>
        )}
      </button>
    );
  }

  /* GIF — a silent looping clip: autoplays + loops muted in place the moment it
     scrolls into view, no tap (WhatsApp parity). The ⤢ badge still opens it big. */
  if (isVideo && href && isGif) {
    return (
      <div
        className="self-start overflow-hidden rounded-xl bg-black"
        style={{ width: "fit-content", maxWidth: "100%", maxHeight: SINGLE_MAX_H }}
      >
        <InlineGif href={href} onOpen={() => onOpen?.(att)} onError={() => setFailed(true)} />
      </div>
    );
  }

  /* VIDEO — plays inline: the poster swaps for a real <video controls> in the
     SAME bounded box on tap. No full-screen needed; the ⤢ badge still offers it. */
  if (isVideo && href) {
    return (
      <div
        className="self-start overflow-hidden rounded-xl bg-black"
        style={{ width: "fit-content", maxWidth: "100%", maxHeight: SINGLE_MAX_H }}
      >
        <InlineVideo href={href} name={attName(att)} dur={dur} onOpen={() => onOpen?.(att)} onError={() => setFailed(true)} />
      </div>
    );
  }

  /* PHOTO — zooms IN PLACE: tap toggles fit ⇄ magnified, drag pans when zoomed.
     The ⤢ badge opens the full-screen gallery. The hard width cap lives on the
     image; the wrapper hugs it and clips the magnified overflow. */
  return (
    <div
      className="relative block self-start overflow-hidden rounded-xl bg-gray-100 group/single"
      style={{ width: "fit-content", maxWidth: "100%", maxHeight: SINGLE_MAX_H }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={img ?? undefined}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => {
          /* Thumb won't decode → fall back to the full original before failing. */
          if (thumb && full && full !== thumb && !thumbFailed && img === thumb) setThumbFailed(true);
          else setFailed(true);
        }}
        onClick={() => {
          if (!zoom.wasDragging()) zoom.toggle();
        }}
        onPointerDown={zoom.pointerHandlers.onPointerDown}
        onPointerMove={zoom.pointerHandlers.onPointerMove}
        onPointerUp={zoom.pointerHandlers.onPointerUp}
        title={zoom.zoomed ? `Drag to pan · tap to reset` : `Tap to zoom ${attName(att)}`}
        aria-label={`Zoom ${attName(att)}`}
        className="block select-none"
        style={{
          width: "100%",
          maxWidth: SINGLE_MAX_W,
          height: "auto",
          /* Reserve the aspect before load (no shift); harmless once loaded — the
             thumb keeps the original's aspect, so the box already fits. */
          ...(aspect ? { aspectRatio: String(aspect) } : {}),
          ...zoom.style,
        }}
      />
      <ExpandBadge onOpen={() => onOpen?.(att)} size={24} />
      {/* Zoom hint — a subtle magnifier so tap-to-zoom is discoverable. Hover-
          revealed on a mouse, faint-but-present on touch; hidden once zoomed
          (the Reset control takes this corner). Never eats the tap. */}
      {!zoom.zoomed && (
        <span
          className="absolute bottom-1 left-1 z-10 grid place-items-center rounded-md bg-black/40 text-white opacity-0 transition-opacity group-hover/single:opacity-100 [@media(pointer:coarse)]:opacity-80 pointer-events-none"
          style={{ width: 22, height: 22 }}
          aria-hidden="true"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3M11 8v6M8 11h6" />
          </svg>
        </span>
      )}
      {zoom.zoomed && (
        <button
          type="button"
          onClick={zoom.reset}
          className="absolute bottom-1 left-1 z-10 rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-medium text-white opacity-80 hover:opacity-100"
          title="Reset zoom"
        >
          Reset
        </button>
      )}
    </div>
  );
}
