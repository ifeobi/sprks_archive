"use client";

/* ═══ KbChip — "About <topic>" link from a Settings drawer ═════════════
   Tiny chip that lives in the drawer header. Click → opens the SPRKS
   Knowledge Base at the relevant concept entry, so the reader can
   pivot from "configure this" to "what is this?" without losing their
   place in the drawer.

   Why a chip per drawer:
   - One canonical link per surface = a consistent promise that the KB
     has an answer for what's in front of you.
   - The KB modal sits on top of the drawer (z-50 vs the drawer's z-50
     too — same layer, but the modal renders later so it wins). The
     drawer stays open behind so the reader can apply what they read.
   - "Add to Knowledge Base" / per-section ? icons / inline "Learn more"
     are layers 2/3 of the plan; this component is layer 1 (the
     architectural commitment).

   The chip only renders when a `conceptId` is supplied. If a drawer
   tab has no matching KB concept, the chip is hidden — better to
   show nothing than a dead link. */

type Props = {
  conceptId: string;
  /** Short label for what the concept covers, e.g. "channels", "stages".
      Rendered after "About". Avoid duplicating the full concept title —
      the chip is small. */
  label: string;
  onOpenKb: (conceptId: string) => void;
};

export function KbChip({ conceptId, label, onOpenKb }: Props) {
  return (
    <button
      type="button"
      onClick={() => onOpenKb(conceptId)}
      className="text-[10.5px] px-2 py-[3px] rounded-md border border-gray-200 bg-white text-gray-600 hover:border-gray-400 hover:text-gray-900 transition-colors inline-flex items-center gap-1.5 shrink-0"
      title={`Open Knowledge Base — ${label}`}
    >
      <svg
        width="11"
        height="11"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 2h5a2 2 0 0 1 2 2v10H5a2 2 0 0 1-2-2z" />
        <path d="M13 2h-3a2 2 0 0 0-2 2v10h3a2 2 0 0 0 2-2z" />
      </svg>
      <span>About {label}</span>
      <svg
        width="9"
        height="9"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 9l6-6M4.5 3H9v4.5" />
      </svg>
    </button>
  );
}
