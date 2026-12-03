/* ═══ Inbox status → tone ═══════════════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Desk → Inbox.

   Maps a conversation + its current bucket + the active sub-tags to
   the canonical 7-tone StatusTone palette. The UI then carries the
   tone via tinted anchor text (timestamp) — see statusTextClass in
   src/ui/tokens.ts.

   4-tone resolution + gray bucket:
     red     → WhatsApp 24h window closing (reply-soon)
     orange  → follow-up overdue (we've ghosted the client)
     amber   → new inbound or AI draft ready (needs user attention)
     gray    → done / snoozed / noise bucket, or closed conversation
     emerald → handled, nothing pending — the quiet default */

import type { Conversation, ConversationBucket } from "@/data/conversations";
import type { StatusTone } from "@/ui/tokens";

/** Active sub-tags surfaced by the Inbox — every tag name a caller
 *  might pass. Keep in sync with the filter strip in InboxV2. */
export type InboxSubTag =
  | "wa_closing"
  | "overdue_followup"
  | "new_inbound"
  | "draft_ready"
  | "high_priority"
  | "blocked"
  | "vip";

export function conversationToTone(
  conv: Conversation,
  bucket: ConversationBucket,
  subTags: InboxSubTag[],
): StatusTone {
  if (conv.state === "closed" || bucket === "caught_up") return "gray";
  if (bucket === "snoozed" || bucket === "noise" || bucket === "spam") return "gray";
  if (subTags.includes("wa_closing")) return "red";
  if (subTags.includes("overdue_followup")) return "orange";
  if (subTags.includes("new_inbound") || subTags.includes("draft_ready")) {
    return "amber";
  }
  return "emerald";
}

/** Short tooltip strings used when the tinted timestamp is the only
 *  visible signal — hovering explains what the colour means. */
export const INBOX_TONE_HINT: Partial<Record<StatusTone, string>> = {
  red: "WhatsApp window closing — reply soon",
  orange: "Follow-up overdue",
  amber: "Needs attention",
  emerald: "Handled",
  gray: "Archived",
};
