"use client";

/* ═══ KbStubChip — "Add to Knowledge Base" ═════════════════════════════
   Sibling to <KbChip/>. Renders in the drawer header when the active
   tab has NO matching KB concept yet. Clicking files a stub request to
   the existing `_pending/` queue (same dead-drop the "report issue"
   form uses) so the next Claude Code session writes a fresh KB entry
   for that drawer/tab.

   Why a chip here at all:
   - Consistency. Every drawer header carries something — either "About
     <topic>" pointing to docs that exist, or "Add to Knowledge Base"
     surfacing the gap. No silent absence.
   - Contribution path. The user is already looking at the setting; one
     click captures "this should have docs" without leaving the drawer
     or composing a message. */

import { useState, useTransition } from "react";
import { submitKnowledgeBaseReport } from "@/ui/knowledge-base/reportAction";
import { useToast } from "@/ui/Toast";

type Props = {
  /** Stable id used to dedupe stubs in the queue. Convention: "screen:tab". */
  stubKey: string;
  /** Human-readable target — appears in the auto-generated note for the
      next session, e.g. "Inbox settings → Drafts". */
  contextLabel: string;
};

export function KbStubChip({ stubKey, contextLabel }: Props) {
  const [isPending, startTransition] = useTransition();
  const [filed, setFiled] = useState(false);
  const toast = useToast();

  const handleClick = () => {
    if (isPending || filed) return;
    startTransition(async () => {
      const r = await submitKnowledgeBaseReport({
        targetKind: "stub",
        targetId: stubKey,
        issueText: `Stub request: needs a Knowledge Base entry for ${contextLabel}.`,
      });
      if (r.ok) {
        setFiled(true);
        toast.show("Added to Knowledge Base queue — next session will write this up.");
      } else {
        toast.show(`Couldn't file stub: ${r.error}`);
      }
    });
  };

  if (filed) {
    return (
      <span
        className="text-[10.5px] px-2 py-[3px] rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 inline-flex items-center gap-1.5 shrink-0"
        title="Filed in the Knowledge Base queue"
      >
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2.5 6L5 8.5 9.5 3.5" />
        </svg>
        Filed
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      className="text-[10.5px] px-2 py-[3px] rounded-md border border-dashed border-gray-300 bg-gray-50 text-gray-500 hover:border-gray-500 hover:text-gray-800 hover:bg-white transition-colors inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
      title={`No Knowledge Base entry yet for ${contextLabel}. One click drops a request in the queue.`}
    >
      <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 2v10M2 7h10" />
      </svg>
      <span>{isPending ? "Filing…" : "Add to Knowledge Base"}</span>
    </button>
  );
}
