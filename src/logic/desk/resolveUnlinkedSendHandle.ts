/* Resolve the handle to reply to when a conversation has no linked contact
   yet — works for email, WhatsApp AND website live-chat.

   An inbound from an unknown sender lands as an "unlinked sender": the
   worker writes the sender's reply handle onto conversation.unlinkedSender
   (hydrated top-level on the client). For email that's the From address; for
   WhatsApp the phone number; for live-chat the visitor session handle
   ("livechat:<id>", or the visitor's email if they left one). Such a thread is
   still answerable — we reply to that handle — so a missing contact card must
   NOT block the send.

   EMAIL was missing here until 2026-08-01, and it was not a small gap: most
   inbound mail arrives from someone with no contact card, so the whole reply
   path answered "this contact has no email address on file. Add it from the
   Contact tab" for a thread whose From address is sitting right there on the
   conversation and printed on every bubble. Ben hit it on a live supplier
   thread. The stored handle is exactly what the worker would send to, so
   there is nothing to add and nothing to guess.

   Returns undefined for other channels, for linked threads (no
   unlinkedSender), or when no inbound handle is on file.

   Shared by every send site (ConversationPanel pre-flight guard, the
   DeskStore enqueue, and the Inquiry-detail composer) so the fallback rule
   stays identical across all three instead of drifting per copy. */

export type UnlinkedSendConversation =
  | {
      primaryChannel?: string | null;
      unlinkedSender?: { handle?: string; channel?: string } | null;
    }
  | null
  | undefined;

export function resolveUnlinkedSendHandle(
  conversation: UnlinkedSendConversation,
  /** The channel this reply is being sent on. */
  channel: string | null | undefined,
): string | undefined {
  const ch = (channel ?? "").toLowerCase();
  // Only channels whose unlinked-sender handle IS the reply address.
  if (ch !== "email" && ch !== "whatsapp" && ch !== "livechat") return undefined;

  const unlinked = conversation?.unlinkedSender;
  const handle = unlinked?.handle?.trim();
  if (!handle) return undefined;

  /* Only fall back when the stored sender really is on this channel — its
     own channel says so, or the conversation's primary channel matches.
     Guards against handing an email/other handle to the wrong transport. */
  const senderMatchesChannel =
    (unlinked?.channel ?? "").toLowerCase() === ch ||
    (conversation?.primaryChannel ?? "").toLowerCase() === ch;
  if (!senderMatchesChannel) return undefined;

  /* Email additionally has to LOOK like an address before it can become a
     recipient: a channel label alone is not proof (a livechat visitor with no
     address is stored as "livechat:<id>", and a mis-stamped row would
     otherwise hand a phone number to the mail transport). */
  if (ch === "email" && !/^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(handle)) {
    return undefined;
  }

  return handle;
}
