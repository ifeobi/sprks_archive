/* ═══ Spotlight — PART 3: help mode (FAQ + screen tips) ═══
   The ⌘? help knowledge base: a flat FAQ list (FAQ_SECTIONS) + a
   per-screen "on this screen" tip map (SCREEN_TIPS) + the resolvers that
   pick the right FAQ / tip for the active screen. PURE (zero React hooks)
   — extracted verbatim from Spotlight.tsx 2026-06-17 (arch-spotlight-split).

   findScreenTip + findRelevantFaq are the public entry points;
   FAQ_SECTIONS, SCREEN_TIPS, and SCREEN_FAQ stay module-private.

   NOTE on the canonical screenTips.ts: there is a sibling
   `src/data/knowledge-base/screenTips.ts` seeded long ago from a SUBSET
   of this map. The two have since DIVERGED in tip *content* (e.g. cockpit
   "9 tabs" here vs "6 tabs" there; contacts "7 detail tabs" vs "8"; this
   map keys br-d-s/br-d-p + site-dashboard + every accounting screen that
   the canonical lacks). Converging the data would CHANGE or DROP the help
   text users see today, so it is deliberately OUT of scope for this
   mechanical split (which must stay byte-identical). What IS shared now is
   the `ScreenTip` *type* — imported from ./types, which itself mirrors the
   knowledge-base ScreenTip shape (minus the `screen` key, since this map
   is keyed by screen id). Data convergence is a separate behaviour-
   changing task with snapshot tests. */

import type { FaqSection, ScreenTip } from "./types";

/* FAQ_SECTIONS is the help knowledge-base data the ⌘? help-mode UI
   renders + filters directly in the React component (the list rendering
   was never part of the pure split — only findScreenTip / findRelevantFaq
   are). Exported so the component can read + count it. SCREEN_TIPS and
   SCREEN_FAQ stay module-private (only the resolvers touch them). */
export const FAQ_SECTIONS: FaqSection[] = [
  {
    id: "badges",
    title: "What do sidebar badges mean?",
    body: "Badges are signals, never totals. Red = urgent (overdue, late). Amber = warning (stuck, low stock). Blue = new or unread. Gray = contextual (today's appointments). No badge = nothing needs attention.",
    tags: ["inbox", "cockpit", "sidebar", "signals"],
  },
  {
    id: "contacts",
    title: "Why doesn't Contacts show a count?",
    body: "842 contacts is a stat, not a signal. Contact-level alerts (KYC expiring, memo overdue) roll up to Cockpit, which is the cross-cutting aggregator.",
    tags: ["contacts", "cockpit"],
  },
  {
    id: "rollup",
    title: "What's a rollup dot?",
    body: "A colored dot (no number) on a collapsed entity or group header. It summarizes the highest-severity signal among descendants. Disappears when you expand the parent.",
    tags: ["sidebar", "nav"],
  },
  {
    id: "autoclear",
    title: "How does auto-clearing work?",
    body: "Blue signals auto-clear when you visit the section — except Inbox, which uses per-item clearing (each message must be opened individually). Red and amber signals don't auto-clear; they stay until resolved.",
    tags: ["inbox", "signals"],
  },
  {
    id: "window",
    title: "What is the 7-day new-item window?",
    body: "Stones, parcels, and jewels added within the last 7 days show as 'new' with a blue signal. After 7 days the signal disappears automatically. Configurable in Settings > Notifications.",
    tags: ["br-d-s", "br-d-p", "settings"],
  },
  {
    id: "markunread",
    title: "How do I re-surface a cleared signal?",
    body: "Go to the section and click 'Mark unread' in the list header. Useful for stones held at customs, WOs awaiting parts, or orders blocked on KYC.",
    tags: ["signals", "inbox"],
  },
  {
    id: "clicktofilter",
    title: "What happens when I click a badge?",
    body: "Clicking a badge navigates to the section AND applies a filter. Example: clicking the Orders red badge opens Orders filtered to overdue only. Clicking the label (not the badge) navigates unfiltered.",
    tags: ["sidebar", "nav", "appointments", "sf-opps"],
  },
  {
    id: "cockpit",
    title: "What does Cockpit aggregate?",
    body: "Cash below floor, AR >60d, bank recon exceptions, KYC mass-expiry, metal spot spikes, FX exposure. Alerts that belong to a specific section (overdue order) show there, not in Cockpit.",
    tags: ["cockpit"],
  },
  {
    id: "deal-workflow",
    title: "Diamond sale workflow",
    body: "Inbox inquiry → Tickets (matching stones) → Pro Forma → Sales invoice → Shipping → Delivered. Stone status cycles: AVL-INS → HLD-CO → SLD-AP.",
    tags: ["sf-pipe", "inbox", "br-d-s"],
  },
  {
    id: "wo-workflow",
    title: "Work order lanes",
    body: "Inquiry confirmed → WO created → DSG (Design) → PTBC (Print/Tree/Cast) → BNH (Bench) → QBD (QC/Bill/Deliver). QC must be signed before shipping.",
    tags: ["oj-prd"],
  },
  {
    id: "entities",
    title: "Entity codes",
    body: "BR = SampleTradingCo BV (diamond trading). OJ = SampleJewelryCo BV (jewelry). AA = Antwerp Ateliers (inside OJ). AJ = Ajediam (retail brand inside OJ). GD = SampleRetailCo SARL (Paris retail).",
    tags: ["br-", "oj-", "gd-"],
  },
  {
    id: "ownership",
    title: "Ownership types",
    body: "OS = Own Stock (100% owned). PT = Partnership (split with external partner). EX = External / Consignment In (held but owned by another party).",
    tags: ["br-d-s", "br-d-p"],
  },
  {
    id: "dmdx",
    title: "What is DMDX?",
    body: "The Diamond Market Data Exchange — SPRKS's own market-data layer. Shows current $/ct for a given shape/carat/color/clarity. Used for pricing, margin, and repricing alerts.",
    tags: ["br-d-s", "br-dash"],
  },
  {
    id: "commandbar",
    title: "How do I search SPRKS?",
    body: "Press ⌘K (Ctrl+K on Windows) to open the command bar. Search across contacts, stones, parcels, production jobs, documents, and all sections. Arrow keys to navigate, Enter to open.",
    tags: ["search", "nav"],
  },
  {
    id: "draftcards",
    title: "What are the floating suggestion cards?",
    body: "SPRKS proactively surfaces actionable insights as floating cards in the bottom-right corner. Examples: aging inventory alerts, meeting prep, critical stock warnings. Click an action or dismiss. Max 1 card at a time.",
    tags: ["ai", "suggestions"],
  },
  {
    id: "fullfaq",
    title: "Where's the full FAQ?",
    body: "src/docs/SPRKS_FAQ.md (user-facing). For backend implementation details: src/docs/SPRKS_IMPLEMENTATION_SPEC.md. Both kept in sync with the codebase.",
    tags: [],
  },
];

/* ─── Screen-specific tips — contextual "on this screen" help ─── */

const SCREEN_TIPS: Record<string, ScreenTip> = {
  inbox: {
    title: "Inbox",
    tips: [
      "Click a message to read it — the sidebar badge decrements automatically.",
      "AI Draft Reply generates a context-aware response using the contact's profile.",
      "AI Found Match appears when a stone in stock fits the inquiry specs.",
      "Mark all unread resets every message to unread (useful for re-review).",
    ],
  },
  "sf-pipe": {
    title: "Inquiries",
    tips: [
      "Captured Inquiries are hidden from the default kanban — click the sidebar badge to triage them.",
      "Toggle between list and kanban view with the view switcher.",
      "Each Inquiry shows stage progress as a segmented bar; one Inquiry can hold multiple Tickets (sub-items).",
    ],
  },
  "sf-opps": {
    title: "Trade",
    tips: [
      "Trade is the board (moved to SampleTradingCo + renamed from Outreach 2026-07-12; the old Push/Acquire/Reactivate lanes are gone): every stone offered — when, to whom, at what price, what came of it — plus every tracked stone, filterable by On offer / In stock / Tracked / Cert-less.",
      "Views: By stone (price trail) · By customer (with a Gone-quiet filter) · Tape. The amber 'Waiting on a reply' chip is your chase list.",
      "Each stone's detail suggests 'Who should see this next' from real evidence (Buy tags + this board's history) — never auto-sent.",
      "Rows are origin-labelled (Sent · ✦ AI · Archive · Logged); low-confidence AI captures wait in the confirm queue; Sold comes from stock truth only.",
    ],
  },
  contacts: {
    title: "Contacts",
    tips: [
      "7 detail tabs: Dash, Profile, Activity, Money, Tags, Acquisition, Compliance.",
      "Behavioral signals (buy patterns, response speed) are AI-generated from conversation history.",
      "VAT/VIES validation checks the EU VIES database in real time.",
      "Credit and consignment limits are shown as usage bars.",
    ],
  },
  appointments: {
    title: "Appointments",
    tips: [
      "Prep checklist items can be checked off interactively.",
      "Linked Inquiry button jumps directly to the relevant Inquiry.",
      "Contact history shows the last 3 interactions for quick context.",
    ],
  },
  cockpit: {
    title: "Cockpit",
    tips: [
      "Entity scope switcher at the top: Group (all), BR, OJ, or GD.",
      "Alerts can be dismissed — this decrements the sidebar badge count.",
      "9 tabs: KPIs, Cash, AR/AP, Banks, Inventory, Documents, Bookkeeper, FX/Metals, Reports.",
    ],
  },
  "br-d-s": {
    title: "Singles",
    tips: [
      "Click any stone to see 6 detail tabs: Details, Ledger, Matches, Partner, CoC, RFID.",
      "Sell price editing: change disc%, $/ct, or total — the other two recalculate automatically.",
      "Sort by any column header. Search by ID, shape, color, or cert number.",
      "New stones (last 7 days) are highlighted with a blue dot.",
    ],
  },
  "br-d-p": {
    title: "Parcels",
    tips: [
      "Expand a parcel to see sub-sieve breakdowns with ratting (+/++/+++).",
      "Cart system: add sub-lines to a cart, then choose document type to create.",
      "Split mode creates new sub-rows from an existing parcel.",
    ],
  },
  "oj-prd": {
    title: "Production",
    tips: [
      "Kanban board with 4 lanes: Design, Print/Tree/Cast, Bench, QC/Bill/Deliver.",
      "Cards are sorted by urgency — late jobs auto-sort to the top of their lane.",
      "Click a card to open the drawer with 5 tabs: Details, Ops, Costing, Messages, QC.",
      "QC checklist must be fully signed before a job can ship.",
    ],
  },
  "oj-fnd": {
    title: "Mountings",
    tips: [
      "Findings: consumable hardware (clasps, backs, posts, chain) — switch tabs in the top bar.",
      "Items turn red when stock drops below 50% of reorder point.",
      "The sidebar badge counts critically low findings; click it to filter to critical only.",
    ],
  },
  "oj-met": {
    title: "Metals",
    tips: [
      "Available = stock minus allocated. Red when below 20g.",
      "Alloy cost calculator shows: material + processing + markup (no casting-waste line — covered by the gold-account factor).",
      "Price per gram tracks live metal spot prices.",
    ],
  },
  "oj-jew": {
    title: "Jewels Stock",
    tips: [
      "Filter by category: Rings, Pendants, Earrings, Bracelets, Watches, Objects.",
      "DMDX listing status shows whether the piece is published to connected websites.",
      "Watches have extended detail: brand, model, ref, movement, case specs, condition.",
    ],
  },
  "oj-cat": {
    title: "Catalog",
    tips: [
      "Catalog is the master record of every piece we make — Idea → Build → Approved → Published lifecycle.",
      "Filter the list by stage, source, or brand. Default shows Approved + Published; toggle to see Idea + Build.",
      "Promote a piece to Published when CAD parametric is ready — Mihai's stack engages from there.",
    ],
  },
  "oj-auc": {
    title: "Auctions",
    tips: [
      "Filter by status: Active, Ending Soon, Upcoming, Closed.",
      "Reserve indicator shows Met (green) or Not Met (red) vs current bid.",
      "Action buttons change based on auction status (End Early / Start / Create Invoice).",
    ],
  },
  settings: {
    title: "Settings",
    tips: [
      "SPRKS AI section: configure agents, pulse line, draft cards, and AI budget.",
      "Module sections (Carats, Jewels, Cockpit) expand with chevrons.",
      "All notification toggles take effect immediately — persisted to localStorage.",
    ],
  },
  /* The Books door opens on its Bank tab — same card as the bank deep-link. */
  "br-books": {
    title: "BR Books",
    tips: [
      "One door for the money: Bank, Cash, Crypto, Journal, Reconciliation and Statements are tabs inside.",
      "The amber dot on Books rolls up unmatched bank lines + the reconciliation queue.",
      "Deep-links to a specific ledger open Books with that tab active.",
    ],
  },
  "oj-books": {
    title: "OJ Books",
    tips: [
      "One door for the money: Bank, Cash, Crypto, Gold, Journal, Reconciliation and Statements are tabs inside.",
      "The amber dot on Books rolls up unmatched bank lines + the reconciliation queue.",
      "Deep-links to a specific ledger open Books with that tab active.",
    ],
  },
  "br-bank": {
    title: "BR Bank Ledger",
    tips: [
      "KBC EUR + USD accounts. Statement lines auto-matched to invoices.",
      "Unmatched transactions highlighted orange — AI suggests matches with confidence %.",
      "Exception items are red — need manual review before period close.",
      "Lock a statement line to prevent accidental changes.",
    ],
  },
  "oj-bank": {
    title: "OJ Bank Ledger",
    tips: [
      "ING EUR account. Same matching logic as BR but filtered to SampleJewelryCo.",
      "Intercompany transfers from BR appear automatically when matched.",
      "Reconciliation queue shows items needing attention across all accounts.",
    ],
  },
  "gd-bank": {
    title: "GD Bank Ledger",
    tips: [
      "BNP Paribas EUR account. SampleRetailCo-scoped transactions only.",
      "Laurent's cash register deposits flow through as matched items.",
      "Intercompany transfers to OJ visible in the related entries.",
    ],
  },
  "br-cash": {
    title: "BR Cash Ledger",
    tips: [
      "Office safe (EUR). Track deposits, withdrawals, and petty cash.",
      "Each transaction links to a receipt reference for audit trail.",
      "Pending cash items need verification before period close.",
    ],
  },
  "oj-cash": {
    title: "OJ Cash Ledger",
    tips: [
      "Workshop petty cash. Small purchases for production materials.",
      "Link each withdrawal to a work order or expense category.",
    ],
  },
  "gd-cash": {
    title: "GD Cash Ledger",
    tips: [
      "Boutique register. Tourist and walk-in cash sales.",
      "EUR only. Daily reconciliation against POS receipts.",
      "Deposits to BNP tracked as linked transactions.",
    ],
  },
  "br-crypto": {
    title: "BR Crypto",
    tips: [
      "TRC-20 and ERC-20 USDT wallets. Used for international supplier payments.",
      "Network fees vary — TRC-20 is cheaper. ERC-20 for Ethereum DeFi.",
      "Confirmation count shown per transaction — 42+ is finalized.",
    ],
  },
  "br-journal": {
    title: "Journal Entries",
    tips: [
      "Locked entries cannot be modified — unlock requires admin approval.",
      "Source types: auto (from invoice matching), manual, import (CSV/Excel).",
      "Period filtering shows entries by accounting period (YYYY-MM).",
      "Export CSV for bookkeeper handoff via the export button.",
    ],
  },
  "oj-journal": {
    title: "OJ Journal",
    tips: [
      "SampleJewelryCo journal entries. Same GL account structure as BR.",
      "Production costs auto-post when work orders complete.",
      "Intercompany entries for stone transfers from BR.",
    ],
  },
  "gd-journal": {
    title: "GD Journal",
    tips: [
      "SampleRetailCo journal. Simplified chart of accounts for retail.",
      "Cash sales auto-post daily. Bank receipts on statement match.",
      "Monthly VAT summary available in period close tools.",
    ],
  },
  "br-dash": {
    title: "SampleTradingCo Overview",
    tips: [
      "Trading-floor overview: KPIs, DMDX market movers, stock pulse.",
      "Urgent alerts (overdue memos, aging stones) surface at the top.",
      "Quick actions: jump to Singles, Parcels, or Documents.",
      "All values in USD — BR is the diamond trading entity.",
    ],
  },
  "oj-dash": {
    title: "SampleJewelryCo Overview",
    tips: [
      "Entity-wide snapshot: stock value, production value, MTD revenue, margin.",
      "Production panel: status breakdown (late/at-risk/on-track) + pipeline by lane.",
      "Inventory panel: category pulse + actionable alerts (critical findings, low metals, OOS mountings).",
      "Top pieces by production count — linked to Catalog.",
    ],
  },
  "gd-dash": {
    title: "SampleRetailCo Overview",
    tips: [
      "Paris boutique overview: sales MTD, owned/consigned stock, active Work Orders, team (Laurent + Charles).",
      "Hybrid ownership: GD owns lab-grown/fashion/gems; BR/OJ stones arrive on consignment.",
      "Attention Required surfaces aged stock (90d+), low-stock categories, ready-for-pickup WOs, unmatched bank txns.",
      "Quick actions: + New Sale, Request Stock (→ Movements, new CO draft from sister entity), + New Work Order, Open gdparis.com.",
    ],
  },
  "br-docs": {
    title: "BR Documents",
    tips: [
      "5 grouped tabs: Consignments, Purchases, Sales, Work, Reports.",
      "Entity-scoped: shows only SampleTradingCo documents.",
      "Shipping artifacts (DN/RN/SS) live inside parent documents, not at top level.",
      "Overdue badge in sidebar matches the count here.",
    ],
  },
  "oj-docs": {
    title: "OJ Documents",
    tips: [
      "SampleJewelryCo documents — includes work orders and jewelry invoices.",
      "KYC-pending items highlighted amber in the status column.",
      "Related tab shows document lineage (what led to what).",
    ],
  },
  "gd-docs": {
    title: "GD Documents",
    tips: [
      "SampleRetailCo documents — EUR invoicing, simplified subtypes.",
      "Walk-in sales generate instant invoices.",
      "Pending shipments from Antwerp tracked here.",
    ],
  },
  "oj-mnt": {
    title: "Mountings",
    tips: [
      "One section for both — switch between Mounts and Findings in the top bar.",
      "Mounts: sellable settings (heads, shanks, full mounts) with a sale price + DMDX listing.",
      "Compatible stones shown in detail. Low stock (≤3) highlighted; usage linked to WOs.",
    ],
  },
  "oj-mat": {
    title: "Materials",
    tips: [
      "Rate catalog organized by cost model: per weight, per piece, per stone, tools, labor.",
      "Live metal prices strip at the top syncs with spot rates.",
      "Tools section tracks expected lifetime and replacement dates.",
    ],
  },
  "site-dashboard": {
    title: "Site Dashboard",
    tips: [
      "Each connected website has its own nav leaf — the domain name IS the menu point.",
      "Platform badge: Shopify (full webhook + Admin API), Custom (own backend), DMDX feed (outbound only), External (read-only monitoring).",
      "KPI strip: revenue, orders, conversion, inventory drift. Click 'Visit Site ↗' to open the live store in a new tab.",
      "Inventory Drift panel highlights price/qty mismatches between SPRKS and the site.",
      "Shopify sites get a Webhook Health panel: per-topic delivery counts, API rate limit, failed-retry queue.",
    ],
  },
  "sf-dash": {
    title: "Desk Overview",
    tips: [
      "Team performance: monthly targets with progress bars.",
      "Individual member cards show revenue, margin, win rate, streak.",
      "Profit sharing model: 30% pool, split 50% equal + 50% contribution-weighted.",
      "Live activity feed filtered by entity.",
    ],
  },
  "gd-inv": {
    title: "SampleRetailCo Inventory",
    tips: [
      "Hybrid model: GD owns lab-grown/fashion/gems AND takes consignment from BR/OJ.",
      "Owner filter: All / GD (owned) / BR / OJ. Lab-grown items show a purple badge.",
      "Owned items: sale posts to GD. Consigned items: sale posts to owner, GD earns commission.",
      "Livre de Police tab tracks French jewelry register requirements per item.",
      "Retail ops on the toolbar: Walk-in Scan (RFID POS), Stock Count (periodic stocktake).",
    ],
  },
  "gd-movements": {
    title: "SampleRetailCo Movements",
    tips: [
      "Pipeline view — Announced → Confirmed → In Transit → Reconciling for incoming, and Announced → Confirmed → To Ship → In Transit → Delivered for outgoing.",
      "Stock requests from Paris to Antwerp use the same docs as everything else — Consignment In / Out — with the sister entity as the counterparty.",
      "Incoming consignments (from BR or OJ) arrive via Ferrari Group / Malca-Amit; verify with the Tag Reader on arrival.",
      "Outgoing consignment-back drafts are usually aged-stock returns to Antwerp — triggered by the Dashboard signal.",
    ],
  },
  "gd-wo": {
    title: "GD Work Orders",
    tips: [
      "Status flow: Received → In Progress → Ready → Collected.",
      "Client property flag distinguishes repairs on client items vs our stock.",
      "Custom work can be escalated to SampleJewelryCo production via fulfilledBy.",
    ],
  },
  /* gd-req retired — stock requests between Paris and Antwerp use the
     same Consignment In / Out docs as any other counterparty. */
  "oj-crypto": {
    title: "OJ Crypto",
    tips: [
      "USDT wallets for SampleJewelryCo. Used for international supplier payments.",
      "Same interface as BR crypto — network, confirmations, EUR equivalent.",
    ],
  },
};

const SCREEN_FAQ: Record<string, string> = {
  inbox: "autoclear",
  contacts: "contacts",
  cockpit: "cockpit",
  "br-d-s": "dmdx",
  "br-l-s": "dmdx",
  "br-g-s": "dmdx",
  "br-d-p": "ownership",
  "oj-prd": "wo-workflow",
  "sf-pipe": "deal-workflow",
  "sf-opps": "clicktofilter",
  settings: "window",
  appointments: "clicktofilter",
  "br-docs": "deal-workflow",
  "oj-docs": "entities",
  "gd-docs": "entities",
  "br-books": "cockpit",
  "oj-books": "cockpit",
  "br-bank": "cockpit",
  "oj-bank": "cockpit",
  "gd-bank": "cockpit",
  "br-cash": "cockpit",
  "br-crypto": "cockpit",
  "br-journal": "cockpit",
  "oj-journal": "cockpit",
  "gd-journal": "cockpit",
  "sf-dash": "deal-workflow",
  "br-dash": "dmdx",
  "oj-dash": "wo-workflow",
  "gd-dash": "entities",
  "gd-inv": "entities",
  "oj-crypto": "cockpit",
};

export function findRelevantFaq(active: string): string | null {
  if (SCREEN_FAQ[active]) return SCREEN_FAQ[active];
  if (active.startsWith("oj-site-") || active.startsWith("gd-site-")) return "entities";
  if (active.startsWith("br-")) return "entities";
  if (active.startsWith("oj-")) return "entities";
  if (active.startsWith("gd-")) return "entities";
  return null;
}

export function findScreenTip(active: string): ScreenTip | null {
  if (SCREEN_TIPS[active]) return SCREEN_TIPS[active];
  if (active.startsWith("br-l-") || active.startsWith("br-g-")) {
    return active.endsWith("-p") ? SCREEN_TIPS["br-d-p"] : SCREEN_TIPS["br-d-s"];
  }
  if (active.startsWith("oj-site-") || active.startsWith("gd-site-")) {
    return SCREEN_TIPS["site-dashboard"];
  }
  return null;
}
