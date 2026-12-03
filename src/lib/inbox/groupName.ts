/* ═══ groupName — one rule for "what do we call this WhatsApp group?" ═══

   Brief: src/docs/briefs/whatsapp-group-names.md

   A group conversation is never one person, so none of the person-name
   machinery (contact.name / pushName / channel self-names) applies: a
   participant's own name must never become the group's name (FORB-3, locked in
   whatsapp-groups-inbox.md). The group's name is its WhatsApp SUBJECT, which
   the worker reads from group metadata and stamps onto the conversation as
   `groupSubject`.

   Until the worker has read it — a brand-new group, a line that is offline, a
   group WhatsApp genuinely has no subject for — we show the honest short label
   the groups build shipped with ("Group · 1209", the last 4 digits of the jid),
   never a blank name and never the raw jid. That label distinguishes two groups
   at a glance without pretending to know a name we don't have.

   Every surface reads THIS function: the inbox list row, the thread header,
   the copilot rail, the context panel and the message bubbles. */

import { formatPhoneDisplay } from "@/lib/inbox/phoneDisplay";
import { preferName } from "@/lib/inbox/displayName";

const GROUP_FALLBACK_PREFIX = "Group";

type GroupConversationLike = {
  isGroup?: boolean;
  groupSubject?: string | null;
  primaryChannel?: string | null;
  unlinkedSender?: { handle?: string | null; name?: string | null; channel?: string | null } | null;
} | null | undefined;

/** True for a WhatsApp group conversation. Reads the worker-stamped flag
 *  first and falls back to the thread's own handle, so a row mirrored before
 *  the flag existed still renders as a group. */
export function isGroupConversation(conversation: GroupConversationLike): boolean {
  if (!conversation) return false;
  if (conversation.isGroup === true) return true;
  /* Legacy fallback for a row mirrored before the worker stamped the flag.
     TWO conditions, because either alone is wrong:
       · the thread must be on WHATSAPP — "@g.us" is a perfectly ordinary email
         domain, and `redacted@example.invalid` would otherwise be renamed "Group · ?" with
         its address hidden and its authors turned into "Unknown";
       · the handle must have the SHAPE of a group jid. Baileys group ids are
         digits, optionally with a hyphen (the legacy
         "<creator>-<timestamp>@g.us" form), so a digits-only test alone would
         miss real legacy groups and leak their jid through the person chain. */
  const channel = conversation.unlinkedSender?.channel ?? conversation.primaryChannel;
  if (channel !== "whatsapp") return false;
  const handle = conversation.unlinkedSender?.handle;
  return typeof handle === "string" && isGroupJidShape(handle);
}

/** The shape of a WhatsApp group id: digits, optionally "<creator>-<timestamp>",
 *  then "@g.us" — and NOTHING else around it. Exported so the write-layer
 *  guards (contactResolutionRepo) share THIS definition instead of restating
 *  the regex — a future widening must not silently miss the link guard. */
export function isGroupJidShape(value: string): boolean {
  return /^\d{6,}(-\d+)?@g\.us$/.test(value.trim().toLowerCase());
}

/** The group's real WhatsApp subject when the worker has read it.
 *
 *  Refuses a value that is itself the jid: the worker seeds
 *  `unlinkedSender.name` with the handle at thread creation, and that string
 *  must never surface as a name. Mirrors the worker's own normalizer
 *  (sprks-worker/src/channels/whatsapp/groupSubjects.ts). */
export function groupSubjectOf(conversation: GroupConversationLike): string | null {
  const raw = conversation?.groupSubject;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  /* Refuse a value that IS a jid — the worker seeds unlinkedSender.name with
     the handle and that must never surface as a name. Matched by SHAPE, not by
     suffix: a real subject may legitimately contain the text ("Email
     redacted@example.invalid"), and rejecting those threw the whole name away. */
  if (isGroupJidShape(trimmed)) return null;
  const handle = conversation?.unlinkedSender?.handle;
  if (typeof handle === "string" && trimmed.toLowerCase() === handle.trim().toLowerCase()) return null;
  return trimmed;
}

/** The honest placeholder for a group we have no subject for yet — the last 4
 *  digits of its jid, enough to tell two groups apart. */
export function groupFallbackLabel(conversation: GroupConversationLike): string {
  const handle = conversation?.unlinkedSender?.handle;
  const digits = (typeof handle === "string" ? handle : "").replace(/\D/g, "").slice(-4);
  return `${GROUP_FALLBACK_PREFIX} · ${digits || "?"}`;
}

/** What to show as this group conversation's name — the real subject when we
 *  have it, otherwise the honest digit label. */
export function groupDisplayName(conversation: GroupConversationLike): string {
  return groupSubjectOf(conversation) ?? groupFallbackLabel(conversation);
}

/* ─── Who wrote THIS message inside a group ───────────────────────────────
   Distinct from the conversation's name above, and the distinction is the
   whole point: the conversation is the group, but each line in it was written
   by a different participant. A matched participant leads with their contact
   name; otherwise the per-message identity WhatsApp gave us.

   `senderHandle` is deliberately NOT in the chain. On a group message that
   field carries the GROUP's own jid — it is the thread key (whatsapp-groups-
   inbox.md §5) — so using it as a fallback printed "redacted@example.invalid" as the
   author of any message whose participant we couldn't name. */
type GroupMessageLike = {
  senderName?: string | null;
  participantHandle?: string | null;
} | null | undefined;

export function groupMessageSenderName(
  message: GroupMessageLike,
  contact: { name?: string | null } | null | undefined,
): string {
  /* A STRONG saved name wins; a weak stub ("m", an emoji, a bare number left by
     a ZIP import) yields to the participant's real WhatsApp push name. That is
     the project's canonical rule (src/lib/inbox/displayName.ts) and a group
     bubble must not be the one place that ignores it — otherwise a participant
     saved as "m" reads "m" in every bubble while WhatsApp shows their name. */
  const best = preferName(contact?.name, message?.senderName);
  if (best) return best;
  /* No name anywhere — the participant's own number IS the best label we have.
     Rendered the same way the handle line renders it, so the two never read as
     two different things; `groupMessageSenderHandle` suppresses itself in this
     case so the number is not printed twice. */
  const handle = message?.participantHandle?.trim();
  if (handle) return formatPhoneDisplay(handle) || handle;
  return "Unknown";
}

/** The handle to show beside a group message's sender — their OWN number,
 *  rendered the way every other number in the app is (+44 7961 388551, not the
 *  bare digits the worker stores). Never the group's jid, and null when we have
 *  no participant handle at all. Identity logic must keep using the raw
 *  `participantHandle`; this is the DISPLAY boundary. */
export function groupMessageSenderHandle(
  message: GroupMessageLike,
  contact?: { name?: string | null } | null,
): string | null {
  const raw = message?.participantHandle?.trim();
  if (!raw) return null;
  /* When there is no name at all, the NAME line already shows this number —
     printing it again beside itself ("+44 7979 644962  +44 7979 644962") is
     noise, so the handle stands down. */
  if (!preferName(contact?.name, message?.senderName)) return null;
  return formatPhoneDisplay(raw) || raw;
}

/** Identity for streak/album grouping — who wrote this, as far as we can tell.
 *  Returns null when we CANNOT tell, and a null must break the streak rather
 *  than compare equal: a group message's `senderHandle` is the GROUP's own jid,
 *  identical for every author, so falling back to it hid the next
 *  participant's header under the previous participant's name and merged their
 *  photos into one album. */
export function groupParticipantKey(
  message: { participantHandle?: string | null; senderName?: string | null } | null | undefined,
  fromContactId?: number | string | null,
): string | null {
  if (fromContactId != null) return `c:${fromContactId}`;
  const handle = message?.participantHandle?.trim();
  if (handle) return `p:${handle}`;
  const name = message?.senderName?.trim();
  if (name) return `n:${name}`;
  return null;
}

/** First letters of a group's name, safe for emoji and flags. Indexing a
 *  JavaScript string by position splits a surrogate pair, so "🇳🇱 NL trade"
 *  produced a broken half-character. Takes whole code points, and skips
 *  leading symbols so a decorated name still initials on its words. */
export function groupInitials(name: string): string {
  /* First and last word, same convention as every other avatar in the app —
     but skipping words that carry no letter or digit, so a decorated name like
     "🇳🇱 NL trade" initials on its real words. */
  const heads = name
    .trim()
    .split(/\s+/)
    .map((w) => [...w].find((ch) => /[\p{L}\p{N}]/u.test(ch)))
    .filter((ch): ch is string => !!ch);
  if (heads.length === 1) {
    const only = name.trim().split(/\s+/).find((w) => [...w].some((ch) => /[\p{L}\p{N}]/u.test(ch)))!;
    /* From the first LETTER onward, not from position zero — otherwise a
       one-word decorated subject like "💎Rocks" kept the gem and returned
       "💎R" instead of "RO". */
    const chars = [...only];
    const at = chars.findIndex((ch) => /[\p{L}\p{N}]/u.test(ch));
    return chars.slice(at, at + 2).join("").toUpperCase();
  }
  if (heads.length > 1) {
    return (heads[0] + heads[heads.length - 1]).toUpperCase();
  }
  /* Nothing but symbols — show the first whole GRAPHEME rather than half of
     one: a flag ("🇳🇱") is two code points and a family emoji is many, so a
     code-point slice still tore them. Grapheme segmentation when the runtime
     has it, first code point as the safe floor. */
  const sym = name.trim();
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const first = new Intl.Segmenter(undefined, { granularity: "grapheme" })
      .segment(sym)
      [Symbol.iterator]()
      .next().value;
    if (first?.segment) return first.segment;
  }
  const cp = [...sym][0];
  return cp ?? "?";
}
