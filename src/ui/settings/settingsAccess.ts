/* ═══ settingsAccess — who may VIEW vs EDIT which setting ════════════════
   ONE shared permission check for the per-screen ⚙ drawers + the single
   Settings hub. Reads each setting's `permissionLane` (+ the new `viewLane`)
   from the canonical SETTINGS_INDEX so the drawers can never drift from the
   hub.

   The EDIT model (briefs/settings-ops-drawer-architecture.md §4, Piece 2):
   - personal — own prefs; lives on the Account page (not in any drawer).
   - section  — the people who run an area tune its everyday settings.
                Editable by anyone who can reach the screen the ⚙ is on.
   - admin    — company/money/identity/integration config. Editable only
                by owners/admins (the SAME `canViewOperations` gate the
                single Settings hub uses).

   ── v2: READ-ONLY-WITH-LOCK, not HIDE (2026-06-23, supersedes the v1 HIDE
      note; briefs/settings-readonly-with-lock-2026-06-23.md) ──
   "Can EDIT" is split from "can SEE". EDIT stays EXACTLY as strict as before
   — nothing about who can change a setting changed. What widened is SEE:
   a setting marked `viewLane: "shared"` (VAT, document numbering/types/
   issuer, return/memo/buy-back/shipping policies, trust-tier/fraud rules,
   currency pairs, reconciliation rules, regional defaults, icons) is now
   shown READ-ONLY (greyed + locked) to any operator who reaches Settings,
   instead of being hidden. They see the shared framework truth; they still
   cannot change it. Three access states drive this:

     edit   — user may change it (canEditSetting). Rendered normally.
     view   — user may SEE it read-only but not edit (shared framework config
              they lack the lane for). Rendered inside <ReadOnlyLock> (inert +
              fieldset-disabled + lock banner) so it's impossible to mutate.
     hidden — not shown at all. The FAIL-CLOSED default for anything a user
              can't edit that ISN'T flagged `viewLane: "shared"` — every
              money-/identity-/secret-sensitive setting (Payroll, bank,
              pricing, entity identity, integrations/API keys, AI budget,
              data-reset, storefront webhooks/keys) lands here, exactly as
              before. A new admin setting that forgets `viewLane` stays hidden.

   Why the render-layer lock is safe as the "impossible to edit" boundary:
   the shared settings are client-side config (localStorage overrides /
   component state) with NO server write — so the UI gate is the same boundary
   class the HIDE model already relied on. `<ReadOnlyLock>` neutralizes EVERY
   user-driven write path (all triggers live inside the inert subtree); the
   genuinely server-enforced / sensitive settings stay HIDDEN and keep their
   enforcement. The on-mount localStorage mirror that some panels did was
   fixed to write-on-change so a view render persists nothing.

   Why un-indexed (screen, tab) → "section" is SAFE for EDIT: every
   admin-sensitive tab in the 8 registry-covered drawers IS indexed as
   `admin`; the un-indexed tabs are all section-level stock taxonomy, so
   defaulting them to "section" exposes nothing sensitive. Surfaces OUTSIDE
   the registry that ARE admin-sensitive (the storefront SiteDrawer's
   webhooks/API keys) fail CLOSED — see `shouldShowSettingsGear`. */

import { getCurrentUser, type User } from "@/data/users";
import { SETTINGS_INDEX, type SettingsLane, type SettingsIndexEntry } from "@/ui/settings/SETTINGS_INDEX";
import { priceListInternalEnabled } from "@/lib/priceList/internal";

/* Most-restrictive lane wins when a (screen, tab) is indexed more than
   once (e.g. two Contacts rows share contacts/contacts) — so a permissive
   duplicate can never unlock an admin tab. */
const LANE_RANK: Record<SettingsLane, number> = { personal: 0, section: 1, admin: 2 };

/** Three-state access for a setting: may change it, may see it read-only, or
    not at all. The render layer (hub + drawers) keys the lock off this. */
export type SettingAccess = "edit" | "view" | "hidden";

/** The lane a (registry-screen, tab) pair edits. Falls back to "section"
 *  when the pair isn't indexed (safe — see file header). */
export function laneForScreenTab(screen: string, tab: string): SettingsLane {
  let lane: SettingsLane | undefined;
  for (const e of SETTINGS_INDEX) {
    if (e.screen === screen && e.tab === tab) {
      if (lane === undefined || LANE_RANK[e.permissionLane] > LANE_RANK[lane]) {
        lane = e.permissionLane;
      }
    }
  }
  return lane ?? "section";
}

/** Is (screen, tab) flagged shared framework config — visible READ-ONLY even
 *  to operators who can't edit it? True if ANY indexed row for the pair is
 *  `viewLane: "shared"` (duplicates share a screen:tab = the same panel). */
export function isSharedView(screen: string, tab: string): boolean {
  for (const e of SETTINGS_INDEX) {
    if (e.screen === screen && e.tab === tab && e.viewLane === "shared") return true;
  }
  return false;
}

/** Can `user` edit a lane? admin → owners/admins only (canViewOperations);
 *  section + personal → anyone who can reach the screen. */
export function canEditLane(lane: SettingsLane, user: User = getCurrentUser()): boolean {
  if (lane === "admin") return !!user.canViewOperations;
  return true;
}

/** Can `user` EDIT a (registry-screen, tab)? The strict gate — UNCHANGED by
 *  the read-only-with-lock change; this is still exactly who may mutate.
 *
 *  Payroll is the hardest gate: money-sensitive (salaried + freelancer pay
 *  that posts to the books), only-Ben via `canRunPayroll`. It is checked
 *  HERE — the shared boundary every consumer flows through — so it can't be
 *  smuggled in by a selected tab / Spotlight jump / restored state, NOT just
 *  hidden from a rail (2026-06-21 spar catch). */
export function canEditSetting(
  screen: string,
  tab: string,
  user: User = getCurrentUser(),
): boolean {
  if (screen === "operations" && tab === "payroll") return !!user.canRunPayroll;
  return canEditLane(laneForScreenTab(screen, tab), user);
}

/** Back-compat alias — `canAccessSetting` has always meant "can EDIT" (in the
 *  v1 HIDE model see == edit). Kept so existing callers + tests stay stable. */
export const canAccessSetting = canEditSetting;

/** The VIEW/EDIT/hidden level for a (screen, tab), by lane + shared-view.
 *  Does NOT apply entity/cockpit reachability — the hub adds that for
 *  non-admins (see `hubEntryAccess`); per-screen drawers don't need it (the
 *  user is already on that screen). The fail-closed core:
 *    can edit             → "edit"
 *    else shared framework → "view"   (read-only, locked)
 *    else                 → "hidden"  (Payroll, bank, secrets — unchanged) */
export function settingAccessLevel(
  screen: string,
  tab: string,
  user: User = getCurrentUser(),
): SettingAccess {
  /* Rapaport Price List is the internal-only broadcast tool. Its product-hide
     is enforced HERE, at RENDER time (settingAccessLevel runs during the hub /
     drawer render, where `window` exists) — a build-time flag wouldn't inline on
     our Coolify host and a registry module-load gate evaluated before `window`.
     On our hosts (*.sprks.net / local dev) the row shows + is editable; a sold
     product build (customer domain, flag unset) hides it entirely. Keyed on the
     tab so it holds for whatever screen the entry uses. The API routes + weekly
     cron stay walled by serverInternalEnabled regardless. */
  if (tab === "price-lists" && !priceListInternalEnabled()) return "hidden";
  if (canEditSetting(screen, tab, user)) return "edit";
  return isSharedView(screen, tab) ? "view" : "hidden";
}

/** Non-admin reachability — mirror the sidebar's entity-scope + Cockpit gates
 *  so opening the hub to every operator can't leak settings for a screen they
 *  can't otherwise reach (an OJ-scoped user must not see BR diamond config; a
 *  non-Cockpit user must not see Cockpit config). Admins bypass this. */
function isReachable(
  entry: Pick<SettingsIndexEntry, "screen" | "entityScope">,
  user: User,
): boolean {
  if (
    entry.entityScope !== "all" &&
    !(user.entityScope as readonly string[]).includes(entry.entityScope)
  ) {
    return false;
  }
  if (entry.screen === "cockpit" && !user.canViewCockpit) return false;
  return true;
}

/** Hub-level access for a registry entry — the ONE boundary the hub's tree,
 *  search, detail render AND lock styling all flow through (fail-closed).
 *  Non-admins must pass reachability (entity scope + Cockpit) for BOTH view
 *  and edit; admins (canViewOperations) manage every entity and bypass it.
 *  Then the lane/shared-view level decides edit vs view vs hidden.
 *
 *  This REPLACES the v1 "Company pane → admin-only, everything else hidden"
 *  blanket: a shared company setting (VAT, policies, FX) is now "view" for a
 *  reachable non-admin, while sensitive company settings (bank, payroll,
 *  data-reset, integrations) stay "hidden" because they lack `viewLane`. */
export function hubEntryAccess(
  entry: Pick<SettingsIndexEntry, "screen" | "tab" | "entityScope">,
  user: User = getCurrentUser(),
): SettingAccess {
  if (!user.canViewOperations && !isReachable(entry, user)) return "hidden";
  return settingAccessLevel(entry.screen, entry.tab, user);
}

/** Hub-level visibility — true when the entry is at least read-only-visible.
 *  Kept as the boolean filter the hub uses to drop hidden rows; the hub reads
 *  `hubEntryAccess` directly when it needs edit-vs-view for the lock. */
export function canSeeHubEntry(
  entry: Pick<SettingsIndexEntry, "screen" | "tab" | "entityScope">,
  user: User = getCurrentUser(),
): boolean {
  return hubEntryAccess(entry, user) !== "hidden";
}

/** Filter a drawer's candidate tabs down to the ones `user` may EDIT.
 *  Generic over any `{ id }` row so every drawer reuses it unchanged. */
export function accessibleTabs<T extends { id: string }>(
  screen: string,
  tabs: T[],
  user: User = getCurrentUser(),
): T[] {
  return tabs.filter((t) => canEditSetting(screen, t.id, user));
}

/** Filter a drawer's candidate tabs down to the ones `user` may SEE — editable
 *  OR read-only-visible (shared framework). The drawer renders these; each
 *  tab whose `settingAccessLevel` is "view" gets a lock + read-only panel. */
export function viewableTabs<T extends { id: string }>(
  screen: string,
  tabs: T[],
  user: User = getCurrentUser(),
): T[] {
  return tabs.filter((t) => settingAccessLevel(screen, t.id, user) !== "hidden");
}

/** Pick the tab a drawer should actually render: keep `activeTab` if it's in
 *  the visible set, else fall back to the first visible tab (or "" when none).
 *  The rendered panel always tracks a visible tab; a HIDDEN tab can never be
 *  the active one (its panel never resolves), and a VIEW tab renders locked. */
export function effectiveTab<T extends { id: string }>(
  visibleTabs: T[],
  activeTab: string,
): string {
  if (visibleTabs.some((t) => t.id === activeTab)) return activeTab;
  return visibleTabs[0]?.id ?? "";
}

/** Should the per-screen ⚙ gear render for `user` on this module/screen?
 *  Hidden when the user has zero settings they're allowed to SEE (editable or
 *  read-only-visible), so a non-admin never opens an empty drawer. Admins
 *  always see it. */
export function shouldShowSettingsGear(
  moduleId: string,
  _active: string,
  user: User = getCurrentUser(),
): boolean {
  if (canEditLane("admin", user)) return true; // admins see every gear

  /* Storefront site config (webhooks / API keys / inventory sync) is
     admin-level and lives OUTSIDE the lane registry → fail closed. */
  if (moduleId === "site") return false;

  /* The per-entity dashboards can be 100% admin (BR/OJ expose only
     identity/bank/pricing/rfid — all sensitive, none `viewLane: "shared"`).
     Hide the gear when the registry lists no tab a non-admin may SEE
     (section-editable OR shared read-only) for that dashboard. SampleRetailCo keeps
     it (Shop hours is a section tab). All other modules always expose ≥1
     section tab, so the gear shows and any shared tabs render locked. */
  const entityScreen =
    moduleId === "entity-br" ? "br-dash" :
    moduleId === "entity-oj" ? "oj-dash" :
    moduleId === "entity-gd" ? "gd-dash" : null;
  if (entityScreen) {
    return SETTINGS_INDEX.some(
      (e) => e.screen === entityScreen && (e.permissionLane !== "admin" || e.viewLane === "shared"),
    );
  }
  return true;
}
