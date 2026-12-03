/* ═══ Official / blue mode — the active dual-book view flag ═══

   Blue (official) = the on-the-books view; shows only is_blue records.
   Red (unofficial) = the complete view; shows EVERYTHING (blue + red).
   Red is the superset, not "red only".

   This module owns ONLY the active flag for the current tab. The read
   filter lives in blueScope.ts, the create-side stamp in stampMode.ts,
   the switch detector in modeSwitchMachine.ts / useModeSwitch.

   Storage: sessionStorage key `sprks.officialMode.v1`. sessionStorage —
   NOT localStorage — is deliberate: the unofficial view must not persist
   across sessions, so every fresh session starts official. Mode is
   per-tab, which is correct (each tab is its own view).

   Mirrors the locale.ts idiom: a storage read/write + a subscribe()
   change feed so non-React consumers can react to a flip. The
   useSyncExternalStore glue lives in useOfficialMode.tsx. */

const KEY = "sprks.officialMode.v1";

/** Default = official / blue. Nothing hides by accident; red is opt-in. */
export const DEFAULT_OFFICIAL = true;

/* Whether the CURRENT principal is authorized to see the red (unofficial)
   superset. Set by useModeSwitch from the live operator's own red-access grant
   (profiles.red_entities) — NEVER from any client-settable storage, and never
   from a roster tier — and defaults to false (fail-safe official). Red is
   honoured ONLY when this is true, so an ungranted operator cannot reveal red
   rows by hand-editing the sessionStorage flag in devtools (every dual-book
   repo reads through readOfficialMode()). This is the client-side half of the
   gate; the durable boundary is server/RLS on is_blue, which reads the very
   same grant column via current_user_red_entities().
   (Codex P1, 2026-06-19.) */
let redAllowed = false;

/** Set the red-mode capability from the resolved grant. Notifies so
    consumers re-read when authorization changes (login / logout / role). */
export function setRedAllowed(allowed: boolean): void {
  if (allowed === redAllowed) return;
  redAllowed = allowed;
  notifyChange();
}

/* PER-COMPANY sight is deliberately NOT cached here. The repair paths that
   need "can this operator see both books for this company?" resolve it at
   OPERATION time from current_user_red_entities() — the RLS's own authority,
   under the real JWT (src/lib/mode/liveBookSight.ts). A login-time cache was
   built and removed the same day: revoked mid-session it kept answering
   "sighted" while RLS already filtered, which is exactly the stale answer
   the partial-sight invariant exists to forbid. */

/* NOTE — the grant is per COMPANY but this flag is per TAB. An operator
   granted a subset of their companies can be in red mode while working a
   company whose red book they do not hold: reads there show only official
   rows (RLS hides the rest) and red creates are refused loudly by the DB.
   Making this flag entity-aware is the flagged follow-up (2026-07-26); a
   client-side stamp guard was built, reviewed and deliberately reverted —
   see HANDOFF-red-mode-grant-authority-2026-07-25.md. */

/** Read the active flag for this tab. true = official (blue). A principal who
    is NOT authorized for red always reads official, whatever the stored flag —
    the stored value is a UI preference, never an access grant. */
export function readOfficialMode(): boolean {
  if (typeof window === "undefined") return DEFAULT_OFFICIAL;
  if (!redAllowed) return true; // unauthorized → never honour a red flag
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw === null) return DEFAULT_OFFICIAL;
    return JSON.parse(raw) === true;
  } catch {
    return DEFAULT_OFFICIAL;
  }
}

/** Drop the stored view flag AND the red capability — the sign-out half of
    "every fresh session starts official".

    sessionStorage is scoped to the TAB, not to the auth session, so signing out
    and signing a different operator in without closing the tab left the red flag
    behind and the new session opened on the unofficial superset. The `redAllowed`
    gate above meant an ungranted operator never actually saw red rows (they read
    official regardless), so this was a view-state leak between principals rather
    than an access hole — but it still broke this module's own invariant, and for
    a second red-granted operator it silently opened them on the off-books view.
    Called from the auth provider's signOut so both sign-out buttons are covered.  */
export function clearOfficialMode(): void {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(KEY);
    } catch {
      /* private mode / disabled storage — the redAllowed reset below still applies */
    }
  }
  redAllowed = false;
  notifyChange();
}

/** Flip / set the active flag and notify subscribers. */
export function setOfficialMode(official: boolean): void {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(KEY, JSON.stringify(official));
    } catch {
      /* private mode / quota — still notify so in-memory consumers update */
    }
  }
  notifyChange();
}

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribeOfficialModeChange(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

function notifyChange(): void {
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* one bad listener doesn't break the rest */
    }
  });
}
