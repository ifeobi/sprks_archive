/**
 * Pure outbound-dial eligibility logic (Lane B — browser dials the phone.systems
 * extension via sip.js SimpleUser.call). No env, no I/O, no React, no SIP — every
 * branch is reachable in a unit test. Shared by the server credentials route
 * (`computeOutboundOk`) and the browser dial gate (`evaluateDialEligibility` +
 * `isTrustedGesture`), so the exact same rule governs what the route blesses and
 * what the button will let dial.
 *
 * SECURITY (CONTRACT INV-1/INV-2/INV-3, AUTH-3):
 *   • The browser may call SimpleUser.call ONLY from a trusted UI gesture while
 *     the softphone is REGISTERED, the server-computed outbound eligibility is
 *     true, and the outbound line is resolved.
 *   • Outbound eligibility (`computeOutboundOk`) requires BOTH the service-role
 *     outbound blessing (`data.outbound_browser_ok === true`) AND a rotated
 *     password (`data.password_rotated_at` present). Either missing → not
 *     dial-eligible. These fields are set out-of-band (service-role) at go-live;
 *     any ordinary Settings save rewrites `data` and thereby CLEARS them, so a
 *     password/config change invalidates the blessing until it is re-set.
 *   • This module NEVER sees or returns a secret — it decides a boolean/reason
 *     from non-secret flags only.
 */

/** Parse a value that MUST be a valid ISO timestamp → epoch ms, or null when it
 *  isn't a parseable non-empty string. Fails closed for garbage/empty/non-string
 *  (an unparseable "blessing date" can never grant capability). */
function isoMs(v: unknown): number | null {
  if (typeof v !== "string" || v.trim() === "") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * Server-side outbound eligibility (CONTRACT INV-3, AC-3). The browser extension
 * may place calls ONLY when this exact credential is blessed AND its password was
 * rotated AT OR AFTER that blessing — so the browser can never hold a credential
 * older than the outbound grant. Presence is NOT enough: BOTH `outbound_blessed_at`
 * and `password_rotated_at` must be VALID ISO timestamps, and `rotated_at >=
 * blessed_at`, with the explicit `outbound_browser_ok === true` kill-switch on top.
 * Any missing/invalid/out-of-order value fails closed. All three are set together
 * by the one service-role bless write; any ordinary Settings save rewrites `data`
 * and clears them, so a password/config change invalidates the blessing.
 */
export function computeOutboundOk(data: {
  outbound_browser_ok?: unknown;
  outbound_blessed_at?: unknown;
  password_rotated_at?: unknown;
}): boolean {
  if (data.outbound_browser_ok !== true) return false;
  const blessedAt = isoMs(data.outbound_blessed_at);
  const rotatedAt = isoMs(data.password_rotated_at);
  if (blessedAt === null || rotatedAt === null) return false; // missing/invalid → closed
  return rotatedAt >= blessedAt; // password rotated at/after the blessing
}

/** The precise reason a Call-back control is disabled — each maps to one honest
 *  tooltip (CONTRACT EDGE-2). Order matters: the FIRST failing gate wins, so the
 *  operator is told the nearest missing thing. */
export type DialBlockReason =
  /** No softphone extension is set up for this operator at all. */
  | "not_configured"
  /** The softphone is set up but not currently registered/online. */
  | "not_registered"
  /** Registered, but this credential isn't blessed + rotated for outbound. */
  | "outbound_not_enabled"
  /** Can't resolve which brand line the call-back would go out on. */
  | "line_unknown"
  /** The thread's line doesn't match the extension's attested outgoing caller ID
   *  — dialing would SHOW a different number than the UI claims (honesty gap). */
  | "line_mismatch";

export type DialEligibility = { ok: true } | { ok: false; reason: DialBlockReason };

/**
 * INV-1 gate evaluation for the browser dial. Each gate INDEPENDENTLY blocks the
 * dial (CONTRACT AC-1): a single false input yields `ok:false` with that gate's
 * reason, in fixed precedence. Pure — the button computes its disabled tooltip
 * from this, and `placeCall` re-checks it at call time (defence in depth).
 *
 * @param configured  a softphone extension exists for this operator (registration
 *                     is not the honest "no softphone set up" dead-end).
 * @param registration the live RegistrationStatus ("registered" required).
 * @param outboundOk   the server-computed `computeOutboundOk` for this credential.
 * @param lineResolved the outbound VoiceLine attribution resolved (INV-6/AC-8).
 * @param lineExt      the resolved target line's extension (what the UI claims).
 * @param callerLineExt the service-role ATTESTED extension whose caller ID the
 *   provider actually shows (data.caller_line_ext). When it disagrees with
 *   `lineExt`, the "from <brand>" claim would be false → `line_mismatch`. Both
 *   absent ⇒ no attestation to check (unchanged behaviour for the current,
 *   un-blessed build, where an earlier gate blocks anyway).
 */
export function evaluateDialEligibility(g: {
  configured: boolean;
  registration: string;
  outboundOk: boolean;
  lineResolved: boolean;
  lineExt?: string;
  callerLineExt?: string;
}): DialEligibility {
  if (!g.configured) return { ok: false, reason: "not_configured" };
  if (g.registration !== "registered") return { ok: false, reason: "not_registered" };
  if (!g.outboundOk) return { ok: false, reason: "outbound_not_enabled" };
  if (!g.lineResolved) return { ok: false, reason: "line_unknown" };
  // Caller-ID attestation: the line the UI will name must EQUAL the extension's
  // attested outgoing number. Empty-normalized so "both unset" is not a mismatch
  // (the earlier outbound_not_enabled gate covers the un-attested build).
  if ((g.lineExt ?? "") !== (g.callerLineExt ?? "")) return { ok: false, reason: "line_mismatch" };
  return { ok: true };
}

/** Plain-English disabled-tooltip for each block reason (CONTRACT EDGE-2 — the
 *  control states the EXACT missing thing, never a dead button). */
export function dialBlockMessage(reason: DialBlockReason): string {
  switch (reason) {
    case "not_configured":
      return "Set up your extension in Settings → Phone & Voice to call back.";
    case "not_registered":
      return "Your softphone isn't online — bring it online in Settings → Phone & Voice.";
    case "outbound_not_enabled":
      return "Outbound calling isn't enabled on this account yet.";
    case "line_unknown":
      return "Can't tell which line to call back from — no line on this thread's calls.";
    case "line_mismatch":
      return "This thread's line doesn't match your extension's outgoing number.";
  }
}

/**
 * TRUE only for a genuine user gesture (CONTRACT FORB-1). A plain object literal
 * `{ isTrusted: true }` is NOT enough — automation/AI/an API route could forge
 * that shape. The value must be a real DOM `Event` whose `isTrusted === true`, OR
 * a React SyntheticEvent whose `nativeEvent` is such an Event. A programmatically
 * dispatched `new Event(...)` has `isTrusted === false`, so it is rejected too;
 * only a browser-originated user gesture carries `isTrusted === true`. (In a
 * jsdom test, construct an `Event` and override its `isTrusted` to exercise the
 * trusted path.) Non-Event inputs — plain objects, `undefined`, strings — fail.
 */
export function isTrustedGesture(ev: unknown): boolean {
  const isTrustedEvent = (e: unknown): boolean =>
    typeof Event !== "undefined" && e instanceof Event && e.isTrusted === true;
  if (isTrustedEvent(ev)) return true;
  // React SyntheticEvent — verify its underlying native event.
  const native = (ev as { nativeEvent?: unknown } | null | undefined)?.nativeEvent;
  return isTrustedEvent(native);
}
