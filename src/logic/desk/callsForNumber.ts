/* ═══ callsForNumber — every call a phone number ever made or received ═══
   A voice call is logged as a message on ONE conversation, and conversations key
   per person × brand line. So today a number that rang two brand lines, or a
   person who calls from a second number, has its history split across threads
   with nothing showing it whole — and an UNLINKED caller's history is orphaned
   entirely (no contact to hang it off). This selector is the missing spine: it
   regroups logged calls by the NUMBER itself, independent of contact linkage.

   Source of truth (measured 2026-07-25, brief per-number-call-history.md): the
   `calls` table is empty and fed only by the live-ring webhook, while the real
   history — 44 calls across 19 numbers on dev — lives as voice MESSAGES. So this
   reads messages. Building on the `calls` table would render a permanently-empty
   screen, which is the false-empty this codebase keeps having to fix.

   Honesty contract, inherited from the thread bubble and NOT re-litigated here:
     • `status` is passed through VERBATIM. "answered" is reserved for a call a
       human picked up IN SPRKS; a worker-ingested call that only proves it
       connected is "received" and must keep reading neutral. This module never
       promotes one to the other.
     • A missing recording is `null`, never a placeholder — the caller renders an
       honest "no recording", never a dead player.
     • Numbers are matched with the SHARED phone matcher, so "same caller?" is
       decided identically here, in the caller-pop, and in the persisted thread
       key. A private/withheld CLI has no digits and is never grouped with
       another private caller.

   Pure + input-explicit (same shape as callsForInquiry) so it unit-tests off
   the render. */

/* eslint-disable @typescript-eslint/no-explicit-any */

import type { Message } from "@/data/conversations";
import { phoneDigits, sameNumber } from "@/logic/desk/phoneMatch";

/** One logged call, flattened out of its message for a number-centric list. */
export type CallRecord = {
  messageId: string;
  /** The thread this call is logged on — the "jump to conversation" target. */
  conversationId: string | null;
  /** ISO timestamp the call happened (sentAt, falling back to createdAt). */
  at: string | null;
  direction: "in" | "out";
  /** Verbatim: answered | received | missed | voicemail | no_answer | failed | … */
  status: string;
  durationSec: number | null;
  /** Which brand line the call went through, when the payload recorded it. */
  lineLabel: string | null;
  /** The OTHER party's number — the caller for inbound, the callee for outbound. */
  otherNumber: string | null;
  contactName: string | null;
  recordingUrl: string | null;
  summary: string | null;
  keyPoints: string[];
  transcript: string | null;
  /** WhatsApp calls are end-to-end encrypted: never any media, ever. */
  isWhatsApp: boolean;
};

/** Everything known about one number, newest call first. */
export type NumberCallHistory = {
  /** Best display form seen in the data (the most recent non-empty spelling). */
  number: string;
  /** Normalized digits — the grouping key. Empty for a withheld/private CLI. */
  digits: string;
  calls: CallRecord[];
  counts: {
    total: number;
    answered: number;
    missed: number;
    outbound: number;
    withRecording: number;
  };
  firstAt: string | null;
  lastAt: string | null;
  /** Every thread these calls are spread across — the split this view heals. */
  conversationIds: string[];
  /** True when EVERY logged call was searched, so the counts above are totals.
   *  False when the read that produced `messages` hit its cap: the number filter
   *  runs here, client-side, so a capped read makes every count a floor and an
   *  empty list stops meaning "this number has none". The caller must say so —
   *  the honesty contract at the top is otherwise silently broken. */
  complete: boolean;
};

/* ─── Narrowing the READ to one number ───────────────────────────────────────
   The number lives inside the message payload in whatever spelling the carrier
   sent ("+32 3 808 72 00", "0032 3 808 7200", "03 808 72 00"), so no equality
   filter can find it and a global read filtered afterwards is capped, which
   turns a busy database into understated counts and false empties.

   What IS stable across every spelling is the DIGIT ORDER. So the query asks for
   the matcher's trailing digits interleaved with wildcards — a subsequence
   search that no separator, trunk prefix or country code can defeat — and the
   exact "same number?" decision still happens here, in the matcher. The pattern
   is deliberately LOOSE: over-matching is harmless (the matcher drops the
   strays), under-matching would read as "this number never called".

   Measured against dev 2026-07-25: for the 8 busiest of its 18 numbers, the
   narrowed read returned exactly the calls the global read + matcher returned,
   including when the number was searched in national, 00-international and
   spaced form while stored in another. */

/** The trailing-digit window the shared matcher compares on — discovered FROM
 *  the matcher, so the query can never drift away from what it accepts. */
let overlapCache: number | null = null;
function matcherOverlap(): number {
  if (overlapCache !== null) return overlapCache;
  for (let k = 1; k <= 24; k += 1) {
    const probe = "1".repeat(k);
    if (sameNumber(probe, probe)) {
      overlapCache = k;
      return k;
    }
  }
  overlapCache = 24;
  return 24;
}

/** An ILIKE pattern that matches every spelling of `number`. Null when there is
 *  nothing to look up (a withheld CLI) — the caller must then read nothing at
 *  all rather than fall back to an unfiltered scan. */
export function numberSearchPattern(number: string | null | undefined): string | null {
  const digits = phoneDigits(number);
  if (!digits) return null;
  /* Short numbers (an extension) keep all their digits — the matcher falls back
     to exact equality for those, and the pattern still cannot miss. */
  const tail = digits.slice(-matcherOverlap());
  return `%${tail.split("").join("%")}%`;
}

/** A voice/WhatsApp call event, as distinct from any other message. */
function isCallMessage(m: Message): boolean {
  const p = (m as any)?.eventPayload;
  if (!p || p.kind !== "call") return false;
  return m.channel === "voice" || m.channel === "whatsapp";
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

/** Milliseconds for ordering. Unparseable/absent → null, never 0: a call with a
 *  broken timestamp must not sort as if it happened in 1970. */
function timeOf(rec: { at: string | null }): number | null {
  if (!rec.at) return null;
  const t = new Date(rec.at).getTime();
  return Number.isFinite(t) ? t : null;
}

/** Flatten one message into a CallRecord, or null when it isn't a call. */
export function callRecordFrom(m: Message): CallRecord | null {
  if (!isCallMessage(m)) return null;
  const p = ((m as any).eventPayload ?? {}) as Record<string, any>;
  const isWhatsApp = m.channel === "whatsapp";
  const direction: "in" | "out" = p.direction === "outbound" ? "out" : "in";
  /* The other party: who rang us (inbound) or who we rang (outbound). Outbound
     falls back to fromNumber only because older payloads wrote it there. */
  const otherNumber =
    direction === "in" ? str(p.fromNumber) : (str(p.toNumber) ?? str(p.fromNumber));
  /* Two keys carry the recording: the store's attachCallSummary writes
     `recording`, the worker may write `recordingUrl`. Read both or the audio
     behind an AI summary silently never appears. WhatsApp is always null — the
     media is E2E-encrypted, a hard wall, so claiming one would be a lie. */
  const recordingUrl = isWhatsApp
    ? null
    : (str(p.recordingUrl) ?? str(p.recording));
  const duration =
    typeof p.durationSec === "number" && Number.isFinite(p.durationSec) && p.durationSec >= 0
      ? p.durationSec
      : null;
  return {
    messageId: String((m as any).id ?? ""),
    conversationId: str((m as any).conversationUuid) ?? str((m as any).conversationId),
    at: str((m as any).sentAt) ?? str((m as any).createdAt),
    direction,
    // Verbatim — see the honesty contract at the top.
    status: str(p.status) ?? "received",
    durationSec: duration,
    lineLabel: str(p.lineLabel),
    otherNumber,
    contactName: str(p.contactName),
    recordingUrl,
    summary: isWhatsApp ? null : str(p.summary),
    keyPoints: isWhatsApp || !Array.isArray(p.keyPoints) ? [] : p.keyPoints.filter((k: unknown) => typeof k === "string"),
    transcript: isWhatsApp ? null : str(p.transcript),
    isWhatsApp,
  };
}

/** Newest first; records with an unusable timestamp sink to the bottom in their
 *  original order rather than jumping to the top as epoch-zero. */
function byNewestFirst(a: CallRecord, b: CallRecord): number {
  const ta = timeOf(a);
  const tb = timeOf(b);
  if (ta === null && tb === null) return 0;
  if (ta === null) return 1;
  if (tb === null) return -1;
  return tb - ta;
}

function summarize(
  number: string,
  digits: string,
  calls: CallRecord[],
  complete: boolean,
): NumberCallHistory {
  const sorted = [...calls].sort(byNewestFirst);
  const dated = sorted.map(timeOf).filter((t): t is number => t !== null);
  const conversationIds: string[] = [];
  for (const c of sorted) {
    if (c.conversationId && !conversationIds.includes(c.conversationId)) {
      conversationIds.push(c.conversationId);
    }
  }
  return {
    number,
    digits,
    calls: sorted,
    counts: {
      total: sorted.length,
      // "answered" is counted verbatim — a merely-connected call stays out of it.
      answered: sorted.filter((c) => c.status === "answered").length,
      missed: sorted.filter((c) => c.status === "missed").length,
      outbound: sorted.filter((c) => c.direction === "out").length,
      withRecording: sorted.filter((c) => c.recordingUrl !== null).length,
    },
    firstAt: dated.length ? new Date(Math.min(...dated)).toISOString() : null,
    lastAt: dated.length ? new Date(Math.max(...dated)).toISOString() : null,
    conversationIds,
    complete,
  };
}

/** How the messages handed in were read. `complete: false` = the read hit a cap,
 *  so what comes back is a floor, not a total. Defaults to true so a caller that
 *  genuinely holds every call keeps the plain reading. */
export type CallSearchScope = { complete?: boolean };

/**
 * Group every logged call in `messages` by the other party's number.
 *
 * Grouping key is the number's significant digits, so "+32 3 808 72 00",
 * "0032 3 808 7200" and "03 808 72 00" are ONE number — the same rule the
 * caller-pop and the persisted voice thread key use.
 *
 * Calls with no readable number (a withheld/private CLI) are deliberately NOT
 * pooled into one "unknown" bucket — two different private callers are not the
 * same person, and a view that claimed they were would be inventing a caller.
 * They are returned individually under an empty `digits`.
 */
export function groupCallsByNumber(
  messages: ReadonlyArray<Message>,
  scope: CallSearchScope = {},
): NumberCallHistory[] {
  const complete = scope.complete !== false;
  if (!Array.isArray(messages)) return [];
  const buckets = new Map<string, { number: string; at: number | null; calls: CallRecord[] }>();
  const anonymous: NumberCallHistory[] = [];

  for (const m of messages) {
    const rec = callRecordFrom(m);
    if (!rec) continue;
    const digits = phoneDigits(rec.otherNumber);
    if (!digits) {
      anonymous.push(summarize(rec.otherNumber ?? "Number withheld", "", [rec], complete));
      continue;
    }
    const bucket = buckets.get(digits);
    const t = timeOf(rec);
    if (!bucket) {
      buckets.set(digits, { number: rec.otherNumber ?? digits, at: t, calls: [rec] });
      continue;
    }
    bucket.calls.push(rec);
    /* Display the spelling from the most RECENT call — the freshest formatting
       a human actually saw, rather than whichever row happened to load first. */
    if (rec.otherNumber && (bucket.at === null || (t !== null && t >= bucket.at))) {
      bucket.number = rec.otherNumber;
      bucket.at = t;
    }
  }

  const grouped = [...buckets.entries()].map(([digits, b]) =>
    summarize(b.number, digits, b.calls, complete),
  );
  return [...grouped, ...anonymous].sort((a, b) => {
    const ta = a.lastAt ? new Date(a.lastAt).getTime() : null;
    const tb = b.lastAt ? new Date(b.lastAt).getTime() : null;
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return tb - ta;
  });
}

/**
 * Every call for ONE number, whoever it is or isn't linked to.
 *
 * Matching mirrors how the numbers were GROUPED, so the list and the lookup can
 * never disagree:
 *   • Long enough for the shared trailing-digits comparison → use it, so a saved
 *     contact number in national form finds calls logged in +CC form.
 *   • Too short for that (an internal extension, a junk CLI) → fall back to exact
 *     digit equality. Suffix matching needs a minimum overlap to be safe, but
 *     refusing to look the number up at all would make every short number in the
 *     grouped list a dead end, and returning an empty history would read as "no
 *     calls" when the truth is "we never actually looked".
 *
 * Pass `{ complete: false }` when `messages` came back capped: the returned
 * counts are then a floor and the caller must present them as one — this is the
 * only place that knows a filtered-to-nothing list may just mean "we never
 * looked that far back".
 *
 * Returns null only when there are no digits to look up at all.
 */
export function callsForNumber(
  messages: ReadonlyArray<Message>,
  number: string | null | undefined,
  scope: CallSearchScope = {},
): NumberCallHistory | null {
  const digits = phoneDigits(number);
  if (!digits || !Array.isArray(messages)) return null;
  /* Self-match is the "is this long enough for suffix matching?" test, phrased
     so it stays correct automatically if the shared minimum overlap changes. */
  const suffixSafe = sameNumber(number, number);
  const matches = (candidate: string | null) =>
    suffixSafe ? sameNumber(candidate, number) : phoneDigits(candidate) === digits;
  const calls: CallRecord[] = [];
  for (const m of messages) {
    const rec = callRecordFrom(m);
    if (rec && matches(rec.otherNumber)) calls.push(rec);
  }
  return summarize(number ?? digits, digits, calls, scope.complete !== false);
}
