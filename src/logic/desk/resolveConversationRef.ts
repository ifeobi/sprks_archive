/* Resolve a conversation reference to the canonical id the inbox keys by.

   Why this exists — a real disconnect found 2026-06-24:
   conversations are loaded into the store with `id = legacy_id ?? uuid`
   (see inboxRepo.rowToConversation), so a server-backed thread's store id is
   its legacy "CV-…" id and its raw Postgres UUID lives on `.uuid`. But the
   two worker paths that link an inquiry to its thread disagree on which form
   they persist into `inbox_thread_id`:
     - the AI-triage path writes the conversation's UUID
     - the curator path writes the legacy "CV-…" id
   The Reply button on an inquiry card navigates with whatever is in
   `inboxThreadId`, and the inbox selects a thread by its store `.id` (CV-…).
   So a UUID-bearing reference selected nothing and the thread never opened.

   This resolver accepts EITHER form and returns the canonical store id,
   mirroring the `c.id === id || c.uuid === id` match DeskStore already uses
   for snooze / tag / star. When nothing matches (e.g. the thread isn't loaded)
   it returns the input unchanged, so callers are never worse off than before. */

/** Minimal shape this resolver needs from a stored conversation. */
export interface ConversationRef {
  id: string;
  /** Raw Postgres UUID — present on server-backed rows, absent on local ones. */
  uuid?: string;
}

/**
 * Map a conversation reference (legacy `CV-…` id OR raw UUID) to the canonical
 * store id (`.id`) used by the inbox selection.
 *
 * @param ref           the reference to resolve (e.g. an inquiry's inboxThreadId)
 * @param conversations the currently loaded conversations
 * @returns the matched conversation's `.id`, or `ref` unchanged when no match
 */
export function resolveConversationRef(
  ref: string,
  conversations: ReadonlyArray<ConversationRef>,
): string {
  if (!ref) return ref;
  const match = conversations.find((c) => c.id === ref || c.uuid === ref);
  return match?.id ?? ref;
}
