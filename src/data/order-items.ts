/* ═══ Order Items — deal-item pipeline primary unit ═══

   A Order item is the primary unit of the goods-in/out pipeline. It
   represents one inbound or outbound deal for one identifiable piece of
   inventory (stone / parcel / gem / gem-parcel / jewel / mounting /
   finding / material / metal). Documents attach to it. Physical events
   attach to it. The stone/parcel/etc. record in the inventory stores is
   only created (intake) or mutated (outtake) when the Order item reaches
   Stage 3 via the existing draftDocumentStore commit engine.

   State machine — 4 stages:
     0 Announced      (no commit yet, partial info, not in stock list)
     1 Confirmed      (mazal'd, shows in stock list as greyed pending)
     2 Reconciled     (physical arrived AND at least one doc attached)
     3 In stock       (finalized via commit engine, terminal)

   Location is a parallel axis — always tracked, independent of stage.
   Stage 1 item can have location "In transit DHL AWB 12345" or
   "Seller's safe (Mumbai)" or "ANR customs"; Stage 2 item is physically
   on our premises.

   Entity-based. Each entity (BR/OJ/GD/AA/AJ) owns its own Orders. Cross-
   entity movement uses regular CO / CI docs with the other entity as
   the counterparty — each leg creates an Order item on its side. */

import type { DocEntity, DocSubtype, Document, DocumentLineItem } from "@/data/documents";
import { resolveMetalTypeToAlloyId } from "@/data/metals";

/* ─── Core type aliases ─── */

export type OrderStage = 0 | 1 | 2 | 3;

export type OrderDirection = "in" | "out";

export type OrderIdentityKind =
  | "single"       // Natural diamond single stone
  | "parcel"       // Natural diamond parcel (bulk)
  | "lab-single"   // Lab-grown diamond single (distinct nav + pricing model)
  | "lab-parcel"   // Lab-grown diamond parcel
  | "gem"          // Colored gem single
  | "gem-parcel"   // Colored gem parcel
  | "jewel"        // Finished jewelry piece
  | "mounting"     // Counted inventory — mountings
  | "finding"      // Counted inventory — findings (clasps, backs, etc.)
  | "material"     // Counted inventory — materials (solder, flux, etc.)
  | "metal";       // Precious metal alloy (ledger-based)

export type OrderCreatedBy =
  | "ai-whatsapp"   // AI watcher parsed a WhatsApp message
  | "ai-email"      // AI watcher parsed an email
  | "manual"        // Ben typed it in
  | "rfid-scan"     // physical-first entry via RFID reader
  | "cert-lookup"   // user typed a cert number, system looked it up
  | "import";       // migration / bulk import / legacy

export type OrderLocationSource =
  | "manual"
  | "ai-email"
  | "ai-chat"
  | "carrier-api"
  | "rfid";

/* ─── Sub-types ─── */

export type OrderLocation = {
  label: string;              // "Mumbai safe" / "In transit DHL AWB123" / "ANR R01-B09"
  trackingRef?: string;       // AWB, container #, tracking URL
  since?: string;             // ISO when location changed to this
  lastUpdate?: string;        // ISO when last confirmed
  source?: OrderLocationSource;
};

export type OrderCustodyStep = {
  party: string;              // "Dilip Mehta (Mumbai)" or "Volkov Diamonds Belgium"
  partyEntity?: DocEntity;    // if this is a sister entity in our group
  from: string;               // ISO arrival date at this party
  to?: string;                // ISO departure date
  note?: string;
};

export type OrderStageHistoryEntry = {
  stage: OrderStage;
  at: string;                 // ISO timestamp
  actor: string;              // "Ben" / "AI" / "System" / username
  reason?: string;            // free-text
};

export type OrderAiSource = {
  messageId?: string;         // WhatsApp message id or email id
  snippet: string;            // quote from source (≤ 200 chars)
  confidence: number;         // 0-100
  patternId?: string;         // which AI pattern fired
  chatName?: string;          // conversation display name
  chatTimestamp?: string;     // when the message arrived (ISO)
};

export type OrderOrphanResolution =
  | "pending"                 // orphan flagged, awaiting action
  | "manual-link"             // user linked an inbound
  | "confirmed-no-source"     // user confirmed no matching inbound exists
  | "linked";                 // auto-linked or resolved

/* ─── The OrderItem type ─── */

export type OrderItem = {
  id: string;                         // "MV26-0001"
  entity: DocEntity;                  // which entity's book owns this
  direction: OrderDirection;
  stage: OrderStage;
  kind: OrderIdentityKind;

  /* Counterparty + billing */
  counterpartyName: string;
  counterpartyId?: number;
  billingParty?: string;              // if different from counterparty
  billingPartyId?: number;
  chainOfCustody: OrderCustodyStep[];

  /* Identity — any subset filled as info arrives */
  stoneId?: string;
  parcelId?: string;
  gemSingleId?: string;
  gemParcelId?: string;
  jewelId?: string;
  mountingId?: string;
  findingId?: string;
  materialName?: string;
  metalId?: string;
  draftStoneId?: string;              // placeholder until materialized in inventory store
  description: string;                // always present — e.g. "3,01 ct D VVS1 Pear GIA"
  caratWeight?: number;
  color?: string;
  clarity?: string;
  shape?: string;
  lab?: string;
  reportNo?: string;
  price?: number;
  currency?: "EUR" | "USD" | "GBP" | "AED";
  quantity?: number;                  // for counted inventory (mountings/findings)

  /* Location — parallel axis */
  location: OrderLocation;

  /* Linked artifacts */
  docNumbers: string[];               // PI/SI/CI/CN/SN/PF/CO/IT/etc.
  eventIds: string[];                 // RFID events, Tag Reader confirmations
  pairedFlowId?: string;              // outbound ↔ inbound link (same identity)

  /* AI provenance */
  createdBy: OrderCreatedBy;
  aiProposed: boolean;                // true = awaiting confirm in Orders Inbox
  aiSource?: OrderAiSource;

  /* Orphan tracking (outbound with no matching inbound) */
  orphanedInbound?: boolean;
  orphanResolution?: OrderOrphanResolution;

  /* Sellable-before-arrival flag (per brief §5 — mazal'd items can sell) */
  sellBeforeArrival?: boolean;

  /* AI-proposed stage advance (e.g. paired inbound just reached Stage 3 →
     propose advancing this outbound from Sold to Dispatched). User sees
     an inline chip on the kanban card with [Advance] / [Dismiss]. */
  proposedStageAdvance?: OrderStage;
  proposedStageAdvanceReason?: string;

  /* Lifecycle */
  createdAt: string;                  // ISO
  updatedAt: string;                  // ISO
  stageHistory: OrderStageHistoryEntry[];

  /* Simplified-intake bypass (for counted inventory) */
  simplifiedIntake?: boolean;
};

/* ─── AI pattern rules (partial, stubbed for future wiring) ─── */

export type AiPatternTrigger =
  | "new-announcement"
  | "price-commit"
  | "shipment-mention"
  | "arrival-mention"
  | "doc-attach"
  | "cert-match";

export type AiPattern = {
  id: string;
  trigger: AiPatternTrigger;
  counterpartyTrust: "any" | "trusted-contacts" | number[];
  autoAdvance: boolean;
  minConfidence: number;
  enabled: boolean;
};

/* ─── Stage labels by direction ─── */

export const STAGE_LABEL_IN: Record<OrderStage, string> = {
  0: "Announced",
  1: "Confirmed",
  2: "Reconciled",
  3: "In stock",
};

export const STAGE_LABEL_OUT: Record<OrderStage, string> = {
  0: "Offered",
  1: "Sold (mazal)",
  2: "Dispatched",
  3: "Closed",
};

export function stageLabel(direction: OrderDirection, stage: OrderStage): string {
  if (direction === "in") return STAGE_LABEL_IN[stage];
  return STAGE_LABEL_OUT[stage];
}

/* ─── Status tone per stage (per STATUS_SEMANTICS.md) ─── */

import type { StatusTone } from "@/ui/tokens";

export function stageTone(stage: OrderStage): StatusTone {
  if (stage === 3) return "emerald";
  return "amber"; // stages 0-2 are all "work in progress / needs attention"
}

/* ─── Advance rules — can this stage advance to the next? ─── */

export type AdvanceCheck =
  | { canAdvance: true }
  | { canAdvance: false; reason: string; missing?: string[] };

export function canAdvanceStage(item: OrderItem): AdvanceCheck {
  if (item.stage === 3) return { canAdvance: false, reason: "Already in stock" };

  /* Stage 0 → 1: need counterparty + stone basics + price */
  if (item.stage === 0) {
    const missing: string[] = [];
    if (!item.counterpartyName?.trim()) missing.push("counterparty");
    if (!item.description?.trim()) missing.push("description");
    if (item.price == null) missing.push("price");
    if (missing.length) return { canAdvance: false, reason: "Stage 1 needs locked inquiry shape", missing };
    return { canAdvance: true };
  }

  /* Stage 1 → 2: need physical arrival (location = our premises) + at least 1 doc */
  if (item.stage === 1) {
    const missing: string[] = [];
    if (!isAtOurPremises(item.location, item.entity)) missing.push("physical arrival");
    if (item.docNumbers.length === 0) missing.push("attached doc");
    if (missing.length) return { canAdvance: false, reason: "Stage 2 needs arrival + doc", missing };
    return { canAdvance: true };
  }

  /* Stage 2 → 3: finalize (engine runs commit). No additional fields. */
  return { canAdvance: true };
}

export function isAtOurPremises(location: OrderLocation, entity: DocEntity): boolean {
  const label = location.label.toLowerCase();
  if (entity === "gd") return label.includes("par") || label.includes("paris");
  /* BR, OJ, AA, AJ all use Antwerp as home */
  return label.includes("anr") || label.includes("antwerp") || label.includes("safe");
}

/* ─── Identity matching for paired flows (outbound ↔ inbound) ─── */

export function sameIdentity(a: OrderItem, b: OrderItem): boolean {
  if (a.kind !== b.kind) return false;
  /* Strong match: same stored ID */
  if (a.stoneId && a.stoneId === b.stoneId) return true;
  if (a.parcelId && a.parcelId === b.parcelId) return true;
  if (a.gemSingleId && a.gemSingleId === b.gemSingleId) return true;
  if (a.gemParcelId && a.gemParcelId === b.gemParcelId) return true;
  if (a.jewelId && a.jewelId === b.jewelId) return true;
  if (a.mountingId && a.mountingId === b.mountingId) return true;
  if (a.findingId && a.findingId === b.findingId) return true;
  /* Cert match */
  if (a.lab && a.reportNo && a.lab === b.lab && a.reportNo === b.reportNo) return true;
  /* Shape + weight + color/clarity heuristic (partial info days) */
  if (
    a.shape && a.caratWeight && a.color && a.clarity &&
    a.shape === b.shape &&
    a.caratWeight === b.caratWeight &&
    a.color === b.color &&
    a.clarity === b.clarity
  ) return true;
  return false;
}

/* ─── Stock arithmetic rules (per brief §5) ─── */

export function countsInStockTotal(item: OrderItem): boolean {
  return item.stage === 3;
}

export function showsInInventoryList(item: OrderItem): boolean {
  return item.stage >= 1;
}

export function isSellable(item: OrderItem): boolean {
  if (item.stage === 3) return true;
  if (item.direction !== "in") return false;
  /* Stage 1-2 inbound with sellBeforeArrival flag */
  return item.stage >= 1 && !!item.sellBeforeArrival;
}

/* ─── Per-entity kind list ───
   Keep each entity's Orders tab filter + AddButton kind chooser scoped to
   the inventory types that entity actually holds. BR is diamond-only;
   OJ owns the jewels production chain + a few loose stones/gems used as
   components; GD is retail and sees jewels + consignment stones.
   Cross-entity items arrive via regular CI docs from the sister entity
   and carry their own kind from the source. */
export function kindsForEntity(entity: DocEntity): OrderIdentityKind[] {
  if (entity === "br") return ["single", "parcel", "lab-single", "lab-parcel", "gem", "gem-parcel"];
  if (entity === "oj") return ["jewel", "mounting", "finding", "material", "metal", "single", "lab-single", "gem"];
  /* GD: retail — jewels + stones/gems on loan from BR (natural + lab) */
  return ["jewel", "single", "lab-single", "gem"];
}

/* Hide a kind filter chip for entities that never deal with it. Used by
   OrdersTab to render only relevant filters. */
export function isKindRelevantForEntity(kind: OrderIdentityKind, entity: DocEntity): boolean {
  return kindsForEntity(entity).includes(kind);
}

/* ─── ID scheme ─── */

/* Registry of every FL id this client has minted or seen. Today the orders
   store is LOCAL-ONLY (localStorage + a cross-tab BroadcastChannel — no
   Supabase repo), so `existing` IS the full set and there is no live
   data-loss path. This registry is future-proofing per the id-uniqueness
   brief ("fix the FL- minter before any future server wiring"): when a
   Supabase repo lands, feed hydrated rows through reconcileFlowIds and the
   minter already scans live-max + local counter — the same collision-safe
   shape the WorkOrder and Document minters use. */
const seenFlowIds = new Set<string>();

/** Fold a batch of FL ids (future server-hydrated rows) into the registry so
    nextFlowId can't re-mint one of them. Idempotent. No-op caller today. */
export function reconcileFlowIds(ids: Iterable<string>): void {
  for (const id of ids) {
    if (id) seenFlowIds.add(id);
  }
}

export function nextFlowId(existing: OrderItem[]): string {
  const year = new Date().getFullYear().toString().slice(-2);
  const prefix = `FL${year}-`;
  const nums = [...existing.map((i) => i.id), ...seenFlowIds]
    .filter((id) => id.startsWith(prefix))
    .map((id) => parseInt(id.slice(prefix.length), 10))
    .filter((n) => !isNaN(n));
  const next = (nums.length ? Math.max(...nums) : 0) + 1;
  const id = `${prefix}${String(next).padStart(4, "0")}`;
  /* Remember it so a second mint in the same tick (before it round-trips
     through store state) still advances past it. */
  seenFlowIds.add(id);
  return id;
}

/* ─── Migration from existing draft documents ─── */

/** Convert a legacy draft Document into a OrderItem.
   - lifecycle "draft" → Stage 1 (Confirmed) — user had already created it
   - lifecycle "committed" → Stage 3 (In stock)
   - other lifecycles (paid/closed/void) → Stage 3
   Preserves doc number in docNumbers[] for the new Documents tab reference. */
export function flowItemFromDraftDoc(doc: Document, idx: number): OrderItem {
  /* Drafts shouldn't reach this function any more (the migrator in
     ordersStore filters to committed only), but if one ever does, map
     it to stage 0 (Draft/Announced) — NOT stage 1 (Sold-mazal) — so
     the chip / drawer can never falsely claim a closed deal for an
     unsent draft. Honesty fix flagged 2026-05-21. */
  const stage: OrderStage = doc.lifecycle === "draft" ? 0 : 3;
  const kind = inferKindFromDoc(doc);
  const nowISO = new Date().toISOString();
  const createdISO = doc.dateISO ? `${doc.dateISO}T00:00:00Z` : nowISO;

  /* Identity: take the first line item's ID if present */
  const firstLine = doc.lineItems?.[0];
  const identity = firstLine ? extractIdentityFromLine(firstLine, kind) : {};

  /* Description */
  const description = firstLine?.description ??
    (doc.lineItems && doc.lineItems.length > 1 ? `${doc.lineItems.length} line items` : doc.items);

  /* Price: sum of line items or document total */
  const price = (doc.lineItems ?? []).reduce((s, l) => s + l.amount, 0) || doc.amountNum;

  return {
    id: `MV-MIG-${doc.doc}`,           // migration-prefixed so we can tell them apart
    entity: doc.entity,
    direction: doc.direction ?? "in",
    stage,
    kind,
    counterpartyName: doc.contact || "—",
    counterpartyId: doc.contactId,
    chainOfCustody: [],
    ...identity,
    description,
    caratWeight: firstLine?.caratWeight,
    color: firstLine?.color,
    clarity: firstLine?.clarity,
    shape: firstLine?.shape,
    lab: firstLine?.lab,
    reportNo: firstLine?.reportNo,
    price,
    currency: doc.amountCurrency ?? (doc.entity === "br" ? "USD" : "EUR"),
    quantity: firstLine?.quantity,
    location: {
      label: doc.entity === "gd" ? "PAR safe" : "ANR safe",
      since: createdISO,
      source: "manual",
    },
    docNumbers: [doc.doc],
    eventIds: [],
    createdBy: "import",
    aiProposed: false,
    createdAt: createdISO,
    updatedAt: nowISO,
    stageHistory: [
      { stage: 0, at: createdISO, actor: "System", reason: "migrated from draftDocumentStore" },
      { stage, at: nowISO, actor: "System", reason: `migrated at stage ${stage}` },
    ],
    /* Tag it so Phase B can add an index of pre-migration drafts */
    simplifiedIntake: false,
  };
}

function inferKindFromDoc(doc: Document): OrderIdentityKind {
  const firstLine = doc.lineItems?.[0];
  if (!firstLine) return "single";
  if (firstLine.singleId) return "single";
  if (firstLine.parcelId) return "parcel";
  if (firstLine.gemSingleId) return "gem";
  if (firstLine.gemParcelId) return "gem-parcel";
  if (firstLine.jewelId) return "jewel";
  if (firstLine.mountingId) return "mounting";
  if (firstLine.findingId) return "finding";
  if (firstLine.materialName) return "material";
  if (firstLine.metalId) return "metal";
  /* A raw-metal supplier line carries a free-text `metalType` (e.g. "Au18Y") and
     no stocked-alloy `metalId` yet. Recognise it as a METAL order so it isn't
     MISFILED as a diamond "single" and so the finalize path surfaces the honest
     "map the alloy to book it" prompt instead of silently dropping the grams.
     Guarded to a PURE metal line: a jewel/setting line also carries a metalType
     (the gold it's made of) alongside its jewelryType/settingType/caratWeight —
     those stay their own kind, never hijacked into metal. */
  const jewelryType = firstLine.jewelryType?.trim().toLowerCase();
  const rawMetalLabel = !jewelryType || jewelryType === "raw material";
  if (
    firstLine.metalType &&
    rawMetalLabel &&
    !firstLine.settingType &&
    firstLine.caratWeight == null
  ) {
    return "metal";
  }
  return "single";
}

function extractIdentityFromLine(line: DocumentLineItem, kind: OrderIdentityKind): Partial<OrderItem> {
  switch (kind) {
    case "single":
    case "lab-single":  return { stoneId: line.singleId, draftStoneId: line.draftStoneId };
    case "parcel":
    case "lab-parcel":  return { parcelId: line.parcelId };
    case "gem":         return { gemSingleId: line.gemSingleId };
    case "gem-parcel":  return { gemParcelId: line.gemParcelId };
    case "jewel":       return { jewelId: line.jewelId };
    case "mounting":    return { mountingId: line.mountingId };
    case "finding":     return { findingId: line.findingId };
    case "material":    return { materialName: line.materialName };
    /* A raw-metal supplier line names its metal in free text (metalType) rather
       than a stocked-alloy id. Resolve it to the stocked alloy WHEN it's an exact,
       unambiguous match, so an ingested invoice books without a manual pick; an
       unrecognised label stays unmapped (null) and keeps the honest map-me prompt —
       never a wrong guess that would mis-book gold. An explicit metalId still wins. */
    case "metal":       return { metalId: line.metalId ?? resolveMetalTypeToAlloyId(line.metalType) ?? undefined };
  }
}

/* ─── Seed fixtures — cover all stages × directions × kinds with real data ─── */

const ISO = (daysAgo: number, hour = 10) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

export const seedOrderItems: OrderItem[] = [
  /* ═══ BR — inbound Stage 0 (AI-proposed from WhatsApp) ═══ */
  {
    id: "MV26-0001",
    entity: "br",
    direction: "in",
    stage: 0,
    kind: "single",
    counterpartyName: "Volkov Diamonds",
    counterpartyId: 2,
    chainOfCustody: [],
    description: "Round Brilliant 3,01 ct D VVS1 — mentioned in chat",
    caratWeight: 3.01,
    color: "D",
    clarity: "VVS1",
    shape: "RBC",
    lab: "GIA",
    reportNo: "2215089347",
    price: 36120,
    currency: "USD",
    location: {
      label: "Volkov safe (Antwerp)",
      since: ISO(0, 14),
      source: "ai-chat",
    },
    docNumbers: [],
    eventIds: [],
    createdBy: "ai-whatsapp",
    aiProposed: true,
    aiSource: {
      messageId: "wa-msg-4821",
      snippet: "Ben, got a nice 3.01 D VVS1 just in, GIA 2215089347, let me know if interest",
      confidence: 88,
      patternId: "new-announcement",
      chatName: "Volkov Diamonds",
      chatTimestamp: ISO(0, 14),
    },
    createdAt: ISO(0, 14),
    updatedAt: ISO(0, 14),
    stageHistory: [
      { stage: 0, at: ISO(0, 14), actor: "AI", reason: "detected new-announcement in WhatsApp" },
    ],
  },

  /* ═══ BR — inbound Stage 1 (mazal'd, on its way from Mumbai) ═══ */
  {
    id: "MV26-0002",
    entity: "br",
    direction: "in",
    stage: 1,
    kind: "single",
    counterpartyName: "Mumbai Gems Ltd",
    counterpartyId: 1,
    chainOfCustody: [
      { party: "Mumbai Gems Ltd (Surat)", from: ISO(3), to: ISO(1), note: "Packed for Malca-Amit pickup" },
    ],
    description: "Oval Brilliant 2,41 ct F VS1 — GIA 3884923",
    caratWeight: 2.41,
    color: "F",
    clarity: "VS1",
    shape: "OV",
    lab: "GIA",
    reportNo: "3884923",
    price: 28659,
    currency: "USD",
    location: {
      label: "In transit · Malca-Amit AWB 6249-31284",
      trackingRef: "6249-31284",
      since: ISO(1),
      lastUpdate: ISO(0, 9),
      source: "ai-email",
    },
    docNumbers: [],
    eventIds: [],
    createdBy: "ai-email",
    aiProposed: false,
    aiSource: {
      messageId: "em-81932",
      snippet: "Airway bill attached, leaving BOM tonight ETA ANR Friday",
      confidence: 94,
      patternId: "shipment-mention",
      chatName: "redacted@example.invalid",
      chatTimestamp: ISO(1, 23),
    },
    createdAt: ISO(5, 11),
    updatedAt: ISO(0, 9),
    stageHistory: [
      { stage: 0, at: ISO(5, 11), actor: "AI", reason: "initial announcement" },
      { stage: 1, at: ISO(3, 15), actor: "Ben", reason: "confirmed buy at $11,892/ct" },
    ],
    sellBeforeArrival: true,
  },

  /* ═══ BR — inbound Stage 2 (arrived, doc attached, ready to finalize) ═══ */
  {
    id: "MV26-0003",
    entity: "br",
    direction: "in",
    stage: 2,
    kind: "parcel",
    counterpartyName: "De Haan Diamonds (Antwerp)",
    counterpartyId: 3,
    chainOfCustody: [
      { party: "De Haan Diamonds", from: ISO(2), to: ISO(1) },
    ],
    description: "Classic Melee +11 BR D-F VS-VVS · 27,38 ct / 1420 pcs",
    caratWeight: 27.38,
    color: "DEF",
    clarity: "VS-VVS",
    shape: "BR",
    price: 26930,
    currency: "USD",
    quantity: 1420,
    location: {
      label: "ANR safe · R02-B09",
      since: ISO(1, 14),
      lastUpdate: ISO(1, 14),
      source: "rfid",
    },
    docNumbers: ["PI26-DR-001"],
    eventIds: ["rfid-evt-0412", "rfid-evt-0413"],
    createdBy: "manual",
    aiProposed: false,
    createdAt: ISO(4, 10),
    updatedAt: ISO(1, 14),
    stageHistory: [
      { stage: 0, at: ISO(4, 10), actor: "Ben", reason: "announced by phone call" },
      { stage: 1, at: ISO(3, 16), actor: "Ben", reason: "mazal at 26930 USD total" },
      { stage: 2, at: ISO(1, 14), actor: "System", reason: "RFID scanned in + PI attached" },
    ],
  },

  /* ═══ OJ — outbound Stage 1 with AI-proposed advance (paired inbound
     MV26-0002 just reached Stage 2; AI proposes advancing this sale to
     Dispatched once the stone arrives) ═══ */
  {
    id: "MV26-0004",
    entity: "oj",
    direction: "out",
    stage: 1,
    kind: "jewel",
    counterpartyName: "Goldberg Jewelers",
    counterpartyId: 4,
    chainOfCustody: [],
    description: "Halo Engagement Ring · 18W · 1.01 ct G VS1 center",
    shape: "RBC",
    price: 5400,
    currency: "EUR",
    quantity: 1,
    jewelId: "JW-001",
    location: {
      label: "ANR safe · vault A3",
      since: ISO(0, 8),
      source: "manual",
    },
    docNumbers: ["SI26-DR-002"],
    eventIds: [],
    createdBy: "manual",
    aiProposed: false,
    createdAt: ISO(0, 8),
    updatedAt: ISO(0, 8),
    stageHistory: [
      { stage: 0, at: ISO(0, 8), actor: "Ben", reason: "offered via WhatsApp" },
      { stage: 1, at: ISO(0, 8), actor: "Ben", reason: "accepted at €5,400" },
    ],
  },


  /* ═══ GD — outbound Stage 0 (offered to Paris walk-in client, not confirmed) ═══ */
  {
    id: "MV26-0006",
    entity: "gd",
    direction: "out",
    stage: 0,
    kind: "single",
    counterpartyName: "Ferrari Group (Milan)",
    counterpartyId: 5,
    chainOfCustody: [],
    description: "Cushion 1,52 ct Fancy Vivid Pink VS2 — showing interest",
    caratWeight: 1.52,
    color: "FVPk",
    clarity: "VS2",
    shape: "CU",
    lab: "GIA",
    reportNo: "6334019287",
    price: 285000,
    currency: "EUR",
    stoneId: "DS25-FVP1",
    location: {
      label: "PAR showroom",
      since: ISO(0, 10),
      source: "manual",
    },
    docNumbers: [],
    eventIds: [],
    createdBy: "ai-whatsapp",
    aiProposed: true,
    aiSource: {
      messageId: "wa-msg-9931",
      snippet: "We saw the pink cushion, send certificate please — might be for a client",
      confidence: 76,
      patternId: "new-announcement",
      chatName: "Ferrari Group — Laurent",
      chatTimestamp: ISO(0, 10),
    },
    createdAt: ISO(0, 10),
    updatedAt: ISO(0, 10),
    stageHistory: [
      { stage: 0, at: ISO(0, 10), actor: "AI", reason: "detected client interest" },
    ],
  },

  /* ═══ OJ — outbound Stage 1 ORPHAN (sold but no matching inbound) ═══ */
  {
    id: "MV26-0007",
    entity: "oj",
    direction: "out",
    stage: 1,
    kind: "single",
    counterpartyName: "Schiffer & Co.",
    counterpartyId: 6,
    chainOfCustody: [],
    description: "Round 1,00 ct E VVS2 — sold, source not yet identified",
    caratWeight: 1.0,
    color: "E",
    clarity: "VVS2",
    shape: "RBC",
    price: 11500,
    currency: "EUR",
    location: {
      label: "TBD",
      since: ISO(0, 16),
      source: "manual",
    },
    docNumbers: [],
    eventIds: [],
    createdBy: "manual",
    aiProposed: false,
    orphanedInbound: true,
    orphanResolution: "pending",
    sellBeforeArrival: true,
    createdAt: ISO(0, 16),
    updatedAt: ISO(0, 16),
    stageHistory: [
      { stage: 0, at: ISO(0, 16), actor: "Ben", reason: "offered on WhatsApp" },
      { stage: 1, at: ISO(0, 16), actor: "Ben", reason: "accepted — source to follow" },
    ],
  },

  /* ═══ BR — lab-grown single announcement (Stage 0) ═══ */
  {
    id: "MV26-0009",
    entity: "br",
    direction: "in",
    stage: 0,
    kind: "lab-single",
    counterpartyName: "Diamond Foundry (San Francisco)",
    counterpartyId: 8,
    chainOfCustody: [],
    description: "Round Brilliant 2,01 ct D VVS1 lab-grown — Diamond Foundry",
    caratWeight: 2.01,
    color: "D",
    clarity: "VVS1",
    shape: "RBC",
    lab: "IGI",
    reportNo: "583924617",
    price: 920,
    currency: "USD",
    location: {
      label: "Diamond Foundry (San Francisco)",
      since: ISO(0, 17),
      source: "ai-email",
    },
    docNumbers: [],
    eventIds: [],
    createdBy: "ai-email",
    aiProposed: true,
    aiSource: {
      messageId: "em-92014",
      snippet: "New CVD batch just arrived, 2.01 D VVS1 EX-EX-EX $460/ct wholesale",
      confidence: 91,
      patternId: "new-announcement",
      chatName: "redacted@example.invalid",
      chatTimestamp: ISO(0, 17),
    },
    createdAt: ISO(0, 17),
    updatedAt: ISO(0, 17),
    stageHistory: [
      { stage: 0, at: ISO(0, 17), actor: "AI", reason: "detected CVD batch email" },
    ],
  },

  /* ═══ BR — lab-grown parcel Stage 1 (in transit) ═══ */
  {
    id: "MV26-0010",
    entity: "br",
    direction: "in",
    stage: 1,
    kind: "lab-parcel",
    counterpartyName: "Pure Grown Diamonds (Mumbai)",
    counterpartyId: 9,
    chainOfCustody: [
      { party: "Pure Grown Diamonds (Surat)", from: ISO(2), to: ISO(1), note: "HPHT lab batch" },
    ],
    description: "Melee +6.5 D-F VS1-VS2 · 24,80 ct / 1340 pcs · lab-grown",
    caratWeight: 24.80,
    color: "DEF",
    clarity: "VS1-VS2",
    shape: "RBC",
    price: 8680,
    currency: "USD",
    quantity: 1340,
    location: {
      label: "In transit · FedEx 883042719201",
      trackingRef: "883042719201",
      since: ISO(1),
      lastUpdate: ISO(0, 8),
      source: "ai-email",
    },
    docNumbers: [],
    eventIds: [],
    createdBy: "ai-email",
    aiProposed: false,
    createdAt: ISO(3, 14),
    updatedAt: ISO(0, 8),
    stageHistory: [
      { stage: 0, at: ISO(3, 14), actor: "AI", reason: "detected lab parcel offer" },
      { stage: 1, at: ISO(2, 10), actor: "Ben", reason: "mazal at $350/ct wholesale" },
    ],
    sellBeforeArrival: true,
  },

  /* ═══ OJ — mounting replenishment (simplified pipeline — counted inventory) ═══ */
  {
    id: "MV26-0008",
    entity: "oj",
    direction: "in",
    stage: 2,
    kind: "mounting",
    counterpartyName: "Hoover & Strong",
    counterpartyId: 7,
    chainOfCustody: [],
    description: "Solitaire Head · Tiffany 6-prong · 18W — qty 6 restock",
    price: 720,
    currency: "EUR",
    quantity: 6,
    mountingId: "MT-001",
    location: {
      label: "ANR workshop receiving",
      since: ISO(0, 12),
      source: "manual",
    },
    docNumbers: ["PI-HVS-2026-04-17"],
    eventIds: [],
    createdBy: "manual",
    aiProposed: false,
    simplifiedIntake: true,
    createdAt: ISO(0, 12),
    updatedAt: ISO(0, 12),
    stageHistory: [
      { stage: 2, at: ISO(0, 12), actor: "Ben", reason: "simplified intake — direct to Stage 2 on PI" },
    ],
  },
];
