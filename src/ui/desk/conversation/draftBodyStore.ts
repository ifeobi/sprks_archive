/* ═══ draftBodyStore — the live draft, readable outside the composer ═══
   Per brief copilot-adaptive-panel decisions 6/7.

   The ask checklist lives in the Copilot rail (and in the counter's
   popover) but its coverage ticks must follow the draft AS BEN TYPES.
   Lifting the body into ConversationPanel state would re-render the
   whole 4k-line panel per keystroke; this module store lets ReplyBox
   WRITE on change and only the checklist subscribers re-render
   (useSyncExternalStore — no new dependency, hydration-safe because
   the initial snapshot is the same empty value on server and client).

   One composer is mounted at a time, so a single slot suffices; the
   conversation id + mode ride along so a subscriber can ignore stale
   writes from another thread and pause coverage on team notes (a note
   answers nobody — brief §4C). */

import { useSyncExternalStore } from "react";

export interface DraftBodySnapshot {
  conversationId: string | null;
  /** Composer mode — coverage claims pause outside "client". */
  mode: string;
  body: string;
}

const EMPTY: DraftBodySnapshot = { conversationId: null, mode: "client", body: "" };

let snapshot: DraftBodySnapshot = EMPTY;
const listeners = new Set<() => void>();

export function publishDraftBody(next: DraftBodySnapshot): void {
  if (
    snapshot.conversationId === next.conversationId &&
    snapshot.mode === next.mode &&
    snapshot.body === next.body
  )
    return;
  snapshot = next;
  for (const l of listeners) l();
}

/** Composer unmount — leave nothing stale for the next thread. */
export function clearDraftBody(conversationId: string): void {
  if (snapshot.conversationId !== conversationId) return;
  snapshot = EMPTY;
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot(): DraftBodySnapshot {
  return snapshot;
}

function getServerSnapshot(): DraftBodySnapshot {
  return EMPTY;
}

/** Subscribe to the live draft (rail checklist + popover use this). */
export function useDraftBody(): DraftBodySnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
