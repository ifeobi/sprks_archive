"use client";

import type { ReactNode } from "react";

import { settingAccessLevel } from "@/ui/settings/settingsAccess";

/* ═══ ReadOnlyLock — render a setting panel READ-ONLY, impossible to edit ══

   Wraps a settings panel for an operator who may SEE it but not change it
   (settingAccessLevel === "view" — shared framework config they lack the
   lane for). The panel renders its real content, but the whole subtree is
   neutralized so NO edit can occur — greying alone is not enough:

     • `inert` (React 19) — blocks ALL pointer / keyboard / focus interaction
       on the subtree, including custom onClick toggles and would-be portals
       (their triggers live inside, so they can't even open).
     • `<fieldset disabled>` — natively disables every form control inside
       (defence-in-depth on top of inert; also the correct a11y semantics).
     • opacity grey + a lock banner so it READS as locked, not broken.

   Used by BOTH the Settings hub (SettingDetail) and the 8 per-screen ⚙
   drawers, so the lock can never fork between the two views. The shared
   settings are client-side config with no server write, so this UI
   neutralization is the SAME boundary class the old HIDE model relied on —
   see the settingsAccess.ts file header. */

export function ReadOnlyLock({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-3">
      {/* Lock banner — names why it's read-only + who to ask. */}
      <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-amber-600 shrink-0 mt-0.5"
        >
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-amber-800">Admin only — view only</div>
          <div className="text-[11px] text-amber-700/80 leading-relaxed mt-0.5">
            You can see this shared setting but can&apos;t change it. Ask an owner if it needs an update.
          </div>
        </div>
      </div>

      {/* A REAL read-only mode (not just greyed): `inert` makes the whole
          subtree non-interactive (no clicks, focus, or keys reach any control),
          and `disabled` natively disables every form control. Together, every
          write path is blocked. `min-w-0` cancels the fieldset's UA
          min-inline-size so it never breaks the panel's flex layout. */}
      <fieldset inert disabled className="m-0 min-w-0 border-0 p-0 opacity-60">
        {children}
      </fieldset>
    </div>
  );
}

/* ── Drawer helpers — keep the 8 per-screen ⚙ drawers' edits identical ── */

/** A tiny lock glyph for a drawer tab whose setting is view-only (shared
 *  framework config the user can't edit). Renders nothing for edit tabs. */
export function TabViewLock({ accessScreen, tab }: { accessScreen: string; tab: string }) {
  if (settingAccessLevel(accessScreen, tab) !== "view") return null;
  return (
    <svg
      width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
      className="ml-1 inline-block shrink-0 opacity-70 align-[-1px]"
      aria-label="View only"
    >
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

/** Render a drawer's resolved panel — locked (read-only) when the (screen,
 *  tab) is view-only for the current user, normal when editable. The ONE place
 *  a drawer body decides edit-vs-locked, so all 8 drawers stay consistent. */
export function LockableDrawerPanel({
  accessScreen,
  tab,
  children,
}: {
  accessScreen: string;
  tab: string;
  children: ReactNode;
}) {
  return settingAccessLevel(accessScreen, tab) === "view"
    ? <ReadOnlyLock>{children}</ReadOnlyLock>
    : <>{children}</>;
}
