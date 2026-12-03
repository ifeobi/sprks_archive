/* ═══ Signals compute ═══
   Single source of truth for deriving notification counts from the mock
   data files. Both Chrome (building signalOverrides for the sidebar)
   and the target screens (filtering their lists) import from here so
   the badge count ALWAYS matches the visible list length.

   Exports:
   - Predicate functions (e.g., `isStuckDeal`) — share-able filter rules
   - Count functions (e.g., `countStuckDeals`) — compute live totals
   - Mocked "new item" ID sets for Singles/Parcels 7-day age window
   - Canonical section keys used by the seen-set registry in Chrome
   - Cockpit alerts data — shared between signal count and Cockpit screen */

import { documentsData, type Document, type DocEntity } from "@/data/documents";
import { findingsData, getFindings } from "@/data/findings";
import { appts } from "@/data/appointments";
import { type AcctEntity, computeAccountingAlerts } from "@/data/accounting";
import type { AccountingEntry } from "@/lib/supabase/accountingEntriesRepo";
import { gemsData } from "@/data/gems";
import { gemParcelsData } from "@/data/gem-parcels";
import { auctionLots } from "@/data/auctions";
import { failedWebhookCount } from "@/data/shopify-webhooks";

/* ─── Loose shape aliases ───
   The mock data files use `eslint-disable` and have untyped records; we
   cast here and extract just the fields the predicates need. */

type TicketShape = {
  id: string;
  stage: string;
  block?: { color: string; label: string };
};
type FindingShape = { id: string; qty: number; reorder: number };
/* Production lateness moved OUT of this module (honest-late, 2026-06-10):
   the sidebar badge now reads the live shared board via the production
   store's lateWorkOrders() selector in Chrome.tsx — lateness is computed
   from each card's real due date (cardSlack), not a stored flag, and the
   static seed array this module used to count was wiped (real-cards-only). */

/* ─── Cockpit alerts ───
   Authoritative list. Previously hardcoded inside Cockpit.tsx — now
   centralized so the sidebar count, the Cockpit banner, and the seen
   set all read from the same source. */

export type CockpitAlert = {
  id: string;
  tone: "red" | "amber";
  title: string;
  body: string;
};

/* Was two HARDCODED demo alerts (a fabricated "41 K € AR past due" citing the
   fake Volkov CO26-041 seed, and a made-up "347 K € cash below floor") that fed
   the sidebar badge, Cockpit, Spotlight and the AI panel as live financial truth.
   Removed. Kept as an empty array only for any legacy importer; the real source
   is getCockpitAlerts() below. */
export const cockpitAlerts: CockpitAlert[] = [];

/* THE single cockpit-alert source — computed from live accounting data, mapped
   to the CockpitAlert shape. Cockpit, the sidebar count, Spotlight, DraftCard
   and the AI answer all read THIS, so they can never disagree (the bug when the
   static array was emptied: Cockpit showed a real critical alert while the
   sidebar badge was hidden and Spotlight said "No critical alerts"). */
export function getCockpitAlerts(): CockpitAlert[] {
  return computeAccountingAlerts().map((a) => ({
    id: a.id,
    tone: (a.severity === "critical" ? "red" : "amber") as "red" | "amber",
    title: a.title,
    body: a.detail + (a.metric ? ` (${a.metric})` : ""),
  }));
}

/* ─── Predicates ─── */

export const isStuckDeal = (t: TicketShape): boolean => !!t.block;
export const isOverdueOrder = (o: Document): boolean =>
  o.status === "Overdue";
export const isKycOrder = (o: Document): boolean =>
  /pending\s*kyc/i.test(o.status);
export const isCriticalFinding = (f: FindingShape): boolean =>
  f.qty <= f.reorder * 0.5;

/** Entity-scoped document filter — the foundation for every per-entity
    Documents signal. Excludes shipping artifacts (DN/RN/SS) since they
    only appear inside a parent document's Shipping sub-tab, never in
    top-level lists or counts. */
export const docsForEntity = (entity: DocEntity): Document[] =>
  documentsData.filter(
    (d) => d.entity === entity && d.group !== "shipping",
  );

/* ─── Mocked "newly added" IDs for the 7-day age window ───
   In a real backend these would be computed from a `createdAt` column.
   For the mockup, these sets are the ground truth for which stones and
   parcels are "new" — the sidebar count, the Singles/Parcels "New only"
   filter, and the per-item mark-seen action all read from here. */

export const newStoneIds: ReadonlySet<string> = new Set([
  "PS26-DVBM", // 10.01.26 purchase — a recent stone
  "DS25-HXL1", // recent pear
  "DS25-U90X", // recent round
]);

export const newParcelIds: ReadonlySet<string> = new Set([
  "DS23-C7FL", // top parcel in the mock data
]);

/** Gem IDs added within the 7-day new-item window.
    Same mechanism as newStoneIds but for the Gems section. */
export const newGemIds: ReadonlySet<string> = new Set([
  "GR25-0014", // Pigeon Blood Ruby — recent
  "GG25-0004", // Tsavorite — recent
]);

export const newGemParcelIds: ReadonlySet<string> = new Set([
  "GP25-RUB-001", // calibrated ruby halo — recent
]);

/* ─── Count functions (pre-dismissal) ─── */

export const countCockpitAlerts = (): number => getCockpitAlerts().length;

/** Stuck-deals count — accepts the live deal list from DeskStore so the
    Cockpit signal reflects post-creation/edit state, not just the seed
    snapshot. Caller pre-collects `useDeskStore().deals` and hands it in
    (kept synchronous so the chrome render path stays simple). Inquiry-
    deal collapse Round 5b: removed the direct tickets.ts seed read here. */
export const countStuckDeals = (deals: TicketShape[]): number =>
  deals.filter(isStuckDeal).length;

/** Overdue documents for a specific entity — drives the BR/OJ/GD
    "Orders" (now Documents) red signal when any entity has overdue items. */
export const countOverdueForEntity = (entity: DocEntity): number =>
  docsForEntity(entity).filter(isOverdueOrder).length;

/** Pending-KYC documents for a specific entity. */
export const countKycForEntity = (entity: DocEntity): number =>
  docsForEntity(entity).filter(isKycOrder).length;

/* countPendingShipForEntity + its isPendingShipOrder predicate were removed
   2026-07-03 — their last consumer (the GD Documents badge) retired with the
   GD sidebar group; the gdOrdersPendingShip seen-set key alone covers the
   still-deep-linkable screen. */

/** Critical-stock findings count. `ready` (from useJewelsCatalogs at the call
    site) gates the override-aware read: false on the server + first client
    render falls back to the seed so the sidebar badge matches SSR; true after
    mount reads the operator's persisted edits. */
export const countCriticalFindings = (ready = true): number =>
  ((ready ? getFindings() : findingsData) as FindingShape[]).filter(isCriticalFinding).length;
export const countAppointmentsToday = (): number => appts.length;
export const countNewStones = (): number => newStoneIds.size;
export const countNewParcels = (): number => newParcelIds.size;
/* Outreach 2.0 (2026-07-08): the Push send-list is retired, so there is no
   "pending pitches" badge — the board's live chase count renders on the
   section itself (needs the async offer ledger, which this synchronous
   seed-side module can't read). Honest zero, key kept for the nav-signals
   contract + seen-set back-compat. (The old body read `.length` of the
   IMPORTED FUNCTION — arity 0 — so this badge was always 0 anyway.) */
export const countPendingOpportunities = (): number => 0;

/* ─── Accounting signals — LIVE from accounting_entries ───
   Bank Ledger + Reconciliation screens read their rows from the live
   `accounting_entries` table (via useAccountingEntries), NOT the old seed.
   These badges read the SAME live entries so the count always matches what
   the screen shows — including showing nothing when the books are clean. */

/** Distinct transactions in an entry list — mirrors the Reconciliation
    screen's collapse-by-transaction_id, so a debit+credit pair counts once. */
const distinctTxns = (entries: AccountingEntry[]): number =>
  new Set(entries.map((e) => e.transaction_id)).size;

/** Unmatched BANK transactions for an entity (matches the Bank Ledger's
    unmatched view). Caller passes the live `status==="unmatched"` entries. */
export const countUnmatchedBankForEntity = (
  unmatchedEntries: AccountingEntry[],
  entity: AcctEntity,
): number =>
  distinctTxns(
    unmatchedEntries.filter((e) => e.entity === entity && e.type === "bank"),
  );

/** Reconciliation queue for an entity = unmatched + exception transactions,
    exactly the two lists the Reconciliation screen shows. Caller passes the
    live `unmatched` and `exception` entry lists. */
export const countReconQueueForEntity = (
  unmatchedEntries: AccountingEntry[],
  exceptionEntries: AccountingEntry[],
  entity: AcctEntity,
): number =>
  distinctTxns(unmatchedEntries.filter((e) => e.entity === entity)) +
  distinctTxns(exceptionEntries.filter((e) => e.entity === entity));

/* ─── Stock / supplies / sites signals ─── */

/** Gems AND gem parcels physically out at a lab for certification or
    identification (amber "at lab" signal). The Gems nav leaf covers both
    Singles and Parcels, so both are counted — matches the `at-lab` filter. */
export const countAtLabGems = (owner: "br" | "oj" | "gd"): number => {
  const atLab = (sc: string) => sc === "WRK-CRT" || sc === "WRK-LAB";
  return (
    gemsData.filter((g) => g.ownerEntity === owner && atLab(g.sc)).length +
    gemParcelsData.filter((p) => p.ownerEntity === owner && atLab(p.sc)).length
  );
};

/** Auction lots in their final "ending" window (gray "ending today"). */
export const countEndingAuctions = (): number =>
  auctionLots.filter((a) => a.status === "ending").length;

/** Non-delivered Shopify webhooks for one site (e.g. "HD" = Hartenstein) —
    failed + retrying. Delegates to the same helper the Sites health panel
    uses so the badge and the panel can never disagree. */
export const countFailedWebhooks = (siteCode: string): number =>
  failedWebhookCount(siteCode);

/* ─── Canonical section keys ───
   Used as registry keys in Chrome's sectionSeenIds record. Each key maps
   to a Set<string> of item IDs the user has marked "seen" / "reviewed" /
   "dismissed". Subtracting seen.size from the live count gives the
   displayed badge number. */

export const SIGNAL_KEYS = {
  /** Team channels unread — live count from the team store (clearMode "item";
     opening a channel clears it, so no seen-set subtraction). */
  team: "team",
  cockpitAlerts: "cockpit",
  /** Stuck deals — now lives in Sales Floor > Pipeline (sf-pipe). */
  dealsStuck: "sf-pipe",
  appointmentsToday: "appointments",
  brOrdersOverdue: "br-docs",
  ojOrdersKyc: "oj-docs",
  gdOrdersPendingShip: "gd-docs",
  ojProductionLate: "oj-prd",
  /** Critical-low findings badge. Findings merged into the "Mountings"
      row (2026-06-26) so the live count now drives oj-mnt, not the retired
      oj-fnd row — keeps the badge live (the nav-signals contract enforces it). */
  ojFindingsCritical: "oj-mnt",
  singlesNew: "br-d-s",
  parcelsNew: "br-d-p",
  /** Pending AI-matched trade pitches — SampleTradingCo > Trade.
      (Internal symbol name `sfOpportunities` + route id `sf-opps` kept for
      backward-compat with all consumers; user-visible section is "Trade"
      since 2026-07-12 — renamed from "Outreach", moved out of Desk.) */
  sfOpportunities: "sf-opps",
  /** Unmatched bank transactions per entity — Accounting > Bank Ledger. */
  brBankUnmatched: "br-bank",
  ojBankUnmatched: "oj-bank",
  gdBankUnmatched: "gd-bank",
  /** Pending reconciliation-queue items per entity — the per-ledger seen-sets.
      br-bank / oj-bank / br-recon / oj-recon are NO LONGER standalone nav leaves
      (they collapsed into the Books door, 2026-07-02) — these keys stay as
      seen-set + deep-link keys and are allowlisted in nav-signals-contract. */
  brReconPending: "br-recon",
  ojReconPending: "oj-recon",
  gdReconPending: "gd-recon",
  /** Books rollup — the single amber dot on the collapsed "Books" leaf
      (2026-07-02). Chrome computes it from reconQueue ALONE (seen-adjusted):
      reconQueue already CONTAINS every unmatched bank line, so adding
      bank-unmatched on top double-counted each one — caught + corrected at
      the 2026-07-02 review gate; see Chrome.tsx's brBooks/ojBooks override.
      BR + OJ only — GD's books are parked with its (removed) sidebar group. */
  brBooks: "br-books",
  ojBooks: "oj-books",
  /** New stones + parcels in the 7-day window — BR > Stock > Natural.
      (Merged leaf; its count aggregates the singlesNew + parcelsNew seen-sets
      so per-screen "mark seen" still decrements it.) */
  brNatural: "br-natural",
  /** Gems at a lab for certification (amber) — BR > Stock > Gems. */
  brGems: "br-gems",
  /** Overdue work orders per entity — Work Orders. Live, real-WO only
      (frozen demo fixtures are excluded, so it's empty until a real WO
      goes past its expected return). */
  brWoOverdue: "br-wo",
  /** Retail work orders ready for client pickup — GD > Work Orders. */
  gdWoReady: "gd-wo",
  /** Auction lots in their final "ending" window — OJ > Auctions. */
  ojAuctionsEnding: "oj-auc",
  /** Failed Shopify webhooks for the Hartenstein site — OJ > Sites. */
  ojSiteHdWebhooks: "oj-site-hartenstein",
  /** RFID v0.2 signals — per-entity anomalies / offline readers / calibration. */
  ojRfidAnomalies: "oj-rfid-anom",
  ojRfidReadersOffline: "oj-rfid-off",
  brRfidReadersOffline: "br-rfid-off",
  gdRfidReadersOffline: "gd-rfid-off",
  gdStockCountFail: "gd-stock-fail",
  rfidCalibrationOverdue: "rfid-calib",
  /** Phase 9 — anomaly-detector driven signals. */
  rfidWeightAnomalies: "rfid-weight-anom",
  rfidStuckPieces: "rfid-stuck",
  gdShipmentsArrived: "gd-ship-arrived",
} as const;
