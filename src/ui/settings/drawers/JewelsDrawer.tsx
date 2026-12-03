"use client";

import { useEffect, useState } from "react";

import { renderSettingPanel } from "@/ui/settings/settingsPanels";
import { KbChip } from "@/ui/settings/drawers/KbChip";
import { KbStubChip } from "@/ui/settings/drawers/KbStubChip";
import { DrawerFullSettingsLink } from "@/ui/settings/drawers/DrawerFullSettingsLink";
import { DrawerAdminOnlyNote } from "@/ui/settings/drawers/DrawerAdminOnlyNote";
import { viewableTabs, effectiveTab } from "@/ui/settings/settingsAccess";
import { TabViewLock, LockableDrawerPanel } from "@/ui/settings/ReadOnlyLock";

/* Per-screen KB concept (drawer-level — Jewels tabs don't yet map
   1:1 to KB concepts, so we anchor to the screen's parent topic). */
const SCREEN_TO_KB: Record<string, { conceptId: string; label: string }> = {
  "oj-prd": { conceptId: "work-orders",   label: "Work Orders" },
  "oj-jew": { conceptId: "stock",         label: "Jewels Stock" },
  "oj-cat": { conceptId: "catalog",       label: "Catalog" },
  "oj-auc": { conceptId: "auctions",      label: "Auctions" },
};

/* ═══ Screen-aware tab filtering ═══

   Production (oj-prd) = the only screen that needs the full production config:
     Workflows, Operations, Lanes, QC, Pricing, SLA (all 6)

   JewelsStock (oj-jew) = finished goods, cares about pricing + delivery:
     Pricing, SLA

   Inventory screens (oj-mnt, oj-fnd, oj-mat, oj-met) = stock items:
     Pricing only

   Catalog (oj-cat), Auctions (oj-auc) = non-production:
     Pricing only
*/

type Tab = { id: string; label: string };

const PRODUCTION_TABS: Tab[] = [
  { id: "workflows", label: "Workflows" },
  { id: "operations", label: "Operations" },
  { id: "lanes", label: "Lanes" },
  { id: "qc", label: "QC" },
  { id: "pricing", label: "Pricing" },
  { id: "job-types", label: "Job Types" },
  { id: "metals", label: "Metals" },
  { id: "brands", label: "Brands" },
];

const STOCK_TABS: Tab[] = [
  { id: "pricing", label: "Pricing" },
];

const INVENTORY_TABS: Tab[] = [
  { id: "pricing", label: "Pricing" },
];

function getTabsForScreen(active: string): { tabs: Tab[]; defaultTab: string } {
  if (active === "oj-prd") return { tabs: PRODUCTION_TABS, defaultTab: "workflows" };
  if (active === "oj-jew") return { tabs: STOCK_TABS, defaultTab: "pricing" };
  /* Mountings, Findings, Materials, Metals, Catalog, Auctions */
  return { tabs: INVENTORY_TABS, defaultTab: "pricing" };
}

type Props = {
  open: boolean;
  onClose: () => void;
  active: string;
  onOpenKb?: (conceptId: string) => void;
  initialTab?: string;
  onOpenFullSettings?: () => void;
};

export function JewelsDrawer({ open, onClose, active, onOpenKb, initialTab, onOpenFullSettings }: Props) {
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

  /* Lane gate (Piece 2): keep only tabs the user may edit. Production +
     pricing tabs are all section-lane today (no-op), but auto-respect the
     registry if a tab is ever promoted to admin. */
  const visibleTabs = viewableTabs(active, tabs);
  const shownTab = effectiveTab(visibleTabs, activeTab);

  const screenLabel =
    active === "oj-prd" ? "Production" :
    active === "oj-jew" ? "Stock" :
    active === "oj-mnt" ? "Mountings" :
    active === "oj-fnd" ? "Mountings" :
    active === "oj-mat" ? "Materials" :
    active === "oj-met" ? "Metals" :
    active === "oj-cat" ? "Catalog" :
    active === "oj-auc" ? "Auctions" : "Jewels";

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]" role="dialog" aria-modal="true">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1">
            {screenLabel} settings
          </div>
          {(() => {
            const kb = SCREEN_TO_KB[active];
            const activeTabLabel = visibleTabs.find((t) => t.id === shownTab)?.label ?? shownTab;
            return kb && onOpenKb
              ? <KbChip conceptId={kb.conceptId} label={kb.label} onOpenKb={onOpenKb} />
              : <KbStubChip stubKey={`${active}:${shownTab}`} contextLabel={`${screenLabel} settings → ${activeTabLabel}`} />;
          })()}
          <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Close" title="Close (Esc)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        {visibleTabs.length > 1 && (
          <div className="border-b border-gray-200 px-4 shrink-0">
            <div className="flex items-center overflow-x-auto">
              {visibleTabs.map((t) => (
                <button key={t.id} onClick={() => setActiveTab(t.id)} className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${shownTab === t.id ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}>{t.label}<TabViewLock accessScreen={active} tab={t.id} /></button>
              ))}
            </div>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {shownTab ? (
            <LockableDrawerPanel accessScreen={active} tab={shownTab}>
              {renderSettingPanel("jewels", shownTab, { onClose })}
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
