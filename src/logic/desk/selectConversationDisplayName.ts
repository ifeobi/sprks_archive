/* ═══ selectConversationDisplayName — single source of truth for
       "what name should we show for this conversation?" ═══

   The inbox list resolves a sender name with a fallback chain
   (see src/ui/desk/InboxV2.tsx:1620). The ConversationPanel header
   and CopilotRail profile used a shorter chain that bottomed out at
   "Unknown" the moment a contact wasn't linked yet — so the same
   row could read "Malca Amit Antwerp BVBA" in the list and "Unknown"
   in the header. This selector mirrors the list's chain so every
   surface agrees.

   Fallback order (highest priority first):
     1. contact.name              — a linked Contact record
     2. unlinkedSender.name       — the parsed display name from the
                                    inbound email/WA payload
     3. unlinkedSender.handle     — raw handle (email address or phone)
     4. "Unknown"                 — last resort

   `unlinkedSender` is accessed via any-cast because the runtime field
   isn't on the static `Conversation` type yet (it lives on the Supabase
   row and is grafted on by the bootstrap hooks). Matches the access
   pattern already in InboxV2.tsx — see that file for the canonical
   reference. */

import { formatPhoneDisplay } from "@/lib/inbox/phoneDisplay";
import { channelSelfNames, isWeakName } from "@/lib/inbox/displayName";
import { groupDisplayName, isGroupConversation } from "@/lib/inbox/groupName";

type ContactLike =
  | { name?: string | null; channelNames?: Record<string, string> }
  | null
  | undefined;
type ConversationLike = unknown | null | undefined;

interface UnlinkedSender {
  name?: string | null;
  handle?: string | null;
  channel?: string | null;
}

export function selectConversationDisplayName(
  conversation: ConversationLike,
  contact: ContactLike,
): string {
  /* A WhatsApp GROUP is never one person, so none of the person-name chain
     below applies to it — its name is its WhatsApp subject (or the honest
     "Group · 1209" label until the worker has read one). Checked FIRST: the
     worker seeds a group's `unlinkedSender.name` with its raw jid, which the
     chain below would happily render as the thread's name. See
     src/lib/inbox/groupName.ts + briefs/whatsapp-group-names.md.
     NOTE for callers: this is the CONVERSATION's name. A group message's own
     sender is per-message identity (Message.senderName / participantHandle) —
     never this. MessageBubble resolves those separately. */
  if (isGroupConversation(conversation as Parameters<typeof isGroupConversation>[0])) {
    return groupDisplayName(conversation as Parameters<typeof groupDisplayName>[0]);
  }

  const unlinked = (conversation as { unlinkedSender?: UnlinkedSender } | null)
    ?.unlinkedSender;

  /* A STRONG saved contact name is authoritative. But a weak stub — a single
     letter ("m"), an emoji, or the bare number left by a ZIP import / phone-
     keyed row — must yield to the channel's real profile name (the WhatsApp
     pushName we already captured on the conversation). Without this, a thread
     linked to a junk-named contact reads "m" forever while WhatsApp itself
     shows "Mischa Kundel". See src/lib/inbox/displayName.ts. */
  const savedName = contact?.name?.trim() || "";
  if (savedName && !isWeakName(savedName)) return savedName;
  if (unlinked?.name && !isWeakName(unlinked.name)) {
    return formatPhoneDisplay(unlinked.name);
  }
  /* Stored channel self-names ("what they call themselves") — persisted on
     the contact, so even a thread whose OWN sender-name capture is junk (the
     email-keyed twin of a WhatsApp thread) can read the real name. */
  for (const selfName of channelSelfNames(contact, unlinked?.channel)) {
    if (!isWeakName(selfName)) return formatPhoneDisplay(selfName);
  }
  /* Nothing strong anywhere — keep the old fallback order, but a stub
     contact name still beats a bare handle. Worker-derived fallbacks may BE
     the raw phone handle; render phone-pretty (verbatim for non-numbers). */
  if (savedName) return savedName;
  if (unlinked?.name) return formatPhoneDisplay(unlinked.name);
  if (unlinked?.handle) return formatPhoneDisplay(unlinked.handle);

  return "Unknown";
}

/* Companion to selectConversationDisplayName: returns the sender's
   actual handle (email / phone / WhatsApp) when we have one AND it's
   not already the same string we're showing as the name. The header
   + bubble + CopilotRail render this beneath / beside the name so the
   operator can see who they're talking to without clicking through
   to the contact card.

   Returns null when:
     • A linked contact has no email/phone/whatsapp on file, OR
     • The unlinked handle is identical to the displayed name (the
       worker fell through to handle-as-name for handles with no
       parsed display name — duplicating it would just be noise). */
type ContactWithHandles = {
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  name?: string | null;
} | null | undefined;

export function selectConversationDisplayHandle(
  conversation: ConversationLike,
  contact: ContactWithHandles,
): string | null {
  /* A GROUP has no personal handle. Its jid ("redacted@example.invalid") is an internal
     WhatsApp id — not an address anyone can write to, and not something an
     operator gains anything from reading. Showing it under the group's name
     was the same "not named properly" leak the name itself had. Checked FIRST:
     a group is permanently unlinked, so the unlinked branch below would print
     the jid verbatim. briefs/whatsapp-group-names.md */
  if (isGroupConversation(conversation as Parameters<typeof isGroupConversation>[0])) {
    return null;
  }
  /* Linked contact — prefer email, fall through to phone/whatsapp. */
  if (contact?.email) return contact.email;
  if (contact?.whatsapp) return formatPhoneDisplay(contact.whatsapp);
  if (contact?.phone) return formatPhoneDisplay(contact.phone);

  /* Unlinked — show the handle when it adds info on top of the name.
     If the worker had no display name, the displayName already IS the
     handle; don't echo it. Compare what each SURFACE will actually show
     (both go through the formatter) — a name saved as "+44 7961 388551"
     next to handle "447961388551" is the same number twice (Codex). */
  const unlinked = (conversation as { unlinkedSender?: UnlinkedSender } | null)
    ?.unlinkedSender;
  if (!unlinked?.handle) return null;
  const shownHandle = formatPhoneDisplay(unlinked.handle);
  const shownName = formatPhoneDisplay(unlinked.name ?? "");
  if (shownHandle.toLowerCase() === shownName.toLowerCase()) return null;
  return shownHandle;
}
