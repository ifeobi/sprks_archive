/* ═══ Stone event store — shared across Ledger + Partner tabs ═══
   Ben's rule (confirmed in chat): "a cost or account movement is always
   an event". So events are the superset. Some events carry a financial
   movement (purchase, cert fee, sale), others don't (status change,
   details edit, media upload).

   The backend model already exists in atlas_API as `DiamondEvent` +
   `Accounting` linked via `accountId`. This file is the mockup-side
   equivalent: a single `StoneEvent[]` stream per stone, consumed by both
   the Ledger tab (shows everything) and the Partner tab (filters to
   reimbursable financial events for settlement math).

   Categories:
   - TXN       — financial transaction (purchase, sale, fee, commission)
   - DOC       — document event (PI/SI/CO/CN/PF created or linked)
   - STATUS    — status code change (AVL → HLD → SLD etc.)
   - DETAILS   — field-level edit (color, polish, measurements)
   - MEDIA     — cert/360/photo attached
   - PARTNER   — partnership formed/edited/bought out/settled
   - INCIDENT  — broken, lost, stolen, customs hold
   - NOTE      — free-text annotation

   Blue/Red mode (Ife's `isBlue` flag in DiamondEvent):
   - Blue = official, goes to bookkeeper / accountant / tax
   - Red  = unofficial / cash-market / personal
   Per Ben §2 confirmed: blue by default, red mode toggleable. */

export type StoneEventCategory =
  | "TXN"
  | "DOC"
  | "STATUS"
  | "DETAILS"
  | "MEDIA"
  | "PARTNER"
  | "INCIDENT"
  | "NOTE"
  | "WORK";

export const CATEGORY_META: Record<
  StoneEventCategory,
  {
    label: string;
    short: string;
    color: string;
    bg: string;
    text: string;
    border: string;
  }
> = {
  TXN: {
    label: "Transaction",
    short: "TXN",
    color: "#10b981",
    bg: "bg-emerald-50",
    text: "text-emerald-700",
    border: "border-emerald-200",
  },
  DOC: {
    label: "Document",
    short: "DOC",
    color: "#3b82f6",
    bg: "bg-blue-50",
    text: "text-blue-700",
    border: "border-blue-200",
  },
  STATUS: {
    label: "Status",
    short: "STATUS",
    /* De-slop law 2026-07-08: was purple (#a855f7 + purple-50/700/200) —
       purple chrome is dead app-wide. Status-change events are informational
       category entries, not actionable alerts, so they sit quiet gray like
       DETAILS; the chip label carries the distinction. */
    color: "#6b7280",
    bg: "bg-gray-100",
    text: "text-gray-700",
    border: "border-gray-200",
  },
  DETAILS: {
    label: "Details",
    short: "DETAILS",
    color: "#6b7280",
    bg: "bg-gray-100",
    text: "text-gray-700",
    border: "border-gray-200",
  },
  MEDIA: {
    label: "Media",
    short: "MEDIA",
    color: "#f59e0b",
    bg: "bg-amber-50",
    text: "text-amber-700",
    border: "border-amber-200",
  },
  PARTNER: {
    label: "Partner",
    short: "PARTNER",
    color: "#ec4899",
    bg: "bg-pink-50",
    text: "text-pink-700",
    border: "border-pink-200",
  },
  INCIDENT: {
    label: "Incident",
    short: "INCIDENT",
    color: "#ef4444",
    bg: "bg-red-50",
    text: "text-red-700",
    border: "border-red-200",
  },
  NOTE: {
    label: "Note",
    short: "NOTE",
    color: "#64748b",
    bg: "bg-slate-50",
    text: "text-slate-700",
    border: "border-slate-200",
  },
  WORK: {
    label: "Work",
    short: "WORK",
    color: "#f59e0b",
    bg: "bg-amber-50",
    text: "text-amber-700",
    border: "border-amber-200",
  },
};

export type StoneEventAttachment = {
  name: string;
  kind: "pdf" | "img" | "360" | "cert" | "plot" | "video";
  size?: string;
};

export type StoneEvent = {
  id: string;
  stoneId: string;
  date: string;
  category: StoneEventCategory;
  title: string;
  description?: string;
  actor?: string;
  counterparty?: string;
  counterpartyInit?: string;
  /** Blue = official (bookkeeper/tax). Red = unofficial/cash/personal.
      Blue-only is the default Ledger filter. */
  isBlue: boolean;

  /** Present when money moved. Ben's rule: every cost/account movement
      is an event, so the financial fields live on the event itself. */
  financial?: {
    amountUsd: number;
    direction: "in" | "out";
    reimbursable: boolean;
    paidBy?: string;
    paidByInit?: string;
    /* Partner-cost metadata (2026-07-07) — mirrors StoneEventFinancial in
       src/lib/supabase/stoneEventsRepo.ts (rides the financial jsonb, no
       migration). Set by the Partner tab's "+ Add cost". */
    costType?: string;
    paidByPartnerId?: string;
  };

  /** Present when the event is linked to a document (cart/invoice/memo). */
  document?: {
    docId: string;
    docType: string;
  };

  /** Present for STATUS category. */
  statusChange?: {
    from: string;
    to: string;
    reason?: string;
  };

  /** Present for DETAILS category. */
  detailsChange?: {
    fields: Array<{ field: string; from: string; to: string }>;
  };

  attachments?: StoneEventAttachment[];

  /** Derived-for-display only: this row is projected from the stone record or
      a work order and has NO row in `stone_events`. Lock / reverse write by
      legacy id, so on a synthetic row they match zero rows — a silent no-op
      before the repo started asserting rows-affected, a false failure toast
      after. The affordances are disabled instead (2026-07-25). */
  synthetic?: boolean;

  /** Present for WORK category. */
  workOrder?: {
    workOrderId: string;
    /* WorkServiceType full union — production services plus retail services
       (resize/repair/clean/engrave/appraise/restring/custom) added in the
       2026-04-19 refactor. Kept in sync with workOrders.ts. */
    serviceType:
      | "polishing"
      | "lab"
      | "treatment"
      | "inscription"
      | "boiling"
      | "study"
      | "resize"
      | "repair"
      | "clean"
      | "engrave"
      | "appraise"
      | "restring"
      | "custom";
    serviceLabel: string;
    subEvent: "start" | "progress" | "return" | "complete" | "cancelled";
    partnerName: string;
    weightBeforeCt?: number;
    weightAfterCt?: number;
    weightDeltaCt?: number;
    tripId?: string;
  };

  /** Reconciliation state — matches Ife's `Accounting.locked` flag.
      Locked rows are confirmed against bank statement / accounting
      export and can't be edited without unlocking. */
  locked?: boolean;
  lockedRef?: string;

  /** Reversal model — `referencedEventId` in Ife's schema. */
  reversed?: boolean;
  reversedBy?: string;
  reverses?: string;
};

export type StoneLike = {
  id: string;
  own: string;
  total?: number;
  ts?: number | null;
  purch?: { date?: string; from?: string; doc?: string; rapAtBuy?: number };
  shape?: string;
  ct?: number;
  sc?: string;
  media?: Array<{ t: string; l: string }>;
  lab?: string;
  /* ─── Lab-grown extensions ─── */
  synthetic?: boolean;
  growthMethod?: "HPHT" | "CVD";
  pricingModel?: "rap" | "ppc" | "fixed";
  src?: "OWN" | "VRT";
  ftcDisclosed?: boolean;
  dmdxId?: string;
  dmdxUnderlyingSource?: string;
  dmdxLowestUsdPerCt?: number;
  dmdxSyncedAt?: string;
  hartensteinPublished?: boolean;
  hartensteinPriceEur?: number;
  hartensteinFxLockedRate?: number;
  hartensteinFxLockedAt?: string;
  hartensteinShopifyProductId?: string;
  gdAllocated?: boolean;
  gdAllocationDate?: string;
  gdAllocationExpiresAt?: string;
  gdPriceEur?: number;
};

/* ─── Derived base events — honest, from the stone's OWN recorded data ───

   Until 2026-07-02 this file exported `mockStoneEvents`, a demo generator
   that fabricated a full lifecycle for EVERY stone — fake bank references,
   fake lab/shipping fees, a fake off-the-books cash payment attributed to a
   real employee, and (for sold stones) a fake sale to a real contact at
   cost×1.208. Those rows rendered inside the REAL Ledger / Chain-of-Custody
   next to genuinely persisted events, and flowed into the financial summary
   totals — fabricated data on a money surface. Removed wholesale.

   What remains derives ONLY from fields actually recorded on the stone:
   its purchase (date / supplier / document / cost) becomes one TXN event —
   or, for a consignment-in stone, one DOC receipt event. Nothing else is
   invented. Everything beyond intake lives in the persisted `stone_events`
   table (see useStoneEvents below). */

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function derivedStoneEvents(stone: StoneLike): StoneEvent[] {
  const pu = stone.purch;
  if (!pu || (!pu.date && !pu.from && !pu.doc)) return [];
  const supplier = pu.from?.trim() || "";
  const cost = stone.total || 0;

  if (stone.own === "EX") {
    /* Consignment-in: we hold it, we don't own it — a receipt, not a buy. */
    return [
      {
        id: "e-derived-intake",
        synthetic: true,
        stoneId: stone.id,
        date: pu.date || "—",
        category: "DOC",
        title: "Received on consignment",
        description: supplier ? `Memo from ${supplier}` : "Consignment intake",
        actor: "Stock record",
        counterparty: supplier || undefined,
        counterpartyInit: supplier ? initialsOf(supplier) : undefined,
        isBlue: true,
        document: pu.doc ? { docId: pu.doc, docType: "Consignment In" } : undefined,
      },
    ];
  }

  return [
    {
      id: "e-derived-purchase",
      synthetic: true,
      stoneId: stone.id,
      date: pu.date || "—",
      category: "TXN",
      title: "Purchase",
      description: supplier ? `Initial acquisition · ${supplier}` : "Initial acquisition",
      actor: "Stock record",
      counterparty: supplier || undefined,
      counterpartyInit: supplier ? initialsOf(supplier) : undefined,
      isBlue: true,
      financial:
        cost > 0
          ? {
              amountUsd: cost,
              direction: "out",
              reimbursable: true,
              paidBy: "SampleTradingCo BV",
              paidByInit: "BR",
            }
          : undefined,
      document: pu.doc ? { docId: pu.doc, docType: "Purchase Invoice" } : undefined,
    },
  ];
}

/* ─── Balance computation helpers ─── */

/** Does this event's money count towards the ledger's totals?

    BOTH halves of a reversal pair drop out — the reversed ORIGINAL (flagged
    `reversed`) and the COUNTER-ENTRY that reverses it (`reverses` set). Until
    2026-07-26 only the original was skipped, so the counter-entry — which
    carries the SAME amount in the OPPOSITE direction (LedgerTab's
    `reversalFinancial`) — was summed on its own: reversing a +$100 IN moved
    the net from +100 to −100, a $200 swing on what must be a $0 no-op. It also
    inflated the gross in/out totals with money that never moved.

    This is the same rule the Metals ledger strip already applies
    (`t.reversesId || isReversed(t.id, allTxns)` in Metals.tsx) and what the
    write-path handoff states the flag is for: "a reversal entry with no
    reversed original inflates the ledger's in/out totals" — i.e. a PROPER
    reversal must inflate nothing.

    Deliberately unconditional on the pair being visible together: the caller
    filters by category and book before summing, so keying the skip on finding
    the original in the same array would resurrect the lone counter-entry (and
    its −$100) the moment a filter hid its original. */
export function countsInLedgerTotals(
  event: StoneEvent,
): event is StoneEvent & { financial: NonNullable<StoneEvent["financial"]> } {
  return !!event.financial && !event.reversed && !event.reverses;
}

/** Mode A — Signed running balance.
    Each financial event adjusts a single running number. Negative = money
    still out (cost recovery phase). Positive = realized profit. */
export function computeSignedBalances(events: StoneEvent[]): Array<{ event: StoneEvent; balance: number }> {
  let running = 0;
  return events.map((event) => {
    if (countsInLedgerTotals(event)) {
      running +=
        event.financial.direction === "in"
          ? event.financial.amountUsd
          : -event.financial.amountUsd;
    }
    return { event, balance: running };
  });
}

/** Mode B — Cumulative costs + revenue, tracked separately. Each row
    shows costs-to-date and revenue-to-date as independent counters.
    Realized profit = revenue-to-date − costs-to-date (shown in footer). */
export function computeCumulativeBalances(
  events: StoneEvent[],
): Array<{ event: StoneEvent; costsToDate: number; revenueToDate: number }> {
  let costs = 0;
  let revenue = 0;
  return events.map((event) => {
    if (countsInLedgerTotals(event)) {
      if (event.financial.direction === "out") costs += event.financial.amountUsd;
      else revenue += event.financial.amountUsd;
    }
    return { event, costsToDate: costs, revenueToDate: revenue };
  });
}

/* ─── Summary helpers (shared by Ledger + Partner tabs) ─── */

export function summarizeFinancials(events: StoneEvent[]): {
  totalInUsd: number;
  totalOutUsd: number;
  netUsd: number;
  reimbursableByInit: Record<string, number>;
} {
  let totalIn = 0;
  let totalOut = 0;
  const reimb: Record<string, number> = {};

  for (const e of events) {
    if (!countsInLedgerTotals(e)) continue;
    if (e.financial.direction === "in") {
      totalIn += e.financial.amountUsd;
    } else {
      totalOut += e.financial.amountUsd;
      if (e.financial.reimbursable && e.financial.paidByInit) {
        reimb[e.financial.paidByInit] =
          (reimb[e.financial.paidByInit] ?? 0) + e.financial.amountUsd;
      }
    }
  }

  return {
    totalInUsd: totalIn,
    totalOutUsd: totalOut,
    netUsd: totalIn - totalOut,
    reimbursableByInit: reimb,
  };
}

/* ─── Work-order → ledger event generator ─── */

/** Turn a WorkOrder into ledger events (start + return + complete as they
    happen). Called by the Ledger tab to merge live WOs into the event
    stream. Events carry cost (reimbursable TXN if non-zero) + status +
    weight delta info.

    Import the type here lazily to avoid circular deps with data/workOrders. */
import type { WorkOrder } from "@/data/workOrders";
import { formatCarat, formatNumber } from "@/lib/format";

export function workOrderToEvents(wo: WorkOrder, stoneId: string): StoneEvent[] {
  const events: StoneEvent[] = [];
  const actor = wo.createdBy;
  const counterparty = wo.partnerName;
  const counterpartyInit = counterparty
    .split(/[\s·—]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .filter(Boolean)
    .join("");

  /* Start event — always written */
  events.push({
    id: `wo-${wo.id}-start`,
    synthetic: true,
    stoneId,
    date: new Date(wo.createdAt).toLocaleDateString("en-GB").replace(/\//g, "."),
    category: "WORK",
    title: `Work started · ${wo.serviceType}`,
    description: `${wo.partnerName} · ${wo.instructions || "no instructions"}`,
    actor,
    counterparty,
    counterpartyInit,
    isBlue: true,
    workOrder: {
      workOrderId: wo.id,
      serviceType: wo.serviceType,
      serviceLabel: wo.serviceType,
      subEvent: "start",
      partnerName: wo.partnerName,
      weightBeforeCt: wo.weightBeforeCt,
      tripId: wo.rfidTripId,
    },
    document: { docId: wo.id, docType: "Work Order" },
  });

  /* Return event — only if actually returned */
  if (wo.actualReturnAt) {
    const weightDelta =
      wo.weightBeforeCt !== undefined && wo.weightAfterCt !== undefined
        ? wo.weightAfterCt - wo.weightBeforeCt
        : undefined;
    events.push({
      id: `wo-${wo.id}-return`,
      synthetic: true,
      stoneId,
      date: new Date(wo.actualReturnAt).toLocaleDateString("en-GB").replace(/\//g, "."),
      category: "WORK",
      title: `Returned from ${wo.partnerName}`,
      description:
        weightDelta !== undefined
          ? `Before: ${wo.weightBeforeCt != null ? formatCarat(wo.weightBeforeCt, { unit: false, decimals: 2 }) : "—"}ct · After: ${wo.weightAfterCt != null ? formatCarat(wo.weightAfterCt, { unit: false, decimals: 2 }) : "—"}ct · Δ ${formatCarat(weightDelta, { unit: false, decimals: 2 })}ct`
          : `QC ${wo.qcPassed ? "passed" : "pending review"}${wo.qcNotes ? " · " + wo.qcNotes : ""}`,
      actor: wo.qcBy || actor,
      counterparty,
      counterpartyInit,
      isBlue: true,
      workOrder: {
        workOrderId: wo.id,
        serviceType: wo.serviceType,
        serviceLabel: wo.serviceType,
        subEvent: "return",
        partnerName: wo.partnerName,
        weightBeforeCt: wo.weightBeforeCt,
        weightAfterCt: wo.weightAfterCt,
        weightDeltaCt: weightDelta,
        tripId: wo.rfidTripId,
      },
    });
  }

  /* Completion + cost event — written only when work is fully complete
     AND a cost has been determined (actual or estimate as placeholder) */
  if (wo.status === "completed" && (wo.costActualUsd ?? wo.costEstimateUsd) > 0) {
    const cost = wo.costActualUsd ?? wo.costEstimateUsd;
    events.push({
      id: `wo-${wo.id}-complete`,
      synthetic: true,
      stoneId,
      date: new Date(wo.completedAt ?? wo.actualReturnAt ?? wo.createdAt)
        .toLocaleDateString("en-GB")
        .replace(/\//g, "."),
      category: "WORK",
      title: `Work completed · ${wo.serviceType}`,
      description: `Cost ${wo.costActualUsd ? "billed" : "estimated"}: $${formatNumber(cost)}`,
      actor,
      counterparty,
      counterpartyInit,
      isBlue: true,
      financial: {
        amountUsd: cost,
        direction: "out",
        reimbursable: true,
      },
      workOrder: {
        workOrderId: wo.id,
        serviceType: wo.serviceType,
        serviceLabel: wo.serviceType,
        subEvent: "complete",
        partnerName: wo.partnerName,
        weightBeforeCt: wo.weightBeforeCt,
        weightAfterCt: wo.weightAfterCt,
      },
    });
  }

  /* Cancellation */
  if (wo.status === "cancelled") {
    events.push({
      id: `wo-${wo.id}-cancelled`,
      synthetic: true,
      stoneId,
      date: new Date(wo.createdAt).toLocaleDateString("en-GB").replace(/\//g, "."),
      category: "WORK",
      title: `Work cancelled · ${wo.serviceType}`,
      description: wo.notes || "No notes",
      actor,
      isBlue: true,
      workOrder: {
        workOrderId: wo.id,
        serviceType: wo.serviceType,
        serviceLabel: wo.serviceType,
        subEvent: "cancelled",
        partnerName: wo.partnerName,
      },
    });
  }

  return events;
}

/* NOTE (2026-07-03 ship gate): the useStoneEvents hook that lived here was
   dead on arrival — its header claimed the CoC + Partner tabs consumed it,
   but Singles wired its own inline hydrate/subscribe (with the width-aware
   date parse) and nothing ever imported the hook. Deleted rather than kept:
   it still carried the 2-digit-only date parse and lacked the intake-dedupe
   rule, so any future consumer trusting the comment would have reintroduced
   both bugs. If a second consumer ever needs the stream, extract Singles'
   inline version — it is the behavior the audit approved. */
