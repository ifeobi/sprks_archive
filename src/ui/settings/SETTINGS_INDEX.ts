
/* ═══ SETTINGS_INDEX — the canonical settings registry ═══════════════
   ONE source of truth for every settings tab. Drives THREE surfaces so
   they can never drift apart (locked 2026-06-19,
   briefs/settings-ops-drawer-architecture.md §9; unified into ONE home
   2026-06-21, briefs/settings-unify-one-home-2026-06-21.md):

   1. The single Settings front door (SettingsHub) — ONE menu that mirrors the
      app sidebar (Desk · BR · OJ · GD · Sites · Company), searchable. As of
      2026-06-23 (briefs/settings-one-menu-2026-06-23.md) the on-screen grouping
      is derived by `settingsTree.ts` (`hubHome`), NOT the `pane`/`area`/
      `companyGroup` fields directly. Those fields stay below and remain the
      source of truth for the ACCESS gate (`canSeeHubEntry` reads `pane`) and
      for legacy deep-links — they just no longer paint a Configure/Company
      pane toggle or an entity filter.
   2. Spotlight settings search ("type a setting name → jump to its
      panel"). `label` + `keywords` are the search blob.
   3. Reverse-direction chips on KB concepts (`kbConcept` → "Open this
      setting →" deep-links back here).

   The actual panel for each entry is rendered by the shared resolver in
   `settingsPanels.tsx` (keyed by module + tab) — both this registry and
   the per-screen ⚙ drawers render through that one resolver, so the
   component wiring never forks.

   ── The `pane` field (2026-06-21; NAV superseded 2026-06-23) ──
   The Configure/Company panes are no longer a NAV control (the one menu
   replaced them), but `pane` still drives ACCESS exactly as before:
   • CONFIGURE rows = how a working area behaves day-to-day. Open to section
     leads (their section-lane rows); admin-lane rows show only to admins.
   • COMPANY rows = set up / run the company. Admin-only (canViewOperations);
     Payroll additionally gated by canRunPayroll. (Absorbed the retired
     separate admin screen.)

   Keep entries narrow: one row per drawer-tab pair the user can actually
   search for. Don't index micro-options inside a section — that's noise. */

export type SettingsArea = "desk" | "stock" | "money" | "admin";
export type SettingsEntityScope = "br" | "oj" | "gd" | "all";
export type SettingsLane = "personal" | "section" | "admin";

/** Which top-level pane a setting lives in. */
export type SettingsPane = "configure" | "company";

/** Company-setup left-rail groups (only used when pane === "company"). */
export type CompanyGroup =
  | "status"
  | "people"
  | "companies"
  | "accounting"
  | "risk"
  | "connections"
  | "automation"
  | "devices"
  | "workspace";

export type SettingsIndexEntry = {
  /** Nav id to route to before opening the drawer. */
  screen: string;
  /** Drawer tab id to pre-select once the drawer opens. */
  tab: string;
  /** Primary search term — the way the user thinks of this setting. */
  label: string;
  /** Sub-label shown under the search result (e.g. "Inbox settings"). */
  drawerLabel: string;
  /** Top-level pane (Configure = section behaviour · Company = run the co). */
  pane: SettingsPane;
  /** Configure-pane left-rail group. (Company-pane rows use companyGroup.) */
  area: SettingsArea;
  /** Company-pane left-rail group. Required when pane === "company". */
  companyGroup?: CompanyGroup;
  /** Which entity's books/scope this setting belongs to. `all` =
      company-neutral (shows under every entity filter chip). */
  entityScope: SettingsEntityScope;
  /** Who may EDIT this setting. `personal` lives on the Account page (not
      indexed here); `section` = an area lead tunes it; `admin` = owner
      only. Gates section-lead access (Configure pane). */
  permissionLane: SettingsLane;
  /** Read-only visibility lane (2026-06-23, settings-readonly-with-lock).
      When `"shared"`, an operator who CAN'T edit this setting still SEES it
      READ-ONLY (greyed + locked) instead of it being hidden — for shared
      framework config that isn't a secret (VAT, document numbering/types/
      issuer, policies, trust/fraud rules, FX, reconciliation, regional
      defaults, icons). ABSENT = restricted: hidden unless the user can edit
      it (FAIL-CLOSED — a new admin setting that forgets this flag stays
      hidden, never leaks). Only meaningful on `admin`-lane rows; section/
      personal rows are already visible + editable to anyone who reaches them.
      Read by `settingAccessLevel` in settingsAccess.ts. */
  viewLane?: "shared";
  /** Optional alternate search terms. */
  keywords?: string[];
  /** Optional KB concept id this setting documents. Drives the drawer
      header chip's "About …" link AND the reverse-direction chip. */
  kbConcept?: string;
};

export const SETTINGS_INDEX: SettingsIndexEntry[] = [
  /* ══════════════════════════════════════════════════════════════════
     CONFIGURE — how each working area behaves (day-to-day; section lead)
     ══════════════════════════════════════════════════════════════════ */

  /* ── Desk ── */
  { screen: "inbox",        tab: "channels",  label: "Channel routing",   drawerLabel: "Inbox settings",         pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["whatsapp", "email", "imap", "sms", "channel", "routing", "channels", "default owner", "new chats", "line owner"], kbConcept: "channels" },
  { screen: "inbox",        tab: "voice",     label: "Phone & Voice",     drawerLabel: "Inbox settings",         pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["phone", "voice", "call", "calls", "incoming call", "ring", "didww", "simulate call", "phone line", "voicemail", "phone cost", "call cost", "phone bill", "number rent", "auto top-up", "auto refill", "auto-recharge", "balance", "outbound calling"], kbConcept: "channels" },
  { screen: "inbox",        tab: "voice",     label: "Your softphone",    drawerLabel: "Inbox settings",         pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["softphone", "sip", "extension", "answer in browser", "browser phone", "sip login", "register", "webrtc", "answer here"], kbConcept: "channels" },
  { screen: "inbox",        tab: "drafts",    label: "AI drafts",         drawerLabel: "Inbox settings",         pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["ai", "draft", "auto-reply", "suggest"],         kbConcept: "ai-suggest-first" },
  { screen: "inbox",        tab: "status",    label: "Inbox status colors", drawerLabel: "Inbox settings",       pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["color", "tone", "row colour", "status tones", "row color"], kbConcept: "stone-statuses" },
  { screen: "sf-pipe",      tab: "stages",    label: "Pipeline stages",   drawerLabel: "Inquiries settings",     pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["stage", "kanban", "pipeline", "column"],        kbConcept: "inquiries" },
  { screen: "sf-pipe",      tab: "blockers",  label: "Blockers",          drawerLabel: "Inquiries settings",     pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["block", "stuck", "deal-blocker"] },
  { screen: "sf-opps",      tab: "matching",  label: "Trade matching", drawerLabel: "Trade settings",      pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["match", "ai-match", "stone-match", "opportunity", "opportunities", "outreach", "trade", "deals"], kbConcept: "opportunities" },
  { screen: "appointments", tab: "appts",     label: "Appointment types", drawerLabel: "Appointments settings",  pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["meeting", "appt", "calendar"],                  kbConcept: "appointments" },
  { screen: "contacts",     tab: "contacts",  label: "Contact fields",    drawerLabel: "Contacts settings",      pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["kyc", "contact", "field"],                      kbConcept: "contacts" },
  { screen: "contacts",     tab: "risk",      label: "KYC risk rules",    drawerLabel: "Contacts settings",      pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["risk", "kyc-risk", "tier", "flag", "contact risk"] },
  { screen: "contacts",     tab: "doctypes",  label: "KYC document types", drawerLabel: "Contacts settings",     pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["kyc-docs", "id-doc", "passport", "id document"], kbConcept: "documents" },
  { screen: "contacts",     tab: "contacts",  label: "Portal link templates", drawerLabel: "Contacts settings",  pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["portal", "whatsapp", "template", "update-link", "send-link", "self-service"], kbConcept: "customer-portal" },
  { screen: "sf-dash",      tab: "targets",   label: "Sales targets",     drawerLabel: "Sales overview settings", pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["kpi", "target", "goal"] },
  { screen: "operations",   tab: "sales-desk-availability", label: "Sales desk availability", drawerLabel: "Sales desk", pane: "configure", area: "desk", entityScope: "all", permissionLane: "section", keywords: ["availability", "sales desk", "hours", "online", "presence", "rota", "who is on"] },

  /* ── Stock · Diamonds (BR) ── */
  { screen: "br-d-s", tab: "shapes",        label: "Diamond shapes",       drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["shape", "round", "princess", "cushion"] },
  { screen: "br-d-s", tab: "color",         label: "Color grades",         drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["color", "d-z", "fancy"] },
  { screen: "br-d-s", tab: "clarity",       label: "Clarity grades",       drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["clarity", "vs", "vvs", "if"] },
  { screen: "br-d-s", tab: "fluorescence",  label: "Fluorescence",         drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["fluor", "fluorescence"] },
  { screen: "br-d-s", tab: "proportions",   label: "Proportions",          drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["depth", "table", "cut"] },
  { screen: "br-d-s", tab: "statuses",      label: "Stone statuses",       drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["status", "lifecycle", "avl", "wrk"], kbConcept: "stone-statuses" },
  { screen: "br-d-s", tab: "stock-ids",     label: "Stock IDs",            drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["stock-id", "sku", "id-format"] },
  { screen: "br-d-s", tab: "work-services", label: "Work services",        drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["polish", "lab-service", "treatment"] },
  { screen: "br-d-s", tab: "company-transfers", label: "Company transfers", drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "admin", keywords: ["intercompany", "transfer price", "margin", "vat", "intra-eu", "sister company", "onlyjewels", "gdparis"] },
  { screen: "br-d-s", tab: "labs",          label: "Grading labs",         drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["gia", "igi", "hrd", "lab"] },
  { screen: "br-d-s", tab: "grades",        label: "Cut grades",           drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["cut", "grade", "excellent"] },
  { screen: "br-d-s", tab: "bgm",           label: "BGM",                  drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["bgm", "brown-green-milky"] },
  { screen: "br-d-p", tab: "quality",       label: "Parcel quality",       drawerLabel: "Parcels settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["parcel", "quality", "tier"] },
  { screen: "br-d-p", tab: "sizes",         label: "Parcel sizes",         drawerLabel: "Parcels settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["size", "parcel-size"] },
  { screen: "br-l-s", tab: "lab-origin",    label: "Lab origin",           drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["hpht", "cvd", "lab-grown", "origin"] },

  /* ── Stock · Gems (BR) ── */
  { screen: "br-g-s", tab: "species",       label: "Gem species",          drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["sapphire", "ruby", "emerald", "species"] },
  { screen: "br-g-s", tab: "trade-colours", label: "Trade colours",        drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["padparadscha", "pigeon-blood", "trade-name"] },
  { screen: "br-g-s", tab: "origins",       label: "Origins",              drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["mogok", "kashmir", "origin"] },
  { screen: "br-g-s", tab: "treatments",    label: "Treatments",           drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["heat", "oil", "treatment"] },
  { screen: "br-g-s", tab: "statuses",      label: "Gem statuses",         drawerLabel: "Singles settings",          pane: "configure", area: "stock", entityScope: "br", permissionLane: "section", keywords: ["status", "lifecycle"], kbConcept: "stone-statuses" },

  /* ── Stock · Jewels (OJ) ── */
  { screen: "oj-prd", tab: "workflows",  label: "Production workflows",  drawerLabel: "Production settings",       pane: "configure", area: "stock", entityScope: "oj", permissionLane: "section", keywords: ["workflow", "process", "stages"], kbConcept: "work-orders" },
  { screen: "oj-prd", tab: "operations", label: "Operations",            drawerLabel: "Production settings",       pane: "configure", area: "stock", entityScope: "oj", permissionLane: "section", keywords: ["op", "operation", "step"] },
  { screen: "oj-prd", tab: "lanes",      label: "Production lanes",      drawerLabel: "Production settings",       pane: "configure", area: "stock", entityScope: "oj", permissionLane: "section", keywords: ["lane", "line", "swimlane"] },
  { screen: "oj-prd", tab: "qc",         label: "QC checkpoints",        drawerLabel: "Production settings",       pane: "configure", area: "stock", entityScope: "oj", permissionLane: "section", keywords: ["qc", "quality-control", "inspect"] },
  { screen: "oj-prd", tab: "job-types",  label: "Job Types",             drawerLabel: "Production settings",       pane: "configure", area: "stock", entityScope: "oj", permissionLane: "section", keywords: ["job-type", "template", "sla", "base-days", "rush", "casting", "batch", "recipe"] },
  { screen: "oj-prd", tab: "metals",     label: "Metals",                drawerLabel: "Production settings",       pane: "configure", area: "stock", entityScope: "oj", permissionLane: "section", keywords: ["metal", "gold", "karat", "18k", "14k", "platinum", "two-tone", "bicolor", "alloy"] },
  { screen: "oj-prd", tab: "brands",     label: "Brands",                drawerLabel: "Production settings",       pane: "configure", area: "stock", entityScope: "oj", permissionLane: "section", keywords: ["brand", "white-label", "oj", "aa", "aj", "gd", "ajediam", "antwerp"] },
  { screen: "oj-jew", tab: "pricing",    label: "Jewel pricing",         drawerLabel: "Stock settings",            pane: "configure", area: "stock", entityScope: "oj", permissionLane: "section", keywords: ["price", "markup", "cost-plus"] },

  /* ── Money · Documents (templates/terms/shipping doc — the section knobs) ── */
  { screen: "br-docs", tab: "templates", label: "PDF templates",        drawerLabel: "Documents settings",        pane: "configure", area: "money", entityScope: "all", permissionLane: "section", keywords: ["template", "pdf", "layout"] },
  { screen: "br-docs", tab: "terms",     label: "Payment terms",        drawerLabel: "Documents settings",        pane: "configure", area: "money", entityScope: "all", permissionLane: "section", keywords: ["terms", "net", "due-date"] },
  { screen: "br-docs", tab: "shipping",  label: "Shipping doc types",   drawerLabel: "Documents settings",        pane: "configure", area: "money", entityScope: "all", permissionLane: "section", keywords: ["dn", "rn", "ss", "carrier", "ship", "shipping document"], kbConcept: "movements" },

  /* ── Money · Cockpit (section knobs) ── */
  /* The "Cockpit chart" tab was retired 2026-07-18 (ERP audit #5): it was a
     second, non-persisting chart-of-accounts editor (a placebo that toasted
     "Created/Updated/Deleted" but saved nothing). The real editor is the
     admin-lane Operations → "Chart of accounts". */
  { screen: "cockpit", tab: "channels", label: "Channel visibility",   drawerLabel: "Cockpit settings",          pane: "configure", area: "money", entityScope: "all", permissionLane: "section", keywords: ["breakdown", "currency-pair", "channels", "aggregation", "rollup"], kbConcept: "channels" },
  { screen: "cockpit", tab: "alerts",   label: "Alert thresholds",     drawerLabel: "Cockpit settings",          pane: "configure", area: "money", entityScope: "all", permissionLane: "section", keywords: ["alert", "threshold", "trigger"], kbConcept: "signals" },
  { screen: "cockpit", tab: "exports",  label: "Exports",              drawerLabel: "Cockpit settings",          pane: "configure", area: "money", entityScope: "all", permissionLane: "section", keywords: ["export", "csv", "report"] },

  /* ── Money · Auctions (bid steps = the section knob; money terms are Company) ── */
  { screen: "oj-auc", tab: "bid-steps", label: "Bid steps",             drawerLabel: "Auction settings",          pane: "configure", area: "money", entityScope: "oj", permissionLane: "section", keywords: ["auction", "bid", "increment", "step", "ladder", "minimum"], kbConcept: "auctions" },

  /* ══════════════════════════════════════════════════════════════════
     COMPANY SETUP — set up / run the company (admin; absorbed the old admin screen)
     ══════════════════════════════════════════════════════════════════ */

  /* ── People & access ── */
  { screen: "sf-dash",    tab: "team",              label: "Team",               drawerLabel: "People", pane: "company", area: "admin", companyGroup: "people", entityScope: "all", permissionLane: "admin",   keywords: ["users", "members", "permissions", "staff", "operators", "grants", "release", "approvals", "ladder", "skills", "agents"], kbConcept: "permissions" },
  { screen: "operations", tab: "roles",             label: "Roles",              drawerLabel: "People", pane: "company", area: "admin", companyGroup: "people", entityScope: "all", permissionLane: "admin",   keywords: ["role", "permission", "access", "line access", "lane", "who can"], kbConcept: "permissions" },
  { screen: "operations", tab: "service-contacts",  label: "Service contacts",   drawerLabel: "People", pane: "company", area: "admin", companyGroup: "people", entityScope: "all", permissionLane: "admin",   keywords: ["lab", "courier", "vendor", "supplier", "service", "contact", "subcontractor"] },
  { screen: "operations", tab: "payroll",           label: "Payroll",            drawerLabel: "People", pane: "company", area: "admin", companyGroup: "people", entityScope: "all", permissionLane: "admin",   keywords: ["payroll", "salary", "salaries", "wages", "freelancer", "pay", "hr", "pay run"] },
  { screen: "operations", tab: "working-calendars", label: "Working calendars",  drawerLabel: "People", pane: "company", area: "admin", companyGroup: "people", entityScope: "all", permissionLane: "admin",   keywords: ["calendar", "hours", "holiday", "shift", "working day", "schedule", "timezone", "absence"] },
  { screen: "operations", tab: "approval-thresholds", label: "Approval thresholds", drawerLabel: "People", pane: "company", area: "admin", companyGroup: "people", entityScope: "all", permissionLane: "admin", keywords: ["approval", "threshold", "limit", "sign-off", "discount", "authorise", "gate"] },

  /* ── Companies & books — Entities register + per-entity identity + document framework ── */
  { screen: "operations", tab: "entities",  label: "Entities",          drawerLabel: "Entities",   pane: "company", area: "admin", companyGroup: "companies", entityScope: "all", permissionLane: "admin", keywords: ["entity", "company", "legal", "br", "oj", "gd", "biggerrocks", "onlyjewels", "gdparis", "register"], kbConcept: "entity" },
  /* Rapaport Price List — the internal weekly broadcast tool. SECTION lane, not
     admin: signed-in operators on our deploys resolve NON-admin (real logins
     don't map to the seed super-admin), and an admin-lane row with no
     viewLane:"shared" FAILS CLOSED to hidden — which is exactly why it never
     appeared in the menu or Spotlight search. Section lane = visible AND
     editable (the Participants list must be tickable, so a viewLane:"shared"
     read-only row wouldn't do). Still groups under Company › Companies &
     documents via companyGroup. screen MUST stay "operations" so the panel
     resolves (OPERATIONS_PANELS["price-lists"]); "br-docs" returns null.
     Product-hide is enforced at RENDER time in settingsAccess + the Spotlight
     index (priceListInternalEnabled, evaluated with `window` present — a
     module-load gate here ran too early). API routes + weekly cron stay walled
     by serverInternalEnabled regardless. */
  { screen: "operations", tab: "price-lists", label: "Rapaport Price List", drawerLabel: "Rapaport Price List", pane: "company", area: "admin", companyGroup: "companies", entityScope: "all", permissionLane: "section", keywords: ["price", "price list", "rapaport", "rappaport", "raport", "rapaprt", "rapnet", "pdf", "diamond", "weekly", "weekly list", "broadcast", "send", "mailing list"] },
  { screen: "br-dash", tab: "identity", label: "SampleTradingCo identity", drawerLabel: "SampleTradingCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "br", permissionLane: "admin", keywords: ["identity", "company-info", "br"], kbConcept: "entity" },
  { screen: "br-dash", tab: "bank",     label: "SampleTradingCo bank",     drawerLabel: "SampleTradingCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "br", permissionLane: "admin", keywords: ["bank", "account", "iban"], kbConcept: "accounting" },
  { screen: "br-dash", tab: "pricing",  label: "BR pricing (DMDX)",    drawerLabel: "SampleTradingCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "br", permissionLane: "admin", keywords: ["dmdx", "rapnet", "price-list"], kbConcept: "dmdx" },
  { screen: "oj-dash", tab: "identity", label: "SampleJewelryCo identity",  drawerLabel: "SampleJewelryCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "oj", permissionLane: "admin", kbConcept: "entity" },
  { screen: "oj-dash", tab: "bank",     label: "SampleJewelryCo bank",      drawerLabel: "SampleJewelryCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "oj", permissionLane: "admin", keywords: ["bank", "account", "iban"], kbConcept: "accounting" },
  { screen: "oj-dash", tab: "pricing",  label: "OJ pricing",           drawerLabel: "SampleJewelryCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "oj", permissionLane: "admin", keywords: ["price", "markup", "cost-plus"] },
  { screen: "oj-dash", tab: "sites",    label: "OJ sites",             drawerLabel: "SampleJewelryCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "oj", permissionLane: "admin", keywords: ["storefront", "shopify", "site"], kbConcept: "sites" },
  { screen: "gd-dash", tab: "identity", label: "SampleRetailCo identity",     drawerLabel: "SampleRetailCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "gd", permissionLane: "admin", kbConcept: "entity" },
  { screen: "gd-dash", tab: "bank",     label: "SampleRetailCo bank",         drawerLabel: "SampleRetailCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "gd", permissionLane: "admin", keywords: ["bank", "account", "iban"], kbConcept: "accounting" },
  /* Shop hours stays SECTION-lane (a GD shop manager edits it without being an
     admin) — keeps the GD dashboard ⚙ visible for GD section users and the tab
     editable in that drawer. In the hub it still sits in the admin-only Company
     pane; section users reach it via the GD screen's gear. (2026-06-21 review.) */
  { screen: "gd-dash", tab: "shop",     label: "Shop hours",           drawerLabel: "SampleRetailCo settings", pane: "company", area: "admin", companyGroup: "companies", entityScope: "gd", permissionLane: "section", keywords: ["hours", "open", "closed"] },
  { screen: "br-docs", tab: "types",     label: "Invoice document types", drawerLabel: "Documents", pane: "company", area: "admin", companyGroup: "companies", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["pi", "si", "co", "memo", "doc-type", "invoice", "proforma"], kbConcept: "documents" },
  { screen: "br-docs", tab: "entities",  label: "Document issuer",     drawerLabel: "Documents", pane: "company", area: "admin", companyGroup: "companies", entityScope: "all", permissionLane: "admin", keywords: ["entity", "company", "issuer"], kbConcept: "entity" }, /* NOT viewLane:shared — its panel (DocumentsEntities) renders bank IBAN/SWIFT; keep hidden until a bank-free issuer view exists. */
  { screen: "br-docs", tab: "numbering", label: "Document numbering",  drawerLabel: "Documents", pane: "company", area: "admin", companyGroup: "companies", entityScope: "all", permissionLane: "admin", keywords: ["number", "sequence", "format"] }, /* NOT viewLane:shared — its panel (DocumentsNumbering) shows hard-coded sample counters labelled "Current Seq"; would present fabricated data as real. Re-tag once wired to real counters. */
  { screen: "br-docs", tab: "vat",       label: "VAT",                 drawerLabel: "Documents", pane: "company", area: "admin", companyGroup: "companies", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["vat", "tax", "rate"] },

  /* ── Money & accounting — ledger setup + commercial policy + auction money terms + FX ── */
  { screen: "operations", tab: "chart-of-accounts", label: "Chart of accounts",  drawerLabel: "Accounting", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", keywords: ["chart", "accounts", "coa", "ledger", "gl", "account code"], kbConcept: "accounting" },
  { screen: "operations", tab: "period-processes",  label: "Period processes",    drawerLabel: "Accounting", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", keywords: ["period", "process", "close", "month-end", "year-end", "lock"], kbConcept: "accounting" },
  { screen: "operations", tab: "periods",           label: "Fiscal periods",      drawerLabel: "Accounting", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", keywords: ["fiscal", "period", "year", "quarter", "open", "close"], kbConcept: "accounting" },
  { screen: "operations", tab: "price-ladder",      label: "Price ladder",        drawerLabel: "Accounting", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", keywords: ["price", "ladder", "rapnet", "discount", "tier", "back", "list"], kbConcept: "dmdx" },
  { screen: "operations", tab: "cert-api-costs",    label: "API costs",           drawerLabel: "Accounting", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", keywords: ["api", "cost", "usage", "spend", "gia", "cert", "lab", "readout"] },
  { screen: "operations", tab: "bank-statement-sources", label: "Bank statement sources", drawerLabel: "Accounting", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", keywords: ["bank", "statement", "import", "source", "sbi", "kbc", "bnp", "sender", "allowlist"], kbConcept: "accounting" },
  { screen: "cockpit", tab: "recon",    label: "Reconciliation rules", drawerLabel: "Cockpit settings", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", keywords: ["recon", "match", "rule", "reconciliation"], kbConcept: "accounting" }, /* NOT viewLane:shared — its panel (CockpitRecon) bundles a "Statement Import Formats" card exposing per-entity bank relationships as hard-coded samples. Re-tag once that card is split out. */
  { screen: "cockpit", tab: "currency", label: "Currency pairs",       drawerLabel: "Cockpit settings", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["fx", "rate", "currency"], kbConcept: "accounting" },
  { screen: "operations", tab: "return-policies",    label: "Return policies",      drawerLabel: "Policies", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["return", "refund", "policy", "rma", "window", "restock"] },
  { screen: "operations", tab: "memo-policies",      label: "Memo policies",        drawerLabel: "Policies", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["memo", "consignment", "policy", "loan", "on memo"] },
  { screen: "operations", tab: "buy-back-policies",  label: "Buy-back policies",    drawerLabel: "Policies", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["buyback", "buy-back", "repurchase", "trade-in", "policy"] },
  { screen: "operations", tab: "service-rate-cards", label: "Service rate cards",   drawerLabel: "Policies", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", keywords: ["service", "rate", "card", "price", "atelier", "labour", "repair", "setting fee"] },
  { screen: "operations", tab: "shipping-policies",  label: "Shipping policies",    drawerLabel: "Policies", pane: "company", area: "money", companyGroup: "accounting", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["shipping", "carrier", "insurance", "incoterm", "freight", "policy", "who pays"], kbConcept: "movements" },
  { screen: "oj-auc", tab: "premium",   label: "Buyer's premium",       drawerLabel: "Auction settings", pane: "company", area: "money", companyGroup: "accounting", entityScope: "oj", permissionLane: "admin", keywords: ["auction", "premium", "buyer", "hammer", "ladder", "band"], kbConcept: "auctions" },
  { screen: "oj-auc", tab: "terms",     label: "Auction VAT & terms",   drawerLabel: "Auction settings", pane: "company", area: "money", companyGroup: "accounting", entityScope: "oj", permissionLane: "admin", keywords: ["auction", "vat", "payment", "due", "invoice", "prefix", "proforma"], kbConcept: "auctions" },
  { screen: "oj-auc", tab: "consignor", label: "Consignor commission",  drawerLabel: "Auction settings", pane: "company", area: "money", companyGroup: "accounting", entityScope: "oj", permissionLane: "admin", keywords: ["auction", "consignor", "commission", "rate", "individual", "company"], kbConcept: "auctions" },

  /* ── Risk & trust — the counterparty engines (distinct from Desk · Contacts KYC) ── */
  { screen: "operations", tab: "trust-tier-policies", label: "Trust tier policies", drawerLabel: "Risk", pane: "company", area: "admin", companyGroup: "risk", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["trust", "tier", "risk", "credit", "policy", "kyc", "rating", "counterparty"] },
  { screen: "operations", tab: "fraud-rules",         label: "Fraud rules",          drawerLabel: "Risk", pane: "company", area: "admin", companyGroup: "risk", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["fraud", "block", "risk", "rule", "flag", "screen", "deny"] },

  /* ── System status — the one home for everything running in the background.
       Replaces the floating "Indexing inbox" pill that used to sit on every
       screen (briefs/system-status-home-2026-07-18.md). ── */
  { screen: "operations", tab: "system-status", label: "Everything running", drawerLabel: "System status", pane: "company", area: "admin", companyGroup: "status", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["status", "system status", "running", "services", "health", "background", "jobs", "indexing", "import", "progress", "sync", "stuck", "paused", "is it working", "everything running", "backlog", "summaries", "attachments", "reading", "processing", "catch up", "queue", "eta", "background ai", "re-index"] },

  /* ── Connections — integrations + external sync ── */
  { screen: "operations", tab: "integrations",  label: "Integrations",  drawerLabel: "Connections", pane: "company", area: "admin", companyGroup: "connections", entityScope: "all", permissionLane: "admin", keywords: ["slack", "rapnet", "dmdx", "ai", "anthropic", "openai", "integration", "connector"] },
  { screen: "operations", tab: "integrations",  label: "Rapnet logins", drawerLabel: "Connections", pane: "company", area: "admin", companyGroup: "connections", entityScope: "all", permissionLane: "admin", keywords: ["rapnet", "marketplace", "listing", "diamond-listing", "rapaport", "rappaport"], kbConcept: "rapnet-marketplace-sync" },
  { screen: "operations", tab: "apple-contacts", label: "Apple Contacts", drawerLabel: "Connections", pane: "company", area: "admin", companyGroup: "connections", entityScope: "all", permissionLane: "admin", keywords: ["apple", "icloud", "contacts", "addressbook", "sync", "carddav"] },

  /* ── Automation — AI + notifications ── */
  { screen: "operations", tab: "ai-capture-rules",  label: "AI capture rules",  drawerLabel: "Automation", pane: "company", area: "admin", companyGroup: "automation", entityScope: "all", permissionLane: "admin", keywords: ["ai", "capture", "extract", "auto", "rule", "ingest", "parse"], kbConcept: "ai-suggest-first" },
  /* AI money home — the unified surface (Wallet & plan + Agents). Merges the
     retired "AI budget" entry: its keywords ride here so budget/wallet/cap
     searches still land on the one AI row (briefs/ai-money-home-2026-07-13). */
  { screen: "operations", tab: "ai-agents",         label: "AI",                drawerLabel: "Automation", pane: "company", area: "admin", companyGroup: "automation", entityScope: "all", permissionLane: "admin", keywords: ["ai", "agents", "control", "room", "spend", "model", "pause", "autonomy", "anthropic", "budget", "token", "cost", "limit", "cap", "billing mode", "subscription", "plan ceiling", "pay per use", "wallet", "trust", "caps", "alerts"] },
  { screen: "operations", tab: "sender-filing",     label: "Sender filing",     drawerLabel: "Automation", pane: "company", area: "admin", companyGroup: "automation", entityScope: "all", permissionLane: "admin", keywords: ["sender", "filing", "autopilot", "unlinked", "unknown", "ask", "who is this", "auto link", "junk", "park", "stranger", "identity"] },
  { screen: "operations", tab: "notification-rules", label: "Notification rules", drawerLabel: "Automation", pane: "company", area: "admin", companyGroup: "automation", entityScope: "all", permissionLane: "admin", keywords: ["notification", "alert", "notify", "rule", "push", "email", "digest"] },

  /* ── Devices & RFID — the global RFID setup (per-entity label/printer stays on the entity) ── */
  { screen: "operations", tab: "rfid-readpoints",      label: "RFID read points",      drawerLabel: "Devices & RFID", pane: "company", area: "admin", companyGroup: "devices", entityScope: "all", permissionLane: "admin", keywords: ["rfid", "read point", "station", "scan", "adoption", "reader", "hardware", "fleet"], kbConcept: "rfid" },
  { screen: "operations", tab: "rfid-tags-operators",  label: "RFID tags & operators", drawerLabel: "Devices & RFID", pane: "company", area: "admin", companyGroup: "devices", entityScope: "all", permissionLane: "admin", keywords: ["rfid", "tag", "operator", "nfc", "rebind", "retire", "blank tag", "card"], kbConcept: "rfid" },
  { screen: "operations", tab: "rfid-hardware-rules",  label: "RFID hardware & rules", drawerLabel: "Devices & RFID", pane: "company", area: "admin", companyGroup: "devices", entityScope: "all", permissionLane: "admin", keywords: ["rfid", "printer", "label", "threshold", "simulator", "walkthrough", "hardware"], kbConcept: "rfid" },
  { screen: "br-dash", tab: "rfid", label: "BR RFID", drawerLabel: "SampleTradingCo settings", pane: "company", area: "admin", companyGroup: "devices", entityScope: "br", permissionLane: "admin", keywords: ["rfid", "label", "printer", "biggerrocks"], kbConcept: "rfid" },
  { screen: "oj-dash", tab: "rfid", label: "OJ RFID", drawerLabel: "SampleJewelryCo settings", pane: "company", area: "admin", companyGroup: "devices", entityScope: "oj", permissionLane: "admin", keywords: ["rfid", "label", "printer", "onlyjewels"], kbConcept: "rfid" },
  { screen: "gd-dash", tab: "rfid", label: "GD RFID", drawerLabel: "SampleRetailCo settings", pane: "company", area: "admin", companyGroup: "devices", entityScope: "gd", permissionLane: "admin", keywords: ["rfid", "label", "printer", "gdparis"], kbConcept: "rfid" },

  /* ── Workspace & data — appearance, locale defaults, change log, danger zone ── */
  { screen: "operations", tab: "icons",             label: "Icons",             drawerLabel: "Workspace", pane: "company", area: "admin", companyGroup: "workspace", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["icon", "glyph", "symbol", "emoji", "label"] },
  { screen: "operations", tab: "regional-defaults", label: "Regional defaults", drawerLabel: "Workspace", pane: "company", area: "admin", companyGroup: "workspace", entityScope: "all", permissionLane: "admin", viewLane: "shared", keywords: ["region", "locale", "format", "currency", "number", "date", "language", "default"] },
  { screen: "operations", tab: "history",           label: "Activity",          drawerLabel: "Workspace", pane: "company", area: "admin", companyGroup: "workspace", entityScope: "all", permissionLane: "admin", keywords: ["activity", "history", "change log", "audit", "who did", "log", "timeline"] },
  { screen: "operations", tab: "data-reset",        label: "Data & reset",      drawerLabel: "Workspace", pane: "company", area: "admin", companyGroup: "workspace", entityScope: "all", permissionLane: "admin", keywords: ["data", "reset", "wipe", "clear", "seed", "demo", "factory"] },
];

/** Configure-pane left-rail areas — label + one-line description + display
    order. (The retired "Admin" area is now the Company-setup pane.) */
export const SETTINGS_AREAS: { id: SettingsArea; label: string; blurb: string }[] = [
  { id: "desk",  label: "Desk",         blurb: "Inbox, inquiries, outreach, appointments, contacts" },
  { id: "stock", label: "Stock",        blurb: "Diamonds, gems, jewels — grading, production, pricing" },
  { id: "money", label: "Money & docs", blurb: "Documents, cockpit, auctions" },
];

/** Company-setup pane left-rail groups — label + blurb + display order. */
export const COMPANY_GROUPS: { id: CompanyGroup; label: string; blurb: string }[] = [
  { id: "status",      label: "System status",      blurb: "What's running in the background right now" },
  { id: "people",      label: "People & access",    blurb: "Team, roles, service contacts, payroll, calendars" },
  { id: "companies",   label: "Companies & books",  blurb: "Entities, identity, bank, documents, VAT" },
  { id: "accounting",  label: "Money & accounting", blurb: "Ledger, periods, policies, auction terms, FX" },
  { id: "risk",        label: "Risk & trust",       blurb: "Trust tiers, fraud rules" },
  { id: "connections", label: "Connections",        blurb: "Integrations, Rapnet, Apple Contacts" },
  { id: "automation",  label: "Automation",         blurb: "AI capture, AI money & agents, notifications" },
  { id: "devices",     label: "Devices & RFID",     blurb: "Read points, tags, hardware" },
  { id: "workspace",   label: "Workspace & data",   blurb: "Icons, regional defaults, activity, reset" },
];

/** Entity filter chips for the hub top bar. `all` is rendered first. */
export const SETTINGS_ENTITY_CHIPS: { id: SettingsEntityScope; label: string; color: string }[] = [
  { id: "all", label: "All",         color: "#6b7280" },
  { id: "br",  label: "SampleTradingCo", color: "#10b981" },
  { id: "oj",  label: "SampleJewelryCo",  color: "#3b82f6" },
  { id: "gd",  label: "SampleRetailCo",     color: "#f97316" },
];
