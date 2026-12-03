/* ═══ Undo-send window — settings + helpers ═══
   The AMBER tier of the Back & Undo design (brief: back-undo-global.md):
   outbound client messages can't be truly un-sent, so instead of a silent
   undo we hold the message for a short, operator-set countdown before it
   actually goes. During the window the operator sees a depleting bar and can
   Undo (pull it back into the composer) or Send now.

   The delay is a per-user preference persisted to localStorage. Default 15s.
   Options: 3m · 1m · 30s · 15s · 5s. */

export type SendDelayOption = { label: string; ms: number };

/* Longest first. "Off" (0 ms) = send immediately, no undo window — listed
   last so the timed options read together. The Personal-preferences picker
   sorts these ascending, so Off shows first there. */
export const SEND_DELAY_OPTIONS: SendDelayOption[] = [
  { label: "3m", ms: 180_000 },
  { label: "1m", ms: 60_000 },
  { label: "30s", ms: 30_000 },
  { label: "15s", ms: 15_000 },
  { label: "5s", ms: 5_000 },
  { label: "Off", ms: 0 },
];

export const DEFAULT_SEND_DELAY_MS = 15_000;

const STORAGE_KEY = "sprks.sendDelayMs";

/** Current undo-send delay in ms (default 15s). Reads localStorage; falls
    back to the default on SSR / private mode / unknown value. */
export function getSendDelayMs(): number {
  if (typeof window === "undefined") return DEFAULT_SEND_DELAY_MS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw == null) return DEFAULT_SEND_DELAY_MS;
    const n = parseInt(raw, 10);
    /* Only honour values that match a known option — guards against a
       stale/garbage entry. */
    if (SEND_DELAY_OPTIONS.some((o) => o.ms === n)) return n;
    return DEFAULT_SEND_DELAY_MS;
  } catch {
    return DEFAULT_SEND_DELAY_MS;
  }
}

/** Persist the operator's chosen undo-send delay. */
export function setSendDelayMs(ms: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(ms));
  } catch {
    /* private mode / quota — preference just won't persist this session */
  }
}

/** Short label for a delay value, e.g. 15000 → "15s". Falls back to a
    derived label for any non-option value. */
export function sendDelayLabel(ms: number): string {
  const opt = SEND_DELAY_OPTIONS.find((o) => o.ms === ms);
  if (opt) return opt.label;
  return ms >= 60_000 ? `${Math.round(ms / 60_000)}m` : `${Math.round(ms / 1000)}s`;
}
