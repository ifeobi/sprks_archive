import { entityNames, type EntityId } from "@/ui/tokens";
import { booksLabelFor } from "@/ui/accounting/booksRegistry";

/* ═══ NAV DATA ═══ */
/* Icon fields hold string keys into the `icons` map from @/ui/Icons.
   This keeps nav as pure data (no JSX), so the file stays .ts. */

/* ─── Notification signal types ───
   Every count in the sidebar represents "how many things need attention",
   never "how many things exist". Tones map to urgency tiers:
   - red   = urgent (overdue, late, critical, blocking)
   - amber = warning (expiring soon, stuck, low stock, at risk)
   - blue  = new / unread (informational, check when convenient)
   - gray  = contextual today (no urgency, e.g., appointments today)

   A nav item can carry MULTIPLE concurrent signals. For example, Singles
   has both "3 new stones (last 7 days)" (blue) AND "1 stone blocked at
   customs" (red). The sidebar picks the HIGHEST-SEVERITY visible signal
   for the badge display — red always wins over amber which wins over blue
   which wins over gray. This is the "severity override" rule: a critical
   signal always outranks an informational one.

   Rollup dots on collapsed entity / group headers aggregate every visible
   signal across the full subtree and show the max tone as a plain dot. */

export type NavTone = "red" | "amber" | "blue" | "gray";

export type NavSignal = {
  /** Number to display in the chip. Omit for "dot only" rollup indicators.
      For most leaves this is only an SSR / first-paint fallback: Chrome's
      `signalOverrides` (computed live in signals-compute.ts, keyed by nav
      id) replaces it with the real count at render, or hides the badge when
      the live count is 0. Keep tooltips number-free so they never disagree
      with that live count. */
  count?: number;
  tone: NavTone;
  /** Optional hover tooltip explaining what the count means. */
  tooltip?: string;
  /** Optional filter token applied when the user CLICKS THE BADGE.
      Clicking the label/icon of the nav row navigates without a filter.
      Target screens can read `ctx.navFilter` and apply the filter. */
  filter?: string;
  /** Optional ISO timestamp when the signal's underlying items were created.
      Blue signals with clearMode "age" use this for the N-day new-item
      window: when age > windowDays, the signal is automatically hidden.
      Red/amber/gray signals ignore this field. */
  createdAt?: string;
  /** How the signal clears:
      - "visit" (default when createdAt is NOT set): visiting the section
        auto-clears the whole badge. Simple "here's what's new" style.
      - "age"   (default when createdAt IS set): the signal stays visible
        until `createdAt` + `windowDays` has passed. Visits do NOT clear
        it. Used for the 7-day new-item rule on Singles/Parcels/etc.
      - "item": visits do not clear the badge. The count is driven by
        per-item read/unread state in the target screen, delivered to the
        sidebar via a signal override. Used for Inbox — clicking the
        Inbox row must NOT mark all messages as read.
      See src/docs/SPRKS_IMPLEMENTATION_SPEC.md §5 for the full rules. */
  clearMode?: "visit" | "age" | "item";
};

/** Helper: ISO timestamp for "N days ago at module load". Used to seed
    mock createdAt values that fall inside the default 7-day window. */
const daysAgoIso = (d: number): string => {
  const dt = new Date();
  dt.setDate(dt.getDate() - d);
  return dt.toISOString();
};

export type DeskNavItem = {
  id: string;
  icon: string;
  label: string;
  signals?: NavSignal[];
  /** Render greyed-out, non-clickable. Used for sections shipped as
      placeholders while the proper build is in flight. */
  disabled?: boolean;
};

/* ═══ Standalone top-level item (above Desk, no collapsible group) ═══
   Cockpit = strategic monitoring command post. Earns its solo spot. */

export const standaloneNav: DeskNavItem[] = [
  {
    id: "cockpit",
    icon: "cockpit",
    label: "Cockpit",
    /* Reactivated 2026-05-02 — disabled flag dropped so Ben can audit
       what's currently in Cockpit before the Settings unlock decides
       what stays / moves elsewhere. */
    signals: [
      {
        /* Count is overridden at render from the live alert source
           (countCockpitAlerts); default 0 so we never show a hardcoded "2"
           and the tooltip carries no fabricated number (honest-blanks
           2026-07-20). */
        count: 0,
        tone: "red",
        tooltip: "Financial alerts",
        filter: "alerts",
      },
    ],
  },
  /* Sites traffic RELOCATED 2026-06-22 — no longer a standalone slot beside
     Cockpit. It's now the "Traffic" leaf at the TOP of the cross-entity "Sites"
     group below (route id `site-analytics` kept). Still owner-gated
     (canViewCockpit), now applied to that leaf in Sidebar.tsx. See
     briefs/sites-traffic-into-sites-group.md. */
  /* Settings — the single unified front door (Option A, locked
     2026-06-19, briefs/settings-ops-drawer-architecture.md §9). Area-
     first (Desk · Stock · Money & docs · Admin) + entity filter chips +
     search, rendering every setting from the canonical SETTINGS_INDEX
     registry. The per-screen ⚙ stays the scoped destination; its "open
     full settings →" link lands here. Admin-only (gated by
     `canViewOperations` in Sidebar.tsx). The retired admin entry below
     remains as data for back-compat lookups only. */
  {
    id: "settings",
    icon: "settings",
    label: "Settings",
  },
  /* Operations (the old separate admin screen) — RETIRED as a sidebar entry
     2026-06-21 (folded into the "Settings" home above as the Company-setup
     pane; briefs/settings-unify-one-home-2026-06-21.md). Kept ONLY as data for back-compat
     lookups — it NEVER renders (`Sidebar.tsx` `visibleStandaloneNav` returns
     false for `operations`). The route id `operations` + the
     `kind:operations,tab` deep-link contract STILL resolve: page.tsx
     redirects them INTO the Settings home (the hub reads `nav.pending` and
     lands on the matching setting). `Operations.tsx` survives only as the
     renderer for the two monitoring routes (anomalies → RFID Live,
     reconciliation → Stock attestation). */
  {
    id: "operations",
    icon: "ops",
    label: "Settings",
  },
  /* History — the read-only, system-wide change log — is NOT a top-level
     sidebar item. It lives as the "Activity" tab inside Settings
     (moved back 2026-06-21: a log belongs beside the admin config it
     records, and it didn't earn a solo nav slot). The old top-level
     `history` route still resolves — page.tsx redirects it into Settings ·
     (old admin screen)' Activity tab — and Spotlight keeps it searchable via a
     settingsTarget entry in searchIndex.ts. */
  /* Reconciliation no longer has its own sidebar slot. It runs ~16
     times a year across all entities (monthly at GD, quarterly at
     OJ/BR), is admin/owner-facing, and produces a Stock List ST
     document. Moved into Cockpit as the "Reconciliation" tab on
     2026-05-13 — that's where exposure/risk roll-ups already live.
     Per-entity Overviews still host the live "X items pending"
     tile which deep-links into Cockpit → Reconciliation. */
];

/* ═══ Desk — the complete daily work cycle ═══
   Dashboard → Inbox → Pipeline → Contacts.
   (Outreach + Appointments PARKED from the sidebar 2026-07-08 — still live as
   routes; see the parked-block note below. Full cycle returns when they do.)
   Team overview, then the work: message arrives, AI matches, deal created,
   meeting booked, contact referenced. */

export const deskNav: DeskNavItem[] = [
  { id: "sf-dash", icon: "dash", label: "Overview" },
  {
    id: "inbox",
    icon: "inbox",
    label: "Inbox",
    /* clearMode "item" means visits never clear this badge. The count is
       delivered by a live signal override from Chrome (derived from
       per-ticket read state). The `5` below is a fallback for SSR /
       before the override arrives. */
    signals: [
      {
        count: 5,
        tone: "blue",
        tooltip: "Unread messages",
        filter: "unread",
        clearMode: "item",
      },
    ],
  },
  /* Team — internal channels + teammate DMs + the approval queue. Directly
     under Inbox in the Desk group. The unread badge count is delivered by a
     live signal override from Chrome (team store total unread); clearMode
     "item" means opening a channel clears it, not merely visiting the section. */
  {
    id: "team",
    icon: "team",
    label: "Team",
    signals: [
      {
        tone: "blue",
        tooltip: "Unread team messages",
        clearMode: "item",
      },
    ],
  },
  /* Needs filing is no longer a top-level entry — it lives INSIDE Inbox,
     opened from the pile nav bar's "Needs filing" counter tile (the tab row
     that briefly hosted it was dissolved 2026-07-04 — see
     briefs/needs-filing-placement-rework.md), honoring the locked decision
     that incoming files belong in the inbox + the piece, not a standalone
     section. The `needs-filing` route still resolves (deep-links straight to
     the tray). See briefs/incoming-files-unified-system.md (Phase 1). */
  /* Jobs dissolved 2026-04-24 — see jobs-dissolution plan. The deal
     lifecycle (conversation → docs → WO → delivery → after-sale) now
     lives on the Inquiry detail Activity overlay; the relationship
     lifecycle (first touch → all Inquiries → LTV) lives on the Contact
     card Activity · Timeline tab. `src/data/jobs.ts` survives as
     internal data plumbing for inquiry→doc/WO joins. */
  /* Renamed "Tickets" → "Inquiries" per leads-primary-rename (locked
     2026-04-23). The route id `sf-pipe` stays for backward-compat.
     Inside the renamed concept: an Inquiry is the commercial thread
     and Tickets are the sub-items inside it.

     Badge surfaces the AI-suggested count — these are inquiries the
     extraction worker created in the New column with an `aiSuggested`
     chip, waiting for the operator to accept or dismiss inline on the
     card. Replaces the dissolved Captured triage stage (2026-05-17). */
  {
    id: "sf-pipe",
    icon: "funnel",
    label: "Inquiries",
    signals: [
      {
        count: 3,
        tone: "amber",
        tooltip: "3 AI-suggested — awaiting your call",
        filter: "ai-suggested",
        clearMode: "item",
      },
    ],
  },
  /* The Trade board (route id `sf-opps`) LEFT Desk 2026-07-12 — it moved into
     the SampleTradingCo group as "Trade", taking the Deals slot and absorbing that
     watchlist (trade-board-consolidation brief). Desk is now the people-day:
     Inbox · Inquiries · Contacts. The row lives in entityNav's BR group below.
     Appointments STAYS parked (still noise until finalized) — it remains a
     live route (page.tsx renders it, findLabelById maps it via `extras`);
     it carried a gray "2 today" (filter "today") signal when it returns. */
  /* Contacts has no signal — critical contact alerts (KYC expiring,
     memo overdue, flagged) roll up to Cockpit, not this row. */
  { id: "contacts", icon: "contacts", label: "Contacts" },
  /* desk-intake REMOVED — per goods-intake-outtake.md §4.6 / §14 / §18.5:
     "NO sidebar item called 'Intake' or 'Outtake'. They are verbs, not
     sections." Intake/outtake now lives in the entity Orders tab (deal
     pipeline), the unified + Add ▾ button (present on every inventory
     screen header), and the StoneIntakeWizard (launched by Scan in /
     Invoice in / Quick add / header + button). */
];

/* settingsSub array removed — was dead code from an early plan to put
   Settings sub-items in the main sidebar. Settings is now a single page
   with its own internal nav (General / Modules / Entity Configuration /
   Admin) rendered by src/ui/settings/Settings.tsx. */

/* Entity nav — ALL items same font size, same indent, each with icon.
   Group headers (Diamonds, Inventory) are visually identical to other items — just have a chevron. */

export type EntityNavLeaf = {
  id: string;
  icon: string;
  l: string;
  signals?: NavSignal[];
  /** Render greyed-out, non-clickable. Propagates from a disabled entity
      to all descendants when the whole space is parked (e.g. SampleRetailCo). */
  disabled?: boolean;
  /** Marks a leaf as its group's OVERVIEW (e.g. "Traffic" in the cross-entity
      Sites group) rather than an entity-scoped member. An overview leaf is
      shown whenever the group itself is visible — it is NOT entity-scope
      filtered (visibleChildrenForScope) and it never makes the group appear on
      its own (isTopSectionVisible counts only real, scoped children). Any
      capability gate on it (e.g. canViewCockpit for Traffic) is applied by the
      renderer in Sidebar.tsx. */
  overview?: boolean;
};
/* Recursive: an expandable group's kids are themselves EntityNavChildren, so
   groups can nest (e.g. BR: Stock ▼ → Diamonds ▶ → Singles). Leaves still
   terminate the tree via expand?: false. */
export type EntityNavChild =
  | (EntityNavLeaf & { expand?: false; kids?: undefined })
  | (EntityNavLeaf & { expand: true; kids: EntityNavChild[] });

/* A top-level sidebar section is either a legal ENTITY (br/oj/gd/sd) or the
   cross-entity SITES control room. The 2026-06-18 "modules" (Auctions,
   Production) were folded back into SampleJewelryCo 2026-06-22 — a capability that
   belongs to one company reads wrong as a top-level peer of that company. The
   `module` flag stays in the type for back-compat but no group sets it now.
   `sites` is `crossEntity`: it spans companies (admin/monitoring) but is NOT a
   company, so it stays out of the legal-entity filter row (that row is sourced
   from ENTITY_ORDER / ENTITY_META in tokens.ts, never from entityNav). See
   src/docs/briefs/module-first-navigation.md. */
export type CrossEntityId = "sites";
export type NavSectionId = EntityId | CrossEntityId;

export type EntityNavGroup = {
  id: NavSectionId;
  n: string;
  s: string;
  /** Legacy: marked a capability MODULE as its own top-level group. No group
      sets this now (Auctions/Production folded back into SampleJewelryCo 2026-06-22)
      — kept so the buildModuleSections / companyOfSection mechanism still
      compiles and a future module could opt back in. */
  module?: boolean;
  /** True for the cross-entity SITES section: the group ALWAYS renders, but the
      sidebar scope-filters its direct children per owning company via
      companyOfSection (a GD-only operator sees only GD's site). Never a company
      itself, so it stays out of the entity filter row. */
  crossEntity?: boolean;
  ch: EntityNavChild[];
  /** Render the whole entity greyed-out and non-expandable. Used when an
      entity is shipped as a placeholder while the proper build is pending
      (e.g. SampleRetailCo in 2026-04). Descendants auto-disable too. */
  disabled?: boolean;
};

export const entityNav: EntityNavGroup[] = [
  {
    id: "br",
    ...entityNames.br,
    ch: [
      { id: "br-dash", icon: "dash", l: "Overview" },
      /* Trade — the offer-ledger board (every stone offered, to whom, at what
         price, what came of it) widened to the whole tracked-stone universe.
         Moved here from Desk 2026-07-12 and absorbed the old Deals watchlist
         (trade-board-consolidation brief). Route id stays `sf-opps` (a legacy
         Desk-class id kept for back-compat; `br-deals` is now an alias that
         normalizes to it in Chrome's restore path + the page route branch). */
      { id: "sf-opps", icon: "agents", l: "Trade" },
      /* Trade rhythm: Movements (what crossed the desk) → Stock (what's
         on hand) → Work Orders (what's in progress).  Work Orders sits
         AFTER Stock because BR's WOs are low-volume and operate ON the
         stone inventory (cutting jobs, re-certifications), so grouping
         them visually with Stock is more honest than pinning them at
         the top. Note: this diverges from GD's ordering, which still
         has Work Orders at #2. See Ben's 2026-04-20 reorganisation. */
      { id: "br-movements", icon: "orders", l: "Movements" },
      /* BR Stock umbrella — three material leaves (Natural · Lab-Grown
         · Gems). Restructured 2026-05-26: the previous third level
         (Diamonds → Singles/Parcels) collapsed out — the page-level
         format-tab row (Singles | Parcels | Couples | Layouts) now
         owns the format choice. Sidebar shows what material you're
         looking at; the page shows the format. Old leaf ids (br-d-s,
         br-d-p, br-l-s, br-l-p, br-g-s, br-g-p) still resolve in
         page.tsx routing as legacy aliases, so Spotlight tips, RFID
         deep-links, and Settings drawer chips keep working. */
      {
        id: "br-stock",
        icon: "inventory",
        l: "Stock",
        expand: true,
        kids: [
          {
            id: "br-natural",
            icon: "diamond",
            l: "Diamonds",
            /* Signal merged from the old br-d-s + br-d-p leaves
               (3 new stones + 1 new parcel = 4 new items). One signal
               per leaf keeps the dot logic readable; severity override
               still works if a red signal is added later. */
            signals: [
              {
                count: 4,
                tone: "blue",
                tooltip: "New items added in the last 7 days",
                filter: "new",
                createdAt: daysAgoIso(2),
                clearMode: "age",
              },
            ],
          },
          {
            id: "br-lab",
            icon: "lab",
            l: "Lab-Grown",
          },
          {
            id: "br-gems",
            icon: "gem",
            l: "Gems",
            /* Single live signal: gems + gem parcels at a lab for
               certification (amber). The old blue "new items" signal was
               dropped — the amber at-lab signal always outranks it, so it
               never actually rendered; the live override drives the count. */
            signals: [
              {
                count: 2,
                tone: "amber",
                tooltip: "Gems at a lab for certification",
                filter: "at-lab",
              },
            ],
          },
        ],
      },
      /* Work Orders sits below Stock — cutting / re-cert / matching jobs
         operate on the stone inventory above.  Lower-volume than Movements
         in BR; grouping with Stock reflects actual workflow better than the
         old "pin at #2 for consistency" rule. */
      {
        id: "br-wo",
        icon: "production",
        l: "Work Orders",
        /* Count omitted on purpose — the live override only lights this up
           for REAL (operator-created) WOs past their expected return. Frozen
           demo fixtures never count as overdue, so on seed data it's hidden. */
        signals: [
          {
            tone: "amber",
            tooltip: "Work orders past their expected return",
            filter: "overdue",
          },
        ],
      },
      {
        id: "br-docs",
        icon: "docs",
        l: "Documents",
        signals: [
          {
            count: 1,
            tone: "red",
            tooltip: "1 document overdue",
            filter: "overdue",
          },
        ],
      },
      /* Books — the accounting leaves (bank / cash / crypto / journal /
         reconciliation / statements) collapse into ONE door; the screens become
         tabs inside it (src/ui/accounting/Books.tsx). One amber dot rolls up
         everything needing attention, wired LIVE in Chrome.tsx via
         SIGNAL_KEYS.brBooks. The per-ledger ids stay canonical (deep-links /
         Spotlight / dashboard tiles / signal seen-sets). 2026-07-02. */
      {
        id: "br-books",
        icon: "accounting",
        l: "Books",
        signals: [
          {
            count: 7,
            tone: "amber",
            tooltip: "Items needing attention in the books",
            /* "unmatched" — a token BankLedger actually implements: the badge
               click lands on the Books BANK tab pre-filtered to unmatched
               lines (recon items show their own count on the strip's
               Reconciliation tab). An unsupported token would render a false
               "Unmatched only" banner over an unfiltered list. */
            filter: "unmatched",
          },
        ],
      },
      /* Equipment is NOT a BR sidebar row — it's a tab INSIDE BR Books now (the
         asset register lives in the accounting door; Ben 2026-07-04, rarely
         used). Reachable via Books → Equipment, its `br-equip` deep-link, or
         Spotlight. See booksRegistry.ts (the `equip` tab, BR-only). */
    ],
  },
  {
    id: "oj",
    ...entityNames.oj,
    ch: [
      { id: "oj-dash", icon: "dash", l: "Overview" },
      /* New OJ rhythm (2026-04-20): Movements → Stock → Supplies → Work
         Orders.  Work Orders was previously pinned at #2 for production-
         first muscle memory, but it's been moved below Supplies because
         WOs CONSUME Stock + Supplies — placing the sources above the sink
         matches the actual mental model at the bench. Note: diverges from
         GD's ordering, which still has Work Orders at #2. */
      { id: "oj-movements", icon: "orders", l: "Movements" },
      /* SampleJewelryCo Stock — ONE menu for everything OJ holds to sell: finished
         jewelry / watches, mounts & findings (half-products), then OJ's own
         loose diamonds + colored gems below. The loose-stone screens REUSE the
         SampleTradingCo Singles / Parcels / Gems engine, entity-scoped to OJ and
         shown LEAN (no Rap pricing / DMDX / RapNet / Hartenstein / sieve). Route
         ids oj-natural / oj-lab / oj-gems resolve in page.tsx to
         BrStockMaterial entity="oj"; companyOfSection maps oj-* to "oj".
         Metals / Materials stay under the separate Supplies umbrella below.
         Unified into one "Stock" menu 2026-06-27 (Ben: not split into two). */
      {
        id: "oj-inv",
        icon: "inventory",
        l: "Stock",
        expand: true,
        kids: [
          { id: "oj-jew", icon: "jewels", l: "Jewels" },
          { id: "oj-watches", icon: "watches", l: "Watches" },
          {
            id: "oj-mnt",
            icon: "mountings",
            l: "Mountings",
            signals: [
              {
                count: 5,
                tone: "red",
                tooltip: "5 findings critically low stock",
                filter: "critical",
              },
            ],
          },
          { id: "oj-natural", icon: "diamond", l: "Diamonds" },
          { id: "oj-lab", icon: "lab", l: "Lab-Grown" },
          { id: "oj-gems", icon: "gem", l: "Gems" },
        ],
      },
      /* Supplies = everything the bench draws on that isn't sellable stock:
         production consumables (metals, materials) PLUS the atelier's own kit
         (Equipment — machines / tools / instruments / security gear). Findings
         merged into the "Mountings" row under Stock (2026-06-26). Equipment
         moved back in here 2026-07-04 (Ben) — it isn't a primary nav point.
         Uses the `materials` icon provisionally — a dedicated supplies
         glyph may replace it later. */
      {
        id: "oj-supplies",
        icon: "materials",
        l: "Supplies",
        expand: true,
        kids: [
          { id: "oj-met", icon: "metals", l: "Metals" },
          { id: "oj-mat", icon: "materials", l: "Materials" },
          /* Equipment — OJ's asset register. Entity-scoped to OJ via the oj-
             prefix (companyOfSection); the screen filters the shared equipment
             store to OJ items. Route id unchanged, so deep-links / Spotlight /
             signals keep resolving after the move under Supplies. */
          { id: "oj-equip", icon: "equipment", l: "Equipment" },
        ],
      },
      /* Catalog lifted just above Workshop 2026-06-27 — the re-orderable model /
         showcase library sits right above the floor it feeds (Ben, brainstorm). */
      { id: "oj-cat", icon: "collection", l: "Catalog" },
      /* Production folded BACK into SampleJewelryCo 2026-06-22 — reverses the
         2026-06-18 module lift-out. A top-level "Production" peer of SampleJewelryCo
         read as a separate company; it's OJ's own floor, so it lives here.
         Workshop (the board) + Work Orders are FLAT peers: Work Orders is a
         GENERAL operational queue (production + repair + shipping + lab), never
         a child of the production board. Legacy ids oj-prd / oj-wo unchanged so
         signals, Spotlight, dashboard deep-links + the activity log keep
         resolving. companyOfSection now maps them to "oj" (entity-scoped). */
      {
        id: "oj-prd",
        icon: "production",
        l: "Workshop",
        signals: [
          {
            count: 2,
            tone: "red",
            tooltip: "2 late production cards",
            filter: "late",
          },
        ],
      },
      { id: "oj-wo", icon: "workorders", l: "Work Orders" },
      /* Atelier files — the auto-filing home: files the casting→Drive agent filed
         from email + WhatsApp, plus the few it wasn't sure about. OJ-scoped
         (companyOfSection maps oj- prefix → "oj"). No sidebar signal yet — the
         "needs a look" count is shown in-screen; a live badge waits on the agent
         backend feeding a real count. See briefs/captures/
         2026-06-26-casting-confirm-queue-home.md. */
      { id: "oj-atelier-files", icon: "atelierFiles", l: "Atelier files" },
      /* Auctions = a SALES CHANNEL inside SampleJewelryCo, not a mini-ERP
         (documents-hub-channel-filter, 2026-06-23). Auction-native VERBS —
         Overview · Lots · Marketplaces · Consignments · Settlement. The NOUNS it
         produces still fold into the OJ hubs: documents → OJ Documents (Source:
         Auctions), money → OJ Books. Consignments + Settlement got their sidebar
         doors back (2026-07-02) — the two most complete flows, previously
         reachable only from the Auctions Overview.
         auc-* ids unchanged; companyOfSection maps oj-auc + auc-* to "oj". */
      {
        id: "oj-auctions",
        icon: "auction",
        l: "Auctions",
        expand: true,
        kids: [
          { id: "auc-overview", icon: "dash", l: "Overview" },
          {
            id: "oj-auc",
            icon: "auction",
            l: "Lots",
            signals: [
              {
                count: 1,
                tone: "gray",
                tooltip: "Auctions ending soon",
                filter: "ending",
              },
            ],
          },
          { id: "auc-marketplaces", icon: "globe", l: "Marketplaces" },
          /* The two most complete auction flows keep their sidebar doors — they
             were fully built, then lost their rows in the 2026-06-23 lean-out and
             became reachable only via Overview cards. Real route ids resolve in
             page.tsx (verified 2026-07-02). */
          { id: "auc-consignments", icon: "docs", l: "Consignments" },
          { id: "auc-settlement", icon: "cash", l: "Settlement" },
        ],
      },
      {
        id: "oj-docs",
        icon: "docs",
        l: "Documents",
        signals: [
          {
            count: 1,
            tone: "amber",
            tooltip: "1 document pending KYC",
            filter: "kyc",
          },
        ],
      },
      /* Books — same collapse as SampleTradingCo: one door, tabs inside (Bank /
         Cash / Crypto / Gold / Journal / Reconciliation / Statements). Live
         rollup dot via SIGNAL_KEYS.ojBooks; per-ledger ids stay canonical. */
      {
        id: "oj-books",
        icon: "accounting",
        l: "Books",
        signals: [
          {
            count: 4,
            tone: "amber",
            tooltip: "Items needing attention in the books",
            /* "unmatched" — a token BankLedger actually implements: the badge
               click lands on the Books BANK tab pre-filtered to unmatched
               lines (recon items show their own count on the strip's
               Reconciliation tab). An unsupported token would render a false
               "Unmatched only" banner over an unfiltered list. */
            filter: "unmatched",
          },
        ],
      },
      /* Equipment moved UP under the Supplies umbrella 2026-07-04 (Ben) — it's
         no longer a flat company leaf here. See oj-supplies.kids above. */
      /* OJ's storefronts moved to the dedicated cross-entity "sites" group
         (2026-06-22) — see below. They keep their oj-site-* ids so
         companyOfSection maps them to "oj" and scope-gating still holds. */
    ],
  },
  /* Production + Auctions were top-level MODULES (2026-06-18 lift-out); folded
     BACK into SampleJewelryCo 2026-06-22 (they read as separate companies as peers).
     See the oj group above for their new home. The `sites` cross-entity group
     below is the only non-entity top-level section now. */
  /* SampleRetailCo is REMOVED from the sidebar until its build is real — a
     permanently-greyed placeholder block is noise, not a roadmap (2026-07-02).
     Its routes + screens stay: gd-* ids still resolve in page.tsx for
     deep-links / Spotlight, and companyOfSection still maps gd-* → "gd". The
     group returns the day SampleRetailCo goes live. gdparis.com stays visible under
     the Sites group below. */
  /* ═══ SITES — dedicated cross-entity section (2026-06-22) ═══
     All storefronts pulled OUT of the per-entity trees into ONE control room,
     pinned at the very bottom (sites = admin/monitoring). `crossEntity: true`
     (NOT module:true): the group always renders for someone with sites in
     scope, but Sidebar scope-filters its direct children per company via
     companyOfSection — a GD-only operator sees only gdparis.com, an OJ operator
     only OJ's storefronts, admin sees all, and an operator with no sites in
     scope (e.g. BR) doesn't see the section at all.

     FLATTENED 2026-06-22: the per-company sub-group wrappers (oj-sites /
     gd-sites) were dropped — every site is now a DIRECT child, listed by
     company (OJ block, then GD) without headers. Scope-gating is unchanged
     because it keys off each leaf's entity-prefix id (oj-site-* / gd-site-*),
     not the old visual nesting. Leaves keep their ids so the route guard +
     Spotlight stay scoped and each still opens the SiteDashboard preselected.

     The first child is the group OVERVIEW — "Traffic" (route id `site-analytics`,
     relocated here from a top-level slot). `overview: true` means it's shown
     whenever the group is visible and is NOT entity-scope filtered; its
     owner gate (canViewCockpit) is applied by the renderer in Sidebar.tsx. */
  {
    id: "sites",
    n: "Sites",
    s: "WEB",
    crossEntity: true,
    ch: [
      /* Renamed "Overview" → "Traffic" (2026-07-02): six sidebar rows were all
         called "Overview"; this one is the cross-site traffic dashboard. Route
         id `site-analytics` unchanged. */
      { id: "site-analytics", icon: "reports", l: "Traffic", overview: true },
      { id: "oj-site-onlyjewels",      icon: "globe", l: "onlyjewels.com" },
      { id: "oj-site-ajediam",         icon: "globe", l: "ajediam.com" },
      {
        id: "oj-site-hartenstein",
        icon: "globe",
        l: "hartenstein-diamonds.com",
        signals: [
          {
            count: 1,
            tone: "amber",
            tooltip: "Failed Shopify webhook deliveries",
            filter: "webhook-failed",
          },
        ],
      },
      { id: "oj-site-antwerpateliers", icon: "globe", l: "antwerpateliers.com" },
      { id: "oj-site-realgems",        icon: "globe", l: "realgems.com" },
      { id: "oj-site-antwerpdiamonds", icon: "globe", l: "antwerp-diamonds.com" },
      { id: "oj-site-vhey",            icon: "globe", l: "vheny.com" },
      { id: "gd-site-gdparis",         icon: "globe", l: "gdparis.com" },
    ],
  },
];

/* ─── Company access map (left-nav + route gate) ───
   Which LEGAL ENTITY (br/oj/gd) a section id books to — drives the scope gate.
   Done by company PREFIX, NOT an entityNav walk: many company boards are live
   route aliases that don't appear as nav leaves (BR-stock formats `br-d-s` /
   `br-d-p` / `br-l-s` …, the OJ catalog `oj-col`, the jewelry stock boards
   `oj-jew` / `oj-mnt` …, all routed in src/app/page.tsx) — a tree-only map
   would leave those UNGATED so a hand-typed `?section=br-d-s` would open the
   restricted BR board (Codex review catch). So ANY `br-/oj-/gd-` section is
   that company, EXCEPT the MODULE routes (Auctions/Production), whose child ids
   book to SampleJewelryCo and start with `oj-` (oj-prd / oj-wo / oj-auc) but are a
   function section every operator may reach — collected from the `module`
   groups and excluded. */
let MODULE_SECTIONS: Set<string> | null = null;
function buildModuleSections(): Set<string> {
  const set = new Set<string>();
  const walk = (kids: EntityNavChild[]): void => {
    for (const k of kids) {
      set.add(k.id);
      if (k.expand) walk(k.kids);
    }
  };
  for (const group of entityNav) {
    if (!group.module) continue;
    set.add(group.id);
    walk(group.ch);
  }
  return set;
}

/** The legal entity (br/oj/gd) a sidebar section belongs to, or null when the
 *  section is a Desk/admin screen, a group container, or unknown — i.e. never
 *  gated by entity scope. Pair with navAllowedEntities() (src/data/users.ts) to
 *  gate the left nav + the active-section route + Spotlight.
 *
 *  2026-06-22: with Auctions/Production folded back into SampleJewelryCo there are no
 *  MODULE_SECTIONS, so Workshop / Work Orders / Lots (oj-prd / oj-wo / oj-auc)
 *  now resolve to "oj" via the prefix below — OJ-scoped, not open-to-all. The
 *  auc-* sub-surfaces (Marketplaces / Consignments / Settlement / Documents)
 *  carry no entity prefix, so they're mapped to "oj" explicitly — else they'd
 *  stay open-to-all and a non-OJ operator could deep-link them. */
export function companyOfSection(sectionId: string): EntityId | null {
  if (!MODULE_SECTIONS) MODULE_SECTIONS = buildModuleSections();
  if (MODULE_SECTIONS.has(sectionId)) return null; // back-compat: empty set now
  if (sectionId === "br" || sectionId === "oj" || sectionId === "gd") {
    return sectionId;
  }
  // Auctions sub-surfaces book into SampleJewelryCo (their ids carry no entity prefix).
  if (/^auc-/.test(sectionId)) return "oj";
  const m = /^(br|oj|gd)-/.exec(sectionId);
  return m ? (m[1] as EntityId) : null;
}

/** The direct children of a top-level group the given operator may see. For a
 *  normal entity group the whole group is gated upstream, so every child passes.
 *  For a `crossEntity` group (Sites) each SITE child is scope-filtered by its
 *  OWNING company via companyOfSection — an OJ-only operator sees only OJ's
 *  storefronts, a GD-only operator only gdparis.com, admin (allowed === null)
 *  sees all. An `overview` child (e.g. the "Traffic" leaf) is the group's own
 *  overview, not a company member, so it's ALWAYS kept here when the group
 *  renders (any capability gate on it — canViewCockpit for Traffic — is applied
 *  by the Sidebar renderer). The hide-empty check lives in isTopSectionVisible,
 *  which ignores overview children so the section never appears on Traffic
 *  alone. Used for render + the collapsed rollup dot. */
export function visibleChildrenForScope(
  group: EntityNavGroup,
  allowed: readonly string[] | null,
): EntityNavChild[] {
  if (!group.crossEntity || allowed === null) return group.ch;
  return group.ch.filter((child) => {
    if (child.overview) return true;
    const co = companyOfSection(child.id);
    return co !== null && allowed.includes(co);
  });
}

/** Should a top-level section appear at all for an operator with `allowed`
 *  company scope (null = admin → everything)? Entity groups show only when the
 *  operator is scoped to them; a `crossEntity` group (Sites) shows only when the
 *  operator has ≥1 in-scope child (so a BR-only operator — no storefronts — gets
 *  no empty Sites section); the legacy `module` flag (unused now) always shows.
 *  Shared by the left sidebar AND Account → Sidebar-visibility so the two can
 *  never drift (a section you can SEE must also be one you can hide/show). */
export function isTopSectionVisible(
  group: EntityNavGroup,
  allowed: readonly string[] | null,
): boolean {
  if (group.module) return true;
  if (group.crossEntity) {
    if (allowed === null) return true;
    /* Count only real, entity-scoped SITE children — an `overview` leaf (Traffic)
       must NOT make the section appear on its own, so a BR-only operator (no
       storefronts) still sees no Sites section. */
    return group.ch.some((child) => {
      if (child.overview) return false;
      const co = companyOfSection(child.id);
      return co !== null && allowed.includes(co);
    });
  }
  return allowed === null || allowed.includes(group.id);
}

/* ─── Rollup helpers ───
   Entity and group headers show a colored dot (no number) summarising the
   highest-severity signal across their descendants. Severity priority:
   red > amber > blue > gray. */

const TONE_PRIORITY: Record<NavTone, number> = {
  red: 3,
  amber: 2,
  blue: 1,
  gray: 0,
};

/** Signal overrides delivered by Chrome — allows live-data signals like
    Inbox to replace their static count with a derived value, or hide
    themselves entirely when nothing is left to show. Keyed by nav id. */
export type SignalOverride = { count?: number; hide?: boolean };
export type SignalOverrides = Record<string, SignalOverride>;

/** Should this signal contribute to rollups / render, given cleared IDs
    and the configured new-item window?

    Filtering rules (only blue signals are affected):
    1. clearMode "visit": hidden if the nav id is in the cleared set.
    2. clearMode "age" (or default when createdAt is set): hidden if the
       age in days exceeds `windowDays` (the N-day new-item rule).
    3. clearMode "item": always visible at sidebar level. Chrome drives
       visibility via signal overrides (when count reaches 0, override
       hides the signal).

    Red/amber/gray signals always render regardless of window or cleared set. */
export function isSignalVisible(
  id: string,
  signal: NavSignal,
  cleared: ReadonlySet<string>,
  windowDays: number = Infinity,
): boolean {
  const mode =
    signal.clearMode ?? (signal.createdAt ? "age" : "visit");
  if (signal.tone === "blue") {
    if (mode === "visit" && cleared.has(id)) return false;
    if (mode === "age" && signal.createdAt) {
      const ageMs = Date.now() - new Date(signal.createdAt).getTime();
      const ageDays = ageMs / (1000 * 60 * 60 * 24);
      if (ageDays > windowDays) return false;
    }
    // "item" mode: target-screen-driven visibility handled at Chrome level.
  }
  return true;
}

/** Pick the highest-severity VISIBLE signal from a nav item's signals
    array. Red > amber > blue > gray. Returns undefined if no signal is
    visible. This is the "severity override" rule — a critical signal
    always outranks an informational one for the badge display. */
export function pickTopSignal(
  id: string,
  signals: NavSignal[] | undefined,
  cleared: ReadonlySet<string>,
  windowDays: number = Infinity,
): NavSignal | undefined {
  if (!signals || signals.length === 0) return undefined;
  let top: NavSignal | undefined;
  for (const s of signals) {
    if (!isSignalVisible(id, s, cleared, windowDays)) continue;
    if (!top || TONE_PRIORITY[s.tone] > TONE_PRIORITY[top.tone]) {
      top = s;
    }
  }
  return top;
}

/** Recursively collect every visible signal's tone from a nav subtree.
    `overrides` lets a live Chrome signal suppress a leaf: when a leaf's
    override is `hide`, its static tone no longer feeds the parent rollup
    dot — so a header dot reflects the real, live state, not a frozen seed. */
function collectTones(
  children: EntityNavChild[],
  cleared: ReadonlySet<string>,
  windowDays: number,
  out: NavTone[],
  overrides: SignalOverrides = {},
): void {
  for (const child of children) {
    if (child.signals && !overrides[child.id]?.hide) {
      for (const s of child.signals) {
        if (isSignalVisible(child.id, s, cleared, windowDays)) {
          out.push(s.tone);
        }
      }
    }
    if ("kids" in child && child.kids) {
      collectTones(child.kids, cleared, windowDays, out, overrides);
    }
  }
}

/** Walk an entity's full child tree (children + any expanded-group kids)
    and return the highest-severity tone found across every visible
    signal, or null if none. Cleared signals and signals past the
    new-item window are filtered out. Recurses into nested groups. */
export function rollupFromChildren(
  children: EntityNavChild[],
  cleared: ReadonlySet<string> = new Set(),
  windowDays: number = Infinity,
  overrides: SignalOverrides = {},
): NavTone | null {
  const tones: NavTone[] = [];
  collectTones(children, cleared, windowDays, tones, overrides);
  if (tones.length === 0) return null;
  return tones.reduce(
    (max, t) => (TONE_PRIORITY[t] > TONE_PRIORITY[max] ? t : max),
    tones[0],
  );
}

/** Walk a group's kids and return the highest-severity tone found across
    every visible signal. Recurses into nested groups. */
export function rollupFromKids(
  kids: EntityNavChild[],
  cleared: ReadonlySet<string> = new Set(),
  windowDays: number = Infinity,
  overrides: SignalOverrides = {},
): NavTone | null {
  const tones: NavTone[] = [];
  collectTones(kids, cleared, windowDays, tones, overrides);
  if (tones.length === 0) return null;
  return tones.reduce(
    (max, t) => (TONE_PRIORITY[t] > TONE_PRIORITY[max] ? t : max),
    tones[0],
  );
}

/** Recursively search a child subtree for a matching id and return its
    signals array. Returns undefined if not found. */
function findSignalsInTree(
  id: string,
  children: EntityNavChild[],
): NavSignal[] | undefined {
  for (const child of children) {
    if (child.id === id) return child.signals;
    if ("kids" in child && child.kids) {
      const found = findSignalsInTree(id, child.kids);
      if (found) return found;
    }
  }
  return undefined;
}

/** Look up the full signals array for a nav id (standalone + desk + entity tree).
    Chrome uses this to iterate on visit and clear any visit-mode blues. */
export function findSignalsById(id: string): NavSignal[] {
  const soItem = standaloneNav.find((s) => s.id === id);
  if (soItem?.signals) return soItem.signals;
  const deskItem = deskNav.find((d) => d.id === id);
  if (deskItem?.signals) return deskItem.signals;
  for (const entity of entityNav) {
    const found = findSignalsInTree(id, entity.ch);
    if (found) return found;
  }
  return [];
}

/** Recursively search a child subtree for a matching id and return the
    labelled ancestry, e.g. "BR · Stock · Diamonds · Singles". */
function findLabelInTree(
  id: string,
  children: EntityNavChild[],
  ancestry: string[],
): string | undefined {
  for (const child of children) {
    const next = [...ancestry, child.l];
    if (child.id === id) return next.join(" · ");
    if ("kids" in child && child.kids) {
      const found = findLabelInTree(id, child.kids, next);
      if (found) return found;
    }
  }
  return undefined;
}

/** Hand-mapped breadcrumb labels for route ids that page.tsx renders but
    the tree walk can't label. Three live families: screens with no tree
    ancestry (Account), rows merged away whose routes stayed live (oj-fnd),
    and PARKED sections whose sidebar rows are gone but whose routes still
    render (Appointments 2026-07-08 · the SampleRetailCo group 2026-07-02). Three
    keys (settings, cockpit, sf-opps) are shadowed fallbacks — their rows
    sit in the trees today and win the lookup; the entries only catch the
    id if the row ever leaves again.
    Two consumers: findLabelById labels their deep-links, and
    scripts/check-knowledge-base.ts treats the key-set as valid screen refs —
    parking a section must NOT rot its Knowledge Base content. Park or
    un-park here and both follow. */
export const OFF_NAV_ROUTE_LABELS: Readonly<Record<string, string>> = {
  settings: "Settings",
  cockpit: "Cockpit",
  "sf-account": "Account",
  /* sf-opps now lives in the SampleTradingCo group as "Trade" (moved from Desk
     2026-07-12) — the nav row wins the lookup and findLabelById resolves
     "BR · Trade" via the tree walk; this entry stays as a harmless fallback.
     Appointments STAYS parked but is a live route id — label its deep-links by
     hand until the row returns (mirrors the SampleRetailCo parked-routes handling
     below). */
  "sf-opps": "Trade",
  appointments: "Appointments",
  /* oj-fnd lost its own nav row when Findings merged into the
     "Mountings" section (2026-06-26) but stays a live route id;
     resolve it to the merged section label. */
  "oj-fnd": "Mountings",
  /* SampleRetailCo is parked (group removed 2026-07-02) but its routes still
     resolve — label the deep-links by hand until the group returns. */
  "gd-bank": "GD · Bank Ledger",
  "gd-cash": "GD · Cash Ledger",
  "gd-journal": "GD · Journal",
  "gd-recon": "GD · Reconciliation",
  "gd-reports": "GD · Statements",
  "gd-dash": "GD · Overview",
  "gd-wo": "GD · Work Orders",
  "gd-movements": "GD · Movements",
  "gd-inv": "GD · Inventory",
  "gd-docs": "GD · Documents",
};

/** Resolve a nav id into a human-readable breadcrumb label. Used by the
    Knowledge Base's "Jump to" chips so readers see "BR · Stock · Singles
    · br-d-s" instead of a bare id. Returns the id itself as fallback. */
export function findLabelById(id: string): string {
  const so = standaloneNav.find((s) => s.id === id);
  if (so) return so.label;
  const desk = deskNav.find((d) => d.id === id);
  if (desk) return desk.label;
  for (const entity of entityNav) {
    /* Use the short code (BR / OJ / GD) as the ancestry prefix so chips
       stay compact — "BR · Stock · Singles" beats "SampleTradingCo · Stock
       · Singles" by a wide margin. */
    const found = findLabelInTree(id, entity.ch, [entity.s]);
    if (found) return found;
  }
  /* Off-nav screens (Settings / parked routes / merged-away rows) — see
     OFF_NAV_ROUTE_LABELS above. The BR/OJ per-ledger ids collapsed into the
     Books door (2026-07-02) but stay live route ids (a deep-link opens Books
     on that tab) — their breadcrumbs DERIVE from the Books registry, so a
     tab rename/add follows automatically. */
  return OFF_NAV_ROUTE_LABELS[id] ?? booksLabelFor(id) ?? id;
}

/** Walk the Desk nav items and return the highest-severity tone
    found across every visible signal, or null if none. Used for the
    collapsed Desk section header rollup dot. */
export function rollupFromDesk(
  cleared: ReadonlySet<string> = new Set(),
  windowDays: number = Infinity,
  overrides: SignalOverrides = {},
): NavTone | null {
  const tones: NavTone[] = [];
  for (const item of deskNav) {
    if (item.signals && !overrides[item.id]?.hide) {
      for (const s of item.signals) {
        if (isSignalVisible(item.id, s, cleared, windowDays)) {
          tones.push(s.tone);
        }
      }
    }
  }
  if (tones.length === 0) return null;
  return tones.reduce(
    (max, t) => (TONE_PRIORITY[t] > TONE_PRIORITY[max] ? t : max),
    tones[0],
  );
}

/* Site nav ids are first-class leaves directly under the cross-entity "sites"
   group (flattened 2026-06-22 — no per-company sub-groups), led by the
   "Traffic" overview leaf (id site-analytics). The previous `sfSites` data map
   was dead (drifted from STOREFRONTS) and has been removed. Source of truth for
   site metadata is STOREFRONTS in src/data/collections.ts. */
