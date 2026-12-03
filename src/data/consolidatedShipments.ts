/* ═══ Consolidated Shipment seed ═══

   Per asma-shipment-card.md §1. The Fulfillment surface lives as a 3rd
   tab inside Movements — alongside ↓ Incoming and ↑ Outgoing — called
   Consolidation. Each row in the left rail is one client's shipment;
   the right pane shows the source-breakdown table with full
   destination + logistics details.

   Linkage to Movement cards:
     - parentOutboundId ties the shipment to the outbound SI / CO doc
       that takes off when the consolidation closes. Drives the
       "Consolidating · Albert" chip on the outbound Movement card.
     - sourceMovementId (per line) ties the line to the inbound PI /
       RN doc. Drives the "Feeds → Albert" chip on incoming Movement
       cards.

   Uses existing seed doc IDs so chips render on real cards.
*/

/* Type-ONLY import (erased at build — no runtime edge, so the mutual
   consolidatedShipments ↔ combineOutbound reference is not a real cycle).
   Deliberate: the combine module owns the single definition of what stock a
   line moves and what it cost; re-declaring either shape here would let the two
   drift, and a drifted identity shape is a silent double-sale. */
import type {
  LineStockIdentity,
  LineCostSnapshot,
} from "@/logic/consolidation/combineOutbound";

export type FulfillmentOrigin =
  | "stock-pick"
  | "incoming-direct"
  | "incoming-agent"
  | "memo-recall"
  | "cross-entity"
  | "future-purchase";

export type FulfillmentStatus =
  | "awaiting"
  | "in-transit"
  | "gathered"
  | "on-memo"
  | "cross-entity-pending"
  | "rejected"
  /* Line left in an earlier "Ship what's ready" wave (P6, 2026-07-07). The
     wave decision persists to fulfillment_lines.status so a reload can't
     re-count the line as gathered and double-ship it in the final Release.
     The drafted SI doc no is stamped in the line's nextEvent. */
  | "wave-shipped";

export type FulfillmentLine = {
  id: string;
  seq: number;
  spec: string;
  carats: number;
  origin: FulfillmentOrigin;
  originLabel: string;
  originSupplier?: string;
  status: FulfillmentStatus;
  age: string;
  nextEvent: string;
  outboundEntity?: "br" | "oj";
  sourceMovementId?: string;
  /* Real Singles ID — populated on stock-pick lines so Ship / Release /
     Cancel can walk back the stone's status via stones-overrides
     (User Hold → SLD-SP on Ship; User Hold → AVL-INS on Cancel). When
     undefined, the action skips status patching (other origins manage
     their own stones via PI / SI / CN / WF drafts). */
  singleId?: string;
  /* Per-line sale/consignment value (currency = shipment entity). Defaults from
     the stone's listed_price; editable in the Consolidation table; becomes the
     outgoing SI/CO line amount on Release so the doc posts. Persists to
     fulfillment_lines.value (DB, never localStorage). */
  value?: number;
}
  /* ─── Allocation snapshot (2026-07-25, migration 20260725090000) ───

     A fulfillment line is a SNAPSHOT of what was allocated at combine time —
     never a pointer re-read at Release. Both shapes below are stamped by
     mapDraftLinesToFulfillment from the source draft line and persisted as real
     columns, because the source draft stays EDITABLE on the Outgoing board
     while it is linked:

       · LineStockIdentity — every id the commit cascade acts on (single,
         parcel + sub-parcel band, gem single, gem parcel, jewel, mounting,
         finding, plus the quantity a counted line deducts). Re-deriving these
         from the live draft meant an edit after combining could make Release
         out-take NOTHING, or the WRONG goods, while the unresolved-lines guard
         still passed. `singleId` is declared above too — same field, same type;
         it predates combine and carries the stock-pick semantics documented
         there.

       · LineCostSnapshot — `unitCost` / `costCurrency`, the STABLE acquisition
         basis lineCost.ts stamped on the draft line. Release used to re-resolve
         today's inventory cost (or book no COGS at all for kinds it can't
         resolve) — wrong COGS, wrong profit.

     Optional on purpose: rows written BEFORE that migration have no snapshot,
     and combine-minted lines that reference no inventory (free text, a service)
     or carry no known cost basis (diamonds today, parcels) legitimately have
     none either. Absent ≠ zero — treat it as "unknown", and only then fall back
     to the legacy parseCombinedLineId route. */
  & LineStockIdentity
  & LineCostSnapshot;

export type ShipmentDestination = {
  recipientName: string;
  company?: string;
  street: string;
  city: string;
  postalCode: string;
  country: string;
  countryCode: string;
  phone: string;
  email?: string;
  eta: string;
};

export type ConsolidatedShipment = {
  id: string;
  inquiryId: string;
  title: string;
  clientName: string;
  destinationCity: string;
  destination: ShipmentDestination;
  hub: string;
  shipBy: string;
  carrier: string;
  entity: "br" | "oj" | "gd";
  parentOutboundId?: string;
  lines: FulfillmentLine[];
};

export const consolidatedShipments: ConsolidatedShipment[] = [
  {
    id: "CS-2026-001",
    inquiryId: "INQ-ALBERT-7041",
    title: "Shipment to Albert · 35 stones",
    clientName: "Albert Diamonds",
    destinationCity: "Tel Aviv, IL",
    destination: {
      recipientName: "Albert Cohen",
      company: "Albert Diamonds Ltd.",
      street: "20 Tuval St, Bourse Tower, Floor 14",
      city: "Ramat Gan",
      postalCode: "5252247",
      country: "Israel",
      countryCode: "IL",
      phone: "+972 3 612 3344",
      email: "redacted@example.invalid",
      eta: "2026-05-24",
    },
    hub: "Diamond Office Antwerp",
    shipBy: "2026-05-22",
    carrier: "Malca-Amit",
    entity: "br",
    parentOutboundId: "SI26-DR-002",
    lines: [
      ...mitulLines("PI26-DR-014"),
      { id: "FL-031", seq: 31, spec: "GIA RBC 3,02 D VVS1 3X N [8842]", carats: 3.02, origin: "incoming-direct", originLabel: "NYC Dealer · PI-2204", originSupplier: "Goldman & Sons (New York)", status: "in-transit", age: "in transit 2d", nextEvent: "Expected at hub Mon", sourceMovementId: "PI26-DR-001" },
      { id: "FL-032", seq: 32, spec: "GIA EM 4,17 F VS1 EX EX N [3309]", carats: 4.17, origin: "incoming-direct", originLabel: "HK Dealer · PI-2207", originSupplier: "Tai Hing (Hong Kong)", status: "awaiting", age: "ordered 1d", nextEvent: "Cert pending — awaiting GIA release" },
      { id: "FL-033", seq: 33, spec: "GIA OV 2,56 E VS2 3X N [4421]", carats: 2.56, origin: "incoming-direct", originLabel: "Surat Dealer · PI-2211", originSupplier: "Hari Krishna Exports", status: "in-transit", age: "in transit 3d", nextEvent: "Expected at hub Wed", sourceMovementId: "PI26-DR-022" },
      { id: "FL-034", seq: 34, spec: "GIA RBC 5,01 D IF 3X N [9912]", carats: 5.01, origin: "memo-recall", originLabel: "Berlin client (memo M-1842)", status: "on-memo", age: "memo 14d · recall sent 2d", nextEvent: "Memo recall sent — awaiting reply" },
      { id: "FL-035", seq: 35, spec: "GIA RBC 2,01 D VS2 3X N [3920]", carats: 2.01, origin: "stock-pick", originLabel: "BR Safe · DS24-P22E", status: "gathered", age: "reserved today", nextEvent: "—", singleId: "DS24-P22E" },
    ],
  },
  {
    id: "CS-2026-002",
    inquiryId: "INQ-MEHUL-7082",
    title: "Shipment to Mehul Shah · 8 stones",
    clientName: "Shah Brothers",
    destinationCity: "Mumbai, IN",
    destination: { recipientName: "Mehul Shah", company: "Shah Brothers Diamonds Pvt Ltd", street: "BDB Tower, A-2 Floor 5, Bharat Diamond Bourse", city: "Mumbai (Bandra-Kurla Complex)", postalCode: "400051", country: "India", countryCode: "IN", phone: "+91 22 4555 1212", email: "redacted@example.invalid", eta: "2026-05-21" },
    hub: "Diamond Office Antwerp",
    shipBy: "2026-05-19",
    carrier: "Brinks",
    entity: "br",
    lines: [
      { id: "M-001", seq: 1, spec: "GIA RBC 1,52 G VS1 3X N [4101]", carats: 1.52, origin: "incoming-agent", originLabel: "Mitul · IN-7820", originSupplier: "Supplier A (Surat)", status: "gathered", age: "2d at hub", nextEvent: "—", sourceMovementId: "PI26-DR-014" },
      { id: "M-002", seq: 2, spec: "GIA RBC 1,51 F VS2 3X N [4118]", carats: 1.51, origin: "incoming-agent", originLabel: "Mitul · IN-7820", originSupplier: "Supplier A (Surat)", status: "gathered", age: "2d at hub", nextEvent: "—", sourceMovementId: "PI26-DR-014" },
      { id: "M-003", seq: 3, spec: "GIA RBC 2,01 E VS1 3X N [4127]", carats: 2.01, origin: "incoming-agent", originLabel: "Mitul · IN-7820", originSupplier: "Supplier B (Mumbai)", status: "gathered", age: "2d at hub", nextEvent: "—", sourceMovementId: "PI26-DR-014" },
      { id: "M-004", seq: 4, spec: "GIA RBC 1,02 D VVS2 3X N [4133]", carats: 1.02, origin: "stock-pick", originLabel: "BR Safe · DS25-HXL1", status: "gathered", age: "reserved 1d", nextEvent: "—", singleId: "DS25-HXL1" },
      { id: "M-005", seq: 5, spec: "GIA PR 1,72 F VS1 EX EX N [4140]", carats: 1.72, origin: "incoming-direct", originLabel: "Surat Dealer · PI-2213", originSupplier: "Hari Krishna Exports", status: "in-transit", age: "in transit 1d", nextEvent: "Expected at hub Mon", sourceMovementId: "PI26-DR-022" },
      { id: "M-006", seq: 6, spec: "GIA RBC 1,55 G VS2 3X N [4148]", carats: 1.55, origin: "incoming-agent", originLabel: "Mitul · IN-7820", originSupplier: "Supplier C (Surat)", status: "gathered", age: "2d at hub", nextEvent: "—", sourceMovementId: "PI26-DR-014" },
      { id: "M-007", seq: 7, spec: "GIA EM 1,81 E VS1 EX EX N [4155]", carats: 1.81, origin: "incoming-direct", originLabel: "Antwerp Dealer · PI-2216", originSupplier: "Diamco BVBA", status: "in-transit", age: "in transit 1d", nextEvent: "Expected at hub Tue" },
      { id: "M-008", seq: 8, spec: "GIA RBC 1,02 F VS2 3X N [4162]", carats: 1.02, origin: "stock-pick", originLabel: "BR Safe · PS25-U71K", status: "gathered", age: "reserved 1d", nextEvent: "—", singleId: "PS25-U71K" },
    ],
  },
  {
    id: "CS-2026-003",
    inquiryId: "INQ-SCHWARTZ-7095",
    title: "Shipment to Schwartz Jewelers · 12 stones",
    clientName: "Schwartz Jewelers",
    destinationCity: "New York, US",
    destination: { recipientName: "Daniel Schwartz", company: "Schwartz Jewelers Inc.", street: "580 Fifth Avenue, Suite 1205", city: "New York, NY", postalCode: "10036", country: "United States", countryCode: "US", phone: "+1 212 869 4400", email: "redacted@example.invalid", eta: "2026-05-26" },
    hub: "Diamond Office Antwerp",
    shipBy: "2026-05-23",
    carrier: "Ferrari Group",
    entity: "br",
    lines: [
      { id: "S-001", seq: 1, spec: "GIA RBC 2,53 D VVS2 3X N [5210]", carats: 2.53, origin: "incoming-agent", originLabel: "Mitul · IN-7820", originSupplier: "Supplier A (Surat)", status: "gathered", age: "3d at hub", nextEvent: "—", sourceMovementId: "PI26-DR-014" },
      { id: "S-002", seq: 2, spec: "GIA RBC 2,52 D VVS2 3X N [5217]", carats: 2.52, origin: "incoming-agent", originLabel: "Mitul · IN-7820", originSupplier: "Supplier A (Surat)", status: "gathered", age: "3d at hub", nextEvent: "—", sourceMovementId: "PI26-DR-014" },
      { id: "S-003", seq: 3, spec: "GIA OV 3,14 E VS1 3X N [5224]", carats: 3.14, origin: "incoming-direct", originLabel: "NYC Dealer · PI-2220", originSupplier: "Goldman & Sons (New York)", status: "in-transit", age: "in transit 4d", nextEvent: "Expected at hub Fri", sourceMovementId: "PI26-DR-001" },
      { id: "S-004", seq: 4, spec: "GIA RBC 1,01 F VS1 3X N [5231]", carats: 1.01, origin: "stock-pick", originLabel: "BR Safe · PS25-RCWX", status: "gathered", age: "reserved 4d", nextEvent: "—", singleId: "PS25-RCWX" },
      { id: "S-005", seq: 5, spec: "GIA RBC 1,02 F VS1 3X N [5238]", carats: 1.02, origin: "stock-pick", originLabel: "BR Safe · PS25-94YK", status: "gathered", age: "reserved 4d", nextEvent: "—", singleId: "PS25-94YK" },
      { id: "S-006", seq: 6, spec: "GIA EM 4,02 D IF EX EX N [5244]", carats: 4.02, origin: "memo-recall", originLabel: "London client (memo M-1855)", status: "on-memo", age: "memo 21d · recall sent 5d", nextEvent: "Day-7 amber — chase up" },
      { id: "S-007", seq: 7, spec: "GIA RBC 1,52 E VS2 3X N [5251]", carats: 1.52, origin: "incoming-agent", originLabel: "Mitul · IN-7820", originSupplier: "Supplier B (Mumbai)", status: "gathered", age: "3d at hub", nextEvent: "—", sourceMovementId: "PI26-DR-014" },
      { id: "S-008", seq: 8, spec: "GIA PR 2,01 F VS1 EX EX N [5258]", carats: 2.01, origin: "incoming-agent", originLabel: "Mitul · IN-7820", originSupplier: "Supplier C (Surat)", status: "gathered", age: "3d at hub", nextEvent: "—", sourceMovementId: "PI26-DR-014" },
      { id: "S-009", seq: 9, spec: "GIA RBC 1,71 G VS1 3X N [5265]", carats: 1.71, origin: "cross-entity", originLabel: "OJ inventory · transfer", originSupplier: "OnlyJewels (Antwerp)", status: "cross-entity-pending", age: "transfer drafted 1d", nextEvent: "Review BR→OJ SI/PI pair" },
      { id: "S-010", seq: 10, spec: "GIA RBC 1,72 G VS1 3X N [5272]", carats: 1.72, origin: "cross-entity", originLabel: "OJ inventory · transfer", originSupplier: "OnlyJewels (Antwerp)", status: "cross-entity-pending", age: "transfer drafted 1d", nextEvent: "Review BR→OJ SI/PI pair" },
      { id: "S-011", seq: 11, spec: "Sourcing — RBC 1,5ct F VS2", carats: 1.5, origin: "future-purchase", originLabel: "Sourcing ticket open", status: "awaiting", age: "open 2d", nextEvent: "Quote pending from 3 suppliers" },
      { id: "S-012", seq: 12, spec: "GIA RBC 1,03 D VVS1 3X N [5286]", carats: 1.03, origin: "incoming-direct", originLabel: "Antwerp Dealer · PI-2222", originSupplier: "Diamco BVBA", status: "in-transit", age: "in transit 2d", nextEvent: "Expected at hub Wed" },
    ],
  },
];

function mitulLines(batchDocId: string): FulfillmentLine[] {
  const out: FulfillmentLine[] = [];
  const baseSpec = [
    "GIA RBC 1,01 F VS1 3X N", "GIA RBC 1,02 F VS1 3X N", "GIA RBC 1,01 G VS2 3X N",
    "GIA RBC 1,03 E VS2 3X N", "GIA RBC 1,01 D VVS2 3X N", "GIA RBC 1,05 F VS1 3X N",
    "GIA RBC 1,02 G VS1 3X N", "GIA RBC 1,07 E VS2 3X N", "GIA RBC 1,01 E VS1 3X N",
    "GIA RBC 1,03 F VS2 3X N", "GIA RBC 1,04 D VS2 3X N", "GIA RBC 1,01 G VS1 3X N",
    "GIA RBC 1,02 D VVS2 3X N", "GIA RBC 1,08 F VS1 3X N", "GIA RBC 1,05 E VS2 3X N",
    "GIA RBC 1,01 D VS1 3X N", "GIA RBC 1,02 F VS2 3X N", "GIA RBC 1,03 G VS1 3X N",
    "GIA RBC 1,04 E VS2 3X N", "GIA RBC 1,01 F VVS1 3X N", "GIA RBC 1,02 E VS2 3X N",
    "GIA RBC 1,01 G VVS2 3X N", "GIA RBC 1,05 D VS2 3X N", "GIA RBC 1,03 F VS1 3X N",
    "GIA RBC 1,02 D VS2 3X N", "GIA RBC 1,06 F VS1 3X N", "GIA RBC 1,04 G VS1 3X N",
    "GIA RBC 1,02 E VVS2 3X N", "GIA RBC 1,01 F VS2 3X N", "GIA RBC 1,03 D VS1 3X N",
  ];
  for (let i = 0; i < 30; i++) {
    const certTail = String(7100 + i * 13);
    let status: FulfillmentStatus = "in-transit";
    let age = "in transit 4d";
    let next = "Expected at hub Fri";
    if (i < 18) { status = "gathered"; age = `${(i % 5) + 1}d at hub`; next = "—"; }
    else if (i < 24) { status = "in-transit"; age = "in transit 4d"; next = "Expected at hub Fri"; }
    else if (i < 27) { status = "awaiting"; age = "awaiting batch packing"; next = "Mitul packing target Mon"; }
    else if (i < 29) { status = "cross-entity-pending"; age = "transfer drafted today"; next = "Review BR→OJ SI/PI pair"; }
    else { status = "rejected"; age = "rejected at QC today"; next = "Replace or short-ship"; }
    out.push({
      id: `FL-${String(i + 1).padStart(3, "0")}`,
      seq: i + 1,
      spec: `${baseSpec[i]} [${certTail}]`,
      carats: parseFloat(baseSpec[i].split(" ")[2].replace(",", ".")),
      origin: "incoming-agent",
      originLabel: "Mitul · IN-7820",
      originSupplier: i % 3 === 0 ? "Supplier A (Surat)" : i % 3 === 1 ? "Supplier B (Mumbai)" : "Supplier C (Surat)",
      status, age, nextEvent: next,
      sourceMovementId: batchDocId,
    });
  }
  return out;
}

export function getConsolidatedShipment(id: string): ConsolidatedShipment | undefined {
  return consolidatedShipments.find((s) => s.id === id);
}

/* Live-only board (2026-06-26, Ife): the demo consolidation seed is HIDDEN so the
   Consolidation tab + "Feeds N consolidations" footers show only real data. The
   `consolidatedShipments` array stays as backup/structure. Flip back to `true` to
   show the demo again. */
const SHOW_CONSOLIDATION_SEED = false;

export function findParentShipmentFor(docId: string): ConsolidatedShipment | undefined {
  if (!SHOW_CONSOLIDATION_SEED) return undefined;
  return consolidatedShipments.find((s) => s.parentOutboundId === docId);
}

export function findFeederShipmentsFor(docId: string): ConsolidatedShipment[] {
  if (!SHOW_CONSOLIDATION_SEED) return [];
  return consolidatedShipments.filter((s) =>
    s.lines.some((l) => l.sourceMovementId === docId),
  );
}

export const ORIGIN_META: Record<FulfillmentOrigin, { glyph: string; label: string; tone: string }> = {
  "stock-pick":       { glyph: "▣", label: "Stock",       tone: "bg-gray-100 text-gray-700 border-gray-300" },
  "incoming-direct":  { glyph: "↓", label: "Direct",      tone: "bg-blue-50 text-blue-700 border-blue-200" },
  "incoming-agent":   { glyph: "⌬", label: "Agent",       tone: "bg-violet-50 text-violet-700 border-violet-200" },
  "memo-recall":      { glyph: "↩", label: "Memo recall", tone: "bg-orange-50 text-orange-700 border-orange-200" },
  "cross-entity":     { glyph: "⇄", label: "Cross-entity", tone: "bg-amber-50 text-amber-700 border-amber-200" },
  "future-purchase":  { glyph: "?",  label: "To source",  tone: "bg-rose-50 text-rose-700 border-rose-200" },
};

export const STATUS_META: Record<FulfillmentStatus, { label: string; tone: string }> = {
  "awaiting":              { label: "Awaiting",      tone: "bg-amber-50 text-amber-700 border-amber-200" },
  "in-transit":            { label: "In transit",    tone: "bg-blue-50 text-blue-700 border-blue-200" },
  "gathered":              { label: "Gathered",      tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  "on-memo":               { label: "On memo",       tone: "bg-orange-50 text-orange-700 border-orange-200" },
  "cross-entity-pending":  { label: "Cross-entity",  tone: "bg-violet-50 text-violet-700 border-violet-200" },
  "rejected":              { label: "Rejected",      tone: "bg-gray-100 text-gray-500 border-gray-300" },
  /* ** FLAG FOR BEN: plain done-tone chip for wave-shipped lines — restyle. */
  "wave-shipped":          { label: "Wave shipped",  tone: "bg-gray-100 text-gray-600 border-gray-300" },
};

export function isMultiSource(s: ConsolidatedShipment): boolean {
  const origins = new Set(s.lines.filter((l) => l.status !== "rejected").map((l) => l.origin));
  return origins.size > 1;
}

/* ─── Live additions layer (localStorage override) ─── */

/* When a stone list lands via the modal and gets auto-allocated to
   open shipments, the matched rows need to flow into the Consolidation
   table so they show up immediately + the Cockpit tile counts them.

   Layer: localStorage key `sprks.consolidation-adds.v1`, shape
   Record<shipmentId, FulfillmentLine[]>. Reads merge with the seed.
   Writes dispatch a custom event so React consumers re-render. */

const ADDS_KEY = "sprks.consolidation-adds.v1";
const ADDS_EVENT = "sprks-consolidation-adds-changed";

type AddsStore = Record<string, FulfillmentLine[]>;

function readAdds(): AddsStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(ADDS_KEY);
    return raw ? (JSON.parse(raw) as AddsStore) : {};
  } catch { return {}; }
}

function writeAdds(s: AddsStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ADDS_KEY, JSON.stringify(s));
    window.dispatchEvent(new Event(ADDS_EVENT));
  } catch { /* private mode / quota */ }
}

/** Append lines to a shipment. Used when the Stone list modal confirms
    and the new draft PI's lines need to flow into the live state. */
export function addLinesToShipment(shipmentId: string, lines: FulfillmentLine[]): void {
  const store = readAdds();
  store[shipmentId] = [...(store[shipmentId] ?? []), ...lines];
  writeAdds(store);
}

/** Read the consolidatedShipments seed with localStorage adds merged in.
    Use this in place of the raw `consolidatedShipments` import when
    you need the live state. */
export function getConsolidatedShipmentsLive(): ConsolidatedShipment[] {
  if (!SHOW_CONSOLIDATION_SEED) return [];
  const adds = readAdds();
  return consolidatedShipments.map((s) => {
    const extras = adds[s.id] ?? [];
    if (extras.length === 0) return s;
    return { ...s, lines: [...s.lines, ...extras] };
  });
}

/** Subscribe to localStorage changes (modal confirm or cross-tab
    update). Pass a callback that re-reads via getConsolidatedShipmentsLive. */
export function subscribeConsolidationAdds(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb();
  window.addEventListener(ADDS_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(ADDS_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

/* ─── Live-aware lookup helpers ─── */

/** Like findFeederShipmentsFor but reads through the live overrides. */
export function findFeederShipmentsForLive(docId: string): ConsolidatedShipment[] {
  return getConsolidatedShipmentsLive().filter((s) =>
    s.lines.some((l) => l.sourceMovementId === docId),
  );
}

/* ─── Wave-2 pending ledger ─── */
/* When Asma resolves a short-count line with the "Wave 2" outcome, a
   placeholder PI gets drafted to represent "the sender confirmed this
   stone ships next batch." That placeholder sits in Movements →
   Incoming → Confirmed waiting for the real inbound to land. When a
   new stone list arrives from the SAME sender (via StoneListModal,
   AI catch, or manual draft), we surface the pending placeholders as
   pair-able chips so Asma can manually link the real inbound to the
   placeholder.

   No silent auto-pairing — per Asma's "never auto-allocate silently"
   rule. The chip surfaces; the operator confirms.

   Storage (Wave-2 DB-backing, 2026-07-07): the durable ledger is the
   `wave2_pending` table (migration 20260707210000, wave2PendingRepo);
   localStorage key sprks.wave2-pending.v1 stays as the SYNC READ CACHE
   the same helpers always served — hydrated from the DB on subscribe +
   on every realtime change, kept as offline fallback when a fetch
   fails (last-hydrated snapshot, same posture as teamDirectoryRepo).
   All four public helpers keep their original signatures; writes go
   cache-first (instant UI) then mirror to the DB fire-and-forget.

   Close timing (spec §4 blocker b — commit-time, not draft-time):
     pair   → stampWave2PendingPaired  (pairedDocNo set; chip hides)
     commit → finalizeWave2PendingPaired (pairedAt stamped; closed, kept)
     discard→ clearWave2PendingPairing  (pairedDocNo nulled; chip returns) */

export type Wave2Pending = {
  /** Doc number of the placeholder PI drafted via Wave-2 outcome. */
  placeholderDocNo: string;
  /** Sender label as it appeared on the original short-count line
      (e.g. "Mitul · IN-7820", "Goldman & Sons (New York)"). Used for
      fuzzy match against incoming PI's `contact` field. */
  senderLabel: string;
  /** Original line spec, e.g. "GIA RBC 2,01 D VS2 3X N [3920]". */
  spec: string;
  /** Carats — secondary match signal when sender names drift slightly. */
  carats: number;
  /** Shipment this Wave-2 placeholder belongs to (so we can re-allocate
      the matched stone back to the consolidation). */
  shipmentId: string;
  /** Original line id on the consolidation row that triggered Wave-2 —
      reference for the operator. */
  lineId: string;
  /** ISO timestamp the placeholder was drafted. Used to age the chip. */
  createdAt: string;
  /** Entity scope for the DB mirror (RLS). Optional — entries recorded
      before the DB backing carry none and stay device-local. */
  entity?: "br" | "oj" | "gd";
  /** Soft-close step 1: doc no of the incoming PI the operator paired to
      this placeholder. While set, the entry stops surfacing as a pending
      match (chip hides) — but it is NOT closed until that PI commits. */
  pairedDocNo?: string;
  /** Soft-close step 2: ISO stamp when the paired PI committed. Finalized
      entries drop out of the cache on the next hydrate (the DB row stays
      as the audit trail — never deleted by the pairing flow). */
  pairedAt?: string;
};

const WAVE2_KEY = "sprks.wave2-pending.v1";
const WAVE2_EVENT = "sprks-wave2-pending-changed";

export function readWave2Pending(): Wave2Pending[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(WAVE2_KEY);
    return raw ? (JSON.parse(raw) as Wave2Pending[]) : [];
  } catch { return []; }
}

function writeWave2Cache(list: Wave2Pending[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WAVE2_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event(WAVE2_EVENT));
  } catch { /* private mode / quota */ }
}

/** Fire-and-forget DB mirror — dynamic import keeps this data module free of
    a hard supabase dependency at eval time (same guard idiom as the commit
    chokepoint's CO→SI block in draftDocumentStore). Silent-warn on failure:
    the cache stays correct for this device regardless. */
function mirrorWave2(
  op: string,
  fn: (repo: typeof import("@/lib/supabase/wave2PendingRepo")) => Promise<void>,
): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const repo = await import("@/lib/supabase/wave2PendingRepo");
      await fn(repo);
    } catch (err) {
      console.warn(`[wave2Pending] DB mirror (${op}) failed:`, err);
    }
  })();
}

/* Re-entrancy latch so overlapping realtime events don't stack fetches. */
let wave2HydrateInFlight = false;

/** Re-read the OPEN ledger (paired_at is null) from the DB and replace the
    cache with it. DB wins when reachable; on a failed fetch the last-hydrated
    cache stays (offline fallback). Local-only entries with no `entity` tag
    predate the DB backing — kept so a legacy device-local placeholder still
    surfaces its chip. */
export function hydrateWave2PendingFromDb(): void {
  if (typeof window === "undefined" || wave2HydrateInFlight) return;
  wave2HydrateInFlight = true;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { fetchOpenWave2Pending } = await import("@/lib/supabase/wave2PendingRepo");
      const dbRows = await fetchOpenWave2Pending();
      const dbDocs = new Set(dbRows.map((e) => e.placeholderDocNo));
      /* A SUCCESSFUL fetch is authoritative: keep only legacy untagged entries
         (predate the DB backing). We must NOT retain an entity-tagged entry the
         open-fetch omits — it's either closed elsewhere or its insert never
         landed; keeping it would resurrect a closed placeholder on another
         device (double-pair). Durability for a transient insert failure is
         handled by the insert RETRY below, not by out-voting the DB here. On a
         FAILED fetch the catch keeps the whole local cache (offline fallback). */
      const legacyLocalOnly = readWave2Pending().filter(
        (e) => !dbDocs.has(e.placeholderDocNo) && !e.entity,
      );
      writeWave2Cache([...dbRows, ...legacyLocalOnly]);
    } catch (err) {
      console.warn("[wave2Pending] hydrate failed — keeping local cache:", err);
    } finally {
      wave2HydrateInFlight = false;
    }
  })();
}

export function recordWave2Pending(entry: Wave2Pending): void {
  if (typeof window === "undefined") return;
  const all = readWave2Pending();
  all.push(entry);
  writeWave2Cache(all);
  /* Durability: hydrate trusts the DB and drops entity-tagged entries it
     doesn't return, so a fire-and-forget insert that fails on a transient
     blip would be silently lost — and the incoming PI would never surface
     its "pair to placeholder" chip. Retry the insert so a transient failure
     recovers and the row lands (hydrate then keeps it). */
  void insertWave2PendingWithRetry(entry.placeholderDocNo);
}

async function insertWave2PendingWithRetry(placeholderDocNo: string): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return;
    const repo = await import("@/lib/supabase/wave2PendingRepo");
    for (let attempt = 0; attempt < 4; attempt++) {
      /* Re-read the live entry each attempt: if it was paired or removed while
         we were backing off, stop — never upsert a stale/closed row back into
         the DB (that would strand a permanently-open orphan that resurrects on
         every device). */
      const current = readWave2Pending().find((e) => e.placeholderDocNo === placeholderDocNo);
      if (!current || current.pairedDocNo || current.pairedAt) return;
      try {
        await repo.insertWave2Pending(current);
        return;
      } catch (err) {
        if (attempt === 3) {
          console.warn("[wave2Pending] insert failed after retries — placeholder not persisted:", err);
          return;
        }
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
  } catch (err) {
    console.warn("[wave2Pending] insert setup failed:", err);
  }
}

/** Hard-remove an entry (cache + DB row). NOT part of the pairing flow any
    more — pairing soft-closes via stampWave2PendingPaired /
    finalizeWave2PendingPaired so the audit trail keeps the row. Kept for
    manual cleanup + API compatibility. */
export function removeWave2Pending(placeholderDocNo: string): void {
  if (typeof window === "undefined") return;
  writeWave2Cache(readWave2Pending().filter((e) => e.placeholderDocNo !== placeholderDocNo));
  mirrorWave2("delete", (repo) => repo.deleteWave2Pending(placeholderDocNo));
}

/** Operator paired an incoming PI to the placeholder — soft-hide (chip stops
    surfacing) without closing. The placeholder finalizes when that PI commits
    (finalizeWave2PendingPaired) or un-pairs if it's discarded
    (clearWave2PendingPairing). */
export function stampWave2PendingPaired(placeholderDocNo: string, pairedDocNo: string): void {
  if (typeof window === "undefined") return;
  writeWave2Cache(readWave2Pending().map((e) =>
    e.placeholderDocNo === placeholderDocNo && !e.pairedAt ? { ...e, pairedDocNo } : e,
  ));
  mirrorWave2("stampPaired", (repo) => repo.stampWave2Paired(placeholderDocNo, pairedDocNo));
}

/** The paired PI committed — stamp pairedAt (closed). The cache entry keeps
    the stamp until the next hydrate drops it; the DB row stays for audit. */
export function finalizeWave2PendingPaired(pairedDocNo: string): void {
  if (typeof window === "undefined") return;
  const now = new Date().toISOString();
  writeWave2Cache(readWave2Pending().map((e) =>
    e.pairedDocNo === pairedDocNo && !e.pairedAt ? { ...e, pairedAt: now } : e,
  ));
  mirrorWave2("finalizePaired", (repo) => repo.finalizeWave2Paired(pairedDocNo));
}

/** The paired draft was discarded before commit — un-pair so the chip returns
    (spec §4 blocker b: a discarded draft must not orphan the placeholder).
    Only touches paired-but-not-finalized entries. */
export function clearWave2PendingPairing(pairedDocNo: string): void {
  if (typeof window === "undefined") return;
  writeWave2Cache(readWave2Pending().map((e) =>
    e.pairedDocNo === pairedDocNo && !e.pairedAt ? { ...e, pairedDocNo: undefined } : e,
  ));
  mirrorWave2("clearPairing", (repo) => repo.clearWave2Pairing(pairedDocNo));
}

/** Loose sender match — case-insensitive substring on either direction.
    "Mitul" matches "Mitul · IN-7820"; "Goldman & Sons (New York)"
    matches "NYC Dealer · PI-2204" only if the operator typed in a
    Goldman name. The match is intentionally lenient because senders
    spell their names different ways on different docs. Entries already
    paired to a PI (even pre-commit) never surface — the chip hides the
    moment the operator confirms the pair.

    `entity` scoping: the DB-backed hydrate can fill the cache with EVERY
    entity the signed-in user can see — without this filter a BR stone
    list could surface an OJ/GD placeholder from the same sender and pair
    a BR PI onto another entity's shipment (cross-entity misallocation).
    Legacy device-local entries with no entity tag still surface (they
    predate the tag and are this operator's own drafts by definition). */
export function findWave2MatchesForSender(sender: string, entity?: string): Wave2Pending[] {
  if (!sender) return [];
  const needle = sender.trim().toLowerCase();
  if (!needle) return [];
  return readWave2Pending().filter((e) => {
    if (e.pairedDocNo || e.pairedAt) return false;
    if (entity && e.entity && e.entity !== entity) return false;
    const hay = e.senderLabel.toLowerCase();
    return hay.includes(needle) || needle.includes(hay) ||
      // also match on first token (e.g. "Goldman" matches "Goldman & Sons (New York)")
      hay.split(/\s|·|·/)[0]?.toLowerCase() === needle.split(/\s|·|·/)[0]?.toLowerCase();
  });
}

/* Realtime lifecycle: ONE shared live subscription while anyone is listening
   (ref-counted), feeding hydrateWave2PendingFromDb → cache write → WAVE2_EVENT
   → every subscriber's callback. Cross-tab updates still ride the storage
   event, exactly as before. */
let wave2LiveCount = 0;
let wave2LiveStop: (() => void) | undefined;

export function subscribeWave2Pending(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb();
  window.addEventListener(WAVE2_EVENT, handler);
  window.addEventListener("storage", handler);
  wave2LiveCount++;
  if (wave2LiveCount === 1 && !wave2LiveStop) {
    let alive = true;
    wave2LiveStop = () => { alive = false; };
    void (async () => {
      try {
        const { supabaseConfigured } = await import("@/lib/supabase/client");
        if (!supabaseConfigured()) return;
        const { subscribeWave2PendingLive } = await import("@/lib/supabase/wave2PendingRepo");
        if (!alive) return;
        const stop = subscribeWave2PendingLive(() => hydrateWave2PendingFromDb());
        if (!alive) { stop(); return; }
        wave2LiveStop = () => { alive = false; stop(); };
      } catch (err) {
        console.warn("[wave2Pending] realtime subscribe failed:", err);
      }
    })();
  }
  hydrateWave2PendingFromDb();
  return () => {
    window.removeEventListener(WAVE2_EVENT, handler);
    window.removeEventListener("storage", handler);
    wave2LiveCount = Math.max(0, wave2LiveCount - 1);
    if (wave2LiveCount === 0 && wave2LiveStop) {
      wave2LiveStop();
      wave2LiveStop = undefined;
    }
  };
}

/* ═══ Fulfillment action audit log ═══
   Per briefs/consolidation-row-actions-audit-trail.md.
   Every row action on a Consolidation shipment records:
     { lineId, shipmentId, kind, actorId, actorName, at, detail? }
   Persisted to localStorage (Phase 1; Phase 3 mirrors to Supabase).
*/

export type FulfillmentActionKind =
  | "gathered"
  | "recall-drafted"
  | "transfer-drafted"
  | "wave2-drafted"
  | "lost-drafted"
  | "cancelled-drafted"
  | "replacement-tagged"
  | "wave-shipped"
  | "released"
  | "shipment-cancelled"
  /* Outbound drafts merged into this consolidation; sources consumed
     (combine on-ramp, 2026-07-24). */
  | "combined-drafted";

export type FulfillmentAction = {
  id: string;
  shipmentId: string;
  lineId?: string;       // omitted for shipment-level actions
  kind: FulfillmentActionKind;
  actorId: string;
  actorName: string;
  at: string;            // ISO
  detail?: string;       // human-readable: spec, doc no, etc.
};

const FULFILL_ACTIONS_KEY = "sprks.consolidation-actions.v1";
const FULFILL_ACTIONS_EVENT = "sprks-consolidation-actions-changed";

function readActions(): FulfillmentAction[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FULFILL_ACTIONS_KEY);
    return raw ? (JSON.parse(raw) as FulfillmentAction[]) : [];
  } catch { return []; }
}

function writeActions(list: FulfillmentAction[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FULFILL_ACTIONS_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event(FULFILL_ACTIONS_EVENT));
  } catch { /* private mode / quota */ }
}

/** Record a row / shipment action. Caller supplies the kind + a short
    detail. Returns the recorded entry. */
export function recordFulfillmentAction(input: {
  shipmentId: string;
  lineId?: string;
  kind: FulfillmentActionKind;
  actorId: string;
  actorName: string;
  detail?: string;
}): FulfillmentAction {
  const entry: FulfillmentAction = {
    id: `fa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    shipmentId: input.shipmentId,
    lineId: input.lineId,
    kind: input.kind,
    actorId: input.actorId,
    actorName: input.actorName,
    at: new Date().toISOString(),
    detail: input.detail,
  };
  const list = readActions();
  list.push(entry);
  writeActions(list);
  return entry;
}

/** All actions for a given shipment, newest-first. */
export function listFulfillmentActionsForShipment(shipmentId: string): FulfillmentAction[] {
  return readActions()
    .filter((a) => a.shipmentId === shipmentId)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}

/** Latest action recorded against a specific line, or undefined. */
export function lastFulfillmentActionForLine(lineId: string): FulfillmentAction | undefined {
  const matches = readActions().filter((a) => a.lineId === lineId);
  if (matches.length === 0) return undefined;
  return matches.reduce((latest, a) => (a.at > latest.at ? a : latest), matches[0]);
}

/** Merge a batch of actions (just fetched from Supabase, or received
    over realtime) into the local store. Dedups by id so re-hydrating
    is safe. Fires the change event once at the end. */
export function mergeFulfillmentActions(incoming: FulfillmentAction[]): void {
  if (incoming.length === 0) return;
  const existing = readActions();
  const seen = new Set(existing.map((a) => a.id));
  const additions = incoming.filter((a) => !seen.has(a.id));
  if (additions.length === 0) return;
  writeActions([...existing, ...additions]);
}

export function subscribeFulfillmentActions(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb();
  window.addEventListener(FULFILL_ACTIONS_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(FULFILL_ACTIONS_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

/** Short label for a kind — used on row hover. */
export function fulfillmentActionLabel(kind: FulfillmentActionKind): string {
  switch (kind) {
    case "gathered": return "Gathered";
    case "recall-drafted": return "Recall drafted";
    case "transfer-drafted": return "Transfer drafted";
    case "wave2-drafted": return "Wave-2 drafted";
    case "lost-drafted": return "Insurance claim drafted";
    case "cancelled-drafted": return "Cancelled draft";
    case "replacement-tagged": return "Tagged for replacement";
    case "wave-shipped": return "Wave shipped";
    case "released": return "Released";
    case "shipment-cancelled": return "Shipment cancelled";
    case "combined-drafted": return "Combined from outbound drafts";
  }
}

/** Format an ISO timestamp as a short relative caption ("today 14:32",
    "yesterday 09:11", or "2026-05-19 17:45"). */
export function formatActionTime(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    if (sameDay) return `today ${hhmm}`;
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    if (
      d.getFullYear() === yest.getFullYear() &&
      d.getMonth() === yest.getMonth() &&
      d.getDate() === yest.getDate()
    ) return `yesterday ${hhmm}`;
    return `${d.toISOString().slice(0, 10)} ${hhmm}`;
  } catch { return iso; }
}
