/**
 * Pure OUTGOING-call state machine + dial helpers (Lane B of outbound call-back).
 *
 * No SIP.js import, no browser APIs — the testable kernel that models ONE
 * outgoing call at a time (single-flight), plus the destination normalization
 * and the attempt-then-promote log-status math. `SoftphoneProvider` wires
 * SimpleUser.call + its delegate events into these pure events and renders the
 * derived state; `OutgoingCallPill` reads it. Mirrors the pure-kernel style of
 * `sipSession.ts` (the inbound machine) so both lifecycles are provable without
 * a live SIP server.
 *
 * Two distinct status vocabularies live here, on purpose:
 *   • OutgoingCallStatus — the UI/pill state (idle → dialing → ringing →
 *     connected → ended | failed). Drives what the operator SEES live.
 *   • the LOG status persisted on the message row (attempted → connecting →
 *     answered | no_answer | failed) — the durable, honest record. Computed by
 *     `finalizeOutboundLog`. "answered" is set ONLY from a real SIP media-
 *     established event (never fabricated — CONTRACT INV-5/FORB-3).
 */

// ─── UI / pill state machine ────────────────────────────────────────────────

export type OutgoingCallStatus =
  /** No outgoing call. */
  | "idle"
  /** Attempt row persisted, INVITE being sent (SimpleUser.call in flight/sent). */
  | "dialing"
  /** Best-effort progress: the far end is ringing (may not be detectable). */
  | "ringing"
  /** Media established — talking. */
  | "connected"
  /** Call ended normally (answered-then-hung-up, or never answered). */
  | "ended"
  /** Dial/setup failed (SIP reject, call() rejection, persistence failure). */
  | "failed";

export type OutgoingCall = {
  status: OutgoingCallStatus;
  /** Stable client dial id (crypto.randomUUID) — the message external_id key
   *  (`voice-out:<clientDialId>`) + the dedupe key against any future CDR
   *  ingest (CONTRACT INV-4/FORB-4/EDGE-3). */
  clientDialId?: string;
  /** Full SIP target the browser dialled, e.g. sip:redacted@example.invalid. */
  destinationSipUri?: string;
  /** Callee number in display E.164 (+3232960296). */
  toNumber?: string;
  /** Linked contact name, when the thread is linked. */
  contactName?: string;
  /** Outbound VoiceLine attribution (which brand line the call goes out on). */
  ext?: string;
  e164?: string;
  lineLabel?: string;
  /** The thread this call logs onto (conversations.id uuid). */
  conversationUuid?: string;
  muted: boolean;
  /** Epoch ms the dial started (INVITE send) — NOT the call-duration clock. */
  startedAt?: number;
  /** Epoch ms media was established — the call-duration clock starts here. */
  answeredAt?: number;
  endedReason?: string;
  /** The final LOG outcome (answered / no_answer / failed) — drives the pill's
   *  honest end-copy ("No answer" vs "Call failed"), distinct from the coarse
   *  UI status. Set on end. */
  outcome?: "answered" | "no_answer" | "failed";
  /** Set when the FINAL call-log write failed after the call ended — the pill
   *  surfaces an honest "Call log didn't save" note instead of a clean end
   *  (CONTRACT EDGE-4/FORB-3). */
  persistError?: string;
  /** Set when a Hang up attempt FAILED — the call is still live, the pill shows
   *  "Couldn't hang up — retry" and Hang up retries. Never a silent swallow. */
  hangupError?: string;
};

export type OutgoingCallState = { call: OutgoingCall };

export const NO_OUTGOING_CALL: OutgoingCall = { status: "idle", muted: false };

export const initialOutgoingState: OutgoingCallState = { call: NO_OUTGOING_CALL };

/** Metadata captured at dial time (everything the pill + the log row need). */
export type OutgoingDialContext = {
  clientDialId: string;
  destinationSipUri: string;
  toNumber: string;
  ext: string;
  e164: string;
  lineLabel: string;
  conversationUuid: string;
  contactName?: string;
  startedAt: number;
};

export type OutgoingCallEvent =
  | { type: "DIAL_STARTED"; ctx: OutgoingDialContext }
  | { type: "DIAL_RINGING" }
  | { type: "DIAL_ANSWERED"; answeredAt: number }
  | { type: "OUT_SET_MUTE"; muted: boolean }
  | { type: "DIAL_ENDED"; reason?: string; outcome?: "answered" | "no_answer" }
  | { type: "DIAL_FAILED"; error: string }
  /** Hang up attempt failed — the call stays live; surface a retryable note. */
  | { type: "OUT_HANGUP_FAILED"; error: string }
  /** Clear a hangup error at the start of a retry. */
  | { type: "OUT_HANGUP_RETRY" }
  /** The final call-log write failed after the call ended — surface it. Carries
   *  the clientDialId it belongs to, so a LATE failure from a prior call never
   *  marks a newer live call (CONTRACT scoping). */
  | { type: "OUT_PERSIST_FAILED"; clientDialId: string; error: string }
  | { type: "DIAL_CLEARED" };

/** TRUE while an outgoing call occupies the machine — so a second DIAL_STARTED
 *  (a double-click) can't clobber a live one (single-flight, CONTRACT EDGE-3). */
export function outgoingIsActive(status: OutgoingCallStatus): boolean {
  return status === "dialing" || status === "ringing" || status === "connected";
}

/**
 * Pure reducer. Invalid transitions return the state UNCHANGED (defensive — SIP.js
 * can fire events out of order, e.g. a late hangup after we already cleared).
 * Single-flight is enforced here: DIAL_STARTED is a no-op while a call is active,
 * so only ONE outgoing call exists at a time (the provider's synchronous ref lock
 * closes the pre-dispatch race; this is the second line of defence).
 */
export function outgoingCallReducer(
  state: OutgoingCallState,
  event: OutgoingCallEvent,
): OutgoingCallState {
  switch (event.type) {
    case "DIAL_STARTED": {
      // Reject a concurrent dial while one is active (single-flight). A fresh
      // dial is allowed only from idle / ended / failed.
      if (outgoingIsActive(state.call.status)) return state;
      const c = event.ctx;
      return {
        call: {
          status: "dialing",
          clientDialId: c.clientDialId,
          destinationSipUri: c.destinationSipUri,
          toNumber: c.toNumber,
          contactName: c.contactName,
          ext: c.ext,
          e164: c.e164,
          lineLabel: c.lineLabel,
          conversationUuid: c.conversationUuid,
          muted: false,
          startedAt: c.startedAt,
        },
      };
    }
    case "DIAL_RINGING": {
      // Best-effort progress; only meaningful while still dialing.
      if (state.call.status !== "dialing") return state;
      return { call: { ...state.call, status: "ringing" } };
    }
    case "DIAL_ANSWERED": {
      // Media established — from dialing/ringing only. answeredAt is the timer
      // origin AND the ONLY thing that can later mark the log "answered".
      if (state.call.status !== "dialing" && state.call.status !== "ringing") return state;
      return { call: { ...state.call, status: "connected", answeredAt: event.answeredAt } };
    }
    case "OUT_SET_MUTE": {
      if (state.call.status !== "connected") return state;
      return { call: { ...state.call, muted: event.muted } };
    }
    case "OUT_HANGUP_RETRY": {
      // Clear the prior hangup error as a retry begins (optimistic).
      if (state.call.hangupError === undefined) return state;
      return { call: { ...state.call, hangupError: undefined } };
    }
    case "OUT_HANGUP_FAILED": {
      // The Hang up didn't go through — the call is STILL live. Surface a
      // retryable note; never a silent swallow. Only meaningful while active.
      if (!outgoingIsActive(state.call.status)) return state;
      return { call: { ...state.call, hangupError: event.error } };
    }
    case "DIAL_ENDED": {
      if (!outgoingIsActive(state.call.status)) return state;
      // A hangup succeeded (or the call ended) → clear any stale hangup error.
      return {
        call: { ...state.call, status: "ended", endedReason: event.reason, outcome: event.outcome, hangupError: undefined },
      };
    }
    case "DIAL_FAILED": {
      // A failure can arrive from any active state; ignore once terminal.
      if (state.call.status === "idle" || state.call.status === "ended" || state.call.status === "failed") {
        return state;
      }
      return { call: { ...state.call, status: "failed", endedReason: event.error, outcome: "failed", hangupError: undefined } };
    }
    case "OUT_PERSIST_FAILED": {
      // The call itself is over; the LOG didn't save. Surface it as a failed
      // pill carrying the honest reason — never a clean "Ended" that hides a
      // lost record (CONTRACT EDGE-4/FORB-3). SCOPED: apply only when it belongs
      // to the call currently on the pill — a late failure from a prior call
      // must never mark a newer live call (CONTRACT scoping). Ignored once cleared.
      if (state.call.status === "idle") return state;
      if (state.call.clientDialId !== event.clientDialId) return state;
      return { call: { ...state.call, status: "failed", endedReason: event.error, persistError: event.error } };
    }
    case "DIAL_CLEARED": {
      if (state.call.status === "idle") return state;
      return { call: NO_OUTGOING_CALL };
    }
    default:
      return state;
  }
}

/** The outgoing call is connecting or live — show the live pill controls. */
export function isOutgoingLive(state: OutgoingCallState): boolean {
  const s = state.call.status;
  return s === "dialing" || s === "ringing" || s === "connected";
}

// ─── Destination normalization (CONTRACT EDGE-1) ────────────────────────────

export type NormalizedTarget =
  | { ok: true; e164: string; sipUri: string }
  | { ok: false; reason: "empty" | "malformed" | "own_line" | "ambiguous_national" };

/** Digits of a phone string — strips punctuation/spaces + the leading "00"
 *  international access code, mirroring phoneMatch.phoneDigits so both layers
 *  reduce a number the same way. */
function digitsOf(raw: string): string {
  let d = raw.replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  return d;
}

/**
 * Normalize a caller's number to a SIP dial target (CONTRACT EDGE-1). We do NOT
 * guess a country: SPRKS contacts are global free-text, so a leading single "0"
 * is AMBIGUOUS national (a French SampleRetailCo 06… would mis-dial as Belgian) — it is
 * REJECTED, not rewritten. Accepted forms only:
 *   • starts with "+"   → E.164, keep the digits.
 *   • starts with "00"  → international access code, strip it.
 *   • bare digits with NO leading 0 → CDR-style already-international → prefix "+".
 * Rules: any letter → malformed; leading single 0 → ambiguous_national; result
 * beginning with 0 (e.g. "+0…") → malformed; 8–15 digits required; our own line
 * numbers rejected (never dial ourselves into a loop).
 *
 *   "3232960296" / "+32 3 296 02 96" / "0032 3 296 02 96" → sip:+3232960296@<domain>
 *   "0471 23 45 67"  → REJECTED (ambiguous_national — save it international first)
 *
 * @param ownLineE164s every VoiceLine.e164 (own DIDs) — a destination whose
 *   trailing 8 significant digits match one of these is rejected (mirrors
 *   lineForDialed's 8-digit line match).
 */
export function normalizeDialTarget(
  raw: string | null | undefined,
  sipDomain: string,
  ownLineE164s: readonly string[],
): NormalizedTarget {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return { ok: false, reason: "empty" };
  if (/[a-zA-Z]/.test(trimmed)) return { ok: false, reason: "malformed" }; // prose-contaminated
  const hasPlus = trimmed.startsWith("+");
  let d = trimmed.replace(/[^\d]/g, "");
  if (!d) return { ok: false, reason: "malformed" };
  if (hasPlus) {
    // already international; digits are the E.164 body verbatim
  } else if (d.startsWith("00")) {
    d = d.slice(2); // international access code
  } else if (d.startsWith("0")) {
    // National trunk form with no country context — we refuse to guess (+32 vs
    // +33 …); the operator saves it international first.
    return { ok: false, reason: "ambiguous_national" };
  }
  // else: bare digits, no leading 0 → treat as already-international.
  if (d.startsWith("0")) return { ok: false, reason: "malformed" }; // never emit +0…
  // E.164: 8–15 significant digits (shorter is a fragment/extension; longer
  // exceeds the E.164 max).
  if (d.length < 8 || d.length > 15) return { ok: false, reason: "malformed" };
  const tail = d.slice(-8);
  for (const own of ownLineE164s) {
    const od = digitsOf(own);
    if (od.length >= 8 && od.slice(-8) === tail) return { ok: false, reason: "own_line" };
  }
  const e164 = `+${d}`;
  const domain = (sipDomain || "sip.phone.systems").trim();
  return { ok: true, e164, sipUri: `sip:${e164}@${domain}` };
}

// ─── Attempt-then-promote LOG status (CONTRACT INV-5) ───────────────────────

export type OutboundLogStatus = "attempted" | "connecting" | "answered" | "no_answer" | "failed";

/** How long (ms) an ended-before-answer call must have lasted to read as a real
 *  "no answer" rather than a failed setup, WHEN we can't observe SIP ringing. A
 *  call that dies in under this window never really rang (provider denial / bad
 *  destination), so it's classified failed, not no_answer. */
const MIN_RING_MS = 5_000;

/**
 * The FINAL log status + duration when an outgoing call ends. Derived ONLY from
 * real timestamps + observed SIP progress — never a fabricated "answered"
 * (INV-5):
 *   • failed=true                    → "failed" (no duration)
 *   • media was established          → "answered", durationSec = floor(secs)
 *   • ended before answer:
 *       - rang === true              → "no_answer" (it genuinely rang, no pickup)
 *       - rang === false             → "failed"    (provider denial — never rang)
 *       - rang unknown (our sip.js SimpleUser wrapper does NOT surface 180-Ringing
 *         progress) → HEURISTIC: died < MIN_RING_MS after dial with no ring reads
 *         as a failed setup; a longer unanswered call reads as no_answer.
 * durationSec is a floored, non-negative integer; a non-finite clock → failed.
 */
export function finalizeOutboundLog(args: {
  answeredAtMs?: number;
  endedAtMs: number;
  /** Dial-start epoch ms — anchors the "did it ring long enough?" heuristic. */
  dialedAtMs?: number;
  /** Whether the far end was observed RINGING (180). undefined = unobservable. */
  rang?: boolean;
  failed?: boolean;
}): { status: "answered" | "no_answer" | "failed"; durationSec?: number } {
  if (args.failed) return { status: "failed" };
  if (typeof args.answeredAtMs === "number" && args.answeredAtMs > 0) {
    // Non-finite timestamps can never produce a real duration — a corrupt clock
    // reads as a FAILED call, never a fabricated "answered · ∞" (INV-5/EDGE-4).
    if (!Number.isFinite(args.answeredAtMs) || !Number.isFinite(args.endedAtMs)) {
      return { status: "failed" };
    }
    // Integer seconds, floored from real timestamps, never negative.
    const durationSec = Math.max(0, Math.floor((args.endedAtMs - args.answeredAtMs) / 1000));
    return { status: "answered", durationSec };
  }
  // Ended before any media. Distinguish a genuine no-pickup from a setup failure.
  if (args.rang === true) return { status: "no_answer" };
  if (args.rang === false) return { status: "failed" };
  // Ring state unobservable → time-based heuristic.
  if (
    typeof args.dialedAtMs === "number" &&
    Number.isFinite(args.dialedAtMs) &&
    Number.isFinite(args.endedAtMs) &&
    args.endedAtMs - args.dialedAtMs < MIN_RING_MS
  ) {
    return { status: "failed" };
  }
  return { status: "no_answer" };
}

// ─── Message eventPayload builders (shared by the repo + tests) ─────────────

/** The immutable dial facts every outbound-call payload carries. */
export type OutboundCallFacts = {
  clientDialId: string;
  ext: string;
  e164: string;
  lineLabel: string;
  toNumber: string;
  startedAt: string; // ISO
  contactName?: string;
};

/** The attempt-row eventPayload (CONTRACT INV-4). status:"attempted", NO
 *  simulated flag — a real outbound call is never a test ring. */
export function buildAttemptEventPayload(facts: OutboundCallFacts): Record<string, unknown> {
  return {
    kind: "call",
    direction: "outbound",
    status: "attempted" as OutboundLogStatus,
    clientDialId: facts.clientDialId,
    ext: facts.ext,
    e164: facts.e164,
    lineLabel: facts.lineLabel,
    toNumber: facts.toNumber,
    startedAt: facts.startedAt,
    ...(facts.contactName ? { contactName: facts.contactName } : {}),
  };
}

/** A promoted eventPayload — the attempt facts + the new status and (when
 *  answered/ended) the real timestamps + duration. The whole payload is rebuilt
 *  from the captured facts so a promote never depends on reading back the row
 *  (no read-modify-write race). */
export function buildPromotedEventPayload(
  facts: OutboundCallFacts,
  promote: {
    status: OutboundLogStatus;
    answeredAt?: string; // ISO
    endedAt?: string; // ISO
    durationSec?: number;
  },
): Record<string, unknown> {
  return {
    ...buildAttemptEventPayload(facts),
    status: promote.status,
    ...(promote.answeredAt ? { answeredAt: promote.answeredAt } : {}),
    ...(promote.endedAt ? { endedAt: promote.endedAt } : {}),
    // durationSec is persisted ONLY when it's a finite, non-negative integer —
    // a negative, fractional, NaN, or Infinity value is garbage and omitted, so
    // no corrupt duration ever reaches the record (INV-5/FORB-3).
    ...(Number.isInteger(promote.durationSec) && (promote.durationSec as number) >= 0
      ? { durationSec: promote.durationSec }
      : {}),
  };
}
