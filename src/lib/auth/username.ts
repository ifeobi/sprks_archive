/** Login-username rules — PURE. No Supabase, no React, no server imports, so
 *  the browser (the Team drawer's live validation), the API routes and the
 *  tests all judge a username by exactly the same code.
 *
 *  Two rules carry the whole design:
 *
 *  1. A username can NEVER contain "@". That is what keeps "did they type an
 *     email or a username?" a decidable question — in the login screen, in the
 *     resolver, and forever after. Everything else here is hygiene.
 *
 *  2. Normalization is lossy on purpose (NFKC + trim + lowercase), so `Jun`,
 *     ` jun `, and the full-width `ｊｕｎ` are the SAME handle rather than three
 *     handles that look identical in a list. Cyrillic look-alikes are NOT
 *     folded into Latin by NFKC — they simply fail the shape rule below, which
 *     is the outcome we want: a confusable handle is rejected, never silently
 *     accepted as a second "jun".
 *
 *  See src/docs/briefs/username-or-email-login.md. */

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

/** Lowercase letter first, then letters / digits / dot / dash / underscore.
 *  Length is enforced by the quantifier so the regex alone is a complete
 *  statement of the shape (the DB check constraint is the same expression). */
const USERNAME_SHAPE = /^[a-z][a-z0-9._-]{2,29}$/;

/** Handles that must never belong to a person: they read as the system, an
 *  alias, or a role, and a login screen is the worst place to learn otherwise.
 *  Kept in sync with the identical list in the 20260805120000 migration's
 *  backfill guard. */
export const RESERVED_USERNAMES: readonly string[] = [
  "abuse",
  "admin",
  "administrator",
  "api",
  "billing",
  "contact",
  "help",
  "info",
  "no-reply",
  "noreply",
  "operator",
  "owner",
  "postmaster",
  "root",
  "security",
  "sprks",
  "staff",
  "support",
  "system",
  "team",
  "test",
  "webmaster",
];

const RESERVED = new Set(RESERVED_USERNAMES);

/** True when the typed identifier is an email rather than a username.
 *  Deliberately just "contains @": a username can't contain one, so this split
 *  is total. It is NOT an email validity check — GoTrue does that. */
export function looksLikeEmail(identifier: string): boolean {
  return identifier.includes("@");
}

/** Trim + NFKC + lowercase. Always call this before comparing, storing or
 *  looking up a username; the stored value is the normalized form. */
export function normalizeUsername(raw: string): string {
  return raw.normalize("NFKC").trim().toLowerCase();
}

export type UsernameProblem =
  | "empty"
  | "too_short"
  | "too_long"
  | "looks_like_email"
  | "shape"
  | "reserved";

export type UsernameCheck =
  | { ok: true; username: string }
  | { ok: false; problem: UsernameProblem; message: string };

/** Normalize then validate. On success the returned `username` is the exact
 *  string to store — callers must use it rather than re-deriving their own. */
export function validateUsername(raw: string): UsernameCheck {
  const username = normalizeUsername(raw ?? "");

  if (!username) {
    return { ok: false, problem: "empty", message: "Pick a username." };
  }
  if (looksLikeEmail(username)) {
    return {
      ok: false,
      problem: "looks_like_email",
      message: "A username can't contain @ — that's what the email box is for.",
    };
  }
  /* Length before shape so the message names the real problem: "too short" is
     actionable, "letters and numbers only" on a 2-letter name is not. Counted
     in code points, not UTF-16 units, so an astral character is one character
     (it fails the shape rule anyway — this only keeps the message honest). */
  const length = [...username].length;
  if (length < USERNAME_MIN_LENGTH) {
    return {
      ok: false,
      problem: "too_short",
      message: `At least ${USERNAME_MIN_LENGTH} characters.`,
    };
  }
  if (length > USERNAME_MAX_LENGTH) {
    return {
      ok: false,
      problem: "too_long",
      message: `At most ${USERNAME_MAX_LENGTH} characters.`,
    };
  }
  if (!USERNAME_SHAPE.test(username)) {
    return {
      ok: false,
      problem: "shape",
      message: "Start with a letter, then letters, numbers, dot, dash or underscore.",
    };
  }
  if (RESERVED.has(username)) {
    return { ok: false, problem: "reserved", message: "That username is reserved." };
  }
  return { ok: true, username };
}

/** A starting suggestion for the Team drawer — from the operator id (`u-jun` →
 *  `jun`) or a display name. Returns "" when nothing valid can be derived.
 *
 *  A SUGGESTION only. It is never auto-saved: two people can share a display
 *  name, so a handle derived from one must still be confirmed by the admin and
 *  proven unique by the database before it means anything. */
export function suggestUsername(seed: string): string {
  const base = normalizeUsername(seed ?? "")
    .replace(/^u-/, "")
    .replace(/[^a-z0-9._-]+/g, "")
    .replace(/^[^a-z]+/, "");
  const trimmed = base.slice(0, USERNAME_MAX_LENGTH);
  return validateUsername(trimmed).ok ? trimmed : "";
}
