"use client";

/* ═══ DraftPreviewBanner — voice-clone draft preview panel ═══
   Per brief: src/docs/briefs/ai-abbreviated-inbox-and-voice-expansion.md §4.4 + §4.5

   When ShortComposer fires onDraftRequest (chip click or freeform Enter),
   this panel renders ABOVE the composer with:
   - The expanded reply text (real Sonnet expansion via
     /api/abbreviation/expand, or a worker-written draft slot)
   - A small "✦ DEMO" badge so the operator never confuses this with
     real AI output (Phase 5 swaps to real voice-clone exemplars)
   - A "ⓘ Why this wording" caption (per voice-clone brief §5)
   - Action bar: Approve + Send / Edit / Reject

   Same shape used for:
   1. Chip-fired drafts (operator-initiated, this build)
   2. Auto-draft "✦ Suggested reply" pinned banner (Phase 6 — when
      high-confidence inbound triggers a worker-side pre-draft)

   v1: Approve + Send shows a honest "✦ Sending wire not connected"
   toast — Phase 5 will route through createConvMessage + the worker. */

import { useState, useEffect } from "react";
import { useToast } from "@/ui/Toast";
import type { DraftExpansionResult } from "@/lib/supabase/draftExpandRepo";

type DraftPreviewBannerProps = {
  /** When non-null, the panel is visible with this draft. */
  draft: DraftExpansionResult | null;
  /** Source of the draft — "chip" / "freeform" / "auto" — drives the
      header label. */
  source: "chip" | "freeform" | "auto";
  /** Chip emoji + label (for chip source) so the operator sees which
      action this draft came from. Ignored when source !== "chip". */
  chipEmoji?: string;
  chipLabel?: string;
  /** Display name of the counterparty — shown in the panel header. */
  counterpartyName?: string;
  /** Called when operator clicks Approve + Send. Receives the body
      actually visible in the textarea (operator's inline edits applied)
      so the sent message matches what they saw on screen. */
  onApprove: (body: string) => void;
  /** Called when operator clicks Edit — should pre-fill the composer
      with the draft body for manual editing. */
  onEdit: (currentBody: string) => void;
  /** Called when operator clicks Reject / Dismiss. */
  onReject: () => void;
  /** Fired when the operator edits the draft body — lets the parent mark
      the draft "dirty" so an auto-upgrade (mock → worker draft) won't
      silently discard in-progress edits. */
  onBodyEdited?: () => void;
};

export function DraftPreviewBanner({
  draft,
  source,
  chipEmoji,
  chipLabel,
  counterpartyName,
  onApprove,
  onEdit,
  onReject,
  onBodyEdited,
}: DraftPreviewBannerProps) {
  const toast = useToast();
  const [whyOpen, setWhyOpen] = useState(false);
  const [editedBody, setEditedBody] = useState<string | null>(null);

  /* Reset edited body when a new draft arrives. */
  useEffect(() => {
    setEditedBody(null);
    setWhyOpen(false);
  }, [draft]);

  if (!draft) return null;

  const headerLabel =
    source === "auto"
      ? "✦ Suggested reply ready"
      : source === "freeform"
      ? "✦ Drafted from your shorthand"
      : `${chipEmoji ?? "✦"} ${chipLabel ?? "Drafted"}`;

  const displayBody = editedBody ?? draft.body;

  const handleApprove = () => {
    /* Pass the edited body so inline edits land in the sent message,
       not the original AI draft. Bug fix 2026-05-27. */
    onApprove(displayBody);
    toast.show(
      "✦ Reply added to stream · Sending wire (Phase 6) will route this to the contact",
      "success",
    );
  };

  return (
    <div className="border-t border-gray-200 bg-gray-50">
      {/* Header row — source label + DEMO badge + counterparty */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-gray-200">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-medium text-gray-700 truncate">
            {headerLabel}
          </span>
          {counterpartyName && (
            <span className="text-[10px] text-gray-600 truncate">
              · to {counterpartyName.replace(/\s*\(DEMO\)\s*/, "")}
            </span>
          )}
          {draft.isDemo && (
            <span className="text-[9px] text-amber-700 bg-amber-100 rounded px-1.5 py-[1px] leading-none uppercase tracking-wider shrink-0">
              DEMO
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setWhyOpen((v) => !v)}
          className="text-[10px] text-gray-700 hover:text-gray-700 inline-flex items-center gap-1 shrink-0"
          title="See how the AI picked this wording"
          aria-expanded={whyOpen}
        >
          ⓘ Why this wording
        </button>
      </div>

      {/* Why-this-wording expandable caption */}
      {whyOpen && (
        <div className="px-3 py-2 bg-gray-100 border-b border-gray-200 text-[11px] text-gray-700 italic leading-relaxed">
          {draft.whyThisWording}
          {draft.isDemo && (
            <div className="text-[10px] text-gray-600 mt-1 not-italic">
              Template draft — real voice expansion needs an active AI key on this deployment.
            </div>
          )}
        </div>
      )}

      {/* Draft body — editable inline */}
      <div className="px-3 py-2">
        <textarea
          value={displayBody}
          onChange={(e) => {
            setEditedBody(e.target.value);
            onBodyEdited?.();
          }}
          rows={Math.min(8, Math.max(3, displayBody.split("\n").length + 1))}
          className="w-full text-[12px] px-2 py-1.5 border border-gray-200 rounded bg-white focus:outline-none focus:border-accent-ring focus:ring-1 focus:ring-accent-ring resize-none leading-relaxed font-[inherit] text-gray-800"
          aria-label="Drafted reply body — edit if needed"
        />
      </div>

      {/* Action bar */}
      <div className="flex items-center gap-1.5 px-3 pb-2">
        <button
          type="button"
          onClick={handleApprove}
          className="text-[11px] px-3 py-1 rounded-md bg-accent hover:opacity-90 text-white font-medium leading-none inline-flex items-center gap-1"
        >
          ✓ Approve + Send
        </button>
        <button
          type="button"
          onClick={() => onEdit(displayBody)}
          className="text-[10px] px-2 py-1 rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 leading-none"
        >
          ✎ Edit reply
        </button>
        <button
          type="button"
          onClick={onReject}
          className="text-[10px] px-2 py-1 rounded text-gray-500 hover:text-rose-600 leading-none ml-auto"
        >
          Reject
        </button>
      </div>
    </div>
  );
}
