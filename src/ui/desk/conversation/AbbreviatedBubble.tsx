"use client";

/* ═══ Abbreviation helpers — preview synth + resolve + preview flag ═══
   The Inbox conversation feed (MessageBubble → ClientBubble soft card)
   shows the AI "clean Smart-Chat" abbreviation as the default card body
   and reveals the full original via "↳ Show original". These pure
   helpers decide which abbreviation to render:

     - resolveAbbreviation — the message's own aiAbbreviation, or a
       preview synth when preview mode is on, or null (card shows the
       cleaned body directly).
     - synthesizePreviewAbbreviation — honest demo synth from the first
       sentence (visibly low-confidence) so Ben can see the compact-row
       UX before Ife's worker writes real abbreviations.
     - useAbbreviationPreview — reads the localStorage preview flag.

   HISTORY: this file also held the `AbbreviatedBubble` compact-row
   component. That flat row used a left channel-column and jumped
   outbound messages to the right (flex-row-reverse) — the exact
   left/right "jumping" Ben rejected 3×. On 2026-06-01 the abbreviation
   was folded into the left-aligned `ClientBubble` soft card (the clean
   summary is the default body; "↳ Show original" reveals the full
   message), so the jumping component was removed. Brief:
   src/docs/briefs/inbox-chat-redesign.md. */

import { useState, useEffect } from "react";
import type { Attachment, Message, MessageAiTags } from "@/data/conversations";
import { cleanEmailBody } from "@/logic/desk/cleanEmailBody";

/* ─── Preview-mode synthesis (Ife's worker not shipped yet) ───
   Honest demo path: when the operator flips
   `sprks.inbox.ai-preview.v1 = "1"` in localStorage, the conversation
   feed synthesizes an abbreviation so Ben can see the compact summary UX
   before real worker abbreviations exist. Visibly tagged confidence
   "low" so it can never be mistaken for real AI output.

   Synthesis rules:
   - First sentence of the body (capped ~80 chars) for the prose.
   - kind defaults to "general-chatter" / confidence "low" (rule-based,
     not LLM-derived).
   - No entity refs — we never fabricate an ID. */
function synthesizePreviewAbbreviation(
  message: Message,
): { aiAbbreviation: string; aiTags: MessageAiTags } | null {
  if (!message.body) return null;
  /* Strip quoted lines + collapse whitespace; take the first 80 chars of
     the first sentence-like segment. */
  const cleaned = message.body
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const firstSentence = cleaned.split(/[.!?]/, 1)[0] ?? cleaned;
  const truncated =
    firstSentence.length > 80
      ? firstSentence.slice(0, 77).trimEnd() + "…"
      : firstSentence;
  return {
    aiAbbreviation: truncated,
    aiTags: {
      kind: "general-chatter",
      confidence: "low",
      entity_refs: {},
    },
  };
}

/* ─── Preview-mode hook ───
   Returns true when the operator has enabled the abbreviation preview
   via localStorage. The caller renders a visible banner so the
   synthesized abbreviations never look like real AI output. */
export function useAbbreviationPreview(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const read = () =>
      setActive(
        window.localStorage.getItem("sprks.inbox.ai-preview.v1") === "1",
      );
    read();
    const onStorage = (e: StorageEvent) => {
      if (e.key === "sprks.inbox.ai-preview.v1") read();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return active;
}

/* ─── Junk-placeholder guard ───
   The outbound abbreviator used to be handed EMPTY bodies (attachment-only
   sends) and the model dutifully answered "Empty message" / "Message content
   not provided" — 377 such rows on dev before the pipeline guard landed
   (2026-07-07 inbox overhaul). The worker + enqueue now skip empty bodies,
   but rows written before the guard (and any prod snapshot) still carry the
   junk, so the FE refuses to render a placeholder-shaped summary on a
   message that has no text to summarize. Scoped to EMPTY bodies only: a
   real summary of a real body that happens to start with "No..." is
   untouched, and an attachment-derived summary (voice transcript, image
   description) doesn't match these shapes. */
const JUNK_ABBREVIATION_RE =
  /^(empty message|message content not provided|no message( content)?( provided)?|no content|nothing to (compress|summarize))\b/i;
export function isJunkAbbreviation(
  abbreviation: string,
  body: string | null | undefined,
): boolean {
  if ((body ?? "").trim()) return false; // real body → trust the summary
  return JUNK_ABBREVIATION_RE.test(abbreviation.trim());
}

/* ─── "Genuinely long" gate for the AI headline ───
   The worker writes an aiAbbreviation for every client message, but on a
   short WhatsApp chat the "summary" just repeats a line you can already
   read (dev 2026-07-08: of ~12.5k WhatsApp headlines, ~9.2k were verbatim
   copies of the text, and the average WhatsApp message is 31 chars). So the
   headline only earns its place over GENUINELY LONG content it actually
   compresses — a long voice-note transcript or an email wall — never a
   one-line reply. Below the floor the card just shows the real message. */
const LONG_CONTENT_MIN_CHARS = 200; // ~a full paragraph; shorter reads fine on its own, no summary needed
const MAX_ABBREV_RATIO = 0.8; // the summary must be ≥20% shorter than its source, else it's a duplicate

/* Length (chars) of the attachment-derived text on a message = the voice-note
   transcript / image OCR / description. A voice note has an empty body but a
   long transcript, so counting attachments is what keeps the useful
   long-voice-note summary. Measured from the attachments the bubble actually
   renders (passed in), falling back to the ones embedded on the message. */
function attachmentTextLength(
  message: Message,
  attachments: Attachment[] | undefined,
): number {
  const source =
    attachments && attachments.length > 0 ? attachments : message.attachments;
  let total = 0;
  for (const att of source ?? []) {
    const text = (
      att.ai?.extractedText ??
      att.ai?.originalText ??
      att.ai?.description ??
      ""
    ).trim();
    total += text.length;
  }
  return total;
}

/* True when an abbreviation earns a headline: it summarizes genuinely long
   content AND is meaningfully shorter than it (not a verbatim echo). */
function abbreviationEarnsHeadline(
  abbreviation: string,
  cleanedBody: string,
  contentLen: number,
): boolean {
  const abbrev = abbreviation.trim();
  if (abbrev.length === 0) return false;
  if (contentLen < LONG_CONTENT_MIN_CHARS) return false;
  // A verbatim echo of the typed body is never a real summary — the worker
  // stores a short body as-is as its "abbreviation", so it would just repeat
  // the line the card already shows, even when a long attachment lifts the
  // message over the length floor (dev 2026-07-08: 262 such short-body-plus-
  // long-attachment rows). Compare against the body only, not body+attachment.
  if (abbrev.toLowerCase() === cleanedBody.toLowerCase()) return false;
  return abbrev.length <= contentLen * MAX_ABBREV_RATIO;
}

/* ─── Decide which abbreviation to render ───
   Returns the message's own aiAbbreviation/aiTags when present AND the
   message is long enough to warrant a summary; falls back to the synthesized
   preview (same long-enough gate) when preview mode is on; null otherwise —
   the card then shows the cleaned body directly (no AI headline). */
export function resolveAbbreviation(
  message: Message,
  previewActive: boolean,
  attachments?: Attachment[],
): { aiAbbreviation: string; aiTags?: MessageAiTags } | null {
  // Measure the CLEANED body the bubble actually renders, not raw storage — a
  // one-line email stored as raw HTML / tracker clutter is long as stored but
  // short once cleaned, so raw length would wrongly clear the floor.
  const cleanedBody = cleanEmailBody(message.body).trim();
  const contentLen = cleanedBody.length + attachmentTextLength(message, attachments);
  if (
    message.aiAbbreviation &&
    !isJunkAbbreviation(message.aiAbbreviation, message.body) &&
    abbreviationEarnsHeadline(message.aiAbbreviation, cleanedBody, contentLen)
  ) {
    return {
      aiAbbreviation: message.aiAbbreviation,
      aiTags: message.aiTags,
    };
  }
  // Preview synth ONLY when there's no real abbreviation — the card marks a
  // preview by `!message.aiAbbreviation`, so synthesizing over a real (but
  // gated-out) abbreviation would render unlabeled and look like real output.
  if (previewActive && !message.aiAbbreviation) {
    const synth = synthesizePreviewAbbreviation(message);
    if (synth && abbreviationEarnsHeadline(synth.aiAbbreviation, cleanedBody, contentLen)) {
      return synth;
    }
  }
  return null;
}
