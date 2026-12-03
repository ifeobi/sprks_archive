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
  identity: { conceptId: "entity",           label: "Entity" },
  bank:     { conceptId: "accounting",       label: "Accounting" },
  pricing:  { conceptId: "dmdx",             label: "DMDX & pricing" },
  sites:    { conceptId: "sites",            label: "Sites" },
  rfid:     { conceptId: "rfid",             label: "RFID" },
};

/* ═══ EntityDrawer — per-entity dashboard settings ═══

   Replaces the legacy `Overview | Configure` two-tab pattern on
   BR / OJ / GD dashboards. The ⚙ button in the Header opens this
   drawer with only the sections that belong to that entity.

   Section set per entity:
   - BR  (SampleTradingCo):  Identity, Bank, Pricing, RFID
   - OJ  (SampleJewelryCo):   Identity, Bank, Pricing, Sites, RFID
   - GD (SampleRetailCo):      Identity, Bank, Shop hours, RFID
*/

export type EntityId = "br" | "oj" | "gd";

type Tab = { id: string; label: string };

const TABS_BY_ENTITY: Record<EntityId, Tab[]> = {
  br: [
    { id: "identity", label: "Identity" },
    { id: "bank", label: "Bank" },
    { id: "pricing", label: "Pricing" },
    { id: "rfid", label: "RFID" },
  ],
  oj: [
    { id: "identity", label: "Identity" },
    { id: "bank", label: "Bank" },
    { id: "pricing", label: "Pricing" },
    { id: "sites", label: "Sites" },
    { id: "rfid", label: "RFID" },
  ],
  gd: [
    { id: "identity", label: "Identity" },
    { id: "bank", label: "Bank" },
    { id: "shop", label: "Shop hours" },
    { id: "rfid", label: "RFID" },
  ],
};

const ENTITY_LABEL: Record<EntityId, string> = {
  br: "SampleTradingCo",
  oj: "SampleJewelryCo",
  gd: "SampleRetailCo",
};

type Props = {
  open: boolean;
  onClose: () => void;
  entity: EntityId;
  onOpenKb?: (conceptId: string) => void;
  initialTab?: string;
  onOpenFullSettings?: () => void;
};

export function EntityDrawer({ open, onClose, entity, onOpenKb, initialTab, onOpenFullSettings }: Props) {
  const tabs = TABS_BY_ENTITY[entity];
  const [activeTab, setActiveTab] = useState(tabs[0].id);
  const [lastEntity, setLastEntity] = useState(entity);

  if (entity !== lastEntity) {
    setLastEntity(entity);
    setActiveTab(TABS_BY_ENTITY[entity][0].id);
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

  /* Lane gate (Piece 2): hide admin-lane tabs (identity/bank/pricing/rfid)
     from non-admins. On BR/OJ every tab is admin → the gear is hidden
     upstream; on GD the section-lane "Shop hours" survives. `shownTab`
     coerces the rendered panel to an accessible tab so a hidden admin
     panel can never leak via a stale active tab. */
  const visibleTabs = viewableTabs(`${entity}-dash`, tabs);
  const shownTab = effectiveTab(visibleTabs, activeTab);

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]" role="dialog" aria-modal="true">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1">
            {ENTITY_LABEL[entity]} settings
          </div>
          {(() => {
            const kb = TAB_TO_KB[shownTab];
            const activeTabLabel = tabs.find((t) => t.id === shownTab)?.label ?? shownTab;
            const screenForStub = `${entity}-dash`;
            return kb && onOpenKb
              ? <KbChip conceptId={kb.conceptId} label={kb.label} onOpenKb={onOpenKb} />
              : <KbStubChip stubKey={`${screenForStub}:${shownTab}`} contextLabel={`${ENTITY_LABEL[entity]} settings → ${activeTabLabel}`} />;
          })()}
          <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Close" title="Close (Esc)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>

        {visibleTabs.length > 1 && (
          <div className="border-b border-gray-200 px-4 shrink-0">
            <div className="flex items-center overflow-x-auto">
              {visibleTabs.map((t) => (
                <button key={t.id} onClick={() => setActiveTab(t.id)} className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${shownTab === t.id ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}>
                  {t.label}
                  <TabViewLock accessScreen={`${entity}-dash`} tab={t.id} />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {shownTab ? (
            <LockableDrawerPanel accessScreen={`${entity}-dash`} tab={shownTab}>
              {renderSettingPanel(`entity-${entity}`, shownTab, { onClose })}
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
