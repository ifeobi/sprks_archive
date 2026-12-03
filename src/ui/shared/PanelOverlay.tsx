"use client";

/* ═══ PanelOverlay — host a full panel in a centered modal ═══
   The single canonical wrapper for opening an existing panel component
   over a board, used by the live-monitoring relocations
   (briefs/settings-ops-drawer-architecture.md §3a): the panels that used
   to live as tabs inside Settings → Watch (RFID Live, Flows,
   Pending updates, Outbound queue, Stone media gaps, Digital passports,
   Lab extraction, Stock attestation) are now REUSED unchanged, launched
   from the board they belong to and rendered inside this overlay.

   Modeled on the StoneListModal shell (the repo's gold-standard centered
   modal). The body is a definite-height flex column (`flex-1 min-h-0
   ... flex flex-col`) so it hosts BOTH panels whose root is `h-full`
   (e.g. StockIntegrityTab → Reconciliation, which expects a flex parent
   with a real height) AND ordinary self-padding panels that just scroll.
   Esc closes; backdrop click closes; close button in the header. */

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function PanelOverlay({
  open,
  onClose,
  title,
  subtitle,
  width = 880,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** Panel width in px. Capped to 95vw on small viewports. Default 880. */
  width?: number;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  if (typeof document === "undefined") return null;

  /* Portal INTO the app root, not <body>. Dark mode is a var-flip: `.dark`
     (set on `.sprks-root`) redefines `--color-white` etc., so a `bg-white`
     surface only darkens for descendants of `.sprks-root`. A <body>-level
     portal sits ABOVE that element and keeps the light vars → the modal stays
     literally white in dark mode. Rooting it inside `.sprks-root` inherits the
     flipped vars. Safe for the `fixed` overlay: the root has no transform/filter
     ancestor, so `position: fixed` stays viewport-relative (centering intact). */
  const host =
    document.querySelector<HTMLElement>(".sprks-root") ?? document.body;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="bg-white rounded-lg shadow-2xl border border-gray-200 flex flex-col max-w-[95vw] max-h-[90vh]"
        style={{ width, transition: "width 200ms ease" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 shrink-0">
          <div>
            <div className="text-[13px] font-semibold text-gray-900">{title}</div>
            {subtitle && (
              <div className="text-[11px] text-gray-500 mt-0.5">{subtitle}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[14px] w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100"
            title="Close (Esc)"
          >
            ✕
          </button>
        </div>
        {/* Definite-height flex column: `h-full` panels fill it; ordinary
            panels scroll inside it. */}
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
          {children}
        </div>
      </div>
    </div>,
    host,
  );
}
