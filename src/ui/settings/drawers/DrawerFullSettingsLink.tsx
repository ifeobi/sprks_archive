"use client";

/* ═══ DrawerFullSettingsLink — the "Open in Settings →" footer ═══════════

   The per-screen ⚙ drawer is a QUICK EDIT scoped to one screen. This footer
   is its bridge to the ONE Settings home, pre-focused on the matching
   pane + section. Offered to every operator now (2026-06-21) — the Configure
   pane is open to section leads, so it's never a dead link; the home itself
   gates the admin rows. The drawer is never a separate source of truth — it
   renders the SAME panels as the home via the shared resolver. */

export function DrawerFullSettingsLink({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="border-t border-gray-200 px-4 py-2.5 shrink-0 bg-gray-50/50 flex items-center justify-between">
      <span className="text-[10px] text-gray-400">Quick edit — scoped to this screen.</span>
      <button
        onClick={onOpen}
        className="text-[11px] font-medium text-gray-600 hover:text-gray-900 inline-flex items-center gap-1"
      >
        Open in Settings
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </button>
    </div>
  );
}
