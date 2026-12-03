/* Quiet hours — the window in which SPRKS may not make a SOUND.
 *
 * SOUND ONLY, deliberately. The live band, the caller card, the tab title and
 * the OS notification are all untouched by this preference: an operator who
 * silenced the night still needs to SEE that somebody is on the line, and a
 * setting that hid live attention would be a silent drop wearing a friendly
 * label. The Settings copy says exactly that, and this module is only ever
 * consulted from the three places that produce audio.
 *
 * Read AT FIRE TIME, never cached into a component. A ring starts on an event,
 * not on a render, so `isQuietHoursActiveNow()` is called the instant a tone is
 * about to play — a preference flipped at 21:59 is honoured by the 22:00 call
 * with no subscription, no storage event, and no stale copy anywhere.
 *
 * Framework-free (no React, no supabase) and every environment access is
 * typeof-guarded, so the kernel is unit-testable and SSR-safe — the same shape
 * as callRingAlerts / livechatAlerts, which are its callers. */

/** 24h `HH:MM` strings, the same shape the app's other quiet-hours window uses
 *  (Chrome's draft-card setting) so the two read identically to an operator. */
export type QuietHoursPref = {
  enabled: boolean;
  /** Inclusive start of the silent window, `HH:MM`. */
  start: string;
  /** Exclusive end of the silent window, `HH:MM`. */
  end: string;
};

export const QUIET_HOURS_KEY = "sprks.alert-quiet-hours.v1";
export const QUIET_HOURS_EVENT = "sprks:quiet-hours-change";

/** Off by default. Turning it on is a deliberate act: a preference that silenced
 *  a new operator's phone before they ever opened Settings would look exactly
 *  like a broken ring. */
export const DEFAULT_QUIET_HOURS: QuietHoursPref = {
  enabled: false,
  start: "22:00",
  end: "07:00",
};

/** `HH:MM` → minutes past midnight, or null when it isn't a real time. */
export function parseHhMm(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min)) return null;
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/** Is `date` inside the quiet window?
 *
 *  - disabled, missing, or unparseable bounds → false. Every unknown resolves
 *    toward MAKING the sound: a mis-typed time must not silence a real call.
 *  - start === end → false. An empty window is the honest reading of "22:00 to
 *    22:00"; treating it as all-day silence would mute the whole clock off a
 *    single mis-click. (Matches the app's existing quiet-hours rule.)
 *  - overnight (start > end, e.g. 22:00→07:00) → quiet after start OR before end.
 *  - same-day (start < end, e.g. 13:00→14:00) → quiet between them.
 *
 *  Boundaries: start is INCLUSIVE, end is EXCLUSIVE — 22:00 is already quiet,
 *  07:00 already rings, so the two windows of a 24h day never overlap. Local
 *  wall-clock time, because "10pm" means the operator's 10pm. */
export function isQuietNow(
  pref: QuietHoursPref | null | undefined,
  date: Date = new Date(),
): boolean {
  if (!pref || !pref.enabled) return false;
  const start = parseHhMm(pref.start);
  const end = parseHhMm(pref.end);
  if (start === null || end === null) return false;
  if (start === end) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  if (start > end) return now >= start || now < end;
  return now >= start && now < end;
}

/* ── the stored preference ──────────────────────────────────────────────────
   This-browser localStorage, the same shape + change-event pattern as the ring
   mute and the live-chat mute next to it in Settings, so all three behave
   identically across tabs. */

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The saved window, or the default. A corrupt value reads as the default
 *  rather than throwing — the fail-open direction is "sound allowed". */
export function readQuietHours(): QuietHoursPref {
  const s = store();
  if (!s) return { ...DEFAULT_QUIET_HOURS };
  try {
    const raw = s.getItem(QUIET_HOURS_KEY);
    if (!raw) return { ...DEFAULT_QUIET_HOURS };
    const parsed = JSON.parse(raw) as Partial<QuietHoursPref> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_QUIET_HOURS };
    return {
      enabled: parsed.enabled === true,
      start: parseHhMm(parsed.start) === null ? DEFAULT_QUIET_HOURS.start : (parsed.start as string),
      end: parseHhMm(parsed.end) === null ? DEFAULT_QUIET_HOURS.end : (parsed.end as string),
    };
  } catch {
    return { ...DEFAULT_QUIET_HOURS };
  }
}

export function setQuietHours(pref: QuietHoursPref): void {
  const s = store();
  if (s) {
    try {
      s.setItem(QUIET_HOURS_KEY, JSON.stringify(pref));
    } catch {
      /* private mode / quota — keep the UI alive */
    }
  }
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(QUIET_HOURS_EVENT));
  } catch {
    /* ignore */
  }
}

/** Subscribe to quiet-hours changes (this tab + cross-tab). Returns unsubscribe. */
export function subscribeQuietHours(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === QUIET_HOURS_KEY) onChange();
  };
  window.addEventListener(QUIET_HOURS_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(QUIET_HOURS_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** The one call an alert makes right before it plays a tone. */
export function isQuietHoursActiveNow(now: Date = new Date()): boolean {
  return isQuietNow(readQuietHours(), now);
}
