"use client";

/* ═══ Auction settings drawer (the ⚙ on every Auctions screen) ═══
   The scoped settings surface for the Auctions module — house defaults a new
   auction inherits. Same shell as the other module drawers (JewelsDrawer).
   All five Auctions screens share the same four tabs. */

import { useEffect, useState } from "react";

import { renderSettingPanel } from "@/ui/settings/settingsPanels";
import { KbChip } from "@/ui/settings/drawers/KbChip";
import { DrawerFullSettingsLink } from "@/ui/settings/drawers/DrawerFullSettingsLink";
import { DrawerAdminOnlyNote } from "@/ui/settings/drawers/DrawerAdminOnlyNote";
import { viewableTabs, effectiveTab } from "@/ui/settings/settingsAccess";
import { TabViewLock, LockableDrawerPanel } from "@/ui/settings/ReadOnlyLock";

type Tab = { id: string; label: string };

const TABS: Tab[] = [
  { id: "premium", label: "Premium" },
  { id: "terms", label: "Terms" },
  { id: "consignor", label: "Consignor" },
  { id: "bid-steps", label: "Bid steps" },
];

/* All five Auctions screens share these house-default tabs, indexed under
   "oj-auc" in SETTINGS_INDEX. Premium / Terms / Consignor are admin-lane
   (money terms); Bid steps is section. */
const AUCTION_LANE_SCREEN = "oj-auc";

type Props = {
  open: boolean;
  onClose: () => void;
  active: string;
  onOpenKb?: (conceptId: string) => void;
  initialTab?: string;
  onOpenFullSettings?: () => void;
};

export function AuctionsDrawer({ open, onClose, onOpenKb, initialTab, onOpenFullSettings }: Props) {
  const [activeTab, setActiveTab] = useState("premium");

  useEffect(() => {
    if (initialTab && TABS.some((t) => t.id === initialTab)) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  /* Lane gate (Piece 2): Premium / Terms / Consignor are admin-lane (money
     terms) — drop them for non-admins; Bid steps stays. `shownTab` keeps
     the rendered panel on an accessible tab even though the default is
     "premium". */
  const visibleTabs = viewableTabs(AUCTION_LANE_SCREEN, TABS);
  const shownTab = effectiveTab(visibleTabs, activeTab);

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]" role="dialog" aria-modal="true">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1">Auction settings</div>
          {onOpenKb && <KbChip conceptId="auctions" label="Auctions" onOpenKb={onOpenKb} />}
          <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Close" title="Close (Esc)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        {visibleTabs.length > 1 && (
          <div className="border-b border-gray-200 px-4 shrink-0">
            <div className="flex items-center overflow-x-auto">
              {visibleTabs.map((t) => (
                <button key={t.id} onClick={() => setActiveTab(t.id)} className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${shownTab === t.id ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}>{t.label}<TabViewLock accessScreen={AUCTION_LANE_SCREEN} tab={t.id} /></button>
              ))}
            </div>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {shownTab ? (
            <>
              <p className="text-[11px] text-gray-400 leading-relaxed mb-3">
                House defaults — every new auction starts from these. Changing them here doesn&apos;t touch auctions that already exist.
              </p>
              <LockableDrawerPanel accessScreen={AUCTION_LANE_SCREEN} tab={shownTab}>
                {renderSettingPanel("auctions", shownTab, { onClose })}
              </LockableDrawerPanel>
            </>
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
