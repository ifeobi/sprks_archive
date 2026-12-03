/* ═══ resolveConversationContact — the ONE way to turn a conversation's
       identity into its Contact record ═══

   Contact identity is UUID-FIRST. Newer contacts are uuid-only — they
   have NO legacy numeric id (4 of 10 in dev). The UI historically keyed
   contact identity on the legacy numeric `contactId`, so a thread linked
   to a uuid-only contact read as linked (`contactUuid` is set) but
   resolved to NO contact — the header + inbox row then showed the sender
   EMAIL instead of the contact NAME, deal/profile/collision matching
   missed it, etc.

   A contact record (see contactsRepo.rowToContact) carries:
     • uuid : ALWAYS the Supabase PK (the contacts.id column)
     • id   : `legacy_id ?? id` — a NUMBER for legacy/seed contacts, the
              uuid STRING for uuid-only contacts
   so a uuid match tests BOTH `c.uuid === uuid` and `String(c.id) === uuid`.

   Resolution order (mirrors ConversationPanel.contactKeyOf):
     1. by `contactUuid` (the real Supabase link)         ← primary
     2. by the legacy numeric `contactId`                 ← seed/legacy fallback

   Returns null for an unlinked thread (neither id present) — it must
   NEVER match a no-id contact to a no-id thread (the undefined===undefined
   trap that produced the 25-item bogus merge dropdown, brief D1). */

import { isGroupConversation } from "@/lib/inbox/groupName";

export interface ContactIdentityRef {
  /** Supabase contacts PK (uuid). Set when the thread is linked. */
  contactUuid?: string | null;
  /** Legacy numeric mirror of the link. Undefined for uuid-only links. */
  contactId?: number | null;
  /** Group markers — a group never resolves to a contact (see below). */
  isGroup?: boolean;
  primaryChannel?: string | null;
  unlinkedSender?: { handle?: string | null; channel?: string | null } | null;
}

/**
 * Resolve the Contact record a conversation (or any contactUuid/contactId
 * pair) points at, UUID-first with a legacy numeric-id fallback.
 *
 * @param contacts the contact list (e.g. `store.contacts`)
 * @param ref      anything carrying `contactUuid` / `contactId`
 * @returns the matching contact, or null when the ref is unlinked / unknown
 */
export function resolveConversationContact<C extends { id?: number | string }>(
  contacts: readonly C[],
  ref: ContactIdentityRef | null | undefined,
): C | null {
  if (!ref || !contacts || contacts.length === 0) return null;

  /* A GROUP has no single contact, ever. Rows linked before that guard existed
     still carry a contact_id, and resolving it here handed that PERSON to every
     consumer: the copilot rail rendered their VIP standing, payment and inquiry
     history under the group's name, and its Pin-language action would have
     written to their record. One refusal at the resolver covers every caller.
     whatsapp-groups-inbox.md / briefs/whatsapp-group-names.md */
  if (isGroupConversation(ref as Parameters<typeof isGroupConversation>[0])) return null;

  const uuid = ref.contactUuid;
  if (uuid) {
    const byUuid = contacts.find((c) => {
      if ((c as { uuid?: string }).uuid === uuid) return true;
      /* uuid-only rows carry the uuid on `id` itself (legacy_id ?? id). Match
         that — but ONLY when id is genuinely a string, never by coercing a
         numeric legacy id (so a "42"-shaped uuid can't hit numeric id 42). */
      return typeof c.id === "string" && c.id === uuid;
    });
    if (byUuid) return byUuid;
  }

  const cid = ref.contactId;
  if (cid != null) {
    const byId = contacts.find((c) => c.id === cid);
    if (byId) return byId;
  }

  return null;
}
