/* The ONE first-gesture primer for every attention signal in SPRKS.
 *
 * Two browser rules make an alert silent unless it is prepared on a real user
 * gesture:
 *   • Notification.requestPermission() is only honoured (and only tasteful)
 *     from a gesture, never on load.
 *   • Autoplay: a media element cannot start until the document has had a user
 *     activation. Playing a silent clip during the gesture banks that
 *     activation, so a ring that arrives 40 minutes later is actually audible.
 *
 * There are TWO alert systems (live-chat arrivals, live call rings) and they
 * must NOT install competing primers — two listeners racing on the same
 * pointerdown would fire two permission prompts and double-arm the audio
 * unlock. So this module is the single armed primer, reference-counted: every
 * caller gets its own cleanup, the listeners exist once, and they are removed
 * when the last caller unmounts.
 *
 * Framework-free + every environment access typeof-guarded, so it is unit
 * testable and SSR-safe. */

/** Mute predicates registered by the alert systems. The permission prompt is
 *  skipped only when EVERY signal is muted — muting the live-chat chime must
 *  never cost the operator their call notifications. */
type MutePredicate = () => boolean;
const mutePredicates = new Set<MutePredicate>();

/** Register a "this signal is muted" reader. Idempotent per function
 *  identity; module-level registration is the intended use. */
export function registerAlertMutePredicate(fn: MutePredicate): void {
  mutePredicates.add(fn);
}

/** True only when every registered signal is muted (no registrations = not
 *  muted — an unknown signal is treated as live). */
export function allAlertsMuted(): boolean {
  if (mutePredicates.size === 0) return false;
  for (const fn of mutePredicates) {
    try {
      if (!fn()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/* A 1-sample silent 8 kHz mono WAV. Playing this during the gesture is what
   banks the autoplay activation; it is inaudible by construction. */
const SILENT_WAV_BASE64 =
  "UklGRigAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQQAAACAgICA";

let audioUnlocked = false;
let gestureSeen = false;

/** Has the operator interacted with this document since load? Callers use it
 *  only for honest logging — a signal is always ATTEMPTED regardless. */
export function hasUserGesture(): boolean {
  return gestureSeen;
}

/** Has a silent clip been played through on a gesture (so later playback is
 *  allowed to start)? */
export function isAudioUnlocked(): boolean {
  return audioUnlocked;
}

function unlockAudio(): void {
  if (audioUnlocked || typeof window === "undefined" || typeof Audio === "undefined") return;
  try {
    const a = new Audio(`data:audio/wav;base64,${SILENT_WAV_BASE64}`);
    a.volume = 0;
    const p = a.play();
    if (p && typeof p.then === "function") {
      p.then(
        () => {
          audioUnlocked = true;
          try {
            a.pause();
          } catch {
            /* already ended */
          }
        },
        () => {
          /* Still blocked (rare — this IS a gesture). The visual signal carries it. */
        },
      );
    } else {
      audioUnlocked = true;
    }
  } catch {
    /* no audio in this environment */
  }
}

function requestNotificationPermission(): void {
  if (typeof Notification === "undefined") return;
  if (Notification.permission !== "default") return;
  if (allAlertsMuted()) return;
  try {
    void Notification.requestPermission();
  } catch {
    /* Safari <16 used the callback form — ignore; nothing to notify with. */
  }
}

let refCount = 0;
let detach: (() => void) | null = null;

function arm(): void {
  if (detach || typeof window === "undefined") return;
  const handler = () => {
    gestureSeen = true;
    /* Fire once, then detach BOTH listeners (a pointerdown must also remove the
       keydown twin — { once: true } only removes the one that fired). */
    window.removeEventListener("pointerdown", handler);
    window.removeEventListener("keydown", handler);
    detach = null;
    unlockAudio();
    requestNotificationPermission();
  };
  window.addEventListener("pointerdown", handler, { once: true });
  window.addEventListener("keydown", handler, { once: true });
  detach = () => {
    window.removeEventListener("pointerdown", handler);
    window.removeEventListener("keydown", handler);
    detach = null;
  };
}

/** Arm the shared first-gesture primer (audio unlock + Notification
 *  permission). Safe to call from several mounts — the listeners are installed
 *  once and removed when the last caller cleans up. Returns that caller's
 *  cleanup; calling it twice is a no-op. */
export function installAttentionPrimer(): () => void {
  if (typeof window === "undefined") return () => {};
  refCount += 1;
  arm();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    refCount = Math.max(0, refCount - 1);
    if (refCount === 0) detach?.();
  };
}

/** Test seam — reset the module's one-shot state. Never called by the app. */
export function __resetAttentionPrimerForTests(): void {
  detach?.();
  refCount = 0;
  audioUnlocked = false;
  gestureSeen = false;
  mutePredicates.clear();
}
