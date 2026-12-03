"use client";

/* ═══ AttachmentCard — renders any Attachment type ═══
   Handles image, pdf, audio (voice note), stl, video, other.
   Includes AI-extracted text / description inline where available. */

import { useContext, useEffect, useRef, useState } from "react";
import type { Attachment } from "@/data/conversations";
import { audioTranslationLang } from "@/data/conversations";
import {
  langLabel,
  needsArrivalRendering,
  readsAsWritten,
  showsBothFor,
} from "@/lib/lang/userLanguages";
import { ALL_LANGUAGES, languageEntry } from "@/lib/lang/languageList";
import { useUserLanguages } from "@/lib/lang/useUserLanguages";
import { useAutoTranslateText } from "@/logic/lang/useAutoTranslate";
import { TranslatedText } from "@/ui/desk/conversation/TranslatedText";
import { DimmedOriginal } from "@/ui/desk/conversation/DimmedOriginal";
import { NavigationContext } from "@/ui/chrome/Chrome";
import { useToast } from "@/ui/Toast";
import { formatNumber, readLocaleFromStorage } from "@/lib/format";

/* ─── Icons (inline SVG, no external deps) ─── */
const ICON = {
  pdf: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16"><path d="M4 2h6l3 3v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M10 2v3h3"/><text x="8" y="12" fontSize="4" textAnchor="middle" fill="currentColor" stroke="none">PDF</text></svg>,
  image: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1"/><circle cx="6" cy="7" r="1"/><path d="M14 11l-4-4-6 6"/></svg>,
  video: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1"/><path d="M7 6l4 2-4 2z" fill="currentColor"/></svg>,
  audio: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16"><path d="M8 2v12M5 5v6M11 5v6M2 7v2M14 7v2"/></svg>,
  /* isometric cube — marks a 3D model (STL / 3DM) so it never reads as a flat doc. */
  model: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16"><path d="M8 2l6 3v6l-6 3-6-3V5z"/><path d="M2 5l6 3 6-3M8 8v7"/></svg>,
  other: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16"><path d="M4 2h8v12H4z"/><path d="M6 6h4M6 9h4M6 12h3"/></svg>,
  lock: <svg width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 16 16"><rect x="3" y="7" width="10" height="7" rx="1"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg>,
  play: <svg width="12" height="12" fill="currentColor" viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z"/></svg>,
  pause: <svg width="12" height="12" fill="currentColor" viewBox="0 0 16 16"><rect x="4" y="3" width="3" height="10"/><rect x="9" y="3" width="3" height="10"/></svg>,
  download: <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M8 2v8M5 7l3 3 3-3M3 13h10"/></svg>,
  transcript: <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" viewBox="0 0 16 16"><path d="M3 4h10M3 8h9M3 12h6"/></svg>,
};

function formatBytes(bytes: number | null | undefined): string {
  const b = typeof bytes === "number" && Number.isFinite(bytes) ? bytes : 0;
  const loc = readLocaleFromStorage();
  if (b < 1024) return `${formatNumber(b, { locale: loc })} B`;
  if (b < 1024 * 1024) return `${formatNumber(b / 1024, { maxDecimals: 0, locale: loc })} KB`;
  return `${formatNumber(b / 1024 / 1024, { maxDecimals: 1, locale: loc })} MB`;
}

/* Worker-ingested attachments (inbound email/WhatsApp) arrive in the
   channel NormalizedAttachment shape — { filename, mimeType, sizeBytes,
   storagePath } — NOT the UI Attachment shape ({ type, fileName }).
   Rendering one with an undefined `type` crashed the whole app
   (att.type.toUpperCase()). These helpers make every card tolerate
   either shape: derive a safe kind from type → mime → extension, and
   read the filename from either field. Defensive on purpose — this is
   a system boundary (data written by another service). */
type LooseAtt = Attachment & { mimeType?: string; filename?: string };
/* "model" is the canonical 3D-model kind — STL (mesh) AND 3DM (Rhino/CAD) both
   fold into it so both route to the in-app 3D viewer. The legacy att.type "stl"
   (older seeds / a worker row) normalizes to "model" below; "stl" stays in the
   AttachmentType union for back-compat but is never a separate render path. */
const KNOWN_KINDS = new Set(["image", "pdf", "audio", "video", "other"]);
type AttKind = "image" | "pdf" | "audio" | "video" | "model" | "other";
/* file extensions that are 3D models the viewer can render: STL, 3DM (Rhino), GLB
   + glTF, OBJ / PLY / 3MF / FBX / Collada (three.js ships every loader), plus true
   engineering CAD STEP / IGES (tessellated in-browser by occt-import-js). */
const MODEL_EXTS = new Set(["stl", "3dm", "glb", "gltf", "obj", "ply", "3mf", "fbx", "dae", "step", "stp", "iges", "igs"]);

function attKind(att: Attachment): AttKind {
  const a = att as LooseAtt;
  /* Legacy "stl" + the new "model" both mean a renderable 3D model. */
  if (a.type === "stl" || a.type === "model") return "model";
  /* A committed type wins — EXCEPT "other", the non-committal default the worker /
     tray projection stamps when it never actually inspected the file. Letting it
     short-circuit here is what made a real video.mp4 (type "other", mime video/mp4)
     render as a blank doc tile in the tray + the filing drawer. So skip the early
     return for "other" and let the mime/extension sniff below decide; "other"
     stays the final fallback at the end of the function. */
  if (typeof a.type === "string" && a.type !== "other" && KNOWN_KINDS.has(a.type)) {
    return a.type as AttKind;
  }
  const mime = (a.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  /* Model mimes are inconsistent across senders (model/stl, model/3dm, the
     legacy application/vnd.ms-pki.stl, often plain octet-stream) — match the
     known ones, else fall through to the reliable extension check below. */
  if (mime === "model/stl" || mime === "model/3dm" || mime === "model/vnd.rhino" || mime === "application/vnd.ms-pki.stl" || mime === "model/gltf-binary" || mime === "model/gltf+json" || mime === "model/obj" || mime === "model/3mf" || mime === "model/vnd.collada+xml" || mime === "model/step" || mime === "application/step" || mime === "application/x-step" || mime === "model/iges" || mime === "application/iges") return "model";
  const name = (a.fileName ?? a.filename ?? "").toLowerCase();
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "webp", "gif", "heic", "heif", "svg", "tif", "tiff", "bmp", "avif"].includes(ext)) return "image";
  if (["mp3", "wav", "m4a", "ogg", "opus", "aac"].includes(ext)) return "audio";
  if (["mp4", "mov", "webm", "avi", "mkv"].includes(ext)) return "video";
  if (MODEL_EXTS.has(ext)) return "model";
  return "other";
}

function attName(att: Attachment): string {
  const a = att as LooseAtt;
  return a.fileName ?? a.filename ?? "file";
}

/* Worker-ingested images carry the bytes as `inlineBase64` (small
   files) with no `url` yet — the old viewer only honoured `url`, so
   inbound email images showed a blank placeholder. Build a usable
   data: src from whatever the attachment actually has. */
function attImageSrc(att: Attachment): string | null {
  const a = att as LooseAtt & { inlineBase64?: string };
  if (typeof a.url === "string" && /^data:image\/|^https?:\/\//.test(a.url)) return a.url;
  if (typeof a.inlineBase64 === "string" && a.inlineBase64.length > 0) {
    const mime = a.mimeType && a.mimeType.startsWith("image/") ? a.mimeType : "image/jpeg";
    return `data:${mime};base64,${a.inlineBase64}`;
  }
  return null;
}

/* Resolve a usable download/open URL for any attachment kind. Returns
   null when none exists — caller renders the card as display-only.
   Accepts http(s), data: and blob: schemes; falls through to
   inlineBase64 (worker shape) when no top-level url is present. */
function attDownloadHref(att: Attachment): string | null {
  const a = att as LooseAtt & { storagePath?: string; inlineBase64?: string };
  if (typeof a.url === "string" && /^(?:https?:|data:|blob:)/.test(a.url)) return a.url;
  if (typeof a.inlineBase64 === "string" && a.inlineBase64.length > 0) {
    const mime = a.mimeType && a.mimeType.length > 0 ? a.mimeType : "application/octet-stream";
    return `data:${mime};base64,${a.inlineBase64}`;
  }
  return null;
}

function formatDuration(sec: number | undefined): string {
  if (!sec) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/* Deterministic waveform envelope (no Math.random → stable across renders,
   so the bars never jitter on re-render / hydration). */
const WAVE_BARS = Array.from({ length: 48 }, (_, i) => {
  const v =
    Math.abs(Math.sin(i * 0.5) * 0.6 + Math.sin(i * 1.7) * 0.3 + Math.cos(i * 0.9) * 0.25) + 0.12;
  return Math.max(0.18, Math.min(1, v));
});

/* Playback speed cycles 1× → 1.5× → 2× (WhatsApp grammar) and PERSISTS across
   notes for the session: a newly-mounted player starts at the last speed the
   operator chose, so setting 1.5× once holds for the whole conversation. */
const VOICE_SPEEDS = [1, 1.5, 2] as const;
let lastVoiceSpeed = 1;

/* m:ss clock — always renders a value (formatDuration returns "" for 0). */
function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/* ─── VoiceWaveform — a fine play/pause button + a tiny waveform whose
   played bars brighten and whose thin cursor marks the spot, plus an
   elapsed / total clock. Custom UI over a HIDDEN <audio> (the raw browser
   bar clashed with the dark thread + had no speed/scrub).

   Honest about every failure (Codex-flagged): no bytes yet → greyed,
   "audio loading…", never a fake-playable control; codec the browser
   can't decode / signed-URL or play() error → greyed + an amber "can't
   play here — open / download"; and an open/download escape is ALWAYS
   present whenever bytes exist (WhatsApp opus won't decode in Safari).
   Shared by the in-feed card and the full-screen viewer (`large`). ─── */
export function VoiceWaveform({
  href,
  durationSec,
  large = false,
  solid = false,
  transcriptToggle,
}: {
  href: string | null;
  durationSec?: number;
  large?: boolean;
  /* On the solid outbound bubble the gray bars/controls drown — pin white-alpha
     inks so play, waveform, speed + transcript read on #0A84FF. */
  solid?: boolean;
  /* When the transcript is folded under a summary headline, the toggle lives on
     the player row as a quiet icon (was a dim "Show transcript" text line). */
  transcriptToggle?: { shown: boolean; onToggle: () => void };
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(
    typeof durationSec === "number" && Number.isFinite(durationSec) ? durationSec : 0,
  );
  const [errored, setErrored] = useState(false);
  /* Compact player remembers the session speed; the full-screen viewer (no
     speed control) always starts at 1× so it never plays at a hidden inherited
     rate the operator can't see or reset. */
  const [speed, setSpeed] = useState<number>(large ? 1 : lastVoiceSpeed);

  /* Keep the <audio> element's rate in sync + remember it for the next note. */
  useEffect(() => {
    const a = audioRef.current;
    if (a) a.playbackRate = speed;
    lastVoiceSpeed = speed;
  }, [speed]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onMeta = () => {
      if (a.duration && Number.isFinite(a.duration)) setDur(a.duration);
    };
    const onEnd = () => {
      setPlaying(false);
      setCur(0);
      try { a.currentTime = 0; } catch { /* noop */ }
    };
    const onErr = () => {
      setErrored(true);
      setPlaying(false);
    };
    a.addEventListener("loadedmetadata", onMeta);
    a.addEventListener("ended", onEnd);
    a.addEventListener("error", onErr);
    return () => {
      a.removeEventListener("loadedmetadata", onMeta);
      a.removeEventListener("ended", onEnd);
      a.removeEventListener("error", onErr);
    };
    /* Keyed on `href`: worker-ingested voice notes mount with no bytes and
       get a signed URL async, so the <audio> element appears AFTER first
       paint. Re-run when href lands to bind listeners to the real element
       (a []-deps effect would attach to nothing and never fire metadata /
       ended / error). */
  }, [href]);

  /* rAF keeps the cursor + elapsed clock gliding smoothly while playing
     (timeupdate alone fires only ~4×/s and reads steppy). */
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const a = audioRef.current;
      if (a && !a.paused) {
        setCur(a.currentTime);
        raf = requestAnimationFrame(tick);
      }
    };
    if (playing) raf = requestAnimationFrame(tick);
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [playing]);

  const canPlay = !!href && !errored;
  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) {
      a.playbackRate = speed;
      const p = a.play();
      if (p && typeof p.catch === "function") p.catch(() => { setErrored(true); setPlaying(false); });
      setPlaying(true);
    } else {
      a.pause();
      setPlaying(false);
    }
  };
  const cycleSpeed = () => {
    const i = VOICE_SPEEDS.indexOf(speed as (typeof VOICE_SPEEDS)[number]);
    setSpeed(VOICE_SPEEDS[(i + 1) % VOICE_SPEEDS.length]);
  };
  const seek = (frac: number) => {
    const a = audioRef.current;
    if (!a || !dur) return;
    const t = Math.max(0, Math.min(1, frac)) * dur;
    try { a.currentTime = t; } catch { /* noop */ }
    setCur(t);
  };
  const prog = dur ? cur / dur : 0;
  const barH = large ? 24 : 16;
  const btn = large ? 30 : 24;
  /* Inks: white-alpha on the solid outbound bubble, grays on the neutral card. */
  const playedBar = solid ? "rgba(255,255,255,0.92)" : "var(--color-gray-700)";
  const restBar = solid ? "rgba(255,255,255,0.42)" : "var(--color-gray-300)";
  const cursorInk = solid ? "#ffffff" : "var(--color-gray-900)";
  const btnBorder = solid ? "rgba(255,255,255,0.55)" : "var(--color-gray-300)";
  const speedLabel = speed === 1 ? "1×" : `${speed}×`;

  return (
    /* Player width (2026-08-02, HANDOFF-message-width-audit-2026-08-02.md
       finding 4): the compact in-bubble player is a FIXED 240px, so the
       waveform is the same size on every voice note. It used to be a bare
       `min-w-[180px]` that stretched to whatever width the AI-summary
       sentence happened to set on the surrounding card (240-360px), which
       made two 4-second notes render at different lengths — a waveform that
       looks like it means something and doesn't. `max-w-full` is only a
       safety net for a genuinely narrow container. The full-screen viewer
       (`large`) is deliberately NOT pinned: it owns a 520px panel of its
       own and has no summary sentence competing with it. */
    <div className={`flex flex-col gap-1 ${large ? "min-w-[180px]" : "w-[240px] max-w-full"}`}>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={toggle}
          disabled={!canPlay}
          title={!canPlay ? (errored ? "Can't play here — download it" : "Audio loading…") : playing ? "Pause" : "Play"}
          className={`rounded-full border grid place-items-center shrink-0 disabled:opacity-40 transition-colors ${
            solid
              ? "text-white/90 enabled:hover:text-white enabled:hover:border-white/80"
              : "text-gray-500 enabled:hover:text-gray-800 enabled:hover:border-gray-400"
          }`}
          style={{ width: btn, height: btn, borderColor: btnBorder }}
        >
          {playing ? ICON.pause : ICON.play}
        </button>
        <div
          className={`relative flex-1 flex items-center gap-[2px] ${canPlay ? "cursor-pointer" : ""}`}
          style={{ height: barH }}
          onClick={(e) => {
            if (!canPlay) return;
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            seek((e.clientX - r.left) / r.width);
          }}
        >
          {WAVE_BARS.map((b, i) => {
            const played = canPlay && i / WAVE_BARS.length <= prog;
            return (
              <div
                key={i}
                className="flex-1 rounded-[1px]"
                style={{
                  height: `${Math.max(18, b * 100)}%`,
                  background: played ? playedBar : restBar,
                }}
              />
            );
          })}
          {canPlay && (
            <div
              className="absolute -top-0.5 -bottom-0.5 w-[1.5px] rounded-full pointer-events-none"
              style={{ left: `${prog * 100}%`, background: cursorInk }}
            />
          )}
        </div>
        {/* Large viewer keeps the running clock; the compact in-bubble row drops
            it (the length lives on the bubble's bottom line now, WhatsApp-style). */}
        {large && (
          <span className="text-[10.5px] text-gray-400 tabular-nums shrink-0">
            {fmtClock(cur)} <span className="text-gray-300">/</span> {fmtClock(dur)}
          </span>
        )}
        {/* Decode-error escape: opus won't play in some browsers — the only
            inline download cue (the rest of the time download lives in the ⌄ menu). */}
        {!large && errored && href && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            title="Can't play here — download it"
            className={`shrink-0 grid place-items-center rounded-md transition-colors ${
              solid ? "bg-white/20 text-amber-100 hover:bg-white/30" : "bg-amber-50 text-amber-600 hover:bg-amber-100"
            }`}
            style={{ width: 24, height: 24 }}
          >
            {ICON.download}
          </a>
        )}
        {!large && canPlay && (
          <button
            type="button"
            onClick={cycleSpeed}
            title="Playback speed"
            className={`shrink-0 rounded-full text-[10px] font-semibold leading-none px-1.5 py-[3px] tabular-nums transition-colors ${
              solid ? "bg-white/20 text-white hover:bg-white/30" : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
          >
            {speedLabel}
          </button>
        )}
        {!large && transcriptToggle && (
          <button
            type="button"
            onClick={transcriptToggle.onToggle}
            aria-pressed={transcriptToggle.shown}
            title={transcriptToggle.shown ? "Hide transcript" : "Show transcript"}
            className={`shrink-0 grid place-items-center rounded-md transition-colors ${
              solid
                ? transcriptToggle.shown
                  ? "bg-white/30 text-white"
                  : "bg-white/20 text-white/90 hover:bg-white/30"
                : transcriptToggle.shown
                  ? "bg-gray-200 text-gray-700"
                  : "bg-gray-100 text-gray-500 hover:bg-gray-200"
            }`}
            style={{ width: 24, height: 24 }}
          >
            {ICON.transcript}
          </button>
        )}
        {!large && !href && (
          <span className={`shrink-0 text-[9px] italic ${solid ? "text-white/70" : "text-gray-400"}`}>
            loading…
          </span>
        )}
      </div>
      {/* Full-screen viewer keeps the explicit open/download line; the compact
          in-bubble player routes download through the ⌄ menu instead. */}
      {large &&
        (href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={`self-start text-[9px] ${errored ? "text-amber-600 hover:text-amber-700" : "text-gray-400 hover:text-gray-600"}`}
          >
            {errored ? "Can't play here — open / download" : "Open / download"}
          </a>
        ) : (
          <span className="self-start text-[9px] text-gray-400 italic">Voice note · audio loading…</span>
        ))}
      {href && (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- voice note, no captions track
        <audio ref={audioRef} src={href} preload="metadata" className="hidden" />
      )}
    </div>
  );
}

/* ─── VoiceNotePlayer — transcript FIRST (the message you read), then the
   delicate waveform player. Locked with Ben across the 2026-06-13 /preview
   rounds: the chunky native <audio> bar + "OPUS voice" chip were replaced
   by reading the Opus transcript inline with a quiet, scrubbable player. ─── */
/** Voice `language` fields carry a code ("ru") OR a name ("Russian") —
    normalize to a code so the tier rules can key on it. */
function voiceLangCode(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().toLowerCase();
  if (!v) return null;
  if (/^[a-z]{2,3}(-[a-z0-9]+)?$/.test(v)) return v.slice(0, 2);
  const hit = languageEntry(v) ??
    ALL_LANGUAGES.find(
      (e) => e.name.toLowerCase() === v || e.native.toLowerCase() === v,
    );
  return hit?.code ?? null;
}

function VoiceNotePlayer({
  att,
  collapsed = false,
  solid = false,
}: {
  att: Attachment;
  /* When a real AI summary is ALREADY the card headline (set by the bubble),
     a long verbatim transcript stacked under it just dumps a wall — the "not
     summarized" look Ben flagged. In that case fold the transcript behind a
     quiet transcript icon on the player row so the summary reads as the message
     and the raw words are one tap away. When false (no summary, e.g. a short
     note), the transcript stays inline — the transcript-first read locked 2026-06-13. */
  collapsed?: boolean;
  /* True when the card sits inside the solid outbound bubble (summary body) —
     inks flip to white-alpha so the player + transcript read on #0A84FF. */
  solid?: boolean;
}) {
  const href = attDownloadHref(att);
  const transcript = att.ai?.extractedText?.trim();
  const lang = att.ai?.language;
  /* A present source language means the STORED text is a machine translation
     (worker pivot: English), not the speaker's exact words — wall it off +
     label it. ai-honesty-labels Option C, 2026-06-22. */
  const translatedFrom = audioTranslationLang(att.ai);
  /* The original-language transcript, kept by the worker (ai-trust #1).
     Older notes (transcribed before the worker kept it) have none — those
     legacy rows are LABELED "original transcript unavailable" and the stored
     text shows as-is; a translation is never re-translated (brief
     language-tiers-onboarding decision 12). */
  const original = att.ai?.originalText?.trim();
  const [showOriginal, setShowOriginal] = useState(false);
  /* Default-closed only when we're collapsing under a summary; harmless
     otherwise (the flag isn't read on the inline path). */
  const [showTranscript, setShowTranscript] = useState(false);

  /* ── Viewer tier rules — the SAME rules as message bodies, keyed on the
     SPOKEN language (language-tiers-onboarding decision 12). Nothing
     evaluates before the preference resolves: until then the shipped
     stored-transcript render shows, zero calls. ── */
  const { languages: viewerLangs, status: prefsStatus } = useUserLanguages();
  const prefsReady = prefsStatus === "ready";
  const sourceCode =
    voiceLangCode(translatedFrom) ??
    (translatedFrom ? null : (voiceLangCode(lang) ?? "en"));
  const sourceLabel = translatedFrom ?? (sourceCode ? langLabel(sourceCode) : "");
  /* The speaker's real words: the stored text IS them unless it's a
     translation; then only originalText qualifies. */
  const trueOriginal = original ?? (!translatedFrom ? transcript : undefined);
  const viewerReadsRaw =
    prefsReady && !!sourceCode && readsAsWritten(sourceCode, viewerLangs);
  const viewerShowsBoth =
    prefsReady && !!sourceCode && showsBothFor(sourceCode, viewerLangs);
  /* An arrival-language rendering is needed unless the viewer reads the
     source raw. The stored English translation doubles as it when arrival
     IS English; otherwise translate the TRUE ORIGINAL once (LRU-cached) —
     never the stored translation (never translate a translation). */
  const storedServesArrival = !!translatedFrom && viewerLangs.arrival === "en";
  const needsLiveTranslation =
    prefsReady &&
    !!trueOriginal &&
    !storedServesArrival &&
    /* Same shared rule as message bodies and the AI summary — read as
       written, or rendered in arrival, decided by the saved tiers.
       UNIDENTIFIED language translates: Whisper names languages the code
       list can't map ("Nynorsk", "Javanese", "Breton", and "Persian",
       which the list stores as "Persian (Farsi)" — 142 such rows on dev
       today). A null code proves nothing about what the viewer reads, so
       the honest answer is to render it in their language, not to assume
       they cope. Keying the shared predicate on null alone would silently
       leave those transcripts in the worker's English pivot under an
       "Auto-translated from Nynorsk" heading. */
    (sourceCode ? needsArrivalRendering(sourceCode, viewerLangs) : true);
  const live = useAutoTranslateText({
    enabled: needsLiveTranslation,
    text: trueOriginal,
    targetLang: viewerLangs.arrival,
  });
  const arrivalText = storedServesArrival
    ? transcript
    : live.status === "done" && live.text
      ? live.text
      : (transcript ?? trueOriginal);

  const unavailableNote = (
    <p className="text-[9px] text-gray-400 italic mt-0.5">
      Original transcript unavailable
      {href ? " — the audio is the original." : "."}
    </p>
  );

  let transcriptBlock: React.ReactNode;
  if (!transcript) {
    transcriptBlock = (
      <p className={`text-[12px] italic ${solid ? "text-white/70" : "text-gray-400"}`}>
        Voice note{href ? "" : " · processing…"}
      </p>
    );
  } else if (viewerReadsRaw && trueOriginal) {
    /* Mother tongue / fluent → the speaker's words, plain, zero calls. */
    transcriptBlock = (
      <p className={`text-[13px] leading-relaxed whitespace-pre-wrap ${solid ? "text-white/90" : "text-gray-700"}`}>
        {trueOriginal}
        {sourceLabel && (
          <span className={`text-[9px] ml-1 ${solid ? "text-white/60" : "text-gray-400"}`}>· {sourceLabel}</span>
        )}
      </p>
    );
  } else if (viewerShowsBoth && trueOriginal) {
    /* Getting-by → translation FIRST, dimmed original visible beneath. */
    transcriptBlock = (
      <div className={`rounded-md border-l-2 border-sky-300 pl-2 pr-1.5 py-1.5 ${solid ? "bg-white/85" : "bg-sky-50/40"}`}>
        <div className="text-[9px] font-semibold uppercase tracking-wide text-sky-600 mb-0.5 flex items-center gap-1">
          <span aria-hidden>🌐</span> {sourceLabel} original · translated for you
        </div>
        <p className="text-[13px] text-gray-700 leading-relaxed whitespace-pre-wrap">
          {arrivalText}
        </p>
        <DimmedOriginal original={trueOriginal} />
      </div>
    );
  } else if (translatedFrom || (prefsReady && !viewerReadsRaw && needsLiveTranslation)) {
    /* Fully-foreign (or legacy translated) → arrival translation + the
       original behind the tap when we HAVE it; labeled unavailable when
       the words were never stored. */
    transcriptBlock = (
      <div className={`rounded-md border-l-2 border-sky-300 pl-2 pr-1.5 py-1.5 ${solid ? "bg-white/85" : "bg-sky-50/40"}`}>
        <div className="text-[9px] font-semibold uppercase tracking-wide text-sky-600 mb-0.5 flex items-center gap-1">
          <span aria-hidden>🌐</span> Auto-translated from {sourceLabel || "another language"}
        </div>
        <p className="text-[13px] text-gray-700 leading-relaxed whitespace-pre-wrap">
          {arrivalText}
        </p>
        {trueOriginal ? (
          <div className="mt-1">
            <button
              type="button"
              onClick={() => setShowOriginal((v) => !v)}
              className="text-[10px] text-sky-600 hover:text-sky-700 font-medium inline-flex items-center gap-0.5"
            >
              ↳ {showOriginal ? "Hide original" : "Show original"}
              <span className="text-gray-400 font-normal">· {sourceLabel}</span>
            </button>
            {showOriginal && (
              <p className="mt-1 border-l-2 border-gray-200 pl-2 text-[12px] text-gray-500 italic leading-relaxed whitespace-pre-wrap">
                {trueOriginal}
              </p>
            )}
          </div>
        ) : (
          unavailableNote
        )}
      </div>
    );
  } else {
    /* Viewer reads it raw but the words were never stored (legacy
       translated row for an asWritten reader), or prefs still resolving —
       the stored text as-is, honestly labeled when it's a translation. */
    transcriptBlock = translatedFrom ? (
      <div className={`rounded-md border-l-2 border-sky-300 pl-2 pr-1.5 py-1.5 ${solid ? "bg-white/85" : "bg-sky-50/40"}`}>
        <div className="text-[9px] font-semibold uppercase tracking-wide text-sky-600 mb-0.5 flex items-center gap-1">
          <span aria-hidden>🌐</span> Auto-translated from {translatedFrom}
        </div>
        <p className="text-[13px] text-gray-700 leading-relaxed whitespace-pre-wrap">
          {transcript}
        </p>
        {unavailableNote}
      </div>
    ) : (
      <p className={`text-[13px] leading-relaxed whitespace-pre-wrap ${solid ? "text-white/90" : "text-gray-700"}`}>
        {transcript}
        {lang && <span className={`text-[9px] ml-1 ${solid ? "text-white/60" : "text-gray-400"}`}>· {lang}</span>}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 min-w-[240px] max-w-[360px]">
      {collapsed && transcript ? (
        <>
          {/* Player row first (with the transcript tucked behind its row icon);
              the raw words expand BELOW on tap — WhatsApp grammar. */}
          <VoiceWaveform
            href={href}
            durationSec={att.durationSec}
            solid={solid}
            transcriptToggle={{ shown: showTranscript, onToggle: () => setShowTranscript((v) => !v) }}
          />
          {showTranscript && transcriptBlock}
        </>
      ) : (
        <>
          {transcriptBlock}
          <VoiceWaveform href={href} durationSec={att.durationSec} solid={solid} />
        </>
      )}
    </div>
  );
}

/* ─── PDFCard — compact document chip (G1: type badge + name + size) ───
   The full-size card turned a 7-doc KYC bundle into a wall that drowned
   the message. Docs now render as a compact chip; the conversation media
   viewer + the cert record carry the full preview / AI-extracted fields.
   A "✦" dot marks a doc the AI has already read (structured data). */
function PDFCard({ att }: { att: Attachment }) {
  const href = attDownloadHref(att);
  const nm = attName(att);
  const ext = nm.includes(".") ? nm.slice(nm.lastIndexOf(".") + 1).toUpperCase().slice(0, 4) : "PDF";
  const hasAi = !!att.ai?.structuredData || !!att.ai?.extractedText;
  const chip = (
    <>
      <span className="text-[8px] font-semibold leading-none px-1 py-[2px] rounded bg-red-50 text-red-600 shrink-0">
        {ext}
      </span>
      <span className="text-[10.5px] text-gray-700 truncate max-w-[200px]">{nm}</span>
      <span className="text-[9px] text-gray-400 tabular-nums shrink-0">{formatBytes(att.sizeBytes)}</span>
      {hasAi && (
        <span className="text-[9px] text-gray-400 shrink-0" title="AI has read this document">
          ✦
        </span>
      )}
    </>
  );
  const cls =
    "inline-flex items-center gap-1.5 bg-white border border-gray-200 rounded-md px-2 py-1 hover:border-gray-300 transition-colors";
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" title={`Open ${nm}`} className={cls}>
      {chip}
    </a>
  ) : (
    <span className={cls}>{chip}</span>
  );
}

/* ─── ImageCard — image with AI description ─── */
function ImageCard({ att }: { att: Attachment }) {
  /* Real preview when we actually have the pixels (compose-time
     uploads carry a data-URI on `url`; some seed rows carry an http
     URL). Seed rows with an empty / placeholder url keep the
     checkerboard placeholder. */
  const imgSrc = attImageSrc(att);
  /* HEIC (and any image the browser can't decode) errors the <img> — fall back
     to the checkerboard placeholder instead of a broken glyph. */
  const [imgFailed, setImgFailed] = useState(false);
  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden max-w-[260px]">
      {imgSrc && !imgFailed ? (
        <a
          href={imgSrc}
          target="_blank"
          rel="noreferrer"
          className="block"
          title={`Open ${attName(att)}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imgSrc}
            alt={attName(att)}
            onError={() => setImgFailed(true)}
            className="w-full max-h-[260px] object-contain bg-gray-50"
          />
        </a>
      ) : (
        <div
          className="w-full aspect-video bg-gray-100 flex items-center justify-center"
          style={{
            backgroundImage:
              "repeating-conic-gradient(#e5e7eb 0% 25%, transparent 0% 50%) 50% / 8px 8px",
          }}
        >
          <div className="w-8 h-8 rounded bg-white/90 flex items-center justify-center text-gray-400">
            {ICON.image}
          </div>
        </div>
      )}
      <div className="p-2">
        <div className="text-[11px] font-medium text-gray-800 truncate">{attName(att)}</div>
        {att.ai?.description && (
          <div className="text-[10px] text-gray-500 italic mt-1 leading-snug line-clamp-3">
            ✦ <TranslatedText text={att.ai.description} />
          </div>
        )}
        {att.ai?.structuredData && (
          <div className="mt-1 pt-1 border-t border-gray-100 flex flex-wrap gap-1">
            {Object.entries(att.ai.structuredData).slice(0, 4).map(([k, v]) => (
              <span key={k} className="text-[9px] bg-gray-100 text-gray-600 px-1 py-0 rounded">
                {k}: {String(v)}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── VideoCard ─── */
function VideoCard({ att }: { att: Attachment }) {
  const href = attDownloadHref(att);
  /* A codec the browser can't decode (HEVC/AVI) errors the <video> — fall back
     to the static video placeholder instead of a dead black box. */
  const [vidFailed, setVidFailed] = useState(false);
  const caption = (
    <div className="p-2">
      <div className="text-[11px] font-medium text-gray-800 truncate">{attName(att)}</div>
      {att.ai?.description && (
        <div className="text-[10px] text-gray-500 italic mt-1 leading-snug">
          ✦ <TranslatedText text={att.ai.description} />
        </div>
      )}
    </div>
  );
  if (href && !vidFailed) {
    /* Real inline player — preload="metadata" makes the browser fetch the
       first frame as a poster thumbnail and lets the operator play + seek
       inline, instead of the old static box that opened a new tab. */
    return (
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden max-w-[280px]">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- inbound video, no captions track */}
        <video
          src={href}
          controls
          preload="metadata"
          onError={() => setVidFailed(true)}
          className="w-full max-h-[300px] bg-black"
        />
        {caption}
      </div>
    );
  }
  /* No bytes yet (signing pending / failed) — keep the static placeholder
     so the bubble still shows a video affordance. */
  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden max-w-[260px]">
      <div className="w-full aspect-video bg-gray-800 flex items-center justify-center relative">
        <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center text-white">
          {ICON.video}
        </div>
        {att.durationSec && (
          <div className="absolute bottom-1 right-1 text-[10px] text-white bg-black/60 px-1.5 py-0 rounded">
            {formatDuration(att.durationSec)}
          </div>
        )}
      </div>
      {caption}
    </div>
  );
}

/* ─── STL / other ─── */
function GenericCard({ att }: { att: Attachment }) {
  const kind = attKind(att);
  const icon = kind === "model" ? ICON.model : ICON.other;
  const href = attDownloadHref(att);
  /* Stone-list AI badge — when the AI extractor classifies this
     attachment as a stone list (incoming-stone-list.md §3.3), surface
     a click-through so the operator can jump to BR Movements →
     Incoming → Stone list → AI detected with this manifest selected. */
  const sd = att.ai?.structuredData as Record<string, unknown> | undefined;
  const isStoneList = sd?.kind === "stone-list";
  const row = (
    <>
      <div className="w-8 h-8 rounded bg-gray-50 text-gray-500 flex items-center justify-center shrink-0">
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-[11px] font-medium text-gray-800 truncate flex items-center gap-1">
          {attName(att)}
          {att.atelierOnly && (
            <span
              className="text-amber-500 shrink-0"
              title="Atelier-only — requires confirmation to release"
            >
              {ICON.lock}
            </span>
          )}
        </div>
        <div className="text-[10px] text-gray-400">
          {kind.toUpperCase()} · {formatBytes(att.sizeBytes)}
        </div>
      </div>
    </>
  );
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-2 min-w-[180px] max-w-[300px]">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={`Open ${attName(att)}`}
          className="flex items-center gap-2 -m-1 p-1 rounded hover:bg-gray-50 transition-colors"
        >
          {row}
        </a>
      ) : (
        <div className="flex items-center gap-2">{row}</div>
      )}
      {isStoneList && <StoneListAIBadge sd={sd} attId={att.id} />}
    </div>
  );
}

/* Stone-list badge — appears below the file row when AI classifies
   the attachment as a stone manifest. One-click jump into the
   Movements → Incoming → Stone list flow with the AI-detected tab
   already open. */
function StoneListAIBadge({ sd, attId }: { sd: Record<string, unknown>; attId: string }) {
  const nav = useContext(NavigationContext);
  const toast = useToast();
  const rowCount = typeof sd.rowCount === "number" ? sd.rowCount : undefined;
  const sender = typeof sd.senderName === "string" ? sd.senderName : undefined;
  const batchRef = typeof sd.batchRef === "string" ? sd.batchRef : undefined;
  const allocations = (sd.allocations ?? {}) as Record<string, number>;
  const allocChips = Object.entries(allocations).filter(([, n]) => typeof n === "number" && n > 0);

  function open() {
    try {
      /* Signal OrdersTab to auto-open the modal on the AI tab. */
      window.localStorage.setItem(
        "sprks.open-stone-list-modal.v1",
        JSON.stringify({ attachmentId: attId, openedAt: Date.now() }),
      );
    } catch { /* private mode — fall through */ }
    nav.navigate({ kind: "screen", id: "br-movements" });
    toast.show(
      `Opening Movements → Incoming → Stone list. The AI-detected tab will be pre-selected.`,
      "info",
    );
  }

  return (
    <div className="mt-2 pt-2 border-t border-emerald-100 bg-emerald-50/40 -mx-2 -mb-2 px-2 pb-2 rounded-b-lg">
      <div className="flex items-center gap-1 mb-1">
        <span className="text-[9px] font-semibold uppercase tracking-wider text-emerald-700">✨ AI · Stone list detected</span>
      </div>
      <div className="text-[10px] text-gray-700 leading-snug">
        {sender ?? "Manifest"}{batchRef ? ` · ${batchRef}` : ""}{typeof rowCount === "number" ? ` · ${rowCount} stones` : ""}
      </div>
      {allocChips.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {allocChips.slice(0, 4).map(([client, n]) => (
            <span key={client} className="text-[9px] px-1 py-0.5 border border-emerald-200 bg-white text-emerald-800 rounded">
              {client === "stock" ? "Stock" : client} <span className="tabular-nums">{n}</span>
            </span>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={open}
        className="mt-1.5 w-full text-[10px] font-medium px-2 py-1 border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 rounded transition-colors"
      >
        Open in Stone list →
      </button>
    </div>
  );
}

/* ─── NotStoredCard — the file has no stored copy to preview or open, either
   because it was over the worker's storage cap (tooLarge) or because storage
   refused the upload (uploadFailed). Tell the operator the file existed, its
   size and which of the two it is, instead of a card that looks openable and
   silently isn't. The cap is deliberately NOT named in the copy: it lives in
   the worker and has already moved twice (25 -> 200 -> 400 MB), leaving this
   text confidently wrong each time. ─── */
function NotStoredCard({ att, reason }: { att: Attachment; reason: "tooLarge" | "uploadFailed" }) {
  const kind = attKind(att);
  const icon =
    kind === "video" ? ICON.video
      : kind === "image" ? ICON.image
        : kind === "pdf" ? ICON.pdf
          : kind === "audio" ? ICON.audio
            : kind === "model" ? ICON.model
              : ICON.other;
  return (
    <div className="bg-white border border-amber-200 rounded-lg p-2 min-w-[200px] max-w-[300px]">
      <div className="flex items-center gap-2">
        <div className="w-8 h-8 rounded bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
          {icon}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-medium text-gray-800 truncate">{attName(att)}</div>
          <div className="text-[10px] text-amber-700">
            {formatBytes(att.sizeBytes)} · {reason === "tooLarge" ? "too large to store" : "not stored"}
          </div>
        </div>
      </div>
      <div className="text-[9px] text-gray-400 mt-1 leading-snug">
        {reason === "tooLarge"
          ? "Over the storage size limit — not stored. Ask the sender to share it via a link."
          : "Storage refused this file — the message is here, the file is not. It retries on the next import."}
      </div>
    </div>
  );
}

/* ─── Main AttachmentCard ─── */
export function AttachmentCard({
  att,
  summaryShownAbove = false,
  onSolidBubble = false,
}: {
  att: Attachment;
  /* True when the message bubble already renders a real AI summary as its
     headline — a voice note then folds its transcript behind a toggle so the
     summary isn't drowned by the raw wall. */
  summaryShownAbove?: boolean;
  /* True when this card sits inside the solid outbound bubble — the voice
     player flips to white-alpha inks so it reads on #0A84FF. */
  onSolidBubble?: boolean;
}) {
  /* Worker flags files it couldn't store — over the cap, or rejected by
     storage. Surface them honestly rather than as a broken/openable card. */
  const notStored = att as LooseAtt & { tooLarge?: boolean; uploadFailed?: boolean };
  if (notStored.tooLarge) return <NotStoredCard att={att} reason="tooLarge" />;
  if (notStored.uploadFailed) return <NotStoredCard att={att} reason="uploadFailed" />;
  switch (attKind(att)) {
    case "audio":
      return <VoiceNotePlayer att={att} collapsed={summaryShownAbove} solid={onSolidBubble} />;
    case "pdf":
      return <PDFCard att={att} />;
    case "image":
      return <ImageCard att={att} />;
    case "video":
      return <VideoCard att={att} />;
    default:
      return <GenericCard att={att} />;
  }
}

/* Pure helpers reused by the conversation media viewer (ConversationPanel
   Files & media slide-in) so it classifies + opens attachments with the
   exact same logic the cards use — no second source of truth. */
export { attKind, attName, attImageSrc, attDownloadHref, formatBytes, formatDuration };
