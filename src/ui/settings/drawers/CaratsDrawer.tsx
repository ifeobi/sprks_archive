"use client";

import { useEffect, useState } from "react";

import { renderSettingPanel } from "@/ui/settings/settingsPanels";
import { KbChip } from "@/ui/settings/drawers/KbChip";
import { KbStubChip } from "@/ui/settings/drawers/KbStubChip";
import { DrawerFullSettingsLink } from "@/ui/settings/drawers/DrawerFullSettingsLink";
import { DrawerAdminOnlyNote } from "@/ui/settings/drawers/DrawerAdminOnlyNote";
import { viewableTabs, effectiveTab } from "@/ui/settings/settingsAccess";
import { TabViewLock, LockableDrawerPanel } from "@/ui/settings/ReadOnlyLock";

/* Tab id → Knowledge Base concept id + chip label.
   Tabs without a matching concept stay un-chipped. */
const TAB_TO_KB: Record<string, { conceptId: string; label: string }> = {
  statuses: { conceptId: "stone-statuses", label: "Status × Documents" },
};

/* ═══ Tab definitions — screen-aware filtering ═══

   Singles (br-d-s, br-l-s) = individual stones with per-stone grading:
     Color, Clarity, Labs, Grades, BGM, Shapes, Statuses, Stock IDs,
     Fluorescence, Proportions.
     Lab-grown singles additionally get: Lab origin.

   Parcels (br-d-p, br-l-p) = bulk lots classified by quality/size:
     Quality, Sizes, Shapes, Statuses, Stock IDs
     Lab-grown parcels additionally get: Lab origin.

   Shared: Shapes, Statuses, Stock IDs
   Singles-only: Color, Clarity, Labs, Grades, BGM, Fluorescence, Proportions
   Parcels-only: Quality, Sizes
   Lab-only: Lab origin
*/

type Tab = { id: string; label: string };

const SINGLES_TABS: Tab[] = [
  { id: "shapes", label: "Shapes" },
  { id: "color", label: "Color" },
  { id: "clarity", label: "Clarity" },
  { id: "fluorescence", label: "Fluorescence" },
  { id: "proportions", label: "Proportions" },
  { id: "statuses", label: "Statuses" },
  { id: "stock-ids", label: "Stock IDs" },
  { id: "abbreviation", label: "Abbreviation" },
  { id: "work-services", label: "Work services" },
  { id: "company-transfers", label: "Company transfers" },
  { id: "labs", label: "Labs" },
  { id: "grades", label: "Grades" },
  { id: "bgm", label: "BGM" },
];

const PARCELS_TABS: Tab[] = [
  { id: "quality", label: "Quality" },
  { id: "sizes", label: "Sizes" },
  { id: "shapes", label: "Shapes" },
  { id: "statuses", label: "Statuses" },
  { id: "stock-ids", label: "Stock IDs" },
  { id: "abbreviation", label: "Abbreviation" },
  { id: "work-services", label: "Work services" },
  { id: "company-transfers", label: "Company transfers" },
];

const PARCELS_IDS = new Set(["br-d-p", "br-l-p"]);
const LAB_IDS = new Set(["br-l-s", "br-l-p"]);
const LAB_ORIGIN_TAB: Tab = { id: "lab-origin", label: "Lab origin" };

function getTabsForScreen(active: string): { tabs: Tab[]; defaultTab: string } {
  const base = PARCELS_IDS.has(active) ? PARCELS_TABS : SINGLES_TABS;
  /* Lab-grown screens get an extra Lab origin tab. */
  const tabs = LAB_IDS.has(active) ? [...base, LAB_ORIGIN_TAB] : base;
  const defaultTab = PARCELS_IDS.has(active) ? "quality" : "shapes";
  return { tabs, defaultTab };
}

/* ═══ Component ═══ */

type Props = {
  open: boolean;
  onClose: () => void;
  active: string;
  onOpenKb?: (conceptId: string) => void;
  initialTab?: string;
  onOpenFullSettings?: () => void;
};

export function CaratsDrawer({ open, onClose, active, onOpenKb, initialTab, onOpenFullSettings }: Props) {
  const { tabs, defaultTab } = getTabsForScreen(active);
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [lastActive, setLastActive] = useState(active);

  /* Reset to default tab when switching screens */
  if (active !== lastActive) {
    setLastActive(active);
    const next = getTabsForScreen(active);
    setActiveTab(next.defaultTab);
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

  /* Lane gate (Piece 2): keep only tabs the user may edit. Stock taxonomy
     is all section-lane today, so this is a no-op for everyone — but it
     auto-respects the registry if any tab is ever promoted to admin. */
  const visibleTabs = viewableTabs(active, tabs);
  const shownTab = effectiveTab(visibleTabs, activeTab);

  /* Split into primary (≤6) and overflow */
  const primary = visibleTabs.slice(0, 6);
  const overflow = visibleTabs.slice(6);
  const kb = TAB_TO_KB[shownTab];
  const activeTabLabel = visibleTabs.find((t) => t.id === shownTab)?.label ?? shownTab;
  const drawerTitle = `${PARCELS_IDS.has(active) ? "Parcels" : "Singles"} settings`;

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]" role="dialog" aria-modal="true">
        {/* Header */}
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1">
            {PARCELS_IDS.has(active) ? "Parcels" : "Singles"} settings
          </div>
          {kb && onOpenKb
            ? <KbChip conceptId={kb.conceptId} label={kb.label} onOpenKb={onOpenKb} />
            : <KbStubChip stubKey={`${active}:${shownTab}`} contextLabel={`${drawerTitle} → ${activeTabLabel}`} />}
          <CloseBtn onClick={onClose} />
        </div>

        {/* Tab strip */}
        {visibleTabs.length > 1 && (
          <div className="border-b border-gray-200 px-4 shrink-0">
            <div className="flex items-center overflow-x-auto">
              {primary.map((tab) => (
                <TabBtn key={tab.id} label={tab.label} isActive={shownTab === tab.id} onClick={() => setActiveTab(tab.id)} accessScreen={active} tabId={tab.id} />
              ))}
              {overflow.length > 0 && <OverflowMenu tabs={overflow} activeTab={shownTab} onSelect={setActiveTab} />}
            </div>
          </div>
        )}

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {shownTab ? (
            <LockableDrawerPanel accessScreen={active} tab={shownTab}>
              {renderSettingPanel("carats", shownTab, { onClose })}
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

/* ─── Shared drawer primitives ─── */

function CloseBtn({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Close" title="Close (Esc)">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
    </button>
  );
}

function TabBtn({ label, isActive, onClick, accessScreen, tabId }: { label: string; isActive: boolean; onClick: () => void; accessScreen: string; tabId: string }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${isActive ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}
    >
      {label}
      <TabViewLock accessScreen={accessScreen} tab={tabId} />
    </button>
  );
}

function OverflowMenu({ tabs, activeTab, onSelect }: { tabs: Tab[]; activeTab: string; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const isOverflowActive = tabs.some((t) => t.id === activeTab);
  return (
    <div className="relative ml-auto">
      <button
        onClick={() => setOpen((v) => !v)}
        className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${isOverflowActive ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}
      >
        More &#x25BE;
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-10 min-w-[120px]">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => { onSelect(tab.id); setOpen(false); }}
              className={`w-full text-left px-3 py-1.5 text-[11px] font-medium ${activeTab === tab.id ? "text-gray-900 bg-gray-50" : "text-gray-500 hover:bg-gray-50"}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
