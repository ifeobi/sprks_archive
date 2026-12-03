/* ═══ Phone matching — resolve an inbound caller number to a Contact ═══
   Used by the voice caller-pop (Stage 1). SPRKS contacts carry only free-text
   `phone` / `whatsapp` strings (e.g. "+32 3 226 19 07", "0032 475 …") — there is
   no stored E.164, so matching is suffix-based on the significant digits.

   Collision guard (the ambiguity Codex flagged): we only ever compare the
   trailing significant digits and require an 8-digit overlap, and we surface
   MULTIPLE matches as ambiguous rather than silently picking one. A short shared
   tail never produces a match, and a shared office line that genuinely maps to
   two contacts is reported honestly as ambiguous so the pop can say so.

   Pure functions, no React / store deps — unit-testable in isolation. */

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Minimum trailing-digit overlap to call two numbers the same. Belgian/EU
    subscriber numbers run ~8–9 digits after the country code, so 8 is the safe
    floor: long enough to avoid coincidental tails, short enough to bridge the
    national-trunk-prefix vs +CC formatting gap (03 808 7200 ↔ +32 3 808 7200). */
const MIN_OVERLAP = 8;

/** Strip a raw phone string to its significant digits: remove all punctuation /
    spaces and the leading "00" international access code so "+32…", "0032…" and
    a spaced national form all reduce to the same comparable tail. */
export function phoneDigits(raw: string | null | undefined): string {
  let d = (raw ?? "").replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  return d;
}

/** The canonical handle for a VOICE thread_key — bare digits, falling back to
    trim+lowercase for a no-digit/anonymous CLI. This is the SINGLE source of
    truth shared by the persisted key (conversationToRow) AND the in-memory
    caller-pop reuse (DeskStore.logInboundCall): both layers MUST decide
    "same caller?" the identical way, or one merges two callers that the other
    would split. Mirrors the worker's lineDigits()-derived voice key exactly. */
export function voiceKeyHandle(raw: string | null | undefined): string {
  return phoneDigits(raw) || (raw ?? "").trim().toLowerCase();
}

/** True when two phone strings denote the same line. Both are reduced to digits
    and compared on their last MIN_OVERLAP significant digits — the subscriber
    body that survives every formatting difference (national trunk "0", +CC,
    "00" intl, spacing). Comparing a fixed-length tail (rather than requiring one
    to be a full suffix of the other) is what bridges "03 808 72 00" ↔
    "+32 3 808 72 00": the leading trunk-0 vs "32" country code differ, but the
    last 8 digits are identical. Numbers shorter than the overlap never match. */
export function sameNumber(a: string | null | undefined, b: string | null | undefined): boolean {
  const da = phoneDigits(a);
  const db = phoneDigits(b);
  if (da.length < MIN_OVERLAP || db.length < MIN_OVERLAP) return false;
  return da.slice(-MIN_OVERLAP) === db.slice(-MIN_OVERLAP);
}

/** Every phone-like field we'll test on a contact — the primary fields PLUS any
    extra numbers the contact editor / import stored in arrays (`additionalPhones`,
    `phones`, on the row or inside its `data` blob). Mirrors the server-side
    `phones_norm` set (migration 0127) so a call from a known person's saved 2nd
    number still matches them instead of reading as unknown. */
/** Every number a contact is reachable on — promoted fields, legacy fields, and
 *  the imported lists. Exported because the shared-number check must ask the
 *  SAME question the matcher does; two half-copies of this list is how an owner
 *  goes missing and one person's calls get filed under another's name. */
export function contactNumbers(c: any): string[] {
  const out: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === "string" && v.trim().length > 0) out.push(v);
  };
  push(c?.phone);
  push(c?.whatsapp);
  push(c?.mobile);
  push(c?.tel);
  for (const arr of [c?.additionalPhones, c?.phones, c?.data?.additionalPhones, c?.data?.phones]) {
    if (Array.isArray(arr)) for (const v of arr) push(typeof v === "object" && v ? v.value ?? v.number : v);
  }
  return out;
}

export type PhoneMatch = {
  /** The single best contact, or null when nothing matched. */
  contact: any | null;
  /** True when more than one distinct contact matched — the pop must not pretend
      to know who it is. */
  ambiguous: boolean;
  /** All distinct contacts that matched (>=2 → ambiguous). */
  candidates: any[];
};

/** Match an inbound caller number against a contact list. Returns the single
    contact when exactly one matches, flags ambiguity when several do, and null
    when none do. Never throws on dirty data. */
export function matchContactByPhone(
  caller: string | null | undefined,
  contacts: ReadonlyArray<any>,
): PhoneMatch {
  const callerDigits = phoneDigits(caller);
  if (callerDigits.length < MIN_OVERLAP || !Array.isArray(contacts)) {
    return { contact: null, ambiguous: false, candidates: [] };
  }
  const seen = new Set<unknown>();
  const candidates: any[] = [];
  for (const c of contacts) {
    if (!c) continue;
    const hit = contactNumbers(c).some((n) => sameNumber(n, caller));
    if (!hit) continue;
    // De-dupe by stable identity (uuid first, then legacy id) so the same
    // contact surfaced twice (phone + whatsapp both match) counts once.
    const key = c.uuid ?? c.id ?? c;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(c);
  }
  return {
    // Honest contract: a single best contact ONLY when exactly one matched.
    // Ambiguous (>1) → null, so no caller can mistake a guess for a known match.
    contact: candidates.length === 1 ? candidates[0] : null,
    ambiguous: candidates.length > 1,
    candidates,
  };
}
