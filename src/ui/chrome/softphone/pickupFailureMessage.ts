/**
 * Plain-English mapping of a browser call-pickup failure.
 *
 * When the operator presses "Answer here" and `softphone.answer()` fails, SIP.js /
 * getUserMedia hand back a raw, technical reason (a DOMException name, an SDP/ICE
 * error, etc.). CallerPop used to swallow that and show one generic line; this helper
 * turns the raw reason into actionable guidance AND preserves the raw text so the exact
 * cause is still visible for diagnosis (mic-permission vs no-device vs media-negotiation).
 *
 * Pure + framework-free so it's unit-testable without a live SIP server (mirrors the
 * pure-kernel style of sipSession.ts + callRouting.ts).
 */

export type PickupFailure = {
  /** Actionable, plain-English line shown on the ring card + in the toast. */
  guidance: string;
  /** The original technical reason, trimmed — shown small ("Details: …") for diagnosis.
   *  Omitted when there was no reason to show. */
  raw?: string;
};

export function pickupFailureMessage(rawReason?: string): PickupFailure {
  const raw = rawReason?.trim() || undefined;
  const r = raw ?? "";

  let guidance: string;
  if (/permission|denied|not\s*allowed|NotAllowed/i.test(r)) {
    // getUserMedia NotAllowedError — the mic was blocked or dismissed for this site.
    // Don't say "press Answer here again": a denial sticks, so the button is gone for
    // this call and re-pressing won't re-prompt — the fix is the browser site setting,
    // which then lets the NEXT call connect here (Codex review, 2026-06-25).
    guidance = "Microphone blocked — allow it for this site in your browser, then calls can connect here.";
  } else if (/NotFound|device not found|requested device|no\s.*(microphone|mic)\b/i.test(r)) {
    // NotFoundError — no input device available.
    guidance = "No microphone found — connect one to answer in the browser.";
  } else if (/NotReadable|in use|already in use|busy/i.test(r)) {
    // NotReadableError — the OS handed the mic to another app.
    guidance = "Your microphone is busy in another app — close it and try again.";
  } else if (/overconstrained|constraint/i.test(r)) {
    guidance = "Microphone setup issue — answer on your phone instead.";
  } else if (/timeout|timed out/i.test(r)) {
    // Media never established (our 20s watchdog, or a stalled ICE/DTLS negotiation).
    guidance = "The call's audio didn't connect in time — answer on your phone.";
  } else {
    // SDP/ICE/transport or any unrecognised reason — the call rang here but the audio
    // leg couldn't be set up. Falling back to the phone is the honest next step.
    guidance = "Couldn't connect the call's audio — answer on your phone.";
  }

  return raw ? { guidance, raw } : { guidance };
}
