"use client";

/* ═══ pendingDrafts — source of truth for the ✦ N count ═══
   Phase 2 of SPRKS AI v4 (spotlight-first architecture).
   See src/docs/briefs/sprks-ai-v4-spotlight.md §12 "Drafts count
   source of truth".

   Option B (ship today): counts AI messages in DeskStore awaiting
   review. Same predicate the Inbox CopilotRail already uses, just
   without the per-conversation filter.

   Option A (swap in later when backend ships): replace with a
   subscription to the `AiDraft` table per sprks-ai-brief.md §2.4.
   The component API (`usePendingDraftsCount(): number`) stays the
   same — drop-in replacement. */

import { useMemo } from "react";
import { useMessages } from "@/logic/stores/messagesStore";

/** Shape used by Spotlight's DRAFTS section (and anywhere else that
 *  wants to render the actual list of pending AI drafts, not just the
 *  count). Source of truth: DeskStore conversationMessages where
 *  channel === "ai" && !aiHandled. */
export type PendingDraft = {
  /** conversationMessage.id */
  id: string;
  conversationId: string;
  /** Prettified agent name, e.g. "Reply Drafter" (from fromAIAgent). */
  agentName: string;
  /** First 80 chars of the message body. */
  preview: string;
  /** ISO timestamp from the message. */
  createdAt: string;
};

/** Turn `reply_drafter` / `stone_matcher` / `voice_transcriber` etc.
 *  into a Title Case human-readable label. */
function prettifyAgent(raw: string | undefined): string {
  if (!raw) return "AI draft";
  return raw
    .split("_")
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Returns the list of AI-drafted messages awaiting review, newest
 *  first. Shared by Spotlight's DRAFTS section, the header `✦ N`
 *  badge (via count), and anything else that needs a cross-app
 *  drafts queue. */
export function usePendingDrafts(): PendingDraft[] {
  const msgs = useMessages();
  return useMemo(() => {
    const rows = msgs.conversationMessages
      .filter((m) => m.channel === "ai" && !m.aiHandled)
      .slice()
      .sort((a, b) => (b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0));
    return rows.map((m) => {
      const body = (m.body ?? "").replace(/\s+/g, " ").trim();
      return {
        id: m.id,
        conversationId: m.conversationId,
        agentName: prettifyAgent(m.fromAIAgent),
        preview: body.length > 80 ? body.slice(0, 80) + "…" : body,
        createdAt: m.createdAt,
      };
    });
  }, [msgs.conversationMessages]);
}

/** Returns the current count of AI-drafted messages awaiting
 *  review (unhandled). Used by the header `✦ N` button and
 *  anything else that needs a cross-app drafts count. */
export function usePendingDraftsCount(): number {
  return usePendingDrafts().length;
}
