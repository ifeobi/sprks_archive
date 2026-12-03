"use client";

import { useEffect, useState } from "react";

import { renderSettingPanel } from "@/ui/settings/settingsPanels";
import { KbChip } from "@/ui/settings/drawers/KbChip";
import { KbStubChip } from "@/ui/settings/drawers/KbStubChip";
import { DrawerFullSettingsLink } from "@/ui/settings/drawers/DrawerFullSettingsLink";
import { DrawerAdminOnlyNote } from "@/ui/settings/drawers/DrawerAdminOnlyNote";
import { viewableTabs, effectiveTab } from "@/ui/settings/settingsAccess";
import { TabViewLock, LockableDrawerPanel } from "@/ui/settings/ReadOnlyLock";

/* The document framework is shared across BR/OJ/GD, so its lanes are
   indexed once under "br-docs" in SETTINGS_INDEX. Look up access against
   that canonical screen regardless of which entity's docs are open. */
const DOC_LANE_SCREEN = "br-docs";

const TAB_TO_KB: Record<string, { conceptId: string; label: string }> = {
  types:    { conceptId: "documents", label: "Documents" },
  entities: { conceptId: "entity",    label: "Entity" },
  shipping: { conceptId: "movements", label: "Movements" },
};

/* ═══ DocumentsDrawer — entity-aware ═══
   Shows entity badge (BR/OJ/GD) derived from the active screen ID,
   so the user knows whose documents they're configuring.

   Shipping tab — DN/RN/SS are all shipping documents, so carrier/address
   configuration belongs here rather than in the Desk drawer. */

type Tab = { id: string; label: string };

const TABS: Tab[] = [
  { id: "types", label: "Types" },
  { id: "entities", label: "Entities" },
  { id: "numbering", label: "Numbering" },
  { id: "vat", label: "VAT" },
  { id: "templates", label: "Templates" },
  { id: "terms", label: "Terms" },
  { id: "shipping", label: "Shipping" },
];

const ENTITY_BADGE: Record<string, { label: string; color: string }> = {
  "br-docs": { label: "BR", color: "#10b981" },
  "oj-docs":    { label: "OJ", color: "#3b82f6" },
  "gd-docs":   { label: "GD", color: "#f97316" },
};

type Props = {
  open: boolean;
  onClose: () => void;
  active: string;
  onOpenKb?: (conceptId: string) => void;
  initialTab?: string;
  onOpenFullSettings?: () => void;
};

export function DocumentsDrawer({ open, onClose, active, onOpenKb, initialTab, onOpenFullSettings }: Props) {
  const [activeTab, setActiveTab] = useState("types");

  const badge = ENTITY_BADGE[active];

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

  /* Lane gate (Piece 2): Types / Entities / Numbering / VAT are admin-lane
     — drop them for non-admins (Templates / Terms / Shipping stay).
     `shownTab` keeps the rendered panel on an accessible tab even though
     the default tab ("types") is admin. */
  const visibleTabs = viewableTabs(DOC_LANE_SCREEN, TABS);
  const shownTab = effectiveTab(visibleTabs, activeTab);
  const shownKb = TAB_TO_KB[shownTab];

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]" role="dialog" aria-modal="true">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1 flex items-center gap-2">
            Documents settings
            {badge && (
              <span
                className="text-[9px] font-bold text-white px-1.5 py-0.5 rounded"
                style={{ backgroundColor: badge.color }}
              >
                {badge.label}
              </span>
            )}
          </div>
          {(() => {
            const activeTabLabel = TABS.find((t) => t.id === shownTab)?.label ?? shownTab;
            return shownKb && onOpenKb
              ? <KbChip conceptId={shownKb.conceptId} label={shownKb.label} onOpenKb={onOpenKb} />
              : <KbStubChip stubKey={`${active}:${shownTab}`} contextLabel={`Documents settings → ${activeTabLabel}`} />;
          })()}
          <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Close" title="Close (Esc)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        {visibleTabs.length > 1 && (
          <div className="border-b border-gray-200 px-4 shrink-0">
            <div className="flex items-center overflow-x-auto">
              {visibleTabs.map((t) => (
                <button key={t.id} onClick={() => setActiveTab(t.id)} className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${shownTab === t.id ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}>{t.label}<TabViewLock accessScreen={DOC_LANE_SCREEN} tab={t.id} /></button>
              ))}
            </div>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {shownTab ? (
            <LockableDrawerPanel accessScreen={DOC_LANE_SCREEN} tab={shownTab}>
              {renderSettingPanel("documents", shownTab, { onClose })}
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
