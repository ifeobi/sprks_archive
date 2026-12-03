/* ═══ segmentBody — split a plain-text message body into text, URL,
       email, and phone segments for the bubble renderer ═══

   Email + WhatsApp bodies arrive as plain strings. The bubble renders
   them inside a `whitespace-pre-wrap` div, so `https://…`,
   `redacted@example.invalid`, and `+32(0)477 70 23 00` all read as
   text-not-link. This helper does a single pass and returns a
   structured stream that MessageBubble maps over — text chunks render
   as strings, link/email/phone chunks become `<a>` with the right
   `href` scheme.

   Pure data — no React. Keeps the helper in `src/logic/desk/`. The
   bubble (in `src/ui/desk/conversation/MessageBubble.tsx`) is the only
   place that turns the segments into JSX.

   Rules:
     • URL: `http(s)://` + non-whitespace chars. `[` and `]` are
       excluded so `[http://example.com]` renders brackets in the
       surrounding text, not in the link.
     • Email: standard redacted@example.invalid shape. Underscore + dot + dash
       allowed in both parts.
     • Phone: international `+` prefix + 6+ digits with permitted
       separators (space, parens, dashes). Conservative on purpose —
       phone matching false-positives are noisy.
     • Trailing punctuation (`.` `,` `;` `:` `!` `?` `)` `]`) is moved
       out of the URL into a trailing text segment.
     • URL takes priority over email (URLs can contain `@`). Email
       beats phone (some emails start with a `+`-marked label).
     • If `text` is empty / null, returns []. */

export type BodySegment =
  | { type: "text"; value: string }
  | { type: "link"; href: string; label: string }
  | { type: "email"; href: string; label: string }
  | { type: "phone"; href: string; label: string };

/* Combined alternation. Named groups so the loop can branch on
   which kind matched. Order matters: URL first (it may contain `@`
   and `+`), then email, then phone. */
const PATTERN = new RegExp(
  [
    /* URL — http(s)://… up to whitespace or angle/quote/bracket */
    "(?<url>https?:\\/\\/[^\\s<>\"'\\[\\]]+)",
    /* Email — redacted@example.invalid */
    "(?<email>[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,})",
    /* Phone — international +CC ... ending in a digit */
    "(?<phone>\\+\\d[\\d\\s().-]{6,}\\d)",
  ].join("|"),
  "gi",
);

const TRAIL_PUNCT = /[.,;:!?)\]]+$/;

export function segmentBody(text: string | null | undefined): BodySegment[] {
  if (!text) return [];
  const out: BodySegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  PATTERN.lastIndex = 0;

  while ((match = PATTERN.exec(text)) !== null) {
    /* Text chunk before this match. */
    if (match.index > lastIndex) {
      out.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }

    const raw = match[0];
    const groups = match.groups ?? {};

    if (groups.url) {
      /* Strip trailing punctuation so end-of-sentence dots stay in
         the prose, not in the href. */
      const trail = raw.match(TRAIL_PUNCT)?.[0] ?? "";
      const url = trail ? raw.slice(0, -trail.length) : raw;
      out.push({ type: "link", href: url, label: url });
      if (trail) out.push({ type: "text", value: trail });
    } else if (groups.email) {
      out.push({ type: "email", href: `mailto:${raw}`, label: raw });
    } else if (groups.phone) {
      /* Strip whitespace + separators from the tel: href so the
         dialer gets a clean string; keep the original label so the
         visual matches what the sender wrote. */
      const dialHref = `tel:${raw.replace(/[\s().-]/g, "")}`;
      out.push({ type: "phone", href: dialHref, label: raw });
    }

    lastIndex = match.index + raw.length;
  }

  /* Tail text after the last match. */
  if (lastIndex < text.length) {
    out.push({ type: "text", value: text.slice(lastIndex) });
  }

  return out;
}
