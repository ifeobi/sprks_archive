"use client";

/* ═══ ProductionStore — persistent mutable state for Production screens ═══
   Owns: Jewels Work Orders (per-operation tracking, QC, messages).

   Starts empty — real cards arrive via the Create dialog or Send-to-Workshop.
   Persists to localStorage + Supabase (when signed in) for cross-client sync.

   Usage:
     const { workOrders, advanceOp, createWorkOrder, ... } = useProduction();
*/

import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { pushActivity } from "@/data/activity-log";
import { emitToast } from "@/ui/Toast";
import type { ProductionPhoto } from "@/lib/storage/productionPhotoUpload";
import type { DriveFileRef } from "@/lib/supabase/driveFilesRepo";
import type { CastingSource } from "@/lib/fileSource/castingVersions";
import { rfidStore } from "@/logic/rfidEventStore";
import { useAuth } from "@/lib/supabase/auth";
import { resolveOperatorId } from "@/lib/auth/operatorMap";
import { getUser } from "@/data/users";
import {
  fetchProductionCards,
  upsertProductionCard,
  createProductionCard,
  finalizeProductionMaterial,
  settleAtelierServiceDocuments,
  checkpointProductionCard,
  softDeleteProductionCard,
  subscribeToProductionCards,
} from "@/lib/supabase/productionCardsRepo";
import { jobTypeCreatesStock, jobTypeFamily, jobTypeInvolvesCasting, jobTypeMaterialDisposition, isQcFamilyOp } from "@/data/jewels-job-types";
import { computeFrozenProductionCost, cardPieces, allocateBatchStock, splitRounded, entityForBrand, type ProductionPricingSnapshot } from "@/data/production-costing";
import { captureProductionPricingSnapshot } from "@/data/production-pricing-snapshot";
import type { JewelRecord } from "@/data/jewels-stock";
import { laneOf, hasBenchOp } from "./productionLanes";

/* Activity-feed entity for a card's org — the LEGAL entity the work books at,
   so entity-scoped feeds (activityForEntity does an exact match) can find the
   entry. BR keeps its own feed; every storefront resolves via entityForBrand
   (GD→gd; OJ-family incl. HD/AU/RG/AD/VH, white-label and custom codes → oj).
   Without the fold, a card sourced from a non-OJ/AA storefront stamped a
   phantom entity ("hd"/"rg"/…) that no dashboard feed ever queries. */
function activityEntityForOrg(org: string | null | undefined): string {
  const upper = (org ?? "").toUpperCase();
  return upper === "BR" ? "br" : entityForBrand(upper);
}

/* ─── Types ─── */

type OpStatus = "done" | "active" | "pending" | "skipped";

export type Op = {
  code: string;
  label: string;
  status: OpStatus;
  who: string;
  dur: string;
  completedAt?: string;
};

export type QCFields = {
  visual: boolean | null;
  stones: boolean | null;
  finish: boolean | null;
  weight: boolean | null;
  clean: boolean | null;
  hallmark: boolean | null;
  [key: string]: boolean | null;
};

export type WorkOrderMessage = {
  from: string;
  text: string;
  time: string;
  ch: string;
};

export type LaneOp = { label: string; done: boolean };

export type JewelsWorkOrder = {
  id: string;
  /** DB row uuid (production_cards.id) — present on rows loaded from Supabase;
      the history spine keys on this, not on the card_id display code. */
  uuid?: string;
  lane: string;
  type: string;
  product: string;
  metal: string;
  size: string;
  netG: number | null;
  /* Operator-recorded final piece weight (grams). Distinct from netG, which is
     the seeded estimate — kept separate so "Δ vs estimate" stays meaningful.
     Persists via the store's localStorage mirror, so it survives reload. */
  recordedWeightG?: number | null;
  /** Gold-account posting stamps — idempotency for "Post to gold account" at the
      casting/QC weigh point (a card's cast is posted once). goldPostedTxnId = the
      `issue` cast-debit ledger txn; goldSupportTxnId = the optional
      `support_return` sprue-credit txn; goldPostedAt = when. Persist via the card
      jsonb mirror — no schema change. */
  goldPostedTxnId?: string;
  goldSupportTxnId?: string;
  goldPostedAt?: string;
  /** Casting-tree pooling — the shared tree this piece is poured on, set by the
      operator (free text, e.g. "T-12" or "18W friday"). Pieces sharing a tree id
      AND the same colour+karat pool into one weigh-once group; the cast gold is
      split across them pro-rata by expected metal (see computeTreeShares). A tree
      is a board grouping + a shared weigh, NOT an entity. Persist via the card
      jsonb mirror — no schema change. */
  castTreeId?: string | null;
  /** Total recorded tree weight (gross grams) used when this piece was posted via
      a tree weigh — snapshot for audit + to pre-fill a re-weigh of the same tree.
      Absent on pieces posted individually. */
  castTreeWeighG?: number | null;
  /** Physical-stock draw stamps — when a cast is posted it also DRAWS the piece's
      gross grams from the matching alloy lot (a `consume` metal txn). The txn id
      is deterministic on the card id (idempotent — re-posting writes the same
      ledger row, never a double-draw); metalConsumedG = grams drawn.
      metalConsumePending = the consume mirror failed to persist → a repair state
      (gold posted, stock NOT drawn) shown in the metal panel with a retry, so a
      sync failure can never masquerade as success. Ride in the card jsonb. */
  metalConsumedTxnId?: string;
  metalConsumedG?: number;
  metalConsumePending?: boolean;
  metalLossG?: number; // casting-loss grams to book as `waste` — lets a failed/offline weigh re-post the loss on retry
  /* Operator-recorded shipment details — carrier + tracking #. Persist via the
     localStorage mirror so they survive reload. Recorded on the card even before
     the dispatch-to-Movements wire exists, so the data is never silently lost. */
  shipCarrier?: string | null;
  shipTracking?: string | null;
  client: string;
  /** Structured contact id (the per-client GOLD ACCOUNT key) this card's
      casting is posted against. The free-text `client` above stays for display
      and documents; the gold ledger keys on this stable id (String(contact.id)).
      Set from the create dialog's contact picker, or linked at the "Post to
      gold account" step. Absent on stock / unlinked cards. */
  clientId?: string | null;
  clientType: string;
  org: string;
  country: string;
  vip: boolean;
  assignee: string;
  assigneeFull: string;
  op: string;
  opLabel: string;
  done: number;
  total: number;
  /* Real deadline — ISO date "YYYY-MM-DD" set by a person (create dialog or
     detail drawer), or null when no deadline was promised. Replaces the old
     fake `eta`/`due` display strings (auto-seeded +28/+35 days, never
     compared to today) and the stored `slack` field (was % of ops done,
     date-blind). Lateness is now COMPUTED at read time via cardSlack() so
     a card goes red the day after its deadline passes without needing a
     mutation to refresh it. Honest-late, brief item 4, 2026-06-10. */
  dueAt?: string | null;
  stones: string | null;
  /** Id of the BR stone reserved for this card (Carats Singles). Set when a
      stone is picked via "Pick from BR"; the stone is held (HLD-PC) on create
      and freed when the card is deleted. Null/absent for free-text stones. */
  linkedStoneId?: string | null;
  /** Real material cost (EUR) of the linked BR stone(s) — the single's cost
      basis (or a parcel carat allocation). Captured at pick time; feeds the
      costing kernel so margin uses the real stone cost, not a client-price
      guess. Absent for free-text / no-BR-link stones. */
  stoneCostEur?: number | null;
  /** Stable UUID for one create intent. Database uniqueness makes UI and AI
      retries return the same job rather than double-creating it. */
  submissionId?: string;
  /** True only when the database submission function created the card and any
      BR hold/documents in one transaction. Required for every supported create. */
  submissionAtomic?: boolean;
  /** Physical-output contract captured at submission. The database requires a
      finished-stock receipt before a card with this flag can complete. */
  createsStock?: boolean;
  /** Frozen BR-material close-out rule captured with the job type. */
  materialDisposition?: "consume" | "service-closeout" | "release";
  /** Immutable commercial basis captured when the card is first submitted.
      Costing and stock capitalisation must resolve through this configuration,
      never through whatever Settings happens to contain later. */
  pricingSnapshot?: ProductionPricingSnapshot;
  /** Durable completion-saga receipts. Stable finished-stock ids and owned BR
      mutations are idempotent; these stamps let a retry resume at SI/PI posting
      instead of attempting to consume the same material twice. */
  finishedStockMintedAt?: string;
  completionMaterialMovedAt?: string;
  /** Set the moment the paired intercompany SI/PI is confirmed posted. The
      document leg is the one completion effect with no natural idempotency of
      its own — committing an already-committed draft silently posts the sale a
      second time — so a retry must read this stamp and skip, exactly as the
      stock and material legs do. */
  intercoPostedAt?: string;
  /** Set after a no-stock/service job atomically cancels its unused paired
      BR SI / destination PI drafts in the database. */
  intercoDiscardedAt?: string;
  /** Id of the BR parcel this card draws melee from ("From a parcel" pick),
      and the carats allocated. Captured for costing (stoneCostEur = pctBuy ×
      carats); the physical parcel draw-down happens later via the CO flow. */
  linkedParcelId?: string | null;
  allocatedCarats?: number | null;
  /** The draft intercompany SI/PI (BR→OJ) booked for this card's BR stone/parcel
      pick — kept so cancel/delete can DISCARD the drafts (not orphan them). */
  intercoSiDoc?: string | null;
  intercoPiDoc?: string | null;
  /** Linked customer inquiry id this card fulfils — set via the New Card
      dialog's Inquiry picker (or left unset for stock/B2B). The card's id is
      written back onto the inquiry's `woId` on create. */
  linkedTicketId?: string;
  /** Linked OJ catalog piece id this card builds — set via the Catalog
      picker (auto-fills product/metal/stones/size/value). */
  linkedCatalogPieceId?: string;
  /** This card's OWN Ticket (sub-item of the linked inquiry) — set per line in
      the New Card dialog's line table. One inquiry, many tickets. Rides in the
      `data` jsonb (no column needed). */
  linkedTicketItemId?: string;
  /** Bulk run — the card tracks the TOTAL gold given to the client, not each
      piece (set when created in "Bulk" mode vs "Per piece"). Flag only; the
      total-gold reconciliation is a separate stream. Rides in the `data` jsonb. */
  bulkTracked?: boolean;
  value: string;
  batch: boolean;
  batchPcs?: number;
  /** Run grouping — when ONE "New Production Card" submit fans a mixed batch
      into several cards (10 rings + 10 bracelets → 2 cards), every card from
      that submit shares this client-generated id so the board can later show
      "these N cards were one run". Unset for a plain single-piece create.
      Rides in the `data` jsonb (no column needed). */
  runId?: string;
  workflow: string;
  /** LEGACY effort tier — replaced by `complexity` (2026-06-12). Old cards
      still carry it; read through complexityFromLegacyEffort() for the
      display-time carry-over (light→simple, medium→standard, heavy→complex).
      New writes set `complexity` only. */
  effort?: "light" | "medium" | "heavy";
  /** Complexity — made-to-order job types only (Custom / Design Only /
      Client-design). Drives the suggested deadline (0.6/1.0/1.6 of base
      days) AND the price (labor multiplier + surcharge on "complex"). */
  complexity?: "simple" | "standard" | "complex";
  /** Per-stone setting details (setting-family jobs — Setting service /
      Re-set). Price = technique base × size band × fragility risk ×
      count (+ fragile-value premium), from the Services rate card.
      sizeBand/risk auto-derive from a linked stone when possible. */
  setting?: {
    technique: "prong" | "bezel" | "pave" | "channel" | "tension" | "invisible";
    count: number;
    sizeBand: "melee" | "small" | "mid" | "large" | "statement";
    risk: "low" | "medium" | "high";
    /** Declared stone value (EUR) — drives the fragile-value premium. */
    stoneValueEur?: number;
    /** True when size/risk were derived from a linked stone. */
    autoFromStone?: boolean;
  };
  ops: Op[];
  laneOps: LaneOp[];
  qc: QCFields;
  /* Who actually checked each QC field, and when — stamped at check time so the
     sign-off shows the real inspector + moment, not whoever is currently
     looking at the card. Cleared to null when a check is un-ticked. */
  qcStamps?: Record<string, { by: string; at: string } | null>;
  messages: WorkOrderMessage[];
  status?: "active" | "completed" | "cancelled";
  completedAt?: string;
  /* ── Cancellation record (client stopped production, or a mistaken
     card removed after work began). Set together when status flips to
     "cancelled". Persist through the normal card upsert (the data jsonb
     holds the full card), so no schema change. See
     briefs/production-stop-cancel.md. ── */
  /** ISO timestamp the card was stopped. */
  cancelledAt?: string;
  /** Roster user id of whoever stopped it (audit crumb). */
  cancelledBy?: string;
  /** Why it stopped — defaults to the client-stopped-production reason. */
  cancelReason?: string;
  /** Whether the reserved BR stone's release write actually landed when the
      card was stopped (only set when the card had a linkedStoneId). Lets the
      cancelled banner report honestly instead of always claiming "released". */
  stoneReleased?: boolean;
  /* ── De-placebo fields (brief production-make-it-work §5, 2026-06-10).
     All persist through the normal card upsert (production_cards.data
     holds the full card), so no schema change was needed. ── */
  /** Real attachments in the production-photos bucket (migration 0095).
      Metadata only — the bytes live in Supabase Storage. */
  photos?: ProductionPhoto[];
  /** Atelier files PICKED from a connected Google Drive folder. Stores the
      stable {connectionId, sourceFileId} ref (+ a display cache) — never the
      path; the bytes stay in Drive. Persists in production_cards.data like
      photos, so no schema change. */
  driveFiles?: DriveFileRef[];
  /** Casting source — supplier+model this job's CAD comes from; auto-tracks the
      current CAD from the casting ledger. Rides production_cards.data, no schema change. */
  castingSource?: CastingSource;
  /** docNo of the commercial document (SI / CO / PF) this job executes
      against. Set by the operator in QC & Ship; drives Create DN,
      Mark Shipped, and the payment gate. */
  linkedDocNo?: string | null;
  /** docNo of the Delivery Note created from this card (idempotency —
      re-clicking Create DN reprints instead of duplicating). */
  dnDocNo?: string;
  /** Atelier payment gate — who confirmed money received before shipping,
      when, and against which invoice. Deliberately NOT the accounting
      truth (that lives on the document in Documents); this is the
      production-floor go/no-go record. */
  paymentConfirmedBy?: string;
  paymentConfirmedAt?: string;
  paymentConfirmedDocNo?: string;
  /** Real dispatch record — set by Mark Shipped together with the
      shipment patch on the linked document. */
  shippedAt?: string;
  shippedBy?: string;
};

/* ─── Constants ─── */

const STORAGE_KEY = "sprks.production.v3"; // v3: demo seeds wiped, PRD- prefix (brief item 3)
const CHANNEL_NAME = "sprks-production";

/* Metal prices per gram (EUR) — used for cost computation */
/* ─── State ─── */

type ProdState = {
  workOrders: JewelsWorkOrder[];
  nextSeq: number;
  seeded: boolean;
};

function initState(): ProdState {
  /* No demo seeds — board starts empty. Real cards arrive via the Create
     dialog or Send-to-Workshop. nextSeq=1 so the first card is PRD-001. */
  return { workOrders: [], nextSeq: 1, seeded: true };
}

/* ─── Actions ─── */

type ProdAction =
  | { type: "HYDRATE"; state: ProdState }
  | { type: "HYDRATE_CARDS"; cards: JewelsWorkOrder[] }
  | { type: "ADVANCE_OP"; jobId: string }
  | { type: "REWIND_OP"; jobId: string }
  | { type: "SKIP_OP"; jobId: string }
  | { type: "GO_TO_OP"; jobId: string; opCode: string }
  | { type: "REASSIGN_OP"; jobId: string; opCode: string; who: string }
  | { type: "EDIT_PENDING_OPS"; jobId: string; add?: { code: string; label: string; dur?: string; atIndex?: number }; removeCode?: string }
  | { type: "UPDATE_QC"; jobId: string; field: string; pass: boolean; by?: string; at?: string }
  | { type: "ADD_NOTE"; jobId: string; from: string; text: string }
  | { type: "CREATE_JOB"; job: JewelsWorkOrder }
  | { type: "UPDATE_JOB"; jobId: string; updates: Partial<JewelsWorkOrder> }
  | { type: "COMPLETE_JOB"; jobId: string }
  | { type: "DELETE_JOB"; jobId: string }
  | { type: "MOVE_JOB"; jobId: string; targetLane: string }
  | { type: "RESET" };

/* Lane order for progression check */
const LANE_ORDER = ["DSG", "PTBC", "BNH", "QBD"] as const;
function laneIdx(lane: string): number {
  const i = (LANE_ORDER as readonly string[]).indexOf(lane);
  return i === -1 ? -1 : i;
}

/* ─── Lane calculation ─── */

/* Delegates to the shared lane-routing module so the store, the board UI and
   the tests all classify ops identically (see productionLanes.ts). */
function laneFromOp(opCode: string): string {
  return laneOf(opCode);
}

/* ─── Honest lateness (brief item 4, 2026-06-10) ───
   LATE (red)   = the due date is in the past. Nothing else is ever "LATE".
   RISK (amber) = due within DUE_SOON_DAYS and behind pace (< ON_PACE_FRACTION
                  of ops done) — probably won't make it without attention.
   green        = on track, far out, or NO due date (no deadline promised =
                  no late claim; the card simply shows no pill).
   Computed at READ time, never stored — a stored flag goes stale at midnight. */

export type Slack = "red" | "amber" | "green";

/** Structural input so chrome surfaces with lite card shapes can call this. */
export type SlackInput = {
  dueAt?: string | null;
  done: number;
  total: number;
  status?: string;
};

export const DUE_SOON_DAYS = 7;
export const ON_PACE_FRACTION = 0.9;

function localYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Whole days from `now` to the card's due date (negative = past due). */
export function daysUntilDue(dueAt: string, now: Date = new Date()): number {
  const today = new Date(localYmd(now) + "T00:00:00");
  const due = new Date(dueAt + "T00:00:00");
  return Math.round((due.getTime() - today.getTime()) / 86400000);
}

export function cardSlack(c: SlackInput, now: Date = new Date()): Slack {
  if (c.status === "completed" || c.status === "cancelled") return "green";
  if (!c.dueAt) return "green";
  /* ISO YYYY-MM-DD compares lexicographically = chronologically. A card due
     today is NOT late yet — it turns red the day after. */
  const today = localYmd(now);
  if (c.dueAt < today) return "red";
  const behindPace = c.done / Math.max(1, c.total) < ON_PACE_FRACTION;
  if (daysUntilDue(c.dueAt, now) <= DUE_SOON_DAYS && behindPace) return "amber";
  return "green";
}

/* ─── Reducer ─── */

/* Next free PRD-### sequence given a card list. Scans both the new PRD-
   prefix and the legacy WO26- prefix so cards created before the prefix
   change still push the counter past their numbers. */
function nextSeqFromCards(cards: JewelsWorkOrder[]): number {
  let max = 0;
  for (const c of cards) {
    const m = /^(?:PRD|WO26)-(\d+)$/.exec(c.id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max + 1;
}

/* Recompute a card's denormalised mirrors (done count, current-op pointers,
   lane, assignee carry-forward, coarse laneOps) from a freshly-transitioned
   ops[] array. Shared by ADVANCE / REWIND / SKIP / GO_TO so every step
   transition keeps the card header honest. A "skipped" op counts as resolved
   for lane completion but does NOT count toward the done total. */
function resolveCardMirrors(j: JewelsWorkOrder, newOps: Op[], opts?: { preserveAssignee?: boolean }): JewelsWorkOrder {
  const newDone = newOps.filter((o) => o.status === "done").length;
  const nextActive = newOps.find((o) => o.status === "active");
  /* Recompute each lane's done flag from the NEW op state (not a pre-transition
     snapshot) so backward jumps / rewinds honestly un-resolve a lane. */
  const newLaneOps = j.laneOps.map((l) => {
    const opsInLane = newOps.filter((o) => o.label.toLowerCase().includes(l.label.toLowerCase()));
    return { ...l, done: opsInLane.length > 0 && opsInLane.every((o) => o.status === "done" || o.status === "skipped") };
  });
  return {
    ...j,
    ops: newOps,
    done: newDone,
    op: nextActive?.code ?? newOps[newOps.length - 1].code,
    opLabel: nextActive?.label ?? "Complete",
    lane: nextActive ? laneFromOp(nextActive.code) : "QBD",
    /* Carry the card owner forward to the new active op's claimant on forward
       moves; on a BACKWARD move (rewind / jump-back) keep the existing owner —
       reactivating an earlier op must not silently reassign the whole card to
       whoever once claimed that step. */
    assigneeFull: opts?.preserveAssignee
      ? j.assigneeFull
      : (nextActive?.who && nextActive.who !== "—" ? nextActive.who : j.assigneeFull),
    laneOps: newLaneOps,
  };
}

/* ─── Chain-edit invariants — the ONE authority (UI affordances, the activity
   logger and the reducer all call these; review swarm 2026-07-06). ─── */

/** Whether a step can be removed from this card's chain right now: card live
    (not completed/cancelled), the step PENDING (history is never editable),
    ≥1 op stays, the last QC-family op never leaves (sign-off gate), and a
    casting job keeps at least one bench op — the W2 gold-weigh gates derive
    from ops[], so stripping the last bench step would disarm them. */
export function canRemovePendingOp(j: JewelsWorkOrder, code: string): boolean {
  if (j.status === "completed" || j.status === "cancelled") return false;
  const target = j.ops.find((o) => o.code === code && o.status === "pending");
  if (!target || j.ops.length <= 1) return false;
  if (isQcFamilyOp(code) && j.ops.filter((o) => isQcFamilyOp(o.code)).length <= 1) return false;
  if (jobTypeInvolvesCasting(j.workflow) && laneOf(code) === "BNH" && j.ops.filter((o) => laneOf(o.code) === "BNH").length <= 1) return false;
  return true;
}

/** Whether a step can be added: card live + code unique on the card
    (GO_TO / REASSIGN target by code — duplicates would be untargetable). */
export function canAddOp(j: JewelsWorkOrder, code: string): boolean {
  if (j.status === "completed" || j.status === "cancelled") return false;
  return !j.ops.some((o) => o.code === code);
}

/** Where new work slots into a chain: BEFORE the first pending QC-family op
    (added work must never land downstream of a pending sign-off), else before
    a trailing pending Pack, else at the end. Shared by the reducer and the
    create dialog (which passes all-pending pseudo-ops). */
export function pendingInsertIndex(ops: { code: string; status?: string }[]): number {
  const qcIdx = ops.findIndex((o) => isQcFamilyOp(o.code) && (o.status ?? "pending") === "pending");
  if (qcIdx >= 0) return qcIdx;
  const last = ops[ops.length - 1];
  if (last && last.code === "SHP-PACK" && (last.status ?? "pending") === "pending") return ops.length - 1;
  return ops.length;
}

/* A cancelled card is frozen history — block every per-card progression /
   move / QC mutation so a stopped job surfaced via "Show cancelled" can't be
   advanced, completed, dragged, or re-QC'd (which would corrupt the
   cancellation record). UPDATE_JOB (field/status writes, incl. an un-cancel)
   and DELETE_JOB stay allowed. See briefs/production-stop-cancel.md. */
const FROZEN_WHEN_CANCELLED = new Set<ProdAction["type"]>([
  "ADVANCE_OP", "REWIND_OP", "SKIP_OP", "GO_TO_OP",
  "REASSIGN_OP", "UPDATE_QC", "COMPLETE_JOB", "MOVE_JOB",
  "EDIT_PENDING_OPS",
]);

function reducer(state: ProdState, action: ProdAction): ProdState {
  if (FROZEN_WHEN_CANCELLED.has(action.type) && "jobId" in action) {
    const target = state.workOrders.find((j) => j.id === action.jobId);
    if (target?.status === "cancelled") return state;
  }
  switch (action.type) {
    case "HYDRATE":
      return action.state;

    case "HYDRATE_CARDS":
      /* Server-driven replace (Supabase hydrate / realtime refetch). */
      return {
        ...state,
        workOrders: action.cards,
        nextSeq: Math.max(state.nextSeq, nextSeqFromCards(action.cards)),
        seeded: true,
      };

    case "ADVANCE_OP": {
      const now = new Date().toISOString();
      return {
        ...state,
        workOrders: state.workOrders.map((j) => {
          if (j.id !== action.jobId) return j;
          const activeIdx = j.ops.findIndex((o) => o.status === "active");
          if (activeIdx === -1) return j;
          const newOps = j.ops.map((o, i) => {
            if (i === activeIdx) return { ...o, status: "done" as OpStatus, completedAt: now };
            if (i === activeIdx + 1) return { ...o, status: "active" as OpStatus };
            return o;
          });
          return resolveCardMirrors(j, newOps);
        }),
      };
    }

    case "REWIND_OP": {
      return {
        ...state,
        workOrders: state.workOrders.map((j) => {
          if (j.id !== action.jobId) return j;
          const activeIdx = j.ops.findIndex((o) => o.status === "active");
          const targetIdx = activeIdx > 0 ? activeIdx - 1 : -1;
          if (targetIdx < 0) return j;
          const newOps = j.ops.map((o, i) => {
            if (i === targetIdx) return { ...o, status: "active" as OpStatus, completedAt: undefined };
            if (i === activeIdx) return { ...o, status: "pending" as OpStatus };
            return o;
          });
          /* Rewind is a BACKWARD move — preserve the card owner. */
          return resolveCardMirrors(j, newOps, { preserveAssignee: true });
        }),
      };
    }

    case "SKIP_OP": {
      /* Honest skip: the active op is marked "skipped" (NOT "done", no
         completedAt) and the next op becomes active. Distinct from advance so
         the data can tell a skipped step from a completed one. */
      return {
        ...state,
        workOrders: state.workOrders.map((j) => {
          if (j.id !== action.jobId) return j;
          const activeIdx = j.ops.findIndex((o) => o.status === "active");
          if (activeIdx === -1) return j;
          const newOps = j.ops.map((o, i) => {
            if (i === activeIdx) return { ...o, status: "skipped" as OpStatus, completedAt: undefined };
            if (i === activeIdx + 1) return { ...o, status: "active" as OpStatus };
            return o;
          });
          return resolveCardMirrors(j, newOps);
        }),
      };
    }

    case "GO_TO_OP": {
      /* Jump the active cursor to an arbitrary op. BACKWARD: reactivate the
         target and send everything after it back to pending (ops before it
         keep their done/skipped state). FORWARD: mark every not-yet-done op
         between here and the target as "skipped" (honest — they weren't done),
         then activate the target. */
      return {
        ...state,
        workOrders: state.workOrders.map((j) => {
          if (j.id !== action.jobId) return j;
          const targetIdx = j.ops.findIndex((o) => o.code === action.opCode);
          if (targetIdx < 0) return j;
          const activeIdx = j.ops.findIndex((o) => o.status === "active");
          if (targetIdx === activeIdx) return j;
          let newOps: Op[];
          const backward = activeIdx === -1 || targetIdx < activeIdx;
          if (backward) {
            newOps = j.ops.map((o, i) => {
              if (i === targetIdx) return { ...o, status: "active" as OpStatus, completedAt: undefined };
              if (i > targetIdx) return { ...o, status: "pending" as OpStatus, completedAt: undefined };
              return o;
            });
          } else {
            newOps = j.ops.map((o, i) => {
              if (i >= activeIdx && i < targetIdx) return o.status === "done" ? o : { ...o, status: "skipped" as OpStatus, completedAt: undefined };
              if (i === targetIdx) return { ...o, status: "active" as OpStatus, completedAt: undefined };
              return o;
            });
          }
          /* Forward jump carries the owner to the new active op's claimant;
             a backward jump preserves the existing card owner. */
          return resolveCardMirrors(j, newOps, { preserveAssignee: backward });
        }),
      };
    }

    case "EDIT_PENDING_OPS": {
      /* Mid-run chain flexibility (D2 / Dima's "every step optional"): add a
         step or remove a PENDING one on a LIVE card. Invariants live in ONE
         place — canRemovePendingOp / canAddOp below are the same pre-flight
         the UI affordances and the activity logger use: only pending steps are
         removable (never active/done/skipped — history stays honest); the last
         QC-family op is the sign-off gate and never leaves; the chain keeps
         ≥1 op; an added code must be UNIQUE on the card (GO_TO / REASSIGN
         target by code); completed and cancelled cards are frozen. A combined
         remove+add is ALL-OR-NOTHING — if either leg fails, the whole action
         is a no-op. New work inserts BEFORE the first pending QC-family op
         (never downstream of a pending sign-off), else before a trailing
         pending Pack, else at the end; an explicit atIndex (undo restore) is
         clamped into the pending tail. Removal is BY INDEX of the first
         pending match — never filter-by-code, so legacy duplicate-code cards
         keep their history. laneOps rebuilds 1:1 with EXACT per-op done flags
         (resolveCardMirrors' substring label matching would cross-match ops
         like "Tree"/"Cut Tree"); the walk revives only when a step was ADDED. */
      return {
        ...state,
        workOrders: state.workOrders.map((j) => {
          if (j.id !== action.jobId) return j;
          if (j.status === "completed" || j.status === "cancelled") return j;
          if (action.removeCode && !canRemovePendingOp(j, action.removeCode)) return j;
          if (action.add && !canAddOp(j, action.add.code)) return j;
          const activeBefore = j.ops.find((o) => o.status === "active")?.code ?? null;
          let newOps = j.ops;
          if (action.removeCode) {
            const idx = newOps.findIndex((o) => o.code === action.removeCode && o.status === "pending");
            if (idx < 0) return j;
            newOps = [...newOps.slice(0, idx), ...newOps.slice(idx + 1)];
          }
          let added = false;
          if (action.add) {
            const addOp = { code: action.add.code, label: action.add.label, status: "pending" as OpStatus, who: "—", dur: action.add.dur ?? "—" };
            const fp = newOps.findIndex((o) => o.status === "pending");
            const firstPendingIdx = fp < 0 ? newOps.length : fp;
            let idx = action.add.atIndex != null ? action.add.atIndex : pendingInsertIndex(newOps);
            idx = Math.max(firstPendingIdx, Math.min(newOps.length, idx));
            newOps = [...newOps.slice(0, idx), addOp, ...newOps.slice(idx)];
            added = true;
          }
          if (newOps === j.ops) return j;
          /* A card whose walk had finished (no active op) gains one again when
             a step is ADDED — never as a side effect of a removal. */
          if (added && !newOps.some((o) => o.status === "active")) {
            const firstPending = newOps.findIndex((o) => o.status === "pending");
            if (firstPending >= 0) newOps = newOps.map((o, i) => (i === firstPending ? { ...o, status: "active" as OpStatus } : o));
          }
          const activeAfter = newOps.find((o) => o.status === "active")?.code ?? null;
          const mirrored = resolveCardMirrors({ ...j, total: newOps.length }, newOps, { preserveAssignee: true });
          /* Exact 1:1 lane flags — override the mirror's substring matching.
             LANE survives unless the active op actually changed: an RFID- or
             drag-routed lane must not be teleported by an unrelated edit. */
          return {
            ...mirrored,
            lane: activeAfter === activeBefore ? j.lane : mirrored.lane,
            laneOps: newOps.map((o) => ({ label: o.label, done: o.status === "done" || o.status === "skipped" })),
          };
        }),
      };
    }

    case "REASSIGN_OP":
      return {
        ...state,
        workOrders: state.workOrders.map((j) =>
          j.id === action.jobId
            ? { ...j, ops: j.ops.map((o) => o.code === action.opCode ? { ...o, who: action.who } : o) }
            : j
        ),
      };

    case "UPDATE_QC":
      return {
        ...state,
        workOrders: state.workOrders.map((j) =>
          j.id === action.jobId
            ? {
                ...j,
                qc: { ...j.qc, [action.field]: action.pass },
                /* Stamp the real actor + time when a check is ticked; clear it
                   when un-ticked, so provenance never shows the wrong inspector. */
                qcStamps: {
                  ...(j.qcStamps ?? {}),
                  [action.field]:
                    action.pass && action.by && action.at
                      ? { by: action.by, at: action.at }
                      : null,
                },
              }
            : j
        ),
      };

    case "ADD_NOTE":
      return {
        ...state,
        workOrders: state.workOrders.map((j) =>
          j.id === action.jobId
            ? { ...j, messages: [...j.messages, { from: action.from, text: action.text, time: "just now", ch: "int" }] }
            : j
        ),
      };

    case "CREATE_JOB":
      return {
        ...state,
        workOrders: [action.job, ...state.workOrders],
        nextSeq: state.nextSeq + 1,
      };

    case "UPDATE_JOB": {
      const existing = state.workOrders.find((j) => j.id === action.jobId);
      /* A cancelled card is frozen history: block every field write
         (rework, QC, photos, DN, weight, …) EXCEPT an explicit restore that
         flips status away from "cancelled", OR the system recording the
         stone-release outcome (the `stoneReleased`-only follow-up that lands
         after the async release — the cancel freezes the card synchronously,
         then this writes whether the stone actually came back). The cancel
         itself runs while the card is still active, so it isn't caught here. */
      if (existing?.status === "cancelled") {
        const keys = Object.keys(action.updates);
        const restoring =
          "status" in action.updates && action.updates.status !== "cancelled";
        const outcomeOnly = keys.length > 0 && keys.every((k) => k === "stoneReleased");
        if (!restoring && !outcomeOnly) return state;
      }
      return {
        ...state,
        workOrders: state.workOrders.map((j) =>
          j.id === action.jobId ? { ...j, ...action.updates } : j
        ),
      };
    }

    case "COMPLETE_JOB":
      return {
        ...state,
        workOrders: state.workOrders.map((j) => {
          if (j.id !== action.jobId) return j;
          return {
            ...j,
            /* Preserve honestly-skipped ops — completing the job must NOT
               fabricate skipped steps as done. */
            ops: j.ops.map((o) => o.status === "skipped" ? o : { ...o, status: "done" as OpStatus }),
            laneOps: j.laneOps.map((l) => ({ ...l, done: true })),
            done: j.ops.filter((o) => o.status !== "skipped").length,
            lane: "QBD",
            status: "completed",
            completedAt: new Date().toISOString(),
            opLabel: "Complete",
          };
        }),
      };

    case "DELETE_JOB":
      return {
        ...state,
        workOrders: state.workOrders.filter((j) => j.id !== action.jobId),
      };

    case "MOVE_JOB": {
      return {
        ...state,
        workOrders: state.workOrders.map((j) => {
          if (j.id !== action.jobId) return j;
          return { ...j, lane: action.targetLane };
        }),
      };
    }

    case "RESET":
      return initState();

    default:
      return state;
  }
}

/* ─── Persistence ─── */

function persistToStorage(state: ProdState): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* silent */ }
}

function loadFromStorage(): ProdState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ProdState;
    if (!parsed.seeded) return null;
    return parsed;
  } catch { return null; }
}

/* ─── Durable retry queue for failed stock mints (no-lost-piece guard) ───
   mirrorJewelUpsert is SERVER-ONLY — it has no optimistic-local row, so a mint
   whose server upsert fails would vanish (and the old toast falsely said it
   "shows locally"). A batch mints N such rows and the WO is marked complete
   right after; a re-Complete short-circuits, so a swallowed failure lost the
   piece with no way back. Every failed mint is parked here (the full
   JewelRecord, keyed by its stable JWL id) so it survives reload and can be
   re-synced. The mint is an idempotent upsert by id, so re-running never
   duplicates a piece that actually landed. */
const PENDING_MINTS_KEY = "sprks.production.pendingMints.v1";

/** In-memory fallback for parked mints when localStorage is unavailable (private
    mode / quota full). Survives while the tab stays OPEN (not across a reload), so
    flushPendingMints can still retry these and the "keep this tab open, it'll retry"
    promise is real instead of a dead end. The durable localStorage queue is always
    preferred; this only holds pieces that couldn't be written to disk. */
let memoryPendingMints: JewelRecord[] = [];

function loadStoredMints(): JewelRecord[] {
  try {
    const raw = localStorage.getItem(PENDING_MINTS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? (arr as JewelRecord[]) : [];
  } catch { return []; }
}

/** Every parked mint awaiting a server retry — the durable localStorage queue UNION
    the in-memory fallback, deduped by stable JWL id (durable wins). */
function loadPendingMints(): JewelRecord[] {
  const stored = loadStoredMints();
  if (memoryPendingMints.length === 0) return stored;
  const ids = new Set(stored.map((r) => r.id));
  return [...stored, ...memoryPendingMints.filter((r) => !ids.has(r.id))];
}

/** Returns TRUE only when the write actually landed in localStorage. It can throw
    (quota full / private-mode disabled) — callers fall back to the in-memory tier. */
function persistStoredMints(list: JewelRecord[]): boolean {
  try {
    if (list.length === 0) localStorage.removeItem(PENDING_MINTS_KEY);
    else localStorage.setItem(PENDING_MINTS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // storage disabled/full — caller keeps it in memory + tells the truth
  }
}

/** Park a finished piece whose server mint failed both tries — deduped by its stable
    JWL id. Prefers the durable localStorage queue; if that's unavailable it holds the
    piece in memory (tab-lifetime) so it is never dropped outright. Returns whether the
    park is DURABLE (survives a reload) so the caller tells the matching truth. */
function enqueuePendingMint(rec: JewelRecord): { durable: boolean } {
  const list = loadStoredMints().filter((r) => r.id !== rec.id);
  list.push(rec);
  if (persistStoredMints(list)) {
    memoryPendingMints = memoryPendingMints.filter((r) => r.id !== rec.id); // now durable
    return { durable: true };
  }
  // localStorage unavailable — keep it in the in-memory tier so flush can still retry it.
  memoryPendingMints = [...memoryPendingMints.filter((r) => r.id !== rec.id), rec];
  return { durable: false };
}

/** Drop a parked mint from BOTH tiers ONLY once its server upsert is confirmed. */
function removePendingMint(id: string): void {
  memoryPendingMints = memoryPendingMints.filter((r) => r.id !== id);
  persistStoredMints(loadStoredMints().filter((r) => r.id !== id));
}

/** Re-attempt every parked mint once. Guarded on Supabase being configured so
    a local-only session never drops the queue against a server that isn't
    there. The queue is optimistically cleared and each mint that STILL fails
    re-parks itself via onError — stable JWL ids + upsert-by-id keep this
    idempotent, so a piece that already landed is never re-created. Called on
    the board going live and on a re-Complete (the operator's manual re-mint). */
async function flushPendingMints(): Promise<void> {
  if (typeof window === "undefined") return;
  const pending = loadPendingMints();
  if (pending.length === 0) return;
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return; // no server to retry against — keep queued
    const { mirrorJewelUpsert } = await import("@/data/jewels-stock");
    // Remove each parked mint ONLY after its upsert is CONFIRMED — never clear the
    // durable queue up front. A tab close / reload mid-flush then leaves every
    // still-unconfirmed piece queued for the next flush (no lost piece). Upsert is
    // idempotent by stable JWL id, so a re-confirmed piece is a harmless no-op.
    for (const rec of pending) {
      mirrorJewelUpsert(
        rec,
        () => { /* still failed — leave it parked for the next flush */ },
        () => removePendingMint(rec.id),
      );
    }
  } catch { /* transient import/config error — leave the queue intact for next flush */ }
}

/* ─── Context ─── */

export type MoveWorkOrderResult =
  | { ok: true; jobId: string; from: string; to: string }
  | { ok: false; reason: string; jobId: string; requiredGate?: "W1" | "W2" };

export type ProductionCtx = {
  workOrders: JewelsWorkOrder[];
  nextSeq: number;
  /** True when the board is shared via Supabase (configured + signed in).
      False = localStorage-only; the toolbar shows an honest chip. */
  sharedLive: boolean;
  /** True when a write-through to Supabase last failed (or a new card's id
      was already taken). The toolbar surfaces it so a change that didn't save
      isn't silently reverted on the next refetch. */
  syncError: boolean;
  /** Name of the currently signed-in operator (resolved from auth session).
      Falls back to "Ben" when auth is not configured or no session. */
  currentActorName: string;

  advanceOp: (woId: string) => void;
  rewindOp: (woId: string) => void;
  /** Honest skip — marks the active op "skipped" (not done) and advances. */
  skipOp: (woId: string) => void;
  /** Jump the active cursor to any op (back = rewind to it, forward = skip the ops in between). */
  goToOp: (woId: string, opCode: string) => void;
  reassignOp: (woId: string, opCode: string, who: string) => void;
  /** Mid-run chain edit: add a step / remove a PENDING step. Pre-validated
      with canRemovePendingOp / canAddOp (the reducer enforces the same
      invariants); returns false when the edit was refused — callers must not
      toast/undo a refused edit. */
  editPendingOps: (woId: string, patch: { add?: { code: string; label: string; dur?: string; atIndex?: number }; removeCode?: string }) => boolean;
  updateQC: (woId: string, field: string, pass: boolean) => void;
  addNote: (woId: string, from: string, text: string) => void;
  /** Create a card and resolve with its CONFIRMED id. When signed in the id
      is allocated server-side (Postgres sequence) before the card enters
      state, so the returned value is the real board id — thread it into any
      back-reference (e.g. an inquiry's woId). Offline creation is refused. */
  createWorkOrder: (wo: JewelsWorkOrder) => Promise<{ id: string; card: JewelsWorkOrder }>;
  updateWorkOrder: (woId: string, updates: Partial<JewelsWorkOrder>) => void;
  /** Mark a card complete. ASYNC because completion is gated on a real
      inventory write landing first: a service job's melee draw must reach the
      close-out bucket before the card leaves the board, so `{ok:false}` here
      can also mean "the carats are mid-transfer — press Complete again". */
  completeWorkOrder: (woId: string) => Promise<{ ok: boolean; reason?: string }>;
  /** Permanently remove a card from the board. The diff persistence effect
      soft-deletes it server-side. Caller must gate on "nothing connected". */
  deleteWorkOrder: (woId: string) => void;
  /** Move a work order to a new lane with gate enforcement.
      Returns {ok: false} with a reason if blocked by a gate. */
  moveWorkOrder: (woId: string, targetLane: string, hasWeighAtStation: (ownerId: string, stationId: string) => boolean) => MoveWorkOrderResult;
  resetAll: () => void;

  /* Selectors */
  workOrdersForLane: (lane: string) => JewelsWorkOrder[];
  workOrdersForAssignee: (who: string) => JewelsWorkOrder[];
  lateWorkOrders: () => JewelsWorkOrder[];
  atRiskWorkOrders: () => JewelsWorkOrder[];
  activeWorkOrders: () => JewelsWorkOrder[];
  workOrderById: (id: string) => JewelsWorkOrder | undefined;
};

const Ctx = createContext<ProductionCtx | null>(null);

/* ─── Provider ─── */

export function ProductionProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => {
    if (typeof window === "undefined") return initState();
    return loadFromStorage() ?? initState();
  });

  /* Supabase auth state — when configured + signed in, production cards live
     in Postgres (table `public.production_cards`) and sync across devices via
     realtime. When not configured the store stays localStorage-only, exactly
     as before — and the toolbar shows an honest "Local only" chip. */
  const { configured, session } = useAuth();
  const supabaseLive = configured && Boolean(session);

  /* Sync health — flips true when a write-through to Supabase fails (or a new
     card's id was already taken). The toolbar surfaces it so a failed save is
     never silently reverted by the next refetch with the operator none the
     wiser. Cleared whenever a server refetch succeeds. */
  const [syncError, setSyncError] = useState(false);

  /* Resolve the signed-in operator name from the auth session. Used as
     the `actor` in every pushActivity call so the activity log shows who
     really did the action, not a hardcoded "Ben". Falls back gracefully
     when auth isn't wired or the email doesn't map to a roster entry. */
  const currentActorName = useMemo(() => {
    if (configured && session?.user) {
      const opId = resolveOperatorId(session.user.email, session.user.app_metadata);
      if (opId) {
        const u = getUser(opId);
        if (u) return u.name;
      }
    }
    return "Ben";
  }, [configured, session]);

  const channelRef = useRef<BroadcastChannel | null>(null);
  const isRemoteUpdate = useRef(false);

  /* Diff-based persistence to Supabase: a state change from a user mutation
     is compared against the prior snapshot — added/changed cards upsert,
     removed cards soft-delete. skipNextPersist short-circuits for changes
     that came FROM the server (hydrate + realtime refetch) so they don't
     echo back; channel-received changes were already persisted by the
     sending tab. */
  const prevCardsRef = useRef<JewelsWorkOrder[]>(state.workOrders);
  /* Skip COUNTER, not boolean: two server hydrates can land before the
     persist effect runs (initial fetch + realtime refetch). A boolean lets
     the second hydrate's effect see a consumed flag and echo server rows
     back up — the exact conv-msgs bug class fixed in DeskStore 2026-06-10.
     Each hydrate buys exactly one skipped persist pass. Starts at 1 to
     cover the mount-time effect run. */
  const skipNextPersist = useRef(1);
  /* Auto-retry finished pieces whose server mint failed in a past session (e.g.
     offline at Complete time). Runs when the board goes live — configured AND
     signed in — which is exactly when a retry can actually land. Idempotent
     upsert by stable JWL id, so a piece that already synced is never duped. */
  useEffect(() => {
    if (!supabaseLive) return;
    void flushPendingMints();
  }, [supabaseLive]);
  useEffect(() => {
    if (isRemoteUpdate.current) {
      isRemoteUpdate.current = false;
      prevCardsRef.current = state.workOrders;
      return;
    }
    persistToStorage(state);
    try { channelRef.current?.postMessage({ type: "sync", state }); } catch { /* channel closed mid-transition (React Strict Mode double-mount race) */ }

    /* Supabase write-through (diff vs previous snapshot). */
    if (skipNextPersist.current > 0) {
      skipNextPersist.current -= 1;
      prevCardsRef.current = state.workOrders;
      return;
    }
    if (!supabaseLive) {
      prevCardsRef.current = state.workOrders;
      return;
    }
    const prev = prevCardsRef.current;
    const prevMap = new Map(prev.map((c) => [c.id, c]));
    const nextMap = new Map(state.workOrders.map((c) => [c.id, c]));
    for (const c of state.workOrders) {
      const old = prevMap.get(c.id);
      if (old === c) continue;
      if (!prevMap.has(c.id)) {
        /* Every supported create already landed through submit_production_card.
           The confirmed row is then added to React state; it must not be
           inserted a second time by this generic diff mirror. A non-atomic new
           card is an obsolete local/demo path and is deliberately not uploaded. */
        if (!c.submissionAtomic) {
          console.error("[productionStore] refused non-atomic local card", c.id);
          setSyncError(true);
        }
      } else {
        /* Terminal state was already persisted by the row-locked completion or
           cancellation RPC and is read-only. Never mirror the reducer's stale
           whole-card snapshot back over that authoritative receipt.
           ATOMIC CARDS ONLY: those RPCs are gated on submissionAtomic, so for a
           card created before this feature nothing else writes the terminal
           state — skipping it here left Stop and Complete purely local. The card
           came back active on the next refetch with its stone already released
           and, worse, its completion stamps unsaved, so a second Complete
           re-posted the paired SI/PI. Every card that exists today is legacy. */
        if (c.submissionAtomic && (c.status === "completed" || c.status === "cancelled")) continue;
        /* Edit to a card we already knew → versioned row-locked update. */
        upsertProductionCard(c).catch((err) => {
          console.error("[productionStore] upsert card", c.id, err);
          setSyncError(true);
        });
      }
    }
    for (const c of prev) {
      if (!nextMap.has(c.id)) {
        /* Atomic cards are cancelled/deleted by cancel_production_card before
           the reducer removes them. Never issue a second generic tombstone that
           could bypass its material and document transaction. */
        if (c.submissionAtomic) continue;
        softDeleteProductionCard(c.id).catch((err) => {
          console.error("[productionStore] delete card", c.id, err);
          setSyncError(true);
        });
      }
    }
    prevCardsRef.current = state.workOrders;
  }, [state, supabaseLive]);

  /* Hydrate from Supabase when the session goes live + follow realtime.
     The server is truth even when empty; browser cache is never promoted into
     shared production data. */
  const stateRef = useRef(state);
  stateRef.current = state;

  /* Cards whose completion is mid-flight. completeWorkOrder now awaits a real
     inventory write before it dispatches, so without this a second click (or a
     second caller) runs the whole completion tail twice. */
  const completingRef = useRef<Set<string>>(new Set());
  /* Cards stopped / deleted since this provider mounted, stamped synchronously
     by updateWorkOrder / deleteWorkOrder. completeWorkOrder consults these
     AFTER its await so a card that was frozen or removed mid-transfer can never
     be "completed" off a stale snapshot (which reported success while the
     reducer silently dropped it). */
  const stoppedRef = useRef<Set<string>>(new Set());
  const removedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!supabaseLive) return;
    let cancelled = false;

    (async () => {
      try {
        const rows = await fetchProductionCards();
        if (cancelled) return;
        /* Server is authoritative even when empty. Never upload a stale
           browser/demo cache into a newly empty production table. */
        skipNextPersist.current += 1;
        dispatch({ type: "HYDRATE_CARDS", cards: rows });
        setSyncError(false);
      } catch (err) {
        console.error("[productionStore] fetch production cards", err);
        /* Graceful degrade: keep rendering the local board. */
      }
    })();

    /* Trailing-debounced realtime refetch. Each postgres_changes event used
       to fire its OWN whole-board select(*) + full HYDRATE_CARDS replace — so
       a burst (the N-card first-seed, a multi-card import, or one operator
       advancing several cards) cost N full-board refetches + N full re-renders
       PER client. Collapsing a burst into ONE trailing refetch keeps the board
       eventually-consistent at a fraction of the network + render cost. (Row-
       level payload application — apply 1 changed row instead of refetching
       all — is the next optimisation if the board ever outgrows a debounced
       full pull.) */
    let burstTimer: ReturnType<typeof setTimeout> | null = null;
    const refetch = async () => {
      try {
        const rows = await fetchProductionCards();
        if (cancelled) return;
        skipNextPersist.current += 1;
        dispatch({ type: "HYDRATE_CARDS", cards: rows });
        setSyncError(false);
      } catch (err) {
        console.error("[productionStore] realtime refetch", err);
      }
    };
    const unsub = subscribeToProductionCards(() => {
      if (burstTimer) clearTimeout(burstTimer);
      burstTimer = setTimeout(() => {
        burstTimer = null;
        void refetch();
      }, 250);
    });

    return () => {
      cancelled = true;
      if (burstTimer) clearTimeout(burstTimer);
      unsub();
    };
  }, [supabaseLive]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      if (event.data?.type === "sync" && event.data.state) {
        isRemoteUpdate.current = true;
        dispatch({ type: "HYDRATE", state: event.data.state });
      }
    };
    return () => {
      channel.close();
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, []);

  /* Mutations */
  const advanceOp = useCallback((jobId: string) => {
    const job = state.workOrders.find(j => j.id === jobId);
    if (job?.status === "cancelled") return; // frozen — no advance, no activity
    if (job) {
      const activeOp = job.ops.find(o => o.status === "active");
      const nextOp = job.ops[job.ops.findIndex(o => o.status === "active") + 1];
      pushActivity({ actor: activeOp?.who && activeOp.who !== "—" ? activeOp.who : currentActorName, action: "advanced", target: jobId, targetType: "production", detail: `${activeOp?.label ?? "?"} → ${nextOp?.label ?? "Complete"}`, entity: activityEntityForOrg(job.org), navId: "oj-prd" });
    }
    dispatch({ type: "ADVANCE_OP", jobId });
  }, [state.workOrders, currentActorName]);
  const rewindOp = useCallback((jobId: string) => {
    const job = state.workOrders.find(j => j.id === jobId);
    if (job?.status === "cancelled") return; // frozen — no rewind, no activity
    if (job) {
      const activeIdx = job.ops.findIndex(o => o.status === "active");
      const activeOp = job.ops[activeIdx];
      const prevOp = activeIdx > 0 ? job.ops[activeIdx - 1] : undefined;
      if (prevOp) {
        pushActivity({ actor: currentActorName, action: "rewound", target: jobId, targetType: "production", detail: `${activeOp?.label ?? "?"} → ${prevOp.label}`, entity: activityEntityForOrg(job.org), navId: "oj-prd" });
      }
    }
    dispatch({ type: "REWIND_OP", jobId });
  }, [state.workOrders, currentActorName]);
  const skipOp = useCallback((jobId: string) => {
    const job = state.workOrders.find(j => j.id === jobId);
    if (job?.status === "cancelled") return; // frozen — no skip, no activity
    if (job) {
      const activeIdx = job.ops.findIndex(o => o.status === "active");
      const activeOp = job.ops[activeIdx];
      const nextOp = job.ops[activeIdx + 1];
      pushActivity({ actor: currentActorName, action: "skipped", target: jobId, targetType: "production", detail: `Skipped ${activeOp?.label ?? "?"} → ${nextOp?.label ?? "Complete"}`, entity: activityEntityForOrg(job.org), navId: "oj-prd" });
    }
    dispatch({ type: "SKIP_OP", jobId });
  }, [state.workOrders, currentActorName]);
  const goToOp = useCallback((jobId: string, opCode: string) => {
    const job = state.workOrders.find(j => j.id === jobId);
    if (job?.status === "cancelled") return; // frozen — no jump, no activity
    if (job) {
      const activeOp = job.ops.find(o => o.status === "active");
      const target = job.ops.find(o => o.code === opCode);
      if (target && target.code !== activeOp?.code) {
        pushActivity({ actor: currentActorName, action: "jumped", target: jobId, targetType: "production", detail: `${activeOp?.label ?? "?"} → ${target.label}`, entity: activityEntityForOrg(job.org), navId: "oj-prd" });
      }
    }
    dispatch({ type: "GO_TO_OP", jobId, opCode });
  }, [state.workOrders, currentActorName]);
  const reassignOp = useCallback((jobId: string, opCode: string, who: string) => dispatch({ type: "REASSIGN_OP", jobId, opCode, who }), []);
  /* Chain edit — validates with the SAME predicates the reducer enforces, so
     the activity feed and the caller's toast can never record an edit the
     reducer rejects (shared-board race: the op may have advanced under us).
     Returns false when the edit is refused. */
  const editPendingOps = useCallback((jobId: string, patch: { add?: { code: string; label: string; dur?: string; atIndex?: number }; removeCode?: string }): boolean => {
    const job = stateRef.current.workOrders.find((j) => j.id === jobId);
    if (!job) return false;
    if (patch.removeCode && !canRemovePendingOp(job, patch.removeCode)) return false;
    if (patch.add && !canAddOp(job, patch.add.code)) return false;
    const bits: string[] = [];
    if (patch.removeCode) { const t = job.ops.find((o) => o.code === patch.removeCode && o.status === "pending"); if (t) bits.push(`removed ${t.label}`); }
    if (patch.add) bits.push(`added ${patch.add.label}`);
    if (bits.length > 0) {
      pushActivity({ actor: currentActorName, action: "edited steps", target: jobId, targetType: "production", detail: bits.join(" · "), entity: activityEntityForOrg(job.org), navId: "oj-prd" });
    }
    dispatch({ type: "EDIT_PENDING_OPS", jobId, ...patch });
    return true;
  }, [currentActorName]);
  const updateQC = useCallback((jobId: string, field: string, pass: boolean) => dispatch({ type: "UPDATE_QC", jobId, field, pass, by: currentActorName, at: new Date().toISOString() }), [currentActorName]);
  const addNote = useCallback((jobId: string, from: string, text: string) => dispatch({ type: "ADD_NOTE", jobId, from, text }), []);
  /* Create a card and return its CONFIRMED id. When the board is shared
     (signed in), the id is allocated by the Postgres sequence and the row is
     inserted server-side BEFORE the card enters local state — so two
     operators can never mint the same PRD-### and the returned id is the real
     one a caller can safely thread into a back-reference (e.g. an inquiry's
     woId). The await is deliberate: a card that can't get a unique server id
     is never shown as if it saved. Offline or refused submissions fail closed:
     without a durable database receipt there is no atelier job. */
  const createWorkOrder = useCallback(
    async (wo: JewelsWorkOrder): Promise<{ id: string; card: JewelsWorkOrder }> => {
      const normalized: JewelsWorkOrder = {
        ...wo,
        createsStock: jobTypeCreatesStock(wo.workflow),
        materialDisposition: jobTypeMaterialDisposition(wo.workflow),
      };
      const submitted: JewelsWorkOrder = normalized.pricingSnapshot
        ? normalized
        : {
            ...normalized,
            pricingSnapshot: captureProductionPricingSnapshot(normalized),
          };
      submitted.submissionId ??= crypto.randomUUID();
      if (supabaseLive) {
        try {
          const confirmed = await createProductionCard(submitted);
          /* Server already holds the row — skip the diff-effect's insert for
             this dispatch so it doesn't re-insert (and falsely flag a
             collision on) the card we just wrote. */
          skipNextPersist.current += 1;
          dispatch({ type: "CREATE_JOB", job: confirmed });
          setSyncError(false);
          return { id: confirmed.id, card: confirmed };
        } catch (err) {
          console.error("[productionStore] atomic server card create failed", err);
          setSyncError(true);
          throw err;
        }
      }
      throw new Error("The live database is required to create an atelier job.");
    },
    [supabaseLive],
  );
  const updateWorkOrder = useCallback((woId: string, updates: Partial<JewelsWorkOrder>) => {
    /* Stamp the freeze SYNCHRONOUSLY, before dispatch. completeWorkOrder awaits
       a real inventory write, and a React re-render is NOT guaranteed to have
       committed by the time it resumes — so a render-time state snapshot can
       still show the card active after it was stopped here. This ref is the
       one signal that is true the instant the operator acts. */
    if (updates.status === "cancelled" && completingRef.current.has(woId)) stoppedRef.current.add(woId);
    dispatch({ type: "UPDATE_JOB", jobId: woId, updates });
  }, []);
  const deleteWorkOrder = useCallback((woId: string) => {
    /* Only stamp while a completion is actually mid-flight — the stamp exists
       purely for that window, so it never lingers to block a card that a later
       server hydrate legitimately brings back under the same id. */
    if (completingRef.current.has(woId)) removedRef.current.add(woId);
    dispatch({ type: "DELETE_JOB", jobId: woId });
  }, []);
  /** Complete a work order. Returns { ok: false, reason } if blocked by the
   *  W2 weigh gate (BNH lane cards must have a W2 reading before completion —
   *  same rule moveWorkOrder enforces for BNH→QBD drag-drop). */
  const completeWorkOrder = useCallback(async (woId: string): Promise<{ ok: boolean; reason?: string }> => {
    const wo = state.workOrders.find(j => j.id === woId);
    if (!wo) return { ok: false, reason: "Work order not found" };
    if (wo.status === "cancelled") return { ok: false, reason: "Card cancelled — frozen" };
    /* Already completed — make a second Complete click idempotent. The drawer
       can stay open with the Complete button live, so re-completing must NOT
       re-run side-effects (mirror jewel, pickup WO, consume/soft-delete stone).
       It DOES, though, re-drive any finished pieces whose server mint failed
       earlier and got parked in the retry queue — this is the operator's manual
       re-mint (idempotent upsert by stable JWL id, so nothing is duplicated). */
    if (wo.status === "completed") {
      void flushPendingMints();
      return { ok: true };
    }
    /* Enforce W2 gate for cards still in BNH — mirrors moveWorkOrder BNH→QBD
       check. Only applies to workflows that actually pass through the bench: a
       no-bench card (e.g. a casting-service batch) can never produce a W2
       reading, so gating it would deadlock completion. */
    if (hasBenchOp(wo.ops) && wo.lane === "BNH") {
      const ownerId = wo.batch ? `BATCH-${wo.id}` : `PIECE-${wo.id}`;
      const hasW2 = rfidStore.hasWeighAtStation(ownerId, "W2");
      if (!hasW2) {
        return { ok: false, reason: "W2 pre-QC weigh required before completion" };
      }
    }
    /* A BR material draw into an OJ card is a legal-entity transfer, not an
       atelier note. Never let the production become successful while its
       paired BR SI / OJ PI is absent. Creation can temporarily show the card
       while reservation and draft creation settle, but completion is the hard
       integrity boundary and remains retryable after the paperwork is fixed. */
    if (
      (wo.linkedStoneId || wo.linkedParcelId) &&
      wo.submissionAtomic === true &&
      entityForBrand(wo.org) === "oj" &&
      (!wo.intercoSiDoc || !wo.intercoPiDoc)
    ) {
      return {
        ok: false,
        reason:
          "BR → OJ transfer documents are missing. Create and link the paired BR Sales Invoice and OJ Purchase Invoice before completing.",
      };
    }
    const unfinishedOps = wo.ops.filter((op) => op.status !== "done" && op.status !== "skipped");
    if (unfinishedOps.length > 0) {
      return {
        ok: false,
        reason: `Finish or explicitly skip every operation before completion (${unfinishedOps.length} remaining).`,
      };
    }
    const requiredQc = [
      "visual",
      ...(wo.stones ? ["stones"] : []),
      "finish",
      "clean",
      ...(!wo.batch ? ["hallmark"] : []),
    ];
    const missingQc = requiredQc.filter((key) => wo.qc?.[key] !== true);
    if (missingQc.length > 0) {
      return {
        ok: false,
        reason: `Complete the required QC checks first: ${missingQc.join(", ")}.`,
      };
    }
    if (jobTypeCreatesStock(wo.workflow) && !(wo.recordedWeightG && wo.recordedWeightG > 0)) {
      return {
        ok: false,
        reason: "Record the actual finished weight before completing this production job.",
      };
    }
    if (wo.submissionAtomic && !supabaseLive) {
      return {
        ok: false,
        reason: "The live database is unavailable. Completion needs a durable lifecycle, stock, and document receipt; reconnect and retry.",
      };
    }
    /* ═══ Melee close-out gate — runs BEFORE the card is marked complete ═══
       A genuine service job's parcel-melee draw does not go back to the source
       pool; it is transferred into the close-out/broken bucket
       (moveParcelDrawToCloseout). That transfer moves real carats between two
       inventory rows, so completion is gated on it instead of firing beside it:
       previously it ran inside the fire-and-forget side-effect block AFTER
       COMPLETE_JOB had already dispatched, so a failed transfer left the card
       completed, the carats mid-flight, and only a console warning — with the
       card off the board there was no way to retry.
       Now: "moved" / "already-applied" / "nothing-to-move" → completion
       proceeds. "failed" → nothing was written, so the card stays open with the
       reason and pressing Complete simply runs the move again. */
    /* One completion at a time per card. The gate below awaits a real network
       round trip while the Complete button stays clickable, so a double-click
       used to start two completions before either dispatched: the transfer
       itself is idempotent, but the tail is not — duplicate activity entries and
       potentially two pickup-prepare work orders. The in-flight set is the
       authoritative guard (it covers the board button, the drawer button and
       any future caller); the buttons also disable themselves. */
    if (completingRef.current.has(woId)) {
      return { ok: false, reason: "Already completing this card — one moment." };
    }
    completingRef.current.add(woId);
    try {
    if (wo.submissionAtomic && (wo.intercoSiDoc || wo.intercoPiDoc) && typeof window !== "undefined") {
      const preflight = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
        let settled = false;
        const finish = (result: { ok: boolean; reason?: string }) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(result);
        };
        const timer = window.setTimeout(
          () => finish({ ok: false, reason: "Timed out validating the paired SI/PI." }),
          10_000,
        );
        try {
          window.dispatchEvent(new CustomEvent("sprks:card-completed", {
            detail: {
              cardId: wo.id,
              createsStock: jobTypeCreatesStock(wo.workflow),
              stockMoved: true,
              intercoSiDoc: wo.intercoSiDoc ?? null,
              intercoPiDoc: wo.intercoPiDoc ?? null,
              preflight: true,
              acknowledge: finish,
            },
          }));
        } catch {
          finish({ ok: false, reason: "Could not validate the paired SI/PI." });
        }
      });
      if (!preflight.ok) {
        return {
          ok: false,
          reason: `${preflight.reason ?? "The paired SI/PI is not ready."} Nothing was consumed or completed.`,
        };
      }
    }
    /* ═══ Melee close-out gate — runs BEFORE the card is marked complete ═══
       A genuine service job's parcel-melee draw does not go back to the source
       pool; it is transferred into the close-out/broken bucket
       (moveParcelDrawToCloseout — ONE database transaction since 2026-07-25).
       That transfer moves real carats between two inventory rows, so completion
       is gated on it instead of firing beside it: previously it ran inside the
       fire-and-forget side-effect block AFTER COMPLETE_JOB had already
       dispatched, so a failed transfer left the card completed, the carats
       mid-flight, and only a console warning — with the card off the board
       there was no way to retry.
       Now: "moved" / "already-applied" → the carats are in the bucket, so
       completion proceeds. "failed" → NOTHING was written (the transaction
       rolled back), so the card stays open with the reason and Complete simply
       runs the move again. */
    if (
      !wo.submissionAtomic &&
      wo.linkedParcelId &&
      !jobTypeCreatesStock(wo.workflow) &&
      jobTypeFamily(wo.workflow) === "service"
    ) {
      const parcelId = wo.linkedParcelId;
      try {
        const { moveParcelDrawToCloseout } = await import("@/lib/stoneReservation");
        const outcome = await moveParcelDrawToCloseout(parcelId, wo.id);
        if (outcome.status === "failed") {
          console.warn(`[productionStore] card ${wo.id} NOT completed — its melee draw did not reach the close-out bucket (${outcome.reason}); nothing was written, source parcel ${parcelId} is unchanged`);
          return { ok: false, reason: `Melee close-out failed — ${outcome.reason}. Card left open; press Complete again to retry.` };
        }
        /* The ledger says this card's melee already moved, but the parcel still
           holds a live draw for it. Deliberately NOT retryable: pressing
           Complete again can only produce the same answer, and completing would
           strand real carats on the parcel. Someone has to clear the stray draw
           (or reverse the earlier transfer) first. */
        if (outcome.status === "needs-review") {
          console.warn(`[productionStore] card ${wo.id} NOT completed — parcel ${parcelId} and the close-out ledger disagree (${outcome.reason}); nothing was written`);
          return { ok: false, reason: `Melee close-out needs review — ${outcome.reason} Card left open; retrying won't clear this.` };
        }
        /* "nothing-to-move" while the CARD claims a draw means the parcel has
           no record of it — either the reservation CAS hasn't landed yet (it is
           fired off un-awaited at card creation) or it was lost. Completing now
           would silently skip close-out and let the delayed reservation install
           a draw on an already-finished card, so the melee would never reach
           close-out at all. Refuse; a moment later the reservation has landed
           (or its own failure handler has cleared the link) and Complete works. */
        if (outcome.status === "nothing-to-move" && (wo.allocatedCarats ?? 0) > 0) {
          console.warn(`[productionStore] card ${wo.id} NOT completed — it claims ${wo.allocatedCarats}ct drawn from parcel ${parcelId} but the parcel records no draw or pending transfer for it`);
          return { ok: false, reason: `The melee draw from ${parcelId} isn't recorded on the parcel yet — wait a moment and press Complete again, or re-pick the parcel.` };
        }
      } catch (err) {
        console.warn(`[productionStore] card ${wo.id} NOT completed — close-out move threw for parcel ${parcelId}`, err);
        return { ok: false, reason: "Melee close-out failed — card left open. Press Complete again to retry." };
      }
    }
    /* The gate above awaited the network, so the board may have moved on: this
       card could have been stopped or deleted here or by another operator. The
       captured `wo` is a stale snapshot, and running the completion tail off it
       recorded completion activity, spawned the pickup work order and returned
       {ok:true} while the reducer (which refuses a cancelled/absent card)
       silently dropped the completion — a success toast for nothing. Re-read
       the live board and abort unless the card is still completable. */
    if (removedRef.current.has(woId)) return { ok: false, reason: "Card was deleted while completing — nothing was completed." };
    if (stoppedRef.current.has(woId)) return { ok: false, reason: "Card was stopped while completing — nothing was completed." };
    const fresh = stateRef.current.workOrders.find((j) => j.id === woId);
    if (!fresh) return { ok: false, reason: "Card was deleted while completing — nothing was completed." };
    if (fresh.status === "cancelled") return { ok: false, reason: "Card was stopped while completing — nothing was completed." };
    if (fresh.status === "completed") return { ok: true };   // another caller finished it
    /* Settle the unused service-job transfer pair BEFORE moving BR custody
       (ship-gate 2026-07-30, order swapped): if a leg was individually
       committed, missing, or hidden, this refuses while the card is still
       fully cancellable — nothing has moved yet. The old order stamped the
       un-erasable material receipt first, so the same refusal stranded the
       card with custody already gone. Retry after a settle success is free:
       the RPC returns the receipted card idempotently. */
    if (
      wo.submissionAtomic &&
      wo.materialDisposition !== "consume" &&
      (wo.intercoSiDoc || wo.intercoPiDoc) &&
      !wo.intercoDiscardedAt
    ) {
      try {
        const receipt = await settleAtelierServiceDocuments(wo.id);
        /* Same bar as the material leg below: the RPC's returned card must
           actually carry the receipt — a receipt-less return means nothing
           durable happened, and completing anyway would strand the pair. */
        if (!receipt.intercoDiscardedAt) {
          return {
            ok: false,
            reason: "The unused BR transfer drafts were not durably cancelled — no settlement receipt. The card remains open; retry completion.",
          };
        }
        dispatch({
          type: "UPDATE_JOB",
          jobId: wo.id,
          updates: {
            intercoDiscardedAt: receipt.intercoDiscardedAt,
          },
        });
      } catch (err) {
        console.warn("[productionStore] service document settlement failed", err);
        return {
          ok: false,
          reason: `The unused BR transfer drafts could not be cancelled durably. ${err instanceof Error ? err.message : "Card remains open for retry."}`,
        };
      }
    }
    /* Finalize BR custody before minting finished OJ stock. If custody fails,
       no new asset exists and cancellation remains possible. Once this
       transaction succeeds, cancellation is intentionally refused and every
       retry must finish the stock/document tail—never unwind consumed BR
       material underneath an already-started completion. */
    let durableMaterialMovedAt = wo.completionMaterialMovedAt;
    if (
      wo.submissionAtomic &&
      (wo.linkedStoneId || wo.linkedParcelId) &&
      !durableMaterialMovedAt
    ) {
      try {
        const receipt = await finalizeProductionMaterial(wo.id);
        durableMaterialMovedAt = receipt.completionMaterialMovedAt;
        if (!durableMaterialMovedAt) {
          return { ok: false, reason: "The database did not confirm BR material finalization." };
        }
        dispatch({
          type: "UPDATE_JOB",
          jobId: wo.id,
          updates: { completionMaterialMovedAt: durableMaterialMovedAt },
        });
      } catch (err) {
        console.warn("[productionStore] atomic material finalization failed", err);
        return {
          ok: false,
          reason: "BR material could not be finalized atomically. The card remains open; retry completion.",
        };
      }
    }
    /* NO SECOND SETTLEMENT PASS HERE. Ife's branch carried an earlier version
       of this block that ran AFTER finalizeProductionMaterial; dev's ship-gate
       fix (2026-07-30) moved it ABOVE the custody move, and git merged the two
       as non-conflicting additions. Both would run: `wo` is the stale
       pre-dispatch object, so `!wo.intercoDiscardedAt` is still true and the
       RPC fires a second time — this time with BR custody already durably
       moved, so a transient failure returns ok:false on an un-erasable
       receipt. That is exactly the half-completed state the reordered block
       above exists to prevent (Codex merge gate, 2026-08-01). */
    if (wo) {
      /* Side-effect 1 — push the finished piece into the OJ jewels stock.
         Before this fix, "Mark Complete" flipped the WO status but
         the bench-produced piece never appeared in JewelsStock, so it
         couldn't be sold, photographed, or shipped. A BUILD completion
         creates a corresponding stone row (kind=jewel, entity=oj,
         status=avl-ins) via mirrorJewelUpsert. Service jobs (client's
         own piece) and Design Only (CAD file, no jewel) are excluded —
         see the jobTypeCreatesStock guard below. 2026-05-17 / 2026-06-13. */
      /* Side-effect 2 — auto-spawn a pickup-prepare WO at the
         originating counter (2026-05-26). Per work-orders-oj.md §4.10,
         work-orders-gd.md §4.10, work-orders.md §11: when a Production
         card completes, a pickup-prepare WO auto-spawns at the counter
         that owns the customer relationship — counter staff sees the
         piece is back and queues it for collection. Stock-build cards
         skip (no counter, piece enters stock directly). AA-tagged work
         routes to OJ (AA is a brand inside OJ's books). The HANDOFF
         2026-05-05 parked this as a deferred item; closing it now. */
      const completionEffects = await (async (): Promise<{ ok: boolean; reason?: string }> => {
        /* Side-effect 1 mints a sellable OJ jewels-stock row — but ONLY for
           builds that yield a physical OJ-owned piece. Service jobs work the
           customer's OWN piece, and Design Only delivers a CAD file (no jewel),
           so neither may create stock; doing so minted a phantom sellable asset
           on every repair/resize. Gated via jobTypeCreatesStock 2026-06-13. */
        if (jobTypeCreatesStock(wo.workflow) && !wo.finishedStockMintedAt) {
        try {
          const { mirrorJewelUpsert } = await import("@/data/jewels-stock");
          /* Real cost basis from the SAME kernel the Costing tab shows — not a
             grams×60 placeholder. `wo` carries every CostingCard field
             (metal/netG/ops/workflow/value/batch/setting), so the minted stock
             row's cost matches what production quoted, keeping margin honest.
             The "services" bucket captures casting+design+setting+plating+
             photo+hallmark+complexity (everything not metal/stones/labour). */
          const cost = computeFrozenProductionCost(wo);
          const servicesCost = Math.max(
            0,
            cost.totalCost - cost.metalCost - cost.stoneCost - cost.laborCost,
          );
          const marketGuess = (() => {
            if (typeof cost.clientPrice === "number" && cost.clientPrice > 0) return cost.clientPrice;
            const m = (wo.value ?? "").match(/(\d[\d,]*)/);
            return m ? Number(m[1].replace(/,/g, "")) : 0;
          })();
          /* A batch build makes N identical pieces — mint ONE sellable stock row
             PER piece, never a single row for the whole run (which lost 19 of 20
             to inventory while overvaluing the survivor at the full batch cost).
             The costing kernel returns BATCH TOTALS (metal via total netG, client
             price as the line total, per-piece labour already ×count), so every
             per-piece figure is the run total ÷ pieces. A single build keeps the
             stable `JWL-<wo>` id; a batch gets `JWL-<wo>-1…N` — both idempotent
             (re-completion upserts the same ids, never duplicates). */
          const pieces = cardPieces(wo);
          /* Per-piece net weight split in CENTIGRAMS with the same error-diffusion
             the money allocator uses, so the N minted rows sum EXACTLY to the
             batch net at the 2-decimal precision they're displayed at — never
             3×0.33 g = 0.99 g off a 1 g batch (no grams minted or lost). */
          const finalWeight = wo.recordedWeightG ?? wo.netG;
          const weightSlicesCg =
            typeof finalWeight === "number" ? splitRounded(finalWeight * 100, pieces) : null;
          /* Per-piece money split with a running remainder so the N minted rows
             reconcile to the batch total exactly (no rounding drift into
             inventory) and each row's breakdown sums to its own cost. */
          const alloc = allocateBatchStock(cost, servicesCost, marketGuess, pieces);
          const nowIso = new Date().toISOString();
          const nowDay = nowIso.slice(0, 10);
          /* Mint one sellable row, resiliently. The mirror is fire-and-forget but
             SERVER-ONLY — it keeps no optimistic-local row, so a fully-failed
             upsert leaves the piece nowhere. A batch mints N rows and the WO is
             marked complete right after (and re-Complete short-circuits), so a
             silently-swallowed failure lost the piece with no way back. Piece ids
             are stable (`JWL-<wo>-k`), so retry once for a transient blip; if it
             still fails, PARK it in the durable retry queue (survives reload,
             auto-retries) and tell the truth — never lose it quietly. */
          const mintStockRow = (rec: Parameters<typeof mirrorJewelUpsert>[0]) => new Promise<void>((resolve, reject) => {
            mirrorJewelUpsert(rec, () => {
              mirrorJewelUpsert(rec, () => {
                /* Both server tries failed. mirrorJewelUpsert keeps NO local row,
                   so without this the piece would be lost the moment the WO is
                   marked complete. Park it durably so it survives reload, then
                   tell the truth: it's saved on THIS device and will re-sync —
                   NOT that it already "shows locally" in Jewels stock (it can't
                   until the server write lands). It re-syncs on reopen or when
                   the operator clicks Complete again. */
                const parked = enqueuePendingMint(rec);
                if (parked.durable) {
                  emitToast(`Couldn't sync finished piece ${rec.id} to the server yet — it's saved on this device and will retry automatically; it'll appear in Jewels stock once you're back online (or click Complete again to retry).`, "error");
                } else {
                  /* localStorage is unavailable (private mode / full) — the piece can't be
                     written to disk, but it IS held in this tab's memory, so the retry is
                     real: flushPendingMints drains it on re-Complete / go-live. Tell the
                     truth about the ONE risk (closing/reloading the tab loses it). */
                  emitToast(`Couldn't sync finished piece ${rec.id} to the server yet — this browser can't save it to disk, so it's held in THIS TAB only. Keep the tab open; it retries automatically (or click Complete again). Closing or reloading before it syncs will lose it.`, "error");
                }
                reject(new Error(`Finished stock ${rec.id} could not be persisted`));
              }, resolve);
            }, resolve);
          });
          for (let k = 0; k < pieces; k++) {
            const pieceId = pieces > 1 ? `JWL-${wo.id}-${k + 1}` : `JWL-${wo.id}`;
            const piece = alloc[k];
            await mintStockRow({
              id: pieceId,
              cat: "Jewel",
              product: wo.product,
              metal: wo.metal ?? "—",
              size: wo.size ?? "—",
              wt: weightSlicesCg ? `${(weightSlicesCg[k] / 100).toFixed(2)} g` : "—",
              stones: wo.stones ?? null,
              cost: piece.cost,
              market: piece.market,
              status: "AVL-INS",
              loc: "ANR",
              dmdx: "",
              wo: wo.id,
              img: "",
              brand: undefined,
              createdAt: nowIso,
              updatedAt: nowIso,
              events: [],
              locationHistory: [
                {
                  loc: "ANR",
                  note: pieces > 1 ? `Finished from ${wo.id} (piece ${k + 1} of ${pieces})` : `Finished from ${wo.id}`,
                  date: nowDay,
                },
              ],
              costBreakdown: piece.breakdown,
              fromDoc: wo.id,
            });
          }
          const finishedStockMintedAt = new Date().toISOString();
          if (supabaseLive) {
            await checkpointProductionCard(wo.id, { finishedStockMintedAt });
          }
          dispatch({ type: "UPDATE_JOB", jobId: wo.id, updates: { finishedStockMintedAt } });
        } catch (err) {
          console.warn("[productionStore] mirrorJewelUpsert on complete failed", err);
          return { ok: false, reason: "Finished stock could not be persisted. Card left open; retry completion." };
        }
        } /* end jobTypeCreatesStock guard — service jobs + Design Only skip stock */

        /* Side-effect 3 — clear the reserved BR stone's production hold on
           completion. A build that mints a jewel CONSUMES the stone into it:
           it leaves loose BR stock as SET and its hold clears, so it no longer
           double-counts against the JWL- jewel just minted. A service job /
           Design Only mints NO jewel, so consuming would soft-delete the loose
           stone with nothing to replace it (unrecoverable). Instead RELEASE the
           hold so the stone returns to available — recoverable, and it avoids
           leaving it stuck on HLD-PC forever (delete/cancel is the only other
           cleanup and it's hidden once the card is complete). */
        const mints = jobTypeCreatesStock(wo.workflow);
        /* Did BR stock ACTUALLY leave here (consume succeeded)? This gates the
           intercompany sale below — the pair must never book ahead of, or
           without, the physical decrement. Tracked PER linked allocation
           (null = not required): a card can hold BOTH a single stone and a
           melee parcel, and the SI/PI books the whole transfer — one leg
           landing while the other fails must NOT post the pair (Codex,
           2026-07-24). Each flag is armed to false the moment its move is
           required, so a throw mid-consume reads as failed, never as
           not-required. */
        const materialMovedAt = durableMaterialMovedAt;
        let stoneMoved: boolean | null =
          wo.linkedStoneId && materialMovedAt ? true : null;
        let parcelMoved: boolean | null =
          wo.linkedParcelId && materialMovedAt ? true : null;
        if (wo.linkedStoneId && !materialMovedAt && !wo.submissionAtomic) {
          stoneMoved = false;
          try {
            const { consumeStoneIntoJewel, freeStoneFromCard } = await import(
              "@/lib/stoneReservation"
            );
            if (mints) stoneMoved = await consumeStoneIntoJewel(wo.linkedStoneId, wo.id);
            else stoneMoved = await freeStoneFromCard(wo.linkedStoneId, wo.id);
          } catch (err) {
            console.warn("[productionStore] stone cleanup on complete failed", err);
          }
        }
        /* A parcel draw does NOT mirror the single-stone lifecycle above. A
           stock-minting build CONSUMES the melee (carats leave the source
           parcel). A genuine SERVICE job (repair/resize/re-set/restoration/
           setting-service — real physical work on the customer's own piece)
           does NOT release it back to the source pool either — melee once
           drawn no longer matches the source parcel's own grade/spec, so
           there's no clean individual-piece return. It moves into the
           close-out/broken parcel instead (Ben, 2026-07-23) — BR still holds
           the material, just separated from the sellable pool it no longer
           belongs to. Design Only (no physical piece at all) and Casting
           Service B2B (the trade customer's own material, not BR's) are ALSO
           !mints but never physically touch BR melee — those still release
           the hold back to source, same as before. */
        if (wo.linkedParcelId && !materialMovedAt && !wo.submissionAtomic) {
          parcelMoved = false;
          try {
            const { consumeParcelForCard, freeParcelFromCard } = await import(
              "@/lib/stoneReservation"
            );
            if (mints) {
              parcelMoved = await consumeParcelForCard(wo.linkedParcelId, wo.id);
            } else if (jobTypeFamily(wo.workflow) === "service") {
              /* Already moved by the close-out gate ABOVE — one committed
                 database transaction — before this card was allowed to
                 complete. A service job's melee therefore never reaches here
                 half-moved, so there is deliberately nothing to do (and
                 nothing to retry) in this fire-and-forget block. */
              parcelMoved = true;
            } else {
              parcelMoved = await freeParcelFromCard(wo.linkedParcelId, wo.id);
            }
          } catch (err) {
            console.warn("[productionStore] parcel cleanup on complete failed", err);
          }
        }
        /* ALL required physical moves must have landed — a single leg's
           success must never book the full transfer. No linked stock at all
           → false, same as before (nothing physically moved, nothing to
           book). */
        const requiredMoves = [stoneMoved, parcelMoved].filter(
          (v): v is boolean => v !== null,
        );
        const stockMoved = requiredMoves.length > 0 && requiredMoves.every(Boolean);
        if (requiredMoves.length > 0 && !stockMoved) {
          return {
            ok: false,
            reason: "BR material could not be finalized. Any finished-stock write is retry-safe, and the card remains open; fix the hold/draw and retry.",
          };
        }
        if (stockMoved && !materialMovedAt) {
          const completionMaterialMovedAt = new Date().toISOString();
          dispatch({ type: "UPDATE_JOB", jobId: wo.id, updates: { completionMaterialMovedAt } });
        }
        /* §5b Option B — post the atelier intercompany SI/PI, AFTER the stock
           move above (awaited), so the BR→OJ sale never books ahead of — or
           without — the physical decrement. The document store is out of reach
           from the store, so a docStore-aware listener in Production commits or
           discards, keyed off what we emit here:
             • service / no-stock job (createsStock=false) → DISCARD (no transfer)
             • stock build AND stock actually moved → COMMIT the pair
             • stock build but consume no-opped (reservation changed) → do NOT
               book; the listener leaves the drafts linked, so a sale is never
               booked without a matching BR decrement.
           The historical card→document links remain after either outcome. A
           blocked commit (closed period / bad total) therefore stays linked,
           visible and recoverable, while a successful post remains auditable
           from the production record. */
        /* Already posted on an earlier attempt → never ask for it again. Without
           this, a completion that got as far as posting the pair and then failed
           downstream (the database checkpoint below refusing on a lagging gate)
           left the card open with the sale on the books; a second Complete
           re-committed the same drafts and posted the intercompany sale twice.
           Nothing else in the pipeline catches it — commitDraft does not check
           lifecycle, and the drafts stay mapped rather than removed. */
        if ((wo.intercoSiDoc || wo.intercoPiDoc) && !wo.intercoPostedAt && typeof window !== "undefined") {
          const documentResult = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
            let settled = false;
            const finish = (result: { ok: boolean; reason?: string }) => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timer);
              resolve(result);
            };
            const timer = window.setTimeout(
              () => finish({ ok: false, reason: "Timed out posting the paired SI/PI." }),
              10_000,
            );
            try {
              window.dispatchEvent(new CustomEvent("sprks:card-completed", {
                detail: {
                  cardId: wo.id,
                  createsStock: mints,
                  stockMoved,
                  intercoSiDoc: wo.intercoSiDoc ?? null,
                  intercoPiDoc: wo.intercoPiDoc ?? null,
                  acknowledge: finish,
                },
              }));
            } catch {
              finish({ ok: false, reason: "Could not request SI/PI posting." });
            }
          });
          if (!documentResult.ok) {
            return {
              ok: false,
              reason: `${documentResult.reason ?? "The paired SI/PI did not post."} Card remains open for retry.`,
            };
          }
          /* KNOWN RESIDUAL, deliberately accepted (2026-07-29, third gate
             round): the listener acknowledges once the local reducer has the
             commit, so in principle the database row can still be a draft when
             the stamp is written. A gate that first read the rows back was
             tried and was WORSE on two counts — a service job legitimately
             DISCARDS the pair rather than committing it, so the read refused
             those cards forever; and the mirror writes in a later pass, so the
             read raced it, refused without stamping, and the operator's retry
             posted the intercompany sale a SECOND time. A stuck card is
             recoverable; a duplicated sale on the books is not. The stamp
             therefore stays on the acknowledgement, which is what actually
             stops the double-post. */
          /* ONLY a real post earns the receipt. A service / no-stock job takes
             the DISCARD branch instead, and discarding only drops the drafts
             from local state — it never cancels their database rows. Stamping
             there recorded a post that never happened, the checkpoint then
             refused completion because service drafts must be cancelled, and
             the stamp suppressed the very retry that could fix it. Nothing is
             at risk of double-posting on that branch, because nothing posted.
             (The drafts staying live in the database is a separate, older gap
             in the discard path — it is now merely recoverable, not terminal.) */
          const pairWasPosted = mints && stockMoved;
          /* Durable FIRST, local second — the whole point of the stamp is that
             it survives a reload. On an atomic card the checkpoint write is the
             receipt; if it refuses we must not report success, because a retry
             would then re-post the pair against an unstamped card. */
          const intercoPostedAt = new Date().toISOString();
          if (pairWasPosted && wo.submissionAtomic) {
            try {
              await checkpointProductionCard(wo.id, { intercoPostedAt });
            } catch (err) {
              console.warn("[productionStore] could not stamp the posted SI/PI", err);
              return {
                ok: false,
                reason:
                  "The paired SI/PI posted but the receipt could not be saved. Refresh before retrying — do not complete again until the card shows the pair as posted.",
              };
            }
          }
          if (pairWasPosted) {
            dispatch({ type: "UPDATE_JOB", jobId: wo.id, updates: { intercoPostedAt } });
          }
        }
        return { ok: true };
      })();
      if (!completionEffects.ok) return completionEffects;

      /* The database owns the success boundary. Finalize under a row lock
         before emitting pickup/activity side effects, so a cancellation from
         another operator either wins first (and this returns false) or loses
         cleanly to an already-completed card. */
      if (wo.submissionAtomic) {
        try {
          await checkpointProductionCard(wo.id, {}, true);
        } catch (err) {
          console.warn("[productionStore] database completion checkpoint failed", err);
          return {
            ok: false,
            reason:
              "The database refused the final completion checkpoint. The card remains open; refresh, resolve any concurrent cancellation or missing gate, and retry.",
          };
        }
      }

      /* Customer pickup is a completion tail, not a precursor. Do it only
         after stock, BR custody, and the paired documents all succeeded, so a
         failed completion cannot create a misleading or duplicate pickup WO. */
      try {
        const orgUpper = (wo.org ?? "").toUpperCase();
        const counterEntity: "oj" | "gd" | null =
          !orgUpper || orgUpper === "NONE" ? null : entityForBrand(orgUpper);
        const isStockBuild =
          wo.clientType?.toLowerCase() === "stock" ||
          (wo.client ?? "").toLowerCase() === "stock";
        if (counterEntity && !isStockBuild) {
          const { createWorkOrder } = await import("@/data/workOrders");
          const value = (wo.value ?? "").trim();
          const qty = wo.batch && wo.batchPcs ? ` ×${wo.batchPcs}` : "";
          createWorkOrder({
            serviceType: "custom",
            entity: counterEntity,
            clientName: wo.client && wo.client !== "—" ? wo.client : undefined,
            clientItemDescription: `Pickup-prepare: ${wo.product}${qty} (from ${wo.id})`,
            quotedPriceEur: (() => {
              const m = value.match(/(\d[\d,]*)/);
              return m ? Number(m[1].replace(/,/g, "")) : undefined;
            })(),
            partnerName: counterEntity === "oj" ? "OJ counter" : "GD counter",
            notes: `Auto-spawned on Production ${wo.id} completion. Final QC + packaging, then hand to client.`,
            createdBy: "System",
          });
        }
      } catch (err) {
        console.warn("[productionStore] pickup-prepare WO spawn failed", err);
      }
      pushActivity({ actor: currentActorName, action: "completed", target: woId, targetType: "production", detail: `${wo.product} — all ops done`, entity: activityEntityForOrg(wo.org), navId: "oj-prd" });
    }
    dispatch({ type: "COMPLETE_JOB", jobId: woId });
    return { ok: true };
    } finally {
      /* Always release the per-card lock, on every return path and on a throw —
         a stuck entry would make the card permanently un-completable. The
         mid-flight freeze/removal stamps are scoped to this same window. */
      completingRef.current.delete(woId);
      stoppedRef.current.delete(woId);
      removedRef.current.delete(woId);
    }
  }, [state.workOrders, currentActorName, supabaseLive]);
  /* moveWorkOrder — drag-drop lane transition with weigh-gate enforcement (RFID v0.2).
     Rules:
     - Forward skip (DSG → QBD directly): allowed with warn, logs rework event
     - PTBC → BNH: requires the job's first bench op to be W1, but gate fires on W1 advance
     - BNH → QBD: requires a W2 WeighReading for this piece/batch owner
     - Backwards moves: allowed as rework, no gate
     Returns {ok: false} with reason when blocked. */
  const moveWorkOrder = useCallback(
    (woId: string, targetLane: string, hasWeighAtStation: (ownerId: string, stationId: string) => boolean): MoveWorkOrderResult => {
      const wo = state.workOrders.find((j) => j.id === woId);
      if (!wo) return { ok: false, reason: "Work order not found", jobId: woId };
      if (wo.status === "cancelled") return { ok: false, reason: "Card cancelled — frozen", jobId: woId };
      if (wo.lane === targetLane) return { ok: true, jobId: woId, from: wo.lane, to: targetLane };
      const from = laneIdx(wo.lane);
      const to = laneIdx(targetLane);
      if (to === -1) return { ok: false, reason: "Unknown target lane", jobId: woId };
      /* BNH → QBD requires W2 weigh reading — but only for workflows that pass
         through the bench. A no-bench card (e.g. a casting-service batch) can
         never produce a W2 reading, so it must be able to leave BNH freely
         (else it's stranded there with no way out). */
      if (hasBenchOp(wo.ops) && wo.lane === "BNH" && targetLane === "QBD") {
        const ownerId = wo.batch ? `BATCH-${wo.id}` : `PIECE-${wo.id}`;
        if (!hasWeighAtStation(ownerId, "W2")) {
          return {
            ok: false,
            reason: "W2 pre-setting weigh required before QC/Billing/Deliver",
            jobId: woId,
            requiredGate: "W2",
          };
        }
      }
      /* Forward skip — allowed but flagged */
      if (to - from > 1) {
        pushActivity({
          actor: currentActorName,
          action: "force-moved",
          target: woId,
          targetType: "production",
          detail: `Forced lane jump ${wo.lane} → ${targetLane}`,
          entity: activityEntityForOrg(wo.org),
          navId: "oj-prd",
        });
      }
      dispatch({ type: "MOVE_JOB", jobId: woId, targetLane });
      pushActivity({
        actor: currentActorName,
        action: to > from ? "advanced lane" : "rewound lane",
        target: woId,
        targetType: "production",
        detail: `${wo.lane} → ${targetLane}`,
        entity: activityEntityForOrg(wo.org),
        navId: "oj-prd",
      });
      return { ok: true, jobId: woId, from: wo.lane, to: targetLane };
    },
    [state.workOrders, currentActorName],
  );
  const resetAll = useCallback(() => {
    /* Guard: on a shared (Supabase-live) board, resetAll would soft-delete
       every card in the database for all users — catastrophic. Block it. */
    if (supabaseLive) {
      console.warn("[productionStore] resetAll blocked — cannot reset a shared board");
      return;
    }
    localStorage.removeItem(STORAGE_KEY); dispatch({ type: "RESET" });
  }, [supabaseLive]);

  /* Selectors */
  /* "Active" production selectors exclude BOTH completed and cancelled — a
     stopped card is frozen history, not live work (it must not show in lane
     queues, assignee load, or late / at-risk counts). */
  const workOrdersForLane = useCallback((lane: string) => state.workOrders.filter((j) => j.lane === lane && j.status !== "completed" && j.status !== "cancelled"), [state.workOrders]);
  const workOrdersForAssignee = useCallback((who: string) => state.workOrders.filter((j) => j.assigneeFull === who && j.status !== "completed" && j.status !== "cancelled"), [state.workOrders]);
  const lateWorkOrders = useCallback(() => state.workOrders.filter((j) => j.status !== "completed" && j.status !== "cancelled" && cardSlack(j) === "red"), [state.workOrders]);
  const atRiskWorkOrders = useCallback(() => state.workOrders.filter((j) => j.status !== "completed" && j.status !== "cancelled" && cardSlack(j) === "amber"), [state.workOrders]);
  const activeWorkOrders = useCallback(() => state.workOrders.filter((j) => j.status !== "completed" && j.status !== "cancelled"), [state.workOrders]);
  const workOrderById = useCallback((id: string) => state.workOrders.find((j) => j.id === id), [state.workOrders]);

  /* Memoised context value — without this a new object identity every render
     re-runs every consumer of useProduction() even when nothing they read
     changed (e.g. a hydrate that only touched one card, or an unrelated parent
     re-render). Deps are the real values + the (mostly stable) callbacks, so
     the identity only changes when the board data or a flag actually moves. */
  const ctx = useMemo<ProductionCtx>(() => ({
    workOrders: state.workOrders, nextSeq: state.nextSeq, sharedLive: supabaseLive, syncError, currentActorName,
    advanceOp, rewindOp, skipOp, goToOp, reassignOp, editPendingOps, updateQC, addNote,
    createWorkOrder, updateWorkOrder, deleteWorkOrder, completeWorkOrder, moveWorkOrder, resetAll,
    workOrdersForLane, workOrdersForAssignee, lateWorkOrders, atRiskWorkOrders, activeWorkOrders, workOrderById,
  }), [
    state.workOrders, state.nextSeq, supabaseLive, syncError, currentActorName,
    advanceOp, rewindOp, skipOp, goToOp, reassignOp, editPendingOps, updateQC, addNote,
    createWorkOrder, updateWorkOrder, deleteWorkOrder, completeWorkOrder, moveWorkOrder, resetAll,
    workOrdersForLane, workOrdersForAssignee, lateWorkOrders, atRiskWorkOrders, activeWorkOrders, workOrderById,
  ]);

  return <Ctx.Provider value={ctx}>{children}</Ctx.Provider>;
}

/* ─── Hook ─── */

export function useProduction(): ProductionCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useProduction must be used within ProductionProvider");
  return ctx;
}
