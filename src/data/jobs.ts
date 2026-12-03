/* ═══ Jobs — parent envelope (Apr 19 locked spine decision) ═══════════
   A Job owns a customer order's Tickets + Movements + WorkOrders +
   Documents as peers. It's a CONTAINER, not a stage — not visible in
   kanban columns, not a state machine of its own.

   Lifecycle:
   - Auto-created when the first object links to a client/conversation
     that doesn't already have a Job. (Silent — no user prompt.)
   - Lives until every inside object terminates (all Movements delivered
     + all SIs paid, or all Tickets marked lost/dormant).

   Membership — IDs only. The actual records live in their own stores:
   - ticketIds[]    → DeskStore Ticket records (legacy field still typed as
                      `Deal` — rename in flight; Desk commercial threads)
   - leadIds[]      → LeadStore Lead records (stage-0 movements)
   - draftDocIds[]  → draftDocumentStore Draft records (PI/PS/SI/...)
   - committedDocIds[] → documentsData committed entries
   - workOrderIds[] → productionStore (Jewels WOs) / workOrderStore (Carats
                      WOs) records — two stores, one concept per the WO
                      per-entity-flavours rule

   Money: the Job never stores accounting entries. The Money tab of the
   Job drawer derives payment status by following back-links from journal
   entries (BR.Bank / OJ.Bank / SampleRetailCo) to the documents in this Job.
   Per the Apr 19 "no Goods/Money split" decision — accounting lives in
   its own section, Jobs pull a summary view.

   This file is mock data. The live version will come from the API. */

export type JobStatus =
  | "active"         // at least one open Ticket/Lead/Draft
  | "in-flight"      // goods moving (Drafts committed, shipment pending)
  | "complete"       // all outbound shipped + paid, all inbound in stock
  | "lost"           // primary Ticket marked lost/dormant
  | "internal";      // internal operational Job (stock→WO with no client)

export type JobEntity = "br" | "oj" | "gd";

export type Job = {
  id: string;                        // "JOB-114"
  name: string;                      // "Volkov 3.01 D VVS1 request"
  clientName: string;                // primary counterparty (display)
  clientId?: number;
  entity: JobEntity;                 // primary entity; Jobs can span but one is "home"
  /* Membership — IDs that link back into the contributing stores.
     Single canonical list as of 2026-04-24 — the legacy `ticketIds` +
     `leadIds` aliases were retired once consumers all moved to
     `inquiryIds`. Each entry is a real ID from one of the source
     stores: D-xxxx (v1 ticket / Deal store) or LE26-xxxx (lead store
     for captured-stage Inquiries). */
  inquiryIds: string[];
  draftDocIds: string[];
  committedDocIds: string[];
  workOrderIds: string[];
  /* Lifecycle */
  status: JobStatus;
  openedAt: string;                  // ISO
  closedAt?: string;                 // ISO (only when status=complete/lost)
  /* Money summary — derived at read time in production; mocked here. */
  currency: "EUR" | "USD" | "GBP" | "AED";
  inboundValue: number;              // committed inbound docs (what we owe / owed for)
  outboundValue: number;             // committed outbound docs (what client owes / paid)
  paidIn: number;                    // of outboundValue, already received
  paidOut: number;                   // of inboundValue, already settled
  /* Optional */
  description?: string;
  note?: string;
};

/* ─── Status tone (matches UI_STANDARDS.md §Status) ─── */

import type { StatusTone } from "@/ui/tokens";

export function jobStatusTone(s: JobStatus): StatusTone {
  if (s === "active") return "emerald";
  if (s === "in-flight") return "amber";
  if (s === "internal") return "gray";
  if (s === "complete") return "gray";
  if (s === "lost") return "red";
  return "gray";
}

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  active: "Active",
  "in-flight": "In flight",
  complete: "Complete",
  lost: "Lost",
  internal: "Internal",
};

/* ─── Derived helpers ─── */

export function jobMargin(j: Job): number {
  return j.outboundValue - j.inboundValue;
}

export function jobMarginPct(j: Job): number | null {
  if (j.inboundValue === 0) return null;
  return (jobMargin(j) / j.inboundValue) * 100;
}

export function jobBalance(j: Job): { receivable: number; payable: number } {
  return {
    receivable: Math.max(0, j.outboundValue - j.paidIn),
    payable: Math.max(0, j.inboundValue - j.paidOut),
  };
}

export function jobObjectCount(j: Job): number {
  return (
    j.inquiryIds.length +
    j.draftDocIds.length +
    j.committedDocIds.length +
    j.workOrderIds.length
  );
}

/** Return the canonical Inquiry id list for a Job. Trivial passthrough
    today; kept as a function so future Job-shape changes don't ripple
    out into call sites. */
export function jobInquiryIds(j: Job): string[] {
  return j.inquiryIds;
}

/* ─── Seed data ─── */

/* References below point to real IDs used elsewhere:
   - Tickets: D-xxxx from src/data/tickets.ts
   - Leads:   LE26-xxxx from src/data/leads seed
   - Docs:    PI/PS/CI/SI/PF/CO/SN/IT numbers from src/data/documents.ts
   - WOs:     W026-xxx / CWR26-xxx from the draftDocumentStore seeds
   Keep this list small — the real data will be auto-assembled from
   backend. Here we hand-curate a few jobs that read as real scenarios. */

export const jobsData: Job[] = [
  {
    id: "JOB-101",
    name: "Volkov Q1 replenishment",
    clientName: "Volkov Diamonds",
    clientId: 2,
    entity: "br",
    /* All three IDs are Inquiries under the rename. D-2041 lives in
       the v1 ticket seed (active stage); LE26-0001/LE26-0002 still
       live in the lead store (Captured stage) until the data-layer
       rename lands. */
    inquiryIds: ["D-2041", "LE26-0001", "LE26-0002"],
    /* No active drafts on this Job right now — the last paper trail
       is the CO26-041 memo that Volkov has been sitting on for 14
       days. The next step is either a payment + conversion to SI, or
       a recall. Work order WO26-145 is prep on a companion stone
       (BR-2910, 3.01ct recut) she might take if the pricing lands. */
    draftDocIds: [],
    committedDocIds: ["CO26-041"],
    workOrderIds: ["WO26-145"],
    status: "active",
    openedAt: "2026-04-15T09:00:00Z",
    currency: "USD",
    inboundValue: 0,
    outboundValue: 48_200,
    paidIn: 12_400,
    paidOut: 0,
    description:
      "Tatiana Volkov's Q1 restock for her Moscow shop. She asked for a 3,01 ct D VVS1 and a 1,52 ct F VVS2 (both open Leads). A separate 2,51 ct Oval D VVS2 is under pricing (D-2041). She's currently holding a 3,10 ct Oval E VVS1 on consignment (CO26-041, 14 days overdue).",
    note: "Trusted multi-year client via Alexandra Schmaroek. Slow on memo returns — follow up via Alexandra if the 14d overdue creeps further.",
  },
  {
    id: "JOB-104",
    name: "Goldberg matched-pair earrings",
    clientName: "Goldberg Jewelers",
    clientId: 4,
    entity: "br",
    inquiryIds: ["D-2061", "D-2052"],
    /* SI-DR-002 is the active draft for the matched pair (two 1,00 ct
       rounds still being sourced). SI26-087 is the committed sale for
       the companion 1,50 ct solitaire — already paid $9,200 via SEPA
       on Apr 11, packing now, FedEx pickup tomorrow. */
    draftDocIds: ["SI-DR-002"],
    committedDocIds: ["SI26-087"],
    workOrderIds: [],
    status: "in-flight",
    openedAt: "2026-04-10T14:30:00Z",
    currency: "USD",
    inboundValue: 0,
    outboundValue: 27_840,
    paidIn: 9_200,
    paidOut: 0,
    description:
      "David Goldberg (NYC) ordered a matched pair of 1,00 ct E VVS1 rounds + a 1,50 ct G VS2 solitaire. Two Tickets: D-2061 for the pair (still sourcing the match), D-2052 for the solitaire (SI26-087 paid, shipping tomorrow).",
  },
  {
    id: "JOB-112",
    name: "Mumbai 5.03 K SI2 spec buy",
    clientName: "Mumbai Gems Ltd",
    clientId: 77,
    entity: "br",
    inquiryIds: ["LE26-0003"],
    draftDocIds: ["CI26-004"],
    committedDocIds: [],
    workOrderIds: [],
    status: "active",
    openedAt: "2026-04-17T11:00:00Z",
    currency: "USD",
    inboundValue: 10_060,
    outboundValue: 0,
    paidIn: 0,
    paidOut: 0,
    description:
      "HRD-certed pear from Mumbai, consign-in pending. No client side yet — speculative inventory.",
  },
  {
    id: "JOB-118",
    name: "Internal — stock recut batch Q2",
    clientName: "Internal · Polisher",
    entity: "br",
    inquiryIds: [],
    draftDocIds: [],
    committedDocIds: [],
    /* CWR26-012 is the recut on the pear. WO26-145 moved to the
       Volkov Job (JOB-101) because the companion stone being polished
       is earmarked for her Q1 request. This Job now has only the
       standalone recut. */
    workOrderIds: ["CWR26-012"],
    status: "internal",
    openedAt: "2026-04-14T08:00:00Z",
    currency: "EUR",
    inboundValue: 0,
    outboundValue: 0,
    paidIn: 0,
    paidOut: 150,
    description:
      "Speculative recut on a 2,41 ct pear — no client on the hook yet. Initiated by Ben after the stone came back from a failed sale attempt. Target: lift from SI2 to VS2 with ~0,20 ct loss.",
  },
  {
    id: "JOB-122",
    name: "Alexandra pear — Kyiv",
    clientName: "Alexandra S.",
    clientId: 91,
    entity: "br",
    inquiryIds: ["D-2053"],
    draftDocIds: [],
    committedDocIds: ["SI26-081"],
    workOrderIds: [],
    status: "in-flight",
    openedAt: "2026-04-08T12:00:00Z",
    currency: "USD",
    inboundValue: 0,
    outboundValue: 11_200,
    paidIn: 11_200,
    paidOut: 0,
    description:
      "3.01ct Pear D SI2+ sold from stock. Pro Forma paid, shipping via Malca to Kyiv.",
  },
  {
    id: "JOB-127",
    name: "Beate custom signet",
    clientName: "Beate Kalisch",
    clientId: 33,
    entity: "oj",
    inquiryIds: ["D-2063"],
    draftDocIds: ["VR26-003"],
    committedDocIds: [],
    workOrderIds: ["WO-SIGNET-01"],
    status: "active",
    openedAt: "2026-04-12T10:00:00Z",
    currency: "EUR",
    inboundValue: 0,
    outboundValue: 2_200,
    paidIn: 1_100,
    paidOut: 0,
    description:
      "Custom gold signet ring with monogram engraving. In production — engraving stage.",
  },
];

/* ─── Reverse lookup helpers ─── */

/* Indexes — built lazily on first lookup, rebuilt when jobsData mutates.
   Each resolver was O(n) over jobsData + O(k) over the matching array per
   call; with ~50 pipeline cards that meant thousands of array scans per
   render. Maps turn each lookup into O(1) amortised. The real API will
   need explicit invalidation when jobs mutate server-side. */
let _jobByInquiryId: Map<string, Job> | null = null;
let _jobByDocId: Map<string, Job> | null = null;
let _jobByWoId: Map<string, Job> | null = null;
let _jobById: Map<string, Job> | null = null;

function ensureIndexes(): void {
  if (_jobByInquiryId) return;
  const iq = new Map<string, Job>();
  const d = new Map<string, Job>();
  const w = new Map<string, Job>();
  const j = new Map<string, Job>();
  for (const job of jobsData) {
    j.set(job.id, job);
    for (const id of job.inquiryIds) iq.set(id, job);
    for (const id of job.draftDocIds) d.set(id, job);
    for (const id of job.committedDocIds) d.set(id, job);
    for (const id of job.workOrderIds) w.set(id, job);
  }
  _jobByInquiryId = iq;
  _jobByDocId = d;
  _jobByWoId = w;
  _jobById = j;
}

/** Invalidate the lookup indexes. Call after mutating jobsData (add /
    remove / reassign memberships) — mock seed data doesn't mutate, but
    the real API layer will. */
export function invalidateJobIndexes(): void {
  _jobByInquiryId = null;
  _jobByDocId = null;
  _jobByWoId = null;
  _jobById = null;
}

/** Return the Job that contains the given Inquiry id, or undefined.
    Canonical resolver under the Inquiry+Ticket rename. */
export function jobForInquiry(inquiryId: string): Job | undefined {
  ensureIndexes();
  return _jobByInquiryId!.get(inquiryId);
}

/** Return the Job that contains the given doc number (draft OR committed). */
export function jobForDoc(docNo: string): Job | undefined {
  ensureIndexes();
  return _jobByDocId!.get(docNo);
}

/** Return the Job that contains the given WorkOrder id. */
export function jobForWorkOrder(woId: string): Job | undefined {
  ensureIndexes();
  return _jobByWoId!.get(woId);
}

/** Return the Job matching a source id across any object kind. */
export function jobForAny(id: string): Job | undefined {
  return (
    jobForInquiry(id) ||
    jobForDoc(id) ||
    jobForWorkOrder(id)
  );
}

/** Return Job by its own id. */
export function getJob(jobId: string): Job | undefined {
  ensureIndexes();
  return _jobById!.get(jobId);
}

/* ─── Accent palette — stable colour per Job ───
   Used by Movement cards, chips, and any visual-grouping surface that
   needs to tell "same Job" at a glance. Hashed from the Job id so it's
   deterministic across reloads. Palette is muted-bright: legible on the
   white card body, not loud enough to fight the status stripe. */

const JOB_ACCENT_PALETTE = [
  "#60a5fa", // blue-400
  "#34d399", // emerald-400
  "#a78bfa", // violet-400
  "#fbbf24", // amber-400
  "#f472b6", // pink-400
  "#22d3ee", // cyan-400
  "#fb923c", // orange-400
  "#a3e635", // lime-400
];

export function jobAccentColor(jobId: string): string {
  let h = 0;
  for (let i = 0; i < jobId.length; i++) h = (h * 31 + jobId.charCodeAt(i)) | 0;
  return JOB_ACCENT_PALETTE[Math.abs(h) % JOB_ACCENT_PALETTE.length];
}
