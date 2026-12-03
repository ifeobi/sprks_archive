"use client";

/* ═══ DrawerAdminOnlyNote — empty state for a fully admin-gated screen ══

   Shown inside a per-screen ⚙ drawer when the current (non-admin) user
   has no tab they're allowed to edit on this screen. In practice the
   Header hides the gear entirely for those screens (see
   `shouldShowSettingsGear`), so this is a defensive fallback that keeps
   the drawer honest if it's ever opened via a deep-link. */

export function DrawerAdminOnlyNote() {
  return (
    <div className="bg-gray-50 border border-gray-200 rounded-lg p-5 text-center">
      <div className="text-[12px] font-medium text-gray-700 mb-1">Nothing to configure here</div>
      <div className="text-[11px] text-gray-500 leading-relaxed">
        The settings on this screen are admin-only. Ask an admin if you need a change.
      </div>
    </div>
  );
}
