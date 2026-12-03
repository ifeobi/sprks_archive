"use client";

import { useEffect, useState } from "react";

import { renderSettingPanel } from "@/ui/settings/settingsPanels";
import { KbChip } from "@/ui/settings/drawers/KbChip";
import { KbStubChip } from "@/ui/settings/drawers/KbStubChip";
import { DrawerFullSettingsLink } from "@/ui/settings/drawers/DrawerFullSettingsLink";
import { DrawerAdminOnlyNote } from "@/ui/settings/drawers/DrawerAdminOnlyNote";
import { viewableTabs, effectiveTab } from "@/ui/settings/settingsAccess";
import { TabViewLock, LockableDrawerPanel } from "@/ui/settings/ReadOnlyLock";

/* ═══ DeskDrawer — STRICT layout scope ═══

   Each screen shows ONLY the settings that are directly visible on or
   directly control what's on that screen.

   Final pairing:
   - inbox        → Channel routing, Drafts, Inbox status colors
                    (channel routing rules + AI + row-colour reference)
   - sf-pipe      → Stages, Blockers                  (kanban columns + blocker chips)
   - sf-opps      → Matching                          (AI outreach matching IS the screen)
   - appointments → Appointments                      (meeting types, reminders, hours)
   - contacts     → Contacts, Risk rules, Doc types   (KYC + risk classification + docs)
   - sf-dash      → Team, Targets, Stages             (Team grid + KPI bars + deal stages)

   Naming notes (locked 2026-05-14, see briefs/operations-settings-split.md §9):
   - "Channels" was renamed to "Channel routing" to distinguish it from
     CockpitDrawer's "Channel visibility" (per-entity aggregation toggle)
     and Settings → Systems → Integrations (global API connectors).
   - "Status tones" was renamed to "Inbox status colors" to make it
     clear this is about Inbox ROW COLORS (red = WA window closing,
     orange = ghosted, etc.), NOT stone lifecycle status codes (AVL,
     HLD, SLD) which live on Carats / Gems "Statuses" tabs.

   Notes:
   - Shipping    → DocumentsDrawer (DN/RN/SS are shipping documents)
   - Storefronts → EntityDrawer "Sites" tab on OJ/GD dashboards
*/

type Tab = { id: string; label: string };

const ALL_TABS: Tab[] = [
  { id: "stages", label: "Stages" },
  { id: "channels", label: "Channel routing" },
  { id: "voice", label: "Phone & Voice" },
  { id: "contacts", label: "Contacts" },
  { id: "matching", label: "Matching" },
  { id: "team", label: "Team" },
  { id: "doctypes", label: "Doc types" },
  { id: "appts", label: "Appointments" },
  { id: "targets", label: "Targets" },
  { id: "risk", label: "Risk rules" },
  { id: "blockers", label: "Blockers" },
  { id: "drafts", label: "Drafts" },
  { id: "status", label: "Inbox status colors" },
  { id: "orders", label: "Movement modes" },
];

/* Tab id → Knowledge Base concept id + short label for the chip.
   Tabs without a matching concept stay un-chipped (no dead links). */
const TAB_TO_KB: Record<string, { conceptId: string; label: string }> = {
  channels:  { conceptId: "channels",          label: "channel routing" },
  stages:    { conceptId: "inquiries",         label: "Inquiries" },
  matching:  { conceptId: "opportunities",     label: "Trade" },
  appts:     { conceptId: "appointments",      label: "Appointments" },
  contacts:  { conceptId: "contacts",          label: "Contacts" },
  doctypes:  { conceptId: "documents",         label: "Documents" },
  drafts:    { conceptId: "ai-suggest-first",  label: "AI drafts" },
  team:      { conceptId: "permissions",       label: "Permissions" },
  status:    { conceptId: "stone-statuses",    label: "Inbox row colors" },
  orders:    { conceptId: "movements",         label: "Movements" },
};

const SCOPE: Record<string, string[]> = {
  /* Inbox — channels + AI drafts + the status-tone reference card
     (`DeskInboxStatus`) so the user can sanity-check why a row is
     amber/orange/red without leaving the surface. */
  inbox:          ["channels", "voice", "drafts", "status"],
  /* sf-jobs removed 2026-04-24 — jobs-dissolution plan. */
  "sf-pipe":      ["stages", "blockers"],
  "sf-opps":      ["matching"],
  appointments:   ["appts"],
  contacts:       ["contacts", "risk", "doctypes"],
  "sf-dash":      ["team", "targets", "stages"],
};

const SCREEN_LABEL: Record<string, string> = {
  inbox: "Inbox",
  "sf-pipe": "Inquiries",
  "sf-opps": "Trade",
  appointments: "Appointments",
  contacts: "Contacts",
  "sf-dash": "Overview",
};

function tabsForScreen(active: string): { tabs: Tab[]; defaultTab: string } {
  const ids = SCOPE[active] ?? [];
  const tabs = ids
    .map((id) => ALL_TABS.find((t) => t.id === id))
    .filter((t): t is Tab => !!t);
  return { tabs, defaultTab: tabs[0]?.id ?? "" };
}

type Props = {
  open: boolean;
  onClose: () => void;
  active: string;
  onOpenKb?: (conceptId: string) => void;
  /** Pre-select a specific tab on open. Used when a Spotlight settings
      search result or a KB reverse-direction chip routes here. */
  initialTab?: string;
  /** When provided (admins only), render the "open full settings →"
      footer link into the single Settings hub. */
  onOpenFullSettings?: () => void;
};

export function DeskDrawer({ open, onClose, active, onOpenKb, initialTab, onOpenFullSettings }: Props) {
  const { tabs, defaultTab } = tabsForScreen(active);
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [lastActive, setLastActive] = useState(active);

  if (active !== lastActive) {
    setLastActive(active);
    setActiveTab(tabsForScreen(active).defaultTab);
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

  /* Lane gate (Piece 2): on the Overview screen, "Team" is admin-lane —
     drop it for non-admins (Targets/Stages stay). `shownTab` keeps the
     rendered panel on an accessible tab. */
  const visibleTabs = viewableTabs(active, tabs);
  const shownTab = effectiveTab(visibleTabs, activeTab);

  const screen = SCREEN_LABEL[active];
  const title = screen ? `${screen} settings` : "Desk settings";
  const kb = TAB_TO_KB[shownTab];
  const activeTabLabel = ALL_TABS.find((t) => t.id === shownTab)?.label ?? shownTab;

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]" role="dialog" aria-modal="true">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1">{title}</div>
          {kb && onOpenKb
            ? <KbChip conceptId={kb.conceptId} label={kb.label} onOpenKb={onOpenKb} />
            : <KbStubChip stubKey={`${active}:${shownTab}`} contextLabel={`${title} → ${activeTabLabel}`} />}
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
              {renderSettingPanel("desk", shownTab, { onClose })}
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
