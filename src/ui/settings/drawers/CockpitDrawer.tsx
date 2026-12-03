"use client";

/* ═══ CockpitDrawer — Cockpit module settings, opened from the ⚙ ═══
   Scope: everything that configures what renders ON the Cockpit —
   chart layout, alert thresholds, reconciliation rules, exports,
   currency pairs, and the per-entity Breakdown channel list.
   Admin/org-level concerns (users, permissions, entities,
   integrations, audit, data, AI budget, RFID tools) live under /admin
   (avatar popup → System → Admin). Movement modes live on the Desk
   drawer (Jobs screen). */

import { useEffect, useState } from "react";

import { renderSettingPanel } from "@/ui/settings/settingsPanels";
import { KbChip } from "@/ui/settings/drawers/KbChip";
import { KbStubChip } from "@/ui/settings/drawers/KbStubChip";
import { DrawerFullSettingsLink } from "@/ui/settings/drawers/DrawerFullSettingsLink";
import { DrawerAdminOnlyNote } from "@/ui/settings/drawers/DrawerAdminOnlyNote";
import { viewableTabs, effectiveTab } from "@/ui/settings/settingsAccess";
import { TabViewLock, LockableDrawerPanel } from "@/ui/settings/ReadOnlyLock";

/* These six tabs are the Cockpit module's own settings whichever screen
   opened the ⚙ (a ledger screen opens it too), so their lanes are indexed
   under "cockpit" in SETTINGS_INDEX. Look up access against that. */
const COCKPIT_LANE_SCREEN = "cockpit";

/* Naming note (locked 2026-05-14, see briefs/operations-settings-split.md §9):
   The "Channels" tab was renamed to "Channel visibility" to distinguish it
   from DeskDrawer's "Channel routing" (per-channel rules) and Settings →
   Systems → Integrations (global API connectors). This tab controls which
   channels are AGGREGATED into the Cockpit Breakdown card, not how they
   are configured. */

const TAB_TO_KB: Record<string, { conceptId: string; label: string }> = {
  channels: { conceptId: "channels",   label: "Channel visibility" },
  alerts:   { conceptId: "signals",    label: "Signals" },
  recon:    { conceptId: "accounting", label: "Accounting" },
  currency: { conceptId: "accounting", label: "Accounting" },
};

type Tab = { id: string; label: string };

const TABS: Tab[] = [
  { id: "channels", label: "Channel visibility" },
  { id: "alerts", label: "Alerts" },
  { id: "recon", label: "Recon" },
  { id: "exports", label: "Exports" },
  { id: "currency", label: "Currency" },
];

type Props = {
  open: boolean;
  onClose: () => void;
  active?: string;
  onOpenKb?: (conceptId: string) => void;
  initialTab?: string;
  onOpenFullSettings?: () => void;
};

/* Screens that should auto-open the Reconciliation tab on ⚙ click.
   All accounting ledgers land here — the rules that match/split/post
   transactions are the actual settings that matter on a ledger view. */
const LEDGER_SCREENS = new Set([
  // The Books host + its legacy per-ledger deep-link ids (2026-07-02).
  "br-books", "oj-books",
  "br-bank", "br-cash", "br-crypto", "br-journal",
  "oj-bank", "oj-cash", "oj-crypto", "oj-journal",
  "gd-bank", "gd-cash", "gd-journal",
]);

function defaultTabForScreen(active?: string): string {
  if (active && LEDGER_SCREENS.has(active)) return "recon";
  return "channels";
}

export function CockpitDrawer({ open, onClose, active, onOpenKb, initialTab, onOpenFullSettings }: Props) {
  const [activeTab, setActiveTab] = useState(() => defaultTabForScreen(active));
  const [lastActive, setLastActive] = useState(active);

  /* When the screen changes while the drawer is mounted, reset the tab
     to the screen's natural default (ledger screens → recon). */
  if (active !== lastActive) {
    setLastActive(active);
    setActiveTab(defaultTabForScreen(active));
  }

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  /* Lane gate (Piece 2): Recon + Currency are admin-lane — drop them for
     non-admins (Chart / Channel visibility / Alerts / Exports stay).
     `shownTab` keeps the rendered panel on an accessible tab even when a
     ledger screen defaults the drawer to "recon". */
  const visibleTabs = viewableTabs(COCKPIT_LANE_SCREEN, TABS);
  const shownTab = effectiveTab(visibleTabs, activeTab);

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div
        className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]"
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1">Cockpit settings</div>
          {(() => {
            const kb = TAB_TO_KB[shownTab];
            const activeTabLabel = TABS.find((t) => t.id === shownTab)?.label ?? shownTab;
            return kb && onOpenKb
              ? <KbChip conceptId={kb.conceptId} label={kb.label} onOpenKb={onOpenKb} />
              : <KbStubChip stubKey={`cockpit:${shownTab}`} contextLabel={`Cockpit settings → ${activeTabLabel}`} />;
          })()}
          <button
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500 shrink-0"
            aria-label="Close"
            title="Close (Esc)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {visibleTabs.length > 1 && (
          <div className="border-b border-gray-200 px-4 shrink-0">
            <div className="flex items-center overflow-x-auto">
              {visibleTabs.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${
                    shownTab === t.id ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"
                  }`}
                >
                  {t.label}
                  <TabViewLock accessScreen={COCKPIT_LANE_SCREEN} tab={t.id} />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {shownTab ? (
            <LockableDrawerPanel accessScreen={COCKPIT_LANE_SCREEN} tab={shownTab}>
              {renderSettingPanel("cockpit", shownTab, { onClose })}
            </LockableDrawerPanel>
          ) : (
            <DrawerAdminOnlyNote />
          )}
        </div>
        {onOpenFullSettings && <DrawerFullSettingsLink onOpen={onOpenFullSettings} />}
      </div>
      <style>{`@keyframes slideInRight{from{transform:translateX(100%);opacity:0}to{transform:translateX(0);opacity:1}}`}</style>
    </>
  );
}
