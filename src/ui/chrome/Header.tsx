"use client";

import { useEffect, useState } from "react";
import { icons } from "@/ui/Icons";
import { FeedbackButton } from "@/ui/chrome/feedback/FeedbackButton";
import { NotificationBell } from "@/ui/chrome/NotificationBell";
import { useUndo } from "@/ui/chrome/UndoStore";
import { useToast } from "@/ui/Toast";
import { getLayoutModule, type ModuleId } from "@/ui/chrome/layout-settings";
import dynamic from "next/dynamic";
/* Settings drawers are LAZY: each one imports the full settings-panel
   resolver, which statically pulls ~70 settings sections + ~35 Operations
   admin tabs — ~2MB of source that rode EVERY user's boot bundle because the
   always-loaded Header imported all nine drawers statically (2026-07-07 perf
   audit; it silently undid much of the 2026-06-28 section code-split). They
   render null until the gear is clicked; the one-time chunk fetch hides
   inside the drawer's slide-in. ssr:false — client-only UI. */
const CaratsDrawer = dynamic(() => import("@/ui/settings/drawers/CaratsDrawer").then((m) => m.CaratsDrawer), { ssr: false });
const GemsDrawer = dynamic(() => import("@/ui/settings/drawers/GemsDrawer").then((m) => m.GemsDrawer), { ssr: false });
const JewelsDrawer = dynamic(() => import("@/ui/settings/drawers/JewelsDrawer").then((m) => m.JewelsDrawer), { ssr: false });
const DeskDrawer = dynamic(() => import("@/ui/settings/drawers/DeskDrawer").then((m) => m.DeskDrawer), { ssr: false });
const DocumentsDrawer = dynamic(() => import("@/ui/settings/drawers/DocumentsDrawer").then((m) => m.DocumentsDrawer), { ssr: false });
const EntityDrawer = dynamic(() => import("@/ui/settings/drawers/EntityDrawer").then((m) => m.EntityDrawer), { ssr: false });
const CockpitDrawer = dynamic(() => import("@/ui/settings/drawers/CockpitDrawer").then((m) => m.CockpitDrawer), { ssr: false });
const AuctionsDrawer = dynamic(() => import("@/ui/settings/drawers/AuctionsDrawer").then((m) => m.AuctionsDrawer), { ssr: false });
const SiteDrawer = dynamic(() => import("@/ui/settings/drawers/SiteDrawer").then((m) => m.SiteDrawer), { ssr: false });
import { getCurrentUser } from "@/data/users";
import { shouldShowSettingsGear } from "@/ui/settings/settingsAccess";

/* ═══ Header — 48px strip ═══
   Phase 2 of SPRKS AI v4 (see src/docs/briefs/sprks-ai-v4-spotlight.md).
   PulseLine strip removed from the header; its content lives in the
   per-screen <PageSubtitle> component instead.

   Layout: [spacer] ............ [📍 pin] [🔔 bell] [+ New] [⚙ module] [✦ N]

   The ✦ N button is the persistent affordance for pending AI drafts.
   Badge count > 0 = violet circle overlay; click opens Spotlight (⌘K).
   Until the backend `AiDraft` table ships, the count comes from
   DeskStore via `usePendingDraftsCount()` — see
   src/logic/ai/pendingDrafts.ts. */

type HeaderProps = {
  active: string;
  onNavigate: (
    id: string,
    filter?: string,
    payload?: { settingsSection?: string },
  ) => void;
  /** Open a specific conversation (by legacy id) — threaded to the
      NotificationBell so mention notifications deep-link the inbox. */
  onOpenConversation?: (conversationLegacyId: string) => void;
  /** Pop the navigation trail — return to the previous screen. Rendered
      as the far-left Back button. */
  onBack?: () => void;
  /** Whether there's anywhere to go back to. When false the Back button
      renders disabled (greyed, not clickable) so the corner stays quiet
      on a fresh screen instead of the control vanishing. */
  canGoBack?: boolean;
  onOpenSpotlight: () => void;
  onNewAction?: () => void;
  /** Count of pending AI drafts awaiting review across the app.
      0 hides the badge; the ✦ glyph still renders. */
  draftsCount?: number;
  /** Ref callback exposing the left-slot DOM element to <Chrome/>, which
      forwards it via HeaderLeftSlotContext so per-screen components can
      portal their title/search/page controls into the top strip. */
  onLeftSlotMount?: (el: HTMLDivElement | null) => void;
  /** Open the Knowledge Base modal at a specific concept id. Wired
      from <Chrome/> and forwarded to every settings drawer so each
      drawer can render an "About <topic>" chip in its header. */
  onOpenKb?: (conceptId: string) => void;
  /** Pending settings deep-link from <Chrome/>. When set and matches
      the active screen, the drawer auto-opens at the requested tab.
      Cleared via `onPendingSettingsConsumed` once handled. */
  pendingSettings?: { screen: string; tab?: string } | null;
  /** Tells <Chrome/> the deep-link has been applied so it can clear
      its state and avoid re-firing. */
  onPendingSettingsConsumed?: () => void;
  /** Open the phone nav drawer (< md) — rendered as a hamburger at the
      far-left of the header, visible only on a phone. */
  onOpenMobileNav?: () => void;
};

/* Per-screen "+ New" button labels */
const newButtonLabels: Record<string, string> = {
  inbox: "New",
  /* "sf-pipe" (Tickets) removed 2026-04-20 — the Tickets page now
     renders its own "+ New" inside the HeaderLeftSlot portal toolbar
     (matches the Movements pattern). Keeping both would duplicate. */
  "sf-opps": "New Inquiry",
  appointments: "New Appointment",
  contacts: "New Contact",
  /* Renamed 2026-05-16 from "New Order" to "New document" — Documents
     ceased being the Orders section after the rename; the button label
     followed late. Opens the per-type creation drawer that's wired in
     `Documents.tsx` via `createIntent`. */
  "br-docs": "New document",
  "oj-docs": "New document",
  "gd-docs": "New document",
  "oj-prd": "New Card",
  "oj-wo": "New Work Order",
  "oj-cat": "New Piece",
  "oj-jew": "New Piece",
  "oj-mnt": "New Mounting",
  "oj-fnd": "Reorder",
  /* oj-mat / oj-met / oj-equip / br-equip intentionally absent: each of these
     screens portals its OWN create entry point into the left-slot toolbar (like
     the BR stock screens) and never consumes `createIntent`, so a global-header
     label here only rendered a dead button — it incremented a counter and opened
     nothing. The on-screen control is the single create entry point in each case:
       • Materials — a "+ New" that opens its new-material dialog (openNewDialog).
       • Metals — alloys are a fixed catalog (no "new alloy" create flow exists);
         alloy stock is made via the Build tab / per-alloy "Build alloy" bench.
       • Equipment — a "+ New" in its toolbar. */
  "oj-auc": "New Lot",
  "br-journal": "New Entry",
  "oj-journal": "New Entry",
  "gd-journal": "New Entry",
};

function resolveNewLabel(active: string): string | null {
  /* pipeline-br.md §4.2 — the header "+ New Diamond / New Parcel / New Gem"
     buttons have been removed on BR stock screens. The unified "+ New"
     (AddButton) on each screen's toolbar is now the single entry point. */
  const BR_STOCK_SCREENS = new Set([
    "br-d-s", "br-d-p", "br-l-s", "br-l-p", "br-g-s", "br-g-p",
  ]);
  if (BR_STOCK_SCREENS.has(active)) return null;
  return newButtonLabels[active] ?? null;
}

/* Module → drawer title label */
const MODULE_LABELS: Record<ModuleId, string> = {
  carats: "Carats settings",
  gems: "Gems settings",
  jewels: "Jewels settings",
  desk: "Desk settings",
  documents: "Documents settings",
  "entity-br": "SampleTradingCo settings",
  "entity-oj": "SampleJewelryCo settings",
  "entity-gd": "SampleRetailCo settings",
  cockpit: "Group & admin settings",
  auctions: "Auction settings",
  site: "Site settings",
};

export function Header({
  active,
  onNavigate,
  onOpenConversation,
  onBack,
  canGoBack = false,
  onOpenSpotlight,
  onNewAction,
  draftsCount = 0,
  onLeftSlotMount,
  onOpenKb,
  pendingSettings,
  onPendingSettingsConsumed,
  onOpenMobileNav,
}: HeaderProps) {
  const newLabel = resolveNewLabel(active);
  const moduleId = getLayoutModule(active);

  /* "Open in Settings →" — the scoped drawer's bridge to the ONE Settings
     menu. Screen-precise (`open:<screen>`): the hub lands on THIS screen's
     settings — its node + first accessible row — instead of a broad area that
     a shared value (e.g. "stock") could send to the wrong entity branch. The
     hub self-gates admin rows, so it's never a dead link for a section lead. */
  const openFullSettings = () => {
    onNavigate("settings", `open:${active}`);
  };

  /* Undo journal — the "Undo" half of Back & Undo. Lives in the RIGHT action
     cluster (deliberately far from the far-left Back, so the two can't be
     confused) and ONLY reverts data, never navigates. Disabled when there's
     nothing to undo; the tooltip names what the next press will reverse. */
  const { canUndo, nextLabel, undoLast } = useUndo();
  const toast = useToast();
  const handleUndo = () => {
    const entry = undoLast();
    /* A suppressToast entry reports its own outcome (it may reverse a server
       write that can fail) — don't blanket-claim "Undone" over it. */
    if (entry && !entry.suppressToast) toast.show(`Undone: ${entry.label}`, "info");
  };

  /* Drawer state — auto-closes on screen navigation */
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerInitialTab, setDrawerInitialTab] = useState<string | undefined>(undefined);
  const [lastActive, setLastActive] = useState(active);
  if (active !== lastActive) {
    setLastActive(active);
    setDrawerOpen(false);
    setDrawerInitialTab(undefined);
  }

  const closeDrawer = () => {
    setDrawerOpen(false);
    setDrawerInitialTab(undefined);
  };

  /* Consume a pending settings deep-link once the route lands on the
     target screen. Open the drawer and forward the requested tab. */
  useEffect(() => {
    if (!pendingSettings) return;
    if (pendingSettings.screen !== active) return;
    setDrawerInitialTab(pendingSettings.tab);
    setDrawerOpen(true);
    onPendingSettingsConsumed?.();
  }, [pendingSettings, active, onPendingSettingsConsumed]);

  /* ⌘Z — undo the last data change. Lives here (not in Chrome's global
     keydown handler) because useUndo() must be read inside <UndoProvider>,
     which wraps the Header. Skips when typing in an input/textarea so it
     doesn't hijack native text undo. Capture phase so a focused field that
     stops propagation can't swallow it. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "z" || !(e.metaKey || e.ctrlKey) || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || t?.isContentEditable) return;
      if (!canUndo) return;
      e.preventDefault();
      handleUndo();
    };
    document.addEventListener("keydown", onKey, { capture: true });
    return () => document.removeEventListener("keydown", onKey, { capture: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUndo, nextLabel]);

  return (
    <>
      {/* < md the band WRAPS: row 1 = nav corner + action cluster, row 2 = the
          per-screen toolbar slot as its own full-width, horizontally-scrollable
          strip (hidden when a screen portals nothing). A packed toolbar stays
          REACHABLE on a phone — the md+ band is unchanged: one 48px row where
          overflow-x-clip remains the hard backstop. */}
      <div className="min-h-12 md:h-12 py-2 md:py-0 border-b border-gray-200 flex flex-wrap md:flex-nowrap items-center px-4 bg-white shrink-0">
        {/* Phone-only hamburger — opens the nav drawer (the Sidebar slid
            over). Hidden at md+ where the persistent Sidebar carries nav. */}
        {onOpenMobileNav && (
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
            className="md:hidden w-7 h-7 rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-700 flex items-center justify-center shrink-0 mr-2 transition-colors"
          >
            <svg className="w-[16px] h-[16px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18M3 12h18M3 18h18" />
            </svg>
          </button>
        )}
        {/* Far-left Back — returns to the previous screen. This is the
            nav corner, where browsers put back, so it reads instantly.
            Pure navigation: it NEVER mutates data. Disabled (greyed, not
            clickable) when the Back trail is empty, so a fresh screen's
            corner stays quiet instead of the control vanishing/jumping.
            The Undo control (which DOES revert data) deliberately lives
            in the RIGHT action cluster, far from here — splitting them is
            what makes the two impossible to confuse. */}
        <div className="flex items-center shrink-0 mr-2.5">
          <button
            type="button"
            onClick={onBack}
            disabled={!canGoBack}
            aria-label="Back to previous screen"
            title="Back · ⌘["
            className={
              "w-7 h-7 rounded-md border flex items-center justify-center shrink-0 transition-colors " +
              (canGoBack
                ? "border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-700"
                : "border-gray-100 text-gray-300 cursor-default")
            }
          >
            <svg
              className="w-[15px] h-[15px]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.1}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
          </button>
          <span className="w-px h-[18px] bg-gray-200 ml-2.5" aria-hidden="true" />
        </div>

        {/* Left slot — per-screen title / search / page controls.
            Screens portal their JSX here via HeaderLeftSlotContext; when
            no screen fills the slot, this div is just a flex spacer and
            the right-side button group carries the strip on its own.
            `overflow-x-clip` is the hard backstop: a packed per-screen
            toolbar can never paint its rightmost control over the action
            cluster again — horizontal overflow is clipped while vertical
            overflow stays visible (so any control's drop-down still
            escapes the 48px band). The separation is margin, not padding:
            overflow clips at the padding edge, so padded space would let
            clipped content run flush into the pin button — margin keeps
            a real gap even when the slot is overflowing. */}
        {/* Phone row 2 WRAPS (never scrolls): a scrolling strip would force
            overflow-y:auto and trap every toolbar drop-down inside a 40px
            band — wrapping keeps all controls visible AND lets menus escape
            the header, honoring the drop-down contract documented above. */}
        <div
          ref={onLeftSlotMount}
          className="order-last basis-full flex-wrap gap-y-2 [&:empty]:hidden md:order-none md:basis-0 md:flex-nowrap md:[&:empty]:flex md:overflow-x-clip md:mr-4 grow flex items-center gap-3 min-w-0"
        />

        {/* Action buttons — canonical order left → right:
            [📍 pin] [+ New] [🔔 bell] [✦ AI] [⚙ module]. Pin sits
            FIRST (leftmost) so the user's own feedback affordance
            always lands in the same spot on every screen. The labeled
            "+ New" CTA sits next to Pin as the second user-initiated
            action — wide labeled buttons read better at the left edge
            of the cluster than wedged between narrow icons. Bell + AI
            + gear form the "tools / awareness" group on the right.
            The module gear sits LAST (rightmost) — gear-in-corner is
            the standard web convention (Gmail / Linear / Notion), so
            it anchors the cluster. ✦ AI sits just left of the gear as
            the active "tools" pair. Buttons that don't apply to the
            current screen are hidden; remaining buttons keep their
            relative positions (no per-screen reordering). The
            Knowledge Base entry lives in the avatar popup (with the
            ⌘? shortcut) — it's a reference utility, not an action,
            so it doesn't belong here. */}
        <div className="flex items-center gap-2 shrink-0 ml-auto md:ml-0">
          <span className="hidden md:block"><FeedbackButton /></span>

          {/* ↶ Undo — reverts the last data change (move a card, edit a
              field, change a status). Amber = "this touches your data",
              the visual counterpart to the plain far-left Back which only
              navigates. Multi-level: press again to step further back.
              Icon-only by default (same 28px footprint as the bell / AI /
              gear icons, so it never crowds the cluster); the "Undo" label
              slides in on hover. Disabled (greyed) when the journal is
              empty. */}
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo}
            aria-label={canUndo && nextLabel ? `Undo: ${nextLabel}` : "Nothing to undo"}
            title={canUndo && nextLabel ? `Undo: ${nextLabel} · ⌘Z` : "Nothing to undo"}
            className={
              "group/undo shrink-0 hidden md:inline-flex items-center justify-center h-7 w-7 hover:w-auto hover:px-2.5 rounded-md border text-[11px] font-medium transition-all duration-150 overflow-hidden " +
              (canUndo
                ? "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                : "border-gray-100 bg-white text-gray-300 cursor-default")
            }
          >
            <svg
              className="w-[14px] h-[14px] shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.1}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 3v5h5" />
              <path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" />
            </svg>
            <span className="max-w-0 group-hover/undo:max-w-[4rem] group-hover/undo:ml-1.5 overflow-hidden transition-all duration-150 whitespace-nowrap">
              Undo
            </span>
          </button>

          {newLabel && (
            <button
              onClick={onNewAction}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 h-7 px-3 rounded-md border border-gray-200 bg-white text-gray-700 text-[11px] font-medium hover:bg-gray-50 transition-colors"
            >
              {icons.plus} {newLabel}
            </button>
          )}

          <NotificationBell onNavigate={onNavigate} onOpenConversation={onOpenConversation} />

          {/* ✦ N — SPRKS AI entry point. Click = open Spotlight.
              Badge shows pending-drafts count when > 0. */}
          <button
            onClick={onOpenSpotlight}
            className="relative w-7 h-7 rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-700 flex items-center justify-center shrink-0 transition-colors"
            aria-label={
              draftsCount > 0
                ? `Open SPRKS AI — ${draftsCount} draft${draftsCount === 1 ? "" : "s"} waiting`
                : "Open SPRKS AI (⌘K)"
            }
            title={
              draftsCount > 0
                ? `${draftsCount} AI draft${draftsCount === 1 ? "" : "s"} waiting · ⌘K`
                : "Open SPRKS AI · ⌘K"
            }
          >
            <span className="w-[14px] h-[14px] flex items-center justify-center">
              {icons.ai}
            </span>
            {draftsCount > 0 && (
              <span
                className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-accent text-white text-[9px] font-bold flex items-center justify-center tabular-nums shadow-sm"
                aria-hidden="true"
              >
                {draftsCount > 9 ? "9+" : draftsCount}
              </span>
            )}
          </button>

          {moduleId && shouldShowSettingsGear(moduleId, active) && (
            <button
              onClick={() => setDrawerOpen(true)}
              className="w-7 h-7 rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-700 flex items-center justify-center shrink-0 transition-colors"
              aria-label={MODULE_LABELS[moduleId]}
              title={MODULE_LABELS[moduleId]}
            >
              <span className="w-[14px] h-[14px] flex items-center justify-center">
                {icons.settings}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Module drawers — pass `active` so each drawer can filter tabs
          to show only what's relevant to the current screen, and
          `onOpenKb` so each drawer's header can render the "About …"
          Knowledge Base chip. */}
      {moduleId === "carats" && <CaratsDrawer open={drawerOpen} onClose={closeDrawer} active={active} onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "gems" && <GemsDrawer open={drawerOpen} onClose={closeDrawer} active={active} onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "jewels" && <JewelsDrawer open={drawerOpen} onClose={closeDrawer} active={active} onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "desk" && <DeskDrawer open={drawerOpen} onClose={closeDrawer} active={active} onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "documents" && <DocumentsDrawer open={drawerOpen} onClose={closeDrawer} active={active} onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "entity-br" && <EntityDrawer open={drawerOpen} onClose={closeDrawer} entity="br" onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "entity-oj" && <EntityDrawer open={drawerOpen} onClose={closeDrawer} entity="oj" onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "entity-gd" && <EntityDrawer open={drawerOpen} onClose={closeDrawer} entity="gd" onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "cockpit" && <CockpitDrawer open={drawerOpen} onClose={closeDrawer} active={active} onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "auctions" && <AuctionsDrawer open={drawerOpen} onClose={closeDrawer} active={active} onOpenKb={onOpenKb} initialTab={drawerInitialTab} onOpenFullSettings={openFullSettings} />}
      {moduleId === "site" && <SiteDrawer open={drawerOpen} onClose={closeDrawer} active={active} onOpenKb={onOpenKb} initialTab={drawerInitialTab} />}
    </>
  );
}
