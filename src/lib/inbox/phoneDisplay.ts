/* ═══ phoneDisplay — pretty international rendering for raw phone handles ═══

   Channel handles arrive as bare CC-prefixed digit runs (a WhatsApp JID's
   number part: "447961388551"; voice callers the same). Everywhere a HUMAN
   reads one it should look like a phone number — "+44 7961 388551" — while
   every piece of LOGIC (thread keys, dedup, contact matching, avatar keys,
   the manual-merge search haystack) keeps the raw handle untouched.

   Display-only by contract: call at the last moment before render, never
   before a compare or a write.

   Behavior:
     • a digit run (optionally already +/space/dash formatted, 7–15 digits)
       that parses as a REAL number → international format via libphonenumber
     • everything else — emails, names, livechat visitor ids, digit runs
       that aren't valid numbers (e.g. WhatsApp @lid pseudo-identities) —
       comes back verbatim, so it's safe to wrap any maybe-a-phone string. */

import { parsePhoneNumberFromString } from "libphonenumber-js/min";

/** Anything beyond digits + common phone punctuation means "not a phone". */
const NON_PHONE_CHAR = /[^\d+ ().-]/;

export function formatPhoneDisplay(value: string): string;
export function formatPhoneDisplay(
  value: string | null | undefined,
): string | null | undefined;
export function formatPhoneDisplay(value: string | null | undefined) {
  if (!value) return value;
  const raw = value.trim();
  if (!raw || NON_PHONE_CHAR.test(raw)) return value;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return value;
  /* Handles come CC-first without a plus — parse as E.164 either way. */
  const parsed = parsePhoneNumberFromString(
    raw.startsWith("+") ? raw : `+${digits}`,
  );
  if (!parsed || !parsed.isValid()) return value;
  return parsed.formatInternational();
}

/** Is this handle usable AS a phone number — safe to look up call history for?
 *
 *  Stricter than "has digits and no @". Contact `phone` / `whatsapp` fields are
 *  free text and a live-chat visitor id is a digit-rich UUID; both would sail
 *  through a shape test and then either open a blank drawer or, worse, query an
 *  unrelated digit tail and show someone else's calls under this name.
 *  Deliberately reuses the same character and length rules as the formatter. */
export function looksLikePhoneHandle(value: string | null | undefined): boolean {
  if (!value) return false;
  const raw = value.trim();
  if (!raw || NON_PHONE_CHAR.test(raw)) return false;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return false;
  /* Shape and length are not enough: a numeric WhatsApp pseudo-identity like
     123456789012345 is fifteen digits and no country's number. Fed to the
     history lookup it searches an 8-digit tail and can surface a STRANGER'S
     calls under this name. Require a number the parser actually recognises —
     the same bar formatPhoneDisplay uses before it reformats anything. */
  /* "0032 3 808 72 00" is a normal way to write an international number here;
     `+00…` is not a number at all, so the access prefix has to go first. The
     history matcher already understands this spelling — the affordance must not
     be the one place that does not. */
  const e164 = digits.startsWith("00") ? digits.slice(2) : digits;
  const parsed = parsePhoneNumberFromString(raw.startsWith("+") ? raw : `+${e164}`);
  return Boolean(parsed?.isValid());
}
