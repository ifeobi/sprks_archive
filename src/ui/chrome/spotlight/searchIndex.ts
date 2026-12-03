/* ═══ Spotlight — PART 2a: search index (from old CommandBar) ═══
   Builds the flat Spotlight search corpus (sections + settings + intake
   commands + every contact/stone/parcel/WO/jewel/document/inbox/bank/
   journal record) and the substring matcher + type-grouper over it.
   PURE (zero React hooks) — extracted verbatim from Spotlight.tsx
   2026-06-17 (arch-spotlight-split).

   buildSearchIndex / searchItems / groupResults are the public entry
   points. ALL_SECTIONS + DEFAULT_ORDER + the NavDef type are exported
   too because the React component reads ALL_SECTIONS for the frecency
   quick-nav, the input placeholder ("· on <label>"), and the AI-answer
   "Go to <label>" button. buildAllSections stays module-private.
   The two live inputs (contactsData, workOrders) are threaded in as
   params; the rest close over @/data/* singletons. */

import { formatCarat, readLocaleFromStorage } from "@/lib/format";

/* ── Data imports ── */
import { stonesData } from "@/data/stones";
import { parcelsData } from "@/data/parcels";
import { jewelsStock } from "@/data/jewels-stock";
import { documentsData } from "@/data/documents";
import { tickets } from "@/data/tickets";
import {
  bankAccounts, bankTransactions, journalEntries, fmtAcct,
} from "@/data/accounting";
import {
  standaloneNav,
  deskNav,
  entityNav,
  companyOfSection,
} from "@/ui/chrome/nav";
import { getCurrentUser, navAllowedEntities } from "@/data/users";
import { BOOKS_ENTITIES, booksTabsFor } from "@/ui/accounting/booksRegistry";
import { SETTINGS_INDEX } from "@/ui/settings/SETTINGS_INDEX";
import { priceListInternalEnabled } from "@/lib/priceList/internal";
import { isIndexableStone, isIndexableParcel, isIndexableContact } from "@/ui/chrome/spotlight/softDeleteFilter";
import type {
  TicketLite, StoneLite, ParcelLite, WorkOrderLite, ContactLite,
  JewelLite, DocLite, NavDef, SearchItem,
} from "./types";

export type { NavDef, SearchItem } from "./types";

function buildAllSections(): NavDef[] {
  const out: NavDef[] = [];
  /* Skip the retired `operations` entry — it's kept in standaloneNav only for
     back-compat lookups and would read as a duplicate "Settings" row here. */
  for (const d of standaloneNav) {
    if (d.id === "operations") continue;
    out.push({ navId: d.id, label: d.label, iconKey: d.icon, group: "System" });
  }
  for (const d of deskNav) out.push({ navId: d.id, label: d.label, iconKey: d.icon, group: "Desk" });
  for (const entity of entityNav) {
    for (const child of entity.ch) {
      if ("kids" in child && child.kids) {
        for (const kid of child.kids) out.push({ navId: kid.id, label: kid.l, iconKey: kid.icon, group: `${entity.n} > ${child.l}` });
      } else {
        out.push({ navId: child.id, label: child.l, iconKey: child.icon, group: entity.n });
      }
    }
  }
  /* Books tabs — the per-ledger screens collapsed into the "Books" leaf
     (2026-07-02) so they're no longer nav leaves for the tree walk above, but
     each stays a real deep-link target (page.tsx routes the legacy id to the
     matching Books tab). DERIVED from the Books registry so Spotlight can
     never drift from the tab strip: a tab added/renamed there is searchable
     here with no edit. */
  for (const entity of BOOKS_ENTITIES) {
    const name = entity === "br" ? "SampleTradingCo" : "SampleJewelryCo";
    for (const t of booksTabsFor(entity)) {
      out.push({
        navId: `${entity}-${t.id}`,
        label: t.searchLabel,
        iconKey: t.icon,
        group: `${name} > Books`,
      });
    }
  }
  /* SampleRetailCo — its sidebar group is parked/removed (2026-07-02) but every gd-*
     route still resolves; Spotlight is the promised fallback door, so the
     screens stay searchable. Scope-gating below still hides them from
     operators without GD in scope. */
  const gdScreens: { id: string; label: string; icon: string }[] = [
    { id: "gd-dash", label: "Overview", icon: "dash" },
    { id: "gd-wo", label: "Work Orders", icon: "workorders" },
    { id: "gd-movements", label: "Movements", icon: "orders" },
    { id: "gd-inv", label: "Inventory", icon: "inventory" },
    { id: "gd-docs", label: "Documents", icon: "docs" },
    { id: "gd-bank", label: "Bank Ledger", icon: "bank" },
    { id: "gd-cash", label: "Cash Ledger", icon: "cash" },
    { id: "gd-journal", label: "Journal", icon: "journal" },
    { id: "gd-recon", label: "Reconciliation", icon: "recon" },
    { id: "gd-reports", label: "Statements", icon: "reports" },
  ];
  for (const s of gdScreens) {
    out.push({ navId: s.id, label: s.label, iconKey: s.icon, group: "SampleRetailCo" });
  }
  return out;
}

export const ALL_SECTIONS = buildAllSections();
export const DEFAULT_ORDER = ["inbox", "cockpit", "contacts", "sf-pipe", "br-d-s", "oj-prd"];

export function buildSearchIndex(contactsData: ReadonlyArray<unknown>, workOrders: WorkOrderLite[]): SearchItem[] {
  const items: SearchItem[] = [];
  /* Company-scope filter — don't advertise a BR/OJ/GD section the current
     operator isn't scoped to (it would otherwise open then bounce to Desk via
     Chrome's route guard). Module routes (companyOfSection null) + admins
     (navAllowedEntities null) pass. Resolved per build (Spotlight open) so it
     follows the live operator. Mirrors the sidebar filter. */
  const allowedCompanies = navAllowedEntities(getCurrentUser());
  const sectionVisible = (navId: string): boolean => {
    if (allowedCompanies === null) return true;
    const company = companyOfSection(navId);
    return !company || allowedCompanies.includes(company);
  };
  for (const s of ALL_SECTIONS)
    if (sectionVisible(s.navId))
      items.push({ type: "Sections", id: `nav-${s.navId}`, label: s.label, sub: s.group, navId: s.navId, iconKey: s.iconKey });
  /* History / Activity — the read-only change log is no longer a standalone
     section (it moved into Settings as the "Activity" tab, 2026-06-21),
     so it dropped out of ALL_SECTIONS. Re-add it here as a searchable target
     that routes to Settings at the Activity tab (settingsTarget →
     nav {kind:"operations", tab:"history"}) — keeping "history" / "audit" /
     "activity" findable in Spotlight WITHOUT listing a read-only log among
     the editable SETTINGS_INDEX entries (which also feed the Settings hub). */
  items.push({
    type: "Sections",
    id: "nav-history-activity",
    label: "Activity",
    sub: "Settings · History · audit log · change history · who changed what",
    navId: "operations",
    iconKey: "history",
    settingsTarget: { screen: "operations", tab: "history" },
  });
  /* Settings — every drawer/tab pair from SETTINGS_INDEX. Replaces a
     global Settings page: type a setting name, hit ↵, land on the
     screen with the drawer auto-opened at the right tab.

     Keywords are mixed into the search blob via the `sub` field so
     ripgrep-style substring search picks up alternates ("imap" finds
     Channels). The settings icon flags the row visually. */
  for (const e of SETTINGS_INDEX) {
    /* Rapaport Price List is internal-only: keep it out of global search on a
       non-SPRKS host (product-hide), evaluated here at render time where
       `window` exists. On our hosts it stays findable. Mirrors the same gate
       the Settings hub applies via settingsAccess. */
    if (e.tab === "price-lists" && !priceListInternalEnabled()) continue;
    const subLine = e.keywords && e.keywords.length > 0
      ? `${e.drawerLabel} · ${e.keywords.join(" · ")}`
      : e.drawerLabel;
    items.push({
      type: "Settings",
      id: `set-${e.screen}-${e.tab}`,
      label: e.label,
      sub: subLine,
      navId: e.screen,
      iconKey: "settings",
      settingsTarget: { screen: e.screen, tab: e.tab },
    });
  }
  /* Intake commands — land on the right section and fire createIntent */
  items.push({
    type: "Commands",
    id: "cmd-intake-diamond",
    label: "Add diamond",
    sub: "Open Stone Intake wizard on Diamonds",
    navId: "br-d-s",
    iconKey: "diamond",
    isCommand: true,
    commandKind: "intake-diamond",
  });
  items.push({
    type: "Commands",
    id: "cmd-intake-lab",
    label: "Add lab-grown diamond",
    sub: "Open Stone Intake wizard on Lab-grown",
    navId: "br-l-s",
    iconKey: "lab",
    isCommand: true,
    commandKind: "intake-lab",
  });
  items.push({
    type: "Commands",
    id: "cmd-intake-gem",
    label: "Add gem",
    sub: "Open Stone Intake wizard on Gems",
    navId: "br-g-s",
    iconKey: "gem",
    isCommand: true,
    commandKind: "intake-gem",
  });
  items.push({
    type: "Commands",
    id: "cmd-intake-parcel",
    label: "Add parcel",
    sub: "Open Stone Intake wizard on Parcels",
    navId: "br-d-p",
    iconKey: "parcel",
    isCommand: true,
    commandKind: "intake-parcel",
  });
  /* desk-intake route killed and Documents → Drafts tab also removed
     (audit #4). Route to BR Orders where Stage 0-2 items live. */
  items.push({
    type: "Commands",
    id: "cmd-intake-auto",
    label: "Add stone (auto-detect)",
    sub: "Open BR Orders",
    navId: "br-movements",
    iconKey: "ai",
    isCommand: true,
    commandKind: "intake-auto",
  });
  /* Jobs removed from Spotlight 2026-04-24 — Job dissolved as a user-
     facing entity. The commercial thread itself (Inquiry) is already
     indexed under its own Spotlight category below. */
  for (const c of contactsData as ContactLite[]) {
    if (!isIndexableContact(c as { archived?: boolean; deletedAt?: string })) continue; // soft-deleted → out of the @-picker
    items.push({ type: "Contacts", id: `c-${c.id}`, label: c.name, sub: `${c.co} · ${c.city} ${c.flag}`, navId: "contacts", iconKey: "contacts" });
  }
  for (const s of stonesData as StoneLite[]) {
    if (!isIndexableStone(s)) continue; // archived stone → not offered in Spotlight / @-picker
    /* Route each stone to ITS entity's screen so an SampleJewelryCo stone opens the
       OJ section, never BR. BR + legacy un-stamped rows still go to br-d-s
       (byte-identical). */
    const sx = s as { entity?: string; synthetic?: boolean };
    const stoneNav = (sx.entity ?? "br") === "oj" ? (sx.synthetic ? "oj-lab" : "oj-natural") : "br-d-s";
    items.push({ type: "Stones", id: `s-${s.id}`, label: s.id, sub: `${formatCarat(s.ct as number, { unit: false, decimals: 2, locale: readLocaleFromStorage() })}ct ${s.shape} ${s.color} ${s.clar || "—"}`, navId: stoneNav, iconKey: "single" });
  }
  for (const p of parcelsData as ParcelLite[]) {
    if (!isIndexableParcel(p)) continue; // archived parcel → out of the @-picker
    const px = p as { entity?: string; synthetic?: boolean };
    const parcelNav = (px.entity ?? "br") === "oj" ? (px.synthetic ? "oj-lab" : "oj-natural") : "br-d-p";
    items.push({ type: "Parcels", id: `p-${p.id}`, label: p.id, sub: `${formatCarat(p.ct as number, { unit: false, decimals: 2, locale: readLocaleFromStorage() })}ct ${p.shape} ${p.qlty} ${p.color}`, navId: parcelNav, iconKey: "parcel" });
  }
  for (const j of workOrders)
    items.push({ type: "Production", id: `j-${j.id}`, label: j.id, sub: `${j.product} · ${j.client}`, navId: "oj-prd", iconKey: "production" });
  for (const j of jewelsStock as JewelLite[])
    items.push({ type: "Jewels", id: `jw-${j.id}`, label: j.product || j.id, sub: `${j.cat} · ${j.metal} · ${j.status}`, navId: "oj-jew", iconKey: "jewels" });
  for (const d of documentsData as DocLite[]) {
    const navId = d.entity === "br" ? "br-docs" : d.entity === "oj" ? "oj-docs" : "gd-docs";
    items.push({ type: "Documents", id: `doc-${d.doc}`, label: d.doc, sub: `${d.subtype} · ${d.contact || "—"} · ${d.status}`, navId, iconKey: "orders", docId: d.doc });
  }
  for (const t of tickets as TicketLite[]) {
    if (t.stage !== "new") continue;
    items.push({ type: "Inbox", id: `tk-${t.id}`, label: t.title, sub: `${t.from} · ${t.time} ago`, navId: "inbox", iconKey: "inbox" });
  }
  /* Accounting items (#5) */
  for (const a of bankAccounts) {
    items.push({ type: "Bank Accounts", id: `ba-${a.id}`, label: a.label, sub: `${a.bankName} · ${a.iban} · ${fmtAcct(a.balance, a.currency)}`, navId: `${a.entity}-bank`, iconKey: "bank" });
  }
  for (const t of bankTransactions) {
    if (t.status === "unmatched" || t.status === "exception") {
      items.push({ type: "Unmatched Txns", id: `btx-${t.id}`, label: `${t.ref} — ${t.counterparty || "Unknown"}`, sub: `${fmtAcct(t.credit ?? t.debit ?? 0, t.currency)} · ${t.date} · ${t.status}`, navId: `${t.entity}-bank`, iconKey: "bank" });
    }
  }
  for (const j of journalEntries) {
    items.push({ type: "Journal", id: `je-${j.id}`, label: j.ref, sub: `${j.debitAccountCode}→${j.creditAccountCode} · ${fmtAcct(j.amount, j.currency)} · ${j.contact ?? "—"}`, navId: `${j.entity}-journal`, iconKey: "journal" });
  }
  return items;
}

export function searchItems(items: SearchItem[], query: string): SearchItem[] {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  return items.filter((item) => item.label.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q));
}

export function groupResults(items: SearchItem[]): [string, SearchItem[]][] {
  const groups: Record<string, SearchItem[]> = {};
  for (const item of items) { if (!groups[item.type]) groups[item.type] = []; groups[item.type].push(item); }
  const order = Object.keys(groups).sort((a, b) => { if (a === "Sections") return -1; if (b === "Sections") return 1; return a.localeCompare(b); });
  return order.map((type) => [type, groups[type].slice(0, 5)]);
}
