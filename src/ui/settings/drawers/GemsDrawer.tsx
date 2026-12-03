"use client";

import { useEffect, useState } from "react";

import { renderSettingPanel } from "@/ui/settings/settingsPanels";
import { KbChip } from "@/ui/settings/drawers/KbChip";
import { KbStubChip } from "@/ui/settings/drawers/KbStubChip";
import { DrawerFullSettingsLink } from "@/ui/settings/drawers/DrawerFullSettingsLink";
import { DrawerAdminOnlyNote } from "@/ui/settings/drawers/DrawerAdminOnlyNote";
import { viewableTabs, effectiveTab } from "@/ui/settings/settingsAccess";
import { TabViewLock, LockableDrawerPanel } from "@/ui/settings/ReadOnlyLock";

const TAB_TO_KB: Record<string, { conceptId: string; label: string }> = {
  statuses: { conceptId: "stone-statuses", label: "Status × Documents" },
};

/* ═══ Screen-aware tab filtering ═══
   Singles (br-g-s) = individual stones: full grading taxonomy
   Parcels (br-g-p) = bulk lots: species + classification only */

type Tab = { id: string; label: string };

const SINGLES_TABS: Tab[] = [
  { id: "species", label: "Species" },
  { id: "trade-colours", label: "Trade Colours" },
  { id: "origins", label: "Origins" },
  { id: "treatments", label: "Treatments" },
  { id: "labs", label: "Labs" },
  { id: "clarity", label: "Clarity" },
  { id: "abbreviation", label: "Abbreviation" },
  { id: "statuses", label: "Statuses" },
  { id: "ids", label: "IDs" },
];

const PARCELS_TABS: Tab[] = [
  { id: "species", label: "Species" },
  { id: "abbreviation", label: "Abbreviation" },
  { id: "statuses", label: "Statuses" },
  { id: "tiers", label: "Tiers" },
  { id: "ids", label: "IDs" },
];

function getTabsForScreen(active: string): { tabs: Tab[]; defaultTab: string } {
  if (active === "br-g-p") return { tabs: PARCELS_TABS, defaultTab: "species" };
  return { tabs: SINGLES_TABS, defaultTab: "species" };
}

type Props = {
  open: boolean;
  onClose: () => void;
  active: string;
  onOpenKb?: (conceptId: string) => void;
  initialTab?: string;
  onOpenFullSettings?: () => void;
};

export function GemsDrawer({ open, onClose, active, onOpenKb, initialTab, onOpenFullSettings }: Props) {
  const { tabs, defaultTab } = getTabsForScreen(active);
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [lastActive, setLastActive] = useState(active);

  if (active !== lastActive) {
    setLastActive(active);
    setActiveTab(getTabsForScreen(active).defaultTab);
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

  /* Lane gate (Piece 2): keep only tabs the user may edit. Gem taxonomy is
     all section-lane today (no-op), but auto-respects the registry if a
     tab is ever promoted to admin. */
  const visibleTabs = viewableTabs(active, tabs);
  const shownTab = effectiveTab(visibleTabs, activeTab);

  const primary = visibleTabs.slice(0, 6);
  const overflow = visibleTabs.slice(6);
  const kb = TAB_TO_KB[shownTab];
  const activeTabLabel = visibleTabs.find((t) => t.id === shownTab)?.label ?? shownTab;
  const drawerTitle = `${active === "br-g-p" ? "Parcels" : "Singles"} settings`;

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]" role="dialog" aria-modal="true">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1">
            {active === "br-g-p" ? "Parcels" : "Singles"} settings
          </div>
          {kb && onOpenKb
            ? <KbChip conceptId={kb.conceptId} label={kb.label} onOpenKb={onOpenKb} />
            : <KbStubChip stubKey={`${active}:${shownTab}`} contextLabel={`${drawerTitle} → ${activeTabLabel}`} />}
          <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Close" title="Close (Esc)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        {visibleTabs.length > 1 && (
          <div className="border-b border-gray-200 px-4 shrink-0">
            <div className="flex items-center overflow-x-auto">
              {primary.map((t) => (
                <button key={t.id} onClick={() => setActiveTab(t.id)} className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${shownTab === t.id ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}>{t.label}<TabViewLock accessScreen={active} tab={t.id} /></button>
              ))}
              {overflow.length > 0 && (
                <OverflowMenu tabs={overflow} activeTab={shownTab} onSelect={setActiveTab} />
              )}
            </div>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {shownTab ? (
            <LockableDrawerPanel accessScreen={active} tab={shownTab}>
              {renderSettingPanel("gems", shownTab, { onClose })}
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

function OverflowMenu({ tabs, activeTab, onSelect }: { tabs: Tab[]; activeTab: string; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative ml-auto">
      <button onClick={() => setOpen((v) => !v)} className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap ${tabs.some((t) => t.id === activeTab) ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}>More &#x25BE;</button>
      {open && <div className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-10 min-w-[120px]">
        {tabs.map((t) => <button key={t.id} onClick={() => { onSelect(t.id); setOpen(false); }} className={`w-full text-left px-3 py-1.5 text-[11px] font-medium ${activeTab === t.id ? "text-gray-900 bg-gray-50" : "text-gray-500 hover:bg-gray-50"}`}>{t.label}</button>)}
      </div>}
    </div>
  );
}
