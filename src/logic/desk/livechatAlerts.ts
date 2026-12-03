/* Live-chat arrival alerts — the subtle "a website visitor is waiting" signal.
 *
 * Livechat is the ONE inbox channel with a live human on the other end right
 * now, so a new inbound livechat message earns a gentle nudge that email /
 * WhatsApp (asynchronous) do not:
 *   • a quiet chime (self-contained — an embedded base64 WAV, no external asset,
 *     CSP-safe), respecting a per-browser mute preference, and
 *   • a browser Notification, but ONLY when the tab is hidden, with permission
 *     requested lazily on the operator's FIRST gesture (never on load), and a
 *     click that focuses the app + opens the thread.
 *
 * Pure client-side + framework-free (no React, no supabase) so it stays testable
 * and every environment access is typeof-guarded for SSR safety. There is no
 * existing notification-sound infra in the app (audited 2026-07-19 — the only
 * `.play()` sites are media attachments), hence the embedded chime. */

import {
  installAttentionPrimer,
  registerAlertMutePredicate,
} from "@/logic/alerts/attentionPrimer";
import { isQuietHoursActiveNow } from "@/logic/alerts/quietHours";

/* Mute preference — this-browser localStorage, mirroring the app's override
   pattern (src/data/users.ts). A change dispatches a window event so any open
   toggle re-reads live; a cross-tab flip rides the native `storage` event. */
const MUTE_KEY = "sprks.livechat-ping-muted.v1";
const MUTE_EVENT = "sprks:livechat-mute-change";

export function isLivechatPingMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setLivechatPingMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (muted) window.localStorage.setItem(MUTE_KEY, "1");
    else window.localStorage.removeItem(MUTE_KEY);
  } catch {
    /* private mode / quota — keep the UI alive */
  }
  try {
    window.dispatchEvent(new Event(MUTE_EVENT));
  } catch {
    /* ignore */
  }
}

/** Subscribe to mute-preference changes (this tab + cross-tab). Returns an
 *  unsubscribe. */
export function subscribeLivechatMute(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === MUTE_KEY) onChange();
  };
  window.addEventListener(MUTE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(MUTE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/* ── the chime ─────────────────────────────────────────────────────────────
   A soft ~300ms two-note ding (G5 → C6), mono 8kHz 16-bit PCM WAV, base64. Kept
   deliberately quiet + short so it reads as a nudge, not an alarm. */
const CHIME_WAV_BASE64 =
  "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";

let cachedAudio: HTMLAudioElement | null = null;

/** Play the chime once, unless muted. Best-effort — a rejected autoplay promise
 *  (no prior gesture) is swallowed; the notification still fires. */
export function playLivechatChime(): void {
  /* Quiet hours silence the SOUND only — the hidden-tab notification, the bell
     row and the live band's chat pill are all unaffected. Read at fire time. */
  if (typeof window === "undefined" || isLivechatPingMuted() || isQuietHoursActiveNow()) return;
  try {
    if (!cachedAudio) {
      cachedAudio = new Audio(`data:audio/wav;base64,${CHIME_WAV_BASE64}`);
      cachedAudio.volume = 0.35;
    }
    // Rewind so rapid arrivals each ping instead of being swallowed mid-play.
    cachedAudio.currentTime = 0;
    const p = cachedAudio.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    /* audio unavailable — the visual notification carries the signal */
  }
}

/* ── notification permission (lazy, gesture-primed) ──────────────────────────
   The primer itself now lives in logic/alerts/attentionPrimer — ONE armed
   first-gesture listener shared with the live-call ring, which also unlocks
   audio playback while it is there. Two systems each installing their own
   listener would race on the same pointerdown and fire two permission prompts,
   so this is deliberately a delegation, not a second implementation. Muting
   the chime no longer suppresses the prompt on its own: the shared primer skips
   it only when EVERY signal is muted, which is why the mute reader is
   registered here. */
registerAlertMutePredicate(isLivechatPingMuted);

/** Arm the shared first-gesture primer. Kept under this name because it is the
 *  live-chat side's entry point; the underlying listener is shared. Returns a
 *  cleanup. */
export function installLivechatNotificationPrimer(): () => void {
  return installAttentionPrimer();
}

/** Show a browser Notification for an arrival — ONLY when the tab is hidden
 *  (a focused operator already sees the inbox; a notification then would be
 *  noise) and permission is granted. Clicking focuses the app + runs onFocus
 *  (open the thread). No-op otherwise. */
function notifyLivechatArrival(args: { title: string; body: string; onFocus?: () => void }): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (!document.hidden) return;
  try {
    const n = new Notification(args.title, {
      body: args.body,
      tag: "sprks-livechat", // collapse a burst into one notification
      silent: true, // our own chime already played; don't double-sound
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        /* ignore */
      }
      args.onFocus?.();
      n.close();
    };
  } catch {
    /* Notification construction can throw on some platforms — non-fatal */
  }
}

/* ── chime throttle ────────────────────────────────────────────────────────
   A visitor typing three short lines is ONE arrival to a human and three
   inserts to the database — measured at up to eight chimes in ten seconds,
   which stops reading as "someone is waiting" and starts reading as a fault.
   So the chime is rate-limited PER CONVERSATION: the first message rings, the
   rest of that burst are silent, and a genuinely new arrival on another thread
   is never suppressed by a busy one.

   Deliberately per-conversation and NOT global: two different visitors arriving
   in the same ten seconds are two people waiting, and both deserve the nudge.

   SHARED ACROSS TABS (2026-08-02 review gate). A per-tab map made "one chime"
   a lie the moment SPRKS was open twice: every tab heard the same realtime
   insert and each one chimed once, so three tabs meant three chimes — the exact
   noise the throttle exists to remove. Worse, a HIDDEN tab would chime for a
   thread the operator was reading in the VISIBLE one, because suppression was
   decided per tab too. The stamps therefore live in localStorage, which every
   tab of the origin shares, and the tab that suppresses its own chime stamps
   the window as well so its siblings stay quiet.

   Still ephemeral in meaning: these stamps are a rate limiter, not a record.
   The durable trace of an arrival is the bell row the database writes — a
   throttled chime must never mean a lost row. If storage is unavailable
   (private mode, quota, a locked-down browser) it falls back to the in-memory
   map: degraded to per-tab, never silent. */
export const LIVECHAT_CHIME_THROTTLE_MS = 15_000;
/** Shared per-origin stamps: conversation id → ms of the last chime (or the
 *  last deliberate suppression). */
const CHIME_STAMP_KEY = "sprks.livechat-chime-stamps.v1";
/** Fallback when localStorage can't be used at all. Bounded the same way. */
const lastChimeAt = new Map<string, number>();

function chimeStore(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Read the shared stamps, dropping anything outside the window (and anything
 *  stamped in the future, which is a clock that jumped backwards). Returns null
 *  when storage is unusable so the caller can fall back. */
function readStamps(nowMs: number): Record<string, number> | null {
  const s = chimeStore();
  if (!s) return null;
  try {
    const raw = s.getItem(CHIME_STAMP_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    const out: Record<string, number> = {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof at !== "number") continue;
        if (nowMs - at >= LIVECHAT_CHIME_THROTTLE_MS || at > nowMs) continue;
        out[id] = at;
      }
    }
    return out;
  } catch {
    /* Corrupt JSON is treated as "no stamps" — the fail-open direction: a
       parse error must let the chime through, never mute it. */
    return {};
  }
}

function writeStamps(stamps: Record<string, number>): boolean {
  const s = chimeStore();
  if (!s) return false;
  try {
    s.setItem(CHIME_STAMP_KEY, JSON.stringify(stamps));
    return true;
  } catch {
    return false;
  }
}

/** Take the chime allowance for this conversation if it is free.
 *  `claim: false` records the window WITHOUT reporting a chime — used by the
 *  tab that suppressed its own sound because the operator is reading the
 *  thread, so the other tabs stay quiet too.
 *
 *  Pure in the sense that matters: explicitly clocked, and every decision is
 *  derived from the stamps it reads. Records the decision, so calling it twice
 *  for one message would consume the allowance twice — call it once per
 *  arrival. */
function takeChimeWindow(conversationId: string, nowMs: number, claim: boolean): boolean {
  /* No conversation id (an older payload shape) can't be throttled without
     silencing every arrival, so it always chimes — the fail-open direction. */
  if (!conversationId) return claim;
  const shared = readStamps(nowMs);
  if (shared) {
    /* readStamps already dropped anything outside the window, so "present" IS
       "still within the window". */
    const free = shared[conversationId] === undefined;
    /* Stamp ONLY when the window was free. Re-stamping on a refusal would let a
       visitor who keeps typing push the window forward forever — they would
       never earn a second chime no matter how long they waited. */
    if (free) shared[conversationId] = nowMs;
    if (writeStamps(shared)) return claim && free;
    /* The write failed after a good read (quota) — fall through to the
       in-memory map rather than letting an unrecorded stamp chime forever. */
  }
  /* Sweep expired entries while we're here — cheap, and keeps the map the size
     of "threads active in the last 15 seconds" rather than the whole session. */
  for (const [id, at] of lastChimeAt) {
    if (nowMs - at >= LIVECHAT_CHIME_THROTTLE_MS || at > nowMs) lastChimeAt.delete(id);
  }
  const free = !lastChimeAt.has(conversationId);
  if (free) lastChimeAt.set(conversationId, nowMs);
  return claim && free;
}

/** Should this arrival chime? Consumes the shared per-conversation window. */
export function shouldChimeForConversation(conversationId: string, nowMs: number): boolean {
  return takeChimeWindow(conversationId, nowMs, true);
}

/** Record the window WITHOUT chiming — the operator is reading this thread in
 *  THIS tab, so no tab of this browser should make a sound for it. */
export function suppressChimeForConversation(conversationId: string, nowMs: number): void {
  takeChimeWindow(conversationId, nowMs, false);
}

/** Test seam — clear both the shared stamps and the fallback map. */
export function __resetLivechatChimeThrottle(): void {
  lastChimeAt.clear();
  try {
    chimeStore()?.removeItem(CHIME_STAMP_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** The single entry point the Desk calls on a new inbound livechat message:
 *  quiet chime (unless muted, throttled, or the operator is already looking at
 *  that thread) + a hidden-tab notification. `brandLabel` is the entity/brand
 *  name for the title; `onFocus` opens the thread.
 *
 *  The notification is NOT throttled — it collapses on its own tag, and it is
 *  the signal for an operator who is not at the screen at all. Only the sound
 *  is rationed. */
export function alertLivechatArrival(args: {
  /** Conversation uuid — the throttle key and the "am I already in it?" key. */
  conversationId?: string;
  brandLabel?: string;
  senderName: string;
  preview: string;
  onFocus?: () => void;
  /** The operator has THIS conversation open. Combined with a visible tab it
   *  means they are already reading the message; chiming at someone who is
   *  looking straight at it is noise. */
  isThreadOpen?: boolean;
}): void {
  const visible = typeof document !== "undefined" && !document.hidden;
  const watchingThisThread = Boolean(args.isThreadOpen) && visible;
  const conversationId = args.conversationId ?? "";
  const now = Date.now();
  if (watchingThisThread) {
    /* Stamp the shared window even though WE stay silent: a hidden sibling tab
       heard the same insert, and it must not chime for a message the operator
       is looking straight at in this one. */
    suppressChimeForConversation(conversationId, now);
  } else if (shouldChimeForConversation(conversationId, now)) {
    playLivechatChime();
  }
  const who = args.senderName || "Website visitor";
  const title = args.brandLabel ? `${args.brandLabel} · ${who}` : `Website chat · ${who}`;
  notifyLivechatArrival({ title, body: args.preview || "New website chat message", onFocus: args.onFocus });
}
