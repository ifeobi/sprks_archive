/* ═══ Call-back target resolution (Lane B) ════════════════════════════════════
   Pure helpers that resolve, from a thread's call history, WHICH line a call-back
   goes out on and WHICH number to dial. Kept React-free + store-free so the
   thread header, the missed-call bubble, and the contact panel all resolve the
   SAME way — and so it's unit-testable. Attribution comes ONLY from a real call
   payload (never guessed); an unresolvable line disables Call-back (CONTRACT
   INV-6/AC-8). */

import { lineForExt, lineForDialed, type VoiceLine } from "@/data/phone-lines";
import { phoneDigits, voiceKeyHandle } from "@/logic/desk/phoneMatch";
import type { CallBackLine } from "@/ui/chrome/softphone/CallBackButton";

/** The loosely-typed call eventPayload shape (message.eventPayload). */
export type CallPayloadLike = {
  kind?: unknown;
  direction?: unknown;
  status?: unknown;
  simulated?: unknown;
  ext?: unknown;
  e164?: unknown;
  lineLabel?: unknown;
  fromNumber?: unknown;
  toNumber?: unknown;
  contactName?: unknown;
};

/** Last 8 significant digits of a number — the line-identity key used across the
 *  phone stack (phoneMatch MIN_OVERLAP / lineForDialed). "" for < 8 digits. */
function tail8(raw: string): string {
  const d = raw.replace(/[^\d]/g, "");
  return d.length >= 8 ? d.slice(-8) : "";
}

/**
 * Resolve the outbound line a call-back goes out ON — TABLE-AUTHORITATIVE, never
 * self-asserted (CONTRACT INV-6/AC-8, break-it findings 8 + 14):
 *   • The payload's `ext` MUST resolve in the static VoiceLine table. An ext that
 *     isn't in the table is unknown — we do NOT trust the payload's own
 *     `e164`/`lineLabel` (an attacker-chosen "trusted-looking brand" must never
 *     dial). No table match → null.
 *   • If the payload also carries an `e164`, it MUST be CONSISTENT with the table
 *     line's e164 (same last-8 digits). A conflict means the recorded attribution
 *     disagrees with the table → don't dial (table wins as truth) → null.
 *   • The returned fields are the TABLE's, never the payload's.
 *
 * `requireBuilt` splits the two entry lanes:
 *   • THREAD lane (default, `requireBuilt` false) — a call-back FROM a real
 *     inbound call payload is allowed even when the line's `built` flag is false.
 *     That flag is stale (SampleTradingCo receives real calls while `built:false`);
 *     blocking on it would kill the primary use case. Table+consistency still hold.
 *   • CONTACT-NUMBER lane (`requireBuilt` true) — no call payload backs it, so it
 *     requires a table line that is ALSO `built:true`.
 */
export function resolveCallbackLine(
  p: CallPayloadLike | null | undefined,
  opts?: { requireBuilt?: boolean },
): CallBackLine | null {
  if (!p) return null;
  const ext = typeof p.ext === "string" ? p.ext : "";
  const line: VoiceLine | undefined = ext ? (lineForExt(ext) ?? lineForDialed(ext)) : undefined;
  if (!line) return null; // unknown ext — never trust self-asserted fields
  // Attribution consistency: a recorded e164 that conflicts with the table's
  // e164 for this ext disqualifies the line (finding 8).
  const payloadE164 = typeof p.e164 === "string" ? p.e164 : "";
  if (payloadE164) {
    const a = tail8(payloadE164);
    const b = tail8(line.e164);
    if (a && b && a !== b) return null;
  }
  if (opts?.requireBuilt && !line.built) return null;
  return { ext: line.ext, e164: line.e164, label: line.label };
}

type MessageLike = {
  eventPayload?: unknown;
  createdAt?: string;
  sentAt?: string;
};

/**
 * The most recent INBOUND, real (non-simulated) call payload on a thread — the
 * source of both the call-back line attribution AND the number to dial. A call
 * with `direction` unset counts as inbound (the inbound logger doesn't stamp it);
 * an outbound call and a simulated test ring are excluded. Returns null when the
 * thread holds no inbound call.
 */
export function mostRecentInboundCall(messages: readonly MessageLike[]): CallPayloadLike | null {
  let best: { p: CallPayloadLike; t: number } | null = null;
  let fallback: CallPayloadLike | null = null; // first eligible, if none have a valid date
  for (const m of messages) {
    const p = (m.eventPayload ?? {}) as CallPayloadLike;
    if (p.kind !== "call") continue;
    // Count as inbound ONLY for direction "inbound" or absent (undefined/null) —
    // any other value (garbage strings like "sideways") is excluded, never
    // silently treated as inbound (CONTRACT AUTH-1/FORB-3, finding 10).
    const dir = p.direction;
    if (!(dir === undefined || dir === null || dir === "inbound")) continue;
    if (p.simulated === true) continue;
    if (fallback === null) fallback = p;
    const t = new Date(m.createdAt ?? m.sentAt ?? 0).getTime();
    // A non-finite (unparseable) timestamp must NEVER pin the pick ahead of a
    // validly-dated candidate (CONTRACT PERS-3, finding 9) — skip it for ordering.
    if (!Number.isFinite(t)) continue;
    if (!best || t >= best.t) best = { p, t };
  }
  return best?.p ?? fallback;
}

/** The number to call back for an inbound call payload — the caller's number. */
export function callbackNumberFor(p: CallPayloadLike | null | undefined): string | null {
  if (!p) return null;
  return typeof p.fromNumber === "string" && p.fromNumber.trim() ? p.fromNumber : null;
}

/** Minimal voice-thread shape for the exact-number match. */
export type VoiceThreadLike = {
  unlinkedSender?: { handle?: string } | null;
  threadKey?: string;
};

/**
 * TRUE only when `number`'s normalized digits EXACTLY match this voice thread's
 * handle — the caller-pop number (`unlinkedSender.handle`) or the thread_key
 * `voice:<digits>` (CONTRACT INV-6, finding 9). No sole-conversation fallback:
 * a contact number never borrows an unrelated voice thread just because it's the
 * only one. Pure — the contact card's call control gates on this.
 */
export function voiceThreadMatchesNumber(conv: VoiceThreadLike, number: string): boolean {
  const want = voiceKeyHandle(number);
  const h = conv.unlinkedSender?.handle;
  if (h && voiceKeyHandle(h) === want) return true;
  const tk = conv.threadKey;
  return tk?.startsWith("voice:") ? tk.slice("voice:".length) === phoneDigits(number) : false;
}
