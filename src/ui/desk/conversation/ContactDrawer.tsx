"use client";

/* ═══ ContactDrawer — 420px slide-in overlay with contact + context ═══
   Opens when the user clicks the contact name/avatar in the conversation
   header. Overlays the chat, does NOT push it. Per UI_STANDARDS drawer rules. */

import { useEffect } from "react";
import { ContextPanel } from "@/ui/desk/conversation/ContextPanel";
import type { Conversation } from "@/data/conversations";

type ContactDrawerProps = {
  open: boolean;
  conversation: Conversation | null;
  dealId?: string;
  onClose: () => void;
  onNavigate?: (id: string, filter?: string) => void;
};

export function ContactDrawer({
  open,
  conversation,
  dealId,
  onClose,
  onNavigate,
}: ContactDrawerProps) {
  /* Close on ESC */
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open || !conversation) return null;

  return (
    <>
      {/* Backdrop — subtle, so the chat underneath is still visible */}
      <div
        className="absolute inset-0 z-30 bg-black/10"
        onClick={onClose}
        aria-label="Close contact drawer"
      />

      {/* Drawer — slides in from right, 420px wide, full height.
          Using Tailwind's built-in transition via opacity + translate
          to avoid a bespoke keyframe (which React 19 complains about
          inside components). The drawer appears instantly; the backdrop
          fade plus the translate on mount is handled by CSS below. */}
      <div
        className="absolute top-0 right-0 bottom-0 z-40 w-[420px] bg-white border-l border-gray-200 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
        style={{
          transition: "transform 180ms ease-out",
        }}
      >
        {/* Header bar */}
        <div className="shrink-0 px-4 py-2.5 border-b border-gray-200 flex items-center gap-2 bg-gray-50/80">
          <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
            Contact card
          </span>
          <div className="flex-1" />
          <button
            onClick={onClose}
            className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
          >
            Close ✕
          </button>
        </div>

        {/* Content — reuses the ContextPanel body */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <ContextPanel
            conversation={conversation}
            dealId={dealId}
            onNavigate={(id, filter) => {
              onClose();
              onNavigate?.(id, filter);
            }}
          />
        </div>
      </div>
    </>
  );
}
