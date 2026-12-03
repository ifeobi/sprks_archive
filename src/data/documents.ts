/* Phase A mock data. Phase B: replace with API endpoint. */
/* Documents data — replaces the old orders.ts.
   Every record is tagged with entity (br/oj/gd), group (one of 5 tab
   groups), and subtype (the specific doc code). Shipping artifacts
   (DN/RN/SS) are in the data set but carry `group: "shipping"` so
   they're excluded from top-level tabs and only appear inside their
   parent document's Shipping sub-tab. See
   src/docs/briefs/documents-section.md for the full spec. */
/* eslint-disable */
// Import the pure helper from its home module, NOT the "@/lib/format" barrel:
// the barrel ALSO re-exports the `useFormat` client hook (which imports react),
// so importing formatMoney through the barrel pulls react into this data
// module. Server-side notification sources (overdueInvoiceSource /
// stuckShipmentSource) import `documentsData` from here, so a react edge here
// breaks `next build` at the RSC boundary. The deep path resolves to the
// identical formatMoney with no behavior change.
import { formatMoney } from "@/lib/format/format";
import { localTodayISO, localDaysBetween } from "@/lib/time";
import { entityProfiles } from "@/data/entity-profiles";

export type DocGroup =
  | "consignments"
  | "purchases"
  | "sales"
  | "work"
  | "service"
  | "reports"
  | "shipping";

export type DocSubtype =
  | "CI"
  | "CO"
  | "PS"
  | "PI"
  | "BQ"   // Buy Quote — outbound offer to a client who brought us goods to sell (tickets v2)
  /* PO — Purchase Order. Formal procurement order we issue to a
     supplier BEFORE goods arrive. Carries negotiated terms, payment
     schedule, delivery date. Distinct from PS (price captured at goods
     receipt). On goods receipt, the operator picks the source-doc
     path: PI (supplier invoices us, filed externally) OR PS (informal
     capture, supplier invoices us later). PO closes when goods +
     matching invoice are both present. Purchases-group. Direction
     "out" (we send). Locked 2026-05-16 per documents-greenlight.md. */
  | "PO"
  /* SCN — Supplier Credit Note. Self-billed mirror of CN on the
     purchases side. Used when a private (non-VAT-registered) seller
     reverses a self-billed PI — e.g. they take the goods back. We
     issue the SCN on the seller's behalf because they can't issue
     paper themselves. For regular received supplier credit notes
     (VAT-registered counterparties) we file the supplier's own paper
     externally — no SPRKS SCN generated. Rare. Purchases-group.
     Direction "out" (we issue). Spec locked 2026-05-10 in
     documents-section.md; added to code 2026-05-16 to close the
     spec/code drift. */
  | "SCN"
  | "PF"
  | "SI"
  /* SN retired 2026-05-06 — "Sales Negotiation" was always the conversation,
     not a doc; the "Memo / On Approval" workflow folds into CO with an
     optional `memoExpiry` field. See HANDOFF-sn-removal-2026-05-06.md. */
  | "CN"
  | "WO"
  /* CWR retired 2026-05-05 — client-owned work uses unified WO with a
     `clientProperty: true` flag. See HANDOFF-cwr-removal-2026-05-05.md. */
  | "VR"
  | "ST"
  | "DN"
  | "RN"
  | "SS"
  /* PR — Pickup Receipt. Customer drops off a piece for service
     (recert / repair / cleaning / restoration / resize). Signed by
     both parties; we receive their piece into our custody.
     Service-group. Direction "in". Locked 2026-05-11 per
     service-workflow.md §9.1. */
  | "PR"
  /* WF — Write-Off. Captures stock-recon outcomes that resolve to
     theft / loss / damage / destroyed-beyond-repair. Non-reversible —
     items "found later" re-register as new stock with audit link back
     to the WF. Reports-group. Locked 2026-05-11 per
     stock-reconciliation-workflow.md §9.2. */
  | "WF"
  /* INS — Insurance Claim. Filed when a stone is lost / stolen / damaged
     in transit and the parcel was insured (Lloyds / carrier policy /
     Diamond Office self-insurance). INS captures the claim narrative,
     declared value, supporting docs (cert + last PI + courier waybill +
     police report if applicable) and tracks the settlement amount.
     The WF (Write-Off) chains AFTER settlement closes — INS reverses
     the inventory at the insured value, WF closes the residual gap.
     Reports-group. Direction "out" (we issue the claim). Added
     2026-05-17 to upgrade Consolidation's "Lost" outcome from WF-only
     to INS → settlement → WF chain. */
  | "INS";

/* "gd" is the canonical entity code (per Ben's 2026-04-26 lock #1).
   The legacy "gd" was renamed in-place by the inquiry-deal collapse
   Round 5 sweep. Production-only entities (AA/AJ/HD) do NOT issue
   Deal-side documents — they get internal WOs typed via a different
   surface — so they stay out of DocEntity. */
export type DocEntity = "br" | "oj" | "gd";

/* ─── Sister-entity detector ───
   Maps a Document's counterparty name (free-text contact field) to a
   DocEntity code if the counterparty is a sister entity. Used by the
   auto-pair logic in draftDocumentStore.commitDraft() — when a CO is
   committed and its contact resolves to a sister entity here, the
   system auto-drafts a paired CI at the destination. See
   goods-intake-outtake.md §3.2 (post-IT model 2026-05-03).

   Returns undefined for external counterparties (suppliers, customers,
   walk-ins) — those do NOT auto-pair. */
export function entityCodeFromCounterparty(name: string | undefined): DocEntity | undefined {
  if (!name) return undefined;
  const n = name.trim().toLowerCase();
  /* BR canonical names */
  if (n === "biggerrocks bv" || n === "biggerrocks" || n === "bigger rocks bv" || n === "br") return "br";
  /* OJ canonical names */
  if (n === "onlyjewels bv" || n === "onlyjewels" || n === "only jewels bv" || n === "oj") return "oj";
  /* GD canonical names — channels.ts uses "GD Paris", entity-profiles
     uses "GD Paris" — match both plus shorter forms. */
  if (
    n === "gdparis sarl" ||
    n === "gdparis" ||
    n === "gd paris" ||
    n === "galeries du diamant sarl" ||
    n === "galeries du diamant" ||
    n === "gd"
  ) {
    return "gd";
  }
  return undefined;
}

/** Reverse lookup: entity code → canonical name shown on the auto-drafted
    sister-entity doc's counterparty field. */
export function counterpartyNameForEntity(entity: DocEntity): string {
  switch (entity) {
    case "br": return "BiggerRocks BV";
    case "oj": return "OnlyJewels BV";
    case "gd": return "GD Paris";
  }
}

/* ─── Period-lock state (display layer for #4) ───
   Per period-locking-and-corrections.md: every doc belongs to a fiscal
   period (typically a month). The period lifecycle is:
     - open       — current month, edits freely allowed
     - soft-locked — last month or earlier, not yet hard-locked
     - locked     — hard-locked by the operator (period closed + VAT submitted)
                    edits blocked; only Credit Note can correct.
   This file ships the DISPLAY layer only — chips on doc rows + detail
   header. The "Close period" button + lock writes ship next (#5). For
   now, lockedPeriods is read from localStorage via a thin store; it's
   empty by default so all past-month docs read as "soft-locked".

   Period key format: `{entity}-{YYYY}-{MM}` (e.g. "br-2026-04"). */

export type PeriodState = "open" | "soft-locked" | "locked";

export type LockedPeriod = {
  /** "{entity}-{YYYY}-{MM}" */
  key: string;
  entity: DocEntity;
  yearMonth: string;        // "2026-04"
  lockedAt: string;         // ISO timestamp
  lockedBy: string;         // user id or display name
};

/** Compute the period key for a given entity + ISO date. */
export function periodKeyFor(entity: DocEntity, dateISO: string): string {
  /* dateISO format is "2026-05-15" → take YYYY-MM. */
  const ym = dateISO.slice(0, 7);
  return `${entity}-${ym}`;
}

/** Compute the period state for a doc given today's date + the locked
    periods registry. Pure function — no side effects. Returns "open"
    if the doc's period is the current month, "locked" if its period is
    in the locked registry, otherwise "soft-locked". */
export function computePeriodState(
  doc: { entity: DocEntity; dateISO?: string },
  todayISO: string,
  lockedPeriods: LockedPeriod[],
): PeriodState {
  if (!doc.dateISO) return "open";
  const docKey = periodKeyFor(doc.entity, doc.dateISO);
  const todayKey = periodKeyFor(doc.entity, todayISO);
  if (docKey === todayKey) return "open";
  if (lockedPeriods.some((p) => p.key === docKey)) return "locked";
  return "soft-locked";
}

/** Human-readable label + tone for the period chip. Used by the UI. */
export function periodChipMeta(state: PeriodState): { label: string; tone: "green" | "amber" | "gray"; hint: string } {
  switch (state) {
    case "open":
      return { label: "Open period", tone: "green", hint: "Current month — edits freely allowed." };
    case "soft-locked":
      return { label: "Soft-locked", tone: "amber", hint: "Past month — edits with a warning prompt. Lock the period to enforce Credit-Note-only corrections." };
    case "locked":
      return { label: "Locked", tone: "gray", hint: "Period closed and submitted. Edits blocked — issue a Credit Note to correct." };
  }
}

/* ═══ Goods Intake & Outtake — Phase A extensions ═══
   Adds the unified draft/commit lifecycle and direction flag. See
   src/docs/briefs/goods-intake-outtake.md §1-§3 for the rationale:
   "the draft document IS the cart."  */

/** Document lifecycle — replaces the cart-vs-doc split from old Atlas.
    A document cycles through these states independently of its display
    `status` string (which remains for human-readable labels). Inventory
    movements fire on draft→committed. Accounting entries fire on commit
    for commit-time docs, on paid for payment-time docs. */
export type DocLifecycle =
  | "draft"        // in progress, editable, inventory not yet moved
  | "pending"      // submitted, awaiting counterparty action
  | "committed"    // inventory moved, accounting posted (if commit-time)
  | "paid"         // committed + payment settled (SI/PI payment-time)
  | "closed"       // commercial lifecycle complete (CO returned, CI settled, etc.)
  | "void"         // cancelled before commit
  | "rejected"     // counterparty rejected
  | "split-committed"; // pipeline-br.md §5.2 — draft split into 2+ commits, original closed

/* ─── Shipment tracking (pipeline-br.md §5.2) ─────────────────────
   Outbound committed docs track post-commit physical journey
   (To Ship → In Transit → Delivered). Drives Orders Kanban columns
   after an SI/PF/CO/SN is committed. */
export type ShipmentStatus = "pending_ship" | "in_transit" | "delivered";

export type Shipment = {
  status: ShipmentStatus;
  carrier?: string;                     // "DHL" / "FedEx" / "Malca-Amit" / etc.
  trackingNo?: string;                  // AWB or carrier tracking reference
  shippedAt?: string;                   // ISO when dispatched
  deliveredAt?: string;                 // ISO when client signed / received
  signedBy?: string;                    // client contact name
};

/* ─── Arrival tracking (pipeline-br.md v1.1) — inbound mirror of Shipment ── */
export type ArrivalStatus =
  | "awaiting_ship"
  | "in_transit"
  | "at_customs"
  | "at_bourse"
  | "at_pickup"
  | "held_for_release"
  | "at_gate";

export type Arrival = {
  status: ArrivalStatus;
  carrier?: string;
  trackingNo?: string;
  shippedBySupplierAt?: string;
  eta?: string;
  arrivedAt?: string;
  actionReason?: string;                // e.g. "Duty €220 owed"
};

/* ─── Pipeline direction helper (pipeline-br.md v1.1) ──────────────
   CN flips based on parent context. All other subtypes follow
   DOC_DIRECTION_MAP. */
export function getPipelineDirection(
  doc: Pick<Document, "subtype" | "parentDoc">,
  _currentEntity: DocEntity,
  lookupDoc?: (docNo: string) => Pick<Document, "subtype"> | undefined,
): "in" | "out" {
  if (doc.subtype === "CN") {
    if (doc.parentDoc && lookupDoc) {
      const parent = lookupDoc(doc.parentDoc);
      if (parent) {
        const parentDir = DOC_DIRECTION_MAP[parent.subtype];
        return parentDir === "out" ? "in" : "out";
      }
    }
    return "in"; // default: customer returning to us
  }
  const mapped = DOC_DIRECTION_MAP[doc.subtype];
  return mapped === "in" ? "in" : "out";
}

/** Direction — IN goods are received, OUT goods leave.
    Computed from subtype for existing fixtures; explicit on new docs. */
export type DocDirection = "in" | "out";

/** Map subtype → natural direction. Used for backfill and defaults. */
export const DOC_DIRECTION_MAP: Record<DocSubtype, DocDirection> = {
  /* IN */
  CI: "in",
  PS: "in",
  PI: "in",
  /* OUT */
  CO: "out",
  BQ: "out",          // Buy Quote to client who brought goods to sell
  PO: "out",          // Purchase Order — we send to supplier before goods arrive
  SCN: "out",         // Supplier Credit Note — self-billed reversal of self-billed PI
  PF: "out",
  SI: "out",
  /* SN retired 2026-05-06 — folded into CO. */
  /* AMBIGUOUS — depends on isReturn flag on line items */
  CN: "out", // default: credit note issued to a customer (returns to us)
  /* WORK + REPORTS + SHIPPING — neutral or follow parent */
  WO: "out",
  /* CWR retired 2026-05-05 — folded into unified WO. */
  VR: "out",
  ST: "out",
  DN: "out",
  RN: "in",
  SS: "out",
  /* PR (Pickup Receipt) — customer piece coming in for service. */
  PR: "in",
  /* WF (Write-Off) — stock leaves the books via reconciliation. */
  WF: "out",
  /* INS (Insurance Claim) — we issue the claim against an insurer. */
  INS: "out",
};

/* ─── Status side-effects on commit ───
   When a draft document is committed, each referenced inventory item
   gets its status updated according to this table.  Items with `null`
   don't change status (logistics / reports / admin docs). */
export const STATUS_SIDE_EFFECTS: Partial<Record<DocSubtype, { sc: string; own?: string; sld?: boolean }>> = {
  /* INTAKE (goods coming in) */
  PI: { sc: "AVL-INS", own: "OS" },
  PS: { sc: "AVL-INS", own: "OS" },
  CI: { sc: "AVL-CI" },          // own = "CI-{supplier}" set at commit time
  CN: { sc: "AVL-INS" },          // credit-note reversal: stone returns to stock
  /* OUTTAKE (goods going out) */
  SI: { sc: "SLD-AP", sld: true },
  PF: { sc: "HLD-PF" },
  CO: { sc: "HLD-CO" },
  /* SN retired 2026-05-06 — short-term memos ("on approval") use CO with memoExpiry. */
  /* WORK — committing a WO doc means the work cycle is finished (the
     intermediate PRT-* / WRK-* statuses fired during the lifecycle, BEFORE
     commit). On commit the stone returns to AVL-INS. Any unbilled-partner
     concern is tracked on the WO itself (WorkOrderStatus = "awaiting_bill"),
     not on the stone. */
  WO: { sc: "AVL-INS" },
  /* CWR retired 2026-05-05 — folded into unified WO. */
};

/** Does committing this subtype DRAW CARATS OUT OF A PARCEL?

    The one condition shared by the commit-time free-carat / sorted-parcel
    guards and the outtake loop they protect, so the two cannot drift apart
    (review 2026-07-25 — the guards refused stock-moving asks on subtypes whose
    commit moves nothing, e.g. a write-off or an insurance claim drafted from
    parcel lines). Four ways a subtype moves no parcel stock:
      • no STATUS_SIDE_EFFECTS entry at all — WF, INS, DN, ST, VR, SS, …;
      • PF / BQ are non-binding quotes (Ben, 2026-05-21);
      • CN RETURNS goods — it runs the restore path, not the outtake;
      • an intake receives carats rather than drawing them.
    Source-level exemptions (the atelier intercompany paper SI/PI, whose card
    owns the physical draw) are NOT covered here — they depend on the draft's
    source, not its subtype, and are checked alongside this. */
export function commitMovesParcelStock(subtype: DocSubtype): boolean {
  if (!STATUS_SIDE_EFFECTS[subtype]) return false;
  if (subtype === "PF" || subtype === "BQ") return false;
  if (subtype === "CN") return false;
  return DOC_DIRECTION_MAP[subtype] !== "in";
}

/** Does committing this subtype run the item side-effect pass AT ALL —
    single/gem/gem-parcel/jewel status flips, mounting/finding qty, intake
    stone creation? Exactly commitDraft's own gate: an STATUS_SIDE_EFFECTS
    entry minus the PF/BQ quote exclusion. (Source-level exemptions — the
    atelier intercompany paper — depend on the draft's source, not its
    subtype, and are checked alongside, as with commitMovesParcelStock.)
    The VOID path keys every restore on this same predicate: a WF / INS /
    DN / ST / VR / SS commit touched NOTHING, so voiding one must restore
    nothing — the parcel half learned this 2026-07-27; this is the same
    truth for every other item kind. */
export function commitAppliesStatusSideEffects(subtype: DocSubtype): boolean {
  if (!STATUS_SIDE_EFFECTS[subtype]) return false;
  return subtype !== "PF" && subtype !== "BQ";
}

/** Does committing this subtype CONSUME mounting/finding quantity? Only a
    real Sale (SI) moves counted component stock at commit — PF/CO
    reservations show via the pendingOutOn chip with no qty change, and a
    CN CREDITS qty back in its own block. The commit loop and the void's
    re-credit share this one predicate so they cannot drift: the old void
    re-credited qty for ANY non-quote outbound subtype, fabricating
    components a WF / INS / CO / CN void never debited. */
export function commitConsumesComponentQty(subtype: DocSubtype): boolean {
  return subtype === "SI";
}

/* ─── Line Items ─── */

/** How a line item landed in a draft document. Logged for audit.
    Phase A: covers the 6 canonical entry paths from the Goods In/Out
    brief §2 P3. "existing" means the user picked from inventory
    (outtake path); everything else is an intake entry method. */
export type LineIntakeSource =
  | "cert-api"       // API lookup (GIA/IGI/HRD/GCAL)
  | "ai-extract"     // AI vision from image/PDF (generic)
  | "drop-photo"     // pipeline-br.md — photo drop + AI match to checklist
  | "manual"         // user typed fields
  | "csv-paste"      // bulk paste
  | "rfid-scan"      // RFID tag scan at Tag Reader
  | "pick-stock"     // picked from existing inventory for an outbound draft
  | "existing";      // legacy alias for pick-stock (kept for existing fixtures)

/** Per-line lifecycle — tracks each line through draft → committed.
    Used by Orders bar and stone-status badges to show "on draft SI" chip. */
export type LineItemStatus =
  | "draft"       // line is in a draft doc, not yet committed
  | "confirmed"   // line verified (e.g. cert API returned OK)
  | "expected"    // inbound draft, awaiting physical arrival
  | "arrived"     // inbound draft, physical arrived, pending match
  | "matched"     // inbound draft, physical matched to line (green check)
  | "committed"   // doc has been committed, inventory moved
  | "delivered"   // committed + physically delivered (shipping tracked)
  | "returned";   // reversed via credit note / return

/** The currency a document / line is STATED in. Kept verbatim from the source
    (supplier invoice / customer PDF / message) — we never convert on a draft;
    cross-currency normalisation happens at consolidation. */
export type DocCurrency = "EUR" | "USD" | "GBP" | "AED";

export type DocumentLineItem = {
  lineNo: number;
  description: string;
  amount: number;
  /* The currency the amount is STATED in (see DocCurrency). Matches costCurrency. */
  currency: DocCurrency;
  quantity?: number;
  /** Acquisition cost of the referenced item, snapshotted at add-time from the
   *  item's own cost (jewel.cost / gem.costUsd; diamonds carry no cost yet).
   *  Used by the accounting cascade to book COGS + relieve inventory/memo on a
   *  sale. Absent = no cost basis known → the cascade no-ops (honest gap), never
   *  a fabricated number. See cascade/lineCost.ts. */
  unitCost?: number;
  costCurrency?: "EUR" | "USD" | "GBP" | "AED";
  /* Diamond fields (Carats) */
  singleId?: string;
  parcelId?: string;
  /** Sub-band id within the parcel (e.g. ".1", ".2"). Set on sub-parcel
      sells so the commit side-effect can reduce the correct sub's ct. */
  subParcelId?: string;
  /** Stamped by commit on parcel lines — the EFFECTIVE carats/pieces the
      commit actually removed (a request gets clamped to stock). Void and
      credit-note reversals restore exactly these, so commit + void is a
      stock no-op even after a clamped overdraw. */
  tookCt?: number;
  piecesMoved?: number;
  /** Once-only marker set when a void / credit-note has restored this
      parcel line's carats. Guards the restore paths the way `tookCt`
      guards the commit path — a second void/CN can't re-add the stock. */
  reversed?: boolean;
  lab?: string;
  reportNo?: string;
  /** THE STONE THIS LINE IS ABOUT, when it has no certificate.

      `reportNo` names a certified stone; most of this trade runs without
      one, and a line that only said "7.01ct radiant red" in its description
      named nothing a query could follow (measured: 106 of 580 live lines
      carry a report number). This is `stone_registry.stone_key` — the same
      identity the trade desk's certless cards, their answers and their
      later merge into a certificate are all keyed by — so a described stone
      is as findable on paper as a certified one. */
  stoneKey?: string;
  /* ─── What KIND of line this is ───
     Absent = goods, which is every line ever written before this existed.
     "commission" is our own fee, charged on the goods of a purchase and
     shown as its own row rather than folded into the stone's price — the
     books, the paper and the trade margin then all count the same cost. */
  lineKind?: "goods" | "commission";
  /** The percent a commission line charges (buy side only). */
  commissionPct?: number;
  /* ─── Where this line came from (trade close-out provenance) ───
     Set only by "book it": the offer_ledger row the line was booked from,
     the outcome event that accepted it, and the key that makes booking
     it twice impossible. The authority for the buy↔sale join is the
     trade_booked_lines table (which holds these under a unique key); these
     copies put the same provenance on the document itself, so the paper
     says where its numbers came from without a join. */
  sourceOfferId?: string;
  sourceEventId?: string;
  bookIdempotencyKey?: string;
  shape?: string;
  caratWeight?: number;
  color?: string;
  clarity?: string;
  cut?: string;
  /** Make = the grade summary shown in the spec line. For a round this is
   *  cut+polish+symmetry ("EX-EX-EX"); for a fancy (no GIA cut grade) it is
   *  polish+symmetry ("EX-VG"). Carried separately from `cut` so the spec
   *  shows the real make instead of a fancy stone's blank "—" cut grade. */
  make?: string;
  fluorescence?: string;
  rapPrice?: number;
  discount?: number;
  pricePerCarat?: number;
  /** Natural vs lab-grown for this diamond line. Drives which Stock bucket
      the RECEIVED stone lands in (Natural vs Lab-Grown): the intake commit
      reads it onto the new stone's `synthetic` flag. Without it, every
      received stone defaulted to natural regardless of the cert. Set by the
      intake wizard / bulk importer from the cert/sheet growth marker. */
  synthetic?: boolean;
  /* Jewelry fields */
  jewelryType?: string;
  metalType?: string;
  settingType?: string;
  unitPrice?: number;
  /** BOM component grouping (jewelry invoices, old-SPRKS parity 2026-07-18):
      set on a COMPONENT line (casting / design / setting service / stone
      supply) to the `lineNo` of the finished PIECE line it belongs to. The
      paper groups component rows under their parent piece (indented, piece
      description as the group head). Absent = a normal top-level line —
      every existing doc renders byte-identically. Money math is untouched:
      subtotal stays the plain sum of ALL line amounts, so a parent that
      carries the money (children at 0) and a parent at 0 (children carry
      the money) both total honestly. */
  bomParentLineNo?: number;
  /* Colored-gem fields (Gems section) */
  gemSingleId?: string;
  gemParcelId?: string;
  gemSpecies?: string;
  gemVariety?: string;
  gemTradeColor?: string;
  gemCountry?: string;
  gemRegion?: string;
  gemTreatmentSummary?: string;
  gemLab?: string;
  gemReportNo?: string;
  gemPriceTier?: string;
  /* Return flag (credit notes) */
  isReturn?: boolean;
  /* Photos for this line - embedded as data URIs so the print iframe
     and saved-PDF copies don't need external image hosting. Used today
     by VR (Valuation Report) appraisals; could extend to PR or any
     line that wants visual proof. Each entry is a complete data:image/...
     URI ready to drop into an <img src>. */
  photos?: string[];
  /* Durable copies of `photos` in Supabase Storage (document-files
     bucket). `photos` data-URIs render immediately but die with the
     localStorage quota; these survive a refresh / show on any device.
     Populated fire-and-forget on photo pick (deep-audit item 8b). */
  photoFiles?: { path: string; fileName: string }[];
  /* Jewels inventory IDs (Jewels section) */
  jewelId?: string;
  mountingId?: string;
  findingId?: string;
  materialName?: string;
  metalId?: string;
  /** For CN line reversals: lineNo in the parent doc that this line reverses. */
  reversesLineNo?: number;
  /* ─── Goods In/Out Phase A extensions ─── */
  /** Per-line lifecycle (see LineItemStatus). Defaults to "committed"
      on historical fixtures; new draft lines start at "draft". */
  status?: LineItemStatus;
  /** How this line was entered. Logged for audit. */
  intakeSource?: LineIntakeSource;
  /** Reference to a yet-unmaterialized stone in draftDocumentStore —
      used when a draft references a stone that does not exist in
      stocksData yet (will be created on commit). */
  draftStoneId?: string;
  /** Once-only marker: the stone id minted for THIS intake line when the
      purchase was committed. Mirrors `tookCt` on the parcels path — its
      presence means the line already stocked a stone, so a re-commit
      (e.g. after a DB storm reverted the doc to draft) must NOT mint a
      second physical stone against the same purchase. */
  mintedStoneId?: string;
  /** Once-only marker: the jewel id minted for THIS intake line when an inbound
      PI/CI/CN carrying a finished piece (jewelryType/metalType/settingType) was
      committed. Sibling of `mintedStoneId` for the jewel path — its presence
      means the line already stocked a jewel, so a re-commit must NOT mint a
      second physical jewel against the same purchase. */
  mintedJewelId?: string;
  /** ISO timestamp when the line was first reserved (draft locks the
      underlying item from being added to other drafts). */
  reservedAt?: string;
  /* ─── pipeline-br.md — reconciliation matching ─── */
  /** ISO when physical was matched to this line (Reconciling stage). */
  matchedAt?: string;
  /** Who confirmed the match (user name or "RFID" / "AI"). */
  matchedBy?: string;
  /** Match confidence 0-100 for AI-matched photo drops; 100 for RFID/manual. */
  matchConfidence?: number;
  /** For parcel-fraction lines: the carats taken from the parent parcel. */
  parcelFractionCt?: number;
  /* ─── Per-line pipeline state (stone-centric Movements) ───
     When stones on one document diverge — e.g., a 3-stone PI where one
     stone is held at customs while the other two are released — these
     fields carry each line's individual state. If unset, the line uses
     the document's arrival/shipment status as a fallback. Only set when
     a line genuinely diverges from its siblings. */
  arrivalStatus?: ArrivalStatus;
  arrivalActionReason?: string;
  shipmentStatus?: ShipmentStatus;
};

/* ─── Address ─── */
export type DocAddress = {
  company?: string;
  name?: string;
  street: string;
  city: string;
  postcode: string;
  country: string;
  phone?: string;
  email?: string;
  vatNo?: string;
};

/** File reference for documents — uploaded to the document-files
 *  Supabase Storage bucket. Same shape as the upload helper returns.
 *  Stored as a JSONB array on documents.files. */
export type DocumentFileRef = {
  path: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy?: string;
};

/* ─── Source / Channel (documents-hub-channel-filter, 2026-06-23) ───
   The orthogonal "where did this document come from" axis, sitting beside
   the type-group tabs (Sales / Purchases / …). One Documents hub per
   entity now carries every channel's paperwork; the Source strip slices
   it. Entity-aware: OJ is multi-channel (Desk · Auctions · Sites→stores),
   BR is a trading desk so its only useful cut is the counterparty
   (External · Intercompany). Derived per-doc by `documentChannel()`. */
export type DocChannel =
  | "desk"          // walked-in / negotiated at the Desk (the default)
  | "auction"       // produced by the auction module (read-only projection)
  | "storefront"    // a webstore order (carries `store` = the site url)
  | "external"      // BR: a normal outside counterparty
  | "intercompany"; // a sister entity (BR↔OJ↔GD) — clean for consolidation

export type DocSource = {
  channel: DocChannel;
  /** Storefront url when channel === "storefront" (e.g. "onlyjewels.com").
      Drives the per-store sub-chips under the Sites chip. */
  store?: string;
  /** For channel === "intercompany": which hook created the transfer — an
      INDEPENDENT provenance marker so the monitor can tell an atelier transfer
      (must carry a linkedJobId for production traceability) from a
      consolidation transfer (job-less by design) WITHOUT inferring it from the
      linkedJobId it's trying to validate. */
  origin?: "atelier" | "consolidation";
};

/** Which cascade leg failed to post, recorded on the doc so the warning
 *  badge can say what's out of sync and the Retry action knows which
 *  cascade to re-fire. */
export type BooksSyncStage = "commit" | "payment" | "write-off";

/** Persisted marker that a doc's GL posting failed (see Document.booksOutOfSync). */
export type BooksOutOfSyncFlag = {
  /** ISO timestamp of the failure. */
  at: string;
  /** Which cascade leg failed — drives the Retry re-fire. */
  stage: BooksSyncStage;
  /** Truncated error reason (≤200 chars). */
  error: string;
  /** The amount the failed post TRIED to book, captured at failure time. Set
   *  for the payment stage (the outstanding being settled) so Retry re-posts
   *  exactly that — NOT the cumulative amountPaid, which the UI has by then
   *  advanced to the full invoice total. Omitted for commit/write-off, whose
   *  cascade re-derives the amount from the doc. */
  amount?: number;
};

/** What a credit note remembers about the invoice it reverses, so the VAT
 *  bases it inherited can be RE-SCALED after its own lines change.
 *
 *  The bases (`stoneSupplySubtotal`, `marginBasis`) are absolute slices of a
 *  subtotal, so they only mean anything against the subtotal they were cut
 *  from. A credit note is born holding ALL of the parent's lines and the
 *  operator then DELETES the lines they are not crediting — that is the only
 *  UI path to a partial credit ("Return this line" and "Issue credit note"
 *  share one handler). Without this anchor the base stayed stamped at the
 *  parent's full figure while the lines shrank underneath it, and the money
 *  kernel's clamp (base ≤ this document's own taxable base) is not the
 *  proportional answer: crediting 5.000 of a 10.000 jewelry invoice whose
 *  stone base was 6.000 reversed 21% of 5.000 = 1.050 instead of 21% of the
 *  proportional 3.000 = 630. A 420 over-credit of output VAT, posted as a real
 *  GL row (Dr VAT-payable / Cr Sales) feeding the VAT return.
 *
 *  Written by inheritedVatFields at creation; read by the draft money sync on
 *  every line change and by documentCommitErrors at the gate. Both go through
 *  scaledVatBases (creditNoteVat.ts) so the creation-time figure and every
 *  re-scale after it are produced by ONE piece of arithmetic. */
export type CreditNoteVatAnchor = {
  /** The parent document's subtotal — the denominator of the credit ratio.
      Always > 0 (the anchor is not written otherwise). */
  parentSubtotal: number;
  /** The base VAT was ACTUALLY charged on at the parent, already clamped to
      the declaration and to the parent's effective taxed base — i.e. exactly
      what a FULL credit of that invoice carries. Absent when the parent
      declared no stone supply. */
  stoneSupplyBase?: number;
  /** The parent's margin cost basis, unscaled. Absent when the parent carries
      none. */
  marginBasis?: number;
};

/** Why a parcel's stock write did not land. Drives the Retry and the honest
 *  wording on the badge — see @/logic/cascade/stockSync. */
export type StockSyncReason =
  /** The fresh row no longer covers the take — another draw landed first.
   *  Certain the carats did NOT move. */
  | "refused-overdrawn"
  /** The row kept changing under the write; both compare-and-swaps lost.
   *  Certain the carats did NOT move. */
  | "lost"
  /** The write threw (network / auth / RLS). Whether it landed is UNKNOWN —
   *  the retry re-reads and re-gates, which is why it is safe to offer. */
  | "error"
  /** There was no readable database row to write against — the parcel is
   *  hidden here (RLS / the other book), or it has no row at all. Certain the
   *  carats did NOT move: a writer with no baseline writes nothing rather than
   *  authoring a whole row from the app's own copy. */
  | "unreadable"
  /** A band this take drew from is gone, or a concurrent merge / re-sort
   *  renumbered the ids so it now describes different stones. Certain the
   *  carats did NOT move: debiting the wrong pile is worse than not debiting. */
  | "band-changed";

/** One parcel whose carats did not leave stock, with everything a Retry needs
 *  to replay exactly the take the document already stamped on its lines. */
export type StockOutOfSyncParcel = {
  parcelId: string;
  reason: StockSyncReason;
  /** Operator-facing sentence (≤200 chars) — what happened, in words. */
  detail: string;
  /** THE NAME OF THIS TAKE, so replaying it twice cannot debit twice. The
   *  parcel's own chain of custody carries the same key, so the database is
   *  what answers "has this already landed?" — not this marker, which only
   *  exists because the write failed. Optional: a marker written before this
   *  existed replays as it always did. */
  opKey?: string;
  /** The parcel's chain-of-custody entry for this take. A retry starting from a
   *  freshly-read row has no other way to get it, and without it a successful
   *  retry moved the carats and left the parcel's history with nothing in it. */
  event?: Record<string, unknown>;
  /** The EFFECTIVE take, per band, as the commit stamped it. The Retry replays
   *  exactly these against a freshly-read row; it never re-decides them (a
   *  whole-parcel line means "everything free", which on a fuller row would
   *  move more than the document billed). */
  asks: Array<{
    parcelId: string;
    subParcelId?: string;
    caratWeight?: number;
    /** The pieces this ask moved. Carried because a replay must move the same
     *  stones, not re-derive a count from a row that has since changed — a
     *  restore that recorded carats alone could return them with no stones. */
    piecesMoved?: number;
    /** The band's own description (sieve | mm) when the take was decided. Band
     *  ids are POSITIONAL, so a re-sort can point ".2" at other stones; a
     *  replay whose band no longer matches refuses rather than guessing. */
    bandFingerprint?: string;
  }>;
  /** Status to flip to when the replay depletes the parcel (SOLD / ON MEMO…). */
  outStatus?: string;
  /** Which way the asks move carats. Absent / "draw" = out of the parcel (a
   *  sale, a consignment). "restore" = back INTO it — a credit note's return,
   *  whose write failed just as loudly and needs the same Retry, running the
   *  restore kernel instead of the outtake one. */
  mode?: "draw" | "restore";
};

/** Persisted marker that a committed document's parcel stock never moved (see
 *  Document.stockOutOfSync). The doc, its GL entries and its stamped carats all
 *  read committed while the parcel still holds the goods. */
export type StockOutOfSyncFlag = {
  /** ISO timestamp of the failure. */
  at: string;
  /** One entry per parcel this document failed to draw from. */
  parcels: StockOutOfSyncParcel[];
};

export type Document = {
  doc: string;
  group: DocGroup;
  subtype: DocSubtype;
  entity: DocEntity;
  parentDoc?: string;
  /** Dual-book birth colour, set ONLY when a flow pins the doc to a sampled
      book (a release pinning doc + GL + custody events to one instant).
      Hydration never sets it and the persistence layer strips it for
      existing rows, so it can pin a birth but never re-colour a row. */
  isBlue?: boolean;
  type: string;
  contact: string;
  /** Uploaded attachments — physical PDFs / images backing this
   *  document. See src/lib/storage/documentFileUpload.ts. */
  files?: DocumentFileRef[];
  /** FK to profiles.ts contactId (1-6). Undefined for walk-ins and suppliers not in CRM. */
  contactId?: number;
  /** The counterparty's contact UUID — the other half of the same record, for
      the surfaces that key contacts that way. A contact whose only identity is
      a uuid (no legacy number) reaches a booking document through this field;
      the repo already persists it into `counterparty_contact_id`. */
  counterpartyUuid?: string;
  /** OUR OWN OTHER COMPANY as the counterparty. Set by the internal creators
      whose other side is an entity in the register rather than somebody in
      the contact list — an intercompany transfer, a fulfillment pair, a
      paired consignment. It is a RECORD, so a booking document carrying it
      can be committed where a typed name alone cannot. */
  counterpartyEntity?: DocEntity;
  items: string;
  val: string;
  /** Parsed numeric amount (positive). Null for work orders without value. */
  amountNum?: number;
  /** Currency of amountNum — the currency the document was STATED in (DocCurrency),
      kept verbatim (no conversion on a draft; normalised at consolidation). */
  amountCurrency?: DocCurrency;
  /** Total paid so far (computed from linked payments). */
  amountPaid?: number;
  /** Linked payment transaction IDs (btx-xxx, ctx-xxx, crx-xxx). */
  paymentRefs?: string[];
  /** Set when an accounting cascade (commit / payment / write-off) FAILED to
   *  post to the GL. The doc still moved forward (committed / Paid), but the
   *  books are out of sync until the posting is retried. Surfaces a warning
   *  badge + a Retry action on the doc; cleared once the post succeeds.
   *  Persists for free via the data jsonb blob (documentToRow spreads the
   *  whole doc). Set/cleared through @/logic/cascade/booksSync. */
  booksOutOfSync?: BooksOutOfSyncFlag | null;
  /** Set when a committed document's PARCEL STOCK write did not land — the
   *  doc, its GL entries and the carats stamped on its lines all read
   *  committed, but the parcel still holds the goods. Surfaces the same shape
   *  of warning badge + Retry as booksOutOfSync, and persists the same way
   *  (the data jsonb blob, which documentToRow spreads whole). Set/cleared
   *  through @/logic/cascade/stockSync. */
  stockOutOfSync?: StockOutOfSyncFlag | null;

  /* ─── Goods In/Out Phase A extensions ─── */
  /** Unified lifecycle — draft → pending → committed → paid/closed → void.
      Historical fixtures default to "committed" via the backfill loop.
      New drafts start at "draft". Mandatory going forward. */
  lifecycle?: DocLifecycle;
  /** Canonical direction: in / out. Computed from subtype via
      DOC_DIRECTION_MAP but stored explicitly so CN variants and
      special cases are unambiguous. */
  direction?: DocDirection;
  /** Open consolidation this outbound DRAFT is linked to (link-not-move,
      2026-07-24). The draft stays on the Outgoing board and gathers in the
      shipment; while set it cannot commit on its own — only the shipment's
      Release mints the one outgoing doc (documentValidation enforces this).
      Cleared by unlink/undo; the draft is superseded + discarded when the
      shipment releases. */
  consolidationId?: string;
  /** Link to a Work Order or Jewels job — set by the Atelier Pick flow
      on the auto-created CO doc for production traceability. */
  linkedJobId?: string;
  /** Sister-entity auto-pair: when a CO is committed with a sister entity
      (BR / OJ / GD) as counterparty, the system auto-drafts a matching CI
      at the destination entity and cross-links via this field. The reverse
      direction is set too: the auto-drafted CI carries `pairedDoc` back to
      the source CO. Committing the destination's CI closes the source CO
      (lifecycle → "closed"). See goods-intake-outtake.md §3.2 (post-IT
      sister-entity move model). */
  pairedDoc?: string;
  /** Brand persona override — when this doc represents AA / AJ / HD work
      that books at OJ legally but should print with the brand's letterhead
      (Q2.7 of decisions-roundup.md). When set, the PDF header swaps to
      the brand's display name + colour + brand-specific contact details
      from BRAND_PROFILES (entity-profiles.ts). The legal block (entity's
      VAT / legal name / address) stays at the document's `entity` value.
      Defaults to undefined → header reads the entity's profile directly. */
  brand?: "OJ" | "AA" | "AJ" | "HD" | "BR" | "GD";
  /** Sales-channel / counterparty source for the Documents-hub Source
      strip. Optional — when unset, `documentChannel()` derives it from the
      counterparty + entity. Set explicitly on storefront sales (carries the
      store url) and on the read-only auction projections. Rides in the
      repo's data jsonb, so no schema column is needed. */
  source?: DocSource;
  /** Read-only projection of an artifact that lives in its OWN table (an
      auction buyer invoice / consignor agreement / settlement), NOT in the
      `documents` table. Set ⇒ the hub LISTS + FILTERS the row but renders a
      read-only summary and never offers ledger actions (Void / Convert /
      Statement) — it isn't a canonical ledger doc. `href` opens its PDF;
      `nav` jumps to the owning auction surface. (documents-hub fold-in,
      2026-06-23; the spar's "no virtual rows in destructive ledger ops"
      guard.) */
  external?: { kind: "auction"; href?: string; nav?: string };
  /* Unified with the canonical status palette per status-indicators-
     unification brief (2026-04-15). Matches the extended PillTone in
     src/ui/Shared.tsx — "softOrange" is the new Carats-aligned light
     orange (#fb923c) representing soft-hold / reserved / pro forma. */
  col: "green" | "orange" | "red" | "blue" | "gray" | "softOrange" | "teal" | "darkGray";
  status: string;
  date: string;
  /** ISO date for aging computation. */
  dateISO?: string;
  detail: string;
  actions: string[];
  /** Applicable VAT rate (0.21, 0.20, 0). */
  vatRate?: number;
  /** VAT amount included in val. */
  vatAmount?: number;
  /** VAT regime — drives auto-fill of rate + legal note, and toggles
      the margin-basis input. Default "standard" when omitted. */
  vatRegime?:
    | "standard"        // domestic standard rate
    | "reduced"         // domestic reduced rate (FR 5,5% etc.)
    | "intra-eu-rc"     // intra-EU B2B reverse-charge (recipient self-accounts)
    | "export"          // export outside EU (0%, customs declaration)
    | "margin";         // 2nd-hand / margin scheme — VAT on margin only
  /** Legal note that must be printed on the invoice when the regime is
      not plain standard. Operators can hand-edit; auto-populated from
      vatRates[regime].legalNote on regime change. */
  vatNote?: string;
  /** "The VAT treatment of this document is NOT known yet — do not guess one."
      Set by a creation path that has no parent document to inherit VAT from
      (today: the consolidation short-count supplier credit, whose line records
      the origin supplier but not the purchase document it arrived on). While
      it is set AND no vatRegime has been chosen, three things hold: the money
      kernel charges no VAT, useDraftMoneySync never materialises the entity
      default onto it, and documentCommitErrors refuses the commit and names
      the choice. Without it the entity default (OJ 21% · GD 20%) silently
      became a real GL row reclaiming input tax that may never have been
      charged. Resolves the moment an operator sets a regime — there is no
      second flag to clear. Read via vatTreatmentUnresolved (creditNoteVat.ts),
      never raw. Normal drafts never carry it and keep today's default-fill. */
  vatUnresolved?: boolean;
  /** Margin scheme only: cost basis of the goods. VAT is computed on
      (subtotal - marginBasis), not on full subtotal. Ignored for any
      regime other than "margin". */
  marginBasis?: number;
  /** Belgian jewelry VAT split (OJ invoices, old-SPRKS parity 2026-07-18):
      the portion of the subtotal that is STONE SUPPLY — subject to Belgian
      VAT at the standard rate. The remainder (fabrication / atelier work)
      is VAT-exempt under Art. 44 §1 WBTW. The split only activates when
      this is > 0 on an OJ doc with jewelry lines under the standard regime
      (see jewelryVatSplit); otherwise the doc keeps today's single-rate
      mechanics — an honest degrade when no breakdown is known. */
  stoneSupplySubtotal?: number;
  /** CREDIT NOTES ONLY: the parent invoice's subtotal + the VAT bases cut
      from it, kept so `stoneSupplySubtotal` / `marginBasis` re-scale when the
      operator trims this credit note's lines down to a partial credit. See
      CreditNoteVatAnchor for the over-credit this closes. Never set on an
      invoice — an invoice's declared base is the operator's own figure with
      no parent to stay proportional to. */
  creditVatAnchor?: CreditNoteVatAnchor;
  /** Jewelry quote price-hiding (old-SPRKS parity 2026-07-18): when the
      paper prints, per-line prices are hidden — design specs + photos +
      ONE total only. STRICTLY OPT-IN (paper-honesty fix, same day): only
      an explicit true hides prices; unset always prints as before, so a
      quote already sent with prices can never silently reprint without
      them. Resolve via jewelQuotePricesHidden — never read this field raw. */
  hideLinePricing?: boolean;
  /** Per-invoice late-interest trigger (Ben 2026-07-18: "interest is set on
      the contact level but can also be triggered per invoice"). MONTHLY
      FRACTION (0.015 = 1.5%/month), same unit as the contact's
      interest_settings.monthlyRate. undefined = inherit — the contact's
      enabled setting drives accrual and the paper prints the entity's
      standing deterrent line; 0 = this invoice explicitly carries NO late
      interest (no accrual even when the contact accrues, no printed
      sentence); > 0 = this invoice accrues at exactly this rate regardless
      of the contact's enablement, and the paper prints it. Stamped into the
      TDOC ledger pair's data at commit so the statement + accrual engines
      read it per invoice. Resolve via docLateInterestOverride — never read
      this field raw (jsonb junk must stay inert). */
  lateInterestMonthlyRate?: number;

  /* ── Phase B extensions (PDF generation) ── */
  /** Structured line items for PDF detail tables. */
  lineItems?: DocumentLineItem[];
  /** Billing address of the counterparty. */
  billingAddress?: DocAddress;
  /** Shipping address (if different from billing). */
  shippingAddress?: DocAddress;
  /** Subtotal before shipping/VAT. */
  subtotal?: number;
  /** Shipping cost. */
  shippingCost?: number;
  /** Bank charges. */
  bankCharges?: number;
  /** Discount amount (absolute). Canonical — math always uses this. */
  discountAmount?: number;
  /** Whether the operator entered the discount as a percentage (in
      which case `discountPct` is the source of truth and amount is
      derived from `subtotal * pct / 100`). Persisted so the drawer
      remembers the operator's choice on reopen. */
  discountIsPct?: boolean;
  /** Discount expressed as a percent of subtotal. Only meaningful when
      `discountIsPct === true`. Stored in human-percent units
      (10 = 10%, not 0.10). */
  discountPct?: number;
  /** Exchange rate if cross-currency. */
  exchangeRate?: number;
  /** Exchange rate note (e.g., "ECB rate Apr 8, 2026"). */
  exchangeRateNote?: string;
  /** Due date (ISO). */
  dueDate?: string;
  /** Terms of delivery text. */
  termsOfDelivery?: string;

  /* ─── RFID intake / labeling (rfid-intake-labeling.md §7) ─── */
  /** Sell-through PI — goods flow straight through to an outgoing SI
      without taking RFID labels / entering AVL-INS stock. Replaces the
      label print flow with a checklist receive screen. */
  sellThrough?: boolean;
  /** Per-PI weight tolerance override (carats absolute). Falls back to
      the global default from Settings (0,01 ct default). */
  sellThroughWeightToleranceCt?: number;
  /** Outgoing SI this sell-through PI is pre-linked to. Used to short-
      circuit from receive-check straight to SI-issued. */
  sellThroughOutgoingSi?: string;
  /** Country of origin for goods. */
  goodsOrigin?: string;
  /** Free-text note for the document. */
  note?: string;
  /** Work order: target specifications. */
  woTargetSpecs?: string;

  /* ── CI lifecycle (goods-intake-outtake.md §26) ── */
  /** For CI: the date by which we must decide (buy, return, or extend). */
  decisionBy?: string;
  /** For CI: follow-on docs that closed parts of this CI. */
  closedBy?: Array<{
    type: "PI" | "CN" | "extension";
    docNumber: string;
    closedAt: string;
    coveredLines: number[];
  }>;

  /* ── SN / Memo (goods-intake-outtake.md §25) ── */
  /** For SN (Sales Negotiation / Memo): expiry date after which the memo must be returned or converted. Default 14 days. */
  memoExpiry?: string;
  /** For SN: whether the memo was converted to an SI (or returned). */
  memoOutcome?: "pending" | "converted" | "returned" | "overdue";

  /* ── CN parentage (goods-intake-outtake.md §24) ── */
  /** For CN: which lines of the parent doc are being reversed. parentDoc already exists above. */
  reverses?: Array<{
    parentDocLineNo: number;
    quantity?: number;
    amount?: number;
  }>;

  /* ── Statement memo section (documents-consolidation-program.md #10) ── */
  /** ST only: open consignments/memos printed as a separate "Goods on
      memo" section on the statement. NEVER part of the amount due —
      memo goods are our property out on approval, not a receivable.
      Values are insurance values, not debts. */
  memoLines?: Array<{
    docNumber: string;
    description: string;
    value: number;
    currency: DocCurrency;
    /** Memo expiry (return-or-settle-by date, ISO). */
    expiry?: string;
  }>;

  /* ─── pipeline-br.md extensions ─── */
  /** Outbound shipment tracking (pipeline-br.md §5.2). */
  shipment?: Shipment;
  /** Inbound arrival tracking (pipeline-br.md v1.1). */
  arrival?: Arrival;
  /** Linked Desk → Deal (customer project) — pipeline-br.md v1.1 §3. */
  linkedDealId?: string;
  /** Responsible user id or TEAM_INBOX sentinel — pipeline-br.md v1.1 §1. */
  assignedTo?: string;
  /** The Lead (LE26-xxxx) that was converted to produce this doc as
      a Draft. Preserved across commit so the committed doc retains
      the AI/manual provenance. */
  originLeadId?: string;
  /** The inbox message (messages.id) whose AI movement extract
      (messages.ai_extract) produced this draft. Set by the movement
      consumer (logic/movements/movementExtractToDocument.ts). The
      idempotency key — the consumer skips a message that already has a
      draft carrying its id, so re-scanning never double-creates. */
  originMessageId?: string;
  /** Inbound reconciliation flag — physical has arrived on premises
      (Reconciling stage). When all lineItems have status "matched"
      AND this is true, commit is enabled. */
  physicalArrived?: boolean;
  /** ISO when physicalArrived was flipped. */
  physicalArrivedAt?: string;
  /** Who confirmed arrival (Asma / Tatiana / Ben / ...). */
  reconciledBy?: string;
  /** ISO when reconciliation completed (all lines matched). */
  reconciledAt?: string;
  /** If this committed doc was born of a split-commit, the parent draft's doc id. */
  parentDraftId?: string;
  /** Peer commits from the same split (all sibling doc IDs). */
  siblingDocs?: string[];

  /* ── Signed-paper liability (documents-section.md § Signed-paper) ──
     Bidirectional tracking for physical papers signed by counterparties.
     Set at issuance for CI / PS / CO when the counterparty leaves with a
     signed copy. Resolved at close via the four-path modal. An unresolved
     flag = paper still out in the world = future legal liability. */
  /** True when the counterparty walked off with a signed copy of this doc. */
  counterpartyHasSignedPaper?: boolean;
  /** Outcome of the close-time four-path modal. Unset = paper still out. */
  signedPaperOutcome?:
    | "retrieved-destroyed"
    | "retrieved-archived"
    | "will-retrieve"
    | "cannot-retrieve-substitute";
  /** Optional ref to the substitute proof file when outcome === cannot-retrieve-substitute. */
  signedPaperSubstituteRef?: string;

  /* ── Pre-committed buy-back clause (per buy-back-workflow.md §9.3) ──
     Set on SI when the original sale carried a buy-back clause. Rare —
     <5% of SIs, mostly B2C high-end / VIP scenarios. Surfaces on the
     Cockpit "Buy-back commitments outstanding" tile until invoked or
     window expires. */
  buyBackClause?: {
    /** True when the SI was issued with a buy-back option. */
    offered: boolean;
    /** Percentage of the original SI value the customer can sell back at. */
    pct: number;
    /** Window in months from SI date during which the customer can invoke. */
    windowMonths: number;
    /** ISO timestamp when the customer invoked the clause. Unset = still outstanding. */
    invokedAt?: string;
  };
};

/* ─── Jewelry paper mechanics (round 4, old-SPRKS parity 2026-07-18) ───
   Pure helpers shared by the paper templates (PDFTemplates), the money
   kernel (draftDocumentStore.computeDocumentMoney) and both draft editors
   (DocumentBuilder + the on-paper editor). ONE home so the printed split,
   the stored vatAmount and the editors' previews can never drift. */

/** Whether any line is a jewelry line (same detection the packing-list
    dispatch uses: a line that carries jewelryType or metalType). */
export function docLinesHaveJewelry(lineItems?: ReadonlyArray<Pick<DocumentLineItem, "jewelryType" | "metalType">>): boolean {
  return (lineItems ?? []).some(docLineIsJewel);
}

/** Print order for the goods table + packing list: top-level lines in
    stored order, each immediately followed by its BOM component lines
    (bomParentLineNo → parent's lineNo) in stored order. A component whose
    parent is missing is kept as top-level (never silently dropped). With
    no bomParentLineNo anywhere this is the identity — every existing doc
    renders in exactly today's order. The on-paper editor maps its row
    hotspots through THIS order, so row ↔ line stays 1:1 even when the
    paper groups. */
export function paperLineOrder(lineItems?: ReadonlyArray<DocumentLineItem>): DocumentLineItem[] {
  const lines = [...(lineItems ?? [])];
  if (!lines.some((l) => l.bomParentLineNo != null)) return lines;
  const parentNos = new Set(lines.map((l) => l.lineNo));
  const isChild = (l: DocumentLineItem) =>
    l.bomParentLineNo != null && l.bomParentLineNo !== l.lineNo && parentNos.has(l.bomParentLineNo);
  /* Emit every stored row EXACTLY once. Stale data can carry duplicate
     lineNos (two parents numbered 1); without the used-set a child would
     print under each duplicate parent — a duplicated money row on paper. */
  const used = new Set<number>();
  const out: DocumentLineItem[] = [];
  lines.forEach((l, i) => {
    if (isChild(l) || used.has(i)) return;
    used.add(i);
    out.push(l);
    lines.forEach((c, j) => {
      if (used.has(j) || !isChild(c) || c.bomParentLineNo !== l.lineNo) return;
      used.add(j);
      out.push(c);
    });
  });
  return out;
}

/** Whether `li` prints as a BOM component row (indented under its parent). */
export function isBomComponentLine(li: DocumentLineItem, lineItems?: ReadonlyArray<DocumentLineItem>): boolean {
  if (li.bomParentLineNo == null || li.bomParentLineNo === li.lineNo) return false;
  return (lineItems ?? []).some((p) => p.lineNo === li.bomParentLineNo);
}

/** The Belgian jewelry VAT split — fabrication (VAT-exempt, Art. 44 §1
    WBTW) vs stone supply (standard-rate VAT). Active ONLY when the doc
    data actually carries the breakdown: an OJ doc, standard regime, with
    jewelry lines, a declared stoneSupplySubtotal > 0 and a positive VAT
    rate (explicit or the entity default passed by the caller). Returns
    the clamped split (stone supply can never exceed the subtotal) or
    null → callers keep today's single-rate mechanics. */
export function jewelryVatSplit(
  d: Pick<Document, "entity" | "vatRegime" | "vatRate" | "stoneSupplySubtotal" | "subtotal" | "lineItems">,
  defaultVatRate = 0,
): { stoneSupply: number; fabrication: number; rate: number } | null {
  if ((d.entity ?? "") !== "oj") return null;
  if ((d.vatRegime ?? "standard") !== "standard") return null;
  if (!docLinesHaveJewelry(d.lineItems)) return null;
  const declared = Number(d.stoneSupplySubtotal ?? 0);
  if (!(declared > 0)) return null;
  const rate = Number(d.vatRate ?? defaultVatRate ?? 0);
  if (!(rate > 0)) return null;
  const sub = Number(
    d.subtotal ?? (d.lineItems ?? []).reduce((s, li) => s + (li.amount ?? 0), 0),
  );
  const stoneSupply = Math.min(Math.max(0, declared), Math.max(0, sub));
  return { stoneSupply, fabrication: Math.max(0, sub - stoneSupply), rate };
}

/** Whether the paper hides per-line prices (jewelry quote convention:
    design specs + photos + ONE total). OPT-IN: only an explicit
    hideLinePricing === true hides them.

    Why not a default (fixed 2026-07-18): the flag is read at PRINT time,
    not stored at issue time, so a default-on rule is retroactive — every
    quote already sent with prices on it would silently reprint without
    them (no per-line money, no VAT band, no pack page), and the toggle
    only exists on drafts, so a Sent quote could never be put back. A
    reprint MUST match the paper the customer is holding. Operators turn
    the design face on per quote; unset always means "print as before". */
export function jewelQuotePricesHidden(
  d: Pick<Document, "subtype" | "hideLinePricing" | "lineItems">,
): boolean {
  return d.subtype === "PF" && d.hideLinePricing === true;
}

/** Per-LINE jewelry detection — the single rule behind docLinesHaveJewelry,
    the pack dispatch and the BOM child-keeping filter. */
export function docLineIsJewel(li: Pick<DocumentLineItem, "jewelryType" | "metalType">): boolean {
  return Boolean(li.jewelryType || li.metalType);
}

/** Generic category text for the DE-IDENTIFIED invoice summary page (old-
    SPRKS parity, locked 2026-07-17): the detachable bookkeeper page shows
    money, not stone identity. Precedence: explicit identity fields first
    (jewelry, colored gems, parcels, singles) — a gem single also carries
    caratWeight+shape, so field ORDER prevents sapphires printing as
    POLISHED DIAMONDS. Untyped lines keep their own description (honest
    fallback). Shared by BOTH paper pipelines. */
export function summaryCategory(li: DocumentLineItem): string {
  if (li.jewelryType || li.metalType) return (li.jewelryType ?? "JEWELRY").toUpperCase();
  if (li.gemSingleId || li.gemParcelId || li.gemSpecies) return "POLISHED GEMSTONES";
  if (li.parcelId) return "SMALLS";
  if (li.singleId || (li.caratWeight != null && li.shape)) return "POLISHED DIAMONDS";
  return li.description;
}

/** The invoice family's FACE mode: a jewelry quote with hidden prices
    prints the design face (noprices); any doc with jewelry lines keeps
    DETAIL on the face (the BOM is the product); everything else
    de-identifies (summary). The noprices face is a QUOTE-ONLY convention
    (subtype gate inside jewelQuotePricesHidden): committed money papers
    always print their VAT band and per-line amounts. Shared by BOTH
    paper pipelines. */
export function invoiceFaceMode(
  d: Pick<Document, "subtype" | "hideLinePricing" | "lineItems">,
): "detail" | "summary" | "noprices" {
  if (d.subtype === "PF" && jewelQuotePricesHidden(d)) return "noprices";
  if (docLinesHaveJewelry(d.lineItems)) return "detail";
  return "summary";
}

/* The per-invoice late-interest override clamp lives in its own pure module
   (src/data/lateInterest.ts) so the dependency-free statement engine can
   share it; re-exported here for the paper/editor consumers. */
import { docLateInterestOverride } from "./lateInterest";
export { docLateInterestOverride, LATE_INTEREST_MAX_MONTHLY } from "./lateInterest";

/** The late-interest PERCENT the paper prints (both pipelines), or null for
    no sentence at all. Doc override wins: 0 = the invoice explicitly
    carries no late interest (suppress the sentence); > 0 = print that
    agreed rate. Unset = the entity's standing deterrent line, exactly as
    papers always printed (no silent legal change on legacy docs — the
    contact's accrual settings still apply in the books; the editor stamps
    the contact rate onto NEW drafts so paper and books agree by default). */
export function paperLateInterestPctPerMonth(
  doc: Pick<Document, "lateInterestMonthlyRate">,
  entityDefaultPct: number,
): number | null {
  const o = docLateInterestOverride(doc.lateInterestMonthlyRate);
  if (o === 0) return null;
  if (o != null) return o * 100;
  return entityDefaultPct;
}

/* ─── Pack-page selection — ONE rule for both paper pipelines ───
   (queued round-4 refactor, done with the vector-PDF parity build.)
   Which packing list a doc gets and exactly which lines are on it:
   - "diamond": any line carrying lab / reportNo / shape → the cert table,
     lines filtered in STORED order (identity travels with the paper).
   - "jewel": any other doc with lines → the jewel table in paperLineOrder,
     keeping jewel lines AND the BOM component lines of a jewel parent
     (dropping them made GOODS TOTAL disagree with the face when money
     rides the components). May select zero lines → "none".
   - Hidden-price jewelry quote → "none" (the pack prints per-line amounts
     + a goods total, which would leak on page 2 exactly what the noprices
     face hides — INV-3).
   - Empty docs → "none". */
export type PackSelection = { kind: "diamond" | "jewel" | "none"; lines: DocumentLineItem[] };
export function packSelection(
  doc: Pick<Document, "subtype" | "hideLinePricing" | "lineItems">,
): PackSelection {
  const all = doc.lineItems ?? [];
  if (all.length === 0) return { kind: "none", lines: [] };
  if (jewelQuotePricesHidden(doc)) return { kind: "none", lines: [] };
  /* Jewel lines FIRST: a shaped jewelry piece (or a certed centre-stone
     BOM child) must not flip the doc onto the diamond cert table — that
     table filters to certed lines only, silently dropping the metal /
     casting rows and making the pack's GOODS TOTAL disagree with the
     face. Only a doc with NO jewelry lines is a diamond paper. */
  const hasJewel = all.some(docLineIsJewel);
  const diamond = hasJewel ? [] : all.filter((l) => l.lab || l.reportNo || l.shape);
  if (diamond.length > 0) return { kind: "diamond", lines: diamond };
  const jewelNos = new Set(all.filter(docLineIsJewel).map((l) => l.lineNo));
  const jewel = paperLineOrder(all).filter(
    (l) =>
      docLineIsJewel(l) ||
      (isBomComponentLine(l, all) && l.bomParentLineNo != null && jewelNos.has(l.bomParentLineNo)),
  );
  if (jewel.length === 0) return { kind: "none", lines: [] };
  return { kind: "jewel", lines: jewel };
}

/* ─── The paper money band — ONE computation for both paper pipelines ───
   Everything below the goods rows: subtotal, extras, the VAT row(s), the
   exchange-rate line and the grand total, as STRUCTURED data. The HTML
   template and the vector PDF each render these numbers with their own
   markup; neither computes money on its own, so the printed figures can
   never drift between the download and the screen (INV-1). Mirrors the
   exact rules itemsTable carried inline: extras rows exist only when
   truthy; taxableBase = sub + shipping + bank − discount (the kernel's
   standardTaxableBase); the split's printed stone-supply figure carries
   the kernel clamp min(stoneSupply, max(0, taxableBase)); margin adds no
   VAT to the total; amountNum (the committed total) always wins. */
export type PaperVatBand =
  | { kind: "margin" }
  | { kind: "zero"; regime: "intra-eu-rc" | "export" }
  | { kind: "split"; fabrication: number; shownStoneSupply: number; rate: number; amount: number; decimals: number }
  | { kind: "standard"; rate: number; amount: number; decimals: number }
  | { kind: "none" };
export type PaperMoneyBand = {
  subtotal: number;
  shipping: number | null;
  bankCharges: number | null;
  discount: number | null;
  taxableBase: number;
  vat: PaperVatBand;
  exchangeRate: { rate: number; source: string } | null;
  grandTotal: number;
};
export function paperMoneyBand(
  doc: Pick<
    Document,
    | "entity" | "subtype" | "lineItems" | "subtotal" | "shippingCost" | "bankCharges"
    | "discountAmount" | "vatRegime" | "vatRate" | "vatAmount" | "stoneSupplySubtotal"
    | "amountNum" | "exchangeRate" | "exchangeRateNote"
  >,
): PaperMoneyBand {
  const lines = doc.lineItems ?? [];
  const subtotal = doc.subtotal ?? lines.reduce((s, l) => s + l.amount, 0);
  const regime = doc.vatRegime ?? "standard";
  const taxableBase =
    subtotal + (doc.shippingCost ?? 0) + (doc.bankCharges ?? 0) - (doc.discountAmount ?? 0);

  let vat: PaperVatBand;
  if (regime === "margin") {
    vat = { kind: "margin" };
  } else if (regime === "intra-eu-rc" || regime === "export") {
    vat = { kind: "zero", regime };
  } else if (doc.vatRate != null) {
    const decimals = doc.vatRate < 0.1 && doc.vatRate > 0 ? 1 : 0;
    const split = jewelryVatSplit(doc);
    vat = split
      ? {
          kind: "split",
          fabrication: split.fabrication,
          shownStoneSupply: Math.min(split.stoneSupply, Math.max(0, taxableBase)),
          rate: split.rate,
          amount: doc.vatAmount ?? 0,
          decimals,
        }
      : { kind: "standard", rate: doc.vatRate, amount: doc.vatAmount ?? 0, decimals };
  } else {
    vat = { kind: "none" };
  }

  return {
    subtotal,
    shipping: doc.shippingCost ? doc.shippingCost : null,
    bankCharges: doc.bankCharges ? doc.bankCharges : null,
    discount: doc.discountAmount ? doc.discountAmount : null,
    taxableBase,
    vat,
    exchangeRate: doc.exchangeRate
      ? { rate: doc.exchangeRate, source: doc.exchangeRateNote ?? "SPRKS rate table (manual)" }
      : null,
    grandTotal:
      doc.amountNum ?? (regime === "margin" ? taxableBase : taxableBase + (doc.vatAmount ?? 0)),
  };
}

/* ─── Source / Channel derivation (documents-hub-channel-filter) ───
   The single pure rule that decides which channel a document belongs to
   for the hub's Source strip. Explicit `source` always wins (storefront
   sales + auction projections set it). Otherwise: a sister-entity
   counterparty (or an auto-paired sister doc) is intercompany; everything
   else is the entity's default lane — BR has no Desk/Sites concept so its
   default is External, OJ/GD default to Desk. Pure + total → unit-tested. */
export function documentChannel(
  d: Pick<Document, "source" | "pairedDoc" | "contact" | "entity">,
): DocSource {
  if (d.source) return d.source;
  const sister = entityCodeFromCounterparty(d.contact);
  if (d.pairedDoc || (sister && sister !== d.entity)) return { channel: "intercompany" };
  return { channel: d.entity === "br" ? "external" : "desk" };
}

/* Per-channel display meta (label + dot colour) — matches the hub mockup
   palette (documents-hub.html): Desk blue, Auction violet, Sites teal,
   External emerald, Intercompany blue. */
export const DOC_CHANNEL_META: Record<DocChannel, { label: string; color: string }> = {
  desk: { label: "Desk", color: "#3b82f6" },
  auction: { label: "Auctions", color: "#a78bfa" },
  storefront: { label: "Sites", color: "#2dd4bf" },
  external: { label: "External", color: "#10b981" },
  intercompany: { label: "Intercompany", color: "#3b82f6" },
};

/* Entity-aware Source strip config: the ordered candidate channels + the
   strip label. The strip itself is DATA-DRIVEN on top of this — it only
   renders chips for channels that actually have documents, and hides
   entirely when ≤1 channel is present (documents-hub-channel-filter §3). */
export const SOURCE_STRIP_BY_ENTITY: Record<DocEntity, { label: string; channels: DocChannel[] }> = {
  oj: { label: "Channel", channels: ["desk", "auction", "storefront"] },
  br: { label: "Counterparty", channels: ["external", "intercompany"] },
  gd: { label: "Channel", channels: ["desk", "storefront"] },
};

/* Which strip bucket a doc falls into for a given entity. A channel the
   entity's strip doesn't carry (e.g. an OJ intercompany CO) folds into the
   entity default so it's never silently dropped from the list. */
export function docSourceBucket(
  d: Pick<Document, "source" | "pairedDoc" | "contact" | "entity">,
  entity: DocEntity,
): DocChannel {
  const ch = documentChannel(d).channel;
  return SOURCE_STRIP_BY_ENTITY[entity].channels.includes(ch)
    ? ch
    : entity === "br"
      ? "external"
      : "desk";
}

/* Group definitions — canonical list driving the tab bar + filter chips
   in the Documents screen. Shipping deliberately excluded: it's a
   sub-tab inside each parent document's detail view, not a top-level
   group.

   Order: Sales LEADS the row (2026-06-12, documents program locked #7
   wiring fixes) — it's the screen's default group, so the highlighted
   tab no longer opens mid-row. */
export const docGroups: Array<{
  id: DocGroup;
  label: string;
  subtypes: Array<{ code: DocSubtype; label: string }>;
}> = [
  {
    id: "sales",
    label: "Sales",
    subtypes: [
      { code: "PF", label: "Pro Forma" },
      { code: "SI", label: "Invoice" },
      /* SN retired 2026-05-06 — "Memo / On Approval" folds into CO with optional memoExpiry. */
      { code: "CN", label: "Credit Note" },
    ],
  },
  {
    id: "purchases",
    label: "Purchases",
    subtypes: [
      { code: "PS", label: "Slip" },
      { code: "BQ", label: "Buy Quote" },
      { code: "PO", label: "Order" },
      { code: "PI", label: "Invoice" },
      { code: "SCN", label: "Supplier CN" },
    ],
  },
  {
    id: "consignments",
    label: "Consignments",
    subtypes: [
      { code: "CI", label: "In" },
      { code: "CO", label: "Out" },
    ],
  },
  /* Work tab removed 2026-05-16 — WO is its own sidebar entry (Work
     Orders section) where operators manage the kanban + drawer + state
     machine. WO docs still exist as a type and are accessed from the WO
     detail's Print / Download PDF action; the Documents top-nav doesn't
     need a duplicate filing-cabinet view. */
  /* Service tab removed 2026-05-16 — PR (Pickup Receipt) is spawned
     from inside an Inquiry of kind "Service" (customer drops off a
     piece for recert / repair / cleaning / restoration / resize) and
     accessed from that inquiry's documents pane. The single-doc
     Service tab in Documents was redundant. */
  {
    id: "reports",
    label: "Reports",
    subtypes: [
      { code: "VR", label: "Valuation" },
      { code: "ST", label: "Statement" },
      { code: "WF", label: "Write-Off" },
      { code: "INS", label: "Insurance Claim" },
    ],
  },
];

export const documentsData: Document[] = [
  /* ═══ BiggerRocks — diamond trading ═══ */

  /* Consignments */
  /* Closed memo from Q1 — goods came back but Ben never picked up the
     signed memo paper from Goldberg's office. Operator chose "will
     retrieve next time" at close. Surfaces on Outstanding Signed Papers
     tile to prevent the years-later liability scenario. */
  {
    doc: "CO26-021",
    group: "consignments",
    subtype: "CO",
    entity: "br",
    type: "Consignment Out",
    contact: "Goldberg Jewelers",
    contactId: 4,
    assignedTo: "ben",
    items: "1 × 2.05ct Round F VS1",
    val: "24.800 $",
    amountNum: 24800, amountCurrency: "USD",
    col: "gray",
    status: "Completed",
    date: "Jan 12",
    dateISO: "2026-01-12",
    detail:
      "Memo to Goldberg NYC for client viewing. Returned Feb 18 — stone back in vault. Ben forgot to retrieve the signed memo paper at the boutique pickup. Flag: will retrieve on next NYC trip. Insurance: closed.",
    actions: ["Retrieve paper next visit", "Mark substitute proof", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Round Brilliant F VS1 3EX NON", amount: 24800, currency: "USD", singleId: "BR-4521", lab: "GIA", reportNo: "2128094371", shape: "Round", caratWeight: 2.05, color: "F", clarity: "VS1", cut: "EX", fluorescence: "NON" },
    ],
    billingAddress: { company: "Goldberg Jewelers Inc.", street: "47 W 47th St #410", city: "New York", postcode: "10036", country: "United States" },
    dueDate: "2026-01-26",
    termsOfDelivery: "14 days memo",
    subtotal: 24800,
    counterpartyHasSignedPaper: true,
    signedPaperOutcome: "will-retrieve",
  },

  {
    doc: "CO26-041",
    group: "consignments",
    subtype: "CO",
    entity: "br",
    type: "Consignment Out",
    contact: "Volkov Diamonds",
    contactId: 2,
    assignedTo: "alexandra",
    items: "1 × 3.10ct Oval E VVS1",
    val: "48.200 $",
    amountNum: 48200, amountCurrency: "USD", amountPaid: 12400, paymentRefs: ["btx-006"],
    col: "red",
    status: "Overdue",
    date: "Mar 14",
    dateISO: "2026-03-14",
    detail:
      "Memo sent to Tatiana for client viewing in Moscow. 14 days overdue — follow up via Alexandra. Stone: GIA 3EX, no FL. Insurance: Malca-Amit, valued at 52.000. $",
    actions: ["Send reminder", "Recall memo", "Extend deadline", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Oval Brilliant E VVS1 3EX NON", amount: 48200, currency: "USD", singleId: "BR-4891", lab: "GIA", reportNo: "2215089347", shape: "Oval", caratWeight: 3.10, color: "E", clarity: "VVS1", cut: "EX", fluorescence: "NON", rapPrice: 22100, discount: -29.5, pricePerCarat: 15548 },
    ],
    billingAddress: { company: "Volkov Diamonds LLC", street: "Bolshaya Dmitrovka 7/5", city: "Moscow", postcode: "125009", country: "Russia", vatNo: "RU 7710140679" },
    dueDate: "2026-03-24",
    termsOfDelivery: "10 days memo",
    goodsOrigin: "Belgium",
    subtotal: 48200,
  },

  /* ─── BR ↔ OJ intercompany (documents-hub-channel-filter, 2026-06-23) ───
     A sister-entity counterparty. NO explicit source tag — `documentChannel()`
     derives "intercompany" from the counterparty name (entityCodeFromCounter-
     party → "oj" ≠ "br"), which is exactly the clean cut consolidation /
     eliminations want. Demonstrates the BR strip's External vs Intercompany. */
  {
    doc: "CO26-050", group: "consignments", subtype: "CO", entity: "br",
    type: "Consignment Out", contact: "OnlyJewels BV", assignedTo: "ben",
    items: "1 × 1.50ct Round D VVS1 → setting", val: "33.000 $",
    amountNum: 33000, amountCurrency: "USD",
    col: "blue", status: "On memo", date: "Apr 8", dateISO: "2026-04-08",
    detail: "Stone sent to OnlyJewels for a bespoke engagement-ring setting. Intercompany memo — title stays with BiggerRocks until OJ's SI commits.",
    actions: ["Convert to sale", "Recall memo", "Open contact"],
  },
  {
    doc: "SI26-330", group: "sales", subtype: "SI", entity: "br", lifecycle: "committed",
    type: "Sales Invoice", contact: "OnlyJewels BV", assignedTo: "ben",
    items: "1 × 1.01ct Round F VS2", val: "9.400 $",
    amountNum: 9400, amountCurrency: "USD", amountPaid: 9400,
    col: "green", status: "Paid", date: "May 11", dateISO: "2026-05-11",
    detail: "Intercompany sale to OnlyJewels — stone consumed in OJ production. Books in USD at BR; OJ records the matching purchase.",
    actions: ["View invoice", "Download PDF", "Open contact"],
  },

  /* PO + SCN test seed rows — re-added 2026-05-17 after the original
     crash was bisected. Root cause: `statusIndex(subtype, status)` in
     entity-profiles.ts does `STATUS_FLOWS[subtype].findIndex(...)`, but
     STATUS_FLOWS had no entry for PO or SCN at the time the rows were
     first added. `STATUS_FLOWS["PO"]` returned undefined and the
     `.findIndex` call crashed inside whatever consumer first iterated
     a PO doc. Phase 4 (commit a07dcd9) added the missing entries:
       PO:  ["Draft", "Sent", "Acknowledged", "Goods Received", "Closed"]
       SCN: ["Draft", "Issued", "Applied", "Closed"]
     so the rows now render cleanly. */

  /* Purchases — formal PO sent to a supplier, acknowledged, awaiting
     goods. Mirrors a typical BR procurement flow where Ben has agreed
     pricing + terms with a known supplier and wants paper coverage
     before the parcel ships. PO closes once the matching PI (filed
     externally) or PS arrives with the goods. */
  {
    doc: "PO26-008",
    group: "purchases",
    subtype: "PO",
    entity: "br",
    type: "Purchase Order",
    contact: "Surat Gems Ltd",
    contactId: 5,
    assignedTo: "ben",
    items: "Round D-F VS lot - 8 stones, ~12.5ct total",
    val: "72.400 $",
    amountNum: 72400, amountCurrency: "USD",
    col: "blue",
    status: "Acknowledged",
    date: "May 12",
    dateISO: "2026-05-12",
    dueDate: "2026-05-31",
    detail:
      "Negotiated terms: 30-day net from delivery. Supplier acknowledged via email on May 13. Expecting parcel arrival by end of May. On receipt, operator picks PI (supplier sends formal invoice - filed externally) or PS (informal, supplier invoices later).",
    actions: ["Mark goods received", "Download PDF", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Round Brilliant D-F VS lot (8 stones)", amount: 72400, currency: "USD", quantity: 8, unitPrice: 9050 },
    ],
    billingAddress: { company: "Surat Gems Ltd", street: "Mini Bazar, Varachha Road", city: "Surat", postcode: "395006", country: "India" },
    subtotal: 72400,
    termsOfDelivery: "30 days net from delivery",
    goodsOrigin: "India",
  },
  /* Closed PO at OJ — supplier order for casting alloys delivered + invoiced. */
  {
    doc: "PO26-003",
    group: "purchases",
    subtype: "PO",
    entity: "oj",
    type: "Purchase Order",
    contact: "Heimerle + Meule",
    contactId: 12,
    assignedTo: "asma",
    items: "Au 18K casting alloy - 2.5kg",
    val: "86.750 €",
    amountNum: 86750, amountCurrency: "EUR", amountPaid: 86750, paymentRefs: ["oj-btx-018"],
    col: "green",
    status: "Closed",
    date: "Apr 18",
    dateISO: "2026-04-18",
    dueDate: "2026-04-30",
    detail:
      "Quarterly casting alloy order. Delivered Apr 28; matching PI filed externally Apr 30. Closed May 2 on bank match. Standard 14-day net.",
    actions: ["View order", "Download PDF", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Au 18K casting alloy (yellow)", amount: 52000, currency: "EUR", quantity: 1500, unitPrice: 34.67, metalType: "Au18Y" },
      { lineNo: 2, description: "Au 18K casting alloy (white)", amount: 34750, currency: "EUR", quantity: 1000, unitPrice: 34.75, metalType: "Au18W" },
    ],
    billingAddress: { company: "Heimerle + Meule GmbH", street: "Dennigstrasse 16", city: "Pforzheim", postcode: "75179", country: "Germany", vatNo: "DE143531822" },
    subtotal: 86750,
    termsOfDelivery: "14 days net from delivery",
    goodsOrigin: "Germany",
  },
  /* Parent PI for the SCN below — self-billed because Yossi Wexler is
     a private individual (non-VAT), so we issue on his behalf. */
  {
    doc: "PI26-029",
    group: "purchases",
    subtype: "PI",
    entity: "br",
    type: "Purchase Invoice",
    contact: "Yossi Wexler",
    contactId: 28,
    assignedTo: "ben",
    items: "1 x 1.18ct Round F VS2 (self-billed PI)",
    val: "6.840 $",
    amountNum: 6840, amountCurrency: "USD",
    col: "blue",
    status: "Paid",
    date: "Apr 22",
    dateISO: "2026-04-22",
    detail:
      "Self-billed PI issued on the seller's behalf (private, non-VAT). Stone delivered Apr 22, paid same day. Subsequently returned on QC failure — see SCN26-001.",
    actions: ["View PI", "Download PDF"],
    lineItems: [
      { lineNo: 1, description: "Round Brilliant F VS2", amount: 6840, currency: "USD", lab: "GIA", reportNo: "2185903742", shape: "Round", caratWeight: 1.18, color: "F", clarity: "VS2", cut: "EX" },
    ],
    billingAddress: { name: "Yossi Wexler", street: "Hovevei Tzion 14", city: "Tel Aviv", postcode: "6320414", country: "Israel" },
    subtotal: 6840,
    goodsOrigin: "Israel",
  },
  /* Self-billed SCN — private seller returned a parcel from PI26-029.
     We issued the SCN on the seller's behalf because they can't issue
     paper themselves (non-VAT-registered individual). Rare. Reverses
     the earlier PI. */
  {
    doc: "SCN26-001",
    group: "purchases",
    subtype: "SCN",
    entity: "br",
    type: "Supplier Credit Note",
    contact: "Yossi Wexler",
    contactId: 28,
    assignedTo: "ben",
    items: "1 x 1.18ct Round F VS2 (returned)",
    val: "6.840 $",
    amountNum: -6840, amountCurrency: "USD",
    col: "orange",
    status: "Issued",
    date: "May 8",
    dateISO: "2026-05-08",
    detail:
      "Private seller (non-VAT) returned a stone from a self-billed PI we issued Apr 22. Cert mismatch surfaced on QC. SCN issued on his behalf, parcel back in his hands.",
    actions: ["View SCN", "Download PDF", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Round Brilliant F VS2 (returned)", amount: -6840, currency: "USD", lab: "GIA", reportNo: "2185903742", shape: "Round", caratWeight: 1.18, color: "F", clarity: "VS2", cut: "EX", isReturn: true },
    ],
    parentDoc: "PI26-029",
    billingAddress: { name: "Yossi Wexler", street: "Hovevei Tzion 14", city: "Tel Aviv", postcode: "6320414", country: "Israel" },
    subtotal: -6840,
    goodsOrigin: "Israel",
  },
  {
    doc: "PI26-034",
    group: "purchases",
    subtype: "PI",
    entity: "br",
    type: "Purchase Invoice",
    contact: "Surat Gems Ltd",
    contactId: 5,
    items: "3 stones pending cert",
    val: "18.400 $",
    amountNum: 18400, amountCurrency: "USD", amountPaid: 18400, paymentRefs: ["btx-002", "btx-011"],
    col: "orange",
    status: "Pending KYC",
    date: "Apr 3",
    dateISO: "2026-04-03",
    detail:
      "3 rounds from Mumbai lot. Cert discrepancy on 1.01ct (cert says 1.01, invoice says 1.03). KYC docs requested — awaiting company registration. Prepay required.",
    actions: ["Upload KYC docs", "Flag cert issue", "Message supplier", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Round Brilliant H VS1", amount: 4848, currency: "USD", singleId: "BR-5201", lab: "GIA", reportNo: "6214073829", shape: "Round", caratWeight: 1.01, color: "H", clarity: "VS1", cut: "EX", fluorescence: "NON", rapPrice: 7200, discount: -33.4, pricePerCarat: 4800 },
      { lineNo: 2, description: "Round Brilliant F VVS2", amount: 3692, currency: "USD", singleId: "BR-5202", lab: "GIA", reportNo: "1219847562", shape: "Round", caratWeight: 0.71, color: "F", clarity: "VVS2", cut: "EX", fluorescence: "FNT", rapPrice: 8600, discount: -39.6, pricePerCarat: 5200 },
      { lineNo: 3, description: "Cushion Brilliant G VS1", amount: 9828, currency: "USD", singleId: "BR-5203", lab: "GIA", reportNo: "5318206947", shape: "Cushion", caratWeight: 2.34, color: "G", clarity: "VS1", cut: "VG", fluorescence: "NON", rapPrice: 6800, discount: -38.2, pricePerCarat: 4200 },
    ],
    billingAddress: { company: "Surat Gems Ltd", street: "Mini Bazar, Varachha Road", city: "Surat", postcode: "395006", country: "India" },
    subtotal: 18368,
    bankCharges: 32,
    goodsOrigin: "India",
  },

  /* Sales */
  {
    doc: "SI26-087",
    group: "sales",
    subtype: "SI",
    entity: "br",
    type: "Sales Invoice",
    contact: "Goldberg Jewelers",
    contactId: 4,
    assignedTo: "ben",
    items: "1 × 1.50ct Round G VS2",
    val: "9.200 $",
    amountNum: 9200, amountCurrency: "USD", amountPaid: 9200, paymentRefs: ["btx-001"],
    col: "green",
    status: "Paid",
    date: "Apr 2",
    dateISO: "2026-04-02",
    detail:
      "Shipped FedEx Priority to NYC. Payment received wire same day. Margin: 14.2%. Client requested GIA report copy — sent.",
    actions: ["View invoice", "Download PDF", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Round Brilliant G VS2 3EX NON", amount: 9200, currency: "USD", singleId: "BR-3847", lab: "GIA", reportNo: "7382019456", shape: "Round", caratWeight: 1.50, color: "G", clarity: "VS2", cut: "EX", fluorescence: "NON", rapPrice: 9800, discount: -37.4, pricePerCarat: 6133 },
    ],
    billingAddress: { company: "Goldberg Jewelers Inc.", street: "580 Fifth Avenue, Suite 1201", city: "New York", postcode: "10036", country: "United States", vatNo: "EIN 13-2947183" },
    shippingAddress: { company: "Goldberg Jewelers Inc.", street: "580 Fifth Avenue, Suite 1201", city: "New York", postcode: "10036", country: "United States", phone: "+1 212 719 4800" },
    subtotal: 9200,
    shippingCost: 120,
    dueDate: "2026-05-02",
    termsOfDelivery: "30 days net",
    goodsOrigin: "Belgium",
    /* Pre-committed buy-back clause — VIP retailer, BR default 70% / 12mo. */
    buyBackClause: { offered: true, pct: 70, windowMonths: 12 },
  },

  /* Work (BR stone recut instructions) */
  {
    doc: "WO26-145",
    group: "work",
    subtype: "WO",
    entity: "br",
    type: "Work Order (Internal)",
    contact: "Internal · Polisher",
    items: "Recut 3.01ct Pear D SI2+ → VS1",
    val: "—",
    col: "blue",
    status: "In Progress",
    date: "Apr 5",
    dateISO: "2026-04-05",
    detail:
      "Recut instructions for Asma: improve clarity from SI2+ to VS1 by minor re-polishing of the table + crown facets. Target weight loss: 0.10-0.15ct max. Pre-recut cert: GIA 93020939. Stone currently in lab safe R02-B09.",
    actions: ["Print instructions", "Mark complete", "Update stone status"],
    lineItems: [
      { lineNo: 1, description: "Pear Brilliant D SI2+ — recut to VS1", amount: 0, currency: "USD", singleId: "BR-2910", lab: "GIA", reportNo: "9302093900", shape: "Pear", caratWeight: 3.01, color: "D", clarity: "SI2", cut: "VG", fluorescence: "NON" },
    ],
    dueDate: "2026-04-15",
    woTargetSpecs: "Target: VS1 clarity. Max weight loss 0.10–0.15ct. Re-polish table + crown facets. Keep GIA 3EX cut grade. Final weight target: ≥2.88ct.",
  },


  /* Reports (BR valuation report) */
  {
    doc: "VR26-003",
    group: "reports",
    subtype: "VR",
    entity: "br",
    type: "Valuation Report",
    contact: "Beate Kalisch",
    items: "Insurance appraisal × 3 stones",
    val: "\u20AC15,800",
    amountNum: 15800, amountCurrency: "EUR",
    col: "gray",
    status: "Delivered",
    date: "Mar 18",
    dateISO: "2026-03-18",
    detail:
      "Insurance valuation for Beate's 3 stones: 2.01ct Round D VS1, 1.52ct Oval E VVS2, 0.90ct Cushion F VS1. Total replacement value \u20AC15,800. Report delivered to Allianz Versicherung for policy update.",
    actions: ["Download PDF", "Resend to client", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Round Brilliant D VS1", amount: 8200, currency: "EUR", lab: "GIA", reportNo: "2218093741", shape: "Round", caratWeight: 2.01, color: "D", clarity: "VS1", cut: "EX", fluorescence: "NON" },
      { lineNo: 2, description: "Oval Brilliant E VVS2", amount: 5100, currency: "EUR", lab: "GIA", reportNo: "6319284750", shape: "Oval", caratWeight: 1.52, color: "E", clarity: "VVS2", cut: "EX", fluorescence: "FNT" },
      { lineNo: 3, description: "Cushion Modified F VS1", amount: 2500, currency: "EUR", lab: "GIA", reportNo: "1120938475", shape: "Cushion", caratWeight: 0.90, color: "F", clarity: "VS1", cut: "VG", fluorescence: "NON" },
    ],
    billingAddress: { name: "Beate Kalisch", street: "Breite Strasse 24", city: "Dusseldorf", postcode: "40213", country: "Germany" },
    subtotal: 15800,
  },

  /* Reports (BR customer statement) */
  {
    doc: "ST26-100",
    group: "reports",
    subtype: "ST",
    entity: "br",
    type: "Statement",
    contact: "Volkov Diamonds",
    contactId: 2,
    items: "Q1 2026 account statement",
    val: "48.200 $ open",
    amountNum: 48200, amountCurrency: "USD",
    col: "red",
    status: "Sent",
    date: "Apr 1",
    dateISO: "2026-04-01",
    detail:
      "Q1 2026 account summary for Volkov Diamonds. Open items: CO26-041 (48.200 $ — 14 days overdue). Closed items: 2 previous consignments returned. Net open balance: 48.200. $ Statement sent by email Apr 1.",
    actions: ["Download PDF", "Send reminder", "Open contact"],
    lineItems: [
      { lineNo: 1, singleId: "CO26-041", description: "Consignment Out — 3.10ct Oval E VVS1", amount: 48200, unitPrice: 12400, currency: "USD", quantity: 30 },
    ],
    billingAddress: { company: "Volkov Diamonds LLC", street: "Bolshaya Dmitrovka 7/5", city: "Moscow", postcode: "125009", country: "Russia" },
    subtotal: 48200,
  },

  /* Reports — Stock List ST docs auto-generated by reconciliation
     close-runs (per briefs/stock-reconciliation-workflow.md §3.1.8).
     One per pre-closed seed run in src/data/reconciliations.ts so the
     "Open Stock List" link on the Reconciliation tile resolves to a
     real document the operator can open. Future closes mint new ST
     docs into the draft store via createCommittedDocument. */
  {
    doc: "ST-OJ-2026-Q1",
    group: "reports",
    subtype: "ST",
    entity: "oj",
    type: "Statement",
    contact: "—",
    items: "Reconciliation RCN-OJ-2026-Q1 · 412 items in scope · 0 drift",
    val: "—",
    col: "gray",
    status: "Created",
    date: "Mar 29",
    dateISO: "2026-03-29",
    detail:
      "Q1 2026 OnlyJewels stock reconciliation closed clean. RFID full-scan + manual spot-checks on high-value loose stones (>€25K) at the OJ atelier. 412 items reconciled, no drift. Snapshot signed off by Mira + Beate.",
    actions: ["Download PDF"],
    lifecycle: "committed",
  },
  {
    doc: "ST-BR-2026-Q1",
    group: "reports",
    subtype: "ST",
    entity: "br",
    type: "Statement",
    contact: "—",
    items: "Reconciliation RCN-BR-2026-Q1 · 1,248 items in scope · 1 drift deferred",
    val: "—",
    col: "orange",
    status: "Created",
    date: "Apr 3",
    dateISO: "2026-04-03",
    detail:
      "Q1 2026 BR diamond vault scan closed with 1 deferred drift item — GIA RBC 1,52 D VS1 [9928] missing from drawer 14. Beate following up on supplier shipment manifest. Re-evaluate at Q2 close.",
    actions: ["Download PDF"],
    lifecycle: "committed",
  },
  {
    doc: "ST-BR-2025-ANNUAL",
    group: "reports",
    subtype: "ST",
    entity: "br",
    type: "Statement",
    contact: "—",
    items: "Reconciliation RCN-BR-ANNUAL-2025 · 1,198 items in scope · 2 drift (theft write-off)",
    val: "11.000 $",
    amountNum: 11000, amountCurrency: "USD",
    col: "red",
    status: "Created",
    date: "Jan 4",
    dateISO: "2026-01-04",
    detail:
      "2025 fiscal year-end BR vault reconciliation. External auditor (KPMG) signed off. 2 stones written off after Q4 theft investigation closed: IGI RBC 0,75 G VVS2 [8841] + GIA RBC 1,01 E VS2 [7732]. WF-BR-2025-039 + WF-BR-2025-040 issued separately. Insurance reimbursed Jan 2026.",
    actions: ["Download PDF"],
    lifecycle: "committed",
  },
  {
    doc: "WF-BR-2025-039",
    group: "reports",
    subtype: "WF",
    entity: "br",
    type: "Write-Off",
    contact: "Internal — reconciliation",
    items: "IGI-LAB-RD-8841 · IGI RBC 0,75 G VVS2 3X [8841] (theft-loss)",
    val: "2.100 $",
    amountNum: 2100, amountCurrency: "USD",
    col: "red",
    status: "Final",
    date: "Jan 4",
    dateISO: "2026-01-04",
    detail:
      "Write-off issued at close of reconciliation run RCN-BR-ANNUAL-2025. Reason: Theft / loss. Item IGI RBC 0,75 G VVS2 [8841] last seen at vault drawer 22. Booked value 2.100. $ Insurance claim filed Nov 2025; reimbursed Jan 2026. Non-reversible.",
    actions: ["Download PDF", "Send to accountant", "Open insurance claim"],
    lifecycle: "committed",
  },
  {
    doc: "WF-BR-2025-040",
    group: "reports",
    subtype: "WF",
    entity: "br",
    type: "Write-Off",
    contact: "Internal — reconciliation",
    items: "GIA-2152-CRT-7732 · GIA RBC 1,01 E VS2 3X [7732] (theft-loss)",
    val: "8.900 $",
    amountNum: 8900, amountCurrency: "USD",
    col: "red",
    status: "Final",
    date: "Jan 4",
    dateISO: "2026-01-04",
    detail:
      "Write-off issued at close of reconciliation run RCN-BR-ANNUAL-2025. Reason: Theft / loss. Item GIA RBC 1,01 E VS2 [7732] last seen at vault drawer 18. Booked value 8.900. $ Same incident as WF-BR-2025-039. Non-reversible.",
    actions: ["Download PDF", "Send to accountant", "Open insurance claim"],
    lifecycle: "committed",
  },

  /* Shipping attachment for SI26-087 (not shown in top-level list) */
  {
    doc: "SS26-091",
    group: "shipping",
    subtype: "SS",
    entity: "br",
    parentDoc: "SI26-087",
    type: "Shipping Slip",
    contact: "Goldberg → FedEx",
    items: "1 parcel NYC",
    val: "120 $",
    col: "green",
    status: "Delivered",
    date: "Apr 3",
    detail:
      "FedEx Priority International. Tracking: 7726 4481 2093. Delivered Apr 3 10:42 EST. Signed by M. Goldberg. Insurance: 10.000 $ declared.",
    actions: ["View tracking", "Download waybill", "Open contact"],
  },

  /* Reports (BR — Q1 reconciliation write-off).
     Non-reversible. Tracks insurance-claim flag + reason code. Items
     "found later" don't reverse this doc — they re-register as new
     stock with an audit pointer back here. */
  {
    doc: "WF26-001",
    group: "reports",
    subtype: "WF",
    entity: "br",
    type: "Write-Off",
    contact: "Internal — reconciliation",
    assignedTo: "ben",
    items: "1 × 0.31ct Round H VS2 — declared lost",
    val: "1.920 $",
    amountNum: 1920, amountCurrency: "USD",
    col: "red",
    status: "Final",
    date: "May 5",
    dateISO: "2026-05-05",
    detail:
      "Q1 vault audit drift unresolved. 0.31ct Round H VS2 (BR-4112) marked lost after two recounts. Insurance claim #INS-2026-014 filed with Malca-Amit. Non-reversible — if the stone is found later it re-registers as new stock with an audit link back to this write-off.",
    actions: ["Download PDF", "Send to accountant", "Open insurance claim"],
    lineItems: [
      { lineNo: 1, description: "Round Brilliant H VS2", amount: 1920, currency: "USD", singleId: "BR-4112", lab: "GIA", shape: "Round", caratWeight: 0.31, color: "H", clarity: "VS2", cut: "EX", fluorescence: "NON" },
    ],
    subtotal: 1920,
  },

  /* ═══ OnlyJewels — jewelry production + retail ═══ */

  /* Purchases (OJ — metal supplier) */
  {
    doc: "PI26-050",
    group: "purchases",
    subtype: "PI",
    entity: "oj",
    type: "Purchase Invoice",
    contact: "Gold Supply AG",
    items: "500g 18K white gold wire",
    val: "18.200 €",
    amountNum: 18200, amountCurrency: "EUR",
    col: "orange",
    status: "Pending KYC",
    date: "Apr 5",
    dateISO: "2026-04-05",
    detail:
      "Metal purchase from new supplier Gold Supply AG (Pforzheim, DE). KYC documents requested — VAT cert, business registration, beneficial owner. Prepay required before shipment. Wire stock currently low — urgent.",
    actions: ["Upload KYC docs", "Contact supplier", "Escalate", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "18K White Gold Wire, 1.0mm gauge", amount: 18200, currency: "EUR", metalType: "18K White Gold", quantity: 500, unitPrice: 36.40, jewelryType: "Raw material" },
    ],
    billingAddress: { company: "Gold Supply AG", street: "Enzstrasse 12", city: "Pforzheim", postcode: "75175", country: "Germany", vatNo: "DE 812345678" },
    subtotal: 18200,
    goodsOrigin: "Germany",
  },

  /* Sales (OJ — pro forma) */
  {
    doc: "PF26-015",
    group: "sales",
    subtype: "PF",
    entity: "oj",
    type: "Pro Forma Invoice",
    contact: "Maria K.",
    contactId: 3,
    items: "Eternity band",
    val: "7.600 €",
    amountNum: 7600, amountCurrency: "EUR", amountPaid: 3800, paymentRefs: ["btx-004"],
    /* softOrange = #fb923c — matches Carats HLD-PF (same "soft hold /
       reserved by PF" semantic). Was blue; flipped 2026-04-15. */
    col: "softOrange",
    status: "Sent",
    date: "Mar 28",
    dateISO: "2026-03-28",
    vatRate: 0.21, vatAmount: 1319,
    detail:
      "Platinum eternity band, 1.8mm, 23 × 0.03ct F VS1 melee. CAD approved. Awaiting 50% deposit (€3,800) before production starts. Client reviewing via email.",
    actions: ["Send payment reminder", "Convert to invoice", "Open contact", "View CAD"],
    lineItems: [
      { lineNo: 1, description: "Platinum eternity band, 1.8mm, 23 melee", amount: 7600, currency: "EUR", jewelryType: "Eternity Band", metalType: "950 Platinum", settingType: "Channel", caratWeight: 0.69 },
    ],
    billingAddress: { name: "Maria Konstantinidis", street: "Meir 48", city: "Antwerp", postcode: "2000", country: "Belgium" },
    subtotal: 6281,
    dueDate: "2026-04-11",
    termsOfDelivery: "50% deposit, balance on delivery",
  },

  /* Sales (OJ — booked sale) */
  {
    doc: "SI26-102",
    group: "sales",
    subtype: "SI",
    entity: "oj",
    type: "Sales Invoice",
    contact: "Alex & Selma (Hartenstein)",
    source: { channel: "storefront", store: "hartenstein-diamonds.com" },
    items: "3 × lab-grown solitaire pendants",
    val: "4.800 €",
    amountNum: 4800, amountCurrency: "EUR", amountPaid: 4800,
    col: "green",
    status: "Paid",
    date: "Apr 5",
    dateISO: "2026-04-05",
    vatRate: 0.21, vatAmount: 832,
    detail:
      "hartenstein-diamonds.com order fulfilled. 3 × solitaire pendants, 14K white gold, lab-grown 0.50ct rounds. Shipped via GLS Germany. Net margin 32%.",
    actions: ["View invoice", "Download PDF", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Lab-grown solitaire pendant, 14K wg, 0.50ct round", amount: 1600, currency: "EUR", jewelryType: "Solitaire Pendant", metalType: "14K White Gold", settingType: "Prong", caratWeight: 0.50, quantity: 1 },
      { lineNo: 2, description: "Lab-grown solitaire pendant, 14K wg, 0.50ct round", amount: 1600, currency: "EUR", jewelryType: "Solitaire Pendant", metalType: "14K White Gold", settingType: "Prong", caratWeight: 0.50, quantity: 1 },
      { lineNo: 3, description: "Lab-grown solitaire pendant, 14K wg, 0.50ct round", amount: 1600, currency: "EUR", jewelryType: "Solitaire Pendant", metalType: "14K White Gold", settingType: "Prong", caratWeight: 0.50, quantity: 1 },
    ],
    billingAddress: { company: "Hartenstein Diamonds GmbH", street: "Friedrichstrasse 191", city: "Berlin", postcode: "10117", country: "Germany", vatNo: "DE 298745123" },
    shippingAddress: { company: "Hartenstein Diamonds GmbH", street: "Friedrichstrasse 191", city: "Berlin", postcode: "10117", country: "Germany" },
    subtotal: 3968,
    shippingCost: 0,
    dueDate: "2026-05-05",
    termsOfDelivery: "30 days net",
    /* Pre-committed buy-back — partner-pricing arrangement, OJ default 50% / 24mo. */
    buyBackClause: { offered: true, pct: 50, windowMonths: 24 },
  },

  /* ─── OJ webstore sales (documents-hub-channel-filter, 2026-06-23) ───
     Storefront orders fulfilled by OnlyJewels. Each carries an explicit
     `source: { channel:"storefront", store }` so it sorts under the hub's
     Sites chip → its store sub-chip. A webshop sale already produces a
     normal OJ invoice that lives in OJ Documents (the storefront precedent
     the auction fold-in mirrors). Realistic retail e-commerce mix. */
  {
    doc: "SI26-120", group: "sales", subtype: "SI", entity: "oj", lifecycle: "committed",
    type: "Sales Invoice", contact: "Marie Dubois",
    source: { channel: "storefront", store: "onlyjewels.com" },
    items: "Tennis bracelet 18k · onlyjewels.com #2291", val: "2.150 €",
    amountNum: 2150, amountCurrency: "EUR", amountPaid: 2150,
    col: "green", status: "Paid", date: "Jun 21", dateISO: "2026-06-21",
    detail: "onlyjewels.com order #2291 — 18k white-gold tennis bracelet, 2,00ct total. Paid by card, shipped DHL.",
    actions: ["View invoice", "Download PDF", "Open contact"],
  },
  {
    doc: "SI26-121", group: "sales", subtype: "SI", entity: "oj", lifecycle: "committed",
    type: "Sales Invoice", contact: "Lukas Meyer",
    source: { channel: "storefront", store: "onlyjewels.com" },
    items: "Diamond studs 0,50ct · onlyjewels.com #2288", val: "1.280 €",
    amountNum: 1280, amountCurrency: "EUR", amountPaid: 1280,
    col: "green", status: "Paid", date: "Jun 18", dateISO: "2026-06-18",
    detail: "onlyjewels.com order #2288 — diamond stud earrings, 0,50ct pair, 14k. Paid by card.",
    actions: ["View invoice", "Download PDF", "Open contact"],
  },
  {
    doc: "SI26-122", group: "sales", subtype: "SI", entity: "oj", lifecycle: "committed",
    type: "Sales Invoice", contact: "Sofia Romano",
    source: { channel: "storefront", store: "onlyjewels.com" },
    items: "Signet ring 14k · onlyjewels.com #2284", val: "980 €",
    amountNum: 980, amountCurrency: "EUR", amountPaid: 0,
    col: "blue", status: "Sent", date: "Jun 16", dateISO: "2026-06-16",
    detail: "onlyjewels.com order #2284 — engraved signet ring, 14k yellow gold. Awaiting payment.",
    actions: ["View invoice", "Send reminder", "Open contact"],
  },
  {
    doc: "SI26-123", group: "sales", subtype: "SI", entity: "oj", lifecycle: "committed",
    type: "Sales Invoice", contact: "Emma Janssens",
    source: { channel: "storefront", store: "ajediam.com" },
    items: "Solitaire engagement ring · ajediam.com #0091", val: "3.400 €",
    amountNum: 3400, amountCurrency: "EUR", amountPaid: 3400,
    col: "green", status: "Paid", date: "Jun 19", dateISO: "2026-06-19",
    detail: "ajediam.com order #0091 — 0,90ct solitaire engagement ring, platinum. Paid by bank transfer.",
    actions: ["View invoice", "Download PDF", "Open contact"],
  },
  {
    doc: "SI26-124", group: "sales", subtype: "SI", entity: "oj", lifecycle: "committed",
    type: "Sales Invoice", contact: "Daniel Weber",
    source: { channel: "storefront", store: "ajediam.com" },
    items: "Eternity band · ajediam.com #0088", val: "2.600 €",
    amountNum: 2600, amountCurrency: "EUR", amountPaid: 2600,
    col: "green", status: "Paid", date: "Jun 14", dateISO: "2026-06-14",
    detail: "ajediam.com order #0088 — full eternity band, 1,50ct total, 18k. Paid by card.",
    actions: ["View invoice", "Download PDF", "Open contact"],
  },
  {
    doc: "SI26-125", group: "sales", subtype: "SI", entity: "oj", lifecycle: "committed",
    type: "Sales Invoice", contact: "Chloé Martin",
    source: { channel: "storefront", store: "onlyjewels.com" },
    items: "Pavé pendant · onlyjewels.com #2280", val: "1.450 €",
    amountNum: 1450, amountCurrency: "EUR", amountPaid: 1450,
    col: "green", status: "Paid", date: "Jun 11", dateISO: "2026-06-11",
    detail: "onlyjewels.com order #2280 — pavé halo pendant, 14k white gold. Paid by card.",
    actions: ["View invoice", "Download PDF", "Open contact"],
  },

  /* Work (OJ — halo pendant production) */
  {
    doc: "WO26-142",
    group: "work",
    subtype: "WO",
    entity: "oj",
    type: "Work Order (Internal)",
    contact: "onlyjewels.com",
    items: "Halo pendant setting",
    val: "4.200 €",
    col: "green",
    status: "In Progress",
    date: "Mar 20",
    dateISO: "2026-03-20",
    amountNum: 4200, amountCurrency: "EUR",
    detail:
      "Setting stage (9/14). Assigned to Ramzan. 0.50ct round center + 28 melee halo. 18K white gold. Due Apr 10. Marked LATE — setting running behind by 2h.",
    actions: ["View production", "Message Dima", "Check timeline"],
    lineItems: [
      { lineNo: 1, description: "Halo pendant setting, 0.50ct round center + 28 melee", amount: 4200, currency: "EUR", jewelryType: "Halo Pendant", metalType: "18K White Gold", settingType: "Prong + Pave", caratWeight: 0.50 },
    ],
    dueDate: "2026-04-10",
    woTargetSpecs: "0.50ct round center stone (supplied). 28 × 0.01ct melee halo. 18K white gold. Prong setting center, micro-pave halo. Chain length: 42cm with 5cm extension.",
  },

  /* Service (OJ — bench drop-off for Sophie's tennis bracelet clasp repair).
     Mirrors the IQ26-0012 Service Inquiry — Pickup Receipt is the
     physical-handoff doc when the client leaves her piece in our
     custody. counterpartyHasSignedPaper: true since Sophie walked off
     with a signed copy of the receipt. */
  {
    doc: "PR26-001",
    group: "service",
    subtype: "PR",
    entity: "oj",
    type: "Pickup Receipt",
    contact: "Sophie Laurent",
    contactId: 10,
    assignedTo: "asma",
    items: "Tennis bracelet (clasp repair)",
    val: "—",
    col: "blue",
    status: "Received",
    date: "May 11",
    dateISO: "2026-05-11",
    detail:
      "Sophie dropped off her 2024 tennis bracelet at Antwerp boutique. Clasp spring broken; bench estimate 3–4 days incl. ultrasonic clean + polish. Quote follows after assessment (~€180).",
    actions: ["Send quote", "Open repair WO", "Mark customer notified", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Tennis bracelet, 18K wg, 4mm — clasp repair + polish", amount: 0, currency: "EUR", jewelryType: "Tennis Bracelet", metalType: "18K White Gold" },
    ],
    counterpartyHasSignedPaper: true,
  },

  /* Consignments (OJ — finished pieces out on memo / approval) */
  {
    doc: "CO26-110",
    group: "consignments",
    subtype: "CO",
    entity: "oj",
    type: "Consignment Out",
    contact: "Maria K.",
    contactId: 3,
    assignedTo: "asma",
    items: "Eternity band, platinum 1.8mm",
    val: "7.600 €",
    amountNum: 7600, amountCurrency: "EUR",
    col: "blue",
    status: "Sent",
    date: "May 8",
    dateISO: "2026-05-08",
    detail:
      "Eternity band sent for ring-size and stone-spread approval before final commit. 14-day memo. Maria reviewing with her partner this weekend.",
    actions: ["Send reminder", "Recall memo", "Extend deadline", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Platinum eternity band, 1.8mm, 23 melee F VS1", amount: 7600, currency: "EUR", jewelryType: "Eternity Band", metalType: "950 Platinum", settingType: "Channel", caratWeight: 0.69 },
    ],
    billingAddress: { name: "Maria Konstantinidis", street: "Meir 48", city: "Antwerp", postcode: "2000", country: "Belgium" },
    dueDate: "2026-05-22",
    termsOfDelivery: "14 days memo",
    subtotal: 7600,
  },
  {
    doc: "CO26-111",
    group: "consignments",
    subtype: "CO",
    entity: "oj",
    type: "Consignment Out",
    contact: "Sophie Laurent",
    assignedTo: "asma",
    items: "Pendant, 1.20ct lab D VVS1, 18K wg",
    val: "3.400 €",
    amountNum: 3400, amountCurrency: "EUR",
    col: "orange",
    status: "Sent",
    date: "May 2",
    dateISO: "2026-05-02",
    detail:
      "Solitaire pendant sent for Sophie's mother to try at home before Mother's Day commit. Returns Fri 16 latest — flagged Asma for follow-up midweek.",
    actions: ["Send reminder", "Recall memo", "Extend deadline", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Lab-grown solitaire pendant, 1.20ct round D VVS1, 18K white gold", amount: 3400, currency: "EUR", jewelryType: "Solitaire Pendant", metalType: "18K White Gold", settingType: "Prong", caratWeight: 1.20 },
    ],
    billingAddress: { name: "Sophie Laurent", street: "12 Rue Saint-Honoré", city: "Paris", postcode: "75001", country: "France" },
    dueDate: "2026-05-16",
    termsOfDelivery: "14 days memo",
    subtotal: 3400,
  },
  {
    doc: "CO26-112",
    group: "consignments",
    subtype: "CO",
    entity: "oj",
    type: "Consignment Out",
    contact: "Hartenstein Diamonds",
    assignedTo: "asma",
    items: "3 × halo pendants for boutique trial",
    val: "11.200 €",
    amountNum: 11200, amountCurrency: "EUR",
    col: "red",
    status: "Overdue",
    date: "Apr 8",
    dateISO: "2026-04-08",
    detail:
      "Trial run of 3 halo pendants for Hartenstein Berlin boutique window. 14-day memo expired Apr 22 — followed up twice via WhatsApp, no response. Escalate Mon.",
    actions: ["Send reminder", "Recall memo", "Extend deadline", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Halo pendant, 0.50ct round center + 28 melee, 18K wg", amount: 3733, currency: "EUR", jewelryType: "Halo Pendant", metalType: "18K White Gold", settingType: "Prong + Pave", caratWeight: 0.50, quantity: 1 },
      { lineNo: 2, description: "Halo pendant, 0.50ct round center + 28 melee, 18K wg", amount: 3733, currency: "EUR", jewelryType: "Halo Pendant", metalType: "18K White Gold", settingType: "Prong + Pave", caratWeight: 0.50, quantity: 1 },
      { lineNo: 3, description: "Halo pendant, 0.50ct round center + 28 melee, 18K yg", amount: 3734, currency: "EUR", jewelryType: "Halo Pendant", metalType: "18K Yellow Gold", settingType: "Prong + Pave", caratWeight: 0.50, quantity: 1 },
    ],
    billingAddress: { company: "Hartenstein Diamonds GmbH", street: "Friedrichstrasse 191", city: "Berlin", postcode: "10117", country: "Germany", vatNo: "DE 298745123" },
    dueDate: "2026-04-22",
    termsOfDelivery: "14 days memo",
    goodsOrigin: "Belgium",
    subtotal: 11200,
  },

  /* ═══ GDParis — Paris retail ═══ */

  /* Sales (GD — walk-in retail) */
  {
    doc: "SI26-201",
    group: "sales",
    subtype: "SI",
    entity: "gd",
    type: "Sales Invoice",
    contact: "Walk-in Paris",
    items: "Lab solitaire 1.20ct · 14K wg",
    val: "2.100 €",
    amountNum: 2100, amountCurrency: "EUR", amountPaid: 2100,
    col: "green",
    status: "Paid",
    date: "Apr 8",
    dateISO: "2026-04-08",
    vatRate: 0.20, vatAmount: 350,
    detail:
      "Walk-in client paid cash. Lab-grown 1.20ct round + 14K white gold solitaire mounting. Receipt printed. No shipping needed.",
    actions: ["View invoice", "Print receipt", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Lab-grown solitaire ring, 1.20ct round, 14K white gold", amount: 2100, currency: "EUR", jewelryType: "Solitaire Ring", metalType: "14K White Gold", settingType: "Prong", caratWeight: 1.20, quantity: 1 },
    ],
    subtotal: 1750,
  },

  /* Consignments (GD — Paris retail items out on memo / approval) */
  {
    doc: "CO26-210",
    group: "consignments",
    subtype: "CO",
    entity: "gd",
    type: "Consignment Out",
    contact: "Bertrand Maréchal",
    items: "Lab solitaire ring 1.50ct · 18K wg",
    val: "2.800 €",
    amountNum: 2800, amountCurrency: "EUR",
    col: "blue",
    status: "Sent",
    date: "May 9",
    dateISO: "2026-05-09",
    detail:
      "Bertrand took the ring home for the weekend to surprise Camille at their anniversary dinner. Returns Mon if she says no, otherwise convert to SI on Tues.",
    actions: ["Send reminder", "Recall memo", "Convert to invoice", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Lab-grown solitaire ring, 1.50ct round, 18K white gold", amount: 2800, currency: "EUR", jewelryType: "Solitaire Ring", metalType: "18K White Gold", settingType: "Prong", caratWeight: 1.50, quantity: 1 },
    ],
    billingAddress: { name: "Bertrand Maréchal", street: "47 Rue du Bac", city: "Paris", postcode: "75007", country: "France" },
    dueDate: "2026-05-23",
    termsOfDelivery: "14 days memo",
    subtotal: 2800,
  },
  {
    doc: "CO26-211",
    group: "consignments",
    subtype: "CO",
    entity: "gd",
    type: "Consignment Out",
    contact: "Anne Dubois",
    items: "Diamond drop earrings · 18K yg",
    val: "4.200 €",
    amountNum: 4200, amountCurrency: "EUR",
    col: "red",
    status: "Overdue",
    date: "Apr 10",
    dateISO: "2026-04-10",
    detail:
      "Diamond drop earrings sent for Anne's evaluation before her gala. Memo expired Apr 24 — Laurent left two voicemails, no callback. Insurance claim threshold approaching.",
    actions: ["Send reminder", "Recall memo", "Escalate", "Open contact"],
    lineItems: [
      { lineNo: 1, description: "Drop earrings, 0.40ct + 0.20ct natural diamonds, 18K yellow gold", amount: 4200, currency: "EUR", jewelryType: "Drop Earrings", metalType: "18K Yellow Gold", settingType: "Prong", caratWeight: 0.60, quantity: 1 },
    ],
    billingAddress: { name: "Anne Dubois", street: "8 Avenue Foch", city: "Paris", postcode: "75116", country: "France" },
    dueDate: "2026-04-24",
    termsOfDelivery: "14 days memo",
    subtotal: 4200,
  },

  /* Reports (GD — monthly statement to landlord / accountant) */
  {
    doc: "ST-GD-2026-MAR",
    group: "reports",
    subtype: "ST",
    entity: "gd",
    type: "Statement",
    contact: "GDParis accountant",
    items: "March 2026 retail statement",
    val: "6.180 €",
    amountNum: 6180, amountCurrency: "EUR",
    col: "gray",
    status: "Sent",
    date: "Apr 1",
    dateISO: "2026-04-01",
    detail:
      "March 2026 sales + VAT summary. Total sales: €6,180 (target €8,000 — 77%). VAT collected: €1,236. Delivered to accountant for filing. 18 transactions, 4 walk-in credit card, 14 cash.",
    actions: ["Download PDF", "Send to accountant"],
    lineItems: [
      { lineNo: 1, singleId: "SI26-201", description: "Sales Invoice — Lab solitaire ring", amount: 2100, unitPrice: 2100, currency: "EUR", quantity: 0 },
    ],
    billingAddress: { company: "Cabinet Dupont & Associes", street: "15 Rue de Rivoli", city: "Paris", postcode: "75001", country: "France" },
    subtotal: 6180,
  },
];

/* ═══ Goods In/Out Phase A — Lifecycle backfill + draft seed fixtures ═══
   Every historical document in the array above represents a committed
   transaction. Backfill sets `lifecycle: "committed"` and the canonical
   direction. Then push 6 draft fixtures (2 per entity × 3 entities) so
   the Orders bar has realistic content to render on first load. */

for (const d of documentsData) {
  if (d.lifecycle === undefined) {
    // Heuristic: WO/CWR/ST/VR + paid SI/PI/PF/CO/CI = committed
    d.lifecycle = "committed";
  }
  if (d.direction === undefined) {
    d.direction = DOC_DIRECTION_MAP[d.subtype];
  }
  /* Default-flag the signed-paper liability on memos (CO subtype). The
     consignment paper is signed by both parties and the counterparty
     keeps a copy — that's the future-liability concern the workflow is
     designed to surface. CI / PS get the same treatment when seeded.
     Seed-only convenience; in production the flag is set explicitly at
     issuance via the operator checkbox. */
  if (d.subtype === "CO" && d.counterpartyHasSignedPaper === undefined) {
    d.counterpartyHasSignedPaper = true;
  }
}

/* ─── Draft seed fixtures — realistic Antwerp/Paris trade data ─── */

const draftSeeds: Document[] = [
  /* BR — draft PI from Mohit Bangkok — HELD AT CUSTOMS.
     Test fixture for the Movements "Action Needed" column: Antwerp
     customs flagged the parcel pending duty payment. Card shows with
     red border + "⚠ Duty €220 owed" chip. */
  {
    doc: "PI26-DR-014",
    group: "purchases",
    subtype: "PI",
    entity: "br",
    type: "Purchase Invoice",
    contact: "Mohit Bangkok",
    contactId: undefined,
    assignedTo: "asma",
    items: "1 × 2.10ct Round F VVS2",
    val: "26.400 $",
    amountNum: 26400,
    amountCurrency: "USD",
    col: "blue",
    status: "Draft",
    date: "Apr 19",
    dateISO: "2026-04-19",
    detail:
      "Parcel held at Antwerp customs — duty not yet paid. Malca has the parcel pending clearance. Needs release before handover.",
    actions: ["Open draft", "Pay duty", "Discard"],
    lifecycle: "draft",
    direction: "in",
    arrival: {
      status: "at_customs",
      carrier: "Malca-Amit",
      trackingNo: "MA-44291",
      shippedBySupplierAt: "2026-04-17T03:00:00Z",
      eta: "2026-04-19T10:00:00Z",
      actionReason: "Duty €220 owed",
    },
    lineItems: [
      {
        lineNo: 1,
        description: "Round Brilliant F VVS2 — cert GIA 2211547089",
        amount: 26400,
        currency: "USD",
        lab: "GIA",
        reportNo: "2211547089",
        shape: "Round",
        caratWeight: 2.1,
        color: "F",
        clarity: "VVS2",
        status: "draft",
        intakeSource: "cert-api",
        draftStoneId: "DRAFT-BR-014",
        reservedAt: "2026-04-17T03:00:00Z",
      },
    ],
    billingAddress: {
      company: "Mohit Diamonds Co. Ltd",
      street: "Charoen Krung Rd",
      city: "Bangkok",
      postcode: "10500",
      country: "Thailand",
    },
    goodsOrigin: "Thailand",
  },

  /* BR — draft CI from Surat Gems — per-line diverging states.
     3 stones, each with a different blocker (bourse memo / pickup missed
     / cleared ready-to-commit). Demonstrates the split-card behaviour. */
  {
    doc: "CI26-DR-015",
    group: "consignments",
    subtype: "CI",
    entity: "br",
    type: "Consignment In",
    contact: "Surat Gems",
    contactId: undefined,
    assignedTo: "asma",
    items: "3 stones · memo-in",
    val: "52.800 $",
    amountNum: 52800,
    amountCurrency: "USD",
    col: "blue",
    status: "Draft",
    date: "Apr 19",
    dateISO: "2026-04-19",
    detail:
      "Memo from Surat — 3 stones sent together but now in different states. One at bourse pending memo terms, one needs pickup rescheduling, one is cleared.",
    actions: ["Open draft", "Chase supplier", "Discard"],
    lifecycle: "draft",
    direction: "in",
    /* No doc-level arrival — each line carries its own status. */
    lineItems: [
      {
        lineNo: 1,
        description: "4.22ct Cushion F VS1 — GIA",
        amount: 28400,
        currency: "USD",
        lab: "GIA",
        reportNo: "7298441022",
        shape: "Cushion",
        caratWeight: 4.22,
        color: "F",
        clarity: "VS1",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "csv-paste",
        draftStoneId: "DRAFT-BR-015",
        reservedAt: "2026-04-18T09:00:00Z",
        /* Stuck at Antwerp bourse — supplier hasn't written memo terms. */
        arrivalStatus: "held_for_release",
        arrivalActionReason: "Memo terms unconfirmed",
      },
      {
        lineNo: 2,
        description: "3.01ct Oval G VS2 — GIA",
        amount: 14200,
        currency: "USD",
        lab: "GIA",
        reportNo: "2287451029",
        shape: "Oval",
        caratWeight: 3.01,
        color: "G",
        clarity: "VS2",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "csv-paste",
        draftStoneId: "DRAFT-BR-016",
        reservedAt: "2026-04-18T09:00:00Z",
        /* Courier missed pickup window — needs reschedule. */
        arrivalStatus: "at_pickup",
        arrivalActionReason: "Reschedule pickup — courier missed 15:00 slot",
      },
      {
        lineNo: 3,
        description: "2.51ct Pear E VVS2 — GIA",
        amount: 10200,
        currency: "USD",
        lab: "GIA",
        reportNo: "6209841133",
        shape: "Pear",
        caratWeight: 2.51,
        color: "E",
        clarity: "VVS2",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "csv-paste",
        draftStoneId: "DRAFT-BR-017",
        reservedAt: "2026-04-18T09:00:00Z",
        /* Cleared — ready to commit. No per-line arrivalStatus so this
           line lands in Confirmed, separating from its stuck siblings. */
      },
    ],
    billingAddress: {
      company: "Surat Gems Pvt Ltd",
      street: "Mahidharpura Market",
      city: "Surat",
      postcode: "395003",
      country: "India",
    },
    goodsOrigin: "India",
  },

  /* BR — draft PI from Tel Aviv partner — 3 stones, varied blockers.
     Shows Malca-Amit paperwork hold, supplier-payment-pending hold, and
     one stone moving cleanly in transit. */
  {
    doc: "PI26-DR-022",
    group: "purchases",
    subtype: "PI",
    entity: "br",
    type: "Purchase Invoice",
    contact: "Mizrachi Diamonds (Ramat Gan)",
    contactId: undefined,
    assignedTo: "asma",
    items: "3 stones from Ramat Gan",
    val: "61.500 $",
    amountNum: 61500,
    amountCurrency: "USD",
    col: "blue",
    status: "Draft",
    date: "Apr 19",
    dateISO: "2026-04-19",
    detail:
      "Ramat Gan parcel — 3 stones sent on FedEx Priority. One clean in transit, one held at Malca-Amit Brussels on paperwork mismatch, one that Mizrachi is holding pending wire of our 50% deposit.",
    actions: ["Open draft", "Chase Malca", "Pay deposit", "Discard"],
    lifecycle: "draft",
    direction: "in",
    lineItems: [
      {
        lineNo: 1,
        description: "1.80ct Pear D VVS1 — GIA 3X",
        amount: 22400,
        currency: "USD",
        lab: "GIA",
        reportNo: "5198461297",
        shape: "Pear",
        caratWeight: 1.8,
        color: "D",
        clarity: "VVS1",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "cert-api",
        draftStoneId: "DRAFT-BR-022",
        reservedAt: "2026-04-18T06:00:00Z",
        /* Clean — truly in transit. */
        arrivalStatus: "in_transit",
      },
      {
        lineNo: 2,
        description: "3.02ct Round F VVS2 — GIA 3X",
        amount: 28900,
        currency: "USD",
        lab: "GIA",
        reportNo: "6227519884",
        shape: "Round",
        caratWeight: 3.02,
        color: "F",
        clarity: "VVS2",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "cert-api",
        draftStoneId: "DRAFT-BR-023",
        reservedAt: "2026-04-18T06:00:00Z",
        /* Malca-Amit paperwork discrepancy at Brussels. */
        arrivalStatus: "held_for_release",
        arrivalActionReason: "Malca docs mismatch — HS code wrong",
      },
      {
        lineNo: 3,
        description: "2.11ct Marquise G VS1 — GIA 3X",
        amount: 10200,
        currency: "USD",
        lab: "GIA",
        reportNo: "2298871033",
        shape: "Marquise",
        caratWeight: 2.11,
        color: "G",
        clarity: "VS1",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "cert-api",
        draftStoneId: "DRAFT-BR-024",
        reservedAt: "2026-04-18T06:00:00Z",
        /* Supplier won't release until we wire the 50% deposit. */
        arrivalStatus: "at_pickup",
        arrivalActionReason: "Supplier waiting for 50% wire",
      },
    ],
    billingAddress: {
      company: "Mizrachi Diamonds Ltd",
      street: "Diamond Exchange, Jabotinsky 39",
      city: "Ramat Gan",
      postcode: "5251124",
      country: "Israel",
    },
    goodsOrigin: "Israel",
  },

  /* BR — draft PI from Mumbai Gems Ltd (3 stones pending cert lookup) */
  {
    doc: "PI26-DR-001",
    group: "purchases",
    subtype: "PI",
    entity: "br",
    type: "Purchase Invoice",
    contact: "Mumbai Gems Ltd",
    contactId: undefined,
    assignedTo: "ben",
    items: "3 stones (draft)",
    val: "—",
    amountCurrency: "USD",
    col: "blue",
    status: "Draft",
    date: "Apr 15",
    dateISO: "2026-04-15",
    detail:
      "Draft PI from Mumbai Gems dealer list pasted by Asma — 3 stones awaiting cert verification. Full list: GIA 2207159284, GIA 2215089347, IGI LG6190841. Expected total ~28.400 $ USD.",
    actions: ["Open draft", "Commit", "Discard"],
    lifecycle: "draft",
    direction: "in",
    lineItems: [
      {
        lineNo: 1,
        description: "Round Brilliant D VVS1 — pending cert",
        amount: 9800,
        currency: "USD",
        lab: "GIA",
        reportNo: "2207159284",
        shape: "Round",
        caratWeight: 1.03,
        color: "D",
        clarity: "VVS1",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "csv-paste",
        draftStoneId: "DRAFT-BR-001",
        reservedAt: "2026-04-15T14:22:00Z",
      },
      {
        lineNo: 2,
        description: "Oval Brilliant F VVS2 — pending cert",
        amount: 11200,
        currency: "USD",
        lab: "GIA",
        reportNo: "2215089347",
        shape: "Oval",
        caratWeight: 1.52,
        color: "F",
        clarity: "VVS2",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "csv-paste",
        draftStoneId: "DRAFT-BR-002",
        reservedAt: "2026-04-15T14:22:00Z",
        /* This line diverges from its siblings — held at customs
           pending additional paperwork while the other two stones
           on the same PI cleared. Produces a split card in Movements. */
        arrivalStatus: "at_customs",
        arrivalActionReason: "Origin cert missing",
      },
      {
        lineNo: 3,
        description: "Round Brilliant F VS1 (lab-grown) — IGI pending",
        amount: 7400,
        currency: "USD",
        lab: "IGI",
        reportNo: "LG6190841",
        shape: "Round",
        caratWeight: 2.01,
        color: "F",
        clarity: "VS1",
        cut: "3X",
        fluorescence: "NON",
        status: "draft",
        intakeSource: "cert-api",
        draftStoneId: "DRAFT-BR-003",
        reservedAt: "2026-04-15T14:22:00Z",
      },
    ],
    billingAddress: {
      company: "Mumbai Gems Ltd",
      street: "Opera House, Charni Road",
      city: "Mumbai",
      postcode: "400004",
      country: "India",
    },
    goodsOrigin: "India",
  },

  /* BR — draft SI to Goldberg Jewelers (1 stone from existing inventory) */
  {
    doc: "SI26-DR-002",
    group: "sales",
    subtype: "SI",
    entity: "br",
    type: "Sales Invoice",
    contact: "Goldberg Jewelers",
    contactId: 4,
    assignedTo: "ben",
    items: "1 × 2.41ct Oval H VS1",
    val: "32.500 $",
    amountNum: 32500,
    amountCurrency: "USD",
    col: "blue",
    status: "Draft",
    date: "Apr 15",
    dateISO: "2026-04-15",
    detail:
      "Draft sales invoice for Goldberg NYC — 2.41ct Oval H VS1 (DS24-P22E). Client confirmed verbally on WhatsApp. Needs final cost confirmation before commit.",
    actions: ["Open draft", "Commit", "Discard"],
    lifecycle: "draft",
    direction: "out",
    lineItems: [
      {
        lineNo: 1,
        description: "Oval Brilliant H VS1 EX-VG NON",
        amount: 32500,
        currency: "USD",
        singleId: "DS24-P22E",
        lab: "GIA",
        reportNo: "3884923",
        shape: "Oval",
        caratWeight: 2.41,
        color: "H",
        clarity: "VS1",
        cut: "EX",
        fluorescence: "NON",
        rapPrice: 165,
        discount: -18.2,
        pricePerCarat: 13485,
        status: "draft",
        intakeSource: "existing",
        reservedAt: "2026-04-15T16:08:00Z",
      },
    ],
    billingAddress: {
      company: "Goldberg Jewelers Inc.",
      street: "580 Fifth Avenue, Suite 1201",
      city: "New York",
      postcode: "10036",
      country: "United States",
      vatNo: "EIN 13-2947183",
    },
    subtotal: 32500,
    dueDate: "2026-05-15",
    termsOfDelivery: "30 days net",
  },

  /* OJ — draft CI from Beate Kalisch Design (designer consigning for auction) */
  {
    doc: "CI26-DR-003",
    group: "consignments",
    subtype: "CI",
    entity: "oj",
    type: "Consignment In",
    contact: "Beate Kalisch",
    contactId: 7,
    items: "2 finished pieces (memo in)",
    val: "14.200 €",
    amountNum: 14200,
    amountCurrency: "EUR",
    col: "blue",
    status: "Draft",
    date: "Apr 15",
    dateISO: "2026-04-15",
    detail:
      "Draft consignment in from Hamburg — Beate's 2 platinum pieces for the April auction lot. Photographed on intake, pending condition report from Charlotte.",
    actions: ["Open draft", "Commit", "Discard"],
    lifecycle: "draft",
    direction: "in",
    lineItems: [
      {
        lineNo: 1,
        description: "Platinum eternity band, 2.1ct total melee",
        amount: 8400,
        currency: "EUR",
        jewelryType: "Eternity Band",
        metalType: "Platinum 950",
        quantity: 1,
        status: "draft",
        intakeSource: "manual",
      },
      {
        lineNo: 2,
        description: "Platinum halo pendant, 0.72ct center + 0.32ct melee",
        amount: 5800,
        currency: "EUR",
        jewelryType: "Halo Pendant",
        metalType: "Platinum 950",
        quantity: 1,
        status: "draft",
        intakeSource: "manual",
      },
    ],
    billingAddress: {
      company: "Kalisch Design",
      street: "Neuer Wall 44",
      city: "Hamburg",
      postcode: "20354",
      country: "Germany",
    },
    termsOfDelivery: "14-day memo — return by Apr 29",
  },

  /* OJ — draft PF for Müller Fine Jewelry (proforma for a halo pendant) */
  {
    doc: "PF26-DR-004",
    group: "sales",
    subtype: "PF",
    entity: "oj",
    type: "Pro Forma Invoice",
    contact: "Müller Fine Jewelry",
    contactId: 8,
    items: "1 × Halo pendant",
    val: "4.200 €",
    amountNum: 4200,
    amountCurrency: "EUR",
    col: "blue",
    status: "Draft",
    date: "Apr 15",
    dateISO: "2026-04-15",
    detail:
      "Draft pro forma for Müller Düsseldorf — halo pendant from JW-001 stock. 50% deposit expected before production handoff.",
    actions: ["Open draft", "Commit", "Discard"],
    lifecycle: "draft",
    direction: "out",
    lineItems: [
      {
        lineNo: 1,
        description: "Halo Engagement Ring, 18W, 1.01ct GIA G VS1 center",
        amount: 4200,
        currency: "EUR",
        jewelryType: "Halo Ring",
        metalType: "18K White Gold",
        settingType: "Halo 4-prong",
        unitPrice: 4200,
        quantity: 1,
        status: "draft",
        intakeSource: "existing",
      },
    ],
    billingAddress: {
      company: "Müller Fine Jewelry",
      street: "Königsallee 82",
      city: "Düsseldorf",
      postcode: "40212",
      country: "Germany",
    },
    subtotal: 4200,
    dueDate: "2026-04-22",
  },

  /* GD — draft SI for Paris walk-in customer */
  {
    doc: "SI26-DR-006",
    group: "sales",
    subtype: "SI",
    entity: "gd",
    type: "Sales Invoice",
    contact: "Walk-in — Mme. Leclerc",
    items: "1 × Gold 18K earring pair",
    val: "1.850 €",
    amountNum: 1850,
    amountCurrency: "EUR",
    col: "blue",
    status: "Draft",
    date: "Apr 15",
    dateISO: "2026-04-15",
    detail:
      "Draft walk-in sale — Mme. Leclerc, Paris. Earring pair from GD showcase 1. Laurent pre-filled at counter; awaiting card payment confirmation before commit.",
    actions: ["Open draft", "Commit", "Discard"],
    lifecycle: "draft",
    direction: "out",
    lineItems: [
      {
        lineNo: 1,
        description: "18K yellow gold huggies, 4.2g pair",
        amount: 1850,
        currency: "EUR",
        jewelryType: "Earrings",
        metalType: "18K Yellow Gold",
        unitPrice: 1850,
        quantity: 1,
        status: "draft",
        intakeSource: "existing",
      },
    ],
    subtotal: 1850,
    vatRate: 0.2,
    vatAmount: 308,
  },

];

/* Push draft seeds into the main data array so the Orders bar can render
   them without a separate fetch. The existing read-only fixtures remain
   committed; only the seeds above are drafts. */
documentsData.push(...draftSeeds);

/* Re-exports for back-compat with the old `orders.ts` module. Callers
   that still import `ordersData` or `ordTypes` will pick these up; new
   code should import `documentsData` + `docGroups` directly. */
export const ordersData = documentsData;
export const ordTypes = [
  "Consign In",
  "Consign Out",
  "Purchase",
  "Pro Forma",
  "Sales",
  "Credit Note",
  "WO",
  "Client Work",
  "Ship",
];

/* ═══════════════════════════════════════════════════════════════════════
   Document helpers — creation, aging, memo lifecycle, credit limits
   ═══════════════════════════════════════════════════════════════════════ */

/* ─── Doc Number Generation ─── */

/* Exported so a server path that mints a draft number (the trade desk's
   "book it") uses the SAME prefix table the client does, rather than a
   second copy that can drift. */
export const DOC_PREFIX: Record<DocSubtype, string> = {
  CI: "CI", CO: "CO", PS: "PS", PI: "PI", BQ: "BQ", PO: "PO", SCN: "SCN", PF: "PF",
  SI: "SI", CN: "CN", WO: "WO", VR: "VR", ST: "ST",
  DN: "DN", RN: "RN", SS: "SS", PR: "PR", WF: "WF", INS: "INS",
};

export const DOC_TYPE_LABEL: Record<DocSubtype, string> = {
  CI: "Consignment In", CO: "Consignment Out", PS: "Purchase Slip",
  PI: "Purchase Invoice", BQ: "Buy Quote", PO: "Purchase Order",
  SCN: "Supplier Credit Note",
  PF: "Pro Forma Invoice", SI: "Sales Invoice",
  CN: "Credit Note", WO: "Work Order",
  VR: "Valuation Report", ST: "Statement",
  DN: "Delivery Note", RN: "Return Note", SS: "Shipping Slip",
  PR: "Pickup Receipt", WF: "Write-Off", INS: "Insurance Claim",
  /* SN retired 2026-05-06 — folded into CO. */
};

export const DOC_GROUP_MAP: Record<DocSubtype, DocGroup> = {
  CI: "consignments", CO: "consignments", PS: "purchases", PI: "purchases",
  BQ: "purchases", PO: "purchases", SCN: "purchases",
  PF: "sales", SI: "sales", CN: "sales", WO: "work",
  VR: "reports", ST: "reports",
  DN: "shipping", RN: "shipping", SS: "shipping",
  PR: "service", WF: "reports", INS: "reports",
  /* SN retired 2026-05-06 — folded into CO (consignments). */
};

export const DOC_DEFAULT_COLOR: Record<DocSubtype, Document["col"]> = {
  CI: "blue", CO: "blue", PS: "blue", PI: "orange", BQ: "blue", PO: "blue",
  SCN: "orange", PF: "blue",
  SI: "blue", CN: "orange", WO: "blue", VR: "gray",
  ST: "gray",
  DN: "blue", RN: "orange", SS: "blue",
  PR: "blue", WF: "red", INS: "orange",
  /* SN retired 2026-05-06 — folded into CO. */
};

/** Sequence counters per subtype (initialized from existing docs). */
const seqCounters: Record<string, number> = {};
for (const d of documentsData) {
  const m = d.doc.match(/(\d{3,4})$/);
  if (m) {
    const key = d.subtype;
    const num = parseInt(m[1]);
    if (!seqCounters[key] || num >= seqCounters[key]) {
      seqCounters[key] = num + 1;
    }
  }
}

/** Clamp the in-memory sequence counters past any doc numbers seen in a
    batch of SERVER-fetched documents. seqCounters only knows the seeds and
    maxPersistedSeq only reads THIS browser's localStorage — so a fresh
    browser could re-mint a number another machine already used (the live
    SI26-203 cross-entity pair was exactly this footprint; under the 0096
    upsert key a SAME-entity re-mint would silently merge into the existing
    row). Call wherever fetchDocuments lands rows. Same counter-clamp class
    as the conv-msgs HYDRATE fix, locked-decisions 2026-06-10. */
/* Doc numbers of the Phase-A demo seeds above. A seed only surfaces in the
   Documents list when no real DB row shares its number; a one-click lifecycle
   action on such a seed used to upsert the fabricated counterparty / amount /
   doc-no into the live documents table (Record payment even posted a GL cascade
   against a made-up invoice). The Documents UI uses this set to treat a seed
   with no backing DB row as read-only sample data. Frozen at module load — the
   seeds are static. */
export const SEED_DOC_NUMBERS: ReadonlySet<string> = new Set(
  documentsData.map((d) => d.doc),
);

/** True when a doc number belongs to the static Phase-A demo seeds. Membership
 *  alone does NOT mean "demo-only" — a seed that has been turned into a real DB
 *  row is a live document; the caller ANDs this with "has no backing DB row". */
export function isSeedDocNumber(docNo: string | undefined): boolean {
  return typeof docNo === "string" && SEED_DOC_NUMBERS.has(docNo);
}

export function clampDocSeqCounters(docs: Array<{ doc?: string; subtype?: string }>): void {
  for (const d of docs) {
    if (!d?.doc || !d.subtype) continue;
    const m = d.doc.match(/(\d{3,4})$/);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    if (!seqCounters[d.subtype] || n >= seqCounters[d.subtype]) {
      seqCounters[d.subtype] = n + 1;
    }
  }
}

/** Peek at the persisted draft store (sprks.drafts.v1) to find the
    highest sequence number already used for this subtype across
    user-created drafts AND committed system-emitted docs. Returns 0
    when nothing's persisted. Cheap to call — the store payload is
    small and only read on demand. */
function maxPersistedSeq(subtype: DocSubtype): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = localStorage.getItem("sprks.drafts.v1");
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    const drafts: Array<{ doc?: string; subtype?: string }> = parsed?.drafts
      ?? parsed?.state?.drafts
      ?? [];
    let max = 0;
    for (const d of drafts) {
      if (d.subtype !== subtype || !d.doc) continue;
      const m = d.doc.match(/(\d{3,4})$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > max) max = n;
      }
    }
    return max;
  } catch {
    return 0;
  }
}

/** Generate the next document number for a given subtype.
    Format: {TYPE}{YY}-{SEQ} → PI26-042, SI26-003, CO26-041
    Sequential for all types. 3-digit zero-padded.

    Deconflict on every call against:
      (a) the in-memory `seqCounters` (bumps per-render)
      (b) the persisted draft store (`sprks.drafts.v1`) so a page
          reload doesn't reset the counter and re-mint a duplicate id
          when system-emitted docs (ST from reconciliation, future
          WF from drift write-offs) get materialized again.

    ── Doc number naming conventions (read before adding new seed docs) ──

    SPRKS uses two canonical doc-number shapes. Do not mix.

    1. SHORT  — `{PREFIX}{YY}-{SEQ}`   e.g. SI26-300, CO26-041, ST26-101
       For everything operator-initiated and ad-hoc. This is what
       `nextDocNumber()` mints. Use this for sales invoices, purchase
       invoices, consignments, ad-hoc customer statements, ad-hoc
       write-offs, etc.

    2. LONG   — `{PREFIX}-{ENT}-{YYYY}-{LABEL}`   e.g. ST-BR-2025-ANNUAL,
                                                       ST-OJ-2026-Q1,
                                                       WF-BR-2025-039
       Only for system-emitted period reports (reconciliation runs,
       year-end attestation, period write-offs tied to a recon run).
       The semantic label (Q1 / Q2 / ANNUAL / MAR / etc.) lives in the
       doc number because operators recognize period reports at a glance
       and there are very few per year.

    Hybrids like `ST26-Q1-VOL` or `ST26-MAR-GD` (short YY prefix + period
    suffix) are not allowed — either use SHORT and put the period in the
    `items` / `detail` fields, or use LONG. */
export function nextDocNumber(subtype: DocSubtype): string {
  const inMemory = seqCounters[subtype] ?? 300;
  const persistedMax = maxPersistedSeq(subtype);
  const seq = Math.max(inMemory, persistedMax + 1);
  seqCounters[subtype] = seq + 1;
  const yy = localTodayISO().slice(2, 4); // books year — a doc minted at 00:30 CET on Jan 1 must be the new year
  return `${DOC_PREFIX[subtype]}${yy}-${seq.toString().padStart(3, "0")}`;
}

/** Create a new document with sensible defaults. Returns the mutable doc.
    Accepts optional `lifecycle` + `direction`. Defaults to lifecycle="draft"
    so the caller doesn't forget — callers who want a committed doc pass
    lifecycle="committed" explicitly. */
export function createDocument(params: {
  subtype: DocSubtype;
  entity: DocEntity;
  contact: string;
  contactId?: number;
  items: string;
  amount?: number;
  currency?: DocCurrency;
  vatRate?: number;
  detail?: string;
  lifecycle?: DocLifecycle;
  direction?: DocDirection;
  linkedJobId?: string;
}): Document {
  const dateISO = localTodayISO();
  const [, moIso, dIso] = dateISO.split("-");
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(moIso) - 1];
  const dateStr = `${mon} ${Number(dIso)}`;
  /* Extract the VAT portion of a VAT-inclusive gross, rounded to CENTS — a
     bare Math.round here rounded to whole currency units (EUR 1,000 @ 21%
     stored 174 instead of 173.55). */
  const vatAmt = params.amount && params.vatRate ? Math.round((params.amount * params.vatRate / (1 + params.vatRate)) * 100) / 100 : undefined;
  const lifecycle: DocLifecycle = params.lifecycle ?? "draft";
  const direction: DocDirection = params.direction ?? DOC_DIRECTION_MAP[params.subtype];
  const statusLabel =
    lifecycle === "draft"
      ? "Draft"
      : params.subtype === "SI"
        ? "Sent"
        : params.subtype === "PF"
          ? "Draft"
          : params.subtype === "CO"
            ? "Active"
            : params.subtype === "PI"
              ? "Pending"
              : "Created";

  const doc: Document = {
    doc: nextDocNumber(params.subtype),
    group: DOC_GROUP_MAP[params.subtype],
    subtype: params.subtype,
    entity: params.entity,
    type: DOC_TYPE_LABEL[params.subtype],
    contact: params.contact,
    contactId: params.contactId,
    items: params.items,
    val: params.amount ? formatMoney(params.amount, params.currency ?? "EUR") : "—",
    amountNum: params.amount,
    amountCurrency: params.currency ?? "EUR",
    amountPaid: 0,
    paymentRefs: [],
    col: DOC_DEFAULT_COLOR[params.subtype],
    status: statusLabel,
    date: dateStr,
    dateISO,
    detail: params.detail ?? `Created ${dateStr}. ${DOC_TYPE_LABEL[params.subtype]} for ${params.contact}.`,
    actions: defaultActions(params.subtype),
    vatRate: params.vatRate,
    vatAmount: vatAmt,
    lifecycle,
    direction,
    linkedJobId: params.linkedJobId,
  };
  return doc;
}

export function defaultActions(subtype: DocSubtype): string[] {
  switch (subtype) {
    /* "Void document" is the last action on every committed artifact —
       it reverses the linked accounting entries and marks the doc void
       while keeping it on the books as an audit record. Period-lock
       aware (handled in the void confirm flow). */
    case "SI": return ["View invoice", "Record payment", "Issue credit note", "Download PDF", "Send to client", "Open contact", "Void document"];
    case "PF": return ["Convert to invoice", "Send payment reminder", "Download PDF", "Open contact", "Void document"];
    case "PI": return ["Record payment", "Upload KYC docs", "Download PDF", "Open contact", "Void document"];
    case "CO": return ["Send reminder", "Recall memo", "Extend deadline", "Convert to sale", "Open contact", "Void document"];
    case "CI": return ["Convert to PI", "Return to sender", "Extend decision", "Open contact", "Void document"];
    case "CN": return ["Apply to invoice", "Download PDF", "Open contact", "Void document"];
    /* SN retired 2026-05-06 — folded into CO. */
    case "WO": return ["Print instructions", "Mark complete", "Update status", "Void document"];
    /* CWR retired 2026-05-05 — folded into unified WO. */
    /* INS — when the insurer settles, the residual inventory gap is
       closed by a paired Write-Off. "Settle & draft write-off" chains
       that WF automatically (as a draft the operator commits). */
    case "INS": return ["Settle & draft write-off", "Download PDF", "Open contact", "Void document"];
    default: return ["Download PDF", "Open contact", "Void document"];
  }
}

/* ─── AR/AP Aging (#6) ─── */

export type AgingBucket = {
  label: string;
  min: number;
  max: number;
  count: number;
  total: number;
  docs: Document[];
};

/** Compute AR aging buckets for an entity (or all). */
export function arAging(entity: DocEntity | "all", today: string = localTodayISO()): AgingBucket[] {
  const todayMs = new Date(today).getTime();
  const buckets: AgingBucket[] = [
    { label: "Current", min: 0, max: 30, count: 0, total: 0, docs: [] },
    { label: "30-60d", min: 31, max: 60, count: 0, total: 0, docs: [] },
    { label: "60-90d", min: 61, max: 90, count: 0, total: 0, docs: [] },
    { label: "90+", min: 91, max: Infinity, count: 0, total: 0, docs: [] },
  ];
  const arDocs = documentsData.filter((d) =>
    (entity === "all" || d.entity === entity) &&
    (d.subtype === "SI" || d.subtype === "PF" || d.subtype === "CO") &&
    d.status !== "Paid" && d.status !== "Completed" && d.status !== "Delivered" &&
    d.amountNum != null && d.dateISO
  );
  for (const d of arDocs) {
    const ageMs = todayMs - new Date(d.dateISO!).getTime();
    const ageDays = Math.floor(ageMs / 86400000);
    const openAmount = (d.amountNum ?? 0) - (d.amountPaid ?? 0);
    if (openAmount <= 0) continue;
    const bucket = buckets.find((b) => ageDays >= b.min && ageDays <= b.max) ?? buckets[3];
    bucket.count++;
    bucket.total += openAmount;
    bucket.docs.push(d);
  }
  return buckets;
}

/** Compute AP aging for an entity. */
export function apAging(entity: DocEntity | "all", today: string = localTodayISO()): AgingBucket[] {
  const todayMs = new Date(today).getTime();
  const buckets: AgingBucket[] = [
    { label: "Current", min: 0, max: 30, count: 0, total: 0, docs: [] },
    { label: "30-60d", min: 31, max: 60, count: 0, total: 0, docs: [] },
    { label: "60-90d", min: 61, max: 90, count: 0, total: 0, docs: [] },
    { label: "90+", min: 91, max: Infinity, count: 0, total: 0, docs: [] },
  ];
  const apDocs = documentsData.filter((d) =>
    (entity === "all" || d.entity === entity) &&
    (d.subtype === "PI" || d.subtype === "PS") &&
    d.status !== "Paid" && d.status !== "Completed" &&
    d.amountNum != null && d.dateISO
  );
  for (const d of apDocs) {
    const ageMs = todayMs - new Date(d.dateISO!).getTime();
    const ageDays = Math.floor(ageMs / 86400000);
    const openAmount = (d.amountNum ?? 0) - (d.amountPaid ?? 0);
    if (openAmount <= 0) continue;
    const bucket = buckets.find((b) => ageDays >= b.min && ageDays <= b.max) ?? buckets[3];
    bucket.count++;
    bucket.total += openAmount;
    bucket.docs.push(d);
  }
  return buckets;
}

/** Total open AR for an entity. */
export function totalOpenAR(entity: DocEntity | "all"): number {
  return arAging(entity).reduce((s, b) => s + b.total, 0);
}

/** Total open AP for an entity. */
export function totalOpenAP(entity: DocEntity | "all"): number {
  return apAging(entity).reduce((s, b) => s + b.total, 0);
}

/** Total overdue AR (>30 days). */
export function totalOverdueAR(entity: DocEntity | "all"): number {
  return arAging(entity).filter((b) => b.min > 30).reduce((s, b) => s + b.total, 0);
}

/* ─── Memo Lifecycle (#7) ─── */

export type MemoStatus = "active" | "extended" | "recalled" | "converted" | "returned" | "overdue";

/** Get the memo lifecycle status for a CO document. */
export function memoLifecycle(doc: Document): {
  status: MemoStatus;
  ageDays: number;
  dueDate: string;
  daysOverdue: number;
  extensionsUsed: number;
} | null {
  if (doc.subtype !== "CO" || !doc.dateISO) return null;
  const MEMO_TERM_DAYS = 10;
  const MAX_EXTENSIONS = 2;
  const todayMs = Date.now();
  const dateMs = new Date(doc.dateISO).getTime();
  const ageDays = localDaysBetween(dateMs, todayMs);
  const dueMs = dateMs + MEMO_TERM_DAYS * 86400000;
  const dueDate = new Date(dueMs).toISOString().slice(0, 10);

  let status: MemoStatus = "active";
  if (doc.status === "Overdue" || ageDays > MEMO_TERM_DAYS) status = "overdue";
  if (doc.status === "Completed" || doc.status === "Delivered") status = "returned";
  if (doc.status === "Converted") status = "converted";
  if (doc.status === "Extended") status = "extended";
  if (doc.status === "Recalled") status = "recalled";

  return {
    status,
    ageDays,
    dueDate,
    daysOverdue: Math.max(0, ageDays - MEMO_TERM_DAYS),
    extensionsUsed: doc.status === "Extended" ? 1 : 0,
  };
}

/** Get all active/overdue memos for an entity.
    Note: Phase A renamed the spread field from `lifecycle` (which clashed
    with the new Document.lifecycle enum) to `memo` so both can coexist. */
export function activeMemos(entity: DocEntity | "all", docs: Document[] = documentsData): Array<Document & { memo: NonNullable<ReturnType<typeof memoLifecycle>> }> {
  return docs
    .filter((d) => (entity === "all" || d.entity === entity) && d.subtype === "CO" && d.status !== "Completed" && d.status !== "Delivered" && d.status !== "Converted")
    .map((d) => ({ ...d, memo: memoLifecycle(d)! }))
    .filter((d) => d.memo != null)
    .sort((a, b) => b.memo.ageDays - a.memo.ageDays);
}

/** Get all docs with a counterparty-held signed paper that hasn't been
    retrieved/resolved yet. Spans CI / PS / CO across the lifecycle:
    paper may still be out even after the goods are back (per
    documents-section.md § Signed-paper liability — the real-world driver
    is a stone returned years ago whose unreturned signed paper resurfaces
    as a future liability claim). The "will-retrieve" outcome IS still
    outstanding (operator deferred retrieval to next visit). */
export function outstandingSignedPapers(entity: DocEntity | "all", docs: Document[] = documentsData): Array<Document & { ageDays: number }> {
  const todayMs = Date.now();
  return docs
    .filter((d) =>
      (entity === "all" || d.entity === entity) &&
      d.counterpartyHasSignedPaper === true &&
      (d.signedPaperOutcome === undefined || d.signedPaperOutcome === "will-retrieve")
    )
    .map((d) => {
      const dateMs = d.dateISO ? new Date(d.dateISO).getTime() : todayMs;
      const ageDays = Math.max(0, d.dateISO ? localDaysBetween(dateMs, todayMs) : 0);
      return { ...d, ageDays };
    })
    .sort((a, b) => b.ageDays - a.ageDays);
}

/** Get all SI docs that carry a still-active pre-committed buy-back
    clause (offered = true, not yet invoked, and the window from the SI
    date hasn't expired). Used by the Cockpit Buy-back Commitments
    tile to show the future-financial-obligation roll-up across BR /
    OJ / GD. Per buy-back-workflow.md §9.3. */
export function outstandingBuyBackCommitments(entity: DocEntity | "all"): Array<Document & {
  monthsRemaining: number;
  committedValueEur: number;
}> {
  const todayMs = Date.now();
  return documentsData
    .filter((d) =>
      (entity === "all" || d.entity === entity) &&
      d.subtype === "SI" &&
      d.buyBackClause?.offered === true &&
      !d.buyBackClause.invokedAt
    )
    .map((d) => {
      const clause = d.buyBackClause!;
      const dateMs = d.dateISO ? new Date(d.dateISO).getTime() : todayMs;
      const monthsElapsed = (todayMs - dateMs) / (1000 * 60 * 60 * 24 * 30);
      const monthsRemaining = Math.max(0, clause.windowMonths - monthsElapsed);
      const baseValue = d.amountNum ?? 0;
      const baseCurrency = (d.amountCurrency ?? "EUR") as DocCurrency;
      const committedValue = baseValue * (clause.pct / 100);
      // Convert to EUR for the roll-up. We don't import accounting here to
      // avoid a circular dep — caller (Cockpit) does the FX conversion.
      const committedValueEur = baseCurrency === "USD" ? committedValue * 0.92 : committedValue;
      return { ...d, monthsRemaining, committedValueEur };
    })
    .filter((d) => d.monthsRemaining > 0)
    .sort((a, b) => a.monthsRemaining - b.monthsRemaining);
}

/* ─── Credit Limit (#10) — live, non-blocking warning ─────────────────
   The old `creditCheck` here was DEAD (zero callers) and doubly wrong: it
   read exposure from the static `documentsData` seed (not live docs) and
   gated creation. Replaced 2026-06-14 with pure, unit-tested helpers that
   power a NON-BLOCKING heads-up at SALE (SI) commit — Ben's call: warn,
   don't block. The contact limit field is `creditLim` (a free-text
   string); `ln` in the original brief was a stone length field, unrelated. */

/** A doc still open for statement purposes: committed (not draft), not
    settled, not voided/converted/cancelled. (Moved here from Documents.tsx
    so the commit-time credit warning and the statement view share one
    definition and can never drift apart.) */
export function isOpenForStatement(d: Document): boolean {
  if (d.lifecycle === "draft") return false;
  const s = d.status ?? "";
  /* "Applied" = a CN fully netted against its invoice (apply-credit) — the
     invoice's amountPaid already absorbed it; listing the CN again would
     double-count the credit. Part-applied CNs stay listed: their line
     outstanding (amount − consumed) is exactly the honest remainder. */
  if (/^void|^converted|^cancelled|^applied/i.test(s)) return false;
  return s !== "Paid" && s !== "Completed" && s !== "Delivered";
}

/** Open memo (CO) — out, not yet returned/recalled/settled. */
export function isOpenMemo(d: Document): boolean {
  return (
    d.subtype === "CO" &&
    isOpenForStatement(d) &&
    !/^returned|^recalled/i.test(d.status ?? "")
  );
}

/** Receivable sign: SI positive, CN negative (netting). */
export function receivableSign(d: Document): 1 | -1 {
  return d.subtype === "CN" ? -1 : 1;
}

/** Parse a free-text credit-limit string to a number, or null when unset.
    Handles currency symbols, thousands commas, and the K/M shorthand the
    contact drawer placeholder invites ("50 K €" → 50000) — same grammar as
    the Cockpit SupplierCreditHealth tile, so every surface that reads a
    limit agrees. Returns null for blank / "—" / non-positive so callers
    treat "no limit set → no warning". Magnitude only: carries no currency
    (the caller compares within one entity's booking currency, never
    converts — no fabricated FX). */
export function parseCreditLimit(s: string | undefined | null): number | null {
  if (!s) return null;
  const str = String(s).trim();
  if (!str || str === "—") return null;
  const m = str.match(/([-\d.,]+)\s*([kKmM])?/);
  if (!m) return null;
  const raw = parseFloat(m[1].replace(/,/g, "")) || 0;
  const mult = m[2] === "K" || m[2] === "k" ? 1000 : m[2] === "M" || m[2] === "m" ? 1_000_000 : 1;
  const n = raw * mult;
  return n > 0 ? n : null;
}

/** Net open receivable (open SI − CN) for one contact within an entity,
    from a doc list. Mirrors Documents' `contactsWithOpenBalance` so the
    warning agrees with the statement view. Entity-scoped on purpose: each
    entity keeps its own books — but movement cards now KEEP each document's
    STATED currency (USD/GBP/AED/EUR) instead of coercing to the book
    currency, so one entity can hold open docs in several currencies at once.
    We therefore return a per-currency breakdown (`byCurrency`) and NEVER sum
    raw magnitudes across currencies. `total`/`currency` are kept for the
    single-currency callers (the statement drift check) and report the
    entity's BOOKING-currency leg only; any caller that must account for
    foreign-currency legs (the credit warning) reads `byCurrency` and converts
    each leg at its own rate. */
export function openReceivableForContact(
  docs: Document[],
  contactName: string,
  entity: DocEntity,
): {
  byCurrency: { currency: DocCurrency; total: number }[];
  total: number;
  currency: DocCurrency;
} {
  const book = entityBookingCurrency(entity);
  const sums = new Map<DocCurrency, number>();
  for (const d of docs) {
    if (d.contact !== contactName || d.entity !== entity) continue;
    if ((d.subtype !== "SI" && d.subtype !== "CN") || d.amountNum == null) continue;
    if (!isOpenForStatement(d)) continue;
    const open = (d.amountNum ?? 0) - (d.amountPaid ?? 0);
    if (open <= 0) continue;
    const ccy = (d.amountCurrency ?? book) as DocCurrency;
    sums.set(ccy, (sums.get(ccy) ?? 0) + receivableSign(d) * open);
  }
  const byCurrency = [...sums.entries()].map(([currency, total]) => ({ currency, total }));
  return { byCurrency, total: sums.get(book) ?? 0, currency: book };
}

/** Non-blocking credit check for a committing SALE. `exposureBefore` is the
    contact's current net open receivable (excluding the new sale);
    `newAmount` is the new sale's open contribution. Returns whether the
    projected total exceeds the limit and by how much. No limit (null / ≤ 0)
    → never over (graceful + honest). Pure — unit-tested. */
export function evaluateCreditWarning(args: {
  limit: number | null;
  exposureBefore: number;
  newAmount: number;
}): { over: boolean; projected: number; overBy: number } {
  const projected = args.exposureBefore + args.newAmount;
  if (args.limit == null || args.limit <= 0) return { over: false, projected, overBy: 0 };
  const overBy = projected - args.limit;
  return { over: overBy > 0, projected, overBy };
}

/* ─── Statement groups — currency-coherent, per legal entity (#2b) ───
   An "account statement" must never sum across currencies OR legal
   entities. BiggerRocks books USD; OnlyJewels + GDParis book EUR — and
   OJ vs GD are SEPARATE companies even though both are EUR, so a GDParis
   receivable can never net against an OnlyJewels one (no fabricated FX).
   The statement is therefore grouped by (legal entity, currency): each
   group becomes one self-consistent statement page whose header, total,
   detail and lines all agree. The AR open-set (SI + CN) mirrors
   openReceivableForContact EXACTLY, so the printed balance and the
   commit-time credit warning can never drift. PI/PS (what WE owe THEM)
   never enter a customer balance — they surface as an informational
   openAP only. Open memos (CO) are our property out on approval, not a
   debt, so they ride a separate goods-on-memo section, never the
   balance (tST template contract, locked decision #10). */

/** Booking currency for a legal entity (BR → USD; OJ/GD → EUR). Same rule
    as openReceivableForContact's inline check, centralised so the
    statement, its nil-statement fallback, and any future caller cannot
    disagree on what currency an entity books in. */
export function entityBookingCurrency(entity: DocEntity): DocCurrency {
  // Single source of truth: read the entity's own booking currency (BR → USD;
  // OJ/GD → EUR) from entityProfiles, so this can never drift from the
  // letterhead + figures the PDF templates render off that same table.
  return entityProfiles[entity].defaultCurrency;
}

export type StatementGroup = {
  entity: DocEntity;
  /** The group's own currency — kept native (EUR/USD/GBP/AED/…), NEVER
      converted or relabelled. One group = one (entity, currency) bucket. */
  currency: DocCurrency;
  /** Net open receivable (SI − CN outstanding) — this entity+currency only. */
  openAR: number;
  /** Open payable (PI/PS outstanding) — INFORMATIONAL only. Never part of
      the customer balance or the printed lines; a contact can be both a
      customer and a supplier. */
  openAP: number;
  /** Open SI aged > 30 days, outstanding — this group only. */
  overdueAR: number;
  /** Count of open SI aged > 30 days — the overdue-doc count, accumulated
      in lock-step with overdueAR so the dash glance badge can report how
      many invoices are past due without re-deriving the age filter. */
  overdueDocCount: number;
  /** Open SI + CN (CN carries negative) — the statement's OPEN ITEMS lines. */
  arDocs: Document[];
  /** Open consignments/memos (CO) — goods-on-memo section, NOT the balance. */
  memoDocs: Document[];
  /** = arDocs.length — the open-item count printed in the detail line. */
  openDocCount: number;
};

const STATEMENT_ENTITY_ORDER: Record<DocEntity, number> = { br: 0, oj: 1, gd: 2 };
const STATEMENT_OVERDUE_DAYS = 30;

/** Currency-coherent statement figures for a contact, grouped by (legal
    entity, currency). One group → one self-consistent statement page.
    Pure — pass `docs`/`nowMs` in tests; the UI uses the live `documentsData`
    seed (the same source the statement button already reads — the currency
    grouping is what changed, not the data source). Matches the contact's docs
    by id when present, plus any
    untagged legacy doc carrying the exact contact name so a real invoice is
    never silently dropped from the statement. */
export function contactStatementGroups(
  contactName: string,
  contactId?: number,
  docs: Document[] = documentsData,
  nowMs: number = Date.now(),
): StatementGroup[] {
  const mine = docs.filter(
    (d) =>
      d.amountNum != null &&
      (contactId != null
        ? d.contactId === contactId || (d.contactId == null && d.contact === contactName)
        : d.contact === contactName),
  );

  const groups = new Map<string, StatementGroup>();
  const groupFor = (entity: DocEntity, currency: DocCurrency): StatementGroup => {
    const key = `${entity}|${currency}`;
    let g = groups.get(key);
    if (!g) {
      g = { entity, currency, openAR: 0, openAP: 0, overdueAR: 0, overdueDocCount: 0, arDocs: [], memoDocs: [], openDocCount: 0 };
      groups.set(key, g);
    }
    return g;
  };
  /* Keep the doc's own currency verbatim (AED stays AED, GBP stays GBP). The
     entity's book currency is only a last-resort label when a doc states none —
     it is NEVER used to convert or relabel a stated currency. */
  const currencyOf = (d: Document): DocCurrency =>
    (d.amountCurrency ?? entityBookingCurrency(d.entity)) as DocCurrency;

  for (const d of mine) {
    const currency = currencyOf(d);

    if ((d.subtype === "SI" || d.subtype === "CN") && isOpenForStatement(d)) {
      // AR side — what they owe us. Mirror openReceivableForContact: only
      // positive-outstanding docs count, SI adds, CN nets (receivableSign).
      const open = (d.amountNum ?? 0) - (d.amountPaid ?? 0);
      if (open <= 0) continue;
      const g = groupFor(d.entity, currency);
      g.arDocs.push(d);
      g.openAR += receivableSign(d) * open;
      // Overdue = aged unpaid sale invoices only (a credit note isn't "overdue").
      if (d.subtype === "SI" && d.dateISO && nowMs - new Date(d.dateISO).getTime() > STATEMENT_OVERDUE_DAYS * 86400000) {
        g.overdueAR += open;
        g.overdueDocCount += 1;
      }
    } else if (isOpenMemo(d)) {
      // Goods out on approval — separate section, never the balance.
      groupFor(d.entity, currency).memoDocs.push(d);
    } else if ((d.subtype === "PI" || d.subtype === "PS") && isOpenForStatement(d)) {
      // AP side — what we owe them. Informational footnote only.
      const open = (d.amountNum ?? 0) - (d.amountPaid ?? 0);
      if (open > 0) groupFor(d.entity, currency).openAP += open;
    }
  }

  for (const g of groups.values()) g.openDocCount = g.arDocs.length;

  // Only groups with something to state: open AR lines OR goods on memo.
  // A pure-AP group (we owe them, nothing for a customer statement) is dropped.
  return [...groups.values()]
    .filter((g) => g.arDocs.length > 0 || g.memoDocs.length > 0)
    .sort(
      (a, b) =>
        STATEMENT_ENTITY_ORDER[a.entity] - STATEMENT_ENTITY_ORDER[b.entity] ||
        a.currency.localeCompare(b.currency),
    );
}

/* ─── Overdue-by-currency rollup for the contact dash glance badge (#2b) ───
   The contact "Overdue balance" notification must NEVER sum across
   currencies (a USD invoice + a EUR invoice added and stamped EUR was the
   bug — same class just fixed on the Account statement PDF). This rolls the
   currency-coherent statement groups up BY CURRENCY: EUR-from-OnlyJewels +
   EUR-from-GDParis is currency-honest (same money, no fabricated FX), while
   a USD balance stays its own figure and never joins a EUR one. Built ON
   contactStatementGroups so the glance badge can never drift from the
   Account statement or the commit-time credit warning. */
export type OverdueCurrencyTotal = {
  currency: DocCurrency;
  /** Overdue receivable (open SI aged > 30 days), summed across this currency's
      legal entities and CAPPED at what each entity nets owed — so an open
      credit note that puts an entity square or in credit removes it. */
  overdueAR: number;
  /** Count of overdue invoices behind this currency's figure. */
  overdueDocCount: number;
};

/** A contact's overdue receivable rolled up by currency — one entry per
    currency the contact is actually overdue in (>30 days), sorted (EUR
    before USD), empty when nothing is overdue. Each entity's overdue is
    capped at its net open balance, so a credited-down or net-credit account
    never raises a false red alert. Pure — pass `docs`/`nowMs` in tests; the
    UI uses the live `documentsData` seed. */
export function contactOverdueByCurrency(
  contactName: string,
  contactId?: number,
  docs: Document[] = documentsData,
  nowMs: number = Date.now(),
): OverdueCurrencyTotal[] {
  const byCurrency = new Map<DocCurrency, OverdueCurrencyTotal>();
  for (const g of contactStatementGroups(contactName, contactId, docs, nowMs)) {
    // Cap a group's overdue at what it NETS owed. overdueAR sums gross aged sale
    // invoices and never nets an open credit note (a CN lowers openAR but is
    // never itself "overdue"), so a credited account can carry a positive
    // overdueAR while owing nothing — or being in credit — on that entity.
    // A standalone red glance badge must not alarm there. Credit notes net per
    // legal entity, so clamp per group BEFORE rolling up by currency. (The
    // statement still prints the gross overdue line, but in the context of its
    // own net balance; the badge has no such context.)
    const overdue = Math.min(g.overdueAR, Math.max(g.openAR, 0));
    if (overdue < 0.005) continue; // net square / in credit, or sub-cent float residue
    let t = byCurrency.get(g.currency);
    if (!t) {
      t = { currency: g.currency, overdueAR: 0, overdueDocCount: 0 };
      byCurrency.set(g.currency, t);
    }
    t.overdueAR += overdue;
    t.overdueDocCount += g.overdueDocCount;
  }
  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}
