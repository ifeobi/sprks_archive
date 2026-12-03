/* ═══ cleanEmailBody — presentational sanitizer for inbound email bodies ═══

   Inbound marketing / automated emails (Rapaport, Sheetal, Sendgrid blasts,
   etc.) often arrive with the plain-text part containing:
     • Tracking pixel src URLs encoded as `data:image/...;base64,...`
     • Click-tracking URLs (sendgrid.net/ls/click, mailchimp list-manage,
       hubspotlinks, mailgun, mailjet, sparkpost) wrapped across many
       lines with `-` continuation breaks
     • Long base64-ish payloads (the click-redirect tokens) wrapped to
       ~60 chars per line, looking like:
           2BjwUJc1QJKyt1MMEWUHZLZNrRj9BogghLduJbyK3PDj-2FC1z-
           2Bt5RZ0Z4a...6-2FidqUMlbWalxU7Po-2BI-
     • Triple+ newlines from the HTML→text auto-conversion

   This function is a pure presentational pass — it does NOT mutate the
   stored body; callers wrap the value at render time. Idempotent. Safe
   on null / undefined / empty input. */

const TRACKER_DOMAINS = [
  "sendgrid",
  "mailgun",
  "mailchimp",
  "list-manage",
  "hubspotlinks",
  "mailjet",
  "sparkpostmail",
  "constantcontact",
  "amazonses",
  "icpsc",
];

const TRACKER_URL_PATTERN = new RegExp(
  `https?://[\\w.-]+\\.(?:${TRACKER_DOMAINS.join("|")})\\.[a-z]{2,4}/[^\\s<>"\\]]+`,
  "gi",
);

/* Characters that count as "gibberish" — letters, digits, and the URL-safe
   set of separators that base64 / URL-encoded tokens use. A line that is
   ≥85% these chars, ≥25 chars long, and has no whitespace is treated as
   a wrapped tracker payload. */
const GIBBERISH_CHAR = /[A-Za-z0-9+/=\-_]/g;

/** Sanitize an email body for display. Pure function; returns "" on
 *  null/undefined input. Safe to call multiple times (idempotent). */
export function cleanEmailBody(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = raw;

  /* 0. Flatten raw HTML to text. A few inbound emails arrive with no
        text/plain part, so the stored body is raw `<!doctype html>…` markup;
        without this the reader shows a wall of tags. Strict trigger (doctype /
        html / body marker or a real closing block tag) so a plain-text body
        with a stray "<" is never touched. */
  if (
    /<!doctype\s+html|<html[\s>]|<body[\s>]|<\/(?:p|div|table|td|tr|span|a|br|h[1-6]|li|ul|ol|blockquote)\b/i.test(
      s,
    )
  ) {
    s = s
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      /* Strip REAL tags only — `<`+optional `/`+a letter or `!` (declarations).
         The old `/<[^>]+>/` ate literal comparisons common in trade emails, e.g.
         "diamonds < 2ct, budget > €10k" → "diamonds  €10k". A `<` followed by a
         space or digit is not a tag, so it now survives. */
      .replace(/<\/?[a-zA-Z!][^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'");
  }

  /* 1. Strip data: URL inline-image blobs. */
  s = s.replace(
    /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi,
    "[inline image]",
  );

  /* 2. Collapse single-line tracker URLs. The wrapped multi-line case is
        handled by step 3 — each fragment of a wrapped URL gets caught as
        gibberish on its own line. */
  s = s.replace(TRACKER_URL_PATTERN, "[tracking link]");

  /* 3. Line-by-line gibberish detection.
        A "gibberish line" is: trimmed length ≥ 25, no whitespace,
        does not start with http(s):// (preserve real URLs), and ≥85%
        of its chars are in [A-Za-z0-9+/=\-_]. Replaced with "[…]".
        Catches both wrapped tracker-URL fragments and wrapped base64
        payloads that didn't get hit by step 2. */
  s = s
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.length < 25) return line;
      if (/\s/.test(trimmed)) return line;
      if (/^https?:\/\//i.test(trimmed)) return line; // real URLs survive
      const gibberish = trimmed.match(GIBBERISH_CHAR)?.length ?? 0;
      if (gibberish / trimmed.length >= 0.85) return "[…]";
      return line;
    })
    .join("\n");

  /* 4. Collapse consecutive [...] markers — a wrapped 10-line payload
        becomes one marker, not ten. */
  s = s.replace(/(?:\[…\]\s*\n?){2,}/g, "[…]\n");

  /* 5. Collapse 3+ blank lines to 2 — HTML→text often introduces
        stretches of empty lines. */
  s = s.replace(/\n{3,}/g, "\n\n");

  /* 6. Trim trailing whitespace per line. */
  s = s
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n");

  return s.trim();
}
