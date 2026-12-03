"use client";

/* ═══ DraftDocumentStore — persistent mutable state for draft documents ═══
   Owns: in-progress draft documents that haven't been committed yet.
   Mirrors the accountingStore pattern (Context + useReducer + localStorage
   + cross-tab BroadcastChannel sync).

   Conceptual model from src/docs/briefs/goods-intake-outtake.md:
     "the draft document IS the cart" — there is no separate cart entity.
     A document with lifecycle="draft" is editable, sits in localStorage,
     locks the items it references via pendingOutOn/lockedByDraft flags,
     and on commit it materializes inventory mutations + journal entries.

   Initialized from src/data/documents.ts seed fixtures on first mount.

   Persists every mutation to localStorage so drafts survive page refresh.
   Cross-tab sync via BroadcastChannel keeps two tabs consistent.

   Usage:
     const { drafts, draftsForEntity, createDraft, addLineItem,
             commitDraft, ... } = useDraftDocuments();

   Phase A: store + mutators only.
   Phase B: inventory mutations on commit — IMPLEMENTED.
   commitDraft() now:
   - Creates new stone records for intake docs (PI/PS/CI)
   - Updates existing stone statuses for outtake docs (SI/PF/CO)
   - Reverses stone statuses for CN docs
   - Clears pendingOutOn/lockedByDraft flags on commit */

import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  documentsData,
  nextDocNumber,
  type Document,
  type DocSubtype,
  type DocEntity,
  type DocLifecycle,
  type DocDirection,
  type DocumentLineItem,
  type LineItemStatus,
  type LineIntakeSource,
  type Shipment,
  type ShipmentStatus,
  DOC_DIRECTION_MAP,
  DOC_GROUP_MAP,
  DOC_TYPE_LABEL,
  STATUS_SIDE_EFFECTS,
  commitMovesParcelStock,
  commitAppliesStatusSideEffects,
  commitConsumesComponentQty,
  defaultActions,
  entityCodeFromCounterparty,
  counterpartyNameForEntity,
  jewelryVatSplit,
} from "@/data/documents";
import { stonesData, isArchivedStatus } from "@/data/stones";
import { parcelsData } from "@/data/parcels";
import { gemsData } from "@/data/gems";
import { gemParcelsData } from "@/data/gem-parcels";
import { jewelsStock } from "@/data/jewels-stock";
import { isJewelIntakeLine, buildJewelIntakeRecord } from "@/logic/documents/jewelIntake";
import {
  intakeLineMintsStone,
  isStoneShapedIntakeLine,
  parseStoneDescriptionHints,
} from "@/logic/documents/stoneIntakeShape";
import { intercoTransferSkipsStockOuttake } from "@/logic/documents/createIntercompanyTransfer";
import { JEWEL_STATUS_BY_SUBTYPE } from "@/data/jewel-sell";
import { applyMountingStockDelta, mountingRestoreApplied, getMountings } from "@/data/mountings";
import { applyFindingStockDelta, findingRestoreApplied, getFindings } from "@/data/findings";
import { pushActivity } from "@/data/activity-log";
import { documentCommitErrors, CONSOLIDATION_LINK_UNVERIFIED } from "@/logic/documentValidation";
import { readOfficialMode } from "@/lib/mode/officialMode";
import {
  isCommittedStatus,
  isVoidStatus,
  lifecycleStamps,
  resolveLifecycle,
} from "@/logic/documents/commitSignal";
import { vatTreatmentUnresolved } from "@/logic/documents/creditNoteVat";
import {
  CHALLENGE_MS,
  LEGACY_SLOT_KEY,
  classifySlots,
  confirmOwed,
  decideAdoption,
  enqueueOwed,
  heldForGuard,
  isSendable,
  isSlotKey,
  markForRecheck,
  mergeAdopted,
  nextBackoffMs,
  overlayOwed,
  owedIsEmpty,
  parseLegacySlot,
  planReplay,
  recheckMissing,
  serializeSlot,
  slotKeyFor,
  sourceSettled,
  stripLinkDecision,
  withdrawOwed,
  type DocumentHead,
  type OwedEntry,
  type SlotScanItem,
} from "@/logic/stores/draftMirrorDurability";
import { fmtAcct, type CurrencyCode } from "@/data/accounting";
import { useAccounting } from "@/logic/stores/accountingStore";
import { labelPrintQueue } from "@/logic/rfid/labelPrintQueue";
import { stampLineCost } from "@/logic/cascade/lineCost";
/* Static import (G12 fix, 2026-07-02): the cascade used to load via a dynamic
   import() fired inside commitDraft — in dev, Turbopack compiled the chunk on
   demand and the import took ~104s (measured PI26-306: commit 06:49:24 →
   cascade enter 06:51:08), during which any reload/navigation silently killed
   the GL posting (how PI26-052 + PI26-304 committed with zero entries). Static
   import compiles it with the store, shrinking the death window to the ~2s of
   actual DB requests. */
import { cascadeDocumentCommit, describeMissingLegs } from "@/logic/cascade/documentCascade";
/* Same G12 class as the cascade: the stone mirrors loaded stonesRepo via
   dynamic import() inside commit — another on-demand dev compile window in
   which a nav/reload silently dropped the minted stones (PI26-308: GL pair
   posted, stone 55551234 never landed). */
import { upsertStone } from "@/lib/supabase/stonesRepo";
/* Same static-import reasoning: the PARCEL half of both mirrors (commit and
   void) now re-reads the row, applies only what the document changed and
   writes conditionally on updated_at, so a sale can no longer restore a
   parcel's pre-close-out carats or resurrect a settled production-card draw.
   See commitParcelMirror.ts for the full why. */
import {
  mirrorParcelRows,
  snapshotParcelBaseline,
} from "@/logic/stores/commitParcelMirror";
import { supabaseConfigured } from "@/lib/supabase/client";
import { markBooksOutOfSync, clearBooksOutOfSync } from "@/logic/cascade/booksSync";
/* Module-level toast bus — the cascade resolves long after commitDraft has
   returned (and this store renders above the ToastProvider), so a partly-posted
   cascade can only reach the operator this way. */
import { emitToast } from "@/ui/Toast";
import {
  markStockOutOfSync,
  stockOutOfSyncMessage,
  type StockOutOfSyncParcel,
  type StockSyncReason,
} from "@/logic/cascade/stockSync";
import {
  bandFingerprint,
  computeOuttake,
  computeRestore,
  restoreStatus,
  findParcelOverdraws,
  type OuttakeParcelShape,
  type ParcelAskLineShape,
  type ParcelOverdraw,
  type ParcelStockShape,
} from "@/logic/utils/parcelOuttake";
import {
  adoptLiveParcelStock,
  beginParcelWrite,
  endParcelWrite,
  liveParcelStock,
  parcelStockForGate,
  parcelStockGateReadiness,
  refreshLiveParcelStock,
  toLiveParcelStock,
} from "@/logic/utils/liveParcelStock";
/* Where a parcel row comes from — the database, with the seed fixture left as
   the demo-only fallback (Ben's ruling, 2026-07-26). */
import {
  createParcelRowRegistry,
  parcelRowsReadable,
  unresolvedParcelMessage,
} from "@/logic/utils/parcelRowRegistry";
import {
  writeParcelOuttake,
  type ParcelOuttakePlan,
} from "@/logic/utils/parcelOuttakeWrite";
import { formatCarat, readLocaleFromStorage } from "@/lib/format";
import { eventDate } from "@/lib/parcelDates";

/* Doc-subtype → post-commit jewel status now lives in the pure kernel
   src/data/jewel-sell.ts (JEWEL_STATUS_BY_SUBTYPE), imported above — single
   source of truth shared with the JewelsStock Sell flow + its commit listener
   so the two can never drift. SN retired 2026-05-06 (uses CO). */

/* ─── Parcel status string by subtype (parcels.ts uses free-text: ACTIVE / ON MEMO / SOLD / etc.) ─── */
function parcelOutStatus(subtype: DocSubtype): string {
  switch (subtype) {
    case "SI": return "SOLD";
    case "PF": return "ON PF";
    case "CO": return "ON MEMO";
    /* SN retired 2026-05-06 — short-term memos use CO. */
    case "CN": return "ACTIVE";
    case "PI":
    case "PS":
    case "CI":
      return "ACTIVE";
    default: return "ACTIVE";
  }
}

/* The overdraw sentence, in the app's own carat format — 2dp, comma decimals
   per the operator's regional setting (the raw values are a float accumulation
   like "12.200000000000001" and a 3dp free the UI shows nowhere else).
   Shared by the commit gate and by the CAS-refused write, so the operator reads
   the same wording whichever side catches the overdraw. */
function overdrawDetail(list: ReadonlyArray<ParcelOverdraw>): string {
  const locale = readLocaleFromStorage();
  const ct = (n: number) => formatCarat(n, { unit: false, decimals: 2, locale });
  return list
    .map((o) =>
      o.subParcelId
        ? `${o.parcelId}${o.subParcelId} — asking ${ct(o.want)} ct across the document, band holds ${ct(o.free)} ct (short ${ct(o.shortfall)} ct)`
        : `${o.parcelId} — asking ${ct(o.want)} ct across the document, only ${ct(o.free)} ct free (short ${ct(o.shortfall)} ct)`,
    )
    .join("; ");
}

/* ─── Void reversal — undo the inventory side-effects a commit applied ───
   Mirror of the commit side-effect block. When a committed document is
   voided (Documents.tsx → confirmVoid), the accounting cascade is reversed by
   the server RPC AND this restores stock — gated on the SAME predicates the
   commit ran under (2026-07-27), so a subtype whose commit moved nothing
   restores nothing:
     • OUTTAKE: singles/gems/jewels return to a sellable state only when this
       subtype's commit flipped them AND the item still carries this doc's
       claim (doc stamp for singles, exact commit-set status for gems/jewels);
       mountings/findings re-credit qty for SI voids only. Diamond parcels
       restore FOR REAL via the database-row registry; gem-parcels stay an
       honest skip counter.
     • INTAKE (PI/PS/CI): remove the single stones the commit created and roll
       back the qty bumps it made (RN/PR made none, so none roll back).
   Without this, a voided sale left its stone marked SOLD forever and a voided
   purchase left phantom stock on the books (deep-audit gap #1, 2026-05-21).

   ── WHAT THE HARDENING PASS CHANGED, AND WHY (2026-07-27) ────────────────
   This used to be a fire-and-forget, all-or-nothing, count-only function whose
   caller cleared nothing and confirmed nothing. Three real failure modes came
   out of that:

   1. ENTITY BLINDNESS. The intake removal loop claimed every stone whose
      fromDoc/intakeDraftId matched this document's NUMBER — and doc numbers
      repeat across BR / OJ / GD. Voiding oj's PI26-300 could delete br's
      stones. The claim is now entity-scoped, ASYMMETRICALLY: a stone stamped
      with a DIFFERENT entity is left alone and counted (foreignSkipped), but a
      stone with NO entity stamp is still claimed. Historical intakes were
      minted without the stamp (fixed at the mint site in this same pass), so
      skipping unstamped stones would trade "sweeps another company's stock"
      for "silently abandons our own" — the worse of the two.

   2. NON-IDEMPOTENT QTY DELTAS. Mounting/finding restores are DELTAS, so a
      second run credited the same quantity again. Each delta now carries a
      once-only marker (`<docNo>#<lineKey>`) written into the record in the same
      store write as the qty, and is checked before it is applied.

   3. A "SUCCESS" THAT PROVED NOTHING. A fresh or unhydrated tab's local stores
      can be EMPTY, so a naive retry finds zero targets, reports success, and
      would clear the recovery flag with the work never done. So every line now
      gets an EXPECTED action from its own shape and an honest outcome, and an
      object that simply is not in this browser's store is 'not-found' — NOT
      success. voidStockPending clears ONLY when every line reads restored or
      already AND every Supabase mirror for those lines resolved.

   The per-line marks (`data.voidStockDone`) live on the DOCUMENT, which is what
   makes a retry correct ACROSS browsers for setter-lines (stone/gem/jewel
   status), while the record-level marker above protects delta-lines within one
   browser.

   HONEST RESIDUAL, stated where it lives: a crash between a delta-line's
   record write and its done-mark, followed by a retry from a DIFFERENT browser
   whose local catalog never saw that record marker, can still double-apply that
   one qty line. Closing that completely needs server-canonical stock reads —
   the deferred full claim/compare-and-set system (plan §3), not this pass. */

/** What the void expected to do to one document line, and what actually
    happened. Anything other than restored/already leaves the document's stock
    claim OPEN — that is the whole point of naming them. */
export type VoidStockLineOutcome =
  | "restored"
  | "already"
  | "parcel-skipped"
  /** An inbound finished-piece line minted a jewel this build cannot remove. */
  | "jewel-skipped"
  /** The object has moved on since the commit — sold, on a document, not free
      stock. Removing it would erase whatever happened next. */
  | "in-custody"
  | "foreign-skipped"
  | "not-found";

export type VoidStockRunResult = {
  /** Objects this run actually moved. */
  reverted: number;
  /** Parcel / gem-parcel lines left untouched by design. */
  parcelSkipped: number;
  /** Lines whose object is stamped with ANOTHER company's entity. */
  foreignSkipped: number;
  /** Lines whose object has moved on since the commit and was left alone. */
  inCustody: number;
  /** Lines whose object is not in this browser's store at all. */
  notFound: number;
  /** lineKey → outcome, for every line that had an expected action. */
  outcomes: Record<string, VoidStockLineOutcome>;
  /** Every expected line reads restored/already and every mirror confirmed. */
  complete: boolean;
  /** voidStockPending was actually turned off on the server row. */
  cleared: boolean;
  /** Short plain reason the claim stayed open (also stamped on the document). */
  error?: string;
  /** Set when the run REFUSED before touching anything — the live parcel rows
      could not be read, so nothing was mutated and nothing is owed yet. */
  refused?: string;
  /** Diamond parcels this run could not read, by id. */
  unresolvedParcels?: string[];
};

export type VoidStockDoc = {
  doc: string;
  uuid?: string;
  subtype: DocSubtype;
  entity?: DocEntity;
  /** For a credit note: the document it reverses. Voiding the CN cancels the
      return, so the goods go back out under THIS document — its subtype says
      which state they return to (see voidStockParentLookup). */
  parentDoc?: string;
  lineItems?: DocumentLineItem[];
  source?: { channel?: string; origin?: string };
  voidStockDone?: Record<string, boolean>;
  voidStockPending?: boolean;
  voidStockLastError?: string;
};

/** Asked by the void flow BEFORE anything irreversible happens — before the GL
    reversal fires and before the document flips to Void. Two honest "not yet"
    answers (review 2026-07-27):

    1. The document still carries a stock warning: its commit's carats never
       moved, so "restoring" them on void would credit goods that never left.
       Resolve the warning first (Retry stock), then void.
    2. A parcel restore is due but the live rows can't be read right now —
       voiding would flip the paper while the goods silently stay out. */
export function voidStockPreflight(doc: {
  subtype: DocSubtype;
  lineItems?: DocumentLineItem[];
  source?: { channel?: string; origin?: string };
  stockOutOfSync?: { parcels?: Array<{ parcelId: string }> } | null;
}): { ok: true } | { ok: false; reason: string } {
  const flagged = doc.stockOutOfSync?.parcels ?? [];
  if (flagged.length > 0) {
    return {
      ok: false,
      reason: `this document's stock write never landed (${flagged
        .map((p) => p.parcelId)
        .join(", ")}). Retry the stock first — voiding now would put back carats that never left.`,
    };
  }
  const direction = DOC_DIRECTION_MAP[doc.subtype];
  const quoteOnly =
    doc.subtype === "PF" ||
    doc.subtype === "BQ" ||
    intercoTransferSkipsStockOuttake(doc.source);
  const restoreRelevant = (doc.lineItems ?? []).some(
    (li) => li.parcelId && (doc.subtype === "CN" ? li.reversed : !li.reversed),
  );
  if (
    direction !== "in" &&
    !quoteOnly &&
    restoreRelevant &&
    (doc.subtype === "CN" || commitMovesParcelStock(doc.subtype)) &&
    !parcelRowsReadable(supabaseConfigured())
  ) {
    void refreshLiveParcelStock({ maxAgeMs: 0 });
    return {
      ok: false,
      reason:
        "the live parcel stock can't be read right now, so the carats this document moved can't be put back. Try again in a moment.",
    };
  }
  return { ok: true };
}

/** Is this document VOIDED — and therefore frozen against the ordinary save?
 *
 *  The server refuses it, correctly: documents_void_guard's insert branch
 *  rejects an upsert of a reversed document ("cannot be born already reversed
 *  outside a reversal RPC"), because the only writable thing left on a voided
 *  document is its voidStock* claim keys, and those go through the dedicated
 *  uuid patch. But the CLIENT kept queueing them anyway, so every voided
 *  document in the store fired an upsert, took a 400, and went back on the
 *  retry ladder — forever, once per document per session, burying the console
 *  and spending a request a minute on a write that can never be allowed.
 *  Caught by the post-land browser smoke, from the console.
 *
 *  Reads BOTH state fields, matching the void engine's own vocabulary: the
 *  status column holds 'reversed', the UI label holds 'Void'/'Voided', and a
 *  document that has been through the void carries one or the other depending
 *  on which side of the mapper it came from. */
export function isVoidedFrozenDoc(d: {
  status?: unknown;
  lifecycle?: unknown;
  uiStatus?: unknown;
}): boolean {
  const values = [d.status, d.lifecycle, d.uiStatus];
  return values.some(
    (v) => typeof v === "string" && ["void", "voided", "reversed"].includes(v.trim().toLowerCase()),
  );
}

/** Worse outcomes win when one line names more than one object. */
const VOID_OUTCOME_RANK: Record<VoidStockLineOutcome, number> = {
  already: 0,
  restored: 1,
  "parcel-skipped": 2,
  "jewel-skipped": 3,
  "foreign-skipped": 4,
  "in-custody": 5,
  "not-found": 6,
};

/** Documents currently mid-restore, keyed `<entity>:<docNo>`. A second press
    (or a Retry click landing on top of the first void) must no-op, never run
    the engine twice — but ONLY for the same document in the same company: doc
    numbers repeat across BR / OJ / GD, and a number-only key would have let
    one company's void silently no-op another company's namesake. */
const voidStockRunning = new Set<string>();

const voidStockRunKey = (doc: { doc: string; entity?: DocEntity }) =>
  `${doc.entity ?? ""}:${doc.doc}`;

/** How the engine tells the draft store what the claim now says.
 *
 *  The store is React context, so the engine — a plain module function called
 *  from two different places (the void confirm and the banner's Retry) — has no
 *  hook to reach it. Registering the updater here gives BOTH callers the same
 *  sync for free, which is the point: the retry path used to skip it, so a
 *  successful retry cleared the claim everywhere except the store, and the
 *  store's next mirror pass wrote its stale `voidStockPending: true` blob back
 *  over the cleared one and the banner came back from the dead. Null when no
 *  provider is mounted (tests, server) — the engine simply skips it. */
let voidStockStoreSync:
  | ((docNo: string, entity: DocEntity | undefined, patch: Record<string, unknown>) => void)
  | null = null;

export function __setVoidStockStoreSync(
  fn:
    | ((docNo: string, entity: DocEntity | undefined, patch: Record<string, unknown>) => void)
    | null,
): void {
  voidStockStoreSync = fn;
}

/** What a credit note reverses: the parent's kind, and whether it still
    stands. All three answers matter — a sale that has itself been voided, or
    one that never posted, cannot hold the goods back out.
    `posted` undefined means UNKNOWN (the number told us the kind and nothing
    else), which is treated as the locked fallback: eligible. */
type VoidCnParent = { subtype: DocSubtype; voided?: boolean; posted?: boolean };

/** The parent question has three answers, not two. "Could not read it" is not
    "it is not there": the first leaves the parent's liveness UNKNOWN and the
    goods must not be placed under a document that may be dead. */
type VoidCnParentResolution =
  | { kind: "resolved"; parent: VoidCnParent }
  | { kind: "unknown" }
  | { kind: "none" };

/** How the engine asks the STORE what kind of document a credit note reverses.
 *
 *  Voiding a CN cancels the return: the goods go back out to the customer
 *  under the document the CN reversed, so the engine has to know what state
 *  that document left them in (a sale leaves a stone SLD-AP + sold; a memo
 *  leaves it HLD-CO). The drafts live in React context and this engine is a
 *  plain module function, so the provider registers a lookup here — exactly
 *  the same shape, and for exactly the same reason, as voidStockStoreSync
 *  above.
 *
 *  This is only the SECOND rung of resolveCnParent below: the board it reads
 *  is the working set (drafts plus 30 days of committed documents, voided
 *  ones excluded), so an older or already-voided parent is invisible to it.
 *  Null when no provider is mounted (tests, server).
 *
 *  ENTITY-SCOPED. Doc numbers repeat across BR / OJ / GD, and a credit note
 *  shares its parent's book, so a number-only search could answer with
 *  ANOTHER company's namesake — and that namesake's voided/posted state would
 *  then decide whether our goods go back out. */
let voidStockParentLookup:
  | ((docNo: string, entity: DocEntity | undefined) => VoidCnParent | undefined)
  | null = null;

export function __setVoidStockParentLookup(
  fn: ((docNo: string, entity: DocEntity | undefined) => VoidCnParent | undefined) | null,
): void {
  voidStockParentLookup = fn;
}

/** The subtype a document NUMBER declares. Doc numbers are subtype-prefixed
    ("CO26-0142" is a memo), which is worth more than a blind default: it is
    the difference between putting a memo'd stone back on memo and marking it
    SOLD. Validated against the direction map so a hand-typed or foreign
    number falls through rather than inventing a subtype. */
function subtypeFromDocNo(docNo: string): DocSubtype | undefined {
  const match = /^([A-Za-z]+)/.exec(docNo.trim());
  if (!match) return undefined;
  const guess = match[1].toUpperCase();
  return guess in DOC_DIRECTION_MAP ? (guess as DocSubtype) : undefined;
}

/** RESOLVE THE PARENT of a credit note being voided, best source first.
 *
 *  Every rung answers the same three questions — what kind, is it voided, did
 *  it ever post — and each is weaker than the one above it:
 *    1. the DATABASE, read by number + book, INCLUDING voided rows. The only
 *       source that can see a parent older than the working set or already
 *       reversed.
 *    2. this browser's board (the provider lookup), scoped to the same book.
 *       No database: the drafts in hand still answer for a recent parent.
 *    3. the document NUMBER's own prefix. Says nothing about voided or
 *       posted, but says the kind — and the kind is what decides the state to
 *       return to. Unknown liveness here is the LOCKED fallback: a number is
 *       all a hand-built credit note ever carries.
 *    4. nothing: the caller treats it as a sale, which is what a credit note
 *       reverses in practice.
 *
 *  A READ THAT THROWS IS NOT A MISS. Falling through to the number's prefix
 *  would turn a failed read into "this parent is live and posted" and let the
 *  goods be stamped under a possibly-dead document, with the claim clearing
 *  behind it. A throw answers UNKNOWN, and the caller keeps those lines
 *  claimable so a later run can ask again. A clean miss — the row is genuinely
 *  not there — keeps falling down the ladder as designed. */
async function resolveCnParent(
  docNo: string,
  entity: DocEntity | undefined,
): Promise<VoidCnParentResolution> {
  const wanted = docNo.trim();
  if (!wanted) return { kind: "none" };
  if (typeof window !== "undefined" && supabaseConfigured()) {
    try {
      const { fetchDocumentKindByNumber } = await import("@/lib/supabase/documentsRepo");
      const row = await fetchDocumentKindByNumber(wanted, entity);
      if (row) {
        const subtype = row.subtype.trim().toUpperCase();
        if (subtype in DOC_DIRECTION_MAP) {
          return {
            kind: "resolved",
            parent: {
              subtype: subtype as DocSubtype,
              voided: isVoidStatus(row.status),
              posted: isCommittedStatus(row.status),
            },
          };
        }
        /* THE ROW WAS READ, AND IT SAID SOMETHING WE DO NOT SPEAK (ship gate
           2026-07-27). Retired kinds still sit in this table (SN, CWR), so a
           parent can answer with a subtype no direction map covers. Falling
           through to the guess ladder threw away what the row DID tell us —
           including `voided` — and the ladder's default is a live SI, which is
           exactly the "assemble a half-known parent" this function exists to
           refuse. A voided parent would have had goods stamped out under it.
           A row we cannot read the KIND of is unknown, not eligible. */
        return { kind: "unknown" };
      }
    } catch (err) {
      console.warn("[reverseDocumentStockEffects] parent lookup failed:", err);
      return { kind: "unknown" };
    }
  }
  /* The board rung is wrapped for the same reason the database one is: a
     lookup that throws has told us nothing, and treating nothing as "live and
     posted" is precisely the mistake. (It also used to take the whole void
     down with it.) */
  let fromBoard: VoidCnParent | undefined;
  try {
    fromBoard = voidStockParentLookup?.(wanted, entity);
  } catch (err) {
    console.warn("[reverseDocumentStockEffects] parent board lookup failed:", err);
    return { kind: "unknown" };
  }
  if (fromBoard) return { kind: "resolved", parent: fromBoard };
  const fromNumber = subtypeFromDocNo(wanted);
  if (fromNumber) return { kind: "resolved", parent: { subtype: fromNumber, voided: false } };
  return { kind: "none" };
}

/** Can the goods be stood back OUT under this parent?
 *
 *  Five ways they cannot, and all of them used to end in a silent write:
 *    • the parent has itself been voided (or was cancelled / written off) —
 *      nothing stands behind it, and stamping the stone under it would strand
 *      it sold with no live document left to release it;
 *    • it never POSTED. The checks below ask what this subtype WOULD do on
 *      commit, not whether this row ever committed: a credit note naming a
 *      still-draft invoice would otherwise mark the goods sold under a
 *      document that never moved them. Unknown (the number was all we had)
 *      stays eligible — that is the locked fallback;
 *    • its commit ran no side-effect pass at all (a quote, a write-off);
 *    • it is an intake — its goods came IN;
 *    • its post-commit state is IN STOCK anyway (a purchase, a finished work
 *      order, another credit note). Re-writing the state the item is already
 *      in moved nothing, yet counted as an item restored and told the
 *      operator stock had come back.
 *  What survives is exactly the two documents that take goods out: a sale and
 *  a memo. So an applied unwind ALWAYS has a real side-effect entry to copy —
 *  no split default, no half-known state. */
function cnParentHoldsGoodsOut(parent: VoidCnParent): boolean {
  if (parent.voided) return false;
  if (parent.posted === false) return false;
  if (!commitAppliesStatusSideEffects(parent.subtype)) return false;
  if (DOC_DIRECTION_MAP[parent.subtype] !== "out") return false;
  if (parent.subtype === "CN") return false;
  return STATUS_SIDE_EFFECTS[parent.subtype]?.sc !== "AVL-INS";
}

/** The doc-level pseudo-line covering intake stones this document minted that
    no line claims by `mintedStoneId` (every intake before that marker existed). */
const VOID_UNLINKED_STONES_KEY = "stones";

/** The per-line identity for done-marks and once-only stock markers.
 *
 *  Carries the ARRAY INDEX as well as lineNo, because lineNo is not reliably
 *  unique: removeLineItem filters without renumbering and several creation
 *  paths stamp their own numbers, so two lines can both read lineNo 1 — and a
 *  number-only key collapsed them into ONE marker, so the second line's stock
 *  delta was skipped as "already restored" and its quantity never came back.
 *  The array order is what gets persisted in the document, so the index is
 *  stable for a given document. */
function voidLineKey(line: DocumentLineItem, index: number): string {
  return `L${typeof line.lineNo === "number" ? line.lineNo : index + 1}i${index}`;
}

/** The pre-2026-07-27 key, still read (never written) so a document already
    carrying done-marks in the old format is not made to redo settled work. */
function voidLineKeyLegacy(line: DocumentLineItem, index: number): string {
  return `L${typeof line.lineNo === "number" ? line.lineNo : index + 1}`;
}

/** Has this stone MOVED ON since the intake committed?
 *
 *  The server-side custody preflight in the void RPC reads stones.status via
 *  the real intake_doc_id foreign key — and client-minted stones do not carry
 *  that column at all (verified live: none of the recent client-minted rows
 *  have it; stonesRepo maps no such field). So for exactly the stones this
 *  branch removes, the server's custody check is blind, and the only place the
 *  question can be asked is here.
 *
 *  Free stock is `AVL-INS` with nothing claiming it. Anything else — sold, sat
 *  on a document, archived, consumed into a jewel — means something HAPPENED
 *  after the purchase, and deleting the stone would erase that too. Refuse and
 *  count it; a human decides.
 *
 *  Real fix, deferred: stamp intake_doc_id at mint + mirror time so the RPC's
 *  own preflight can see these stones. It needs the document uuid resolved at
 *  mint, which the mint path does not have today. Recorded in the HANDOFF. */
function stoneHasMovedOn(stone: Record<string, unknown>): boolean {
  if (stone.sld === true) return true;
  const onDoc = typeof stone.doc === "string" ? stone.doc.trim() : "";
  if (onDoc !== "") return true;
  if (typeof stone.pendingOutOn === "string" && stone.pendingOutOn.trim() !== "") return true;
  const state = (
    typeof stone.sc === "string" ? stone.sc : typeof stone.status === "string" ? stone.status : ""
  )
    .trim()
    .toUpperCase();
  /* Empty state = an older row that never carried one; treat as free rather
     than block every legacy intake void on a missing field. */
  if (state === "") return false;
  return state !== "AVL-INS";
}

/** Is this stone ours to remove?
    Unstamped ⇒ YES. See failure mode 1 above — the asymmetry IS the design. */
function stoneBelongsToDoc(
  stone: Record<string, unknown>,
  entity: DocEntity | undefined,
): boolean {
  const stamped =
    typeof stone.entity === "string" ? stone.entity.trim().toLowerCase() : "";
  if (!stamped) return true;
  if (!entity) return true;
  return stamped === String(entity).trim().toLowerCase();
}

export async function reverseDocumentStockEffects(
  doc: VoidStockDoc,
): Promise<VoidStockRunResult> {
  const runKey = voidStockRunKey(doc);
  if (voidStockRunning.has(runKey)) {
    return {
      reverted: 0,
      parcelSkipped: 0,
      foreignSkipped: 0,
      inCustody: 0,
      notFound: 0,
      outcomes: {},
      complete: false,
      cleared: false,
      error: "a stock restore for this document is already running",
    };
  }
  voidStockRunning.add(runKey);
  try {
    return await runVoidStockRestore(doc);
  } finally {
    voidStockRunning.delete(runKey);
  }
}

/** Re-run the stock restore for a document the server has ALREADY reversed.
    Deliberately does not touch the void RPC — the GL half is done and frozen;
    only this best-effort stock tail can still be owed. Wired to the "Retry
    stock restore" button on the voided-document banner. */
export async function retryVoidStockRestore(
  doc: VoidStockDoc,
): Promise<VoidStockRunResult> {
  return reverseDocumentStockEffects(doc);
}

async function runVoidStockRestore(doc: VoidStockDoc): Promise<VoidStockRunResult> {
  const direction = DOC_DIRECTION_MAP[doc.subtype];
  /* Voiding a credit note runs the whole engine BACKWARDS — it cancels a
     return, so its items leave stock instead of coming back. Read once here
     because the wording of everything this run reports depends on it. */
  const isCreditNoteVoid = doc.subtype === "CN";
  const isIntake = direction === "in";
  /* PF (pro forma) and BQ (buy quote) are non-binding quotes — commit skips
     ALL inventory side-effects for them (see commitDraft's `quoteOnly` guard),
     so line.tookCt is never stamped. Voiding one must therefore NOT restore
     stock: computeRestore would fall back to the QUOTED caratWeight and ADD
     carats the parcel never lost (phantom inventory). Symmetric with commit:
     quote-only void releases the reservation flags but moves no stock — and,
     since it has no stock expectation at all, its lines are VACUOUS here: they
     claim nothing, so the document's stock claim clears immediately. That is
     the designed millisecond-lived chip for a paperwork void. */
  const quoteOnly =
    doc.subtype === "PF" ||
    doc.subtype === "BQ" ||
    intercoTransferSkipsStockOuttake(doc.source);
  /* THE COMMIT'S OWN GATE, MIRRORED for every remaining item kind (the parcel
     half proved this 2026-07-27). commitDraft applies the item side-effect
     pass only inside its STATUS_SIDE_EFFECTS guard — WF / INS / DN / ST / VR /
     SS (and RN / PR on the intake side) flipped NOTHING and bumped NOTHING at
     commit, so their void must not "restore": the old unconditional paths
     un-sold singles a real sale owned, pushed gems/jewels back to sellable out
     of thin air, credited component qty no commit ever debited, and rolled
     back intake bumps that never happened. */
  const commitAppliedSideEffects =
    !quoteOnly && commitAppliesStatusSideEffects(doc.subtype);
  const lines = doc.lineItems ?? [];
  const alreadyDone = doc.voidStockDone ?? {};

  const touchedParcels: Array<Record<string, unknown>> = [];
  const touchedGemParcels: Array<Record<string, unknown>> = [];
  /* PRE-MUTATION snapshot per parcel id — the baseline the Supabase mirror
     diffs against, so the void writes ONLY the carats it restored instead of
     the store's whole (possibly stale) row. Symmetric with commitDraft. */
  const parcelBaselines = new Map<string, Record<string, unknown>>();
  let reverted = 0;
  /* Parcel-kind stock is SKIPPED here, deliberately (Ben's ruling,
     2026-07-26): parcelsData/gemParcelsData resolve by a static seed-array id
     ("DS23-C7FL"-style), a known-broken mechanism disjoint from the real
     database rows (uuid-keyed) — a separate session is repointing it, not
     landed yet. The void's stock-reversal tail must not lean on a guard that
     only governs test data, so parcel/gem-parcel lines are counted and left
     untouched rather than credited back through that mechanism. A skipped line
     keeps the document's stock claim OPEN, so the banner tells the operator to
     check it by hand instead of the claim quietly clearing itself. */
  let parcelSkipped = 0;
  let foreignSkipped = 0;
  let inCustody = 0;
  let notFound = 0;
  /* Plain-language reasons a line could not settle, surfaced to the operator
     instead of a bare count. */
  const shortfalls: string[] = [];

  const outcomes: Record<string, VoidStockLineOutcome> = {};
  /* Per line: the Supabase writes that must ALL resolve before that line may
     be marked done. Replaces the old whole-function fire-and-forget block —
     a mirror that threw used to disappear into a swallowed catch. */
  const mirrorTasks = new Map<string, Array<() => Promise<void>>>();

  const note = (key: string, outcome: VoidStockLineOutcome) => {
    const prev = outcomes[key];
    if (!prev || VOID_OUTCOME_RANK[outcome] > VOID_OUTCOME_RANK[prev]) {
      outcomes[key] = outcome;
    }
  };
  const addMirror = (key: string, task: () => Promise<void>) => {
    const list = mirrorTasks.get(key);
    if (list) list.push(task);
    else mirrorTasks.set(key, [task]);
  };

  const removeStoneById = (id: string): boolean => {
    for (let i = stonesData.length - 1; i >= 0; i--) {
      if ((stonesData[i] as unknown as Record<string, unknown>).id === id) {
        stonesData.splice(i, 1);
        return true;
      }
    }
    return false;
  };

  /* Counted-inventory (mounting / finding) qty restore, once-only per line.
     The marker is the document line's own identity, so the same line can never
     move the same record's quantity twice — checked here so the outcome can be
     reported honestly as 'already', and refused again inside adjustCatalogStock
     so a caller that forgot to ask still cannot double-apply. */
  const applyQtyDelta = (
    key: string,
    legacyKey: string,
    kind: "mounting" | "finding",
    id: string,
    delta: number,
  ) => {
    /* ENTITY-SCOPED (2026-07-27). Doc numbers repeat across BR / OJ / GD and
       the catalog store is one shared, company-agnostic localStorage blob, so
       a number-only marker let oj's SI26-300 line 1 claim br's SI26-300 line 1
       as already-restored — the namesake's quantity then never came back and
       its claim cleared anyway. Every NEW write is entity-prefixed; the legacy
       unprefixed key is still accepted on READ so a restore recorded before
       this change is not re-applied a second time. */
    const marker = `${doc.entity ?? ""}:${doc.doc}#${key}`;
    const legacyMarkers = [`${doc.doc}#${key}`, `${doc.entity ?? ""}:${doc.doc}#${legacyKey}`, `${doc.doc}#${legacyKey}`];
    const isApplied = (m: string) =>
      kind === "mounting" ? mountingRestoreApplied(id, m) : findingRestoreApplied(id, m);
    if (isApplied(marker) || legacyMarkers.some(isApplied)) {
      /* Already applied HERE — but the Supabase side may never have heard: the
         store write and the mirror are separate steps, and a first run whose
         mirror failed leaves exactly this state. Skipping the mirror on the
         strength of the local marker is how a retry could mark the line done
         and auto-clear the claim with the server still holding the old
         quantity. So re-enqueue the mirror; the upsert is a whole-row write
         and idempotent, and the line cannot settle until it resolves. */
      note(key, "already");
      const current = (kind === "mounting" ? getMountings() : getFindings()).find(
        (r) => r.id === id,
      ) as unknown as Record<string, unknown> | undefined;
      if (current) {
        const row = { ...current, kind };
        addMirror(key, async () => {
          await upsertStone(row);
        });
      }
      return;
    }
    const rec =
      kind === "mounting"
        ? applyMountingStockDelta(id, delta, undefined, marker)
        : applyFindingStockDelta(id, delta, undefined, marker);
    if (!rec) {
      /* Unknown / catalog-deleted id, or the persist was dropped (quota,
         private mode). Either way the quantity did NOT move. */
      notFound++;
      note(key, "not-found");
      return;
    }
    const clampedRec = rec as unknown as {
      voidRestoreClamped?: boolean;
      voidRestoreShortfall?: number;
      qty?: number;
    };
    if (clampedRec.voidRestoreClamped) {
      /* The whole delta did not fit (a −5 against a stock of 4), so the
         kernel wrote NOTHING — all-or-nothing, because a half-applied delta
         that stays repeatable is double-applied by the next retry. No
         once-only mark, the claim stays open, and the operator is told what
         is actually in stock instead of a count that silently moved. */
      notFound++;
      note(key, "not-found");
      shortfalls.push(
        `${kind} ${id} needs ${Math.abs(delta)} back out but holds ${clampedRec.qty ?? 0} — nothing moved`,
      );
      return;
    }
    reverted++;
    note(key, "restored");
    const row = { ...(rec as unknown as Record<string, unknown>), kind };
    addMirror(key, async () => {
      await upsertStone(row);
    });
  };

  const baselineParcel = (p: Record<string, unknown>) => {
    const pid = typeof p.id === "string" ? p.id : "";
    if (pid && !parcelBaselines.has(pid)) {
      parcelBaselines.set(pid, snapshotParcelBaseline(p));
    }
  };
  /* THE DATABASE IS THE TRUTH FOR PARCELS (Ben, 2026-07-26). This void's own
     registry — its own clones of the live rows — so a sale or a credit note
     running in the same tab cannot be mutating the same objects underneath it.
     See parcelRowRegistry for why one shared map was the wrong shape. */
  const parcelRows = createParcelRowRegistry({
    configured: supabaseConfigured(),
    seedRows: parcelsData as unknown as ReadonlyArray<Record<string, unknown>>,
  });
  /* Diamond parcels this void could not READ — deleted since the sale, or on
     the other book. Named, not merely counted, because the operator has to go
     look at that exact parcel. */
  const unresolvedParcels: string[] = [];
  /* Replayable restore plans, one per parcel this void puts carats back into —
     so a failed mirror write gets the SAME durable marker + red chip + Retry a
     failed credit-note restore does, instead of a toast that dies on reload. */
  const voidRestores = new Map<
    string,
    { asks: StockOutOfSyncParcel["asks"]; opKey: string; event?: Record<string, unknown> }
  >();
  /* Which document lines touched which parcel — the parcel mirror writes the
     whole set in one call and reports per PARCEL, while this engine settles
     per LINE, so a failed parcel write has to find its way back to the lines
     that asked for it. */
  const parcelLineKeys = new Map<string, string[]>();

  /* CAN WE SEE PARCELS AT ALL? Asked BEFORE any line is resolved, exactly like
     the commit gate. On a cold or unreadable snapshot every resolve below
     answers "no row", and the void would then skip each parcel SILENTLY — the
     document flips to Void while the goods it sold never come back to stock.
     Refusing the whole run is the honest answer; the operator tries again in a
     moment. Nothing has been mutated at this point, so there is nothing to
     undo — and the document's stock claim is left exactly as it was. */
  const restoreRelevant = lines.some(
    (li) => li.parcelId && (doc.subtype === "CN" ? li.reversed : !li.reversed),
  );
  if (
    !isIntake &&
    !quoteOnly &&
    restoreRelevant &&
    (doc.subtype === "CN" || commitMovesParcelStock(doc.subtype)) &&
    !parcelRowsReadable(supabaseConfigured())
  ) {
    void refreshLiveParcelStock({ maxAgeMs: 0 });
    const refused =
      "The live parcel stock can't be read right now, so the carats this document moved can't be put back — try the void again in a moment.";
    doc.voidStockPending = true;
    doc.voidStockLastError = refused;
    voidStockStoreSync?.(doc.doc, doc.entity, {
      voidStockPending: true,
      voidStockLastError: refused,
    });
    return {
      reverted: 0,
      parcelSkipped: 0,
      foreignSkipped: 0,
      inCustody: 0,
      notFound: 0,
      outcomes: {},
      complete: false,
      cleared: false,
      refused,
      error: refused,
    };
  }

  if (isIntake) {
    /* INTAKE void — remove the single stones this doc created at commit
       (paper-trail flags set in commitDraft) and roll back qty bumps. */
    const claimedStoneIds = new Set<string>();
    /* Lines that would have minted a stone but name none — see the note at
       the end of this loop. Only meaningful if the unlinked scan also comes
       back empty. */
    let legacyMintCandidates = 0;
    /* How many stones this document SHOULD have put in stock, counted from the
       lines themselves — commitDraft mints one per qualifying line. */
    let legacyMintExpected = 0;

    lines.forEach((line, index) => {
      const key = voidLineKey(line, index);
      const legacyKey = voidLineKeyLegacy(line, index);
      if (line.mintedStoneId) claimedStoneIds.add(line.mintedStoneId);
      if (alreadyDone[key] || alreadyDone[legacyKey]) {
        note(key, "already");
        return;
      }
      if (line.mintedStoneId) {
        const stone = stonesData.find(
          (x) => (x as unknown as Record<string, unknown>).id === line.mintedStoneId,
        ) as unknown as Record<string, unknown> | undefined;
        if (!stone) {
          notFound++;
          note(key, "not-found");
        } else if (!stoneBelongsToDoc(stone, doc.entity)) {
          foreignSkipped++;
          note(key, "foreign-skipped");
        } else if (stoneHasMovedOn(stone)) {
          /* Sold, on a document, archived — something happened after the
             purchase and deleting the stone would erase that too. The server's
             own custody preflight cannot see these stones (they carry no
             intake_doc_id), so this is the only place the question gets asked. */
          inCustody++;
          note(key, "in-custody");
          shortfalls.push(`stone ${String(stone.id ?? "")} has moved on since intake`);
        } else {
          const id = typeof stone.id === "string" ? stone.id : "";
          if (id && removeStoneById(id)) {
            reverted++;
            note(key, "restored");
            addMirror(key, async () => {
              const { softDeleteStoneStrict } = await import("@/lib/supabase/stonesRepo");
              await softDeleteStoneStrict(id);
            });
          } else {
            notFound++;
            note(key, "not-found");
          }
        }
      }
      /* ONLY BUMPS THAT HAPPENED ROLL BACK. The commit-side qty bump runs
         inside the STATUS_SIDE_EFFECTS gate (PI / PS / CI): an RN or PR intake
         (a pickup receipt is the CUSTOMER's piece) and the atelier interco
         paper PI received nothing, so rolling back would drive component stock
         negative. Vacuous, not owed. */
      if (line.mountingId && commitAppliedSideEffects) {
        applyQtyDelta(key, legacyKey, "mounting", line.mountingId, -(line.quantity ?? 1));
      }
      if (line.findingId && commitAppliedSideEffects) {
        applyQtyDelta(key, legacyKey, "finding", line.findingId, -(line.quantity ?? 1));
      }
      /* LEGACY INTAKE LINES — the ones that predate `mintedStoneId`. They
         name no stone, so the loop above records nothing for them, and if the
         unlinked scan below also finds nothing (an empty or unhydrated
         browser) the document ends with ZERO expected actions, reads
         vacuously complete, and clears its stock claim having restored
         nothing. That is the exact false all-clear this whole engine exists
         to prevent, arriving through the back door.

         So ask the SAME question commitDraft asked when it decided whether to
         mint (shared predicate, never a fork): would this line have stocked a
         stone? If yes, and it carries no mintedStoneId and no done-mark, then
         SOMETHING is owed and this browser has not accounted for it. */
      if (
        !line.mintedStoneId &&
        !alreadyDone[key] &&
        !alreadyDone[legacyKey] &&
        !alreadyDone[VOID_UNLINKED_STONES_KEY] &&
        intakeLineMintsStone(line)
      ) {
        legacyMintCandidates += 1;
      }
      if (!line.mintedStoneId && intakeLineMintsStone(line)) legacyMintExpected += 1;
      /* G-9 — an inbound finished-piece line minted a JEWEL, and this build
         has no reversal for that (commitDraft's jewel-intake path is one-way;
         building the undo here would be new behaviour, not a fix). It was
         vacuous, which meant a voided jewellery purchase cleared its claim
         while a phantom jewel stayed in stock. Counted and surfaced now, like
         a parcel: nothing is touched, and nobody is told it was. */
      if (isJewelIntakeLine(line)) {
        parcelSkipped += 1;
        note(key, "jewel-skipped");
        shortfalls.push(`jewel from line ${line.lineNo ?? index + 1} still in stock`);
      }
      /* G-10 — a parcel bought IN. The outtake branch counted parcel lines
         from the day the skip was introduced; this branch never did, so an
         inbound parcel purchase voided silently clean. */
      if (line.parcelId || line.gemParcelId) {
        parcelSkipped += 1;
        note(key, "parcel-skipped");
      }
      /* A jewel minted by an inbound finished-piece line (line.mintedJewelId)
         is deliberately NOT removed here — commit's jewel-intake path has no
         reversal today, and inventing one inside a hardening pass would be new
         behaviour, not a fix. Flagged rather than half-built: the line stays
         vacuous, exactly as it was before this pass. */
    });

    /* Stones this document minted before `mintedStoneId` existed — no line
       claims them, so they ride one doc-level pseudo-line. This is the branch
       that used to be the WHOLE intake path, and the branch the entity scope
       matters most for. */
    const unlinked = stonesData.filter((raw) => {
      const s = raw as unknown as Record<string, unknown>;
      const id = typeof s.id === "string" ? s.id : "";
      if (id && claimedStoneIds.has(id)) return false;
      return s.fromDoc === doc.doc || s.intakeDraftId === doc.doc;
    }) as unknown as Array<Record<string, unknown>>;
    if (unlinked.length === 0 && legacyMintCandidates > 0) {
      /* Lines that should have stocked something, and not one stone in this
         browser to show for it. NOT success — the claim stays open and the
         banner keeps asking, which is the honest answer whether the stones
         were removed by an earlier run whose done-mark never landed, or this
         tab simply never hydrated them. */
      notFound += legacyMintCandidates;
      note(VOID_UNLINKED_STONES_KEY, "not-found");
    }
    if (unlinked.length > 0) {
      const key = VOID_UNLINKED_STONES_KEY;
      if (alreadyDone[key]) {
        note(key, "already");
      } else {
        let settled = 0;
        for (const s of unlinked) {
          if (!stoneBelongsToDoc(s, doc.entity)) {
            foreignSkipped++;
            settled += 1;
            note(key, "foreign-skipped");
            continue;
          }
          if (stoneHasMovedOn(s)) {
            inCustody++;
            settled += 1;
            note(key, "in-custody");
            shortfalls.push(`stone ${String(s.id ?? "")} has moved on since intake`);
            continue;
          }
          const id = typeof s.id === "string" ? s.id : "";
          if (id && removeStoneById(id)) {
            reverted++;
            settled += 1;
            note(key, "restored");
            addMirror(key, async () => {
              const { softDeleteStoneStrict } = await import("@/lib/supabase/stonesRepo");
              await softDeleteStoneStrict(id);
            });
          } else {
            notFound++;
            note(key, "not-found");
          }
        }
        /* PARTIAL HYDRATION (G-8). Finding SOME of the stones this document
           minted is not finding them all: with two mint-shaped lines and one
           stone in this browser, every stone present got restored, the
           pseudo-line read 'restored', and the claim cleared with the second
           stone never accounted for. commitDraft mints exactly one stone per
           qualifying line, so the line count IS the expected count. */
        if (settled < legacyMintExpected) {
          notFound += legacyMintExpected - settled;
          note(key, "not-found");
          shortfalls.push(
            `${legacyMintExpected - settled} of ${legacyMintExpected} purchased stone(s) not found in this browser`,
          );
        }
      }
    }
  } else {
    /* OUTTAKE void — return every referenced item to a sellable state.
       Mirrors the CN-reversal block in commitDraft.

       …EXCEPT for a credit note, where the arithmetic runs the other way.
       Voiding a CN cancels the RETURN: the goods the customer sent back are
       back with the customer, under the original sale. So a CN void RE-DEBITS
       the component qty its commit credited and re-marks the returned
       single / gem / jewel as gone, instead of restoring anything. The parcel
       path has done exactly this since 2026-07-02 (its own isCnVoid branch,
       re-outtaking via computeOuttake); until now every other item kind was
       simply left untouched, so a voided credit note quietly overstated
       stock. */
    const isCnVoid = doc.subtype === "CN";
    /* WHICH state do the goods go back to? The one the PARENT document left
       them in. Resolved ONCE, before the loop — the parent is a document, not
       a line — down the ladder in resolveCnParent, and only for a credit
       note. Unresolvable at every rung means a SALE: that is what a credit
       note reverses in practice, and the parcel branch makes the same call
       hard-coded (parcelOutStatus("SI")).
       The parent's side-effect entry is read ONCE here as well, and ONLY when
       that parent genuinely holds the goods out — so every write below copies
       a real parent state instead of assembling a half-known one, and a
       parent that stands for nothing writes nothing at all. */
    const cnParentNo = isCnVoid ? (doc.parentDoc ?? "").trim() : "";
    const cnParentResolution: VoidCnParentResolution = isCnVoid
      ? await resolveCnParent(cnParentNo, doc.entity)
      : { kind: "none" };
    /* UNKNOWN is not a state to write against. The parent's row could not be
       read, so whether it still stands is unanswerable — every item line below
       skips its unwind and stays CLAIMABLE (not-found), which is what puts the
       Retry in front of the operator and lets a later run resolve it properly.
       The component re-debit is unaffected: it unwinds this credit note's OWN
       restock and never asks about the parent. */
    const cnParentUnknown = cnParentResolution.kind === "unknown";
    const cnParent: VoidCnParent =
      cnParentResolution.kind === "resolved"
        ? cnParentResolution.parent
        : { subtype: "SI", voided: false };
    const cnParentSubtype = cnParent.subtype;
    const cnParentEntry =
      isCnVoid && !cnParentUnknown && cnParentHoldsGoodsOut(cnParent)
        ? STATUS_SIDE_EFFECTS[cnParentSubtype]
        : undefined;
    /* One line's worth of honesty per run, not one per item: the reason is the
       same document either way. */
    let cnUnknownReported = false;
    const cnParentUnreadable = (key: string) => {
      notFound++;
      note(key, "not-found");
      if (!cnUnknownReported) {
        cnUnknownReported = true;
        shortfalls.push(
          `${cnParentNo || "the document this credit note reverses"} could not be read, so its items were left as they are`,
        );
      }
    };
    lines.forEach((line, index) => {
      const key = voidLineKey(line, index);
      const legacyKey = voidLineKeyLegacy(line, index);
      /* quoteOnly moved no stock at commit, so it has nothing to claim back:
         release the reservation flags below, but never key an outcome. */
      const claims = !quoteOnly;
      if (claims && (alreadyDone[key] || alreadyDone[legacyKey])) {
        note(key, "already");
        return;
      }
      if (line.singleId) {
        const s = stonesData.find((x) => x.id === line.singleId) as unknown as
          | Record<string, unknown>
          | undefined;
        if (s) {
          /* Don't resurrect a stone that has since been ARCHIVED — mirrors the
             parcel restoreStatus() guard (ARCHIVED/SPLIT/MERGED are structural;
             voiding an old sale must not pull an archived single back into
             sellable stock). Quote-only PF/BQ never moved the stone either.
             AND ONLY THE OWNING DOC RELEASES IT: commit stamps stone.doc on
             every flip, and a later document (the sale after this hold, the
             CN that already returned it) overwrites or clears that stamp —
             flipping on a stale claim un-sold stock a DIFFERENT document
             owns. A WF / INS / DN void never passes commitAppliedSideEffects
             at all: its commit flipped nothing. A CN runs the OPPOSITE way —
             see the branch below. */
          const hadFlags = s.pendingOutOn !== undefined || s.lockedByDraft === true;
          let movedStock = false;
          if (isCnVoid && commitAppliedSideEffects) {
            /* THE RETURN IS CANCELLED — put the stone back OUT, under the
               parent sale. Still keyed on the commit's own predicate: an
               atelier intercompany paper credit note skips the side-effect
               pass entirely (its card owns the physical move), so its commit
               never restocked this stone and its void must not un-stock it.
               The gate is then the exact state the CN commit left it in (sc
               AVL-INS, no doc claiming it, not sold): a stone a LATER
               document has since taken over no longer matches, so this can
               never un-stock something another document owns — and a second
               void run finds it already stamped, which IS the once-only.
               Stamping s.doc with the parent matters beyond bookkeeping: a
               later void OF THAT PARENT then finds its own number here and
               releases the stone, so the two voids compose.
               And WHOSE return is it? Two credit notes can name the same
               stone, and a state-only gate let voiding the second one re-sell
               goods the first still holds returned. The CN commit now stamps
               cnReturnDoc with its own number, so ownership is asked directly;
               a stone stamped by ANOTHER credit note is left alone, and a
               return committed before the stamp existed still unwinds on the
               state checks alone. */
            const returnOwner = typeof s.cnReturnDoc === "string" ? s.cnReturnDoc.trim() : "";
            const ownedElsewhere = returnOwner !== "" && returnOwner !== doc.doc;
            if (cnParentUnknown) {
              cnParentUnreadable(key);
            } else if (
              !ownedElsewhere &&
              cnParentEntry &&
              s.sc === "AVL-INS" &&
              !s.doc &&
              s.sld !== true
            ) {
              s.sc = cnParentEntry.sc;
              s.sld = cnParentEntry.sld === true;
              s.doc = cnParentNo;
              s.cnReturnDoc = undefined;
              movedStock = true;
            }
          } else if (
            commitAppliedSideEffects &&
            s.doc === doc.doc &&
            !isArchivedStatus(s.sc as string | undefined)
          ) {
            s.sc = "AVL-INS";
            s.doc = "";
            s.sld = false;
            movedStock = true;
          }
          s.pendingOutOn = undefined;
          s.lockedByDraft = false;
          /* CLAIM ONLY REAL WORK. A line whose commit ran no side-effect pass
             (WF / INS / DN / ST / VR / SS), or whose stone a later document
             now owns, moved nothing — so it is VACUOUS here: no outcome, and
             nothing for the document's stock claim to wait on. Same shape as
             quoteOnly, just finer: the commit's own predicate decides. */
          if (claims && (movedStock || hadFlags)) {
            reverted++;
            note(key, "restored");
            addMirror(key, async () => {
              await upsertStone(s);
            });
          }
        } else if (claims && commitAppliedSideEffects) {
          notFound++;
          note(key, "not-found");
        }
      }
      /* PARCELS ARE RESTORED FOR REAL NOW (merge, 2026-07-27). Ben's ruling
         was that the void must not lean on the parcel guards UNTIL the
         repoint landed — it has landed, so the skip-and-count era is over and
         a diamond parcel line runs the database-row restore below. What stays
         is this engine's contract on top of it: the line still gets an honest
         outcome, and the document's stock claim still only clears when that
         outcome is settled AND its write is confirmed.
         Two once-only marks, layered, neither replacing the other:
           • line.reversed — the PARCEL side, set by the restore itself and
             persisted with the document's line item. It rides the same write
             as the carats, so it is what stops a second restore in ANY
             browser.
           • our done-mark — the CROSS-BROWSER settle record, written only
             after the mirror confirms, so a retry elsewhere knows this line is
             finished without having to find the parcel row again.
         Parcel lines claim regardless of quoteOnly: a quote-only document
         moved no carats, but its parcel line still has flags to release, and
         the restore path is a no-op for it by its own guard. */
      if (line.parcelId) {
        /* Was `parcelsData.find(...)` — a fixture lookup that returned nothing
           for every parcel the app really holds, so voiding a real parcel sale
           restored NOTHING while reporting a reverted count. */
        const resolved = parcelRows.resolve(line.parcelId);
        const p = resolved.kind === "resolved" ? resolved.row : undefined;
        if (p) {
          baselineParcel(p); // BEFORE any mutation — see parcelBaselines
          /* Count only REAL work (review 2026-07-27): a quote-only or
             no-side-effect void reaches here purely to release flags, and
             when none were set it used to still count "1 item back in
             stock" and feed the mirror an untouched row. */
          const hadFlags = p.pendingOutOn !== undefined || p.lockedByDraft === true;
          let movedStock = false;
          const isCnVoid = doc.subtype === "CN";
          if (isCnVoid) {
            /* Voiding a CREDIT NOTE = the return is cancelled → the carats it
               put back must go OUT again. The CN commit set reversed=true; only
               re-outtake if that restore actually happened (once-only). Without
               this, voiding a committed parcel CN left the returned carats in
               stock — overstated (audit 2026-07-02). */
            if (cnParentUnknown) {
              /* THE SAME ANSWER EVERY OTHER ITEM KIND GIVES (ship gate
                 2026-07-27). The guard above promises that an unreadable
                 parent makes "every item line below skip its unwind and stay
                 CLAIMABLE" — singles, gems and jewels honour it; parcels used
                 to walk straight past it and take the carats out anyway. One
                 document then half-unwound: its parcels out, its stones held,
                 and the Retry in front of the operator claiming the work was
                 still owed. Nothing moves here; the line stays claimable. */
              cnParentUnreadable(key);
            } else if (line.reversed && cnParentEntry) {
              /* AND ONLY WHEN THE PARENT STILL HOLDS THE GOODS OUT. Gated the
                 same way as every other kind: a voided or never-posted parent
                 means the sale these carats would go out FOR does not stand,
                 so re-outtaking them would put stock on the street twice. */
              const out = computeOuttake(p as unknown as OuttakeParcelShape, line);
              if (out) {
                if (out.sub && Array.isArray(p.subs)) {
                  const sub = (p.subs as Array<Record<string, unknown>>).find((s) => s.id === out.sub!.id);
                  if (sub) { sub.ct = out.sub.ct; sub.pcs = out.sub.pcs; }
                }
                p.ct = out.parcel.ct;
                p.pcs = out.parcel.pcs;
                p.avail = out.parcel.avail;
                if (Array.isArray(p.events)) {
                  (p.events as Array<Record<string, unknown>>).unshift({
                    date: eventDate(),
                    type: "VOID",
                    user: "BA",
                    doc: doc.doc,
                    ct: -out.tookCt,
                    pcs: out.tookPcs > 0 ? -out.tookPcs : undefined,
                    bal: out.parcel.ct,
                    comment: `Void credit note ${doc.doc} — return reversed, carats out again`,
                  });
                }
                if (out.depleted) p.status = parcelOutStatus("SI");
                line.reversed = false;
                movedStock = true;
              }
            }
          } else if (!line.reversed && !quoteOnly && commitMovesParcelStock(doc.subtype)) {
            /* ONLY WHAT COMMIT COULD HAVE TAKEN COMES BACK (review 2026-07-27).
               The old condition restored for ANY non-quote outbound subtype —
               but WF / INS / DN / ST / VR / SS have no stock side-effect at
               commit (same predicate the commit gate uses), so voiding, say, an
               insurance claim drafted from parcel lines ADDED carats the commit
               never took. computeRestore falls back to the line's quoted
               caratWeight when no take was stamped, which is exactly how the
               fabrication happened. */
            /* A memo return (recordMemoReturn) may have ALREADY put these
               carats back via a CONSIGN RETURN event tagged with this doc.
               If so the stock is settled — voiding must NOT add it a second
               time (phantom stock). Mark the line reversed and skip restore. */
            const alreadyReturned = Array.isArray(p.events) &&
              (p.events as Array<Record<string, unknown>>).some(
                (e) => e.type === "CONSIGN RETURN" && e.doc === doc.doc,
              );
            if (alreadyReturned) line.reversed = true;
            /* Voiding an OUTTAKE doc (SI/CO) = restore. PF/BQ are quote-only
               (commit moved no carats), so they are excluded here — restoring
               them would fabricate stock. The old block
               restored the band's carats but not its pieces, never restored
               the headline ct/pcs the commit decremented (permanent phantom
               Σ-delta), and recomputed avail as Σ-subs — 0 for an un-sieved
               parcel, stranding it ACTIVE with nothing sellable. It also set
               ACTIVE unconditionally, resurrecting archived parcels.
               `!line.reversed` = once-only (double-click / storm re-fire can't
               re-add carats), symmetric with the commit's `tookCt == null`. */
            const back = alreadyReturned ? null : computeRestore(p as unknown as OuttakeParcelShape, line);
            if (back) {
              if (back.sub && Array.isArray(p.subs)) {
                const sub = (p.subs as Array<Record<string, unknown>>).find((s) => s.id === back.sub!.id);
                if (sub) { sub.ct = back.sub.ct; sub.pcs = back.sub.pcs; }
              }
              p.ct = back.parcel.ct;
              p.pcs = back.parcel.pcs;
              p.avail = back.parcel.avail;
              /* The restore, as a REPLAYABLE plan (review 2026-07-27) — named
                 by an opKey in its own direction so it can land exactly once,
                 with the effective take + band identity on the ask, exactly
                 like the credit-note path. Held settling until the mirror
                 lands, so a sale committed seconds after the void is judged on
                 the restored carats, not the pre-void snapshot. */
              let voidRestore = voidRestores.get(line.parcelId);
              if (!voidRestore) {
                voidRestore = { asks: [], opKey: `${doc.doc}#${line.parcelId}#restore` };
                voidRestores.set(line.parcelId, voidRestore);
                beginParcelWrite(line.parcelId);
              }
              const restoredBand = line.subParcelId && Array.isArray(p.subs)
                ? (p.subs as Array<Record<string, unknown>>).find((s) => s.id === line.subParcelId)
                : undefined;
              voidRestore.asks.push({
                parcelId: line.parcelId,
                subParcelId: line.subParcelId,
                caratWeight: back.tookCt,
                piecesMoved: back.tookPcs,
                bandFingerprint: line.subParcelId ? bandFingerprint(restoredBand) : undefined,
              });
              if (Array.isArray(p.events)) {
                /* Append-only ledger: the void compensates, never deletes. */
                const voidCustody: Record<string, unknown> = {
                  date: eventDate(),
                  type: "VOID",
                  user: "BA",
                  doc: doc.doc,
                  ct: back.tookCt,
                  pcs: back.tookPcs > 0 ? back.tookPcs : undefined,
                  bal: back.parcel.ct,
                  comment: `Void ${doc.doc} — stock restored`,
                  opKey: voidRestore.opKey,
                };
                (p.events as Array<Record<string, unknown>>).unshift(voidCustody);
                voidRestore.event = voidRestore.event ?? voidCustody;
                /* Reverse the MONEY too. Commit posted SI → SELL (total:
                   +line.amount), counted as money-in by the DNA ledger. The
                   VOID event above carries only weight (ct), and the ledger's
                   moneyInOf/moneyOutOf ignore "VOID" entirely — so without this
                   a voided sale kept counting its revenue (phantom net /
                   Realized). Emit an offsetting CREDIT_NOTE (a counted money-in
                   type) with a negative total, exactly like the real credit-note
                   return path. Only SI moved realized revenue (CO = MEMO OUT
                   exposure, which normal returns also don't unwind; PF/BQ never
                   reach here). Once-only via the enclosing !line.reversed. */
                if (doc.subtype === "SI") {
                  (p.events as Array<Record<string, unknown>>).unshift({
                    date: eventDate(),
                    type: "CREDIT_NOTE",
                    user: "BA",
                    doc: doc.doc,
                    total: -Math.abs(line.amount ?? 0),
                    bal: back.parcel.ct,
                    comment: `Void ${doc.doc} — sale revenue reversed`,
                  });
                }
              }
              line.reversed = true;
              movedStock = true;
            }
            const un = restoreStatus(p.status as string | undefined);
            if (un) p.status = un;
          }
          p.pendingOutOn = undefined;
          p.lockedByDraft = false;
          if (movedStock || hadFlags) {
            touchedParcels.push(p);
            reverted++;
          }
          /* The line's honest outcome. `movedStock` means carats genuinely
             went back on this run; otherwise the restore's own once-only gate
             (line.reversed, or a memo return that already settled it) says
             there was nothing left to put back — which is 'already', not a
             failure. Either way the line cannot SETTLE until the parcel write
             below reports clean, so the key is registered for the mirror
             report to find. */
          note(key, movedStock ? "restored" : "already");
          const keysForParcel = parcelLineKeys.get(line.parcelId) ?? [];
          keysForParcel.push(key);
          parcelLineKeys.set(line.parcelId, keysForParcel);
        } else {
          /* SAY IT, NEVER SKIP IT. A parcel this void cannot resolve —
             deleted since the sale, or hidden on the other book — used to be
             walked past in silence: the doc read Void, the restore count
             quietly undercounted, and nobody was told the carats stayed
             wherever they were. Three honesty channels now: the skip counter
             (the caller's "N need manual review" toast), the named list (the
             activity line + toast below), and this line's own outcome, which
             holds the document's stock claim open until someone deals with
             it. */
          parcelSkipped++;
          notFound++;
          note(key, "not-found");
          shortfalls.push(`parcel ${line.parcelId} could not be read here`);
          if (!unresolvedParcels.includes(line.parcelId)) {
            unresolvedParcels.push(line.parcelId);
          }
        }
      }
      if (line.gemSingleId) {
        const g = gemsData.find((x) => x.id === line.gemSingleId) as unknown as
          | Record<string, unknown>
          | undefined;
        if (g) {
          /* Gems carry no doc stamp, so ownership is proxied by the STATE:
             un-flip only FROM the exact status this subtype's commit set
             (SI → SLD-AP, CO → HLD-CO, WO → AVL-INS). A gem a LATER doc
             re-flipped no longer matches, so voiding an old memo cannot
             un-sell a since-sold gem. */
          const gemExpectedSc = STATUS_SIDE_EFFECTS[doc.subtype]?.sc;
          const gemHadFlags = g.pendingOutOn !== undefined || g.lockedByDraft === true;
          let gemMoved = false;
          if (isCnVoid && commitAppliedSideEffects) {
            /* THE RETURN IS CANCELLED — the gem goes back out under the parent
               document. Same state proxy, read the other way: only a gem
               still sitting where the CN commit put it (AVL-INS) is ours to
               move, which also makes a second run a no-op. Keyed on the
               commit's predicate for the same reason the stone above is: a
               credit note whose commit ran no side-effect pass restocked
               nothing here, so there is nothing to send back out. The old code ran
               this branch as a counted NO-OP — it asked for AVL-INS and then
               wrote AVL-INS back — so a voided credit note reported an item
               "restored" while the gem stayed in stock. Ownership of the
               return is read from the same stamp the stone uses. */
            const gemReturnOwner =
              typeof g.cnReturnDoc === "string" ? g.cnReturnDoc.trim() : "";
            const gemOwnedElsewhere = gemReturnOwner !== "" && gemReturnOwner !== doc.doc;
            if (cnParentUnknown) {
              cnParentUnreadable(key);
            } else if (!gemOwnedElsewhere && cnParentEntry && g.sc === "AVL-INS") {
              g.sc = cnParentEntry.sc;
              g.cnReturnDoc = undefined;
              gemMoved = true;
            }
          } else if (commitAppliedSideEffects && gemExpectedSc && g.sc === gemExpectedSc) {
            g.sc = "AVL-INS";
            gemMoved = true;
          }
          g.pendingOutOn = undefined;
          g.lockedByDraft = false;
          if (claims && (gemMoved || gemHadFlags)) {
            reverted++;
            note(key, "restored");
            addMirror(key, async () => {
              await upsertStone({ ...g, kind: "gem-single" });
            });
          }
        } else if (claims && commitAppliedSideEffects) {
          notFound++;
          note(key, "not-found");
        }
      }
      if (line.gemParcelId) {
        /* STILL SKIPPED, deliberately — checked against the landed repoint:
           createParcelRowRegistry and the live-stock reader cover DIAMOND
           parcels only; gemParcelsData is untouched by it and remains the old
           seed-array mechanism. So a gem-parcel line keeps the honest skip,
           and keeps the claim open, until its own repoint lands. */
        parcelSkipped++;
        note(key, "parcel-skipped");
      }
      if (line.jewelId) {
        const j = jewelsStock.find((x) => x.id === line.jewelId);
        if (j) {
          /* Same state-proxy as gems — un-flip only FROM the status this
             subtype's commit set (SI → Sold, CO → On Memo, PF → Reserved,
             else In Stock). A WF / INS void never passes the gate; a CO void
             of a since-SOLD piece no longer matches, so neither can pull a
             sold jewel back to "In Stock". */
          const jewelExpected = JEWEL_STATUS_BY_SUBTYPE[doc.subtype] ?? "In Stock";
          const jewelHadFlags = j.pendingOutOn !== undefined || j.lockedByDraft === true;
          let jewelMoved = false;
          if (isCnVoid && commitAppliedSideEffects) {
            /* THE RETURN IS CANCELLED — the piece is back with the customer
               under the parent document. Only a jewel still sitting where the
               CN commit put it ("In Stock") is ours to move, so a piece a
               later document re-sold is left alone and a second run does
               nothing — and, as above, only when the commit ran its
               side-effect pass at all. The history line mirrors the one the CN commit wrote
               when the piece came back, so the round trip reads as two
               entries, not one silent flip. Ownership of the return is read
               from the same stamp the stone and the gem use. */
            const jewelReturnOwner = (j.cnReturnDoc ?? "").trim();
            const jewelOwnedElsewhere =
              jewelReturnOwner !== "" && jewelReturnOwner !== doc.doc;
            if (cnParentUnknown) {
              cnParentUnreadable(key);
            } else if (!jewelOwnedElsewhere && cnParentEntry && j.status === "In Stock") {
              j.status = JEWEL_STATUS_BY_SUBTYPE[cnParentSubtype] ?? "Sold";
              j.cnReturnDoc = undefined;
              jewelMoved = true;
              if (Array.isArray(j.events)) {
                j.events.unshift({
                  date: new Date().toISOString().slice(0, 10),
                  type: "stock_adj",
                  detail: `Void credit note ${doc.doc} — return reversed`,
                  actor: "Ben",
                  ref: doc.doc,
                  refType: "cn",
                });
              }
            }
          } else if (commitAppliedSideEffects && j.status === jewelExpected) {
            j.status = "In Stock";
            jewelMoved = true;
          }
          j.pendingOutOn = undefined;
          j.lockedByDraft = false;
          const row = j as unknown as Record<string, unknown>;
          if (claims && (jewelMoved || jewelHadFlags)) {
            reverted++;
            note(key, "restored");
            addMirror(key, async () => {
              await upsertStone({
                ...row,
                kind:
                  ((row as { cat?: string }).cat ?? "").toLowerCase() === "watch"
                    ? "watch"
                    : "jewel",
              });
            });
          }
        } else if (claims && commitAppliedSideEffects) {
          notFound++;
          note(key, "not-found");
        }
      }
      /* COUNTED COMPONENTS, IN WHICHEVER DIRECTION THE COMMIT WENT.
           • A sale void RE-CREDITS: SI alone consumes component stock at
             commit (shared predicate), so it alone gets the qty back. The old
             gate re-credited on ANY non-quote outbound void, fabricating
             components a WF / INS / CO void never debited.
           • A CREDIT NOTE void RE-DEBITS: the CN commit credited the returned
             qty back into stock unconditionally (its own block, no subtype
             predicate — which is why this one must not be gated on
             commitConsumesComponentQty either), and voiding the CN cancels
             that return, so the qty goes back out.
         Both directions ride the SAME once-only marker machinery, enforced by
         the writer in adjustCatalogStock: a second run reports 'already' and
         moves nothing, and a re-debit that would drive stock below zero is
         clamped, counted as not-found with the shortfall named, and left
         claimable rather than silently half-applied. */
      if (line.mountingId && claims && commitAppliedSideEffects) {
        if (isCnVoid) {
          applyQtyDelta(key, legacyKey, "mounting", line.mountingId, -(line.quantity ?? 1));
        } else if (commitConsumesComponentQty(doc.subtype)) {
          applyQtyDelta(key, legacyKey, "mounting", line.mountingId, line.quantity ?? 1);
        }
      }
      if (line.findingId && claims && commitAppliedSideEffects) {
        if (isCnVoid) {
          applyQtyDelta(key, legacyKey, "finding", line.findingId, -(line.quantity ?? 1));
        } else if (commitConsumesComponentQty(doc.subtype)) {
          applyQtyDelta(key, legacyKey, "finding", line.findingId, line.quantity ?? 1);
        }
      }
    });
  }

  if (unresolvedParcels.length > 0) {
    const gone = `${doc.doc} voided — but ${unresolvedParcels.join(", ")} can't be read here (removed, or on the other book): its carats were NOT put back into stock. Check that parcel before re-selling from it.`;
    pushActivity({
      actor: "System",
      action: "stock NOT restored",
      target: doc.doc,
      targetType: "document",
      detail: gone.slice(0, 300),
      entity: doc.entity ?? "br",
      navId: `${doc.entity ?? "br"}-parcels`,
    });
    emitToast(gone, "error");
  }

  if (reverted > 0) {
    /* SAY WHICH WAY THE GOODS WENT. Voiding a credit note cancels a RETURN, so
       its items leave stock — the operator was being told the exact opposite
       ("back in stock") while the quantity went down. Same count, honest
       direction. */
    pushActivity({
      actor: "Ben",
      action: isCreditNoteVoid ? "return cancelled" : "stock restored",
      target: doc.doc,
      targetType: "document",
      detail: isCreditNoteVoid
        ? `${doc.doc} voided — return cancelled, ${reverted} inventory item(s) back out of stock`
        : `${doc.doc} voided — ${reverted} inventory item(s) restored`,
      entity: doc.entity ?? "br",
      navId: `${doc.entity ?? "br"}-documents`,
    });
  }

  /* Reopen any negotiation this doc escalated. Committing a PF/SI flips the
     stone's active claim to "escalated" (escalateClaimsOnDocCommit); voiding
     that doc must flip it back to "active" or the claim is stranded escalated
     forever. Fire-and-forget, runs regardless of `reverted` (a PF moves no
     stock but still escalated a claim) — a claim flag is not stock, so it is
     deliberately NOT part of the completion contract below. */
  if ((doc.subtype === "PF" || doc.subtype === "SI") && typeof window !== "undefined") {
    const claimStoneIds = lines
      .map((li) => (li as { singleId?: string }).singleId)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    if (claimStoneIds.length > 0) {
      void import("@/lib/supabase/stoneClaimsRepo").then(({ deEscalateClaimsOnDocVoid }) =>
        deEscalateClaimsOnDocVoid({ stoneIds: claimStoneIds, docNo: doc.doc }).catch((err) =>
          console.warn("[reverseDocumentStockEffects] claim de-escalation failed:", err),
        ),
      );
    }
  }

  /* ── Mirror, AWAITED, per line ────────────────────────────────────────
     A line may only be marked done once its own Supabase writes resolved. If
     Supabase isn't configured at all there is nothing to mirror and the local
     mutation IS the whole truth — otherwise the app in offline/demo mode could
     never clear a claim it genuinely finished. */
  const mirrorFailed = new Set<string>();
  let firstError: string | undefined;
  const canMirror = typeof window !== "undefined" && supabaseConfigured();
  if (canMirror) {
    /* Parcels take the merge + compare-and-swap writer, never the blind
       whole-row upsert: a void landing after a close-out move would otherwise
       restore the pre-move carats AND the settled draw while the quarantine
       bucket keeps its credit — double-counted, un-redoable.
       It writes the whole set in ONE call and reports per PARCEL, so the
       report is mapped back onto the LINES that asked for that parcel: a
       parcel whose write failed fails every line that touched it, which is
       what keeps the document's stock claim open until it is dealt with. */
    if (touchedParcels.length > 0 || touchedGemParcels.length > 0) {
      try {
        const parcelReport = await mirrorParcelRows(touchedParcels, parcelBaselines, {
          docNo: doc.doc,
          entity: doc.entity,
        });
        for (const r of parcelReport) {
          if (!r.problem) continue;
          for (const k of parcelLineKeys.get(r.parcelId) ?? []) mirrorFailed.add(k);
          shortfalls.push(`parcel ${r.parcelId}: ${r.problem.slice(0, 120)}`);
          /* A FAILED VOID RESTORE IS AS DURABLE AS A FAILED CREDIT-NOTE
             RESTORE. A toast dies on the next reload; this write's debt must
             not. Same persisted marker, same red chip, same Retry, replayed
             through the restore kernel under the opKey stamped at restore
             time. */
          const plan = voidRestores.get(r.parcelId);
          if (!plan) continue;
          const entry: StockOutOfSyncParcel = {
            parcelId: r.parcelId,
            reason: "error",
            detail: r.problem.slice(0, 200),
            opKey: plan.opKey,
            event: plan.event,
            asks: plan.asks,
            mode: "restore",
          };
          const outcome = await markStockOutOfSync(
            doc as unknown as Parameters<typeof markStockOutOfSync>[0],
            entry,
          ).catch(() => "in-memory-only" as const);
          if (outcome === "in-memory-only") {
            emitToast(
              `${doc.doc}: the stock warning for ${r.parcelId} could NOT be saved — it will disappear if you reload. ${r.parcelId}'s carats were not put back; note it down or retry now.`,
              "error",
            );
          }
        }
      } catch (err) {
        firstError ??= `parcel mirror failed: ${err instanceof Error ? err.message : String(err)}`;
        for (const keys of parcelLineKeys.values()) for (const k of keys) mirrorFailed.add(k);
      }
    }
    for (const [key, tasks] of mirrorTasks) {
      for (const task of tasks) {
        try {
          await task();
        } catch (err) {
          mirrorFailed.add(key);
          firstError ??= `could not save the restore for line ${key}: ${
            err instanceof Error ? err.message : String(err)
          }`;
        }
      }
    }
  }

  /* SETTLE THE RESTORE'S HOLD exactly as the commit settles its draw: re-read
     the database so the next gate judges the restored carats, tell the board,
     THEN release. Runs even when the write failed — the durable marker above
     carries the debt, and a hold with no write behind it would only sit there
     until the 30s wall, refusing commits for nothing. */
  if (voidRestores.size > 0) {
    await refreshLiveParcelStock({ maxAgeMs: 0 }).catch(() => undefined);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("sprks:parcels-committed", {
          detail: { ids: Array.from(voidRestores.keys()) },
        }),
      );
    }
    for (const id of voidRestores.keys()) endParcelWrite(id);
  }

  /* A parcel this void could not READ is the loudest thing it has to say —
     the paper went Void and the goods stayed out. Named on the activity feed
     and toasted, on top of the line outcome that holds the claim open. */
  if (unresolvedParcels.length > 0) {
    const gone = `${doc.doc} voided — but ${unresolvedParcels.join(", ")} can't be read here (removed, or on the other book): its carats were NOT put back into stock. Check that parcel before re-selling from it.`;
    pushActivity({
      actor: "System",
      action: "stock NOT restored",
      target: doc.doc,
      targetType: "document",
      detail: gone.slice(0, 300),
      entity: doc.entity ?? "br",
      navId: `${doc.entity ?? "br"}-parcels`,
    });
    emitToast(gone, "error");
  }

  /* ── The claim: what may be marked done, and may the whole thing clear ── */
  const keys = Object.keys(outcomes);
  const doneNow: Record<string, boolean> = { ...alreadyDone };
  for (const key of keys) {
    const outcome = outcomes[key];
    if ((outcome === "restored" || outcome === "already") && !mirrorFailed.has(key)) {
      doneNow[key] = true;
    }
  }
  const everyLineSettled = keys.every(
    (k) => outcomes[k] === "restored" || outcomes[k] === "already",
  );
  const complete = everyLineSettled && mirrorFailed.size === 0 && !firstError;
  /* Name what actually stopped it, in the operator's words — the counts alone
     ("3 item(s) skipped") never said which three or why, so the banner asked
     for a manual check without saying what to check. */
  const reason = complete
    ? undefined
    : (firstError ??
      (shortfalls.length > 0
        ? shortfalls.slice(0, 3).join("; ") +
          (shortfalls.length > 3 ? `; and ${shortfalls.length - 3} more` : "")
        : notFound > 0
          ? `${notFound} item(s) from this document aren't in this browser's stock — restore not confirmed`
          : parcelSkipped > 0 || foreignSkipped > 0 || inCustody > 0
            ? `${parcelSkipped + foreignSkipped + inCustody} item(s) were skipped and still need a manual check`
            : "the stock restore could not be confirmed"));

  /* Mirror the outcome onto the in-hand doc object first, so the banner reacts
     immediately whether or not the server write lands. */
  doc.voidStockDone = doneNow;
  doc.voidStockPending = !complete;
  doc.voidStockLastError = reason;


  let cleared = false;
  let writeError: string | undefined;
  if (canMirror) {
    const patch: Record<string, unknown> = { voidStockDone: doneNow };
    if (complete) {
      patch.voidStockPending = false;
      patch.voidStockLastError = null;
    } else {
      patch.voidStockLastError = reason;
    }
    try {
      const [{ patchDocumentVoidStock }, { lookupDocumentUuid }] = await Promise.all([
        import("@/lib/supabase/documentsRepo"),
        import("@/lib/supabase/legacyIdLookup"),
      ]);
      const uuid =
        doc.uuid ?? (await lookupDocumentUuid(doc.doc, doc.entity ?? undefined)) ?? "";
      if (uuid) {
        const written = await patchDocumentVoidStock(uuid, patch);
        cleared = complete && written;
        if (!written) {
          writeError = "this document has no server row yet — the restore was not recorded";
        }
      } else {
        writeError = "could not resolve this document's row to record the restore";
      }
    } catch (err) {
      writeError = `could not record the restore on the document: ${
        err instanceof Error ? err.message : String(err)
      }`;
    }
  } else {
    /* Nothing to record and nothing to mirror — the local mutation is the whole
       truth in demo/offline mode, so a complete run counts as cleared. */
    cleared = complete;
  }
  if (writeError) {
    doc.voidStockPending = true;
    doc.voidStockLastError = writeError;
  }

  /* Sync the FINAL answer into the draft store's own copy, entity-scoped, and
     only once the server write has had its say — a failed write flips the
     claim back open and the store must hear that version, not the optimistic
     one. The store mirrors its documents to Supabase from this copy and
     documentToRow spreads it whole into the data blob, so a mirror pass
     carrying a stale claim writes it back over the real one — and the
     database's frozen-document guard exempts exactly the voidStock* keys from
     its equality check, so that overwrite is ACCEPTED, silently, by the guard
     whose whole job is refusing changes to a reversed document. Done HERE
     rather than at the call sites because there are two of them (the void
     confirm and the banner's Retry) and only one of them used to remember. */
  voidStockStoreSync?.(doc.doc, doc.entity, {
    voidStockPending: doc.voidStockPending,
    voidStockDone: doc.voidStockDone,
    voidStockLastError: doc.voidStockLastError,
  });

  return {
    reverted,
    parcelSkipped,
    foreignSkipped,
    inCustody,
    notFound,
    outcomes,
    complete: complete && !writeError,
    cleared,
    error: writeError ?? reason,
    ...(unresolvedParcels.length > 0 ? { unresolvedParcels } : {}),
  };
}

/* ─── Constants ─── */

/* Drafts are DB-ONLY (2026-06-29, Ife) — no localStorage. Business documents
   must not sit in the browser's localStorage, and a DB-authoritative store can't
   go stale behind a per-browser cache (the bug that hid a real priced order
   behind a cached empty one). The store hydrates from Supabase on mount and the
   DB is the SOLE persistence. We still actively EVICT the legacy cached blob so
   any previously-stored drafts are purged from the browser. */
const LEGACY_STORAGE_KEY = "sprks.drafts.v4";
const CHANNEL_NAME = "sprks-drafts";

/* Serializes the drafts→Supabase mirror passes (see the persist effect).
   Module-level so it survives re-renders; never rejects (each link
   swallows its own errors). */
let draftsMirrorChain: Promise<void> = Promise.resolve();

/* ═══ CRASH-RECOVERY DURABILITY ════════════════════════════════════════════
   The model, its invariants and its named residuals live in
   src/logic/stores/draftMirrorDurability.ts and
   src/docs/briefs/draft-mirror-durability.md. This block is the adapter: the
   only code allowed to touch storage, and the only writer of the slot.

   THE ONE IDEA. The diff answers "what is NEW"; the OWED LEDGER answers "what
   is still owed". Dev made the diff baseline carry both, and because that
   baseline advances the instant a pass starts, a write that had not landed —
   or that failed and was swallowed — was already in the past and never
   retried. Six review rounds each bolted a correction onto that baseline and
   each correction brought its own bug. Here the two never touch: the diff only
   ENQUEUES, and nothing but the ledger decides what gets sent. */

/** Every document version produced locally that the database has not confirmed.
    MODULE-LEVEL, exactly like draftsMirrorChain above and for the same reason:
    an owed write must survive a re-render, a provider unmount/remount and a
    StrictMode double-mount, and two provider instances must never fight over
    one slot key or reset the version counter under a live ledger. */
const owedLedger = new Map<string, OwedEntry<Document>>();
let owedVersionCounter = 0;
const nextOwedVersion = () => (owedVersionCounter += 1);
/** THE OWNER IS THIS PAGE LOAD. Minted fresh here, in memory only — never in
    sessionStorage, which a duplicated tab clones. Two live contexts therefore
    can never share a slot key, and a reload's previous slot is simply another
    page's slot, picked up by the ordinary adoption path instead of needing a
    collision rule that could only fire once a slot already existed. */
const owedPageId =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `p${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const owedSlotKey = slotKeyFor(owedPageId);
/** Counts mounted providers. The ledger is a module singleton, so a second
    concurrent provider would drive one ledger from two sets of timers and
    lifecycles. There is exactly one in this app; this says so out loud rather
    than leaving it as an unwritten assumption. */
let mountedProviders = 0;
/** Set once a storage failure has left the on-disk slot behind the ledger, so
    the warning is printed once rather than on every keystroke. */
let slotDegraded = false;
let unreadableSlotWarned = false;
/** Foreign slot keys this page has adopted, with the exact bytes it adopted.
    Held until everything they contained is settled — see retireSettledSources. */
const adoptedSources = new Map<string, string>();
/** Recovery must not run before the CURRENT provider's hydrate has settled — a
    replay landing mid-hydrate makes the board show either version. Every entry
    point (mount, retry tick, wake, lease revisit) checks this, so the gate
    cannot be walked around by whichever path happens to fire first.

    It is a GENERATION, not a boolean, because the ledger outlives the provider:
    a plain flag latched open at the first hydrate would stay open across an
    unmount/remount and let a stray timer replay into the NEXT provider's
    still-loading board. */
let providerGeneration = 0;
let hydratedGeneration = -1;
const hydrationSettled = () => hydratedGeneration === providerGeneration;
/** Set by the live provider. Called once a recovery has actually landed, so the
    board can be re-read FROM THE SERVER — which is where the recovered edit now
    is.

    IT IS A REFETCH, NOT A MERGE. A previous revision dispatched the recovered
    blobs straight into state, and that merge kept growing holes: it could insert
    an outbound draft carrying no consolidation link, leaving it solo-committable
    before the link sync had said anything — the exact money path this work is
    forbidden to disturb — and it rendered a previous login's documents on a
    later, more restricted one. Re-reading the server has neither problem: the
    read is RLS-scoped to whoever is signed in now, and it arrives through the
    ordinary hydrate, so the link-lock marker merge applies to it unchanged. */
let onRecovered: (() => void) | null = null;
/** The ledger is mutated imperatively from outside React; the provider
    subscribes so its retry + heartbeat timers can arm and disarm. */
const owedListeners = new Set<() => void>();
function notifyOwed(): void {
  for (const l of owedListeners) {
    try {
      l();
    } catch {
      /* a listener must never break a write path */
    }
  }
}

/** THE ONLY WRITER OF THE SLOT. Writes this PAGE's own key and no other (I1),
    synchronously, so an enqueue is durable before any await.

    RETURNS WHETHER THE LEDGER IS NOW GENUINELY ON DISK — verified by reading
    back exactly what was written, not by the absence of an exception. Adoption
    depends on that answer: removing another page's slot while our own copy is
    only in memory would trade a durable record for a volatile one. */
function persistOwed(): boolean {
  if (typeof window === "undefined") return false;
  let durable = false;
  try {
    if (owedLedger.size === 0) {
      window.localStorage.removeItem(owedSlotKey);
      slotDegraded = false;
      durable = true;
    } else {
      const payload = serializeSlot({ pageId: owedPageId, entries: [...owedLedger.values()] });
      window.localStorage.setItem(owedSlotKey, payload);
      durable = window.localStorage.getItem(owedSlotKey) === payload;
      slotDegraded = false;
    }
  } catch {
    /* Quota, or storage blocked. DEGRADE, NEVER DISCARD (invariant I8): the
       ledger stays complete in memory and keeps retrying for as long as this
       tab lives, and the next successful write restores the crash net. Shedding
       entries to make room would be a silent data loss dressed as housekeeping,
       which is what an earlier draft of this design did. */
    if (!slotDegraded) {
      slotDegraded = true;
      console.warn(
        "[draftDocumentStore] the crash-recovery slot could not be written (storage full or blocked) — unsent edits are held in memory only until this tab closes",
      );
    }
  }
  notifyOwed();
  return durable;
}

function scanSlotItems(): SlotScanItem[] {
  const out: SlotScanItem[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k || !isSlotKey(k)) continue;
      out.push({ key: k, raw: window.localStorage.getItem(k) });
    }
  } catch {
    /* private mode — nothing to scan */
  }
  return out;
}

/** Ask, over the tabs' shared channel, whether anyone still owns these slots.
 *
 *  The lease alone cannot tell "dead" from "alive but not ticking": a
 *  backgrounded tab is timer-throttled to roughly one wake a minute and a
 *  frozen page runs no timers at all, so a purely time-based lease will
 *  eventually declare a live tab dead and start duplicating its writes. A
 *  message handler is not throttled the same way, so a running tab answers this
 *  immediately. Silence after the window is the only evidence accepted. */
function challengeSlotOwners(keys: string[]): Promise<Set<string>> {
  return new Promise((resolve) => {
    const alive = new Set<string>();
    if (keys.length === 0 || typeof BroadcastChannel === "undefined") {
      resolve(alive);
      return;
    }
    let ch: BroadcastChannel;
    try {
      ch = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      resolve(alive);
      return;
    }
    ch.onmessage = (event) => {
      if (event.data?.type === "slot-pong" && typeof event.data.key === "string") {
        alive.add(event.data.key);
      }
    };
    for (const key of keys) {
      try {
        ch.postMessage({ type: "slot-ping", key });
      } catch {
        /* channel closed mid-transition */
      }
    }
    setTimeout(() => {
      try {
        ch.close();
      } catch {
        /* already closed */
      }
      resolve(alive);
    }, CHALLENGE_MS);
  });
}

/** Pick up every unconfirmed write this browser still holds: any page's slot
    whose owner does not answer when asked. Never writes to a slot it does not
    own, never deletes one whose owner replied, and never deletes one it cannot
    read. No clock is consulted anywhere in here. */
async function recoverAbandonedSlots(): Promise<void> {
  if (typeof window === "undefined") return;
  /* THE HYDRATION GATE, checked HERE rather than at one call site. The retry
     tick and the online/visibility wake can both fire before the first hydrate
     resolves, and either would otherwise adopt, guard and drain against a board
     that is still loading. */
  if (!hydrationSettled()) return;
  try {
    /* `docKey` is passed so the parser can refuse any record whose stored key
       disagrees with its own document — such an entry looks up the wrong head,
       so the server's answer never arrives and a committed row replays. */
    const scan = classifySlots<Document>(scanSlotItems(), owedPageId, (d) => docKey(d));

    if (scan.unreadableKeys.length > 0 && !unreadableSlotWarned) {
      /* LEFT IN PLACE, deliberately. A schema skew or one malformed field can
         leave intact document blobs inside a record this parser rejects, and
         deleting it would destroy the only copy of a real edit. An unreadable
         key is inert — nothing replays it — so leaving it costs a few bytes and
         keeps the evidence. */
      unreadableSlotWarned = true;
      console.warn(
        `[draftDocumentStore] ${scan.unreadableKeys.length} unreadable crash-recovery slot(s) left in place rather than deleted — they may still contain unsent edits`,
      );
    }

    /* ASK, do not infer. A page that answers is running and keeps its slot. */
    const answered = await challengeSlotOwners(scan.foreign.map((c) => c.key));
    for (const c of scan.foreign) {
      if (decideAdoption(answered.has(c.key)) === "skip") continue;
      /* Entries remember which slot they came from; that slot is removed later,
         once everything it held has actually been settled. Nothing is deleted
         here, so there is no window in which a durable record is gone and our
         copy is only in memory. */
      /* Registered ONLY if the whole slot was taken. mergeAdopted refuses a
         batch that collides with anything already owed here, and registering a
         slot we only half took would let it be retired — deleting the only
         durable copy of the half we deliberately left. */
      if (mergeAdopted(owedLedger, c.record.entries, nextOwedVersion, c.key)) {
        adoptedSources.set(c.key, c.raw);
      }
    }
    persistOwed();
    retireSettledSources();
  } catch {
    /* storage unavailable — there is nothing to recover from */
  }
}

/** Remove an adopted slot once every entry that came from it is settled, and
    only if it still holds exactly what we adopted. Both halves matter: the
    first means the database has the work, the second means its owner has not
    come back and re-staged. A slot left behind is simply re-adopted; nothing is
    lost by keeping it. */
function retireSettledSources(): void {
  if (typeof window === "undefined" || adoptedSources.size === 0) return;
  for (const [key, raw] of [...adoptedSources]) {
    if (!sourceSettled(owedLedger, key)) continue;
    try {
      if (window.localStorage.getItem(key) === raw) window.localStorage.removeItem(key);
    } catch {
      /* best-effort */
    }
    adoptedSources.delete(key);
  }
}

/** The pre-v2 shared slot, taken once on mount. Staged at time 0 so it never
    outranks anything, kept if it cannot be read, and removed only when our own
    slot is verifiably on disk AND the legacy value is still what we read — an
    old bundle still running can have re-staged into it meanwhile. */
function adoptLegacySlot(): void {
  if (typeof window === "undefined") return;
  try {
    const legacyRaw = window.localStorage.getItem(LEGACY_SLOT_KEY);
    if (legacyRaw === null) return;
    const legacy = parseLegacySlot<Document>(legacyRaw);
    if (legacy.state === "unreadable") {
      if (!unreadableSlotWarned) {
        unreadableSlotWarned = true;
        console.warn(
          "[draftDocumentStore] the pre-upgrade crash-recovery slot could not be read and was left in place — it may still contain unsent edits",
        );
      }
      return;
    }
    if (legacy.state === "empty") {
      if (window.localStorage.getItem(LEGACY_SLOT_KEY) === legacyRaw) {
        window.localStorage.removeItem(LEGACY_SLOT_KEY);
      }
      return;
    }
    if (!mergeAdopted(owedLedger, legacy.entries, nextOwedVersion)) return;
    if (persistOwed() && window.localStorage.getItem(LEGACY_SLOT_KEY) === legacyRaw) {
      window.localStorage.removeItem(LEGACY_SLOT_KEY);
    }
  } catch {
    /* storage unavailable */
  }
}

/** Ask the server what it already knows about every HELD entry, and either
 *  clear it to send or drop the one it has moved past.
 *
 *  Held entries are held out of every drain until this has an ANSWER about
 *  them. If the head query fails they are neither dropped nor sent: they wait
 *  for a load where the server can actually be asked. That is what makes "an
 *  error is not an answer" real — without the hold, the guard would only cover
 *  whichever drain happened to be queued behind it, and the next retry tick
 *  would send the same stale blob unguarded.
 *
 *  TWO KINDS OF HELD ENTRY, one question. `adopted` is a blob out of storage.
 *  `recheck` is a LIVE entry whose claim to be current expired — its send
 *  failed, or its document left the board by a remote cause. Both are being
 *  sent without anybody having asked the server since they were produced, which
 *  is the only thing this guard has ever been about. They differ only in the
 *  send path: a recovered entry ALSO has its consolidation-link decision
 *  stripped, and a live one must never be (a deliberate unlink would silently
 *  become a no-op — the tenth gate's P1). Hence two flags rather than one. */
async function runReplayGuard(): Promise<void> {
  if (!hydrationSettled()) return;
  const held = heldForGuard(owedLedger);
  if (held.length === 0) return;
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return;
    const { fetchDocumentHeads, normaliseDocStatus } = await import(
      "@/lib/supabase/documentsRepo"
    );

    let heads: Map<string, DocumentHead> | null = null;
    try {
      const rows = await fetchDocumentHeads(
        held.map((e) => ({ legacyDocNo: e.doc.doc, entity: String(e.doc.entity) })),
      );
      heads = new Map(
        rows.map((r) => {
          const k = docKey({ doc: r.legacyDocNo, entity: r.entity as Document["entity"] });
          return [k, { key: k, status: r.status, deletedAt: r.deletedAt }];
        }),
      );
    } catch {
      /* A blinded or failed read must not be read as "no such row". */
      heads = null;
    }

    /* Compared on the SERVER-side status, which is what the row actually holds:
       the UI status string is mapped onto the schema's lifecycle whitelist on
       the way in, so anything else would compare two different alphabets. */
    const { replay, drop } = planReplay(held, heads, (d) => normaliseDocStatus(d.status));
    if (replay.length === 0 && drop.length === 0) return; // no answer — stay held
    /* Both halves check KEY, VERSION and provenance. While the head query was
       in flight another recovery — or a live edit — can have replaced v1 with
       v2 under the same key, and dropping v1's key would take v2 with it. */
    const askedAbout = new Map(held.map((e) => [e.key, e.version]));
    for (const k of drop) {
      const cur = owedLedger.get(k);
      if (cur && cur.adopted && cur.version === askedAbout.get(k)) owedLedger.delete(k);
      /* The same rule for a LIVE entry the guard was asked about (`recheck`).
         The server has proved it stale — tombstoned, or moved past — so sending
         it would resurrect a discarded document or drag a committed row back to
         draft. Dropping it is the sanctioned exit I8 already names ("dropped by
         the replay guard because the server proved it stale"); the entry's
         content is superseded either way, and keeping it would mean retrying a
         write we KNOW is destructive, once a minute, forever.
         SAID OUT LOUD, unlike a recovered blob: this one is something the
         operator typed in THIS session, and it is not going to be saved. */
      else if (cur && cur.recheck && cur.version === askedAbout.get(k)) {
        console.warn(
          `[draftDocumentStore] unsaved edit to "${k}" discarded — the document was committed, closed or deleted elsewhere while this write was still queued`,
        );
        owedLedger.delete(k);
      }
    }
    for (const e of replay) {
      const cur = owedLedger.get(e.key);
      if (cur && cur.adopted && cur.version === e.version) cur.guarded = true;
      /* A live entry the server has NOT moved past — the row is absent, or at
         or behind this copy — goes back to being sendable. This is the ordinary
         case: a blip failed the write and nothing else touched the document. */
      else if (cur && cur.recheck && cur.version === e.version) cur.guarded = true;
    }
    persistOwed();
    retireSettledSources();
  } catch {
    /* Supabase wiring optional — everything stays held and owed. */
  }
}

/** Send everything owed, confirming per (document, version).
 *
 *  NEVER REJECTS. Each send is caught on its own so one failure cannot skip the
 *  rest of the batch, and the whole body is wrapped so a thrown link cannot
 *  poison draftsMirrorChain — which every later retry, and every live mirror
 *  pass, is queued behind. */
function drainOwed(): void {
  draftsMirrorChain = draftsMirrorChain.then(async () => {
    try {
      if (owedLedger.size === 0) return;
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      /* "Not configured" is not a confirmation. An earlier revision cleared the
         ledger here to stop a demo build leaking; that destroys unconfirmed
         work on any path where the client is not ready yet, which is the exact
         opposite of this module's job. Leave everything owed. */
      if (!supabaseConfigured()) return;
      const { upsertDocument } = await import("@/lib/supabase/documentsRepo");
      /* Snapshot at drain start. Drains are chained, so this always runs after
         the previous drain's confirmations have applied — no version is sent
         twice by two overlapping drains. */
      const batch = [...owedLedger.values()].filter(isSendable);
      let recoveredLanded = false;
      for (const e of batch) {
        /* Captured BEFORE any await. The entry object itself is replaced when a
           provider unmounts and re-stamps carried debt, and a confirmation must
           be matched against the version that was actually SENT — reading it off
           the object afterwards would see the new one and clear an entry the
           next board has never seen. */
        const sentVersion = e.version;
        /* Both of these mean "the board this write belongs to is not the board
           on screen" — a recovered copy the board has never seen, or work
           carried across a remount whose replacement hydrated without it. */
        const needsBoardRefresh = e.adopted === true || e.needsReconcile === true;
        /* Re-check before sending, not just after. Between the snapshot and
           this line the document may have been DISCARDED (its entry withdrawn)
           — and upsertDocument clears deleted_at, so sending it would resurrect
           a document the operator deleted. It may also have been superseded by
           a newer version, which a later drain is already queued to send. */
        const current = owedLedger.get(e.key);
        if (!current || current.version !== sentVersion) continue;
        /* Belt for anything already in the queue when this rule arrived — a
           recovered slot from an older session, or an entry staged before the
           document was voided. Same reason as the stage-side skip: the server
           refuses a reversed document's upsert, so retrying is pure noise. */
        if (isVoidedFrozenDoc(e.doc as unknown as { status?: unknown; lifecycle?: unknown })) {
          console.debug(`[draftDocumentStore] ${e.key} is voided — not retrying its save (frozen server-side)`);
          withdrawOwed(owedLedger, [e.key]);
          persistOwed();
          continue;
        }
        /* A RECOVERED document goes up without its consolidation link decision.
           A staged blob is older than the server by definition, so an absent
           link in it would reach preserve_doc_consolidation_link as a
           deliberate unlink and destroy a shipment link created after it was
           staged — after which Release can no longer supersede the member and
           the same goods can go out twice. A live edit is unaffected and still
           links and unlinks normally. */
        const base = e.adopted ? stripLinkDecision(e.doc) : e.doc;
        /* Pin the birth book to the mode the edit was typed in, never the mode
           of whichever session is replaying it. An explicit value already on the
           document always wins — this only fills the gap. */
        const d =
          e.bornOfficial !== undefined && typeof base.isBlue !== "boolean"
            ? { ...base, isBlue: e.bornOfficial }
            : base;
        try {
          await upsertDocument({ ...d, id: d.doc, docNo: d.doc });
          /* I2 — clears this exact version, and refuses if a newer one was
             queued while this write was in flight. */
          if (confirmOwed(owedLedger, e.key, sentVersion) && needsBoardRefresh) {
            recoveredLanded = true;
          }
        } catch (err) {
          /* I3 — the entry stays owed. It is now both the staged recovery copy
             and the retry queue: one fact, one place. There is no attempt cap:
             quietly giving up on an unsaved edit while telling nobody is worse
             than retrying once a minute and saying so. */
          console.warn(`[draftDocumentStore] save failed for "${e.key}", still queued:`, err);
          /* BUT THE NEXT ATTEMPT ASKS THE SERVER FIRST. A failed write is the
             start of a wait — 5s, then 10, 20, 40, 60 — and the ladder has no
             cap, so an entry can sit here for as long as the tab lives. In that
             window another device can commit, cancel, release or discard the
             same document, and a retry that finally succeeds would upsert this
             now-stale blob blind: `upsertDocument` clears `deleted_at` for a
             draft, so that resurrects a deliberately discarded document, or
             reverts a committed row to `status='draft'` with its commit stamp
             nulled. Held, not dropped — version-checked, so a newer edit typed
             in the meantime stays sendable at once. */
          markForRecheck(owedLedger, e.key, sentVersion);
        }
        persistOwed();
      }
      retireSettledSources();
      /* A rescued edit is now IN THE DATABASE, and the board is still showing
         the copy it hydrated before that. Re-read rather than merge: the server
         holds both the recovered edit and whatever else has happened since. */
      if (recoveredLanded) onRecovered?.();
    } catch {
      /* Supabase wiring optional, or a chunk failed to load — everything stays
         owed and the retry timer will come back to it. */
    }
  });
}

/* ─── Module categorization ─── *
   OrdersBar is rendered inside one inventory module at a time. It needs
   to know which subtypes are "relevant" to the current module so that,
   e.g., the Carats Orders bar surfaces stone-related drafts but not
   metal/finding drafts. The brief calls these the "module scopes". */

export type DraftModule = "carats" | "gems" | "jewels" | "gd";

/* SCN sits beside CN in every stone-bearing module (added 2026-07-26): it is
   the PURCHASE-side credit note, minted by the consolidation cancel + supplier
   cancellation paths and by reverseIntercompanyTransfer. Without it those
   drafts existed but were invisible on the Orders bar the toast sends the
   operator to — reversal paper nobody could find. */
const MODULE_SUBTYPES: Record<DraftModule, DocSubtype[]> = {
  /* SN retired 2026-05-06 — short-term memos use CO with optional memoExpiry. */
  carats: ["PI", "PS", "CI", "CO", "SI", "PF", "CN", "SCN"],
  gems: ["PI", "PS", "CI", "CO", "SI", "PF", "CN", "SCN"],
  jewels: ["PI", "PS", "CI", "CO", "SI", "PF", "CN", "SCN", "WO"],
  gd: ["SI", "PF", "CO", "CI"],
};

/* ─── State shape ─── */

type DraftState = {
  drafts: Document[];
  seeded: boolean;
};

function initState(): DraftState {
  /* Live-only board (2026-06-26, Ife): the demo draft seed is HIDDEN — the board
     renders only real AI/operator drafts (hydrated from the DB by MovementConsumer).
     The seed stays in src/data/documents.ts (documentsData) as backup + structure
     reference. To show the demo again, restore:
       drafts: documentsData.filter(d => d.lifecycle === "draft")
                            .map(d => ({ ...d, lineItems: d.lineItems ? [...d.lineItems] : [] })) */
  return { drafts: [], seeded: true };
}

/* The legacy-blob migration (readLegacyDraftBlob + migrate-up loop) was removed
   2026-07-09 (Ife). It read the pre-DB "sprks.drafts.v4" cache and upserted every
   draft in it to the DB on each mount — which re-leaked seed dummies, because
   upsertDocument clears deleted_at and so RESURRECTED any purged seed row. The
   mirror-failure it rescued (a movement_kind CHECK violation) is long fixed and
   the blob self-evicted on success, so the rescue path was now pure dead weight
   guarding nothing but the leak. Mount hydrates straight from the DB; resetAll()
   still purges any stale blob from localStorage. */

/* ─── Actions ─── */

type DraftAction =
  | { type: "HYDRATE"; state: DraftState }
  | { type: "CREATE_DRAFT"; doc: Document }
  | { type: "CREATE_COMMITTED_DOC"; doc: Document }
  | { type: "UPDATE_DRAFT"; docNo: string; updates: Partial<Document>; entity?: Document["entity"] }
  | { type: "ADD_LINE_ITEM"; docNo: string; line: DocumentLineItem }
  | { type: "REMOVE_LINE_ITEM"; docNo: string; lineNo: number }
  | { type: "UPDATE_LINE_ITEM"; docNo: string; lineNo: number; updates: Partial<DocumentLineItem> }
  | { type: "UPDATE_COUNTERPARTY"; docNo: string; contact: string; contactId?: number }
  | { type: "COMMIT_DRAFT"; docNo: string; isBlue?: boolean }
  | { type: "MARK_SPLIT_COMMITTED"; docNo: string; siblingDocs: string[] }
  | { type: "DISCARD_DRAFT"; docNo: string }
  | { type: "MARK_PHYSICAL_ARRIVED"; docNo: string; by: string }
  | { type: "MATCH_LINE"; docNo: string; lineNo: number; matchedBy: string; matchConfidence: number }
  | { type: "SET_SHIPMENT"; docNo: string; shipment: Shipment }
  | { type: "RESET" };

/* Document money total — single source of truth, mirrors the formula in
   DocumentBuilder's render body. `amountNum` was historically left at 0 on
   runtime-created drafts (it was only ever recomputed for display, never
   written back), so committed sales had no document-level total: Record
   payment, open-balance rollups, and value/insurance displays all read 0.
   The builder keeps amountNum synced via this helper, and COMMIT_DRAFT
   falls back to it for any non-builder creation path.
   `defaultVatRate` resolves the entity default when the draft never set an
   explicit vatRate; pass 0 when no profile is at hand. */
type ComputeDocInput = {
  lineItems?: DocumentLineItem[];
  discountIsPct?: boolean;
  discountPct?: number;
  discountAmount?: number;
  shippingCost?: number;
  bankCharges?: number;
  vatRegime?: string;
  vatRate?: number;
  marginBasis?: number;
  /* Belgian jewelry VAT split (round 4) — entity gates it to OJ;
     stoneSupplySubtotal is the declared stone-supply portion. */
  entity?: string;
  stoneSupplySubtotal?: number;
  /* "VAT treatment not decided yet" — see Document.vatUnresolved. */
  vatUnresolved?: boolean;
};

/* Shared math kernel — used by total + vat helpers so both stay in lockstep.
   Returns the discrete pieces the PDF + preview need. Exported since round 4
   so DocumentBuilder's money section reads the SAME kernel instead of a
   drifting inline copy. */
export function computeDocumentMoney(d: ComputeDocInput, defaultVatRate = 0): {
  subtotal: number;
  discountAmount: number;
  shippingCost: number;
  bankCharges: number;
  vatRegime: string;
  vatRate: number;
  taxableBase: number;
  vatAmount: number;
  grandTotal: number;
} {
  const subtotal = (d.lineItems ?? []).reduce((s, li) => s + (li.amount ?? 0), 0);
  const discountIsPct = !!d.discountIsPct;
  const discountPct = Number(d.discountPct ?? 0);
  const discountAmount = discountIsPct
    ? Math.round(subtotal * discountPct) / 100
    : Number(d.discountAmount ?? 0);
  const shippingCost = Number(d.shippingCost ?? 0);
  const bankCharges = Number(d.bankCharges ?? 0);
  const vatRegime = d.vatRegime ?? "standard";
  /* An UNRESOLVED document has no VAT treatment yet and must not be given one:
     no rate is materialised and no VAT is charged until an operator states the
     regime (see Document.vatUnresolved). Falling through to defaultVatRate here
     is exactly what turned "we don't know this supplier's VAT status" into a
     21% GL row. The commit is blocked separately by documentCommitErrors, so
     this can never quietly post as a genuine 0%-rated document. */
  const vatUnresolved = vatTreatmentUnresolved(d);
  const vatRate = vatUnresolved ? 0 : Number(d.vatRate ?? defaultVatRate ?? 0);
  const marginBasis = Number(d.marginBasis ?? 0);
  const standardTaxableBase = subtotal - discountAmount + shippingCost + bankCharges;
  const marginTaxableBase = Math.max(0, subtotal - marginBasis);
  const taxableBase = vatRegime === "margin" ? marginTaxableBase : standardTaxableBase;
  /* Zero-rated regimes (intra-EU reverse charge + export) show "VAT 0%"
     on the invoice — never multiply by the stored vatRate even if one
     lingers on the draft from a regime switch. Margin scheme also nets
     to zero shown on the invoice (VAT is implicit, not itemized). */
  const effectiveVatRate =
    vatUnresolved ||
    vatRegime === "intra-eu-rc" ||
    vatRegime === "export" ||
    vatRegime === "margin"
      ? 0
      : vatRate;
  /* Belgian jewelry VAT split (round 4, old-SPRKS parity): on an OJ doc
     with jewelry lines + a declared stone-supply portion, VAT applies to
     the STONE SUPPLY only — fabrication is exempt (Art. 44 §1 WBTW). The
     helper returns null unless the doc data actually carries the
     breakdown, so every other doc keeps the full-base math below. The
     stone base is additionally clamped to the standard taxable base so a
     discount can never push VAT above what the invoice itself charges. */
  const split = jewelryVatSplit(
    {
      entity: d.entity as Document["entity"],
      vatRegime: d.vatRegime as Document["vatRegime"],
      vatRate: d.vatRate,
      stoneSupplySubtotal: d.stoneSupplySubtotal,
      subtotal,
      lineItems: d.lineItems,
    },
    defaultVatRate,
  );
  const vatBase =
    split && vatRegime === "standard"
      ? Math.min(split.stoneSupply, Math.max(0, standardTaxableBase))
      : taxableBase;
  const vatAmount = Math.round(vatBase * effectiveVatRate * 100) / 100;
  const grandTotal =
    vatRegime === "margin"
      ? Math.round(standardTaxableBase * 100) / 100
      : Math.round((standardTaxableBase + vatAmount) * 100) / 100;
  return {
    subtotal,
    discountAmount,
    shippingCost,
    bankCharges,
    vatRegime,
    vatRate,
    taxableBase,
    vatAmount,
    grandTotal,
  };
}

export function computeDocumentTotal(d: ComputeDocInput, defaultVatRate = 0): number {
  return computeDocumentMoney(d, defaultVatRate).grandTotal;
}

/* Companion to computeDocumentTotal — returns the live VAT amount so the
   PDF preview + commit-time persist write the same value the form shows.
   Before this helper, vatAmount was only computed inline in the builder
   render and never stored, so the right-pane preview's VAT line read
   doc.vatAmount as 0 even when Charge VAT was on. */
export function computeDocumentVatAmount(d: ComputeDocInput, defaultVatRate = 0): number {
  return computeDocumentMoney(d, defaultVatRate).vatAmount;
}

/* True when `next` differs from `prev` in NOTHING BUT the fail-closed link
   marker — i.e. the only thing that happened locally is that this device
   stamped or lifted its own "couldn't verify the link" flag.

   WHY THE MIRROR MUST SKIP THOSE (round-4 review). The marker is device-local
   state with no server meaning, but stamping it mutates the draft object, so the
   diff-mirror saw a changed doc and upserted the ENTIRE blob. On a stale tab
   that blob is stale: a purely local flag-flip could therefore overwrite another
   tab's newer committed state — a write with nothing to write, carrying old data
   as a passenger.

   Deliberate link/unlink is untouched. A real shipment id going on or coming off
   never involves the marker on either side, so it still mirrors immediately;
   only a marker-to/from transition can qualify. And any doc that changed for a
   real reason as well fails this test and mirrors as before, so no edit is
   dropped. */
export function onlyLinkVerificationChanged(prev: Document, next: Document): boolean {
  const pv = prev.consolidationId;
  const nv = next.consolidationId;
  if (pv === nv) return false;
  if (pv !== CONSOLIDATION_LINK_UNVERIFIED && nv !== CONSOLIDATION_LINK_UNVERIFIED) return false;
  const a = prev as unknown as Record<string, unknown>;
  const b = next as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k === "consolidationId") continue;
    /* Reference equality is the right test: every reducer path spreads the
       previous draft, so an untouched field keeps its identity. Anything that
       genuinely changed — including a nested edit — fails here and mirrors. */
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/* Should the diff-mirror SKIP this doc? Only when the sole difference is the
   device-local verification flag AND this doc has no write still owed.

   The second half is what makes it safe (round-4 review, fourth pass). The diff
   baseline advances optimistically the moment a pass starts, so a real edit whose
   upsert is queued — or which failed, since the failure is swallowed — already
   looks like the past. A marker stamped in that window (likely: one outage causes
   both) made the next pass look marker-only and the recovery slot was cleared
   with it, so the operator's edit existed nowhere. An unconfirmed doc is always
   re-sent, which also gives that swallowed failure a retry it never had. */
export function shouldSkipMirror(prev: Document | undefined, next: Document): boolean {
  if (!prev) return false;
  return onlyLinkVerificationChanged(prev, next);
}

/* Doc numbers REPEAT across BR / OJ / GD, so any per-document key carries the
   book. Kept because the hydrate merge and the link sync both need it. */
export function docKey(d: Pick<Document, "doc" | "entity">): string {
  return `${d.entity}::${d.doc}`;
}

/* ─── Reducer ─── */

export function reducer(state: DraftState, action: DraftAction): DraftState {
  switch (action.type) {
    case "HYDRATE": {
      /* MERGE, don't replace (round-4 review). HYDRATE used to swap the whole
         state in, which quietly erased this device's fail-closed link markers.
         The marker means "we could NOT confirm with the server whether this
         draft belongs to a shipment, so its solo commit is blocked here" — and
         both HYDRATE sources can arrive carrying no marker: a cross-tab
         BroadcastChannel sync from a tab that never ran the link check, and a DB
         hydrate (the DB is never allowed to hold the marker at all). Either one
         unblocked the draft with no server proof of anything, which is the exact
         direction this code may never fail in.

         So a local marker is re-applied on top — UNLESS the incoming copy
         carries a REAL link, which is strictly better information and locks the
         draft anyway. Nothing pins the marker permanently: the link sync clears
         it the moment it gets an authoritative answer. */
      /* Keyed by ENTITY AND doc number, never the number alone (round-4 review,
         second pass): doc numbers REPEAT across BR / OJ / GD, so a bare doc-no
         key would re-apply BR's marker onto OJ's unrelated namesake and block a
         draft that was never in question. Same keying the link sync itself
         uses. */
      const marked = new Set(
        state.drafts
          .filter((d) => d.consolidationId === CONSOLIDATION_LINK_UNVERIFIED)
          .map((d) => `${d.entity}::${d.doc}`),
      );
      if (marked.size === 0) return action.state;
      return {
        ...action.state,
        drafts: action.state.drafts.map((d) =>
          /* Only onto an incoming LIVE DRAFT (round-4 review, fourth pass). If
             another tab has since COMMITTED this document, re-stamping the marker
             put a draft-only lock on a non-draft — and the link sync only looks at
             drafts, so nothing could ever clear it again. It would have polled
             forever and stayed blocked until reload. */
          marked.has(`${d.entity}::${d.doc}`) && !d.consolidationId && d.lifecycle === "draft"
            ? { ...d, consolidationId: CONSOLIDATION_LINK_UNVERIFIED }
            : d,
        ),
      };
    }

    case "CREATE_DRAFT":
      return { ...state, drafts: [action.doc, ...state.drafts] };

    case "CREATE_COMMITTED_DOC":
      /* Auto-generated docs (e.g. Stock List ST issued by reconciliation
         close-run) bypass the draft cycle — they're system-emitted audit
         artifacts, not user-edited working docs. */
      return { ...state, drafts: [action.doc, ...state.drafts] };

    case "UPDATE_DRAFT":
      return {
        ...state,
        drafts: state.drafts.map((d) =>
          /* `entity` is OPTIONAL and narrows the match (round-4 review, third
             pass). Doc numbers REPEAT across BR / OJ / GD, so matching on the
             number alone writes the update into every book's namesake at once.
             For most fields that is merely wrong; for the consolidation lock it
             is dangerous — one book's "released, stay locked" answer landed on
             another book's unrelated draft, and that draft's own "no link"
             answer then came back and unlocked the released one. Callers that
             know which book they mean pass it; every existing caller keeps the
             old doc-number-only behaviour. */
          d.doc === action.docNo && (!action.entity || d.entity === action.entity)
            ? { ...d, ...action.updates }
            : d,
        ),
      };

    case "ADD_LINE_ITEM":
      return {
        ...state,
        drafts: state.drafts.map((d) => {
          if (d.doc !== action.docNo) return d;
          /* Snapshot the item's acquisition cost onto the line at add-time so
             the accounting cascade can book COGS + relieve inventory/memo at
             cost on a sale. No-op when no cost basis is known (diamonds). */
          const lineItems = [...(d.lineItems ?? []), stampLineCost(action.line)];
          return { ...d, lineItems, items: summarizeLines(lineItems) };
        }),
      };

    case "REMOVE_LINE_ITEM":
      return {
        ...state,
        drafts: state.drafts.map((d) => {
          if (d.doc !== action.docNo) return d;
          const lineItems = (d.lineItems ?? []).filter((l) => l.lineNo !== action.lineNo);
          return { ...d, lineItems, items: summarizeLines(lineItems) };
        }),
      };

    case "UPDATE_LINE_ITEM":
      return {
        ...state,
        drafts: state.drafts.map((d) => {
          if (d.doc !== action.docNo) return d;
          const lineItems = (d.lineItems ?? []).map((l) =>
            l.lineNo === action.lineNo ? { ...l, ...action.updates } : l,
          );
          return { ...d, lineItems };
        }),
      };

    case "UPDATE_COUNTERPARTY":
      return {
        ...state,
        drafts: state.drafts.map((d) =>
          d.doc === action.docNo
            ? {
                ...d,
                contact: action.contact,
                contactId: action.contactId,
                /* A late-interest rate agreed with contact A must never ride
                   silently onto contact B: switching to a DIFFERENT contact
                   resets the trigger to inherit (the pick handler re-stamps
                   the new contact's rate when they carry one). Same-contact
                   renames keep the choice. */
                ...(d.contactId !== undefined && action.contactId !== undefined && d.contactId !== action.contactId
                  ? { lateInterestMonthlyRate: undefined }
                  : {}),
              }
            : d,
        ),
      };

    case "COMMIT_DRAFT": {
      const target = state.drafts.find((d) => d.doc === action.docNo);
      if (!target) return state;
      /* Safety net for any creation path that didn't keep amountNum synced
         (the builder does, via computeDocumentTotal). Without a document-
         level total, Record payment silently no-ops and balance rollups
         read 0. Only fills when still unset so we never clobber a real total. */
      const amountNum =
        target.amountNum && target.amountNum !== 0
          ? target.amountNum
          : computeDocumentTotal(target);
      /* `val` is the formatted money string the document list + detail
         render; keep it in lockstep with amountNum (it was stuck at "—"). */
      const val =
        amountNum > 0
          ? fmtAcct(amountNum, (target.amountCurrency ?? "USD") as CurrencyCode)
          : (target.val ?? "—");
      const updated = {
        ...target,
        amountNum,
        val,
        /* The caller's dual-book snapshot rides on the committed doc so the
           mirror's upsert stamps the row's BIRTH colour from the same instant
           as the GL pair and (on a release) the custody events — not from the
           live mode at whatever moment the debounced mirror pass runs. Only
           set when the committer passed one; hydrated docs never carry it. */
        ...(action.isBlue !== undefined ? { isBlue: action.isBlue } : {}),
        lifecycle: "committed" as DocLifecycle,
        status: "Committed",
        /* THE MOMENT IT WENT ON THE BOOKS. This is the only place in the app
           where "now" is the truthful answer to when a document was
           committed, so it is the only place allowed to mint the stamp (see
           logic/documents/commitSignal). Everything downstream — the mirror,
           a status patch, and the doc-gated Bought/Sold join — passes it
           through; the column had never been written by anything until now. */
        ...lifecycleStamps({ ...target, status: "Committed" }, { mint: true }),
        /* Replace the draft actions (Edit/Commit/Discard) with the
           subtype-appropriate post-commit action set so CI gets the
           Convert/Return/Extend buttons, SN gets Convert memo / Return memo, etc. */
        actions: defaultActions(target.subtype),
      };

      return {
        ...state,
        drafts: state.drafts.map((d) => (d.doc === action.docNo ? updated : d)),
      };
    }

    case "DISCARD_DRAFT":
      return { ...state, drafts: state.drafts.filter((d) => d.doc !== action.docNo) };

    case "MARK_SPLIT_COMMITTED": {
      /* Mark parent draft as split-committed, link siblings, preserve for audit. */
      return {
        ...state,
        drafts: state.drafts.map((d) =>
          d.doc === action.docNo
            ? {
                ...d,
                lifecycle: "split-committed" as DocLifecycle,
                status: "Split-committed",
                siblingDocs: action.siblingDocs,
                actions: ["View"],
              }
            : d,
        ),
      };
    }

    case "MARK_PHYSICAL_ARRIVED": {
      const nowISO = new Date().toISOString();
      return {
        ...state,
        drafts: state.drafts.map((d) => {
          if (d.doc !== action.docNo) return d;
          const lineItems = (d.lineItems ?? []).map((l) =>
            l.status === "expected" || !l.status
              ? { ...l, status: "arrived" as LineItemStatus }
              : l,
          );
          return {
            ...d,
            physicalArrived: true,
            physicalArrivedAt: nowISO,
            reconciledBy: action.by,
            lineItems,
          };
        }),
      };
    }

    case "MATCH_LINE": {
      const nowISO = new Date().toISOString();
      return {
        ...state,
        drafts: state.drafts.map((d) => {
          if (d.doc !== action.docNo) return d;
          const lineItems = (d.lineItems ?? []).map((l) =>
            l.lineNo === action.lineNo
              ? {
                  ...l,
                  status: "matched" as LineItemStatus,
                  matchedAt: nowISO,
                  matchedBy: action.matchedBy,
                  matchConfidence: action.matchConfidence,
                }
              : l,
          );
          /* If all lines matched, stamp reconciledAt on the doc */
          const allMatched =
            lineItems.length > 0 &&
            lineItems.every((l) => l.status === "matched");
          return {
            ...d,
            lineItems,
            reconciledAt: allMatched ? nowISO : d.reconciledAt,
          };
        }),
      };
    }

    case "SET_SHIPMENT": {
      return {
        ...state,
        drafts: state.drafts.map((d) =>
          d.doc === action.docNo ? { ...d, shipment: action.shipment } : d,
        ),
      };
    }

    case "RESET":
      return initState();

    default:
      return state;
  }
}

/* ─── Helpers ─── */

function summarizeLines(lines: DocumentLineItem[]): string {
  if (lines.length === 0) return "Empty draft";
  if (lines.length === 1) return lines[0].description;
  return `${lines.length} items`;
}


/* ─── Context ─── */

type DraftCtx = {
  drafts: Document[];
  /** True until the first DB hydrate resolves — drives the board's loading
      skeleton so it never flashes an empty/stale state while drafts load. */
  hydrating: boolean;
  /** True when that first hydrate FINISHED WITHOUT loading the working set —
      the fetch threw and the catch below swallows it, landing on an empty
      store with hydrating=false. Without this flag a failed load is
      indistinguishable from "there are no drafts", which is a money bug for
      any caller that reads ABSENCE as a decision (consolidation Release picks
      its doc type from the linked members; Cancel unlinks them) — it would
      silently act on an empty list. Callers that only DISPLAY drafts can keep
      ignoring it. */
  hydrateFailed: boolean;
  /** The working set is loaded and authoritative — the flag to gate any
      absence-reading decision on. False while hydrating AND after a failure. */
  hydratedOk: boolean;

  /* Selectors */
  draftsForEntity: (entity: DocEntity) => Document[];
  draftsForModule: (entity: DocEntity, module: DraftModule) => Document[];
  draftCountForEntity: (entity: DocEntity) => number;
  draftCountForModule: (entity: DocEntity, module: DraftModule) => number;
  getDraft: (docNo: string) => Document | undefined;
  draftsByDirection: (entity: DocEntity, direction: DocDirection | "all") => Document[];

  /* Mutations */
  createDraft: (params: {
    subtype: DocSubtype;
    entity: DocEntity;
    contact?: string;
    contactId?: number;
    /** The contact's uuid, for the surfaces that resolve a customer that way
        (a consolidation Release names its client from the live contact list —
        see logic/documents/counterpartyLookup). */
    counterpartyUuid?: string;
    /** OUR OWN OTHER COMPANY as the counterparty — set by the internal
        creators (intercompany transfer, fulfillment pair, paired
        consignment) that know the other side is an entity rather than a
        contact. A booking document needs a record, and this is one. */
    counterpartyEntity?: DocEntity;
    linkedJobId?: string;
    /** Override the doc's stated currency. Carats-stone customer docs pass
        "USD" (Rapaport-derived asks) instead of the entity default, so the
        document TOTAL/header matches the USD line items. */
    currency?: Document["amountCurrency"];
    /** Dual-book birth colour: pins the draft's FIRST mirror to the caller's
        sampled book (a release pins doc + GL + custody events to one
        instant). Omitted → the mirror stamps the live mode, as ever. */
    isBlue?: boolean;
  }) => Document;
  /** Add a fully-formed committed doc to the store, bypassing the
      draft → commit cycle. For system-emitted audit artifacts
      (e.g. Stock List ST from reconciliation close-run, future
      Write-Off WF docs). The caller supplies a complete Document
      object via createDocument() in src/data/documents.ts. */
  createCommittedDocument: (doc: Document) => Document;
  /** Adopt an EXISTING draft row (seed / db-mirrored) into the live
      store so the workspace editor can open it — keeps its doc number
      and every field. No-op if the store already holds it. Without
      this, a draft that wasn't born in this browser was a read-only
      dead end ("not available to edit"). */
  adoptDraft: (doc: Document) => void;
  /* `entity` narrows the write to ONE book — doc numbers repeat across BR / OJ /
     GD. Omit it and the update lands on every namesake, the old behaviour. */
  updateDraft: (docNo: string, updates: Partial<Document>, entity?: Document["entity"]) => void;
  addLineItem: (docNo: string, line: Omit<DocumentLineItem, "lineNo"> & { lineNo?: number }) => void;
  removeLineItem: (docNo: string, lineNo: number) => void;
  updateLineItem: (docNo: string, lineNo: number, updates: Partial<DocumentLineItem>) => void;
  updateCounterparty: (docNo: string, contact: string, contactId?: number) => void;
  /** Commit a draft. opts.isBlue: dual-book snapshot from the caller — the GL
      cascade stamps its pair with this instead of re-reading the live mode
      seconds later (a release passes the same snapshot to its stone events,
      so one mid-flight mode flip can't split a single release across books). */
  commitDraft: (docNo: string, opts?: { isBlue?: boolean }) => Document | undefined;
  discardDraft: (docNo: string) => void;
  resetAll: () => void;

  /* ─── pipeline-br.md extensions ─── */
  /** Split one draft into multiple commits. `buckets` maps a target
      subtype to the line numbers to move to that subtype. Lines not
      in any bucket are discarded (or stay in "keep in stock" bucket
      if listed with subtype === null via a reserved bucket). Returns
      the array of newly-committed doc numbers. */
  splitCommitDraft: (
    docNo: string,
    buckets: Array<{ subtype: DocSubtype; lineNos: number[] }>,
  ) => { docs: string[] };
  /** Mark the physical goods as having arrived (inbound drafts). */
  markPhysicalArrived: (docNo: string, by?: string) => void;
  /** Record a per-line physical match (RFID / photo / manual). */
  matchLine: (
    docNo: string,
    lineNo: number,
    matchedBy: string,
    matchConfidence?: number,
  ) => void;
  /** Update shipment sub-object on an outbound committed doc. */
  setShipment: (docNo: string, shipment: Shipment) => void;
  /** Convenience: flip shipment status through its 3 states. */
  advanceShipment: (docNo: string, to: ShipmentStatus, signedBy?: string) => void;

  /* Inventory helpers — used by integrating screens to surface
     pendingOutOn flags on rows. Returns the doc number a given
     inventory ID is reserved on, or undefined. */
  getPendingOutOnForItem: (itemId: string) => string | undefined;
  /** Inbound mirror: get the draft PI/PS/CI a stone is expected on. */
  getPendingInOnForItem: (itemId: string) => string | undefined;
};

const Ctx = createContext<DraftCtx | null>(null);

/* ─── Provider ─── */

export function DraftDocumentProvider({ children }: { children: ReactNode }) {
  /* Always start empty; the DB-hydrate effect below fills the store from
     Supabase on mount. No localStorage read — the DB is the source of truth. */
  const [state, dispatch] = useReducer(reducer, undefined, initState);

  /* True until the first DB hydrate resolves. Lets the board show a loading
     skeleton instead of a bare empty state (or, in the old localStorage world,
     a flash of stale cached cards) while the live drafts load. */
  const [hydrating, setHydrating] = useState(true);
  /* Did that first hydrate actually LOAD the working set? Tracked apart from
     `hydrating` because the effect below swallows a fetch failure and clears
     the skeleton either way — see the DraftCtx.hydrateFailed note. */
  const [hydrateFailed, setHydrateFailed] = useState(false);

  const channelRef = useRef<BroadcastChannel | null>(null);
  const isRemoteUpdate = useRef(false);

  /* Diff-mirror to Supabase. Tracks the previous drafts array by doc-no
     and upserts any that changed identity (added or mutated). Skips on
     remote updates (BroadcastChannel sync from another tab — already
     persisted). Wired 2026-05-14 overnight pass; mirrors the
     DeskStore.documents diff-effect pattern. */
  const prevDraftsRef = useRef<Document[]>(state.drafts);
  const mirrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* ENQUEUE — the diff's only job. Every document that really changed since the
     PREVIOUS RENDER is written into the owed ledger and the crash slot
     SYNCHRONOUSLY, before any await, so a tab killed in the next millisecond
     still has a recovery copy on disk. (The old code recorded owed writes
     inside a queued callback that could sit behind a network write for
     seconds — round-4 review, fifth pass.)

     There is no "diff base that only advances when a pass runs" any more. The
     ledger dedupes by document and keeps the LATEST version, so a burst of
     keystrokes still mirrors as one write, and no edit can be lost to a
     baseline that moved on without it. */
  const stageChanges = useCallback((prev: Document[], next: Document[]) => {
    const bornOfficial = readOfficialMode();
    /* Book-qualified, always: doc numbers repeat across BR / OJ / GD, and a
       bare-number map hands one book's draft the OTHER book's baseline. */
    const prevByKey = new Map(prev.map((d) => [docKey(d), d]));
    const nextKeys = new Set<string>();
    let touched = false;

    for (const d of next) {
      const k = docKey(d);
      nextKeys.add(k);
      const p = prevByKey.get(k);
      if (p === d) continue;
      /* A device-local link-verification flip has nothing to persist, and
         persisting it would push this tab's whole (possibly stale) blob over a
         newer one. Unchanged from the link-lock work — and it is now safe
         standalone, because a doc with a write still owed is re-sent from the
         LEDGER regardless of what the diff decides (invariant I6). */
      if (shouldSkipMirror(p, d)) continue;
      /* A VOIDED document is frozen server-side and can never be upserted
         again — queueing it only buys a 400 and an endless retry. Drop it, and
         withdraw anything already owed for it: a document voided MID-session
         was queued while it was still live, and that entry would keep firing
         after the void. */
      if (isVoidedFrozenDoc(d as unknown as { status?: unknown; lifecycle?: unknown })) {
        if (owedLedger.has(k)) {
          console.debug(`[draftDocumentStore] ${k} is voided — dropping its queued save (frozen server-side)`);
          if (withdrawOwed(owedLedger, [k])) touched = true;
        }
        continue;
      }
      /* The dual-book mode is captured WITH the edit. `is_blue` is stamped at
         first write, so a recovered document would otherwise be born into
         whatever mode the session that replays it happens to be in — an edit
         typed in red, replayed later by an official session, would land on the
         official books. */
      enqueueOwed(owedLedger, k, d, nextOwedVersion(), bornOfficial);
      touched = true;
    }

    /* WITHDRAW — a document that left this tab's board must not be re-sent.
       upsertDocument clears deleted_at, so replaying a discarded document
       RESURRECTS it (the same resurrection that got the legacy-blob migration
       deleted in 2026-07-09). Dev survives this only because its slot is wiped
       by the next completing pass; this ledger keeps entries for minutes. An
       ADOPTED entry is never withdrawn here — it was never on this board. */
    const removed: string[] = [];
    for (const k of prevByKey.keys()) if (!nextKeys.has(k)) removed.push(k);
    if (removed.length > 0 && withdrawOwed(owedLedger, removed)) touched = true;

    if (touched) persistOwed();
  }, []);

  /* Flush whatever is owed. Stable (no state) so the remote-update branch, the
     unload flush and the retry timer all share one path. */
  const runMirrorPassNow = useCallback(() => {
    if (mirrorTimerRef.current) {
      clearTimeout(mirrorTimerRef.current);
      mirrorTimerRef.current = null;
    }
    drainOwed();
  }, []);
  useEffect(() => {
    if (isRemoteUpdate.current) {
      isRemoteUpdate.current = false;
      /* A DB hydrate / cross-tab sync is not a local edit — but a debounced
         LOCAL pass may still be pending: flush it FIRST so those edits reach
         the DB, THEN align the baseline so the next real edit diffs against the
         synced state, never the empty pre-hydrate snapshot (which would
         re-upsert every row).

         The flush is now a no-op when nothing is owed, and it can no longer
         DROP anything: a pending local edit lives in the ledger, not in a diff
         baseline this line is about to overwrite. */
      /* An owed document NOT on the board we were just handed is one this tab
         can no longer vouch for: HELD until the server's own head answers —
         never withdrawn on a sync, never sent blind. Before the flush, so
         nothing drains back over a fresh remote tombstone. Why held and not
         withdrawn: see recheckMissing. */
      const onBoard = new Set(state.drafts.map((d) => docKey(d)));
      if (recheckMissing(owedLedger, onBoard).length > 0) persistOwed();
      runMirrorPassNow();
      /* NOTHING IS CONFIRMED HERE. An earlier revision dropped an owed entry
         when the incoming copy looked further along. Wrong: a sync carries
         another tab's IN-MEMORY state, which may itself be unpersisted, so it
         confirms nothing — and acting on it could erase the only unsent copy
         either tab held. The head check above is where that judgement lives. */
      prevDraftsRef.current = state.drafts;
      return;
    }
    /* STAGE BEFORE BROADCASTING. A peer that receives this sync treats it as a
       remote update and does NOT stage it, so until the write below has landed
       in the ledger the edit exists in no durable place at all — and a tab
       killed between the two lines would lose it. Cheap, synchronous, and it
       closes the window entirely. */
    if (prevDraftsRef.current !== state.drafts && typeof window !== "undefined") {
      stageChanges(prevDraftsRef.current, state.drafts);
    }

    /* Cross-tab echo via BroadcastChannel (NOT localStorage). Guard against the
       Strict-Mode double-mount race where the channel is mid-close. */
    try {
      channelRef.current?.postMessage({ type: "sync", state });
    } catch {
      /* channel closed mid-transition — no-op */
    }

    /* Supabase is the SOLE persistence — diff against last snapshot, upsert what
       changed. Fire-and-forget BUT strictly ordered: passes chain on a module
       queue so two overlapping runs can never interleave their writes. Without
       the chain, a slow earlier pass (draft edit) could land AFTER the commit
       pass and revert the server row to draft — the committed invoice then
       re-hydrated as an editable draft on every device (seen live 2026-07-02
       on the parcels walk; re-committing it is what the parcel idempotency
       guard protects against).

       DEBOUNCED for pure edits (500ms trailing): typing in the sale editor
       used to upsert the full document on EVERY keystroke — 2 requests per
       key, each echoing a realtime event that made three surfaces re-download
       the documents table (2026-07-07 perf audit). Every render still ENQUEUES
       what changed, and the ledger keeps only the latest version per document,
       so a burst of keystrokes reaches the DB as ONE write and no edit can be
       dropped. Only the SEND is debounced. A STATUS change (commit / discard /
       void) flushes IMMEDIATELY, keeping the commit-durability window exactly
       as before. */
    if (prevDraftsRef.current !== state.drafts && typeof window !== "undefined") {
      /* A structural change (commit / discard / void / adopt / create /
         remove) flushes IMMEDIATELY — the commit-durability window stays
         exactly as before. Pure field edits (typing) take the 500ms trailing
         debounce. */
      const statusChanged = (() => {
        if (prevDraftsRef.current.length !== state.drafts.length) return true;
        /* Book-qualified, like every other key here. On a bare doc number, a
           BR / OJ namesake supplies the comparison and a real commit can be
           routed through the 500 ms debounce instead of flushing at once. */
        const prevByDoc = new Map(prevDraftsRef.current.map((d) => [docKey(d), d]));
        for (const d of state.drafts) {
          const p = prevByDoc.get(docKey(d));
          if (!p) return true; // new doc — mirror promptly (adopt/create)
          if (p.status !== d.status) return true;
        }
        return false;
      })();
      if (mirrorTimerRef.current) clearTimeout(mirrorTimerRef.current);
      if (statusChanged) {
        runMirrorPassNow();
      } else {
        mirrorTimerRef.current = setTimeout(() => {
          mirrorTimerRef.current = null;
          runMirrorPassNow();
        }, 500);
      }
    }
    prevDraftsRef.current = state.drafts;
  }, [state, runMirrorPassNow, stageChanges]);

  /* ── Crash recovery ──────────────────────────────────────────────────────
     Pick up every unconfirmed write this browser still holds — this tab's own
     slot from a previous life, plus any other tab's slot whose owner stopped
     heartbeating — and re-send what the server has not moved past.

     ORDERING IS DELIBERATE. This waits for the first hydrate to settle. Before,
     the replay and the hydrate raced: a replay could write while the hydrate
     was in flight, and the board could end up showing either version. Live
     edits are unaffected — the ledger is live from the first keystroke; only
     the REPLAY waits. */
  const replayedRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (hydrating || replayedRef.current) return;
    replayedRef.current = true;
    /* Opens the gate every other recovery path checks — for THIS provider
       generation only, so a stray timer from a previous one cannot replay into
       a board that is still loading. */
    hydratedGeneration = generationRef.current;
    adoptLegacySlot();
    void recoverAbandonedSlots()
      .then(() => runReplayGuard())
      .finally(() => drainOwed());
  }, [hydrating]);

  /* The retry loop — invariant I3. Anything owed is re-sent until the database
     confirms it, WITHOUT the document having to change again. Dev had no retry
     at all: the failure was swallowed and the diff baseline had already moved
     past it.

     It depends on a BOOLEAN — "is anything owed" — never on the drafts array.
     A drafts dependency tore this timer down on every keystroke, so continuous
     typing postponed the retry indefinitely (round-4 review, fourth pass). It
     re-arms itself rather than re-running the effect, because a drain that
     fails entirely leaves the owed set identical and would never wake a
     dependency-driven timer again.

     What is published to React is ONLY "is anything owed" — not a per-version
     signature, which changed on every keystroke and re-rendered the provider
     for nothing. The timers only ever ask "arm or disarm". */
  const [anyOwed, setAnyOwed] = useState(false);
  useEffect(() => {
    const sync = () => setAnyOwed(!owedIsEmpty(owedLedger));
    owedListeners.add(sync);
    sync();
    return () => {
      owedListeners.delete(sync);
    };
  }, []);
  useEffect(() => {
    if (typeof window === "undefined" || !anyOwed) return;
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (cancelled) return;
      /* A tab that died while THIS one was already open is picked up here too,
         without waiting for a reload. */
      void recoverAbandonedSlots()
        .then(() => runReplayGuard())
        .finally(() => {
          if (!cancelled) drainOwed();
        });
      attempt += 1;
      timer = setTimeout(tick, nextBackoffMs(attempt));
    };
    timer = setTimeout(tick, nextBackoffMs(0));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [anyOwed]);

  /* Re-read the working set from the database and hydrate the board with it.
     Used on mount, and again after a crash recovery has actually landed — at
     which point the server is the only place that holds both the recovered edit
     AND whatever else has happened since, so reading it is strictly better than
     merging a stale local blob over the board by hand. It also means the
     recovered rows arrive through the ordinary HYDRATE path, so the link-lock
     marker merge applies to them unchanged, and the read is RLS-scoped to
     whoever is signed in now. */
  const refetchWorkingSet = useCallback(async (): Promise<boolean> => {
    if (typeof window === "undefined") return false;
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return true; // no DB — the store IS the truth
      const { fetchWorkingSetDocuments } = await import("@/lib/supabase/documentsRepo");
      const rows = (await fetchWorkingSetDocuments()) as unknown as Document[];
      /* KEEP WHAT THE SERVER HAS NOT SEEN YET. A HYDRATE replaces the board
         wholesale, and since a landed recovery now triggers one, it can fire
         mid-session — while the operator is typing into a completely unrelated
         document, because a DIFFERENT tab's crashed slot was picked up. Without
         this, that typing is replaced by the server's older copy mid-keystroke,
         and the next key builds on the stale row and overwrites their own edit.
         So a row whose live write is still owed AND still sendable keeps its
         local copy; a recovered blob never does, and nothing is ever INSERTED
         (see overlayOwed — both exclusions are earlier rounds' P1s). */
      const drafts = overlayOwed(rows, owedLedger, (d) => docKey(d));
      isRemoteUpdate.current = true; // a hydrate, not a local edit — don't mirror back
      dispatch({
        type: "HYDRATE",
        state: { drafts, seeded: true },
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  /* A board refresh that FAILS must not be forgotten.
   *
   *  By the time this runs the recovered entry has been confirmed and its slot
   *  retired — the write is safely in the database — but the board is still
   *  showing the copy it hydrated before that. If the refetch then fails (a
   *  network blip is exactly when recoveries happen), a fire-and-forget call
   *  leaves the operator looking at stale content whose next whole-row edit
   *  overwrites the recovered write. So it is retried on the same backoff
   *  ladder as everything else here until one succeeds, and it is coalesced so
   *  a burst of confirmations starts one chain, not several. */
  const boardRefreshRef = useRef<{ pending: boolean; cancelled: boolean }>({
    pending: false,
    cancelled: false,
  });
  const requestBoardRefresh = useCallback(() => {
    const gate = boardRefreshRef.current;
    if (gate.pending || gate.cancelled) return;
    gate.pending = true;
    let attempt = 0;
    const tick = () => {
      if (gate.cancelled) return;
      void refetchWorkingSet().then((ok) => {
        if (gate.cancelled) return;
        if (ok) {
          gate.pending = false;
          return;
        }
        attempt += 1;
        setTimeout(tick, nextBackoffMs(attempt));
      });
    };
    tick();
  }, [refetchWorkingSet]);
  useEffect(() => {
    const gate = boardRefreshRef.current;
    gate.cancelled = false;
    return () => {
      gate.cancelled = true;
    };
  }, []);

  /* The owed ledger is a module singleton, so exactly one provider may drive
     it. Two would run two sets of retry timers over one slot. There is one in this app; this makes the assumption audible instead
     of leaving it unwritten. */
  const generationRef = useRef(0);
  if (generationRef.current === 0) {
    providerGeneration += 1;
    generationRef.current = providerGeneration;
  }
  useEffect(() => {
    mountedProviders += 1;
    if (mountedProviders > 1) {
      console.warn(
        "[draftDocumentStore] more than one DraftDocumentProvider is mounted — the crash-recovery ledger is a single per-tab owner and expects exactly one",
      );
    }
    /* Re-reading the board after a recovery is this provider's job, and only
       while it is mounted. */
    onRecovered = () => {
      requestBoardRefresh();
    };
    /* Hand the void's stock engine a way back into this store. It is a plain
       module function with two callers (the void confirm and the voided
       document's Retry button) and no hook of its own, so registering the
       updater here is what lets BOTH of them keep the store's copy of the
       stock claim in step — see the sync call in runVoidStockRestore. */
    __setVoidStockStoreSync((docNo, entity, patch) =>
      dispatch({
        type: "UPDATE_DRAFT",
        docNo,
        updates: patch as Partial<Document>,
        entity: entity as Document["entity"] | undefined,
      }),
    );
    return () => {
      mountedProviders -= 1;
      onRecovered = null;
      __setVoidStockStoreSync(null);
      /* Close the hydration gate behind us. The ledger outlives the provider,
         so a timer that survives this unmount must not replay into the next
         provider's still-loading board. */
      if (hydratedGeneration === generationRef.current) hydratedGeneration = -1;
      /* EVERY CARRIED ENTRY IS RE-STAMPED, not merely un-cleared.
         A confirmation belongs to the board it was granted against. A send that
         was already in flight when this provider went away would otherwise land
         afterwards, still matching its version, and delete the entry — while the
         REPLACEMENT board, hydrated from its own (possibly older) server copy,
         never saw that document and never showed it. The operator's edit would
         be gone from screen and from the ledger at once.

         A new version makes every outstanding confirmation a no-op, so the entry
         survives into the next provider; marking it recovered-and-unguarded
         sends it back through the replay guard and the board merge there. The
         cost is one duplicate idempotent send. */
      let carried = false;
      for (const [k, e] of owedLedger) {
        /* A NEW OBJECT, never a mutation. A send already in flight holds a
           reference to the old one and compares against the version it captured
           before its await; mutating in place would let that completion read the
           NEW version, match, and clear an entry the replacement board has never
           seen.

           `adopted` IS NOT SET HERE. An earlier revision marked every carried
           entry recovered, which pushed LIVE debt through the recovery send path
           — and that path strips the consolidation link decision. A deliberate
           unlink carried across a remount was therefore stripped, written, and
           confirmed: the unlink silently became a no-op, on the exact money path
           this work may not disturb. Only genuinely recovered debt is re-held. */
        owedLedger.set(k, {
          ...e,
          version: nextOwedVersion(),
          guarded: e.adopted ? false : e.guarded,
          /* Live debt is not recovered debt, so it does not go back through the
             replay guard — but the board it was written against is gone, so when
             it lands the replacement board still has to re-read the server. */
          needsReconcile: e.adopted ? e.needsReconcile : true,
        });
        carried = true;
      }
      if (carried) persistOwed();
    };
  }, [refetchWorkingSet, requestBoardRefresh]);

  /* And a way for the same engine to ask WHAT a credit note reverses. Voiding
     a CN cancels the return, so the goods go back out under the parent
     document — and this board is the engine's second-best source for what
     kind of document that is (the database is first: this board is the
     working set, so it cannot see an older or already-voided parent). It
     answers whether the parent is voided too, read with the store's own
     void-status matcher so the two cannot disagree. Kept in its own effect,
     re-registered whenever the board changes, so the lookup can never answer
     out of a stale copy of the drafts. */
  useEffect(() => {
    __setVoidStockParentLookup((docNo, entity) => {
      const wanted = docNo.trim();
      if (!wanted) return undefined;
      /* SAME BOOK ONLY. A credit note and the document it reverses share an
         entity, and BR / OJ / GD all mint the same numbers — a number-only
         search could hand back another company's namesake, whose voided or
         unposted state would then decide whether OUR goods go back out. */
      const parent = state.drafts.find(
        (d) => d.doc === wanted && (!entity || d.entity === entity),
      );
      if (!parent) return undefined;
      /* Both signals, through the store's own resolver, so this can never
         disagree with the rest of the app about what "on the books" means. */
      const life = resolveLifecycle(parent) ?? parent.status;
      return {
        subtype: parent.subtype,
        voided: isVoidStatus(life),
        posted: isCommittedStatus(life),
      };
    });
    return () => {
      __setVoidStockParentLookup(null);
    };
  }, [state.drafts]);

  /* Coming back to the tab is the cheapest moment to notice a connection has
     returned, and to pick up a slot another tab left behind. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const wake = () => {
      void recoverAbandonedSlots()
        .then(() => runReplayGuard())
        .finally(() => drainOwed());
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") wake();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  /* Flush a pending debounced mirror pass when the tab closes / hides so the
     last half-second of typing still reaches the DB. pagehide covers close +
     navigate; visibilitychange covers mobile task-switch; unmount flushes too. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const flush = () => {
      if (mirrorTimerRef.current) runMirrorPassNow();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [runMirrorPassNow]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      if (event.data?.type === "sync" && event.data.state) {
        isRemoteUpdate.current = true;
        dispatch({ type: "HYDRATE", state: event.data.state });
        return;
      }
      /* ANSWER THE LIVENESS CHALLENGE. Another tab is about to decide our
         crash-recovery slot is abandoned because our heartbeat went quiet — and
         a backgrounded tab's timers are throttled to roughly one wake a minute,
         so going quiet proves nothing. A message handler still runs, so this is
         how a live tab says "I am here, leave my staged edits alone". */
      if (event.data?.type === "slot-ping" && event.data.key === owedSlotKey) {
        try {
          channel.postMessage({ type: "slot-pong", key: event.data.key });
        } catch {
          /* channel closed mid-transition — the claimant will duplicate a
             write at worst, never lose one */
        }
      }
    };
    return () => {
      channel.close();
      /* Clear the ref so the state-sync effect can't try to post to
         the closed channel before the next mount creates a fresh one. */
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, []);

  /* Prime the live parcel free-carat snapshot the commit gate reads. One
     batched read of every parcel row; harmless no-op when no DB is configured.
     Refreshed again whenever a parcel line lands on a draft. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    void refreshLiveParcelStock();
  }, []);

  /* ── DB hydrate (drafts live in Supabase, not localStorage) ──────────────
     On mount: load the working set (drafts + recent committed) straight from
     the DB. Flagged as a remote update so the freshly-loaded rows aren't
     mirrored straight back. If the DB is unreachable the store stays empty and
     edits still attempt to mirror up. (Legacy-blob migration removed 2026-07-09
     — see the note by LEGACY_STORAGE_KEY; it was the seed re-leak vector.) */
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    void (async () => {
      /* Flipped only on a path that leaves the store AUTHORITATIVE. Staying
         false is what tells callers "this empty list is a failure, not a fact".
         A failed read leaves the legacy blob alone, so unmirrored drafts survive
         for a later retry, and any caller that reads absence as a decision must
         refuse to act. */
      let loaded = false;
      try {
        loaded = await refetchWorkingSet();
        if (cancelled) return;
      } finally {
        /* Loading is done either way — clear the skeleton (empty board if the
           fetch failed; the live drafts if it succeeded). */
        if (!cancelled) {
          setHydrateFailed(!loaded);
          setHydrating(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [refetchWorkingSet]);

  /* ── Selectors ── */

  const draftsForEntity = useCallback(
    (entity: DocEntity) => state.drafts.filter((d) => d.entity === entity),
    [state.drafts],
  );

  const draftsForModule = useCallback(
    (entity: DocEntity, module: DraftModule) => {
      const allowed = MODULE_SUBTYPES[module];
      return state.drafts.filter(
        (d) => d.entity === entity && allowed.includes(d.subtype),
      );
    },
    [state.drafts],
  );

  const draftCountForEntity = useCallback(
    (entity: DocEntity) => state.drafts.filter((d) => d.entity === entity).length,
    [state.drafts],
  );

  const draftCountForModule = useCallback(
    (entity: DocEntity, module: DraftModule) => {
      const allowed = MODULE_SUBTYPES[module];
      return state.drafts.filter(
        (d) => d.entity === entity && allowed.includes(d.subtype),
      ).length;
    },
    [state.drafts],
  );

  const getDraft = useCallback(
    (docNo: string) => state.drafts.find((d) => d.doc === docNo),
    [state.drafts],
  );

  const draftsByDirection = useCallback(
    (entity: DocEntity, direction: DocDirection | "all") => {
      if (direction === "all") return state.drafts.filter((d) => d.entity === entity);
      return state.drafts.filter(
        (d) => d.entity === entity && (d.direction ?? DOC_DIRECTION_MAP[d.subtype]) === direction,
      );
    },
    [state.drafts],
  );

  const getPendingOutOnForItem = useCallback(
    (itemId: string) => {
      for (const d of state.drafts) {
        /* A voided document is no longer an active outbound for the item —
           skip it so the row's movement chip clears when a sale is voided
           (the doc + its line stay on the books as an audit record). */
        if (d.status === "Void") continue;
        const lines = d.lineItems ?? [];
        for (const l of lines) {
          if (
            l.singleId === itemId ||
            l.parcelId === itemId ||
            l.gemSingleId === itemId ||
            l.gemParcelId === itemId ||
            l.jewelId === itemId ||
            l.draftStoneId === itemId
          ) {
            const dir = d.direction ?? DOC_DIRECTION_MAP[d.subtype];
            if (dir === "out") return d.doc;
          }
        }
      }
      return undefined;
    },
    [state.drafts],
  );

  /* ── Mutations ── */

  const createDraft = useCallback(
    (params: {
      subtype: DocSubtype;
      entity: DocEntity;
      contact?: string;
      contactId?: number;
      counterpartyUuid?: string;
      counterpartyEntity?: DocEntity;
      linkedJobId?: string;
      currency?: Document["amountCurrency"];
      isBlue?: boolean;
    }): Document => {
      const docNo = nextDocNumber(params.subtype);
      const now = new Date();
      const dd = now.getDate();
      const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][now.getMonth()];
      const dateStr = `${mon} ${dd}`;
      const dateISO = now.toISOString().slice(0, 10);
      const direction: DocDirection = DOC_DIRECTION_MAP[params.subtype];

      /* Auto-set SN memo expiry (+14d) and CI decision date (+30d) */
      const plusDaysISO = (d: number) => {
        const dt = new Date();
        dt.setDate(dt.getDate() + d);
        return dt.toISOString().slice(0, 10);
      };
      /* memoExpiry default for CO (short-term "on approval" memos);
         SN was the old subtype for this — retired 2026-05-06 — folded into CO.
         User can override or clear in the editor; not all CO are memos. */
      const memoExpiry = params.subtype === "CO" ? plusDaysISO(14) : undefined;
      const decisionBy = params.subtype === "CI" ? plusDaysISO(30) : undefined;
      /* valid-until default for PF / BQ quotes (+30d). The editor showed a
         +30 fallback in the field but never persisted it, so `dueDate` stayed
         empty and the commit validator blocked with "needs a valid-until
         date" even though a date was visible. Seeding it here mirrors the
         memoExpiry / decisionBy defaults above; the user can still change it. */
      const dueDate =
        params.subtype === "PF" || params.subtype === "BQ" ? plusDaysISO(30) : undefined;

      const doc: Document = {
        doc: docNo,
        ...(params.isBlue !== undefined ? { isBlue: params.isBlue } : {}),
        /* Canonical subtype → group / label maps (data/documents.ts).
           Replaced two hand-rolled ternaries that mislabelled every
           subtype they didn't list — BQ / PO / SCN drafts landed in
           "reports" with type "Document", and DN had no path at all
           (de-placebo pass, 2026-06-10). */
        group: DOC_GROUP_MAP[params.subtype],
        subtype: params.subtype,
        entity: params.entity,
        type: DOC_TYPE_LABEL[params.subtype],
        contact: params.contact ?? "",
        contactId: params.contactId,
        counterpartyUuid: params.counterpartyUuid,
        counterpartyEntity: params.counterpartyEntity,
        items: "Empty draft",
        val: "—",
        amountNum: 0,
        amountCurrency: params.currency ?? (params.entity === "br" ? "USD" : "EUR"),
        col: "blue",
        status: "Draft",
        date: dateStr,
        dateISO,
        detail: `Draft created ${dateStr}.`,
        actions: ["Edit", "Commit", "Discard"],
        lifecycle: "draft",
        direction,
        linkedJobId: params.linkedJobId,
        lineItems: [],
        memoExpiry,
        decisionBy,
        dueDate,
        memoOutcome: params.subtype === "CO" ? "pending" : undefined,   /* SN retired 2026-05-06 — folded into CO */
      };

      dispatch({ type: "CREATE_DRAFT", doc });
      pushActivity({
        actor: "Ben",
        action: "drafted",
        target: docNo,
        targetType: "document",
        detail: `New ${doc.type} draft for ${doc.contact || "—"}`,
        entity: params.entity,
        navId: `${params.entity}-documents`,
      });
      return doc;
    },
    [],
  );

  const updateDraft = useCallback(
    (docNo: string, updates: Partial<Document>, entity?: Document["entity"]) =>
      dispatch({ type: "UPDATE_DRAFT", docNo, updates, entity }),
    [],
  );

  const addLineItem = useCallback(
    (
      docNo: string,
      line: Omit<DocumentLineItem, "lineNo"> & { lineNo?: number },
    ) => {
      /* Auto-assign lineNo based on existing lines. Use max+1, NOT length+1:
         removeLineItem filters without renumbering, so after a removal
         length+1 can collide with a surviving lineNo (two rows share a key;
         update/remove then hit both). max+1 is always unique. */
      const draft = state.drafts.find((d) => d.doc === docNo);
      const existingLineNos = (draft?.lineItems ?? []).map((l) => l.lineNo);
      const nextLineNo =
        line.lineNo ?? (existingLineNos.length ? Math.max(...existingLineNos) + 1 : 1);
      const fullLine: DocumentLineItem = {
        ...line,
        lineNo: nextLineNo,
        status: line.status ?? ("draft" as LineItemStatus),
        intakeSource: line.intakeSource ?? ("manual" as LineIntakeSource),
        reservedAt: line.reservedAt ?? new Date().toISOString(),
      };
      /* Warm the live free-carat snapshot the moment a parcel joins a draft —
         the async seam closest to the (synchronous) commit gate that will judge
         it. Deduped + age-capped inside; fire-and-forget. */
      if (fullLine.parcelId) void refreshLiveParcelStock();
      dispatch({ type: "ADD_LINE_ITEM", docNo, line: fullLine });
    },
    [state.drafts],
  );

  const removeLineItem = useCallback(
    (docNo: string, lineNo: number) =>
      dispatch({ type: "REMOVE_LINE_ITEM", docNo, lineNo }),
    [],
  );

  const updateLineItem = useCallback(
    (docNo: string, lineNo: number, updates: Partial<DocumentLineItem>) =>
      dispatch({ type: "UPDATE_LINE_ITEM", docNo, lineNo, updates }),
    [],
  );

  const updateCounterparty = useCallback(
    (docNo: string, contact: string, contactId?: number) =>
      dispatch({ type: "UPDATE_COUNTERPARTY", docNo, contact, contactId }),
    [],
  );

  const accounting = useAccounting();

  const commitDraft = useCallback(
    (docNo: string, opts?: { isBlue?: boolean }): Document | undefined => {
      const draft = state.drafts.find((d) => d.doc === docNo);
      if (!draft) return undefined;

      /* Hard gate — the chokepoint every commit path funnels through
         (DocumentBuilder, the Documents convert/credit shortcuts, the
         consolidation auto-commit). Refuses to commit an invalid draft
         or one dated into a closed fiscal period instead of silently
         putting it on the books. */
      const blocking = documentCommitErrors(draft);
      if (blocking.length > 0) {
        pushActivity({
          actor: "System",
          action: "commit blocked",
          target: docNo,
          targetType: "document",
          detail: blocking.join(" · ").slice(0, 200),
          entity: draft.entity ?? "br",
          navId: `${draft.entity}-documents`,
        });
        return undefined;
      }

      /* ONE PARCEL REGISTRY FOR THIS COMMIT (repoint, Ben's ruling 2026-07-26).
         Every parcel this commit reads, judges, mutates, writes or mirrors comes
         from here — the database row, cloned once, shared by the gate and by the
         side-effect loop so the two can never judge one row and write another.
         `parcelsData` is consulted ONLY when there is no database configured.

         Created here, above the guards, because the sorted-band guard and the
         free-carat gate must see the same row the outtake will take carats out
         of; a second lookup is a second truth. */
      const parcelRows = createParcelRowRegistry({
        configured: supabaseConfigured(),
        seedRows: parcelsData as unknown as ReadonlyArray<Record<string, unknown>>,
      });

      /* Sorted-parcel guard (audit 2026-07-04). A STOCK-MOVING outtake line
         (SI / CO) that points at a parcel but carries no resolvable band id,
         when that parcel is SORTED into bands, has no valid take —
         computeOuttake returns null. The old path skipped the stock move but
         STILL booked the document: an invoice on the books with no carats out,
         no DNA event, and a misleading "−0 ct" activity (the ledger silently
         divorced from stock). Legacy quick-add ("+") drafts are the real
         source. Block before dispatch so the operator picks a band; the
         builder surfaces this via the same "commit gate refused it" toast as
         every other block. Quote-only docs (PF / BQ) move NO stock at commit
         (the whole side-effect loop is `!quoteOnly`-gated), so a whole-lot
         pro-forma / buy-quote on a sorted parcel is legitimate — exclude them,
         or this would wrongly refuse a normal quote. */
      {
        /* An atelier intercompany SI/PI is paper-only — it moves NO stock at
           commit (the card's reserve→consume owns the parcel draw), so the
           "pick a band before committing" guard doesn't apply; without this
           exemption an atelier parcel transfer on a sorted parcel is blocked
           here (before the stock-side-effect skip below) and never books. */
        const atelierPaper = intercoTransferSkipsStockOuttake(
          draft.source as { channel?: string; origin?: string } | undefined,
        );
        /* SCOPE = the loop these guards protect, not "any outbound doc" (review
           2026-07-25). The stock side-effect pass at the bottom of this function
           is gated on STATUS_SIDE_EFFECTS[subtype] — and WF, INS, DN, ST, VR,
           SS have no entry there, so committing one moves NO parcel stock.
           Without this the guards refused, say, an insurance claim or a
           write-off drafted from parcel lines for carats that commit was never
           going to touch. commitMovesParcelStock is the SAME condition the loop
           uses (side-effect + not a quote + not a CN + not an intake), shared so
           the two can't drift; the atelier-paper exemption rides beside it
           because it depends on the draft's source, not its subtype. */
        if (commitMovesParcelStock(draft.subtype) && !atelierPaper) {
          /* READINESS FIRST, BEFORE ANY PARCEL IS RESOLVED (repoint, 2026-07-26).
             Order matters here and it is easy to get wrong: every guard below
             now resolves parcels through the live registry, so if the snapshot
             has not loaded yet each of them would read "this parcel does not
             exist" and the operator would be told their stock is gone when the
             truth is that the app had not looked yet. Ask "can we see stock at
             all?" first; only then ask "does THIS parcel exist?".

             commitDraft is synchronous (see liveParcelStock.ts for why), so the
             fetch can't be awaited here. When the reading is missing, too old,
             unreadable, or a write of this tab's own is still settling, refuse
             THIS commit and warm it — the operator's next click is decided on
             live carats. Only when a DB is configured; seed-only / test runs
             genuinely have nothing truer than the in-memory rows.

             "unavailable" REFUSES (review round 3, 2026-07-26). It used to fall
             through to the seed on the argument that refusing while the network
             is down gains nothing — but the fallback pairs a gate that cannot
             see production-card draws with a writer that has no CAS baseline and
             therefore takes the unlocked upsert path. A blip could resurrect
             held carats and overwrite a live draw in one commit. The reasoning
             lives with the rule, in parcelStockGateReadiness. */
          const parcelAsks = (draft.lineItems ?? []).filter((li) => li.parcelId && li.tookCt == null);
          if (parcelAsks.length > 0) {
            const askedParcelIds = Array.from(
              new Set(parcelAsks.map((li) => li.parcelId!).filter(Boolean)),
            );
            const readiness = parcelStockGateReadiness(supabaseConfigured(), askedParcelIds);
            if (readiness !== "ready") {
              void refreshLiveParcelStock({ maxAgeMs: 0 });
              const why =
                readiness === "unavailable"
                  ? "Live stock is unavailable right now (offline, signed out, or the stock read failed) — press Commit again in a moment. Committing on the app's own copy could sell carats a production card is holding."
                  : readiness === "settling"
                    ? "The last stock write on this parcel is still settling — press Commit again in a moment, so this document is judged on what really left stock."
                    : "Re-checking the parcels' live free carats — press Commit again in a moment (stock held on a production card only shows in the live figures).";
              pushActivity({
                actor: "System",
                action: "commit blocked",
                target: docNo,
                targetType: "document",
                detail: why,
                entity: draft.entity ?? "br",
                navId: `${draft.entity}-documents`,
              });
              return undefined;
            }
            /* Age-capped inside, so this is one read a minute at most: it keeps
               a run of commits on fresh carats, and lets a failed read recover
               without the operator doing anything. */
            void refreshLiveParcelStock();
          }

          /* A PARCEL THIS COMMIT CANNOT RESOLVE IS REFUSED, NOT WAVED THROUGH
             (repoint, 2026-07-26). This is the front door of the whole fix. The
             gate used to read the live snapshot while the outtake read the seed
             array, so a real parcel was correctly GATED and then never DEBITED —
             the document went on the books billing carats that never left. Now
             the same registry answers both, and an id it cannot resolve stops
             the commit here rather than producing a document over unmoved stock.

             Two distinct answers, two distinct sentences: a synthetic id the
             message reader put on the line (the operator must pick the real
             parcel), versus an id that names no readable row (removed, or on the
             other book). Telling an operator to "pick a band" on either would
             send them looking for something that isn't there. */
          const unresolvable: Array<{ parcelId: string; kind: "unresolved-placeholder" | "no-row" }> = [];
          for (const li of draft.lineItems ?? []) {
            if (!li.parcelId || li.tookCt != null) continue;
            const res = parcelRows.resolve(li.parcelId);
            if (res.kind === "resolved") continue;
            if (unresolvable.some((u) => u.parcelId === li.parcelId)) continue;
            unresolvable.push({ parcelId: li.parcelId, kind: res.kind });
          }
          if (unresolvable.length > 0) {
            pushActivity({
              actor: "System",
              action: "commit blocked",
              target: docNo,
              targetType: "document",
              detail: unresolvable
                .map((u) => unresolvedParcelMessage(u.parcelId, u.kind))
                .join(" · ")
                .slice(0, 300),
              entity: draft.entity ?? "br",
              navId: `${draft.entity}-documents`,
            });
            return undefined;
          }

          const unbanded = (draft.lineItems ?? []).filter((li) => {
            if (!li.parcelId || li.tookCt != null) return false;
            const res = parcelRows.resolve(li.parcelId);
            const p = res.kind === "resolved" ? res.row : undefined;
            const subs = p && Array.isArray(p.subs) ? (p.subs as Array<{ id: string }>) : [];
            if (subs.length === 0) return false; // un-sieved parcel: a whole-parcel line is valid
            return !li.subParcelId || !subs.some((s) => s.id === li.subParcelId);
          });
          if (unbanded.length > 0) {
            const ids = Array.from(new Set(unbanded.map((li) => li.parcelId))).join(", ");
            pushActivity({
              actor: "System",
              action: "commit blocked",
              target: docNo,
              targetType: "document",
              detail: `Parcel ${ids} is sorted into bands — pick a band on each line before committing (a whole-parcel line on a sorted parcel moves no stock).`,
              entity: draft.entity ?? "br",
              navId: `${draft.entity}-documents`,
            });
            return undefined;
          }

          /* Free-carat guard (audit 2026-07-25; rebuilt after the pre-land
             review). A band can read fuller than the parcel actually has free —
             carats reserved to a production card decrement `avail` and leave
             the band's ct alone. The outtake kernel clamps to the free carats
             so it can never invent stock, but a clamp ALONE would silently
             short-ship: the invoice bills the requested carats while less stock
             moves, and the ledger diverges from the goods with no error
             anywhere. So refuse the line here, exactly like the sorted-parcel
             guard above, and let the operator correct it.

             The aggregation itself is pure (findParcelOverdraws): it sums every
             unstamped line PER PARCEL and PER BAND — two 6 ct lines on one
             10 ct parcel each pass a per-line check and then bill 12 while 10
             moves, and a 6 ct ask on a 4 ct band passes a parcel-only check and
             is short-shipped by 2. A whole-parcel line with no caratWeight
             counts as the whole free pool, mirroring the kernel.

             THE DATABASE ROW, not the seed array (repoint, 2026-07-26). The gate
             judges the very row the outtake is about to take carats out of —
             this commit's registry clone of the live row — so there is no longer
             a second reading anywhere in the path that could disagree with it. A
             production-card reservation writes only Supabase, and that is now
             simply where the number comes from. */
          if (parcelAsks.length > 0) {
            const stockFor = (parcelId: string): ParcelStockShape | undefined => {
              const res = parcelRows.resolve(parcelId);
              if (res.kind !== "resolved") return undefined;
              /* A seed-origin row (no database configured) still gets the live
                 adoption pass, which is a no-op without a snapshot — keeping one
                 code path rather than two that can drift. */
              return parcelStockForGate(res.row, liveParcelStock(parcelId));
            };
            const overdrawn = findParcelOverdraws(parcelAsks, stockFor);
            if (overdrawn.length > 0) {
              const detail = overdrawDetail(overdrawn);
              pushActivity({
                actor: "System",
                action: "commit blocked",
                target: docNo,
                targetType: "document",
                detail: `Not enough free carats: ${detail}. Carats held on a production card or a work order are not available to sell — free them or lower the line.`,
                entity: draft.entity ?? "br",
                navId: `${draft.entity}-documents`,
              });
              return undefined;
            }
          }
        }

        /* A CREDIT NOTE'S RESTORE GETS THE SAME FRONT DOOR (review 2026-07-27).
           commitMovesParcelStock deliberately excludes CN — a credit note puts
           carats BACK — so a CN sailed past every guard above. But its restore
           block resolves parcels through the same registry, and on a cold or
           unreadable snapshot the resolution answered "no row": the credit
           note then committed, billed the credit, stamped nothing, restored
           nothing, and said nothing. The same two questions are asked here, in
           the same order — can we see stock at all, and does THIS parcel
           exist — and either "no" refuses the commit BEFORE anything books. */
        if (draft.subtype === "CN") {
          const restoreLines = (draft.lineItems ?? []).filter(
            (li) => li.parcelId && !li.reversed,
          );
          if (restoreLines.length > 0) {
            if (supabaseConfigured() && !parcelRowsReadable(true)) {
              void refreshLiveParcelStock({ maxAgeMs: 0 });
              pushActivity({
                actor: "System",
                action: "commit blocked",
                target: docNo,
                targetType: "document",
                detail:
                  "Re-checking the parcels' live stock — press Commit again in a moment. A credit note books the returned carats into the live parcel row, which can't be read right now.",
                entity: draft.entity ?? "br",
                navId: `${draft.entity}-documents`,
              });
              return undefined;
            }
            const unresolvableCn: Array<{ parcelId: string; kind: "unresolved-placeholder" | "no-row" }> = [];
            for (const li of restoreLines) {
              const res = parcelRows.resolve(li.parcelId!);
              if (res.kind === "resolved") continue;
              if (unresolvableCn.some((u) => u.parcelId === li.parcelId)) continue;
              unresolvableCn.push({ parcelId: li.parcelId!, kind: res.kind });
            }
            if (unresolvableCn.length > 0) {
              pushActivity({
                actor: "System",
                action: "commit blocked",
                target: docNo,
                targetType: "document",
                detail: unresolvableCn
                  .map((u) => unresolvedParcelMessage(u.parcelId, u.kind))
                  .join(" · ")
                  .slice(0, 300),
                entity: draft.entity ?? "br",
                navId: `${draft.entity}-documents`,
              });
              return undefined;
            }
          }
        }
      }

      /* Resolve the FINAL committed total ONCE, before dispatch. The reducer's
         COMMIT_DRAFT backfills the same value into state, but `draft` here is
         the stale pre-commit object — the accounting cascade below must never
         see amountNum unset, or it silently skips "no-amount" (how PI26-054
         committed with zero GL entries, found 2026-07-01). */
      const commitTotal =
        draft.amountNum && draft.amountNum !== 0
          ? draft.amountNum
          : computeDocumentTotal(draft);
      /* opts.isBlue rides on the object the cascade receives — createEntryPair
         then stamps the GL pair with the caller's snapshot instead of the live
         mode at insert time. Only the cascade reads it; reducer state is
         dispatched by docNo and never sees this object. */
      const committedDraft = {
        ...draft,
        amountNum: commitTotal,
        ...(opts?.isBlue !== undefined ? { isBlue: opts.isBlue } : {}),
      };

      dispatch({ type: "COMMIT_DRAFT", docNo, isBlue: opts?.isBlue });
      pushActivity({
        actor: "Ben",
        action: "committed",
        target: docNo,
        targetType: "document",
        detail: `${draft.type} → committed`,
        entity: draft.entity,
        navId: `${draft.entity}-documents`,
      });

      /* ─── CO → SI conversion finalization (P5, 2026-07-07 Ife — additive) ───
         A convert-born SI carries parentDoc = the source consignment memo (the
         same linkage the accounting cascade keys its Cr MEMO-OUT COGS leg on).
         Flip that CO to Converted at THIS chokepoint — every commit path
         funnels through commitDraft — so a convert committed from Movements'
         DocumentBuilder finalizes identically to one committed in the
         Documents workspace. Documents.tsx's handleDraftCommitted keeps its
         own flip but guards on /^converted/, so it no-ops after this.
         activeMemos / isOpenMemo / memoLifecycle already exclude status
         "Converted", so the memo drops out of every active-memo surface
         (BR/OJ/GD dashboards, Cockpit consignment tiles, statements). */
      if (draft.subtype === "SI" && (draft.parentDoc ?? "").trim().toUpperCase().startsWith("CO")) {
        const parentNo = draft.parentDoc!.trim();
        const convertActivity = () =>
          pushActivity({
            actor: "System",
            action: "converted",
            target: parentNo,
            targetType: "document",
            detail: `${parentNo} → Converted (completed by ${docNo})`,
            entity: draft.entity ?? "br",
            navId: `${draft.entity}-documents`,
          });
        const parent = state.drafts.find((d) => d.doc === parentNo);
        if (parent) {
          if (!/^void|^converted/i.test(parent.status ?? "")) {
            /* In-store parent: the reducer update is persisted by the store's
               diff-mirror (upsertDocument), same as any other doc mutation. */
            dispatch({
              type: "UPDATE_DRAFT",
              docNo: parentNo,
              updates: { status: "Converted", col: "gray", memoOutcome: "converted" },
            });
            convertActivity();
          }
        } else if (typeof window !== "undefined" && supabaseConfigured()) {
          /* Parent CO not in the working set (older committed doc) — patch the
             DB row directly. The `documents.status` COLUMN holds the normalized
             lifecycle CHECK whitelist (draft/committed/closed/…) and the UI
             rehydrates its display status from `data.uiStatus` first — so write
             status="closed" (normaliseDocStatus's mapping for Converted) plus
             the display state + conversion stamp into the data blob. Writing
             the raw "Converted" label into the column would violate the CHECK
             and die silently, leaving the memo active after reload.
             Read-guard-write (patchDocumentData idiom, entity-scoped);
             fire-and-forget, best-effort — a failure leaves the memo active,
             never blocks the already-booked sale. */
          void (async () => {
            try {
              const { supabase } = await import("@/lib/supabase/client");
              const sb = supabase();
              let q = sb
                .from("documents")
                .select("id, status, data")
                .or(`doc_no.eq.${parentNo},legacy_doc_no.eq.${parentNo}`);
              if (draft.entity) q = q.eq("entity", draft.entity.toLowerCase());
              const { data: rows, error: selErr } = await q.order("id", { ascending: true }).limit(1);
              if (selErr) throw selErr;
              const row = (rows ?? [])[0] as
                | { id: string; status: string | null; data: Record<string, unknown> | null }
                | undefined;
              if (!row) return;
              const displayStatus = String((row.data?.uiStatus as string | undefined) ?? row.status ?? "");
              /* Idempotence / terminal guard on the DISPLAY status — the column
                 can't distinguish converted from any other closed doc. */
              if (/^void|^converted|^reversed|^cancell?ed/i.test(displayStatus)) return;
              const merged = {
                ...(row.data ?? {}),
                uiStatus: "Converted",
                col: "gray",
                memoOutcome: "converted",
                convertedToDocNo: docNo,
              };
              const { error } = await sb
                .from("documents")
                .update({ status: "closed", data: merged })
                .eq("id", row.id);
              if (error) throw error;
              convertActivity();
            } catch (err) {
              console.warn("[draftDocumentStore] memo-conversion finalize failed:", err);
            }
          })();
        }
      }

      /* ─── Wave-2 placeholder finalize (P-wave2, 2026-07-07 Ife — additive) ───
         A stone-list PI paired to a Wave-2 placeholder carries parentDoc =
         the placeholder's doc no (StoneListModal stamps it and soft-hides the
         ledger entry via stampWave2PendingPaired). The ledger entry CLOSES
         here — at commit, not at draft creation — so a discarded draft can't
         orphan the placeholder (deferred-features spec §4 blocker b; the old
         flow deleted the entry the moment the draft was created). Keyed by
         THIS doc no (wave2_pending.paired_doc_no), so committing any
         unrelated parentDoc'ed PI updates zero rows. Fire-and-forget,
         guarded like the CO→SI block above — a failure leaves the entry
         open in the DB (chip stays hidden locally via the stamped cache);
         never blocks the commit. */
      if (draft.subtype === "PI" && (draft.parentDoc ?? "").trim()) {
        void (async () => {
          try {
            const { finalizeWave2PendingPaired } = await import("@/data/consolidatedShipments");
            finalizeWave2PendingPaired(docNo);
          } catch (err) {
            console.warn("[draftDocumentStore] wave2 pairing finalize failed:", err);
          }
        })();
      }

      /* Broadcast every commit so app-global listeners can react without
         each commit caller wiring a callback. The Documents workspace's
         onCommitted only fires for in-workspace commits; stone/parcel/order
         sales commit straight through here, so this is the ONE signal that
         covers them all. CreditLimitWatcher consumes it to surface a
         non-blocking over-limit warning on SALE (SI) commits. Fire-and-
         forget; a missing listener is a no-op and never blocks the commit. */
      if (typeof window !== "undefined") {
        /* Carry the SAME final total COMMIT_DRAFT books (its safety net fills
           amountNum from the line items when a creation path left it unset),
           so the warning can't understate a sale whose draft total was stale.
           Guarded: an exception anywhere in this block must never abort the
           cascade + stock effects below (G12 instrumentation, 2026-07-02 —
           editor-path commits persisted the doc but posted no GL / stones). */
        try {
          window.dispatchEvent(
            new CustomEvent("sprks:document-committed", {
              detail: {
                doc: { ...committedDraft, lifecycle: "committed" } as Document,
              },
            }),
          );
        } catch (err) {
          console.error("[commitDraft] committed-event dispatch failed", docNo, err);
        }
      }

      /* ─── Sales-negotiation claim escalation ──────────────────
         Per briefs/sales-negotiations-hold-release.md Phase 6.
         When a Pro Forma or Sale commits against a stone, every
         active claim on that stone flips to `escalated` with the
         right reason. The band stops showing the lapsing-clock and
         instead reads "Pro Forma sent — awaiting reply" until the
         doc is paid / voided. Fire-and-forget; failure can't block
         the commit. Consign Out (CO) deliberately excluded — memo
         out is not a closed deal. */
      if (draft.subtype === "PF" || draft.subtype === "SI") {
        const singleIds = (draft.lineItems ?? [])
          .map((li) => (li as { singleId?: string }).singleId)
          .filter((id): id is string => typeof id === "string" && id.length > 0);
        if (singleIds.length > 0) {
          void import("@/lib/supabase/stoneClaimsRepo").then(({ escalateClaimsOnDocCommit }) =>
            escalateClaimsOnDocCommit({
              stoneIds: singleIds,
              docNo,
              docSubtype: draft.subtype as "PF" | "SI",
              actorId: "system",     // RLS trigger overrides with auth.uid()
              actorName: "Ben",
              entity: draft.entity,
            }).catch((err) => {
              console.warn("[draftDocumentStore] claim escalation failed:", err);
            }),
          );
        }
      }

      /* ─── Accounting cascade — Phase 10 of accounting-redesign ───
         Fire-and-forget paired debit/credit entry per the doc subtype
         trigger map (documentCascade.ts). Best-effort: failure doesn't
         block the commit. Idempotent via document_id check.

         G12(a) write-ahead marker (2026-07-02): mark the doc "pending" BEFORE
         invoking the cascade, not just on a caught failure. The G12 bugs
         (PI26-052/304/308 committing with zero GL/stones) were promises that
         never resolved at all — a killed nav/reload skips BOTH .then() and
         .catch(), so a failure-only flag never fires either. A write-ahead
         flag persists regardless of how the promise dies, so a silently-dead
         cascade still shows "books out of sync" + Retry instead of a clean
         (lying) Committed. Cleared below on any non-error outcome.

         Ordering (Codex P2, 2026-07-02): the mark's PERSIST is async, so a
         fast cascade could call clear while the pending write is still in
         flight — if clear's patch wins and the pending patch lands last, a
         clean commit sticks at "pending". So capture the mark promise and
         `await` it inside the resolver BEFORE clearing / re-marking, which
         orders the two data writes deterministically (clear/real-error wins)
         WITHOUT delaying the cascade (they run concurrently). The in-memory
         flag + event are set synchronously inside markBooksOutOfSync, so the
         write-ahead protection during a killed nav is unaffected. */
      const writeAheadMark = markBooksOutOfSync(committedDraft, "commit", "pending — cascade in flight");
      void cascadeDocumentCommit(committedDraft as unknown as Parameters<typeof cascadeDocumentCommit>[0])
          .then(async (result) => {
            await writeAheadMark.catch(() => undefined); // order the pending write before clear/re-mark
            if (result.status === "skipped") {
              /* A silent skip is how the PI26-054 receive lost its GL pair —
                 surface the reason so a skipped cascade is always visible.
                 Every skip reason here (no-amount, no-mapping-for-*, voided,
                 already-cascaded) is a DESIGNED no-op, not drift — clear the
                 write-ahead flag the same as a successful fire. */
              console.log(`[draftDocumentStore] cascade skipped for ${docNo}: ${"reason" in result ? result.reason : "?"}`);
              void clearBooksOutOfSync(committedDraft);
            } else if (result.status === "fired") {
              console.log(`[draftDocumentStore] cascade fired for ${docNo}: ${result.transactionId}`);
              void clearBooksOutOfSync(committedDraft);
            } else if (result.status === "partial") {
              /* Partly posted (2026-07-26): the gross pair IS on the books but a
                 required leg — the VAT reclassification, the cost-of-goods leg,
                 or both — is NOT. Treated as "fired" before this branch existed,
                 which cleared the flag and removed the Retry badge, making the
                 repair path dead code in production. The doc is on the books, so
                 this is not a failure; it is an out-of-sync doc that must keep
                 its badge + Retry. Which leg is missing comes from the result —
                 never assumed to be VAT. */
              /* Two shapes reach here, and they must not be worded the same.
                 With legs missing, the story is "a required line didn't post".
                 With NONE missing (2026-07-26) the run owed nothing and still
                 refused to call itself synced: the rows already on the books
                 contradict this document's own book pin, or the stage is
                 double-posted. Saying "didn't post" there would be false —
                 everything posted, in the wrong place. */
              const anomalyOnly = result.missing.length === 0;
              const legs = describeMissingLegs(result.missing);
              const summary = anomalyOnly
                ? `ledger rows need review — ${result.error}`
                : `${legs} not posted — ${result.error}`;
              console.warn(
                `[draftDocumentStore] cascade partly posted for ${docNo} (${
                  anomalyOnly ? `anomaly: ${result.anomaly ?? "?"}` : `missing ${result.missing.join(", ")}`
                }):`,
                result.error,
              );
              pushActivity({
                actor: "System",
                action: "cascade partly posted",
                target: docNo,
                targetType: "document",
                detail: summary.slice(0, 200),
                entity: draft.entity ?? "br",
              });
              void markBooksOutOfSync(committedDraft, "commit", summary);
              emitToast(
                anomalyOnly
                  ? `${docNo} posted, but its ledger rows need review — ${result.error}`
                  : `${docNo} is on the books, but its ${legs} didn't post — use Retry posting on the document.`,
                "warn",
              );
            } else if (result.status === "failed") {
              /* Re-audit 2026-05-17 (fourth pass): cascade failure used
                 to vanish into console.warn — operator had no way to
                 know books were out of sync. Now also emits an Activity
                 Log entry so it surfaces in entity dashboards and any
                 future triage UI doesn't have to invent a parallel
                 reporting channel. */
              console.warn(`[draftDocumentStore] cascade failed for ${docNo}:`, result.error);
              pushActivity({
                actor: "System",
                action: "cascade failed",
                target: docNo,
                targetType: "document",
                detail: result.error.slice(0, 200),
                entity: draft.entity ?? "br",
              });
              /* B3: persist the (already write-ahead-set) books-out-of-sync
                 flag with the REAL error, replacing the "pending" placeholder.
                 Uses committedDraft (final total), not the stale pre-commit
                 draft — matches the object the write-ahead mark used. */
              void markBooksOutOfSync(committedDraft, "commit", result.error);
            }
          })
          .catch(async (err) => {
            await writeAheadMark.catch(() => undefined); // order the pending write before re-mark
            /* Pass-7 audit: the dynamic-import error path used to
               vanish into console.error. If the cascade module fails
               to load (bundling regression, offline import map miss,
               etc.) the commit succeeded but the books drift silently.
               Same activity-log signal as a normal cascade failure. */
            console.error("[draftDocumentStore] cascade invocation failed:", err);
            const msg = err instanceof Error ? err.message : String(err);
            pushActivity({
              actor: "System",
              action: "cascade invocation failed",
              target: docNo,
              targetType: "document",
              detail: msg.slice(0, 200),
              entity: draft.entity ?? "br",
            });
            /* B3: same books-out-of-sync flag if the cascade invocation itself
               threw — the commit succeeded but the books drifted. Replaces
               the write-ahead "pending" placeholder with the real error. */
            void markBooksOutOfSync(committedDraft, "commit", msg);
          });

      /* ─── Inventory mutations on commit ───
         Per goods-intake-outtake.md §3.4 — every commit must update the
         inventory items referenced by the draft's line items.

         INTAKE (PI/PS/CI/CN-in): for lines with draftStoneId, create a
         new stone record. For lines with singleId, update the existing
         stone's status (CN reversals).

         OUTTAKE (SI/PF/CO): for lines with singleId, flip the existing
         stone's status per STATUS_SIDE_EFFECTS. Clear pendingOutOn.
      */
      const sideEffect = STATUS_SIDE_EFFECTS[draft.subtype];
      /* PF (pro forma) and BQ (buy quote) are non-binding quotes — committing
         one must NOT move inventory. Stock only changes on a real Sale (SI),
         Consign Out (CO), or an intake. Without this guard a committed pro
         forma silently reduced parcel carats / flagged singles, so quoting a
         buyer drained stock. (Decision: Ben 2026-05-21 — "a pro forma is just
         a quote; stock should only move on a real Sale or Consign Out.") */
      /* §5b — Intercompany ATELIER transfer books stock ONCE (Ben, 2026-07-22).
         When an atelier production card draws a BR stone/parcel into an OJ
         jewel it raises a paired SI (BR sells) + PI (OJ buys). The card's OWN
         reserve→consume lifecycle already owns the physical BR decrement (the
         single is soft-deleted / the parcel's carats drop on completion). So
         the SI/PI must post only their MONEY legs (the GL cascade above already
         ran) and must NOT move stock again — otherwise the SI would flip the
         still-reserved stone to SOLD and re-draw the parcel on top of consume,
         double-counting BR inventory. Skip the whole stock side-effect pass for
         them. Guarded to origin === "atelier": a movements-CONSOLIDATION
         intercompany transfer has no competing reserve/consume, so it KEEPS its
         outtake and the single-decrement still holds. */
      const atelierIntercoPaper = intercoTransferSkipsStockOuttake(
        draft.source as { channel?: string; origin?: string } | undefined,
      );
      /* `sideEffect &&` narrows the binding for the loop below; the REAL gate
         is the shared predicate (entry exists + not a PF/BQ quote — see the
         2026-05-21 decision in commitAppliesStatusSideEffects), the SAME one
         the void path keys its restores on, so the two cannot drift. */
      if (
        sideEffect &&
        draft.lineItems &&
        commitAppliesStatusSideEffects(draft.subtype) &&
        !atelierIntercoPaper
      ) {
        const direction = DOC_DIRECTION_MAP[draft.subtype];
        const isIntake = direction === "in";

        /* Stones-table records touched by this commit (new intake stones
           + outtake status flips). Mirrored to Supabase after the loop —
           before this, the side-effect only mutated the in-memory array
           so a sold stone reverted to "available" on the next reload /
           on any other device. (jewels / findings / mountings also live
           in the stones table via `kind`. Parcels / coloured gems /
           gem-parcels share that same table (kinds parcel-natural |
           parcel-lab | gem-single | gem-parcel) and the Parcels /
           GemsSingles / GemsParcels screens already hydrate from it —
           so they get the same fire-and-forget commit mirror here. */
        const touchedStones: Array<Record<string, unknown>> = [];
        const touchedParcels: Array<Record<string, unknown>> = [];
        const touchedGems: Array<Record<string, unknown>> = [];
        const touchedGemParcels: Array<Record<string, unknown>> = [];
        const touchedJewels: Array<Record<string, unknown>> = [];
        const touchedMountings: Array<Record<string, unknown>> = [];
        const touchedFindings: Array<Record<string, unknown>> = [];
        /* PRE-MUTATION snapshot per parcel id — the baseline the Supabase
           mirror diffs against, so it can write ONLY what this commit changed
           instead of the store's whole (possibly stale) row. Taken on FIRST
           touch: two lines against the same parcel share one true "before". */
        const parcelBaselines = new Map<string, Record<string, unknown>>();
        const baselineParcel = (p: Record<string, unknown>) => {
          const pid = typeof p.id === "string" ? p.id : "";
          if (pid && !parcelBaselines.has(pid)) {
            parcelBaselines.set(pid, snapshotParcelBaseline(p));
          }
        };
        /* ── Live stock in, ONCE per parcel, and the baseline moves with it ──
           Adopting the DB's carats is NOT a change this commit made — it is the
           in-memory row catching up to the database before anything is taken
           from (or put back into) it. So the field-diff baseline is re-taken on
           top of the adopted row: otherwise every commit would propose
           `seed → live` as its own edit, and the merge mirror's inventory guard
           (which refuses a guarded field edited off a base the row has moved
           from) would refuse the write outright. That is exactly how a credit
           note's returned carats were silently never persisted.

           Re-taken here and not later: the draft-reservation flags are cleared
           AFTER this call, so they stay part of the diff and still get written.

           ONCE per parcel, not per line — a second adoption would undo the
           first line's take before the second line was computed. */
        const adoptedParcels = new Set<string>();
        const adoptLiveStockOnce = (p: Record<string, unknown>, parcelId: string) => {
          const live = liveParcelStock(parcelId);
          if (!adoptedParcels.has(parcelId)) {
            adoptedParcels.add(parcelId);
            if (adoptLiveParcelStock(p, live)) {
              parcelBaselines.set(parcelId, snapshotParcelBaseline(p));
            }
          }
          return live;
        };
        /* One write plan per parcel this commit draws CARATS from — the live
           reading the take was computed against (the CAS baseline) plus the
           asks, so a write that loses the race can redo its own work on fresh
           numbers instead of overwriting the winner. See parcelOuttakeWrite.ts.

           BOTH maps, deliberately: they cover DISJOINT halves of
           `touchedParcels`. A drawn parcel takes the outtake writer (it can
           re-gate and replay the take); a parcel this commit only RESTORED or
           re-flagged (the credit-note block, which never reaches the outtake
           path) takes the merge mirror keyed on `parcelBaselines`. Neither
           half may ride a blind whole-row upsert — there no longer is one. */
        const parcelWrites = new Map<string, ParcelOuttakePlan>();
        /* The RESTORE half's record of what it put back, per parcel. Not a
           write plan (the merge mirror does that write) — it is what a failed
           restore needs to be retryable: the same durable marker, red chip and
           Retry a failed draw gets, replayed through the restore kernel. */
        const parcelRestores = new Map<
          string,
          {
            parcelId: string;
            asks: ParcelAskLineShape[];
            /* Same three carries as a draw plan — the take's name, and the
               custody entry a retry has no other way to reproduce. */
            opKey: string;
            event?: Record<string, unknown>;
          }
        >();

        for (const line of draft.lineItems) {
          /* ── INTAKE: create new stones from draft line items ──
             A stone-shaped intake line must mint EVEN WHEN its creation path
             never stamped a draftStoneId — migrated + seed movement drafts
             don't carry one (PI26-054's 6 certed lines all skipped here and
             the receive stocked nothing, found 2026-07-01). A cert number or
             a single-stone carat weight identifies a mintable single; lines
             that reference existing inventory (singleId/gem), parcels, or
             jewellery/material keep their own paths below. */
          /* Description-parse FALLBACK for lines whose spec lives only in
             the display text ("GIA RBC 1,02 D VS2 3X N [7412]") — seed +
             migrated drafts carry no structured fields, and the first fixed
             receive minted a substance-less stone (DS26-XP1T: rep/color/clar
             empty, shape "GIA", 2026-07-01). Structured fields always win;
             the regexes only fill holes. Hoisted ABOVE the predicate
             (2026-07-02): a fully text-only line never minted at all because
             the gate demanded structured reportNo/caratWeight before the
             parse ever ran (PI26-305/306: doc + GL posted, zero stones). */
          /* The description-parsing and the "is this a loose stone arriving"
             test both moved to @/logic/documents/stoneIntakeShape, unchanged,
             so the VOID can ask the identical question when it decides whether
             a legacy intake line was supposed to have minted something. Forking
             it would put the two answers on a collision course. */
          const hints = parseStoneDescriptionHints(line.description ?? "");
          const { dLab, dRep, dShape, dCt, dClar, dColor } = hints;

          const stoneShapedIntake = isIntake && isStoneShapedIntakeLine(line, hints);
          /* IDEMPOTENCY (mirror the parcels `tookCt` guard at the OUTTAKE
             below): a line already stamped mintedStoneId stocked its stone
             once. Without this, a re-commit — e.g. the doc upsert 500'd during
             a DB storm, hydration reverted the doc to draft, and a second
             Commit click fired — mints a SECOND physical stone (fresh random
             id) against the same purchase, over-stating inventory while the GL
             cascade correctly books the AP liability only once. Skip on re-commit. */
          if (isIntake && !line.mintedStoneId && (line.draftStoneId || stoneShapedIntake)) {
            const yy = new Date().getFullYear().toString().slice(-2);
            const seq = Math.random().toString(36).slice(2, 6).toUpperCase();
            const newId = `DS${yy}-${seq}`;
            const shapeCode =
              line.shape?.slice(0, 2).toUpperCase() ?? dShape ?? "RB";

            const newStone: Record<string, unknown> = {
              id: newId,
              lab: line.lab ?? dLab ?? "NON",
              rep: line.reportNo ?? dRep ?? "",
              shp: shapeCode,
              ct: line.caratWeight ?? dCt ?? 0,
              color: line.color ?? dColor ?? "",
              clar: line.clarity ?? dClar ?? "",
              cut: line.cut ?? "—",
              pol: "—",
              sym: "—",
              make: "—",
              fl: line.fluorescence ?? "N",
              /* Material routing: carry natural-vs-lab from the line so the
                 received stone lands in the right Stock bucket (Natural vs
                 Lab-Grown). Singles filters by `synthetic`; without this every
                 intake defaulted to natural. (The bulk-import path sets this on
                 the stone directly via stoneListToStones; this fixes the
                 manual doc-commit receive path.) */
              synthetic: line.synthetic === true,
              kind: line.synthetic === true ? "single-lab" : "single-natural",
              rap: line.rapPrice ?? 0,
              disc: line.discount ?? 0,
              pct: line.pricePerCarat ?? 0,
              total: line.amount ?? 0,
              bar: "#10b981",
              sc: sideEffect.sc,
              loc: draft.entity === "gd" ? "PAR" : "ANR",
              flg: draft.entity === "gd" ? "🇫🇷" : "🇧🇪",
              shf: "",
              doc: "",
              ds: line.discount ?? 0,
              ps: line.pricePerCarat ?? 0,
              ts: line.amount ?? 0,
              /* Structured shape first — description.split(" ")[0] used to win
                 and stamped "GIA" as the shape on parsed seed lines. */
              shape: line.shape ?? dShape ?? line.description?.split(" ")[0] ?? "Round",
              grd: "medium",
              cul: "none",
              ln: 0, wd: 0, dp: 0,
              lsr: false,
              sld: false,
              rn: false,
              dx: false,
              own: sideEffect.own ?? (draft.subtype === "CI" ? `CI-${draft.contactId ?? draft.contact}` : "OS"),
              ec: "",
              bgm: "None",
              shade: "NONE",
              lust: "G",
              mlk: "None",
              depthPct: 0,
              tablePct: 0,
              media: line.reportNo ? [{ t: "cert", l: `${line.lab ?? "NON"} ${line.reportNo}` }] : [],
              purch: {
                date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" }).replace(/\//g, "."),
                from: draft.contact,
                doc: docNo,
                rapAtBuy: line.rapPrice ?? 0,
              },
              /* THE COMPANY THIS STONE BELONGS TO. Absent until 2026-07-27,
                 which is why stoneToRow defaulted every minted stone to "br"
                 and why the void's intake removal could not tell one company's
                 stones from another's — document numbers repeat across BR / OJ
                 / GD, so oj's PI26-300 and br's PI26-300 both matched. Jewels
                 already carry it via buildJewelIntakeRecord; singles do now
                 too. (Historical stones minted before this line still have no
                 stamp, which is exactly why the void CLAIMS an unstamped stone
                 rather than skipping it.) */
              entity: draft.entity,
              /* Paper trail flags (goods-intake-outtake.md §3.4) */
              fromDoc: docNo,
              pendingOutOn: undefined,
              lockedByDraft: false,
              /* Intake provenance */
              intakeSource: line.intakeSource ?? "manual",
              intakeDraftId: docNo,
              /* Canonical keys so stoneToRow fills the REAL columns —
                 without these the minted stone persists with cert_no/spec/
                 cost_basis all NULL (substance lives only in data jsonb;
                 SQL-level cert matching + CoC go blind). Found 2026-07-01
                 on the first fixed receive (stone 17bb94c9…, PI26-053). */
              certNo: line.reportNo ?? dRep ?? null,
              certLab: line.lab ?? dLab ?? null,
              costBasis: typeof line.amount === "number" ? line.amount : null,
              costCurrency: line.currency ?? draft.amountCurrency ?? null,
              intakeDocId: docNo,
              intakeAt: new Date().toISOString(),
            };

            stonesData.push(newStone as (typeof stonesData)[number]);
            touchedStones.push(newStone);
            /* Stamp the once-only marker so a re-commit can't mint again
               (persisted with the draft, same as the parcels `tookCt` stamp). */
            line.mintedStoneId = newId;
          }

          /* ── INTAKE: create a new JEWEL from a finished-piece intake line ──
             A line naming a finished-piece TYPE (jewelryType) received on an
             inbound PI/CI/CN is NOT a loose stone (the stone-intake predicate
             above requires !jewelryType) and has no `jewelId` yet (that's an
             EXISTING piece). Before this, such a line committed the document +
             posted the GL purchase pair (Dr Inventory / Cr AP) but stocked
             NOTHING — the received jewel silently never entered Jewels inventory.
             Mint it via the pure kernel, incl. its once-only re-commit guard
             (`mintedJewelId`). Raw-metal (metalType-only) + mounting
             (settingType-only) lines are deliberately excluded — see
             isJewelIntakeLine. */
          if (isIntake && !line.mintedJewelId && isJewelIntakeLine(line)) {
            const yy = new Date().getFullYear().toString().slice(-2);
            const seq = Math.random().toString(36).slice(2, 6).toUpperCase();
            const newJewelId = `JW${yy}-${seq}`;
            const newJewel = buildJewelIntakeRecord(line, {
              id: newJewelId,
              nowIso: new Date().toISOString(),
              entity: draft.entity,
              docNo,
              docType: draft.type,
              subtype: draft.subtype,
            });
            jewelsStock.push(newJewel);
            touchedJewels.push(newJewel as unknown as Record<string, unknown>);
            pushActivity({
              actor: "Ben",
              action: "committed",
              target: newJewelId,
              targetType: "jewel",
              detail: `${newJewelId} received → In Stock`,
              entity: draft.entity,
              navId: `${draft.entity}-jewels`,
            });
            /* Once-only marker — a re-commit can't mint a second jewel. */
            line.mintedJewelId = newJewelId;
          }

          /* ── OUTTAKE: update existing stone status ── */
          if (!isIntake && line.singleId) {
            const idx = stonesData.findIndex((s) => s.id === line.singleId);
            if (idx >= 0) {
              const stone = stonesData[idx] as Record<string, unknown>;
              stone.sc = sideEffect.sc;
              stone.doc = docNo;
              if (sideEffect.sld) stone.sld = true;
              /* The stone has moved on: whatever credit note last returned it
                 no longer holds it, so its ownership stamp goes. (A CN reaches
                 this block too — its own block below re-stamps it.) */
              stone.cnReturnDoc = undefined;
              /* Clear draft reservation flags */
              stone.pendingOutOn = undefined;
              stone.lockedByDraft = false;
              touchedStones.push(stone);
              pushActivity({
                actor: "Ben",
                action: "committed",
                target: line.singleId,
                targetType: "stone",
                detail: `${line.singleId} → ${sideEffect.sc}`,
                entity: draft.entity,
                navId: `${draft.entity}-singles`,
              });
            }

          }

          /* ── OUTTAKE: parcels ──
             CN is EXCLUDED here — a credit note RETURNS goods; running it
             through the outtake math re-subtracted the returned carats
             (the CN block below restores them instead).
             IDEMPOTENCY: a line already stamped tookCt was committed once.
             Seen live 2026-07-02 — the doc upsert 500'd during a DB storm,
             hydration reverted the doc to draft while the stock move had
             persisted, and a second Commit click would have double-booked
             the carats. Skip the stock+event side-effect on re-commit. */
          if (!isIntake && draft.subtype !== "CN" && line.parcelId && line.tookCt == null) {
            /* THE ROW COMES FROM THE DATABASE NOW (repoint, 2026-07-26). This
               `if` used to read `parcelsData.findIndex(...)`, and for every
               parcel the app actually holds that returned −1 — so the entire
               block below never ran: no carats out, no effective take stamped on
               the line, no custody event, no write plan. The commit gate above
               judged those same parcels correctly off the live snapshot, which
               made it the worst of both worlds: an overdraw guard that refuses
               and then debits nothing.

               The gate already refused any line whose parcel does not resolve,
               so a miss here is not an operator-facing case — it is the
               belt-and-braces skip the original `idx >= 0` was. */
            const resolvedParcel = parcelRows.resolve(line.parcelId);
            if (resolvedParcel.kind === "resolved") {
              const parcel = resolvedParcel.row;
              baselineParcel(parcel); // BEFORE any mutation — see parcelBaselines
              /* LIVE TRUTH BEFORE THE TAKE (review round 2, 2026-07-26). The
                 gate judges the live row but this mutation used to compute
                 `seed − take` and mirror THAT. Live 3 ct free, seed 10, a 2 ct
                 ask: the gate passed it and the write landed avail 8 — the
                 production card's 7 ct draw erased, and its prodCardDraws entry
                 with it. The in-memory row adopts the DB's stock first, so the
                 kernel subtracts from what the parcel really holds. A parcel
                 with no live row (pure seed / no DB) is unchanged — there is no
                 truer number to adopt. */
              const live = adoptLiveStockOnce(parcel, line.parcelId);
              parcel.pendingOutOn = undefined;
              parcel.lockedByDraft = false;

              /* Pure kernel (parcelOuttake.ts): sub-band lines reduce their
                 band + the headline; whole-parcel lines (un-sieved) reduce
                 by the LINE's carats — a partial whole-parcel sale used to
                 flip the parcel out and zero avail, vanishing the unsold
                 remainder from stock. Status flips only when depleted. */
              const shape = parcel as unknown as OuttakeParcelShape;
              const out = computeOuttake(shape, line);
              if (out) {
                /* THE PLAN IS REGISTERED ONLY NOW (review round 4, 2026-07-26).
                   It used to be created before the kernel ran, so a line whose
                   band does not resolve — the kernel returns null and NOTHING
                   moves — still produced a plan with zero asks. That plan then
                   took the outtake writer (writing a row this commit had not
                   changed the stock of) and, worse, held the parcel "settling"
                   for the full PARCEL_WRITE_SETTLE_MAX_MS window, refusing
                   every other commit on that parcel for ~30 seconds over a line
                   that moved nothing. A parcel with no take now falls through
                   to the merge mirror, which writes only the flag clears.

                   Recorded only when the kernel really took something for the
                   same reason: replaying a refused line against a fresh row
                   that HAS that band would take carats this commit never took.

                   The ask carries the EFFECTIVE take, not the request: a
                   whole-parcel line with no carats means "take everything
                   free", and replaying that against a fuller row would move
                   more than the document stamped (and than a void would put
                   back). The replay must redo THIS take, not re-decide it. */
                let plan = parcelWrites.get(line.parcelId);
                if (!plan) {
                  plan = {
                    parcelId: line.parcelId,
                    row: parcel,
                    /* THE NAME OF THIS TAKE (gate finding, 2026-07-26). One key
                       per document, parcel and direction — which is exactly the
                       granularity of a plan, since a plan already aggregates
                       every line of this document that draws on this parcel.
                       The write puts it on the parcel's chain of custody, so a
                       replay in another tab reads it off the DATABASE and
                       recognises a take that has already landed instead of
                       debiting it a second time. */
                    opKey: `${docNo}#${line.parcelId}#draw`,
                    /* The pre-take snapshot (live stock already adopted onto
                       it), so the write can send ONLY the fields this commit
                       changed instead of the row's whole data blob. */
                    baseline: parcelBaselines.get(line.parcelId),
                    asks: [],
                    /* The reading the take is computed against IS the CAS
                       baseline. Absent (no live row for this parcel) → the
                       write REFUSES; it never falls back to a blind whole-row
                       upsert. See parcelOuttakeWrite, rule 1. */
                    expectedUpdatedAt: live?.updatedAt,
                    outStatus: parcelOutStatus(draft.subtype),
                  };
                  parcelWrites.set(line.parcelId, plan);
                  /* From this instant the snapshot is behind: the carats are
                     out of the in-memory row and the DB write has not started.
                     Mark the parcel settling SYNCHRONOUSLY, before any await,
                     so a second commit in the window is refused instead of
                     being judged on the pre-take figure. Cleared once the write
                     has settled AND the snapshot has been re-read (see the
                     write block below). */
                  beginParcelWrite(line.parcelId);
                }
                const drawBand = line.subParcelId && Array.isArray(parcel.subs)
                  ? (parcel.subs as Array<Record<string, unknown>>).find((s) => s.id === line.subParcelId)
                  : undefined;
                plan.asks.push({
                  parcelId: line.parcelId,
                  subParcelId: line.subParcelId,
                  caratWeight: out.tookCt,
                  /* The EFFECTIVE pieces, so a replay moves the same stones
                     rather than re-deriving a count from a row that has moved. */
                  piecesMoved: out.tookPcs,
                  /* And WHICH band, described — band ids are positional, so a
                     concurrent re-sort can point this id at other stones. */
                  bandFingerprint: line.subParcelId ? bandFingerprint(drawBand) : undefined,
                });
                if (out.sub && Array.isArray(parcel.subs)) {
                  const sub = (parcel.subs as Array<Record<string, unknown>>).find((s) => s.id === out.sub!.id);
                  if (sub) { sub.ct = out.sub.ct; sub.pcs = out.sub.pcs; }
                }
                parcel.ct = out.parcel.ct;
                parcel.pcs = out.parcel.pcs;
                parcel.avail = out.parcel.avail;
                if (out.depleted) parcel.status = parcelOutStatus(draft.subtype);

                /* Stamp the EFFECTIVE take on the line so void / credit
                   note can reverse exactly what happened (requests get
                   clamped to stock). */
                line.tookCt = out.tookCt;
                line.piecesMoved = out.tookPcs;

                /* Ledger event — the DNA chain of custody, lifetime cells,
                   Analytics and the memo owed-back strip were blind to
                   every REAL transaction (only seed history showed; a
                   committed Consign-Out had no owed-back line and no way
                   back to ACTIVE). SI → SELL, PF → RESERVE, CO → MEMO OUT. */
                const evType = draft.subtype === "SI" ? "SELL" : draft.subtype === "PF" ? "RESERVE" : draft.subtype === "CO" ? "MEMO OUT" : null;
                if (evType) {
                  const custody: Record<string, unknown> = {
                    date: eventDate(),
                    type: evType,
                    sieve: drawBand?.sieve,
                    mm: drawBand?.mm,
                    user: "BA",
                    to: draft.contact || "—",
                    doc: draft.doc,
                    ct: -out.tookCt,
                    pcs: out.tookPcs > 0 ? -out.tookPcs : undefined,
                    pctSell: line.pricePerCarat,
                    total: line.amount,
                    bal: out.parcel.ct,
                    comment: line.subParcelId ? `Band ${line.subParcelId}` : "Whole parcel",
                    /* The take's name rides ON the custody entry, which is what
                       makes the database itself the answer to "has this landed?"
                       — see parcelOuttakeWrite's opKey. */
                    opKey: plan.opKey,
                  };
                  if (Array.isArray(parcel.events)) {
                    (parcel.events as Array<Record<string, unknown>>).unshift(custody);
                  }
                  /* THE PLAN CARRIES IT TOO (gate finding, 2026-07-26). A RETRY
                     starts from a row read fresh from the database, which never
                     received the entry above — so a successful retry moved the
                     carats and left the parcel's own history with nothing to say
                     where they went, while the warning cleared. ONE custody line
                     per parcel, exactly as the first-try path does.

                     And it testifies for the WHOLE operation, not the first line
                     of it (ship gate 2026-07-27). The plan's key names every ask
                     against this parcel, and the retry check compares the
                     recorded carats against that SUM — so freezing the first
                     line's figure made a landed two-line take read back as
                     "applied differently", leaving a warning nobody could clear
                     on a write that was already correct. The figures accumulate;
                     the balance is the latest one (the take is finished), and a
                     price that differs line to line is left unstated rather than
                     claiming one of them for all. */
                  if (!plan.event) {
                    plan.event = custody;
                  } else {
                    const prev = plan.event;
                    const num = (v: unknown): number => (typeof v === "number" ? v : 0);
                    prev.ct = num(prev.ct) - out.tookCt;
                    const pcs = num(prev.pcs) + (out.tookPcs > 0 ? -out.tookPcs : 0);
                    prev.pcs = pcs < 0 ? pcs : undefined;
                    prev.total = num(prev.total) + num(line.amount);
                    prev.bal = out.parcel.ct;
                    if (prev.pctSell !== line.pricePerCarat) prev.pctSell = undefined;
                    if (prev.sieve !== drawBand?.sieve) prev.sieve = undefined;
                    if (prev.mm !== drawBand?.mm) prev.mm = undefined;
                    prev.comment = "Multiple lines";
                  }
                }
              }

              touchedParcels.push(parcel);
              pushActivity({
                actor: "Ben",
                action: "committed",
                target: line.parcelId,
                targetType: "parcel",
                detail: `${line.parcelId} → ${out?.depleted ? parcelOutStatus(draft.subtype) : `−${out?.tookCt ?? 0} ct`}`,
                entity: draft.entity,
                navId: `${draft.entity}-parcels`,
              });
            }
          }

          /* ── OUTTAKE: gems (colored singles) ── */
          if (!isIntake && line.gemSingleId) {
            const idx = gemsData.findIndex((g) => g.id === line.gemSingleId);
            if (idx >= 0) {
              const gem = gemsData[idx] as Record<string, unknown>;
              gem.sc = sideEffect.sc;
              /* Moved on — see the stone above. */
              gem.cnReturnDoc = undefined;
              gem.pendingOutOn = undefined;
              gem.lockedByDraft = false;
              touchedGems.push(gem);
              pushActivity({
                actor: "Ben",
                action: "committed",
                target: line.gemSingleId,
                targetType: "gem",
                detail: `${line.gemSingleId} → ${sideEffect.sc}`,
                entity: draft.entity,
                navId: `${draft.entity}-gems`,
              });
            }
          }

          /* ── OUTTAKE: gem parcels ── */
          if (!isIntake && line.gemParcelId) {
            const idx = gemParcelsData.findIndex((gp) => gp.id === line.gemParcelId);
            if (idx >= 0) {
              const gp = gemParcelsData[idx] as Record<string, unknown>;
              gp.sc = sideEffect.sc;
              gp.pendingOutOn = undefined;
              gp.lockedByDraft = false;
              touchedGemParcels.push(gp);
              pushActivity({
                actor: "Ben",
                action: "committed",
                target: line.gemParcelId,
                targetType: "gem-parcel",
                detail: `${line.gemParcelId} → ${sideEffect.sc}`,
                entity: draft.entity,
                navId: `${draft.entity}-gem-parcels`,
              });
            }
          }

          /* ── OUTTAKE: jewels (finished pieces) ── */
          if (!isIntake && line.jewelId) {
            const idx = jewelsStock.findIndex((j) => j.id === line.jewelId);
            if (idx >= 0) {
              const j = jewelsStock[idx];
              const newStatus = JEWEL_STATUS_BY_SUBTYPE[draft.subtype] ?? "In Stock";
              j.status = newStatus;
              /* Moved on — see the stone above. */
              j.cnReturnDoc = undefined;
              j.pendingOutOn = undefined;
              j.lockedByDraft = false;
              touchedJewels.push(j as unknown as Record<string, unknown>);
              j.events.unshift({
                date: new Date().toISOString().slice(0, 10),
                type: draft.subtype === "SI" ? "sold" : "reserved",
                detail: `${draft.type} ${docNo} · ${newStatus}`,
                actor: "Ben",
                ref: docNo,
                refType: draft.subtype.toLowerCase(),
              });
              pushActivity({
                actor: "Ben",
                action: "committed",
                target: line.jewelId,
                targetType: "jewel",
                detail: `${line.jewelId} → ${newStatus}`,
                entity: draft.entity,
                navId: `${draft.entity}-jewels`,
              });
            }
          }

          /* ── OUTTAKE / INTERNAL: mountings (counted inventory, qty-based) ──
             Only SI actually consumes qty. PF/CO/SN reservations show via
             pendingOutOn chip — no qty change until committed sale. Shared
             predicate with the void's re-credit so the two cannot drift. */
          if (!isIntake && line.mountingId && commitConsumesComponentQty(draft.subtype)) {
            const q = line.quantity ?? 1;
            /* Deduct via the override store (never the seed const) + log the
               sale; the returned clone (flags cleared) feeds the mirror. */
            const m = applyMountingStockDelta(line.mountingId, -q, {
              date: new Date().toISOString().slice(0, 10),
              type: "sold",
              detail: `Sold ${q} via ${docNo}`,
              value: `-${q}`,
              actor: "Ben",
              ref: docNo,
              refType: "si",
            });
            if (m) {
              touchedMountings.push({ ...m, pendingOutOn: undefined, lockedByDraft: false } as unknown as Record<string, unknown>);
            }
          }

          /* ── OUTTAKE / INTERNAL: findings (counted inventory) ── */
          if (!isIntake && line.findingId && commitConsumesComponentQty(draft.subtype)) {
            const q = line.quantity ?? 1;
            const f = applyFindingStockDelta(line.findingId, -q, {
              date: new Date().toISOString().slice(0, 10),
              type: "sold",
              detail: `Sold ${q} via ${docNo}`,
              value: `-${q}`,
              actor: "Ben",
              ref: docNo,
              refType: "si",
            });
            if (f) {
              touchedFindings.push({ ...f, pendingOutOn: undefined, lockedByDraft: false } as unknown as Record<string, unknown>);
            }
          }

          /* ── CN (reversal) across all inventory types ──
             CN flips items back to a sellable state. For stones / gems /
             gem-parcels this is sc = AVL-INS; for parcels the string is
             "ACTIVE"; for jewels it's "In Stock"; for mountings /
             findings we re-credit qty. */
          if (draft.subtype === "CN") {
            if (line.singleId) {
              const idx = stonesData.findIndex((s) => s.id === line.singleId);
              if (idx >= 0) {
                const stone = stonesData[idx] as Record<string, unknown>;
                stone.sc = "AVL-INS";
                stone.doc = "";
                stone.sld = false;
                /* WHOSE return this is. The status alone cannot say: two
                   credit notes can name the same stone, and voiding the
                   second one would otherwise send back out goods the first
                   still holds returned. Cleared by any later outbound flip. */
                stone.cnReturnDoc = docNo;
                stone.pendingOutOn = undefined;
                stone.lockedByDraft = false;
                touchedStones.push(stone);
              }
            }
            if (line.parcelId && !line.reversed) {
              /* Same repoint as the draw path: the returned carats go back into
                 the DATABASE row, not into a fixture entry that does not exist.
                 A credit note against a real parcel used to restore nothing at
                 all while stamping the line reversed. */
              const resolvedParcel = parcelRows.resolve(line.parcelId);
              if (resolvedParcel.kind === "resolved") {
                const p = resolvedParcel.row;
                baselineParcel(p); // BEFORE any mutation — see parcelBaselines
                /* LIVE TRUTH BEFORE THE RESTORE, symmetric with the draw path
                   (review round 4, 2026-07-26). The restore half used to add
                   the returned carats onto the SEED row and mirror that. The
                   merge mirror compares a guarded money field against the
                   PRE-mutation baseline, so the moment the DB row had moved off
                   the seed — a production-card draw, another operator's sale,
                   anything — the write was refused as stale and the returned
                   carats never reappeared anywhere. Adopting first makes the
                   baseline the row the database actually holds, so the restore
                   is computed on it and lands on it. */
                adoptLiveStockOnce(p, line.parcelId);
                /* Credit note = goods coming BACK. Restore the line's carats
                   (band + headline + avail) — the old block only flipped the
                   status, so the returned stock never reappeared. Status
                   un-flips only from a doc-driven out-state; an ARCHIVED /
                   SPLIT / MERGED parcel stays archived. `!line.reversed`:
                   once-only marker so re-committing a CN (storm re-fire)
                   can't restore the same carats twice.

                   FABRICATION GUARD (ship gate 2026-07-03): a CN line puts
                   back AT MOST what its parent invoice line actually took,
                   and a parent line is given back ONCE across the void path
                   + any number of CNs — the PARENT line's `reversed` flag is
                   the shared latch (the void path stamps + respects the same
                   flag on the same line). Located via reversesLineNo, stamped
                   when the CN was built from the invoice. Without this, void
                   → CN → commit restored the same carats twice, and repeat
                   CNs fabricated stock without bound. Hand-built CNs with no
                   resolvable parent line keep the uncapped legacy behavior. */
                const parentDocObj = draft.parentDoc
                  ? state.drafts.find((d) => d.doc === draft.parentDoc)
                  : undefined;
                const parentLine =
                  line.reversesLineNo != null
                    ? parentDocObj?.lineItems?.find(
                        (pl) => pl.lineNo === line.reversesLineNo && pl.parcelId === line.parcelId,
                      )
                    : undefined;
                if (parentLine?.reversed) {
                  /* Goods already back — the invoice was voided or an earlier
                     CN returned this line. Money netting still applies via
                     apply-credit; stock must not move again. */
                  line.reversed = true;
                  pushActivity({
                    actor: "Ben",
                    action: "committed",
                    target: line.parcelId,
                    targetType: "parcel",
                    detail: `${line.parcelId} → CN ${docNo}: stock already returned (${draft.parentDoc}) — money only`,
                    entity: draft.entity,
                    navId: `${draft.entity}-parcels`,
                  });
                } else {
                const capCt = parentLine?.tookCt;
                const back = computeRestore(
                  p as unknown as OuttakeParcelShape,
                  capCt != null
                    ? { ...line, tookCt: undefined, caratWeight: Math.min(line.caratWeight ?? capCt, capCt) }
                    : line,
                );
                if (back) {
                  if (back.sub && Array.isArray(p.subs)) {
                    const sub = (p.subs as Array<Record<string, unknown>>).find((s) => s.id === back.sub!.id);
                    if (sub) { sub.ct = back.sub.ct; sub.pcs = back.sub.pcs; }
                  }
                  p.ct = back.parcel.ct;
                  p.pcs = back.parcel.pcs;
                  p.avail = back.parcel.avail;
                  /* Record what went back, so a FAILED restore is as loud and
                     as recoverable as a failed draw: the same durable marker,
                     the same red chip, the same Retry — replayed through the
                     restore kernel. And hold the parcel settling from this
                     instant, for the same reason the draw path does: the
                     carats are in the in-memory row and not yet in the DB. */
                  let restore = parcelRestores.get(line.parcelId);
                  if (!restore) {
                    restore = {
                      parcelId: line.parcelId,
                      asks: [],
                      /* Named like the draw half, and in its own direction: a
                         document can only ever draw OR restore on one parcel,
                         but the key says which so the two can never be
                         mistaken for the same landed operation. */
                      opKey: `${docNo}#${line.parcelId}#restore`,
                    };
                    parcelRestores.set(line.parcelId, restore);
                    beginParcelWrite(line.parcelId);
                  }
                  const restoreBand = line.subParcelId && Array.isArray(p.subs)
                    ? (p.subs as Array<Record<string, unknown>>).find((s) => s.id === line.subParcelId)
                    : undefined;
                  restore.asks.push({
                    parcelId: line.parcelId,
                    subParcelId: line.subParcelId,
                    caratWeight: back.tookCt,
                    /* THE PIECES, EXPLICITLY (gate finding, 2026-07-26). This
                       ask recorded carats alone, so a failed restore replayed
                       against a changed row divided by the CURRENT band and
                       could derive ZERO pieces — the carats came back with no
                       stones behind them. */
                    piecesMoved: back.tookPcs,
                    bandFingerprint: line.subParcelId ? bandFingerprint(restoreBand) : undefined,
                  });
                  const restoreCustody: Record<string, unknown> = {
                    date: eventDate(),
                    type: "CREDIT_NOTE",
                    user: "BA",
                    to: draft.contact || "—",
                    doc: draft.doc,
                    ct: back.tookCt,
                    pcs: back.tookPcs > 0 ? back.tookPcs : undefined,
                    /* NEGATIVE — the DNA money rail counts CREDIT_NOTE as
                       money-in, but a credit note REDUCES revenue (goods
                       came back). A positive total would inflate the
                       parcel's net (audit 2026-07-02). */
                    total: -Math.abs(line.amount ?? 0),
                    bal: back.parcel.ct,
                    comment: `Returned via credit note ${docNo}`,
                    opKey: restore.opKey,
                  };
                  if (Array.isArray(p.events)) {
                    (p.events as Array<Record<string, unknown>>).unshift(restoreCustody);
                  }
                  restore.event = restore.event ?? restoreCustody;
                  line.reversed = true;
                  if (parentLine && parentDocObj) {
                    /* Latch the PARENT line + re-dispatch with a fresh
                       lineItems array so the mirror sees a changed doc (an
                       in-place mutation keeps the ref and never persists). */
                    parentLine.reversed = true;
                    updateDraft(parentDocObj.doc, {
                      lineItems: [...(parentDocObj.lineItems ?? [])],
                    });
                  }
                }
                const un = restoreStatus(p.status as string | undefined);
                if (un) p.status = un;
                p.pendingOutOn = undefined;
                p.lockedByDraft = false;
                touchedParcels.push(p);
                }
              }
            }
            if (line.gemSingleId) {
              const idx = gemsData.findIndex((g) => g.id === line.gemSingleId);
              if (idx >= 0) {
                const g = gemsData[idx] as Record<string, unknown>;
                g.sc = "AVL-INS";
                /* Whose return this is — see the stone above. */
                g.cnReturnDoc = docNo;
                g.pendingOutOn = undefined;
                g.lockedByDraft = false;
                touchedGems.push(g);
              }
            }
            if (line.gemParcelId) {
              const idx = gemParcelsData.findIndex((gp) => gp.id === line.gemParcelId);
              if (idx >= 0) {
                const gp = gemParcelsData[idx] as Record<string, unknown>;
                gp.sc = "AVL-INS";
                gp.pendingOutOn = undefined;
                gp.lockedByDraft = false;
                touchedGemParcels.push(gp);
              }
            }
            if (line.jewelId) {
              const idx = jewelsStock.findIndex((j) => j.id === line.jewelId);
              if (idx >= 0) {
                const j = jewelsStock[idx];
                j.status = "In Stock";
                /* Whose return this is — see the stone above. */
                j.cnReturnDoc = docNo;
                j.pendingOutOn = undefined;
                j.lockedByDraft = false;
                touchedJewels.push(j as unknown as Record<string, unknown>);
                j.events.unshift({
                  date: new Date().toISOString().slice(0, 10),
                  type: "stock_adj",
                  detail: `Returned via credit note ${docNo}`,
                  actor: "Ben",
                  ref: docNo,
                  refType: "cn",
                });
              }
            }
            if (line.mountingId) {
              const m = applyMountingStockDelta(line.mountingId, line.quantity ?? 1, {
                date: new Date().toISOString().slice(0, 10),
                type: "stock_adj",
                detail: `Returned ${line.quantity ?? 1} via credit note ${docNo}`,
                value: `+${line.quantity ?? 1}`,
                actor: "Ben",
                ref: docNo,
                refType: "cn",
              });
              if (m) touchedMountings.push(m as unknown as Record<string, unknown>);
            }
            if (line.findingId) {
              const f = applyFindingStockDelta(line.findingId, line.quantity ?? 1, {
                date: new Date().toISOString().slice(0, 10),
                type: "stock_adj",
                detail: `Returned ${line.quantity ?? 1} via credit note ${docNo}`,
                value: `+${line.quantity ?? 1}`,
                actor: "Ben",
                ref: docNo,
                refType: "cn",
              });
              if (f) touchedFindings.push(f as unknown as Record<string, unknown>);
            }
          }

          /* ── INTAKE: mountings / findings qty increment ──
             When we receive more stock of a known mounting/finding we
             bump qty. Creating a brand-new SKU needs a manual row add
             outside the draft flow (out of scope here). */
          if (isIntake && line.mountingId) {
            const q = line.quantity ?? 1;
            const m = applyMountingStockDelta(line.mountingId, q, {
              date: new Date().toISOString().slice(0, 10),
              type: "reorder",
              detail: `Received ${q} via ${docNo}`,
              value: `+${q}`,
              actor: "Ben",
              ref: docNo,
              refType: draft.subtype.toLowerCase(),
            });
            if (m) touchedMountings.push(m as unknown as Record<string, unknown>);
          }
          if (isIntake && line.findingId) {
            const q = line.quantity ?? 1;
            const f = applyFindingStockDelta(line.findingId, q, {
              date: new Date().toISOString().slice(0, 10),
              type: "reorder",
              detail: `Received ${q} via ${docNo}`,
              value: `+${q}`,
              actor: "Ben",
              ref: docNo,
              refType: draft.subtype.toLowerCase(),
            });
            if (f) touchedFindings.push(f as unknown as Record<string, unknown>);
          }
        }

        /* Persist the stones-table side-effects (deep-audit item 5).
           Until now commit only mutated the in-memory array, so a sold
           stone reverted to "available" on the next reload and never
           showed on another device. Fire-and-forget, de-duped by id,
           matching the documents mirror pattern above. */
        if (touchedStones.length > 0 && typeof window !== "undefined") {
          const uniqStones = Array.from(
            new Map(
              touchedStones.map((s) => [String((s as { id?: unknown }).id), s]),
            ).values(),
          );
          void (async () => {
            try {
              if (!supabaseConfigured()) return;
              for (const s of uniqStones) {
                await upsertStone(s).catch((err) =>
                  console.error("[draftDocumentStore] stone mirror failed:", (s as { id?: unknown }).id, err),
                );
              }
            } catch {
              /* Supabase optional — the in-memory mutation already applied. */
            }
          })();
        }

        /* Same fire-and-forget mirror for parcels / coloured gems /
           gem-parcels. They share the stones table under a distinct
           `kind`, and the Parcels / GemsSingles / GemsParcels screens
           already hydrate from it — so without this a sold or
           credit-note-reversed parcel/gem reverted on reload and never
           showed cross-device. Closes the parcels-gems half of
           deep-audit item 5 and the credit-note reversal persistence
           gap that silently affected every inventory type. */
        const mirrorKinded = (
          rows: Array<Record<string, unknown>>,
          kindOf: (r: Record<string, unknown>) => string,
        ) => {
          if (rows.length === 0 || typeof window === "undefined") return;
          const uniq = Array.from(
            new Map(
              rows.map((r) => [String((r as { id?: unknown }).id), r]),
            ).values(),
          );
          void (async () => {
            try {
              if (!supabaseConfigured()) return;
              for (const r of uniq) {
                await upsertStone({ ...r, kind: kindOf(r) }).catch((err) =>
                  console.error("[draftDocumentStore] kinded mirror failed:", (r as { id?: unknown }).id, err),
                );
              }
            } catch {
              /* Supabase optional — in-memory mutation already applied. */
            }
          })();
        };
        /* ═══ ONE HONEST FAILURE PATH, SHARED BY BOTH PARCEL WRITERS ═══
           (review round 4, 2026-07-26 — it used to serve the drawn half only,
           so a failed RESTORE left nothing but a toast that a reload erased.)

           Both parcel writes run DETACHED, after commitDraft has returned: the
           doc is committed, the GL pair posted and the effective carats stamped
           on every line. A refusal, a lost race or a thrown write therefore
           lands in a world where everything else already reads committed. All
           of them set the same PERSISTED stock-out-of-sync marker booksSync
           sets for a failed GL post, raise a toast naming the parcel, write the
           activity line, and light a red chip + Retry on the document
           (Documents / DocumentWorkspace).

           DEFERRED, ON PURPOSE: making the commit itself refuse when the stock
           write fails means commitDraft has to await it, and commitDraft is
           synchronous by contract for eight in-tick callers. That seam is being
           re-cut by the void-build's stock-idempotency workstream (a void must
           put back exactly what a commit took, through the same idempotent
           awaited path) — the fix belongs there, not to a second, parallel
           restructuring here. See the header of @/logic/cascade/stockSync. */
        /* Parcels whose carats never moved — repaired back onto the DB's
           numbers once the snapshot is re-read, so the screen stops showing a
           movement that never happened. */
        const failedParcelWrites = new Set<string>();
        /* patchDocumentData is read-merge-write on the doc's `data` blob, so two
           parcels failing at once could each read the blob before the other
           wrote and drop one entry. Chain the persists (same ordering fix the
           books write-ahead mark uses above) — the toast, the activity line and
           the in-memory merge stay immediate; only the row write is serialized. */
        let stockMarkChain: Promise<void> = Promise.resolve();
        const reportParcelStockFailure = (
          rec: {
            parcelId: string;
            asks: ParcelAskLineShape[];
            mode?: "draw" | "restore";
            outStatus?: string;
            opKey: string;
            event?: Record<string, unknown>;
          },
          info: { reason: StockSyncReason; detail: string },
        ): Promise<void> => {
          failedParcelWrites.add(rec.parcelId);
          const entry: StockOutOfSyncParcel = {
            parcelId: rec.parcelId,
            reason: info.reason,
            detail: info.detail,
            /* The EFFECTIVE carats AND pieces, so a Retry replays what the
               document billed rather than re-deciding it against whatever the
               row holds then — and the band's description, so a replay whose
               band has been re-sorted refuses instead of debiting other stones. */
            asks: rec.asks.map((a) => ({
              parcelId: a.parcelId ?? rec.parcelId,
              subParcelId: a.subParcelId,
              caratWeight: a.caratWeight,
              piecesMoved: a.piecesMoved,
              bandFingerprint: a.bandFingerprint,
            })),
            outStatus: rec.outStatus,
            mode: rec.mode,
            /* The take's name and its custody entry, so a Retry lands exactly
               once and leaves the parcel's history saying where the goods went. */
            opKey: rec.opKey,
            event: rec.event,
          };
          pushActivity({
            actor: "System",
            action:
              info.reason === "refused-overdrawn" ? "stock write refused" : "stock write failed",
            target: docNo,
            targetType: "document",
            detail: stockOutOfSyncMessage(docNo, entry),
            entity: draft.entity ?? "br",
            navId: `${draft.entity}-parcels`,
          });
          emitToast(stockOutOfSyncMessage(docNo, entry), "error");
          stockMarkChain = stockMarkChain
            .catch(() => undefined)
            .then(async () => {
              const outcome = await markStockOutOfSync(committedDraft, entry);
              /* THE WARNING'S OWN WRITE CAN FAIL, AND USED TO PASS AS SUCCESS
                 (gate finding, 2026-07-26). When it does, the red chip exists
                 only in this tab's memory and a reload erases it — leaving a
                 committed, billed document that looks perfectly clean over
                 stock that never moved, which is precisely the state this whole
                 mechanism exists to make impossible. Say it out loud instead:
                 the operator can then act before they reload. */
              if (outcome === "in-memory-only") {
                const warning = `${docNo}: the stock warning for ${entry.parcelId} could NOT be saved — it will disappear if you reload. ${entry.parcelId}'s carats did not move; note it down or retry now.`;
                pushActivity({
                  actor: "System",
                  action: "stock warning not saved",
                  target: docNo,
                  targetType: "document",
                  detail: warning,
                  entity: draft.entity ?? "br",
                  navId: `${draft.entity}-parcels`,
                });
                emitToast(warning, "error");
              }
            });
          return stockMarkChain;
        };
        /* Close out one writer's half: re-read the DB BEFORE releasing its
           parcels (until the snapshot has caught up the next gate would still
           judge on the pre-write figures), repair the rows whose carats never
           moved, then drop the settling hold. A failed refresh leaves the state
           "unavailable", which the gate refuses on — also correct. */
        const settleParcelWrites = async (
          ids: string[],
          rowFor: (id: string) => Record<string, unknown> | undefined,
        ) => {
          /* Nothing was held, so nothing needs releasing — and the refresh must
             NOT run: concurrent calls share one in-flight read, so a refresh
             started here (by the half that moved no stock) could be joined by
             the half that did, handing it a snapshot taken BEFORE its own write
             landed and releasing its parcels onto pre-take carats. */
          if (ids.length === 0) return;
          await refreshLiveParcelStock({ maxAgeMs: 0 }).catch(() => undefined);
          const repaired = ids.filter((id) => failedParcelWrites.has(id));
          if (repaired.length > 0) {
            /* The commit moved these in memory, so without this the Parcels
               screen shows stock that moved while the DB (and the doc's red
               chip) say it didn't. The doc keeps its stamped carats — that gap
               IS what the marker records, and what the Retry closes. */
            for (const id of repaired) {
              const row = rowFor(id);
              if (row) adoptLiveParcelStock(row, liveParcelStock(id));
            }
          }
          /* TELL THE SCREEN ON SUCCESS TOO (repoint, 2026-07-26). This event
             used to fire only for the parcels whose write FAILED (and, from the
             write loop, for a rebased one). That was survivable while the commit
             mutated the shared fixture array the screen re-read from — the
             screen saw the change without being told. It no longer does: the
             commit works on its own clone of the database row, so a plain
             successful sale left the Parcels screen showing pre-sale carats
             until a reload. The snapshot has just been re-read, so every id in
             this half is safe to announce. */
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("sprks:parcels-committed", { detail: { ids } }),
            );
          }
          for (const id of ids) endParcelWrite(id);
        };
        /* PARCELS NEVER RIDE mirrorKinded — a parcel is a shared carat pool
           (reserve / free / consume and the atomic close-out transaction all
           write the same row), so a whole-row upsert could restore the
           pre-close-out carats AND the settled production-card draw while the
           quarantine bucket kept the credit and the ledger kept answering
           "already applied" — a double-count with no way to redo the move.

           TWO SAFE WRITERS, ONE PER HALF OF `touchedParcels`, because the two
           halves need different things and neither subsumes the other:

             • DREW carats (a plan in parcelWrites) → the outtake writer below.
               It adopted the live row before the kernel took anything, so it
               holds the take as a REPLAYABLE ask list: on a lost race it can
               re-read, re-gate the take on the winner's numbers and redo it,
               or refuse loudly when they no longer cover it. A merge planner
               cannot do that — it can only refuse, because a carat figure is
               an absolute the planner has no way to recompute.

             • RESTORED or re-flagged only (the credit-note block, which the
               outtake path excludes by subtype, so the two sets are disjoint
               by construction) → the merge mirror. There is no take to replay
               here, and the merge planner is what these rows need: field-level
               scoping against the pre-mutation baseline, `prodCardDraws` always
               taken from the live row, and the `events` chain of custody
               APPENDED rather than overwritten with a stale copy. */
        const restoredParcels = touchedParcels.filter(
          (p) => !parcelWrites.has(String((p as { id?: unknown }).id)),
        );
        if (restoredParcels.length > 0 && typeof window !== "undefined") {
          void (async () => {
            try {
              if (!supabaseConfigured()) return;
              const report = await mirrorParcelRows(restoredParcels, parcelBaselines, {
                docNo,
                entity: draft.entity,
              });
              /* A FAILED RESTORE IS AS LOUD AND AS DURABLE AS A FAILED DRAW
                 (review round 4, 2026-07-26). The mirror toasts and writes an
                 activity line, but a toast dies on the next reload — so a
                 credit note could read fully committed while the returned
                 carats were never put back anywhere, with nothing on screen to
                 say so. Every parcel this commit actually RESTORED carats into
                 now gets the same persisted marker, red chip and Retry.
                 (A parcel that was only re-flagged has no carats to replay, so
                 it keeps the mirror's own toast + activity line and no chip —
                 there would be nothing for a Retry to do.) */
              for (const r of report) {
                const restore = parcelRestores.get(r.parcelId);
                if (!r.problem || !restore) continue;
                void reportParcelStockFailure(
                  {
                    parcelId: r.parcelId,
                    asks: restore.asks,
                    mode: "restore",
                    opKey: restore.opKey,
                    event: restore.event,
                  },
                  {
                    reason:
                      r.outcome === "row-gone"
                        ? "unreadable"
                        : r.outcome === "error"
                          ? "error"
                          : "lost",
                    detail:
                      r.outcome === "refused-stale"
                        ? "the parcel's carats changed elsewhere while this was committing, so the return was not saved — check the parcel, then retry"
                        : r.outcome === "row-gone"
                          ? "there is no readable row for this parcel here (hidden, or on the other book) — nothing was written"
                          : "the parcel kept changing under the write — check the parcel, then retry",
                  },
                );
              }
            } catch (err) {
              console.error("[draftDocumentStore] parcel restore mirror failed:", err);
              for (const restore of parcelRestores.values()) {
                void reportParcelStockFailure(
                  {
                    parcelId: restore.parcelId,
                    asks: restore.asks,
                    mode: "restore",
                    opKey: restore.opKey,
                    event: restore.event,
                  },
                  {
                    reason: "error",
                    detail: `the stock write failed (${err instanceof Error ? err.message : String(err)}) — retry it`,
                  },
                );
              }
            } finally {
              /* Symmetric with the drawn half (review round 4): the snapshot
                 must catch up before the gate is allowed to judge again, or a
                 sale of the just-returned goods is refused off pre-restore
                 carats for up to a minute. */
              await settleParcelWrites(Array.from(parcelRestores.keys()), (id) =>
                restoredParcels.find((p) => String((p as { id?: unknown }).id) === id),
              );
            }
          })();
        } else {
          /* No write will run — nothing is in flight, so nothing is held. */
          for (const id of parcelRestores.keys()) endParcelWrite(id);
        }
        /* THE WRITE LOSES LOUDLY (review round 2, 2026-07-26). Two operators
           can validate against the same 60-second snapshot and jointly
           overdraw; the mirror used to let the second write simply overwrite
           the first, so one sale's carats disappeared from the DB while its
           invoice stayed on the books. Compare-and-swap on the reading the take
           was computed from — the same optimistic lock the production-card draw
           path uses (stoneReservation's parcelCas). On a lost race the write
           re-reads the parcel, re-runs the gate on the fresh numbers and
           replays the take; when the fresh numbers no longer cover it, nothing
           is written and the operator is TOLD. Honest residual: gate and write
           are still two round trips, so commits can interleave between them —
           what changed is that the loser now finds out instead of silently
           winning. */
        if (parcelWrites.size > 0 && typeof window !== "undefined") {
          void (async () => {
            try {
              if (!supabaseConfigured()) return;
              for (const plan of parcelWrites.values()) {
                /* One failed parcel must not skip the next one's write, its
                   marker or its toast — hence the per-plan try. */
                try {
                  const res = await writeParcelOuttake(plan);
                  if (res.outcome === "already-applied") {
                    /* The database's own chain of custody already names this
                       take — it landed before something threw, or another tab
                       replayed it first. Nothing to write and nothing to warn
                       about: the carats are where the document says they are. */
                  } else if (res.outcome === "refused-band-changed") {
                    void reportParcelStockFailure(plan, {
                      reason: "band-changed",
                      detail: `band ${res.bands.join(", ")} has been re-sorted or merged since this document was drafted — it no longer holds the same stones, so nothing was moved`,
                    });
                  } else if (res.outcome === "refused-overdrawn") {
                    void reportParcelStockFailure(plan, {
                      reason: "refused-overdrawn",
                      detail: `another draw landed first and the parcel no longer covers it (${overdrawDetail(res.overdraws)}) — correct the parcel or credit the line`,
                    });
                  } else if (res.outcome === "no-baseline") {
                    /* THE BLIND WRITE THAT USED TO LIVE HERE (review round 4,
                       2026-07-26). No live reading for this parcel means the
                       gate judged it on the app's own copy and the writer had
                       nothing to compare-and-swap against — and it then wrote
                       the whole row anyway, authoring a data blob (carats,
                       availability, the production-card draw list) that never
                       came from the database. The parcels that land here are
                       precisely the ones that hurts most: red / other-book /
                       RLS-hidden. Nothing is written; the operator is told. */
                    void reportParcelStockFailure(plan, {
                      reason: "unreadable",
                      detail:
                        "there is no readable row for this parcel here (hidden, on the other book, or never saved) — nothing was written rather than overwriting the database from this screen's own copy",
                    });
                  } else if (res.outcome === "lost") {
                    void reportParcelStockFailure(plan, {
                      reason: "lost",
                      detail:
                        "the parcel kept changing under the write — check the parcel, then retry",
                    });
                  } else if (res.outcome === "written-rebased") {
                    /* The DB now holds the winner's numbers minus this take —
                       bring the in-memory row (and the screen) onto them. */
                    adoptLiveParcelStock(plan.row, toLiveParcelStock(res.row));
                    if (typeof res.row.status === "string") plan.row.status = res.row.status;
                    window.dispatchEvent(
                      new CustomEvent("sprks:parcels-committed", { detail: { ids: [plan.parcelId] } }),
                    );
                  }
                } catch (err) {
                  /* A THROW IS A FAILURE LIKE THE OTHER TWO (it used to be a
                     console line only, which is how a network drop mid-write
                     produced a committed doc against untouched stock with no
                     trace at all). Whether the row was updated before the throw
                     is unknowable here — the marker records reason "error" so
                     the retry, which re-reads and re-gates, says so honestly. */
                  console.error("[draftDocumentStore] parcel outtake write failed:", plan.parcelId, err);
                  void reportParcelStockFailure(plan, {
                    reason: "error",
                    detail: `the stock write failed (${err instanceof Error ? err.message : String(err)}) — retry it`,
                  });
                }
              }
            } catch {
              /* Supabase optional — in-memory mutation already applied. */
            } finally {
              await settleParcelWrites(
                Array.from(parcelWrites.keys()),
                (id) => parcelWrites.get(id)?.row,
              );
            }
          })();
        } else {
          /* No write will run (no DB configured / no window) — nothing is in
             flight, so nothing should be held settling. */
          for (const id of parcelWrites.keys()) endParcelWrite(id);
        }
        mirrorKinded(touchedGems, () => "gem-single");
        mirrorKinded(touchedGemParcels, () => "gem-parcel");
        mirrorKinded(touchedJewels, (j) =>
          ((j as { cat?: string }).cat ?? "").toLowerCase() === "watch"
            ? "watch"
            : "jewel",
        );
        mirrorKinded(touchedMountings, () => "mounting");
        mirrorKinded(touchedFindings, () => "finding");

        /* Live-refresh signal — the commit mutated the shared in-memory
           inventory arrays, but the inventory screens render from their own
           useState copies and won't see it until they remount. Broadcast the
           touched parcel ids so the Parcels screen can re-sync the affected
           rows immediately (mirrors the "stones-overrides-changed" bridge
           Singles uses for cross-screen writes). Without this a committed
           sale leaves the parcel visibly unchanged — looks like nothing
           happened. */
        if (touchedParcels.length > 0) {
          const ids = Array.from(
            new Set(
              touchedParcels
                .map((p) => (p as { id?: unknown }).id)
                .filter((id): id is string => typeof id === "string"),
            ),
          );
          window.dispatchEvent(
            new CustomEvent("sprks:parcels-committed", { detail: { ids } }),
          );
        }
      }

      /* ─── Auto-print RFID labels on PI commit (rfid-intake-labeling §10 Story 12) ───
         Only fires for intake PIs that are NOT sell-through, and only when the
         entity has the auto-print-on-commit toggle enabled. */
      if (
        draft.subtype === "PI" &&
        !draft.sellThrough &&
        draft.lineItems &&
        draft.lineItems.length > 0
      ) {
        const entityCode = draft.entity === "br" ? "BR" : draft.entity === "oj" ? "OJ" : draft.entity === "gd" ? "GD" : null;
        if (entityCode && labelPrintQueue.getState().autoPrintOnCommit[entityCode]) {
          for (const line of draft.lineItems) {
            if (!line.description) continue;
            try {
              labelPrintQueue.enqueueStone({
                stone: {
                  id: line.singleId ?? line.draftStoneId ?? `PI-${docNo}-${line.lineNo}`,
                  lab: line.lab,
                  rep: line.reportNo,
                  shape: line.description?.split(" ")[0],
                  shp: line.shape,
                  ct: line.caratWeight,
                  color: line.color,
                  clar: line.clarity,
                  fl: line.fluorescence,
                },
                entity: entityCode,
              });
            } catch (e) {
              if (typeof console !== "undefined") console.warn("[auto-print] skipped:", e);
            }
          }
        }
      }

      /* ─── Sister-entity auto-pairing on commit (goods-intake-outtake §3.2) ───
         Post-IT removal model (2026-05-03): a CO committed with a sister
         entity (BR / OJ / GD) as the counterparty auto-drafts a paired CI
         at the destination entity. Cross-references via `pairedDoc` on both
         sides. The destination user confirms the auto-draft CI to receive
         the goods. */
      if (draft.subtype === "CO" && !draft.pairedDoc) {
        const destEntity = entityCodeFromCounterparty(draft.contact);
        if (destEntity && destEntity !== draft.entity) {
          /* Auto-draft the paired CI at the destination. Counterparty on
             the CI side = source entity's canonical name (mirror view). */
          const pairedCi = createDraft({
            subtype: "CI",
            entity: destEntity,
            contact: counterpartyNameForEntity(draft.entity),
            /* The other side is OUR OWN company, not a contact — name it as
               the record it is so the paired draft can be committed. */
            counterpartyEntity: draft.entity,
          });

          /* Copy line items from the source CO. */
          if (draft.lineItems) {
            for (const line of draft.lineItems) {
              /* Drop lineNo so addLineItem assigns a fresh one. */
              const lineCopy: Omit<DocumentLineItem, "lineNo"> & { lineNo?: number } = { ...line };
              delete lineCopy.lineNo;
              addLineItem(pairedCi.doc, lineCopy);
            }
          }

          /* Cross-reference. Also update detail with the pairing trail. */
          dispatch({
            type: "UPDATE_DRAFT",
            docNo,
            updates: {
              pairedDoc: pairedCi.doc,
              detail: `${draft.detail}\nAuto-paired CI: ${pairedCi.doc} (awaiting receipt at ${destEntity.toUpperCase()}).`,
            },
          });
          dispatch({
            type: "UPDATE_DRAFT",
            docNo: pairedCi.doc,
            updates: {
              pairedDoc: docNo,
              detail: `Auto-drafted from sister-entity CO ${docNo} at ${draft.entity.toUpperCase()}. Confirm receipt to flip stock and close the source CO.`,
              amountNum: draft.amountNum,
              amountCurrency: draft.amountCurrency,
              val: draft.val,
              items: draft.items,
            },
          });

          pushActivity({
            actor: "Ben",
            action: "auto-paired",
            target: pairedCi.doc,
            targetType: "document",
            detail: `Sister-entity CI ${pairedCi.doc} auto-drafted at ${destEntity.toUpperCase()} from CO ${docNo}.`,
            entity: destEntity,
            navId: `${destEntity}-documents`,
          });
        }
      }

      /* ─── Inverse: CI committed with a pairedDoc → close the source CO ───
         When the destination entity confirms the auto-paired CI, the source
         CO's lifecycle flips to "closed". Look up in state.drafts (where
         a recently-committed CO lives) AND in documentsData (where older
         seeds live) so both paths work. */
      if (draft.subtype === "CI" && draft.pairedDoc) {
        const sourceDocNo = draft.pairedDoc;
        /* Path A: source CO is in state.drafts (the common path — same session). */
        const inDrafts = state.drafts.find((d) => d.doc === sourceDocNo);
        if (inDrafts) {
          dispatch({
            type: "UPDATE_DRAFT",
            docNo: sourceDocNo,
            updates: {
              lifecycle: "closed",
              status: "Closed (sister-entity CI confirmed)",
            },
          });
        } else {
          /* Path B: source CO is in documentsData (seed fixture). Mutate
             in place. Persistence layer doesn't write seed mutations; UI
             will see the closed state in this session. */
          const sourceIdx = documentsData.findIndex((d) => d.doc === sourceDocNo);
          if (sourceIdx >= 0) {
            (documentsData[sourceIdx] as Document).lifecycle = "closed";
            (documentsData[sourceIdx] as Document).status = "Closed (sister-entity CI confirmed)";
          }
        }
        pushActivity({
          actor: "Ben",
          action: "closed",
          target: sourceDocNo,
          targetType: "document",
          detail: `Sister-entity CO ${sourceDocNo} closed by CI ${docNo} commit.`,
          entity: draft.entity,
          navId: `${draft.entity}-documents`,
        });
      }

      return { ...draft, lifecycle: "committed", status: "Committed" };
    },
    [state.drafts, accounting, updateDraft],
  );

  const discardDraft = useCallback(
    (docNo: string) => {
      /* ─── Sister-entity pair cleanup on discard ───
         If this draft is half of a sister-entity auto-pair, silently unlink
         the surviving sibling's pairedDoc so we don't leave a dangling
         reference. Activity-log the unlink for audit. */
      const target = state.drafts.find((d) => d.doc === docNo);
      if (target?.pairedDoc) {
        const sibDocNo = target.pairedDoc;
        /* Path A: sibling is in state.drafts (common — same session). */
        const sibDraft = state.drafts.find((d) => d.doc === sibDocNo);
        if (sibDraft) {
          dispatch({
            type: "UPDATE_DRAFT",
            docNo: sibDocNo,
            updates: {
              pairedDoc: undefined,
              detail: `${sibDraft.detail}\nSister-entity pair unlinked: ${docNo} was discarded.`,
            },
          });
        } else {
          /* Path B: sibling is in documentsData (older seed / committed-but-not-in-drafts). */
          const sibIdx = documentsData.findIndex((d) => d.doc === sibDocNo);
          if (sibIdx >= 0) {
            (documentsData[sibIdx] as Document).pairedDoc = undefined;
          }
        }
        pushActivity({
          actor: "Ben",
          action: "unlinked-pair",
          target: sibDocNo,
          targetType: "document",
          detail: `Sister-entity pair unlinked: ${docNo} discarded; ${sibDocNo} pairedDoc cleared.`,
          entity: target.entity,
          navId: `${target.entity}-documents`,
        });
      }
      /* ─── Wave-2 un-pair on discard (P-wave2, 2026-07-07 Ife — additive) ───
         If the discarded draft is a stone-list PI paired to a Wave-2
         placeholder (parentDoc = the placeholder; pairing stamped at
         creation, finalized only at commit in commitDraft), clear the
         pairing so the placeholder's chip RETURNS instead of being orphaned
         (deferred-features spec §4 blocker b). Keyed by the discarded doc no
         and only touching paired-but-not-finalized ledger entries — a
         committed pairing is untouchable from here. Best-effort,
         fire-and-forget; never blocks the discard. */
      if (target && target.subtype === "PI" && (target.parentDoc ?? "").trim()) {
        void (async () => {
          try {
            const { clearWave2PendingPairing } = await import("@/data/consolidatedShipments");
            clearWave2PendingPairing(docNo);
          } catch (err) {
            console.warn("[draftDocumentStore] wave2 pairing clear failed:", err);
          }
        })();
      }
      dispatch({ type: "DISCARD_DRAFT", docNo });
    },
    [state.drafts],
  );

  /* ─── pipeline-br.md extensions (implementations) ─── */

  const getPendingInOnForItem = useCallback(
    (itemId: string) => {
      for (const d of state.drafts) {
        if (d.lifecycle !== "draft") continue;
        const dir = d.direction ?? DOC_DIRECTION_MAP[d.subtype];
        if (dir !== "in") continue;
        const lines = d.lineItems ?? [];
        for (const l of lines) {
          if (
            l.singleId === itemId ||
            l.parcelId === itemId ||
            l.gemSingleId === itemId ||
            l.gemParcelId === itemId ||
            l.jewelId === itemId ||
            l.draftStoneId === itemId
          ) {
            return d.doc;
          }
        }
      }
      return undefined;
    },
    [state.drafts],
  );

  const markPhysicalArrived = useCallback(
    (docNo: string, by: string = "Asma") => {
      dispatch({ type: "MARK_PHYSICAL_ARRIVED", docNo, by });
      pushActivity({
        actor: by,
        action: "arrived",
        target: docNo,
        targetType: "document",
        detail: `Physical arrived — Reconciling`,
        entity: state.drafts.find((d) => d.doc === docNo)?.entity ?? "br",
        navId: `${state.drafts.find((d) => d.doc === docNo)?.entity ?? "br"}-movements`,
      });
    },
    [state.drafts],
  );

  const matchLine = useCallback(
    (
      docNo: string,
      lineNo: number,
      matchedBy: string,
      matchConfidence: number = 100,
    ) => {
      dispatch({
        type: "MATCH_LINE",
        docNo,
        lineNo,
        matchedBy,
        matchConfidence,
      });
    },
    [],
  );

  const setShipment = useCallback(
    (docNo: string, shipment: Shipment) => {
      dispatch({ type: "SET_SHIPMENT", docNo, shipment });
      const d = state.drafts.find((x) => x.doc === docNo);
      pushActivity({
        actor: "Ben",
        action: "shipment-updated",
        target: docNo,
        targetType: "document",
        detail: `Shipment → ${shipment.status}${shipment.carrier ? ` (${shipment.carrier} ${shipment.trackingNo ?? ""})` : ""}`,
        entity: d?.entity ?? "br",
        navId: `${d?.entity ?? "br"}-movements`,
      });
    },
    [state.drafts],
  );

  const advanceShipment = useCallback(
    (docNo: string, to: ShipmentStatus, signedBy?: string) => {
      const d = state.drafts.find((x) => x.doc === docNo);
      if (!d) return;
      const existing = d.shipment ?? { status: "pending_ship" as ShipmentStatus };
      const nowISO = new Date().toISOString();
      const next: Shipment = {
        ...existing,
        status: to,
        shippedAt:
          to === "in_transit" && !existing.shippedAt ? nowISO : existing.shippedAt,
        deliveredAt:
          to === "delivered" && !existing.deliveredAt
            ? nowISO
            : existing.deliveredAt,
        signedBy: to === "delivered" ? signedBy ?? existing.signedBy : existing.signedBy,
      };
      dispatch({ type: "SET_SHIPMENT", docNo, shipment: next });
      pushActivity({
        actor: "Ben",
        action: "shipment-advanced",
        target: docNo,
        targetType: "document",
        detail: `${to}${signedBy ? ` (${signedBy})` : ""}`,
        entity: d.entity,
        navId: `${d.entity}-movements`,
      });
    },
    [state.drafts],
  );

  const splitCommitDraft = useCallback(
    (
      docNo: string,
      buckets: Array<{ subtype: DocSubtype; lineNos: number[] }>,
    ): { docs: string[] } => {
      const parent = state.drafts.find((d) => d.doc === docNo);
      if (!parent) return { docs: [] };
      const parentLines = parent.lineItems ?? [];
      const committedDocs: string[] = [];

      /* For each bucket, create a new draft of that subtype, copy the
         matching lines, commit it. Lines not in any bucket are
         dropped (user's decision — "keep in stock" is the default
         by exclusion, since we skip the outbound write on them). */
      for (const bucket of buckets) {
        if (bucket.lineNos.length === 0) continue;
        const newDraft = createDraft({
          subtype: bucket.subtype,
          entity: parent.entity,
          contact: parent.contact,
          contactId: parent.contactId,
        });
        /* Copy lines into the new draft, renumbering from 1. */
        const subset = parentLines.filter((l) => bucket.lineNos.includes(l.lineNo));
        subset.forEach((line, i) => {
          const { lineNo: _drop, ...rest } = line;
          addLineItem(newDraft.doc, {
            ...rest,
            lineNo: i + 1,
          });
        });
        /* Stamp parentDraftId so audit trail is clear. */
        dispatch({
          type: "UPDATE_DRAFT",
          docNo: newDraft.doc,
          updates: {
            parentDraftId: parent.doc,
            detail: `Split from ${parent.doc}`,
          },
        });
        /* Commit the new draft immediately — inventory moves happen here. */
        commitDraft(newDraft.doc);
        committedDocs.push(newDraft.doc);
      }

      /* Mark original as split-committed with sibling list. */
      dispatch({
        type: "MARK_SPLIT_COMMITTED",
        docNo: parent.doc,
        siblingDocs: committedDocs,
      });

      pushActivity({
        actor: "Ben",
        action: "split-committed",
        target: parent.doc,
        targetType: "document",
        detail: `Split into ${committedDocs.length} doc(s): ${committedDocs.join(", ")}`,
        entity: parent.entity,
        navId: `${parent.entity}-movements`,
      });

      return { docs: committedDocs };
    },
    [state.drafts, createDraft, addLineItem],
  );

  const resetAll = useCallback(() => {
    /* No localStorage to clear — just purge any legacy blob + reset in-memory. */
    if (typeof window !== "undefined") {
      try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch { /* private mode */ }
      /* Deliberate erasure of unconfirmed writes at explicit user request, and
         the one exception to "parseable debt is never discarded". Without it a
         reset would be undone seconds later by the retry loop re-sending what
         the operator just asked to clear. */
      owedLedger.clear();
      persistOwed();
    }
    dispatch({ type: "RESET" });
  }, []);

  const createCommittedDocument = useCallback(
    (doc: Document): Document => {
      dispatch({ type: "CREATE_COMMITTED_DOC", doc });
      return doc;
    },
    [],
  );

  const adoptDraft = useCallback(
    (doc: Document) => {
      if (state.drafts.some((d) => d.doc === doc.doc)) return;
      dispatch({
        type: "CREATE_DRAFT",
        doc: {
          ...doc,
          lifecycle: "draft",
          status: "Draft",
          /* Deep-copy mutable collections — seed rows are shared module
             singletons; editing them in place would bleed into every
             other screen reading the same seed object. */
          lineItems: (doc.lineItems ?? []).map((li) => ({ ...li })),
          paymentRefs: doc.paymentRefs ? [...doc.paymentRefs] : undefined,
        },
      });
    },
    [state.drafts],
  );

  /* Memoised context value (productionStore pattern) — a fresh literal here
     re-rendered every consumer (the whole Movements board, the sale editor,
     Documents) on every provider render, including per-keystroke mirror
     ticks (2026-07-07 perf audit). */
  const ctx: DraftCtx = useMemo(() => ({
    drafts: state.drafts,
    hydrating,
    hydrateFailed,
    hydratedOk: !hydrating && !hydrateFailed,
    draftsForEntity,
    draftsForModule,
    draftCountForEntity,
    draftCountForModule,
    getDraft,
    draftsByDirection,
    createDraft,
    createCommittedDocument,
    adoptDraft,
    updateDraft,
    addLineItem,
    removeLineItem,
    updateLineItem,
    updateCounterparty,
    commitDraft,
    discardDraft,
    resetAll,
    splitCommitDraft,
    markPhysicalArrived,
    matchLine,
    setShipment,
    advanceShipment,
    getPendingOutOnForItem,
    getPendingInOnForItem,
  }), [
    state.drafts, hydrating, hydrateFailed,
    draftsForEntity, draftsForModule, draftCountForEntity, draftCountForModule,
    getDraft, draftsByDirection, createDraft, createCommittedDocument,
    adoptDraft, updateDraft, addLineItem, removeLineItem, updateLineItem,
    updateCounterparty, commitDraft, discardDraft, resetAll, splitCommitDraft,
    markPhysicalArrived, matchLine, setShipment, advanceShipment,
    getPendingOutOnForItem, getPendingInOnForItem,
  ]);

  return <Ctx.Provider value={ctx}>{children}</Ctx.Provider>;
}

/* ─── Hook ─── */

export function useDraftDocuments(): DraftCtx {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("useDraftDocuments must be used within DraftDocumentProvider");
  }
  return ctx;
}

/* ─── Module export for non-component code ─── */
export { MODULE_SUBTYPES };
