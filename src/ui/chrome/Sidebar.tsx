"use client";

import { useState, type ReactNode } from "react";
import { icons } from "@/ui/Icons";
import {
  standaloneNav,
  deskNav,
  entityNav,
  rollupFromChildren,
  rollupFromKids,
  rollupFromDesk,
  pickTopSignal,
  visibleChildrenForScope,
  isTopSectionVisible,
  type EntityNavChild,
  type EntityNavGroup,
  type NavSignal,
  type SignalOverrides,
} from "@/ui/chrome/nav";
import { NavItem, NavBadge } from "@/ui/chrome/NavItem";
import { NavIcon } from "@/ui/NavIcon";
import { UserProfileIntakeBadge } from "@/ui/chrome/UserProfileIntakeBadge";
import { useSidebarVisibility } from "@/ui/chrome/SidebarVisibilityProvider";
import { useToast } from "@/ui/Toast";
import { getCurrentUser, navAllowedEntities } from "@/data/users";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import { useAuth as useSupabaseAuth } from "@/lib/supabase/auth";
import { useOfficialMode } from "@/lib/mode/useOfficialMode";
import { BOOKS_ACTIVE_ALIASES } from "@/ui/accounting/booksRegistry";

/* Active-highlight aliases: a section reachable by an id that no longer has
   its own sidebar row must still light up the row that now hosts it.
   - oj-fnd → oj-mnt: Findings merged into Mountings (2026-06-26), still
     reached by its old id (Spotlight, DraftCard, OrderItemDrawer, badge).
   - the per-ledger accounting ids → br-books / oj-books (2026-07-02): DERIVED
     from the Books registry, so a tab added there aliases here automatically.
     Equipment (br-equip / oj-equip) is NOT aliased — it kept its own row.
   Module-level: static data, never rebuilt per render. */
const ACTIVE_ID_ALIASES: Readonly<Record<string, string>> = {
  "oj-fnd": "oj-mnt",
  ...BOOKS_ACTIVE_ALIASES,
};

/* Dual-book mode dot beside the wordmark: blue on the official (default) book,
   red when a super-admin has flipped to the unofficial (red) view — so the
   otherwise-silent mode is always visible at a glance. Reads useOfficialMode(),
   which is capability-gated, so it stays blue for anyone who can't be in red. */
function OfficialModeDot() {
  const official = useOfficialMode();
  return (
    <span
      className={`inline-block w-2 h-2 rounded-full self-center ml-1.5 ${
        official ? "bg-accent" : "bg-red-500"
      }`}
      title={official ? "Official (blue) book" : "RED mode — unofficial (full) view"}
      aria-label={official ? "Official mode" : "Red mode (unofficial)"}
    />
  );
}

/* ═══ Sidebar — 196px left nav ═══ */
/* Extracted from archive/sprks-board-v0.57.jsx lines 3216-3278.
   Internal state for expand/collapse owned here. Narrowed 212→196 on
   2026-06-10 by rebalancing spacing (px-2 sections, px-2.5 rows, gap-2,
   indent ladder 10+12/level) — the old tokens left zero slack, so a pure
   width trim clipped the longest labels. Badges/chips untouched. */

type SidebarProps = {
  active: string;
  /** Navigate to a section. Optional `filter` is passed when the user
      clicks a signal badge that carries a filter token — the target
      screen can read it from Chrome's navFilter context. The optional
      third-arg `payload` carries per-target side-channel data — currently
      used by SettingsDrawer footer links to deep-link into Settings with
      a specific sub-section pre-selected (not used by Sidebar itself,
      but the type matches Chrome.handleNavigate so Sidebar can pass it
      through if needed). */
  onNavigate: (
    id: string,
    filter?: string,
    payload?: { settingsSection?: string },
  ) => void;
  dark?: boolean;
  onToggleDark?: () => void;
  /** Current appearance mode. Drives which icon the footer button shows
      and what the tooltip says next click will do. */
  themeMode?: "light" | "dark" | "auto";
  /** Live OS preference, used to caption the Auto state's effective theme. */
  systemDark?: boolean;
  /** IDs whose blue (new/unread) signals have been auto-cleared by a visit.
      Sidebar hides signals for these IDs and excludes them from rollups. */
  clearedBlueSignals?: ReadonlySet<string>;
  /** Configurable new-item visibility window (in days). Blue signals with
      a `createdAt` older than this are hidden automatically. */
  newItemWindowDays?: number;
  /** When false, rollup dots on collapsed entity/group headers are
      suppressed (user preference in Settings → Notifications → Display). */
  rollupDotsEnabled?: boolean;
  /** When false, the Cockpit badge is hidden entirely. Cross-cutting
      alerts are still visible inside the Cockpit screen; they just don't
      decorate the sidebar row. */
  cockpitAggregationEnabled?: boolean;
  /** Per-nav-id signal overrides — replaces static count/hide values in
      nav.ts with live data. Used by Inbox (per-item read state drives
      the badge count). */
  signalOverrides?: SignalOverrides;
  /** Sidebar collapsed to icon rail (48px). */
  collapsed?: boolean;
  /** Toggle sidebar collapsed state. */
  onToggleCollapsed?: () => void;
  /** Opens the SPRKS Knowledge Base modal. Rendered as an entry in the
      avatar popup — it's a reference utility, not a frequent action,
      so it belongs alongside Account / Log out rather than in the
      action bar. */
  onOpenKnowledgeBase?: () => void;
  /** Navigate to the Account profile surface (sf-account route). Fired
      by the avatar popup header. */
  onOpenAccount?: () => void;
  /** Open the keyboard-shortcut cheat-sheet modal. */
  onOpenShortcuts?: () => void;
  /** Open the Knowledge Base with the "Recent only" filter pre-armed. */
  onOpenWhatsNew?: () => void;
};

/** Pick the highest-severity visible signal for a nav id, applying any
    live signal override from Chrome (count replacement or full hide).
    Returns undefined if nothing should render. */
function effectiveTopSignal(
  id: string,
  signals: NavSignal[] | undefined,
  cleared: ReadonlySet<string>,
  windowDays: number,
  overrides: SignalOverrides,
): NavSignal | undefined {
  const override = overrides[id];
  if (override?.hide) return undefined;
  const top = pickTopSignal(id, signals, cleared, windowDays);
  if (!top) return undefined;
  if (override?.count !== undefined) {
    return { ...top, count: override.count };
  }
  return top;
}

export function Sidebar({
  active,
  onNavigate,
  dark = false,
  onToggleDark,
  themeMode = "auto",
  systemDark = false,
  clearedBlueSignals,
  newItemWindowDays = Infinity,
  rollupDotsEnabled = true,
  cockpitAggregationEnabled = true,
  signalOverrides = {},
  collapsed = false,
  onToggleCollapsed,
  onOpenKnowledgeBase,
  onOpenAccount,
  onOpenShortcuts,
  onOpenWhatsNew,
}: SidebarProps) {
  const cleared = clearedBlueSignals ?? new Set<string>();

  const activeId = ACTIVE_ID_ALIASES[active] ?? active;

  /* Appearance button — 3-state cycle (Light → Auto → Dark → Light).
     Icon reflects the current mode; tooltip names the next step so the
     user can predict each click. Auto's icon is the dedicated system
     glyph (half-sun-half-moon) rather than echoing the resolved theme,
     so the three states stay visually distinct. */
  const themeIcon =
    themeMode === "light"
      ? icons.sun
      : themeMode === "dark"
        ? icons.moon
        : icons.systemTheme;
  const themeLabel =
    themeMode === "light"
      ? "Light mode"
      : themeMode === "dark"
        ? "Dark mode"
        : `Auto (system: ${systemDark ? "Dark" : "Light"})`;
  const themeNextLabel =
    themeMode === "light"
      ? "Switch to Auto"
      : themeMode === "auto"
        ? "Switch to Dark"
        : "Switch to Light";
  const [deskExpanded, setDeskExpanded] = useState(true);
  const [entExp, setEntExp] = useState<Record<string, boolean>>({
    br: false,
    oj: false,
    gd: false,
    /* Sites is the cross-entity control room, pinned at the bottom. Collapsed
       by default like the entity groups — its rollup dot still flags any site
       health issue at a glance (2026-06-22 fold-back of the module lift-out). */
    sites: false,
  });
  const [grpExp, setGrpExp] = useState<Record<string, boolean>>({
    /* ALL sub-groups start collapsed (Ben, 2026-06-26): opening a brand
       (SampleTradingCo / SampleJewelryCo) should reveal a clean, fully-folded list —
       Stock, Supplies, Auctions, Accounting all closed — not auto-expand
       anything. Keep these false; don't default Stock open again. The old
       inner BR sub-groups (Diamonds / Lab-grown / Gems) dissolved 2026-05-26
       when the third nav level collapsed into the page-level format tabs. */
    "br-stock": false,
    /* oj-inv is the narrowed Stock umbrella (Jewels + Mountings);
       oj-supplies is the consumables umbrella — both collapsed by default. */
    "oj-inv": false,
    "oj-supplies": false,
    /* Auctions sub-group folded into SampleJewelryCo (2026-06-22) — collapsed by
       default. The old br-acc / oj-acc / gd-acc accounting sub-groups are gone
       (2026-07-02): accounting collapsed into a single "Books" leaf, so there's
       no accounting group left to fold. */
    "oj-auctions": false,
    /* The Sites control room was FLATTENED 2026-06-22 — the oj-sites/gd-sites
       company sub-groups were removed, so they no longer carry expand state. */
  });
  const [userMenu, setUserMenu] = useState(false);

  /* Per-user sidebar section visibility. `isHidden(id)` → render the row
     greyed-out (same silent treatment as `disabled` placeholders). */
  const { isHidden } = useSidebarVisibility();
  /* Current user — the popup header + email come from the seed so any
     rename in data/users.ts propagates without a stale-string hunt. */
  const currentUser = getCurrentUser();
  /* Company access — which of BR/OJ/GD this operator may see in the left nav.
     null = unconstrained (admin) → all; else exactly their entityScope. Mirrors
     the route guard in Chrome.tsx; server RLS is the real wall. */
  const allowedEntities = navAllowedEntities(currentUser);
  /* Top-level section visibility — the shared rule (also used by Account →
     Sidebar-visibility, so the list you can hide always matches what renders). */
  const sectionVisible = (entity: EntityNavGroup): boolean =>
    isTopSectionVisible(entity, allowedEntities);
  const toast = useToast();
  const supaAuth = useSupabaseAuth();

  /* Visible standalone entries.
     - Cockpit = money dashboards (margin / sourcing / P&L) — admin-gated.
     - Settings = the ONE settings home (2026-06-21). Visible to EVERY
       operator: the Configure pane is open to section leads (their everyday
       settings); the Company-setup pane self-gates to admins inside the hub.
     - Settings = RETIRED as a sidebar entry (folded into Settings,
       briefs/settings-unify-one-home-2026-06-21.md). The `operations` route
       still resolves — page.tsx redirects it into the Settings home — but it
       no longer shows in the sidebar. */
  const visibleStandaloneNav = standaloneNav.filter((item) => {
    if (item.id === "cockpit") return currentUser.canViewCockpit;
    /* "site-analytics" is no longer a standalone item — it relocated to the
       "Traffic" leaf inside the Sites group (2026-06-22). Its canViewCockpit
       owner gate now applies to that leaf in renderChild below. */
    if (item.id === "settings") return true;
    if (item.id === "operations") return false;
    return true;
  });

  /* Recursive child renderer. Handles leaves and expandable groups at any
     depth. Collapsed groups show a rollup dot across their whole subtree;
     when expanded, their descendants carry their own badges.
     `parentDisabled` propagates the disabled flag down the tree — when a
     whole entity (e.g. SampleRetailCo) is parked, every descendant renders
     greyed-out without needing an explicit flag on each one. */
  const renderChild = (child: EntityNavChild, indent: number, parentDisabled = false): ReactNode => {
    const isDisabled = parentDisabled || !!child.disabled;
    /* A group OVERVIEW leaf (the Sites group's "Traffic") carries the same owner
       gate the old standalone Sites-traffic item had — hide it from anyone
       without canViewCockpit. The site leaves around it are entity-scope-gated
       upstream (visibleChildrenForScope), not here. */
    if (child.overview && !currentUser.canViewCockpit) return null;
    if (child.expand) {
      const groupRollup =
        rollupDotsEnabled && !grpExp[child.id]
          ? rollupFromKids(child.kids, cleared, newItemWindowDays, signalOverrides)
          : null;
      return (
        <div key={child.id}>
          <NavItem
            icon={<NavIcon iconKey={child.icon} />}
            label={child.l}
            isActive={false}
            onClick={() =>
              setGrpExp((p) => ({ ...p, [child.id]: !p[child.id] }))
            }
            indent={indent}
            chevron
            chevronOpen={grpExp[child.id]}
            signal={groupRollup ? { tone: groupRollup } : undefined}
            disabled={isDisabled}
          />
          {grpExp[child.id] &&
            child.kids.map((k) => renderChild(k, indent + 1, isDisabled))}
        </div>
      );
    }
    const cEff = effectiveTopSignal(
      child.id,
      child.signals,
      cleared,
      newItemWindowDays,
      signalOverrides,
    );
    return (
      <NavItem
        key={child.id}
        icon={<NavIcon iconKey={child.icon} />}
        label={child.l}
        isActive={activeId === child.id}
        onClick={() => onNavigate(child.id)}
        indent={indent}
        signal={cEff}
        onBadgeClick={
          cEff?.filter ? () => onNavigate(child.id, cEff.filter) : undefined
        }
        disabled={isDisabled}
        userHidden={isHidden(child.id)}
      />
    );
  };

  return (
    <>
      <nav
        className={
          "hide-sb flex-none bg-white border-r border-gray-200 flex flex-col h-full overflow-y-scroll overflow-x-hidden transition-all duration-200 " +
          (collapsed ? "w-12" : "w-[196px]")
        }
        style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
      >
        {/* Header — logo + collapse toggle. Height matches the main
            Header strip (h-12 / 48px) so Cockpit and the main content
            both start at y=48. No explicit border-b here — the existing
            section dividers below Cockpit handle the visual rhythm, and
            the sidebar's border-r meets the main Header's border-b at
            (196, 48) to form a clean T-junction. */}
        <div className={collapsed ? "h-12 px-2 flex justify-center items-center" : "h-12 px-4 flex items-center gap-2"}>
          {collapsed ? (
            <button
              onClick={onToggleCollapsed}
              className="w-8 h-8 rounded-lg hover:bg-gray-100 flex items-center justify-center text-gray-400 transition-colors"
              title="Expand sidebar"
            >
              <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" viewBox="0 0 16 16">
                <path d="M2 4h12M2 8h12M2 12h12" />
              </svg>
            </button>
          ) : (
            <>
              {/* Version chip — hand-bumped auto-pattern (vX.Y.ZZ).
                  The PostToolUse hook in .claude/settings.json runs
                  bump-sprks-version.js after every Edit/Write to src/,
                  rewriting the ZZ digits in this exact span. Format
                  rolls 99 -> 00 + minor++, minor 9 -> 0 + major++.
                  Tooltip still carries the live build SHA + time from
                  NEXT_PUBLIC_BUILD_TIME/SHA so deploys can be verified
                  on hover; visible text stays the short human version.
                  Restored 2026-05-23 — Ben asked for the version chip
                  back (the date+time variant wrapped to 2 lines and
                  cluttered the sidebar header). */}
              <div className="text-[17px] font-bold tracking-tight text-gray-900 flex-1 flex items-baseline">
                <button
                  type="button"
                  onClick={() => onNavigate("inbox")}
                  className="hover:opacity-60 transition-opacity cursor-pointer"
                  title="Go to Inbox (home)"
                >
                  SPRKS
                </button>
                <span
                  className="text-[10px] font-normal text-gray-300 ml-1.5"
                  title={`Live build${process.env.NEXT_PUBLIC_BUILD_SHA ? ` · ${process.env.NEXT_PUBLIC_BUILD_SHA}` : ""}${process.env.NEXT_PUBLIC_BUILD_TIME ? ` · built ${process.env.NEXT_PUBLIC_BUILD_TIME}` : ""} — if this does not change after a deploy, the deploy did not land`}
                >v1.8.37</span>
                <OfficialModeDot />
              </div>
              <button
                onClick={onToggleCollapsed}
                className="w-6 h-6 rounded hover:bg-gray-100 flex items-center justify-center text-gray-300 hover:text-gray-500 transition-colors shrink-0"
                title="Collapse sidebar"
              >
                <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" viewBox="0 0 12 12">
                  <path d="M8 2L4 6l4 4" />
                </svg>
              </button>
            </>
          )}
        </div>

        {/* ═══ COLLAPSED — icon rail mode ═══ */}
        {collapsed && (
          <>
            <div className="flex-1 px-1 space-y-1 overflow-y-auto">
              {/* Key screens as icon buttons */}
              {[
                ...visibleStandaloneNav.map((d) => ({ id: d.id, icon: d.icon, label: d.label, signals: d.signals, disabled: d.disabled })),
                ...deskNav.map((d) => ({ id: d.id, icon: d.icon, label: d.label, signals: d.signals, disabled: d.disabled })),
              ].map((item) => {
                const eff = effectiveTopSignal(item.id, item.signals, cleared, newItemWindowDays, signalOverrides);
                const itemHidden = isHidden(item.id);
                if (itemHidden || item.disabled) {
                  return (
                    <div
                      key={item.id}
                      className="w-full flex items-center justify-center py-2 rounded-lg text-gray-300 cursor-default select-none"
                    >
                      <span className="w-[18px] flex items-center justify-center opacity-50"><NavIcon iconKey={item.icon} /></span>
                    </div>
                  );
                }
                return (
                  <button
                    key={item.id}
                    onClick={() => onNavigate(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    className={
                      "w-full flex items-center justify-center py-2 rounded-lg transition-colors relative " +
                      (activeId === item.id ? "bg-gray-100 text-gray-900" : "text-gray-500 hover:bg-gray-50 hover:text-gray-700")
                    }
                  >
                    <span className="w-[18px] flex items-center justify-center"><NavIcon iconKey={item.icon} /></span>
                    {eff && <span className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${eff.tone === "red" ? "bg-red-500" : eff.tone === "amber" ? "bg-amber-500" : eff.tone === "blue" ? "bg-accent" : "bg-gray-400"}`} />}
                  </button>
                );
              })}
              <div className="h-px bg-gray-100 mx-1 my-1" />
              {/* Entity icons — disabled entities render greyed + non-clickable.
                  Same company-scope filter as the expanded list (a collapsed
                  rail must not leak BR/GD initials to an OJ-only operator). */}
              {entityNav
                .filter(sectionVisible)
                .map((entity) => {
                const entHidden = isHidden(entity.id);
                if (entHidden || entity.disabled) {
                  return (
                    <div
                      key={entity.id}
                      className="w-full flex items-center justify-center py-2 rounded-lg text-gray-300 text-[11px] font-bold cursor-default select-none"
                    >
                      {entity.s}
                    </div>
                  );
                }
                return (
                  <button
                    key={entity.id}
                    onClick={() => { setEntExp((p) => ({ ...p, [entity.id]: true })); onToggleCollapsed?.(); }}
                    title={entity.n}
                    className="w-full flex items-center justify-center py-2 rounded-lg text-gray-500 hover:bg-gray-50 hover:text-gray-700 transition-colors text-[11px] font-bold"
                  >
                    {entity.s}
                  </button>
                );
              })}
              {/* Settings 2 simplified: no Admin/Settings link here.
                  Admin content lives in Cockpit → Configure tab. */}
            </div>
            {/* Collapsed bottom — avatar only */}
            <div className="mt-auto border-t border-gray-200 py-2.5 flex justify-center">
              <button
                onClick={onToggleDark}
                aria-label={`Appearance — ${themeLabel}. ${themeNextLabel}.`}
                title={`${themeLabel} — click: ${themeNextLabel}`}
                className="w-8 h-8 rounded-lg border border-gray-200 hover:bg-gray-50 flex items-center justify-center text-gray-500 transition-colors"
              >
                {themeIcon}
              </button>
            </div>
          </>
        )}

        {/* ═══ EXPANDED — full sidebar ═══ */}
        {!collapsed && <>
        {/* Standalone items — Cockpit (monitoring) + Contacts (directory).
            Cockpit is gated by `canViewCockpit`; the filter happens in
            `visibleStandaloneNav` above. */}
        <div className="px-2 space-y-0.5">
          {visibleStandaloneNav.map((item) => {
            const soEff =
              item.id === "cockpit" && !cockpitAggregationEnabled
                ? undefined
                : effectiveTopSignal(
                    item.id,
                    item.signals,
                    cleared,
                    newItemWindowDays,
                    signalOverrides,
                  );
            return (
              <NavItem
                key={item.id}
                icon={<NavIcon iconKey={item.icon} />}
                label={item.label}
                isActive={activeId === item.id}
                onClick={() => onNavigate(item.id)}
                signal={soEff}
                onBadgeClick={
                  soEff?.filter
                    ? () => onNavigate(item.id, soEff.filter)
                    : undefined
                }
                disabled={item.disabled}
                userHidden={isHidden(item.id)}
              />
            );
          })}
        </div>

        <div className="h-px bg-gray-100 mx-4 my-3" />

        {/* Desk — collapsible daily work cycle: Inbox → Pipeline → Outreach → Appointments */}
        <div className="px-2 mb-1">
          <button
            onClick={() => setDeskExpanded((p) => !p)}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-gray-50"
          >
            <span className="w-[18px] flex items-center justify-center shrink-0 opacity-[0.85]">
              {icons.desk}
            </span>
            <span className="text-[13px] font-semibold text-gray-800 flex-1 text-left">Desk</span>
            {rollupDotsEnabled && !deskExpanded &&
              (() => {
                const deskRollup = rollupFromDesk(cleared, newItemWindowDays, signalOverrides);
                return deskRollup ? <NavBadge signal={{ tone: deskRollup }} /> : null;
              })()}
            <span
              className={`transition-transform text-gray-300 ${
                deskExpanded ? "" : "rotate-[-90deg]"
              }`}
            >
              {icons.chev}
            </span>
          </button>
          {deskExpanded &&
            deskNav.map((item) => {
              const deskEff = effectiveTopSignal(
                item.id,
                item.signals,
                cleared,
                newItemWindowDays,
                signalOverrides,
              );
              return (
                <NavItem
                  key={item.id}
                  icon={<NavIcon iconKey={item.icon} />}
                  label={item.label}
                  isActive={activeId === item.id}
                  onClick={() => onNavigate(item.id)}
                  indent={1}
                  signal={deskEff}
                  onBadgeClick={
                    deskEff?.filter
                      ? () => onNavigate(item.id, deskEff.filter)
                      : undefined
                  }
                  disabled={item.disabled}
                  userHidden={isHidden(item.id)}
                />
              );
            })}
        </div>

        <div className="h-px bg-gray-100 mx-4 my-3" />

        {/* Entity spaces — collapsible, all items uniform */}
        <div className="px-2 flex-1 space-y-1">
          {entityNav
            .filter(sectionVisible)
            .map((entity) => {
            /* Scope-filtered children — for the cross-entity Sites group this
               drops storefronts the operator can't see; for entity groups it's
               the full child list. Used for BOTH the rollup dot and the render
               so a hidden company's signal never leaks into the header dot. */
            const scopedChildren = visibleChildrenForScope(entity, allowedEntities);
            /* Rollup dot on the entity header — shown only when collapsed, so
               the user can see "something needs attention in BR/OJ/GD/Sites" at
               a glance without drilling in. When expanded, the individual child
               badges carry the signal. */
            const entityRollup =
              rollupDotsEnabled && !entExp[entity.id]
                ? rollupFromChildren(scopedChildren, cleared, newItemWindowDays, signalOverrides)
                : null;
            const entityDisabled = !!entity.disabled;
            const entityHidden = isHidden(entity.id);
            return (
            <div key={entity.id}>
              {/* Entity header — collapsible. When parked (disabled) or
                  user-hidden, render the same silent greyed row — no
                  badge, no tooltip, no expand. */}
              {entityHidden || entityDisabled ? (
                <div
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg cursor-default select-none"
                >
                  <span className="text-[13px] font-semibold text-gray-300 flex-1 text-left">{entity.n}</span>
                </div>
              ) : (
                <button
                  onClick={() => setEntExp((p) => ({ ...p, [entity.id]: !p[entity.id] }))}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-gray-50"
                >
                  <span className="text-[13px] font-semibold text-gray-800 flex-1 text-left">{entity.n}</span>
                  {entityRollup && <NavBadge signal={{ tone: entityRollup }} />}
                  <span
                    className={`transition-transform text-gray-300 ${
                      entExp[entity.id] ? "" : "rotate-[-90deg]"
                    }`}
                  >
                    {icons.chev}
                  </span>
                </button>
              )}
              {/* Children — recursive render so umbrella-over-group nesting
                  (e.g. BR Stock ▼ → Diamonds ▶ → Singles) renders at arbitrary
                  depth. Indent = 1 at the top level, +1 per descent.
                  Collapsed groups show a rollup dot across their subtree;
                  expanded groups let descendant badges carry the signal.
                  Disabled entities stay collapsed — no children render. */}
              {!entityDisabled && !entityHidden && entExp[entity.id] &&
                scopedChildren.map((child: EntityNavChild) =>
                  renderChild(child, 1, entityDisabled),
                )}
            </div>
            );
          })}
        </div>

        {/* Settings 2 simplified: no Admin/Settings nav item here.
            Admin content lives in Cockpit → Configure tab. The sidebar
            bottom is just avatar + dark mode toggle. */}

        {/* Bottom — Avatar + name (left) · Dark-mode icon button (right) */}
        <div className="border-t border-gray-200 px-3 py-2.5 relative">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setUserMenu(!userMenu)}
              aria-label={`Account menu for ${currentUser.name}`}
              className={`rounded-full shrink-0 transition-shadow ${
                userMenu
                  ? "ring-2 ring-gray-300"
                  : "hover:ring-2 hover:ring-gray-200"
              }`}
            >
              {/* De-slop color law (2026-07-07): the account avatar is colorless
                  gray, not the operator's tinted avatarColor — one law across
                  every identity mark. A photo (if uploaded) still shows. */}
              <UserAvatar
                id={currentUser.id}
                initials={currentUser.initials}
                color="#9ca3af"
                name={currentUser.name}
                size="lg"
              />
            </button>
            <div className="flex-1 min-w-0">
              <div className="text-[11px] font-medium text-gray-900 truncate">
                {currentUser.name}
              </div>
            </div>
            {/* Appearance icon button — flat, single-icon, cycles Light →
                Auto → Dark → Light. Icon shows the current mode; tooltip
                names the next step. The full Light/Auto/Dark picker lives
                on Account → Personal preferences for one-click access to
                any state. */}
            <button
              onClick={onToggleDark}
              aria-label={`Appearance — ${themeLabel}. ${themeNextLabel}.`}
              title={`${themeLabel} — click: ${themeNextLabel}`}
              className="w-7 h-7 rounded-lg border border-gray-200 hover:bg-gray-50 flex items-center justify-center text-gray-600 transition-colors shrink-0"
            >
              {themeIcon}
            </button>
          </div>
          {userMenu && (
            <div className="fixed bottom-14 left-3 w-[172px] bg-white rounded-lg border border-gray-200 shadow-lg dark:shadow-black/40 py-1 z-50">
              {/* No identity header — the sidebar footer (directly below
                  this popup) already shows avatar + name + intake. A
                  repeated "Ben Auerbach / redacted@example.invalid" here stacked two
                  identity labels on screen at once. Account is now just
                  an action row like every other row. */}

              {/* Popup rows — Account + Knowledge Base + Log out.
                  The Knowledge Base entry was briefly moved entirely to
                  the Account page (lightweight-identity-menu slim), but
                  that buried it two clicks deep. Restored here as a
                  first-class row with the ⌘? shortcut badge so it's
                  one click from anywhere. Tooltips / Keyboard shortcuts
                  / Feedback pins stay on Account — they're settings,
                  not content. */}
              <div className="py-1">
                <MenuActionRow
                  icon={icons.contacts}
                  label="Account"
                  onClick={() => {
                    onOpenAccount?.();
                    setUserMenu(false);
                  }}
                />
                <MenuActionRow
                  icon={icons.knowledgeBase}
                  label="Knowledge Base"
                  kbd="⌘?"
                  onClick={() => {
                    onOpenKnowledgeBase?.();
                    setUserMenu(false);
                  }}
                />
              </div>

              {/* ═══ Session ═══ */}
              <div className="mt-1 border-t border-gray-100 pt-1">
                <button
                  onClick={async () => {
                    setUserMenu(false);
                    /* When Supabase is configured, sign out via real
                       auth — drops the session, triggers the AuthGate
                       to show the LoginScreen on next render. When
                       legacy mode (no Supabase env), keep the toast
                       so the button doesn't go silent. */
                    if (supaAuth.configured) {
                      await supaAuth.signOut();
                    } else {
                      toast.show("Sign-out wires up with real auth (set up Supabase first).");
                    }
                  }}
                  className="w-full text-left px-3 py-2 text-[12px] text-gray-500 hover:bg-gray-50 hover:text-gray-700 flex items-center gap-2 transition-colors"
                >
                  <span className="opacity-60">{icons.signout}</span>
                  <span className="flex-1">Log out</span>
                </button>
              </div>
            </div>
          )}
        </div>
        </>}
      </nav>
      {userMenu && (
        <div className="fixed inset-0 z-40" onClick={() => setUserMenu(false)} />
      )}
    </>
  );
}

/* ─── Avatar-popup row primitives ─── */

function MenuActionRow({
  icon,
  label,
  kbd,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  kbd?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left px-3 py-2 text-[12px] text-gray-700 hover:bg-gray-50 flex items-center gap-2 transition-colors"
    >
      <span className="opacity-60 shrink-0">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {kbd && (
        <kbd className="text-[10px] text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded font-mono shrink-0">
          {kbd}
        </kbd>
      )}
    </button>
  );
}

