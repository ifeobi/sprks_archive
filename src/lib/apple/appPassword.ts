/* Apple app-specific password helpers — shared by the server connect route
   and the client Connect form.

   PURE module: no server-only imports, safe to import from both a Next.js
   route handler and a "use client" component.

   Apple shows app-specific passwords as four dash-separated groups of four
   lowercase letters (xxxx-xxxx-xxxx-xxxx), but the dashes are display-only —
   the real credential is 16 lowercase letters with no separators. Pasting the
   dashed (or space-separated) form to Apple's CardDAV endpoint can 401, so we
   normalize before sending and validate the shape so we can give a precise
   error instead of a generic auth failure.

   Brief: src/docs/briefs/apple-contacts-sync-two-way.md */

/* Hyphen / dash characters Apple (or a copy-paste) might inject:
   ASCII hyphen-minus (U+002D), the Unicode dash block U+2010–U+2015
   (hyphen, non-breaking hyphen, figure dash, en dash, em dash, horizontal
   bar), the minus sign U+2212, and the swung-dash U+2043. */
const DASH_CHARS = /[-‐‑‒–—―−⁃]/g;

/* Strip ALL whitespace and ALL dash variants, lowercase, then map the two
   unambiguous digit look-alikes back to their letters.

   A valid app-specific password is 16 LOWERCASE letters with no digits and no
   uppercase, so any digit or uppercase in a paste is a mis-read of a letter:
   lowercasing fixes case, "1" is always a mis-read "l" and "0" a mis-read "o".
   (Capital "I" just lowercases to "i" — that residual look-alike is handled by
   the live validity hint + paste guidance in the Connect form, not here.) */
export function normalizeAppPassword(raw: string): string {
  return (raw ?? "")
    .replace(/\s+/g, "")
    .replace(DASH_CHARS, "")
    .toLowerCase()
    .replace(/1/g, "l")
    .replace(/0/g, "o");
}

/* Normalize, then re-group into 4-char chunks joined by "-".
   "mtpwwxcjtpgvlckh" -> "mtpw-wxcj-tpgv-lckh"; partial "mtpwwx" -> "mtpw-wx". */
export function formatAppPassword(raw: string): string {
  const normalized = normalizeAppPassword(raw);
  const groups = normalized.match(/.{1,4}/g);
  return groups ? groups.join("-") : "";
}

/* A normalized app-specific password is exactly 16 lowercase ASCII letters. */
export function isValidAppPassword(normalized: string): boolean {
  return /^[a-z]{16}$/.test(normalized);
}

/* Plain-English live feedback for the Connect form, computed each keystroke.
   ok=true once the normalized value is a valid 16-letter code; otherwise a
   short, non-coder reason the user can act on. */
export function appPasswordStatus(raw: string): { ok: boolean; message: string } {
  const normalized = normalizeAppPassword(raw);
  if (isValidAppPassword(normalized)) {
    return { ok: true, message: "" };
  }
  if (normalized.length === 0) {
    return { ok: false, message: "Paste your 16-letter code" };
  }
  if (!/^[a-z]*$/.test(normalized)) {
    return {
      ok: false,
      message:
        "That has a character that isn't a letter — paste it straight from Apple",
    };
  }
  return { ok: false, message: `${normalized.length} of 16 letters so far` };
}
