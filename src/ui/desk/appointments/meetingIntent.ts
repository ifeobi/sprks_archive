/* Meeting-intent heuristic + cross-section draft bridge.
   Per briefs/appointments-workflow-anchored.md §4.12.

   The real signal is meant to come from the worker's `ai_extract`
   JSON (`meetingIntent` field). Until that ships, this FE-side
   heuristic scans an inbound message for scheduling language so the
   Inbox can surface an honest "Looks like a meeting request — book it?"
   chip. It's a real keyword/-pattern detector, not a fake AI verdict:
   it only fires on clear scheduling phrases.

   The draft bridge carries a one-shot pre-fill from the Inbox chip to
   the Appointments page across the section navigation. */

import type { AppointmentKind } from "@/ui/desk/DeskStore";

export type MeetingIntent = {
  isMeeting: boolean;
  /** Best-guess kind from the message wording (defaults to sales). */
  suggestedKind: AppointmentKind;
  /** A naive HH:MM if a time was mentioned, else undefined. */
  suggestedTime?: string;
  /** The phrase that triggered the detection (for the tooltip). */
  matchedOn?: string;
};

const SCHEDULING_PATTERNS: RegExp[] = [
  /\bcome (by|over|in|to)\b/i,
  /\bdrop (by|in)\b/i,
  /\bstop by\b/i,
  /\bswing by\b/i,
  /\bpop (by|in)\b/i,
  /\bcan i (come|visit|see)\b/i,
  /\b(book|schedule|set up|arrange) (a |an )?(meeting|viewing|appointment|call|visit|fitting)\b/i,
  /\bappointment\b/i,
  /\bviewing\b/i,
  /\bwhen (are|can) you (free|available)\b/i,
  /\bare you (free|available)\b/i,
  /\bmeet (up|you|with)\b/i,
  /\bsee (the|some|your) (stones?|diamonds?|pieces?|rings?)\b/i,
  /\bnext (week|monday|tuesday|wednesday|thursday|friday)\b/i,
  /\b(tomorrow|today) (morning|afternoon|at)\b/i,
];

const VIEWING_HINT = /\b(stones?|diamonds?|view|viewing|see (the|some)|carat|ct\b)\b/i;
const FITTING_HINT = /\b(fitting|try (it )?on|size|resize|ring set)\b/i;
const RETAIL_HINT = /\b(pick ?up|collect|drop ?off|repair|in store|in-store|shop)\b/i;

const TIME_PATTERN = /\b(\d{1,2})([:.](\d{2}))?\s*(am|pm)\b/i;
const TIME_24H = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;

function extractTime(text: string): string | undefined {
  const ampm = text.match(TIME_PATTERN);
  if (ampm) {
    let h = parseInt(ampm[1], 10);
    const m = ampm[3] ? parseInt(ampm[3], 10) : 0;
    const mer = ampm[4].toLowerCase();
    if (mer === "pm" && h < 12) h += 12;
    if (mer === "am" && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  const h24 = text.match(TIME_24H);
  if (h24) return `${h24[1].padStart(2, "0")}:${h24[2]}`;
  return undefined;
}

export function detectMeetingIntent(text: string | undefined | null): MeetingIntent {
  if (!text) return { isMeeting: false, suggestedKind: "sales" };
  const matched = SCHEDULING_PATTERNS.find((re) => re.test(text));
  if (!matched) return { isMeeting: false, suggestedKind: "sales" };

  let suggestedKind: AppointmentKind = "sales";
  if (VIEWING_HINT.test(text)) suggestedKind = "viewing";
  else if (FITTING_HINT.test(text)) suggestedKind = "fitting";
  else if (RETAIL_HINT.test(text)) suggestedKind = "retail";

  return {
    isMeeting: true,
    suggestedKind,
    suggestedTime: extractTime(text),
    matchedOn: text.match(matched)?.[0],
  };
}

/* ── Cross-section one-shot draft bridge ───────────────────────────── */

export type AppointmentDraftSeed = {
  kind: AppointmentKind;
  contactName?: string;
  company?: string;
  agenda?: string;
  time?: string;
};

let pendingDraft: AppointmentDraftSeed | null = null;

export function setPendingAppointmentDraft(seed: AppointmentDraftSeed) {
  pendingDraft = seed;
}

/** One-shot read — consuming clears the pending draft so a later
    navigation to Appointments doesn't re-open the dialog. */
export function consumePendingAppointmentDraft(): AppointmentDraftSeed | null {
  const d = pendingDraft;
  pendingDraft = null;
  return d;
}
