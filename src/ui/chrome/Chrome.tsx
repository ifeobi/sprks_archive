"use client";

import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useContext,
  createContext,
  type ReactNode,
} from "react";
import { Sidebar } from "@/ui/chrome/Sidebar";
import { registerAppNavigator } from "@/ui/chrome/navBridge";
import { Header } from "@/ui/chrome/Header";
import { MobileBottomNav } from "@/ui/chrome/MobileBottomNav";
import { MobileNavDrawer } from "@/ui/chrome/MobileNavDrawer";
import { documentsData, type DocEntity } from "@/data/documents";
import { classifyScannedId } from "@/logic/scanResolver";
import { Spotlight } from "@/ui/chrome/Spotlight";
import { DraftCard } from "@/ui/chrome/DraftCard";
import { CallerPop } from "@/ui/chrome/CallerPop";
import { OutgoingCallPill } from "@/ui/chrome/OutgoingCallPill";
import { LiveCallRing } from "@/ui/chrome/LiveCallRing";
import { LiveBand } from "@/ui/chrome/LiveBand";
import { KnowledgeBaseModal } from "@/ui/knowledge-base/KnowledgeBaseModal";
import { ShortcutsModal } from "@/ui/chrome/ShortcutsModal";
import { UndoProvider, useUndo } from "@/ui/chrome/UndoStore";
import { ToastProvider } from "@/ui/Toast";
import { DialogHost } from "@/ui/confirm";
import { FirstRunLanguages } from "@/ui/account/WelcomeLanguages";
import { CreditLimitWatcher } from "@/ui/documents/CreditLimitWatcher";
import { FeedbackProvider } from "@/ui/chrome/feedback/FeedbackProvider";
import { SidebarVisibilityProvider } from "@/ui/chrome/SidebarVisibilityProvider";
import { AiHealthStrip } from "@/ui/shared/AiHealthStrip";
import { FeedbackOverlay } from "@/ui/chrome/feedback/FeedbackOverlay";
import { FeedbackPopover } from "@/ui/chrome/feedback/FeedbackPopover";
import { FeedbackDrawer } from "@/ui/chrome/feedback/FeedbackDrawer";
import { FeedbackMarkers } from "@/ui/chrome/feedback/FeedbackMarkers";
import { TooltipsProvider } from "@/ui/chrome/TooltipsProvider";
import { LocaleProvider } from "@/lib/format";

import { recordVisit } from "@/ui/chrome/frecency";
import { findSignalsById, companyOfSection, type SignalOverrides } from "@/ui/chrome/nav";
import { getCurrentUser, navAllowedEntities } from "@/data/users";
import { usePendingDraftsCount } from "@/logic/ai/pendingDrafts";
import { useIntakeInquiryCount } from "@/logic/desk/useIntakeInquiryCount";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useContacts } from "@/lib/supabase/useContacts";
import { useProduction } from "@/logic/stores/productionStore";
import { useTeamOptional } from "@/logic/stores/teamStore";
import { useWorkOrderStore } from "@/logic/stores/workOrderStore";
import { useAccountingBadgeCounts } from "@/lib/supabase/useAccountingBadgeCounts";
import { setCollisionsContactsSource } from "@/ui/shared/collisions/useCollisions";
import {
  countCockpitAlerts,
  countStuckDeals,
  countOverdueForEntity,
  countKycForEntity,
  countCriticalFindings,
  countNewStones,
  countNewParcels,
  countPendingOpportunities,
  countAtLabGems,
  countEndingAuctions,
  countFailedWebhooks,
  SIGNAL_KEYS,
} from "@/ui/chrome/signals-compute";
import { useJewelsCatalogs } from "@/data/jewels-overrides";

/* localStorage key for persisted notification strategy settings.
   v3 — SPRKS AI v4 architecture: `draftTriggers` moved from
   `Record<string, boolean>` to `Record<string, DraftTriggerState>`
   where each trigger can be "popup" (interrupt with DraftCard),
   "quiet" (appear in Spotlight nudges only), or "off" (don't evaluate).
   Also added quietHours settings. Old v2 boolean values auto-migrate
   in loadSettings. */
const SETTINGS_STORAGE_KEY = "sprks.settings.v2";

/** A single DraftCard trigger can be in one of three states.
 *  - "popup": card fires bottom-right, interrupts the user (urgent-only)
 *  - "quiet": evaluated, appears in Spotlight → Nudges section but NO popup
 *  - "off":   not evaluated at all (save compute, zero noise)
 *  See src/docs/briefs/sprks-ai-v4-spotlight.md §3 revised. */
export type DraftTriggerState = "popup" | "quiet" | "off";

/** Default per-trigger state. Only 4 are "popup" by default — the truly
 *  urgent ones. Everything else is "quiet" (users see it in Spotlight
 *  but no popup). Zero triggers start "off" — users opt in to silence. */
const DEFAULT_DRAFT_TRIGGERS: Record<string, DraftTriggerState> = {
  /* POPUP — genuinely urgent, worth interrupting work */
  alerts: "popup",           // Cockpit critical financial alerts
  "overdue-docs": "popup",   // Overdue documents blocking payment/shipment
  "bank-exception": "popup", // Bank exception / reversed wire
  production: "popup",       // Late work order

  /* QUIET — show in Spotlight Nudges, never popup */
  aging: "quiet",
  stock: "quiet",
  meeting: "quiet",
  deals: "quiet",
  vip: "quiet",
  metals: "quiet",
  "vip-inbox": "quiet",
  "parcels-memo": "quiet",
  "daily-briefing": "quiet",
  "auction-ending": "quiet",
  "low-mountings": "quiet",
  "jewels-reserved": "quiet",
  "collection-idle": "quiet",
  "opps-pending": "quiet",
  "team-at-risk": "quiet",
  "materials-review": "quiet",
};

/** Quiet hours window — when active, all popup triggers demote to quiet.
 *  Stored as 24h HH:MM strings. Supports wrap-around (22:00→07:00). */
export type QuietHours = {
  enabled: boolean;
  start: string; // "HH:MM"
  end: string;   // "HH:MM"
};

const DEFAULT_QUIET_HOURS: QuietHours = {
  enabled: true,
  start: "22:00",
  end: "07:00",
};

type PersistedSettings = {
  newItemWindowDays: number;
  autoClear: boolean;
  allowMarkUnread: boolean;
  readDelaySec: number;
  rollupDots: boolean;
  cockpitAggregation: boolean;
  /* AI settings */
  pulseLine: boolean;
  pulseChevron: boolean;
  pulseAging: boolean;
  pulseStock: boolean;
  pulseDealBlockers: boolean;
  draftCards: boolean;
  draftAutoDismiss: boolean;
  draftPauseOnHover: boolean;
  draftDismissSec: number;
  draftTriggers: Record<string, DraftTriggerState>;
  quietHours: QuietHours;
  aiBudget: number;
  aiBudgetEnforcement: "soft" | "hard";
  aiModel: string;
};

const DEFAULT_SETTINGS: PersistedSettings = {
  newItemWindowDays: 7,
  autoClear: true,
  allowMarkUnread: true,
  readDelaySec: 3,
  rollupDots: true,
  cockpitAggregation: true,
  pulseLine: true,
  pulseChevron: true,
  pulseAging: true,
  pulseStock: true,
  pulseDealBlockers: true,
  /* v4: DraftCard is default-ON because triggers are mostly "quiet" —
     users will rarely see a popup (only 4 urgent triggers). Previously
     it was default-off because all 19 triggers were "popup". */
  draftCards: true,
  draftAutoDismiss: true,
  draftPauseOnHover: true,
  draftDismissSec: 8,
  draftTriggers: { ...DEFAULT_DRAFT_TRIGGERS },
  quietHours: { ...DEFAULT_QUIET_HOURS },
  aiBudget: 200,
  aiBudgetEnforcement: "hard",
  aiModel: "sonnet",
};

/** Migrate old boolean triggers → 3-state. Called by loadSettings
 *  when it detects a value of type `boolean` in `draftTriggers`. */
function migrateDraftTriggers(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  stored: Record<string, any> | undefined,
): Record<string, DraftTriggerState> {
  const out: Record<string, DraftTriggerState> = { ...DEFAULT_DRAFT_TRIGGERS };
  if (!stored) return out;
  for (const [key, value] of Object.entries(stored)) {
    if (value === true) {
      /* Old "enabled" — use the new default state for that key.
         Unknown keys default to "quiet" (safe — no popup spam). */
      out[key] = DEFAULT_DRAFT_TRIGGERS[key] ?? "quiet";
    } else if (value === false) {
      /* Old "disabled" — off */
      out[key] = "off";
    } else if (value === "popup" || value === "quiet" || value === "off") {
      /* Already migrated */
      out[key] = value;
    }
  }
  return out;
}

function loadSettings(): PersistedSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parsed = JSON.parse(raw) as Record<string, any>;
    const merged: PersistedSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      draftTriggers: migrateDraftTriggers(parsed.draftTriggers),
      quietHours: { ...DEFAULT_QUIET_HOURS, ...(parsed.quietHours ?? {}) },
    };
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/* ═══ Chrome — SPRKS layout shell ═══ */
/* Composition root for Sidebar + Header + AI surfaces. Owns:
   - active screen id
   - dark-mode state
   - "cleared blue signals" set (auto-clear on visit + mark-as-unread)
   - nav filter (from click-to-filter via sidebar badges)
   - notification strategy settings
   - inbox per-item read state
   - sectionSeenIds — generic per-section "seen/reviewed/dismissed" state.
     Every sidebar signal with a list backing it uses this registry. The
     displayed badge count = (live count from data) − (seen set size).
     See src/docs/SPRKS_IMPLEMENTATION_SPEC.md §5. */

export type SprksSettings = {
  newItemWindowDays: number;
  setNewItemWindowDays: (n: number) => void;
  autoClear: boolean;
  setAutoClear: (b: boolean) => void;
  allowMarkUnread: boolean;
  setAllowMarkUnread: (b: boolean) => void;
  readDelaySec: number;
  setReadDelaySec: (n: number) => void;
  rollupDots: boolean;
  setRollupDots: (b: boolean) => void;
  cockpitAggregation: boolean;
  setCockpitAggregation: (b: boolean) => void;
  /* SPRKS AI settings — owned by Chrome, consumed by Settings + AI surfaces */
  pulseLine: boolean;
  setPulseLine: (b: boolean) => void;
  pulseChevron: boolean;
  setPulseChevron: (b: boolean) => void;
  pulseAging: boolean;
  setPulseAging: (b: boolean) => void;
  pulseStock: boolean;
  setPulseStock: (b: boolean) => void;
  pulseDealBlockers: boolean;
  setPulseDealBlockers: (b: boolean) => void;
  draftCards: boolean;
  setDraftCards: (b: boolean) => void;
  draftAutoDismiss: boolean;
  setDraftAutoDismiss: (b: boolean) => void;
  draftPauseOnHover: boolean;
  setDraftPauseOnHover: (b: boolean) => void;
  draftDismissSec: number;
  setDraftDismissSec: (n: number) => void;
  draftTriggers: Record<string, DraftTriggerState>;
  /** Update a single trigger's state. */
  setDraftTrigger: (key: string, v: DraftTriggerState) => void;
  /** Quiet-hours window — during active hours, all popup triggers
      demote to quiet (no DraftCard). */
  quietHours: QuietHours;
  setQuietHoursEnabled: (b: boolean) => void;
  setQuietHoursStart: (s: string) => void;
  setQuietHoursEnd: (s: string) => void;
  aiBudget: number;
  setAiBudget: (n: number) => void;
  aiBudgetEnforcement: "soft" | "hard";
  setAiBudgetEnforcement: (v: "soft" | "hard") => void;
  aiModel: string;
  setAiModel: (v: string) => void;
};

/** Context provider for live settings state — used by Header drawers
 *  (CockpitAiBudget needs trigger state + quiet hours) that are rendered
 *  outside the render-prop tree passed to `children`. */
const SprksSettingsContext = createContext<SprksSettings | null>(null);

/** Slot element exposed by <Header/>'s left area (the flex-1 span reserved
 *  for optional screen title per Header.tsx §7). Screens that want to
 *  place their title / search / page-scoped controls in the top strip
 *  portal their JSX into this element with `createPortal`.
 *
 *  Value is the actual DOM node (set via ref callback after Header mounts)
 *  or null during SSR / before mount. Consumers must guard on null. */
export const HeaderLeftSlotContext = createContext<HTMLElement | null>(null);

/** Object-level navigation target. Distinct from the string route IDs
 *  that `ChromeCtx.navigate` accepts — this is "open this specific
 *  inquiry / doc / WO". The right route switch happens inside the
 *  provider; the receiving screen consumes `pending` in a useEffect
 *  to know which row to auto-open.
 *
 *  Used by the ActivityTimeline (on Inquiry / Contact) and any future
 *  cross-section deep-link (Inquiry card → open linked WO, etc.).
 *
 *  History:
 *    - leads-primary-rename (2026-04-23): `"inquiry"` became canonical
 *      for commercial threads. `"ticket"` + `"lead"` kept as legacy
 *      aliases during migration.
 *    - jobs-dissolution (2026-04-24): `"job"` removed. Job is no
 *      longer a user-facing entity — no surface wants to open a Job
 *      in its own view. Internal data plumbing (src/data/jobs.ts)
 *      survives as a join table; NavTarget only carries kinds that
 *      have a real consumer screen. */
export type NavTarget =
  | { kind: "inquiry"; id: string }
  /** @deprecated use `kind: "inquiry"`. */
  | { kind: "ticket"; id: string }
  /** @deprecated use `kind: "inquiry"`. Lead-as-signal dissolves into
   *  an Inquiry at Captured stage. */
  | { kind: "lead"; id: string }
  /** Open the Inbox on a specific conversation (UUID or legacy CV- id) —
      used by "Reply in chat" from a conversation-sourced enquiry. Optional
      `messageId` scrolls to + briefly flashes that one message once the thread
      loads (e.g. "Open in Inbox" from a movement card → land on the source mail). */
  | { kind: "conversation"; id: string; messageId?: string }
  | { kind: "doc"; id: string; entity?: "br" | "oj" | "gd" }
  /** Open the Equipment register on a specific asset. `entity` selects the
      per-company screen (br-equip / oj-equip) — it comes from the asset's OWN
      record (the dashboard tile knows it) or from the ?section= URL param on an
      externally-scanned QR sticker. Route defaults to oj-equip when absent. The
      Equipment screen consumes `pending` in a useEffect, finds the row WITHIN its
      entity-filtered list, selects it, then clears — a wrong-entity id finds
      nothing (no cross-company leak). */
  | { kind: "equipment"; id: string; entity?: DocEntity }
  | { kind: "workorder"; id: string }
  /** Open the Production board on the work order that OWNS a workshop bag,
      drawer on its Bags tab, that bag selected. Fired by a scanned bag
      sticker (`?section=oj-prd&id=BAG-…` — the QR every sticker now carries)
      or any in-app "open this bag" jump. Production consumes `pending`: it
      resolves the owning run from the bag ledger's birth event, opens the
      drawer, and hands the bag id down to BagsTab for selection. */
  | { kind: "bag"; id: string }
  /** Deep-link into an Settings tab + optional sub-item (e.g.
      a specific Fraud Rule, Shipping Rule, or Stock Integrity row).
      Used by the Inquiry block-banner click-through, the entity
      Reconciliation status tile, and any "Edit this rule" / "Open
      this anomaly" jump. The route id stays `operations` for
      backward-compat (sidebar label is "Settings"). The
      Operations screen consumes `pending` in a useEffect, switches
      its tab + passes `subId` down to the consuming tab so it can
      scroll + highlight. */
  | { kind: "operations"; tab: string; subId?: string }
  /** Plain screen jump — route the user to a top-level screen with no
      object to auto-open (e.g. an attachment card sending the user to
      Movements). `id` is a route id (same space as the sidebar). */
  | { kind: "screen"; id: string }
  /** Open a board screen AND auto-open one of its relocated monitoring
      panels (the live alerts / queues lifted OUT of Settings →
      Watch onto the boards they belong to — see
      briefs/settings-ops-drawer-architecture.md §3a). `screen` is a route
      id (e.g. `oj-prd`, `contacts`); `panel` names the overlay to open
      (e.g. `rfid-live`, `pending-updates`). The target board reads
      `pending` in a useEffect, opens the matching PanelOverlay, then
      calls `clearPending()`. Replaces the old `kind: "operations"` jumps
      that pointed at the now-removed Watch tabs. */
  | { kind: "board-panel"; screen: string; panel: string; subId?: string }
  /** "Open on desk" from a ticket's matching area → land on the Trade board
      (route `sf-opps`) in its MATCH view, pre-scoped to that ticket so the
      pairing desk selects the demand row on arrival. The Trade section reads
      `pending` in a useEffect, flips to Match, selects `${inquiryId}·${ticketRef}`,
      then clears. `inquiryId` is the parent inquiry's legacy id (RPC address +
      Back-to-ticket target); `ticketRef` is the line-item id the candidate
      write RPCs address. See briefs/deal-spine-matching-2026-07-19.md (P2). */
  | { kind: "trade-match"; inquiryId: string; ticketRef: string };

export type NavigationContextValue = {
  /** Route to the target's parent screen AND queue an auto-open for the
      specific id. No-op when called outside <Chrome/>. */
  navigate: (target: NavTarget) => void;
  /** The last pending target, or null if none waiting. Consumers read
      this in a useEffect, open their drawer / inquiry detail / selection,
      and then call `clearPending()` to acknowledge. */
  pending: NavTarget | null;
  clearPending: () => void;
  /** Register (or clear) a "close my open detail" callback so the global
      Back button can close an in-screen drill-in (an open inquiry, an
      open card) BEFORE it falls through to switching screens. A screen
      calls this with its close fn when a detail opens, and with `null`
      when the detail closes or the screen unmounts. Only one closer is
      active at a time — the most-recently-opened detail wins, which
      matches "Back closes the thing you most recently opened." No-op
      outside <Chrome/>. */
  registerDetailCloser: (fn: (() => void) | null) => void;
};

/** Context for cross-section object navigation. Default (used when
 *  rendered outside <Chrome/>) is a no-op so deep components don't
 *  have to guard. */
export const NavigationContext = createContext<NavigationContextValue>({
  navigate: () => {},
  pending: null,
  clearPending: () => {},
  registerDetailCloser: () => {},
});

/** Convenience hook — returns the live navigation function. */
export function useSprksNavigate() {
  return useContext(NavigationContext).navigate;
}

/** Access the live SprksSettings from any component inside <Chrome/>.
 *  Throws if called outside — callers must be mounted under Chrome. */
export function useSprksSettings(): SprksSettings {
  const ctx = useContext(SprksSettingsContext);
  if (!ctx) {
    throw new Error("useSprksSettings must be used within <Chrome/>");
  }
  return ctx;
}

/** Context object passed to the render prop so screens can participate in
    chrome-level concerns without prop drilling through every component. */
export type ChromeCtx = {
  /** Re-enable a previously-cleared blue signal. Inbox is special-cased. */
  markUnread: (id: string) => void;
  /** IDs whose blue signals have been auto-cleared by a visit. */
  clearedBlueSignals: ReadonlySet<string>;
  /** Filter token from the last click-to-filter badge click, or null. */
  navFilter: string | null;
  /** Clear the active nav filter. */
  clearNavFilter: () => void;
  /** Notification strategy settings. */
  settings: SprksSettings;
  /** Per-ticket Inbox read state. */
  inboxReadIds: ReadonlySet<string>;
  /** Mark a single Inbox ticket as read. */
  markInboxRead: (ticketId: string) => void;
  /** Mark a single Inbox ticket as unread. */
  markInboxUnread: (ticketId: string) => void;
  /** Reset every Inbox ticket to unread. */
  markAllInboxUnread: () => void;
  /** Starred item IDs — cross-section personal bookmarks. */
  starredIds: ReadonlySet<string>;
  /** Toggle star on an item (add if absent, remove if present). */
  toggleStar: (id: string) => void;
  /** Generic section-seen registry accessor — returns the seen-id set
      for a given signal key (e.g. "cockpit", "deals", "br-docs"). */
  getSeenIds: (key: string) => ReadonlySet<string>;
  /** Mark a single item in a section as seen/reviewed/dismissed.
      Decrements the sidebar badge count for that section. */
  markSectionSeen: (key: string, itemId: string) => void;
  /** Re-surface a single item in a section (undo mark-seen). */
  markSectionUnseen: (key: string, itemId: string) => void;
  /** Reset every seen item in a section back to unseen. */
  markAllSectionUnseen: (key: string) => void;
  /** Navigate to a different screen from within a child component.
      Used by Cockpit bank cards to jump to entity-level ledgers and by
      SettingsDrawer footer links to deep-link into a specific Settings
      sub-section via the third-arg payload. */
  navigate: (id: string, filter?: string, payload?: { settingsSection?: string }) => void;
  /** Monotonically increasing counter — bumped when the header "+ New"
      button is clicked. Screens watch this with useEffect to open their
      create form. */
  createIntent: number;
  /** Bump the create intent counter (called by Header). */
  fireCreateIntent: () => void;
  /** Pre-selected sub-section for the Settings page. Set when a drawer
      footer link routes to settings; cleared on any other navigation.
      Read by page.tsx and forwarded to <Settings initialSection={...}/>. */
  settingsInitialSection?: string;
  /** Current dark-mode flag. Exposed so screens (Account) can render a
      theme-aware control and stay in sync with the sidebar footer toggle.
      Derived from `themeMode` + `systemDark`. */
  dark: boolean;
  /** Cycle Light → Auto → Dark → Light. Wired to the Sidebar footer button. */
  toggleDark: () => void;
  /** Selected appearance mode. "auto" tracks the OS prefers-color-scheme;
      "light"/"dark" are explicit pins that survive system changes. */
  themeMode: "light" | "dark" | "auto";
  /** Direct setter for the appearance mode — used by Account's segmented
      control so each option is one click. */
  setThemeMode: (mode: "light" | "dark" | "auto") => void;
  /** Live OS preference (read from matchMedia). Lets the Account "Auto"
      chip show a small indicator dot for what the system resolves to. */
  systemDark: boolean;
  /** Open the SPRKS Knowledge Base modal. Pass an optional concept id
      to deep-link the reader straight to that entry — used by the
      Settings drawer chips to pivot from "configure this" to "what is
      this?" without losing context. */
  openKnowledgeBase: (conceptId?: string) => void;
  /** Open the Knowledge Base with the "Recent only" filter pre-armed. */
  openWhatsNew: () => void;
  /** Deep-link to a specific settings drawer + tab. Routes the user to
      the screen, then signals the Header to auto-open its drawer at
      the requested tab. Wired from Spotlight settings search and from
      the reverse-direction "Open this setting →" chip on KB concepts. */
  openSettings: (screen: string, tab?: string) => void;
  /** Open the keyboard-shortcut cheat-sheet modal. */
  openShortcuts: () => void;
  /** Open the global Cmd+K Spotlight palette. Surfaced so inline AI
      rails (Outreach / Inbox / Inquiry) can route their chat affordance
      directly to the canonical AI home — per the ai-surfaces-
      consolidation lock that Cmd+K Spotlight is the AI entry point. */
  openSpotlight: () => void;
};

type ChromeProps = {
  initialActive?: string;
  children?: (active: string, ctx: ChromeCtx) => ReactNode;
};

export function Chrome({ initialActive = "inbox", children }: ChromeProps) {
  /* Wire live contacts into the collisions utility module so its
     non-React helpers (getCompanyIdFor, getCompanyDisplayName,
     getContactName) read fresh data instead of the static seed. */
  const liveContacts = useContacts().contacts;
  /* Live shared production board — the sidebar "late" badge counts cards
     whose REAL due date has passed (store selector → cardSlack), not the
     wiped static seed array. Honest-late, brief item 4. */
  const prodStore = useProduction();
  const teamStore = useTeamOptional();
  const woStore = useWorkOrderStore();
  /* Live accounting badge counts — the Bank Ledger + Reconciliation badges read
     the SAME source those screens do (accounting_entries), so the counts match
     what's actually on screen. Counts are computed in the DB via the
     accounting_badge_counts() RPC and returned as a handful of integers —
     replacing the two full-table reads that shipped ~2400 rows to the browser
     just to count them (the staging fetch-timeout + console error). Empty books
     → 0 → badge hides. */
  const acctBadges = useAccountingBadgeCounts();
  /* Override-aware jewels catalog gate — flips true post-mount + re-renders on
     a catalog change so the findings critical-stock badge tracks operator edits.
     `jewelsVersion` (changes on every catalog write) keys the signalOverrides
     memo below; `ready` alone would freeze it on the first value. */
  const { ready: jewelsReady, version: jewelsVersion } = useJewelsCatalogs();
  useEffect(() => {
    setCollisionsContactsSource(liveContacts as ReadonlyArray<{ id: number; name?: string; companyId?: string; co?: string }>);
  }, [liveContacts]);
  const [active, setActive] = useState(initialActive);
  /* Deep-link + session restore: on load, open the screen from ?section=<navId>
     (e.g. a bookmark straight to the Production board at ?section=oj-prd); when
     there's no param, fall back to the last section this browser was on. Runs
     once after mount so SSR and the first client render both keep the default —
     no hydration drift. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("section");
    /* A scanned QR sticker is `?section=<br|oj>-equip&id=BR26-0001`. When both
       are present, queue the equipment record so the screen auto-selects it.
       The entity comes from the section the sticker baked in (derived from the
       asset's own record when the sticker was printed). */
    const equipIdFromUrl = params.get("id");
    if ((fromUrl === "br-equip" || fromUrl === "oj-equip") && equipIdFromUrl) {
      setPendingNav({
        kind: "equipment",
        id: equipIdFromUrl,
        entity: fromUrl === "br-equip" ? "br" : "oj",
      });
    }
    /* A scanned bag sticker is `?section=oj-prd&id=BAG-…` — queue the bag so
       the Production board opens its owning run's drawer on the Bags tab.
       Classification goes through THE shared scan resolver, so a phone-camera
       deep-link and a pasted/scanned payload can never drift apart. */
    if (fromUrl === "oj-prd" && equipIdFromUrl) {
      const hit = classifyScannedId(equipIdFromUrl);
      if (hit?.kind === "bag") setPendingNav({ kind: "bag", id: hit.id });
    }
    /* A settings deep-link is `?section=operations&tab=<setting>` (e.g. a
       bookmark straight to the contact tag catalogue at tab=desk-contacts).
       Queue the jump; the Settings hub consumes it and opens the matching
       panel via the same remap the in-app "Manage …" buttons use. */
    const tabFromUrl = params.get("tab");
    if (fromUrl === "operations" && tabFromUrl) {
      setPendingNav({ kind: "operations", tab: tabFromUrl });
    }
    let restored: string | null = fromUrl;
    if (!restored) {
      try {
        restored = window.localStorage.getItem("sprks.activeSection");
      } catch {}
    }
    if (restored === "history") {
      /* `history` is a legacy section id — the change log moved INTO
         Settings as the Activity tab (2026-06-21). Resolve a bookmarked or
         restored `?section=history` to the canonical operations route + the
         Activity tab, so Settings highlights in the sidebar and the dead
         id stops re-persisting itself into the URL/localStorage on every load. */
      setActive("operations");
      setPendingNav({ kind: "operations", tab: "history" });
    } else if (restored === "br-deals") {
      /* `br-deals` is the retired Deals section's id — the Trade board took its
         slot under SampleTradingCo (trade-board-consolidation, 2026-07-12). Resolve
         a bookmarked/restored br-deals to the canonical `sf-opps` BEFORE the
         company-scope guard runs, so the sidebar highlights Trade, the gear +
         New Inquiry stay wired (all keyed on the canonical id), and the dead id
         stops re-persisting. Without this, a restored br-deals session would
         lose its sidebar highlight + header controls and keep the dead id
         alive in the URL/localStorage. */
      setActive("sf-opps");
    } else if (restored) {
      setActive(restored);
    }
  }, []);
  /* Remember the section you're on. Whenever it changes, mirror it into the URL
     (?section=) and localStorage so a reload — a hard refresh OR a dev-server
     hot-reload — returns you here instead of resetting to Inbox. The ref skips
     the first run: initial hydration is owned by the restore effect above, and
     writing on mount would clobber the URL before that restore lands. */
  const sectionHydrated = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!sectionHydrated.current) {
      sectionHydrated.current = true;
      return;
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("section", active);
      window.history.replaceState(null, "", url);
      window.localStorage.setItem("sprks.activeSection", active);
    } catch {}
  }, [active]);
  /* Back-navigation trail. Each cross-screen navigation pushes the screen
     you LEFT (its route id + the nav filter that was active on it) so the
     far-left Back button can pop you to where you came from, with the
     filter restored. Bounded to the last 20 hops; in-memory only (resets
     on full page reload — acceptable for navigation, unlike the Undo
     journal which will persist briefly). A navigation triggered BY Back
     itself must not re-push — `suppressHistoryPush` guards that. */
  const [navHistory, setNavHistory] = useState<
    { id: string; filter: string | null }[]
  >([]);
  const suppressHistoryPush = useRef(false);
  /* Settings deep-link section. When a SettingsDrawer footer link calls
     onNavigate("settings", undefined, { settingsSection: "..." }), this
     state captures the requested sub-section so <Settings> can pre-select
     it on render. Reset to undefined when navigating away from settings. */
  const [settingsInitialSection, setSettingsInitialSection] = useState<string | undefined>(undefined);
  const [spotOpen, setSpotOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /* Knowledge Base modal — large centered floating panel. Opens via
     avatar popup or ⌘?. Keeps the app visible around its edges so the
     reader can see what they were working on behind the modal. */
  const [kbOpen, setKbOpen] = useState(false);
  /* Whether the Knowledge Base opens with the "Recent only" filter pre-
     armed. Set to true when the user picks "What's new" from the avatar
     popup; cleared when the modal closes or opens via any other entry
     point. */
  const [kbRecentOnly, setKbRecentOnly] = useState(false);
  /* Optional deep-link target — when a Settings drawer chip opens the
     Knowledge Base, it passes the concept id. The modal switches to the
     Concepts tab and scrolls to that entry on open. Cleared on close. */
  const [kbConceptId, setKbConceptId] = useState<string | undefined>(undefined);
  /* Pending settings deep-link — set by `openSettings(screen, tab?)`.
     Header.tsx watches it: when `active === pendingSettings.screen` it
     auto-opens the drawer and forwards the tab. The pending object is
     cleared by Header once consumed so it fires once per call. */
  const [pendingSettings, setPendingSettings] = useState<
    { screen: string; tab?: string } | null
  >(null);
  /* Keyboard-shortcut cheat-sheet overlay. Opens from the avatar popup. */
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [createIntent, setCreateIntent] = useState(0);
  /* Sidebar: always start expanded on server to avoid hydration mismatch.
     Client-side useEffect syncs from window.innerWidth. */
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  /* Phone nav drawer (< md) — the sidebar slid over content. Opened by
     the header hamburger and the bottom bar's "More" tab. */
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const fireCreateIntent = useCallback(() => setCreateIntent((n) => n + 1), []);
  /* Header left slot DOM element — screens portal their title/search into
     this via HeaderLeftSlotContext. Set by <Header/> via ref callback. */
  const [headerLeftEl, setHeaderLeftEl] = useState<HTMLElement | null>(null);
  /* Object-level navigation — ActivityTimeline etc. call navigate({kind,id}) to
     route AND queue an auto-open for the target. The target screen reads
     `pending` in a useEffect and opens its inquiry detail/drawer/selection. */
  const [pendingNav, setPendingNav] = useState<NavTarget | null>(null);
  const [dismissedDrafts, setDismissedDrafts] = useState<Set<string>>(
    () => new Set(),
  );
  /* Appearance: 3-state mode (Light · Auto · Dark). "Auto" follows the
     OS prefers-color-scheme live; Light/Dark pin a fixed theme.
     Priority: localStorage `sprks.themeMode` > legacy `sprks.darkMode`
     migration > "auto" default. Start with safe SSR values to avoid a
     hydration flash, then resolve client-side. */
  const [themeMode, setThemeModeState] = useState<"light" | "dark" | "auto">(
    "auto",
  );
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const storedMode = localStorage.getItem("sprks.themeMode");
    if (storedMode === "light" || storedMode === "dark" || storedMode === "auto") {
      setThemeModeState(storedMode);
    } else {
      /* Legacy migration: prior builds stored only `sprks.darkMode` as
         "true"/"false". Map "true" → dark pin, "false" → light pin; absence
         → auto. Then clean the legacy key so we don't keep migrating. */
      const legacy = localStorage.getItem("sprks.darkMode");
      if (legacy === "true") {
        setThemeModeState("dark");
        localStorage.setItem("sprks.themeMode", "dark");
      } else if (legacy === "false") {
        setThemeModeState("light");
        localStorage.setItem("sprks.themeMode", "light");
      }
      if (legacy !== null) localStorage.removeItem("sprks.darkMode");
    }
    /* Live-track OS changes — `systemDark` always reflects reality so the
       Account "Auto" chip's indicator dot stays current. */
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  /* Derived: the effective dark flag the rest of the app keys off.
     In Auto mode the OS preference wins; Light/Dark are explicit pins. */
  const dark = themeMode === "auto" ? systemDark : themeMode === "dark";

  /* Auto-collapse sidebar on narrow screens. Also sets initial value
     on mount (client-side only to avoid hydration mismatch). */
  useEffect(() => {
    if (typeof window === "undefined") return;
    setSidebarCollapsed(window.innerWidth < 1440);
    const handler = () => setSidebarCollapsed(window.innerWidth < 1440);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);

  /* Secret blue/red mode — activated by keyboard sequence [1,2,1,2].
     Mode switch sequence removed — always show all data. */
  const [clearedBlueSignals, setClearedBlueSignals] = useState<Set<string>>(
    () => new Set(),
  );
  const [navFilter, setNavFilter] = useState<string | null>(null);
  /* Live mirrors of the current screen + filter, so the navigation
     handlers (memoized with empty/narrow deps) can read the screen you're
     LEAVING without a stale closure when they push it onto navHistory.
     Writing a ref during render is safe here — it's an idempotent mirror. */
  const activeRef = useRef(active);
  activeRef.current = active;
  const navFilterRef = useRef(navFilter);
  navFilterRef.current = navFilter;

  /* Push the screen being left onto the Back trail. Skips when a Back/peek
     navigation is in flight (suppressHistoryPush) and when the target is
     the same screen (no-op nav shouldn't create a dead Back step). */
  const pushHistory = useCallback((nextId: string) => {
    if (suppressHistoryPush.current) return;
    const leaving = activeRef.current;
    if (leaving === nextId) return;
    setNavHistory((h) => {
      const next = [...h, { id: leaving, filter: navFilterRef.current }];
      return next.length > 20 ? next.slice(next.length - 20) : next;
    });
  }, []);

  /* Per-ticket Inbox read state. */
  const [inboxReadIds, setInboxReadIds] = useState<Set<string>>(
    () => new Set(),
  );

  /* Starred items — cross-section personal bookmarks. Persisted to localStorage.
     Initial state is always empty (matches SSR) — populated from localStorage
     in a post-mount effect to avoid hydration mismatches. Any UI that
     conditionally renders based on starredIds will only show the persisted
     state after the first client-only re-render. */
  const [starredIds, setStarredIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem("sprks-starred");
      if (raw) {
        const arr = JSON.parse(raw) as string[];
        if (Array.isArray(arr) && arr.length > 0) setStarredIds(new Set(arr));
      }
    } catch { /* ignore parse errors */ }
  }, []);

  /* One-time cleanup of the orphan key left behind by the retired
     global CopilotRail (ai-surfaces-consolidation Phase 1, 2026-05-26).
     The rail wrote `sprks.copilot-rail.collapsed.v2` per operator; with
     the rail gone the key serves nothing. A boot-time sentinel keeps
     this from running on every load. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const ls = window.localStorage;
      if (ls.getItem("sprks.cleanup.copilot-rail-orphan.done") === "1") return;
      ls.removeItem("sprks.copilot-rail.collapsed.v2");
      ls.setItem("sprks.cleanup.copilot-rail-orphan.done", "1");
    } catch { /* private mode / quota — no-op */ }
  }, []);

  const toggleStar = useCallback((id: string) => {
    setStarredIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      try {
        if (typeof window !== "undefined") {
          window.localStorage.setItem("sprks-starred", JSON.stringify([...next]));
        }
      } catch { /* quota */ }
      return next;
    });
  }, []);

  /* Generic section-seen registry — one Set<string> per signal key. */
  const [sectionSeenIds, setSectionSeenIds] = useState<
    Record<string, Set<string>>
  >({});

  /* Live deals from DeskStore — replaces the direct tickets.ts seed
     read removed in inquiry-deal collapse Round 5b. */
  const deskStore = useDeskStore();
  /* Company-scope route guard — DERIVED IN RENDER (not a passive effect) so a
     company board the operator isn't scoped to NEVER mounts, even for one paint,
     on a deep-link (?section=gd-docs / a legacy alias like br-d-s), a restored
     section, or command/object navigation. Recomputed every render, so a live
     operator switch (Acting-as) or scope edit takes effect immediately — no
     stale-open-board gap. navAllowedEntities(null) = unconstrained (admin) → no
     gate; companyOfSection returns null for module routes (Auctions/Production)
     + Desk/admin screens so those stay reachable. A blocked board resolves to
     the Desk overview (never gated). Mirrors the sidebar filter; server RLS is
     the real wall. The effect only keeps the PERSISTED active state (URL +
     localStorage + sidebar highlight) in lockstep with the guarded value. */
  const guardedActive = (() => {
    const allowed = navAllowedEntities(getCurrentUser());
    if (allowed === null) return active;
    const company = companyOfSection(active);
    return company && !allowed.includes(company) ? "sf-dash" : active;
  })();
  useEffect(() => {
    if (guardedActive !== active) setActive(guardedActive);
  }, [guardedActive, active]);
  const allDeals = deskStore.deals;
  /* Server-authoritative intake count so the badge stays accurate when the full
     `deals` set loads lazily (desk-only). Falls back to the in-memory count off
     Supabase / before the first fetch. Ife's function; visual is Ben's. */
  const intakeCountServer = useIntakeInquiryCount();
  const totalInboxTickets = useMemo(
    () => intakeCountServer ?? allDeals.filter((d) => d.stage === "intake").length,
    [intakeCountServer, allDeals],
  );

  /* Drafts count for the header ✦ N badge — reads from DeskStore
     (`channel === "ai" && !aiHandled`). See pendingDrafts.ts. */
  const draftsCount = usePendingDraftsCount();

  /* Notification strategy settings — seeded from localStorage ONCE (lazy
     initializer). Calling loadSettings() in the render body re-read + parsed
     the blob (and ran its migration) on EVERY Chrome render — hundreds of
     times a minute under realtime ticks (2026-07-07 perf audit). */
  const [initial] = useState(() => loadSettings());
  const [newItemWindowDays, setNewItemWindowDays] = useState<number>(
    initial.newItemWindowDays,
  );
  const [autoClear, setAutoClear] = useState<boolean>(initial.autoClear);
  const [allowMarkUnread, setAllowMarkUnread] = useState<boolean>(
    initial.allowMarkUnread,
  );
  const [readDelaySec, setReadDelaySec] = useState<number>(
    initial.readDelaySec,
  );
  const [rollupDots, setRollupDots] = useState<boolean>(initial.rollupDots);
  const [cockpitAggregation, setCockpitAggregation] = useState<boolean>(
    initial.cockpitAggregation,
  );

  /* ── SPRKS AI settings ── */
  const [pulseLine, setPulseLine] = useState<boolean>(initial.pulseLine);
  const [pulseChevron, setPulseChevron] = useState<boolean>(initial.pulseChevron);
  const [pulseAging, setPulseAging] = useState<boolean>(initial.pulseAging);
  const [pulseStock, setPulseStock] = useState<boolean>(initial.pulseStock);
  const [pulseDealBlockers, setPulseDealBlockers] = useState<boolean>(initial.pulseDealBlockers);
  const [draftCards, setDraftCards] = useState<boolean>(initial.draftCards);
  const [draftAutoDismiss, setDraftAutoDismiss] = useState<boolean>(initial.draftAutoDismiss);
  const [draftPauseOnHover, setDraftPauseOnHover] = useState<boolean>(initial.draftPauseOnHover);
  const [draftDismissSec, setDraftDismissSec] = useState<number>(initial.draftDismissSec);
  const [draftTriggers, setDraftTriggers] = useState<Record<string, DraftTriggerState>>(initial.draftTriggers);
  const [quietHours, setQuietHours] = useState<QuietHours>(initial.quietHours);
  const [aiBudget, setAiBudget] = useState<number>(initial.aiBudget);
  const [aiBudgetEnforcement, setAiBudgetEnforcement] = useState<"soft" | "hard">(initial.aiBudgetEnforcement);
  const [aiModel, setAiModel] = useState<string>(initial.aiModel);

  const setDraftTrigger = useCallback((key: string, v: DraftTriggerState) => {
    setDraftTriggers((prev) => ({ ...prev, [key]: v }));
  }, []);

  const setQuietHoursEnabled = useCallback((b: boolean) => {
    setQuietHours((prev) => ({ ...prev, enabled: b }));
  }, []);
  const setQuietHoursStart = useCallback((s: string) => {
    setQuietHours((prev) => ({ ...prev, start: s }));
  }, []);
  const setQuietHoursEnd = useCallback((s: string) => {
    setQuietHours((prev) => ({ ...prev, end: s }));
  }, []);

  /* Persist ALL settings to localStorage on every change. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const payload: PersistedSettings = {
      newItemWindowDays, autoClear, allowMarkUnread, readDelaySec, rollupDots, cockpitAggregation,
      pulseLine, pulseChevron, pulseAging, pulseStock, pulseDealBlockers,
      draftCards, draftAutoDismiss, draftPauseOnHover, draftDismissSec, draftTriggers,
      quietHours,
      aiBudget, aiBudgetEnforcement, aiModel,
    };
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    } catch { /* quota exceeded */ }
  }, [
    newItemWindowDays, autoClear, allowMarkUnread, readDelaySec, rollupDots, cockpitAggregation,
    pulseLine, pulseChevron, pulseAging, pulseStock, pulseDealBlockers,
    draftCards, draftAutoDismiss, draftPauseOnHover, draftDismissSec, draftTriggers,
    quietHours,
    aiBudget, aiBudgetEnforcement, aiModel,
  ]);

  /* Navigation handler. Auto-clears visit-mode blue signals on visit.
     Also records the visit for frecency ranking in the CommandBar.

     Accepts an optional 3rd-arg payload for non-filter side-channels.
     Currently used for `settingsSection` — when a SettingsDrawer footer
     link routes back to the full Settings page with a specific sub-section
     pre-selected. The Settings component reads this via its initialSection
     prop on the next render. */
  /* Object-level navigate — route to the parent screen AND queue an
     auto-open for the specific id. Primary callers: ActivityTimeline
     row → linked doc / WO / inquiry (2026-04-24 jobs-dissolution).
     Kind → route map (route id must match an `active === "..."` branch
     in app/page.tsx — a route typo here silently renders EntityFallback
     instead of the target screen):
       inquiry   → sf-pipe or inbox (based on where the id resolves)
       ticket    → sf-pipe (legacy alias)
       lead      → inbox   (legacy alias — captured-stage triage)
       doc       → br-docs (Documents opens the doc drawer; entity
                            switcher inside Documents re-routes)
       workorder → oj-prd  (Production page focuses the WO) */
  const navigateToTarget = useCallback((target: NavTarget) => {
    /* Per leads-primary-rename (2026-04-23): inquiry targets route to
       sf-pipe when the id resolves in the ticket seed (active-stage
       commercial thread) and to inbox when it doesn't (captured-stage
       triage, still sourced from the lead store during migration). The
       legacy `"ticket"` kind is an unconditional kanban alias; legacy
       `"lead"` still opens Inbox. New code should emit `"inquiry"`. */
    /* For `kind: "doc"` targets, look up the doc's entity so the deep-
       link lands on the right Documents screen. Lookup order:
         1. Caller-supplied entity hint (used by reconciliation close →
            ST deep-link, where the caller knows the entity from the
            run record).
         2. Seed documents list.
         3. Fallback "br" — Documents.tsx will still display the id
            correctly once the store hydrates. */
    let docEntity: "br" | "oj" | "gd" | undefined;
    if (target.kind === "doc") {
      if (target.entity) {
        docEntity = target.entity;
      } else {
        const seedHit = documentsData.find((d) => d.doc === target.id);
        docEntity = seedHit?.entity;
      }
    }
    const route =
      target.kind === "inquiry"
        ? (allDeals.some((d) => d.id === target.id) ? "sf-pipe" : "inbox")
      : target.kind === "ticket"    ? "sf-pipe"
      : target.kind === "lead"      ? "inbox"
      : target.kind === "conversation" ? "inbox"
      : target.kind === "doc"       ? `${docEntity ?? "br"}-docs`
      /* Equipment route comes from the asset's OWN entity (tile click) or the
         ?section= param (scanned sticker). Default oj-equip when absent. */
      : target.kind === "equipment" ? (target.entity === "br" ? "br-equip" : "oj-equip")
      : target.kind === "workorder" ? "oj-prd"
      : target.kind === "bag"       ? "oj-prd"
      : target.kind === "operations" ? "operations"
      : target.kind === "board-panel" ? target.screen
      : target.kind === "trade-match" ? "sf-opps"
      : target.kind === "screen" ? target.id
      : "inbox";
    pushHistory(route);
    setActive(route);
    setNavFilter(null);
    setPendingNav(target);
    /* allDeals is read above to route inquiry targets (sf-pipe vs inbox).
       Without it in the deps the callback captures the first-render deal
       snapshot, so an inquiry created/hydrated later resolves as "unknown"
       and misroutes to Inbox. Keep it live. */
  }, [pushHistory, allDeals]);
  const clearPendingNav = useCallback(() => setPendingNav(null), []);

  /* Detail-closer registry. The active screen registers a "close my open
     drill-in" callback when a detail (open inquiry, open card) is showing,
     and clears it on close/unmount. Back consults this FIRST: if a detail
     is open, Back closes it (returning to the list with filters intact)
     instead of leaving the screen. A version counter drives canGoBack so
     the Back button enables the moment a detail registers, even when the
     screen trail is empty (e.g. you opened an inquiry on the first screen
     of the session). */
  const detailCloserRef = useRef<(() => void) | null>(null);
  const [detailCloserVersion, setDetailCloserVersion] = useState(0);
  const registerDetailCloser = useCallback((fn: (() => void) | null) => {
    if (detailCloserRef.current === fn) return;
    detailCloserRef.current = fn;
    setDetailCloserVersion((v) => v + 1);
  }, []);

  /* The app root, handed to the live band so its entry/exit glide can transform
     the whole chrome as one composited layer (briefs/live-attention-band.md B4).
     The band is the ONLY writer of these inline styles and restores them the
     moment the glide settles — see useLiveBandMotion. */
  const sprksRootRef = useRef<HTMLDivElement | null>(null);

  const navigationContextValue = useMemo<NavigationContextValue>(
    () => ({ navigate: navigateToTarget, pending: pendingNav, clearPending: clearPendingNav, registerDetailCloser }),
    [navigateToTarget, pendingNav, clearPendingNav, registerDetailCloser],
  );

  /* Publish the navigator for code that sits ABOVE Chrome and therefore cannot
     read NavigationContext — today the Desk store, whose live-chat arrival
     notification must land the operator IN the thread when they click it.

     It is a WRAPPER, not the raw navigator, because this entry point is unique:
     it fires from outside the window, at a moment nobody chose. Whatever was on
     screen when the operator tabbed away is still there — Spotlight, the
     Knowledge Base, the shortcut sheet, the phone nav drawer — and every one of
     them is a fixed overlay that would sit on top of the thread we just routed
     to. The operator clicked a notification and would land looking at a search
     box. Clear the chrome's own overlays first, then navigate. In-screen detail
     drawers are left alone: the target screen opens its own. */
  const navigateFromNotification = useCallback(
    (target: NavTarget) => {
      setSpotOpen(false);
      setHelpOpen(false);
      setKbOpen(false);
      setKbConceptId(undefined);
      setKbRecentOnly(false);
      setShortcutsOpen(false);
      setMobileNavOpen(false);
      navigateToTarget(target);
    },
    [navigateToTarget],
  );
  useEffect(
    () => registerAppNavigator(navigateFromNotification),
    [navigateFromNotification],
  );

  const handleNavigate = useCallback(
    (id: string, filter?: string, payload?: { settingsSection?: string }) => {
      pushHistory(id);
      setActive(id);
      setNavFilter(filter ?? null);
      /* A route-level navigate (sidebar click etc.) clears any stale
         pending object-level target. */
      setPendingNav(null);
      /* Settings 2 migration: the old deep-link-to-settings logic is preserved
         for backward compat (drawer footer links may still reference it).
         settingsInitialSection is kept but largely unused — the new architecture
         uses Configure tabs on dashboards instead of a central Settings page. */
      if (id === "settings") {
        setSettingsInitialSection(payload?.settingsSection);
      } else {
        setSettingsInitialSection(undefined);
      }
      recordVisit(id);
      if (!autoClear) return;
      const signals = findSignalsById(id);
      const hasVisitClearable = signals.some((s) => {
        if (s.tone !== "blue") return false;
        const mode = s.clearMode ?? (s.createdAt ? "age" : "visit");
        return mode === "visit";
      });
      if (hasVisitClearable) {
        setClearedBlueSignals((prev) => {
          if (prev.has(id)) return prev;
          const next = new Set(prev);
          next.add(id);
          return next;
        });
      }
    },
    [autoClear, pushHistory],
  );

  /* Whether the Back button has anywhere to go — either an open detail to
     close OR a previous screen on the trail. detailCloserVersion is read
     so this recomputes when a detail registers/clears. */
  const canGoBack = navHistory.length > 0 || detailCloserRef.current !== null;
  void detailCloserVersion;

  /* Far-left Back — two-layer:
       1. If the active screen has an open detail (registered a closer),
          close THAT first (return to the list, filters intact) and stop.
       2. Otherwise pop the screen trail and return to where you came from,
          restoring that screen's filter.
     Guarded by suppressHistoryPush so a pop doesn't itself push a new
     entry; the ref resets next tick (after the navigation's renders flush)
     so re-entrant nav during this call still sees the suppression. */
  const goBack = useCallback(() => {
    if (detailCloserRef.current) {
      const close = detailCloserRef.current;
      close();
      return;
    }
    setNavHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1];
      suppressHistoryPush.current = true;
      setActive(prev.id);
      setNavFilter(prev.filter);
      setPendingNav(null);
      recordVisit(prev.id);
      setSettingsInitialSection(undefined);
      setTimeout(() => {
        suppressHistoryPush.current = false;
      }, 0);
      return h.slice(0, -1);
    });
  }, []);

  /* Mark a signal as unread. Inbox resets readIds; generic sections reset
     their entire seen set. Unknown ids fall back to clearedBlueSignals. */
  const markUnread = useCallback((id: string) => {
    if (id === "inbox") {
      setInboxReadIds(new Set());
      return;
    }
    /* If there's a seen-set for this id, resurface everything. */
    setSectionSeenIds((prev) => {
      if (prev[id] && prev[id].size > 0) {
        return { ...prev, [id]: new Set() };
      }
      return prev;
    });
    setClearedBlueSignals((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const markInboxRead = useCallback((ticketId: string) => {
    setInboxReadIds((prev) => {
      if (prev.has(ticketId)) return prev;
      const next = new Set(prev);
      next.add(ticketId);
      return next;
    });
  }, []);

  const markInboxUnread = useCallback((ticketId: string) => {
    setInboxReadIds((prev) => {
      if (!prev.has(ticketId)) return prev;
      const next = new Set(prev);
      next.delete(ticketId);
      return next;
    });
  }, []);

  const markAllInboxUnread = useCallback(() => {
    setInboxReadIds(new Set());
  }, []);

  /* Generic section-seen helpers. */
  const getSeenIds = useCallback(
    (key: string): ReadonlySet<string> =>
      sectionSeenIds[key] ?? EMPTY_SET,
    [sectionSeenIds],
  );

  const markSectionSeen = useCallback((key: string, itemId: string) => {
    setSectionSeenIds((prev) => {
      const current = prev[key] ?? new Set<string>();
      if (current.has(itemId)) return prev;
      const next = new Set(current);
      next.add(itemId);
      return { ...prev, [key]: next };
    });
  }, []);

  const markSectionUnseen = useCallback((key: string, itemId: string) => {
    setSectionSeenIds((prev) => {
      const current = prev[key];
      if (!current?.has(itemId)) return prev;
      const next = new Set(current);
      next.delete(itemId);
      return { ...prev, [key]: next };
    });
  }, []);

  const markAllSectionUnseen = useCallback((key: string) => {
    setSectionSeenIds((prev) => {
      if (!prev[key] || prev[key].size === 0) return prev;
      return { ...prev, [key]: new Set() };
    });
  }, []);

  const clearNavFilter = useCallback(() => {
    setNavFilter(null);
  }, []);

  /* Draft card dismiss handler — persists for the session. */
  const handleDismissDraft = useCallback((id: string) => {
    setDismissedDrafts((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  /* ⌘K (command bar) and ⌘? (Knowledge Base) keyboard shortcuts.
     ⌘K toggles Spotlight in default mode. ⌘? toggles the SPRKS
     Knowledge Base modal (replacing the old Spotlight help-mode, which
     remains reachable via Spotlight's internal tabs for legacy flows).

     Bug fix 2026-05-27 (closed parked 2026-05-19 "first-load misses"):
     two reliability tweaks here:
       1. useLayoutEffect (not useEffect) — attaches the handler during
          the commit phase, BEFORE the browser paints. Operators who hit
          ⌘K the instant the chrome appears stop racing the React
          effects queue.
       2. capture: true on addEventListener — runs in the capture
          phase, so a deep element that stops propagation on keydown
          (autofocused inputs, third-party modals, autocomplete
          popovers) can no longer swallow ⌘K before the global
          handler sees it.
     Net effect: ⌘K opens on the FIRST press from any first-load /
     focus state. Cmd+K is now load-bearing on 30+ sections after the
     2026-05-26 chrome-rail retirement, so this matters more than
     before. */
  useLayoutEffect(() => {
    const handler = (e: KeyboardEvent) => {
      /* Skip when typing in inputs. */
      const tag = (e.target as HTMLElement)?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        /* Exception: ⌘K should work even from inputs */
        if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          setHelpOpen(false);
          setSpotOpen((p) => !p);
        }
        return;
      }

      /* ⌘K — toggle command bar in default mode. */
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setHelpOpen(false);
        setSpotOpen((p) => !p);
        return;
      }

      /* ⌘? (Cmd+Shift+/) — toggle the SPRKS Knowledge Base modal. */
      if (e.key === "/" && (e.metaKey || e.ctrlKey) && e.shiftKey) {
        e.preventDefault();
        setKbRecentOnly(false);
        setKbOpen((p) => !p);
        return;
      }

      /* ⌘F — focus the active page's HeaderSearch input. Falls back to
         the browser's native Find dialog if no search bar is on screen.
         The first matching `[data-header-search] input` wins — sections
         only render one search bar in the header portal at a time. */
      if (e.key === "f" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
        const node = document.querySelector(
          "[data-header-search] input",
        ) as HTMLInputElement | null;
        if (node) {
          e.preventDefault();
          node.focus();
          node.select();
        }
        return;
      }

      /* ⌘[ — go back to the previous screen (matches browser/Finder
         convention). No-op when the Back trail is empty. */
      if (e.key === "[" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        goBack();
        return;
      }
    };
    document.addEventListener("keydown", handler, { capture: true });
    return () => document.removeEventListener("keydown", handler, { capture: true });
  }, [goBack]);

  /* Team unread — the sidebar Team badge count, from the live team store
     (mounted app-wide above Chrome). Null when the provider isn't present. */
  const teamUnread = teamStore?.totalUnread() ?? 0;

  /* Signal overrides — live counts for every section, computed from the
     actual data files. For sections with a seen set, the displayed count
     subtracts the seen-set size. `hide: true` removes the badge entirely
     when the effective count reaches 0 (so the sidebar stops nagging). */
  const signalOverrides: SignalOverrides = useMemo(() => {
    const seenSize = (key: string) => sectionSeenIds[key]?.size ?? 0;
    const overrideOrHide = (n: number) =>
      n > 0 ? { count: n } : { hide: true };

    const inboxUnread = Math.max(0, totalInboxTickets - inboxReadIds.size);

    return {
      inbox: inboxUnread > 0 ? { count: inboxUnread } : { hide: true },
      [SIGNAL_KEYS.team]: teamUnread > 0 ? { count: teamUnread } : { hide: true },
      [SIGNAL_KEYS.cockpitAlerts]: overrideOrHide(
        countCockpitAlerts() - seenSize(SIGNAL_KEYS.cockpitAlerts),
      ),
      [SIGNAL_KEYS.dealsStuck]: overrideOrHide(
        countStuckDeals(allDeals) - seenSize(SIGNAL_KEYS.dealsStuck),
      ),
      [SIGNAL_KEYS.sfOpportunities]: overrideOrHide(
        countPendingOpportunities() - seenSize(SIGNAL_KEYS.sfOpportunities),
      ),
      /* appointmentsToday unwired — the Appointments row parked 2026-07-08
         (an override must target a live nav id); re-wire when it returns. */
      [SIGNAL_KEYS.brOrdersOverdue]: overrideOrHide(
        countOverdueForEntity("br") - seenSize(SIGNAL_KEYS.brOrdersOverdue),
      ),
      [SIGNAL_KEYS.ojOrdersKyc]: overrideOrHide(
        countKycForEntity("oj") - seenSize(SIGNAL_KEYS.ojOrdersKyc),
      ),
      /* GD Documents badge retired with GD's sidebar group (2026-07-02, parked);
         the gdOrdersPendingShip seen-set key stays for its deep-linked screen. */
      [SIGNAL_KEYS.ojFindingsCritical]: overrideOrHide(
        countCriticalFindings(jewelsReady) - seenSize(SIGNAL_KEYS.ojFindingsCritical),
      ),
      [SIGNAL_KEYS.ojProductionLate]: overrideOrHide(
        prodStore.lateWorkOrders().length - seenSize(SIGNAL_KEYS.ojProductionLate),
      ),
      /* BR > Stock > Natural — merged leaf (the old br-d-s / br-d-p leaves
         collapsed into it in the 2026-05-26 restructure). The Singles and
         Parcels screens still mark items seen under their own legacy keys,
         so aggregate both (clamped) here — per-screen "mark seen" then still
         decrements this combined badge. */
      [SIGNAL_KEYS.brNatural]: overrideOrHide(
        Math.max(0, countNewStones() - seenSize(SIGNAL_KEYS.singlesNew)) +
          Math.max(0, countNewParcels() - seenSize(SIGNAL_KEYS.parcelsNew)),
      ),
      /* Books rollup — ONE amber dot per entity on the collapsed "Books" leaf
         (2026-07-02). reconQueue is ALREADY the full attention universe
         (unmatched of every type + all exceptions — it CONTAINS the unmatched
         bank txns), so the badge is reconQueue alone, seen-adjusted; adding
         unmatchedBank on top would double-count every unmatched bank line
         (review-gate catch). Bank "mark seen" decrements via the bank seen-set;
         the recon seen-set is subtracted too for symmetry (no writer today —
         the recon queue clears by actually reconciling, same as its old
         standalone badge). GD is parked (no books leaf) so its ledgers carry
         no badge; the seen-sets still track for its deep-linked screens. */
      [SIGNAL_KEYS.brBooks]: overrideOrHide(
        acctBadges.reconQueue("br") -
          seenSize(SIGNAL_KEYS.brBankUnmatched) -
          seenSize(SIGNAL_KEYS.brReconPending),
      ),
      [SIGNAL_KEYS.ojBooks]: overrideOrHide(
        acctBadges.reconQueue("oj") -
          seenSize(SIGNAL_KEYS.ojBankUnmatched) -
          seenSize(SIGNAL_KEYS.ojReconPending),
      ),
      /* BR > Stock > Gems — gems out at a lab for certification (amber). */
      [SIGNAL_KEYS.brGems]: overrideOrHide(
        countAtLabGems("br") - seenSize(SIGNAL_KEYS.brGems),
      ),
      /* Work Orders — real overdue (BR) + retail ready-for-pickup (GD).
         Read from the live store so the count matches the bell + dashboard;
         frozen seed WOs are excluded, so BR overdue is empty until a real
         WO runs late. */
      [SIGNAL_KEYS.brWoOverdue]: overrideOrHide(
        woStore.overdueWorkOrders("br").length - seenSize(SIGNAL_KEYS.brWoOverdue),
      ),
      /* GD Work-Orders "ready for pickup" badge retired with GD's sidebar group
         (2026-07-02, parked); the gdWoReady seen-set key stays for its
         deep-linked screen. */
      /* OJ > Auctions — lots in their final "ending" window. */
      [SIGNAL_KEYS.ojAuctionsEnding]: overrideOrHide(
        countEndingAuctions() - seenSize(SIGNAL_KEYS.ojAuctionsEnding),
      ),
      /* OJ > Sites > Hartenstein — failed Shopify webhook deliveries. */
      [SIGNAL_KEYS.ojSiteHdWebhooks]: overrideOrHide(
        countFailedWebhooks("HD") - seenSize(SIGNAL_KEYS.ojSiteHdWebhooks),
      ),
    };
  }, [totalInboxTickets, inboxReadIds, sectionSeenIds, prodStore, woStore, acctBadges, jewelsVersion, teamUnread]);

  const settings: SprksSettings = {
    newItemWindowDays, setNewItemWindowDays,
    autoClear, setAutoClear,
    allowMarkUnread, setAllowMarkUnread,
    readDelaySec, setReadDelaySec,
    rollupDots, setRollupDots,
    cockpitAggregation, setCockpitAggregation,
    pulseLine, setPulseLine,
    pulseChevron, setPulseChevron,
    pulseAging, setPulseAging,
    pulseStock, setPulseStock,
    pulseDealBlockers, setPulseDealBlockers,
    draftCards, setDraftCards,
    draftAutoDismiss, setDraftAutoDismiss,
    draftPauseOnHover, setDraftPauseOnHover,
    draftDismissSec, setDraftDismissSec,
    draftTriggers, setDraftTrigger,
    quietHours,
    setQuietHoursEnabled, setQuietHoursStart, setQuietHoursEnd,
    aiBudget, setAiBudget,
    aiBudgetEnforcement, setAiBudgetEnforcement,
    aiModel, setAiModel,
  };

  const setThemeMode = useCallback((mode: "light" | "dark" | "auto") => {
    setThemeModeState(mode);
    if (typeof window !== "undefined") {
      localStorage.setItem("sprks.themeMode", mode);
    }
  }, []);

  /* Sidebar footer button — single icon, cycles Light → Auto → Dark → Light. */
  const toggleDark = useCallback(() => {
    setThemeModeState((prev) => {
      const next = prev === "light" ? "auto" : prev === "auto" ? "dark" : "light";
      if (typeof window !== "undefined") {
        localStorage.setItem("sprks.themeMode", next);
      }
      return next;
    });
  }, []);

  const ctx: ChromeCtx = {
    markUnread,
    clearedBlueSignals,
    navFilter,
    clearNavFilter,
    settings,
    inboxReadIds,
    markInboxRead,
    markInboxUnread,
    markAllInboxUnread,
    starredIds,
    toggleStar,
    getSeenIds,
    markSectionSeen,
    markSectionUnseen,
    markAllSectionUnseen,
    navigate: handleNavigate,
    createIntent,
    fireCreateIntent,
    settingsInitialSection,
    dark,
    toggleDark,
    themeMode,
    setThemeMode,
    systemDark,
    openKnowledgeBase: (conceptId?: string) => {
      setKbConceptId(conceptId);
      setKbRecentOnly(false);
      setKbOpen(true);
    },
    openWhatsNew: () => { setKbConceptId(undefined); setKbRecentOnly(true); setKbOpen(true); },
    openShortcuts: () => setShortcutsOpen(true),
    openSpotlight: () => { setHelpOpen(false); setSpotOpen(true); },
    openSettings: (screen: string, tab?: string) => {
      /* Close the KB modal so the user lands on the screen + drawer
         instead of staying on the read surface. */
      setKbOpen(false);
      setKbConceptId(undefined);
      handleNavigate(screen);
      setPendingSettings({ screen, tab });
    },
  };

  /* Shared Sidebar props — the desktop rail and the phone drawer render
     the SAME <Sidebar> from these, so the nav tree / badges / footer never
     drift between the two. Per-instance props (onNavigate, collapsed,
     onToggleCollapsed) are supplied at each call site below. */
  const sidebarShared = {
    active,
    dark,
    onToggleDark: toggleDark,
    themeMode,
    systemDark,
    clearedBlueSignals,
    newItemWindowDays,
    rollupDotsEnabled: rollupDots,
    cockpitAggregationEnabled: cockpitAggregation,
    signalOverrides,
    onOpenKnowledgeBase: () => { setKbConceptId(undefined); setKbRecentOnly(false); setKbOpen(true); },
    onOpenWhatsNew: () => { setKbConceptId(undefined); setKbRecentOnly(true); setKbOpen(true); },
    onOpenShortcuts: () => setShortcutsOpen(true),
    onOpenAccount: () => handleNavigate("sf-account"),
  };

  return (
    <ToastProvider>
      {/* App-global, render-nothing: non-blocking over-credit-limit warning
          on SALE commits from any flow (sits inside Toast + DeskStore +
          DraftDocument providers). */}
      <CreditLimitWatcher />
      <LocaleProvider>
      <TooltipsProvider>
      <SidebarVisibilityProvider>
      <UndoProvider>
      <FeedbackProvider activeScreen={active} onNavigateToScreen={setActive}>
      <NavigationContext.Provider value={navigationContextValue}>
      <SprksSettingsContext.Provider value={settings}>
      <div
        ref={sprksRootRef}
        suppressHydrationWarning
        /* A COLUMN since 2026-08-02: the AI incident strip is the first layout
           row across the full app width, and the old sidebar | main row moved
           into the wrapper below it. */
        className={"sprks-root flex flex-col h-screen " + (dark ? "dark" : "")}
        style={{ fontFamily: "'Inter',-apple-system,sans-serif", fontSize: "13px" }}
      >
        <style>{`
.hide-sb::-webkit-scrollbar{display:none}
.sprks-root{--row-b:#f3f4f6;--row-b2:#e5e7eb;--split-b:#dbeafe;background:#f3f4f6;color:#111827}
.sprks-root.dark{--row-b:#1f2937;--row-b2:#374151;--split-b:#1e3a8a;background:#0a0f1a;color:#f9fafb}
`}</style>

        {/* The LIVE BAND — the FIRST row of the app whenever a real person is
            waiting on a line right now (briefs/live-attention-band.md, Option A
            locked). Above every drawer at z-250, on every layout, and rendering
            literally nothing when the queue is empty. It receives the root so
            its 520ms entry can glide the whole chrome down as one layer. */}
        <LiveBand rootRef={sprksRootRef} />

        {/* In-app dialogs (confirm / prompt / alert) live INSIDE .sprks-root so
            the dark-mode variable-flip actually reaches them — as a sibling
            above the root they rendered light-only in dark mode (2026-07-09). */}
        <DialogHost />

        {/* First-run language prompt — asks a new operator which languages they
            read on first use. INSIDE .sprks-root (like DialogHost above) so the
            dark-mode variable-flip reaches it; renders null once they've chosen. */}
        <FirstRunLanguages />

        {/* AI incident strip — mounted ONCE for the whole app, spanning over
            the sidebar as the first layout row. Renders nothing while AI is
            healthy; when it isn't, every screen carries the alarm and the whole
            strip clicks through to System status. Replaces the per-screen
            health banner that only Cockpit and the inbox ever had.
            Navigation goes through navigateToTarget's `operations` kind — the
            SAME pendingNav shape the ?section=operations&tab=… deep-link queues
            — because the Settings hub consumes pendingNav; the pendingSettings
            channel only feeds the per-module drawers and leaves the hub on its
            last-visited panel (seen live 2026-08-02). */}
        <AiHealthStrip onOpen={() => navigateToTarget({ kind: "operations", tab: "system-status" })} />

        {/* The app row — sidebar | main. `min-h-0` so the strip above can take
            its 32px out of the column without this row overflowing the screen. */}
        <div className="flex flex-1 min-h-0 overflow-hidden">

          {/* Desktop rail — a permanent column at md+. `hidden md:contents`
              makes the wrapper vanish from layout at md+ (Sidebar stays the
              direct flex child, so desktop is unchanged) and hides it entirely
              on a phone, where the drawer + bottom bar carry navigation. */}
          <div className="hidden md:contents">
            <Sidebar
              {...sidebarShared}
              onNavigate={handleNavigate}
              collapsed={sidebarCollapsed}
              onToggleCollapsed={() => setSidebarCollapsed((p) => !p)}
            />
          </div>

          {/* Phone nav — the same Sidebar slid over content behind a scrim.
              Navigating (or tapping the scrim / Esc) closes it. */}
          <MobileNavDrawer open={mobileNavOpen} onClose={() => setMobileNavOpen(false)}>
            <Sidebar
              {...sidebarShared}
              onNavigate={(id, filter, payload) => {
                handleNavigate(id, filter, payload);
                setMobileNavOpen(false);
              }}
              collapsed={false}
              onToggleCollapsed={() => setMobileNavOpen(false)}
            />
          </MobileNavDrawer>

          {/* MAIN */}
          <div className="flex-1 flex flex-col overflow-hidden">
            <HeaderLeftSlotContext.Provider value={headerLeftEl}>
              <Header
                active={active}
                onNavigate={handleNavigate}
                onOpenConversation={(id: string, messageId?: string) =>
                  navigateToTarget({ kind: "conversation", id, messageId })
                }
                onBack={goBack}
                canGoBack={canGoBack}
                onOpenSpotlight={() => setSpotOpen(true)}
                onNewAction={fireCreateIntent}
                draftsCount={draftsCount}
                onLeftSlotMount={setHeaderLeftEl}
                onOpenKb={(conceptId: string) => {
                  setKbConceptId(conceptId);
                  setKbRecentOnly(false);
                  setKbOpen(true);
                }}
                pendingSettings={pendingSettings}
                onPendingSettingsConsumed={() => setPendingSettings(null)}
                onOpenMobileNav={() => setMobileNavOpen(true)}
              />
              <div className="flex-1 overflow-hidden flex flex-col">
                {children?.(guardedActive, ctx) ?? <MainPlaceholder active={guardedActive} />}
              </div>
            </HeaderLeftSlotContext.Provider>
            {/* Phone tab bar (< md) — sits below content as a real layout row,
                so content shrinks above it rather than being covered. */}
            <MobileBottomNav
              active={guardedActive}
              onNavigate={handleNavigate}
              onOpenMore={() => setMobileNavOpen(true)}
              isReachable={(id) => {
                const allowed = navAllowedEntities(getCurrentUser());
                if (allowed === null) return true;
                const company = companyOfSection(id);
                return !company || allowed.includes(company);
              }}
            />
          </div>
        </div>

        {/* AI surfaces — Spotlight (with Help mode via ⌘?) + draft cards.
            v4 Phase 4: HelpOverlay is gone; Spotlight picks mode from
            helpOpen. Closing Spotlight also resets helpOpen so the next
            ⌘K opens in default mode. */}
        <Spotlight
          open={spotOpen}
          onClose={() => { setSpotOpen(false); setHelpOpen(false); }}
          active={active}
          onNavigate={(id, filter) => { handleNavigate(id, filter); setSpotOpen(false); setHelpOpen(false); }}
          onCreateIntent={fireCreateIntent}
          onOpenSettings={(screen, tab) => {
            handleNavigate(screen);
            setPendingSettings({ screen, tab });
            setSpotOpen(false);
            setHelpOpen(false);
          }}
          mode={helpOpen ? "help" : "default"}
        />
        {draftCards && (
          <DraftCard
            active={active}
            dismissed={dismissedDrafts}
            onDismiss={handleDismissDraft}
            onNavigate={handleNavigate}
            dismissMs={draftDismissSec * 1000}
            pauseOnHover={draftPauseOnHover}
            autoDismiss={draftAutoDismiss}
            triggers={draftTriggers}
            quietHours={quietHours}
          />
        )}

        {/* Incoming-call card (voice channel Stage 1) — rings at the shell when
            a call arrives; shows caller + dialed brand line + open inquiries and
            logs the call. The DIDWW line IS wired (worker /api/call-events →
            voice:ring broadcast, deployed); the test-call launcher lives in
            Settings → Phone & Voice, not here. Renders nothing when idle. */}
        <CallerPop />
        {/* The docked LIVE OUTBOUND call card (Lane B call-back) — bottom-right,
            chrome-level so it survives section switches while Ben keeps working.
            Renders nothing when there's no outgoing call. */}
        <OutgoingCallPill />
        {/* Bridges a real DIDWW call (worker broadcast) to the ring card above —
            pops only for the line's responsible operator (within their working
            hours), else an eligible available teammate. Renders nothing. */}
        <LiveCallRing />

        {/* SPRKS Knowledge Base — large centered modal. Avatar popup
            and ⌘? open it; Esc or backdrop click closes. Keeps app
            context visible around the edges. */}
        <KnowledgeBaseModal
          open={kbOpen}
          onClose={() => { setKbOpen(false); setKbConceptId(undefined); }}
          onNavigate={(id) => { handleNavigate(id); setKbOpen(false); setKbConceptId(undefined); }}
          /* Pass the active nav id so the Knowledge Base can render an
             "on this screen" hero when a matching screenTip exists. */
          currentScreen={active}
          /* Pre-arm the Recent-only filter when opened via "What's new". */
          initialRecentOnly={kbRecentOnly}
          /* Deep-link to a specific concept id when opened via a
             Settings drawer chip. */
          initialConceptId={kbConceptId}
          /* Reverse-direction chip on concepts: "Open this setting →"
             closes the modal, navigates to the screen, opens the
             drawer at the target tab. */
          onOpenSettings={(screen, tab) => {
            setKbOpen(false);
            setKbConceptId(undefined);
            handleNavigate(screen);
            setPendingSettings({ screen, tab });
          }}
          /* Board-panel chip on a concept (§3a): close + navigate to the
             board AND auto-open the relocated panel overlay (the board reads
             nav.pending). */
          onOpenBoardPanel={(screen, panel) => {
            setKbOpen(false);
            setKbConceptId(undefined);
            navigateToTarget({ kind: "board-panel", screen, panel });
          }}
        />

        {/* Keyboard shortcut cheat-sheet — small overlay. Opens from the
            avatar popup's "Keyboard shortcuts" row. Esc or backdrop close. */}
        <ShortcutsModal
          open={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
        />

        {/* Feedback pin tool — overlay (pin mode), popover (composer),
            drawer (queue), markers (on-screen dots). All render only when
            their state is active. They live inside FeedbackProvider so
            they share state with FeedbackButton in the Header. */}
        <FeedbackOverlay />
        <FeedbackPopover />
        <FeedbackDrawer />
        <FeedbackMarkers activeScreen={active} />
      </div>
      </SprksSettingsContext.Provider>
      </NavigationContext.Provider>
      </FeedbackProvider>
      </UndoProvider>
      </SidebarVisibilityProvider>
      </TooltipsProvider>
      </LocaleProvider>
    </ToastProvider>
  );
}

function MainPlaceholder({ active }: { active: string }) {
  return (
    <div className="flex-1 flex items-center justify-center">
      <div className="text-center">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Active screen
        </div>
        <div className="text-[15px] font-semibold text-gray-700 tabular-nums">{active}</div>
        <div className="text-[11px] text-gray-400 mt-4 max-w-xs">
          Screen not yet extracted from the prototype.
          <br />
          Chrome layout shell is live — Sidebar, Header, and AI Panel are working.
        </div>
      </div>
    </div>
  );
}
