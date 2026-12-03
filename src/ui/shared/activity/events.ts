/* ═══ Activity events — shared event log for Inquiry + Contact timelines ═══
   Ported from JobWorkbench's `buildJobEvents()` and rescoped. Per the
   jobs-dissolution plan (2026-04-24):
     - Job as a user-facing entity goes away.
     - The deal lifecycle (conversation → stages → docs → WO → delivery
       → after-sale) lives on the Inquiry detail Activity tab.
     - The relationship lifecycle (first touch → all Inquiries → LTV)
       lives on the Contact card Activity tab.
     - Both read from the same event log; the builders differ only in
       scope (one Inquiry vs. all Inquiries for a Contact).

   `src/data/jobs.ts` survives as internal data plumbing — the Job
   record still indexes which drafts/docs/WOs belong to which Inquiry.
   We just never surface the word "Job" to users any more. */

import { tickets } from "@/data/tickets";
import { documentsData } from "@/data/documents";
import { workOrderStatusLabel } from "@/data/workOrders";
import { jobForInquiry, jobInquiryIds } from "@/data/jobs";
import { seedEventsForInquiry } from "@/data/activity-seeds";
import type { useLeads } from "@/logic/stores/leadStore";
import type { useDraftDocuments } from "@/logic/stores/draftDocumentStore";
import type { useWorkOrderStore } from "@/logic/stores/workOrderStore";
import { stageLabels, stageTone, type StageTone } from "@/ui/tokens";

/* ─── Event types ─── */

/* Event taxonomy — 9 phases reflecting how a real diamond/jewel deal
   unfolds. Designed 2026-04-24 after Ben pointed out the original
   timeline read like "decorated chat scrollback" — too message-heavy,
   too light on the business beats a trader actually tracks.

   Phase 1 — Capture & qualify: how the lead came in + early matching
   Phase 2 — Pricing & quote:   the negotiation beats
   Phase 3 — Commitment:        agreement + deposit
   Phase 4 — Pre-shipment:      vault → packing → paperwork
   Phase 5 — Logistics:         pickup, transit, customs, delivery
   Phase 6 — Production:        WO milestones (jewels + repair)
   Phase 7 — Closing:           final payment, margin, won/lost
   Phase 8 — After-sale:        warranty, memo recall, reviews, nudges
   Phase 9 — Internal/audit:    owner changes, notes (muted styling)

   Legacy kinds (stage, draft, committed, wo, wo-status, shipment,
   payment, message-rollup, aftersale) stay in the union — they're
   what the live event builder still emits when reading the document /
   WO stores. The new kinds are richer and used by hand-scripted
   seeds. As live data carries more metadata, we'll migrate. */
export type ActivityEventKind =
  /* Phase bookends */
  | "inquiry-opened"
  | "inquiry-closed"
  /* Phase 1 — capture */
  | "inquiry-captured"
  | "requirements-logged"
  | "match-found"
  | "cert-sent"
  | "flag-raised"
  /* Phase 2 — pricing */
  | "pricing-decision"
  | "draft-created"
  | "quote-sent"
  | "counter-received"
  | "counter-made"
  | "quote-expired"
  /* Phase 3 — commitment */
  | "stage-transition"
  | "doc-committed"
  | "payment-partial"
  | "payment-received"
  /* Phase 4 — pre-shipment */
  | "stone-pulled"
  | "paperwork-prepared"
  | "insurance-arranged"
  | "cad-shared"
  | "cad-approved"
  /* Phase 5 — logistics */
  | "shipment-created"
  | "pickup-confirmed"
  | "transit-update"
  | "customs-cleared"
  | "delivery-confirmed"
  /* Phase 6 — production */
  | "wo-opened"
  | "wo-stage"
  | "qc-passed"
  | "repair-before"
  /* Phase 7 — closing */
  | "final-payment"
  | "margin-booked"
  /* Phase 8 — aftersale */
  | "warranty-opens"
  | "warranty-clean"
  | "memo-reminder"
  | "review-requested"
  | "review-received"
  | "repeat-nudge"
  /* Phase 9 — internal / audit */
  | "owner-reassigned"
  | "note-added"
  /* Legacy kinds (still emitted by live builders) */
  | "stage"
  | "draft"
  | "committed"
  | "wo"
  | "wo-status"
  | "shipment"
  | "payment"
  | "message-rollup"
  | "aftersale"
  /* Pacing marker */
  | "gap";

/** Link target — what kind of object the row deep-links to. Most
    types navigate to a screen with a pending `NavTarget`; `external`
    opens in a new tab (carrier tracking pages, lab portals, etc.);
    `note` and `flag` render inline only and don't navigate. */
export type ActivityLink =
  | { type: "doc"; id: string }
  | { type: "wo"; id: string }
  | { type: "inquiry"; id: string }
  | { type: "thread"; id: string }
  | { type: "journal"; id: string }
  | { type: "stone"; id: string }
  | { type: "cert"; id: string }
  | { type: "tracking"; id: string; url?: string }
  | { type: "policy"; id: string }
  | { type: "note"; id: string }
  | { type: "flag"; id: string };

/** One row in the timeline.
 *  - `label` is the headline.
 *  - `detail` is the one-line subtitle visible without expanding.
 *  - `meta` is a key→value bag for the inline expansion panel. Common
 *    keys: bank, ref, tracking, partner, hsCode, weight, cost, margin,
 *    rapDiscount, hub, approvedBy, signedBy, podPhotoUrl, fxRate. */
export type ActivityEvent = {
  at: string;               // ISO date/time
  kind: ActivityEventKind;
  label: string;
  detail?: string;
  tone: StageTone;
  link?: ActivityLink;
  /** Who performed the action (Ben, Asma, AI, FedEx, system). Renders
      in the expanded detail panel. */
  author?: string;
  /** Kind-specific extras shown in the inline expansion. Free-form so
      seeds can add fields without schema churn. */
  meta?: Record<string, string>;
  /** File attachments (cert PDFs, photos, CAD renders). Click opens
      the file (URLs synthetic in seeds; live data wires real S3). */
  attachments?: { name: string; size?: string; url?: string }[];
  /** Internal/audit events render muted (smaller dot, gray text).
      Default: false. */
  audit?: boolean;
  /** The Inquiry this event belongs to. Set by both builders so the
      Contact view can group by Inquiry without re-indexing. */
  inquiryId?: string;
};

/* ─── Stores bundle ─── */
/* Builders take a stores bundle so callers pre-resolve hooks once and
   both the Inquiry builder and the Contact builder (which loops N
   Inquiries) share the same store instances. */
export type ActivityStores = {
  leads: ReturnType<typeof useLeads>;
  drafts: ReturnType<typeof useDraftDocuments>;
  workOrders: ReturnType<typeof useWorkOrderStore>;
};

/* ─── Builder: one Inquiry ─── */

/** Build the deal-lifecycle event list for a single Inquiry.
    Reads the Inquiry row + the Job envelope (internal plumbing only)
    to resolve linked drafts / committed docs / WOs. Returns events
    sorted newest-first. */
export function buildInquiryActivity(
  inquiryId: string,
  stores: ActivityStores,
): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  const t = tickets.find((x) => x.id === inquiryId);
  const lead = stores.leads.getLead(inquiryId);

  /* Opening event. Use the Inquiry's seed createdAt if the ticket
     carries one, else the lead createdAt for captured-stage seeds,
     else the Job openedAt as a last-resort anchor. */
  const job = jobForInquiry(inquiryId);
  const openedAt =
    (t as { createdAt?: string } | undefined)?.createdAt ??
    (lead as { createdAt?: string } | undefined)?.createdAt ??
    job?.openedAt ??
    new Date().toISOString();

  if (t) {
    out.push({
      at: openedAt,
      kind: "inquiry-opened",
      label: `Inquiry opened · ${t.stage ? (stageLabels[t.stage] ?? t.stage) : "—"}`,
      detail: t.title ?? t.preview ?? undefined,
      tone: stageTone(t.stage),
      inquiryId,
    });
    /* Current stage as a marker. Once we have a stageHistory field on
       tickets, we can replace this with a full transition log. */
    if (t.stage && t.stage !== "new") {
      out.push({
        at: openedAt,
        kind: "stage",
        label: `Stage · ${stageLabels[t.stage] ?? t.stage}`,
        tone: stageTone(t.stage),
        inquiryId,
      });
    }
  } else if (lead) {
    out.push({
      at: openedAt,
      kind: "inquiry-opened",
      label: `Inquiry captured · ${lead.direction === "in" ? "Inbound" : "Outbound"}`,
      detail: lead.description,
      tone: "gray",
      inquiryId,
    });
  }

  /* Draft documents linked to the Inquiry's Job envelope. During the
     migration the Job record is still the join table; once direct
     inquiry→doc indexes land on the backend, we read those instead. */
  if (job) {
    job.draftDocIds.forEach((id) => {
      const d = stores.drafts.getDraft(id);
      const at =
        (d as { createdAt?: string; dateISO?: string; date?: string } | undefined)
          ?.createdAt ??
        (d as { dateISO?: string } | undefined)?.dateISO ??
        (d as { date?: string } | undefined)?.date ??
        openedAt;
      out.push({
        at,
        kind: "draft",
        label: `Draft · ${d?.subtype ?? d?.type ?? "—"}`,
        detail: d?.items || d?.detail || undefined,
        tone: "amber",
        link: { type: "doc", id },
        inquiryId,
      });
    });

    job.committedDocIds.forEach((id) => {
      const d = documentsData.find((x) => x.doc === id);
      const at =
        (d as { dateISO?: string; date?: string } | undefined)?.dateISO ??
        (d as { date?: string } | undefined)?.date ??
        openedAt;
      /* Shipment documents (DN/RN/SS) surface as shipment events
         rather than plain "committed" so they read correctly on the
         lifecycle view. Everything else is a committed doc. */
      const isShipment = d?.subtype === "DN" || d?.subtype === "RN" || d?.subtype === "SS";
      out.push({
        at,
        kind: isShipment ? "shipment" : "committed",
        label: isShipment
          ? `Shipment · ${d?.subtype}`
          : `Committed · ${d?.subtype ?? d?.type ?? "doc"}`,
        detail: d?.items || d?.detail || undefined,
        tone: isShipment ? "blue" : "emerald",
        link: { type: "doc", id },
        inquiryId,
      });
    });

    job.workOrderIds.forEach((id) => {
      const wo = stores.workOrders.workOrders.find((w) => w.id === id);
      const at =
        (wo as { createdAt?: string } | undefined)?.createdAt ?? openedAt;
      const label = wo
        ? `Work order · ${workOrderStatusLabel(wo.status)}`
        : "Work order · —";
      const tone: StageTone = !wo
        ? "gray"
        : wo.status === "ready" || wo.status === "received"
          ? "emerald"
          : wo.status === "cancelled"
            ? "gray"
            : wo.status === "at_partner" || wo.status === "in_house"
              ? "blue"
              : "amber";
      out.push({
        at,
        kind: "wo",
        label,
        detail: wo?.clientItemDescription ?? wo?.serviceType ?? undefined,
        tone,
        link: { type: "wo", id },
        inquiryId,
      });
    });
  }

  /* Captured-stage lead outcomes (convert / reject) are still tracked
     on the lead record during migration. Emit them as stage events. */
  if (lead) {
    if (lead.status === "converted" && lead.convertedAt) {
      out.push({
        at: lead.convertedAt,
        kind: "stage",
        label: lead.convertedToDraft
          ? `Converted → draft ${lead.convertedToDraft}`
          : "Converted · graduated from Captured",
        tone: "emerald",
        inquiryId,
      });
    }
    if (lead.status === "rejected" && lead.rejectedAt) {
      out.push({
        at: lead.rejectedAt,
        kind: "inquiry-closed",
        label: "Inquiry rejected at Captured",
        tone: "gray",
        inquiryId,
      });
    }
  }

  /* Closing event when the Job closed (proxy for "the deal is done"
     until the Inquiry carries its own closedAt). */
  if (job?.closedAt) {
    out.push({
      at: job.closedAt,
      kind: "inquiry-closed",
      label: "Inquiry closed",
      tone: "gray",
      inquiryId,
    });
  }

  /* Seeded "between the paper" events — messages, stage transitions,
     payments, shipments, after-sale moments. Until the backend event
     log lands, these come from `src/data/activity-seeds.ts` so hero
     Inquiries tell a complete lifecycle story. Merged after all the
     live events so the seed author can time them around real
     docs/WOs. If an Inquiry has no seed, this is a no-op. */
  out.push(...seedEventsForInquiry(inquiryId));

  /* Sort newest-first by default — most recent activity at the top.
     The timeline component lets the user flip order via a toggle. */
  out.sort((a, b) => (a.at < b.at ? 1 : -1));
  return out;
}

/* ─── Builder: all Inquiries for a Contact ─── */

/** Resolve every Inquiry ID that belongs to a given contact by name.
    During the migration the only stable link is `Deal.from` (contact
    display name on v1 tickets) + the lead-store `counterpartyName`.
    Once contacts carry stable IDs linked to tickets, we'll read those
    instead. The fallback-by-name approach matches how the Contact
    card already filters tickets (Contacts.tsx does the same).
    Exported so the Contact-card tab can dedupe against its own list. */
export function inquiryIdsForContactName(contactName: string): string[] {
  const out = new Set<string>();
  tickets.forEach((t) => {
    if (t.from === contactName) out.add(t.id);
  });
  /* Legacy Jobs that group additional Inquiries under the same
     contactName pick up via the Job envelope (the Job record lists
     every Inquiry id even if some only live in the lead store). */
  tickets
    .filter((t) => t.from === contactName)
    .forEach((t) => {
      const j = jobForInquiry(t.id);
      if (j) jobInquiryIds(j).forEach((id) => out.add(id));
    });
  return Array.from(out);
}

/** Build the relationship-lifecycle event list for a Contact.
    Concatenates `buildInquiryActivity` across all Inquiries the
    contact owns. Each event carries `inquiryId` so the UI can group
    them when `groupByInquiry` is on. */
export function buildContactActivity(
  contactName: string,
  stores: ActivityStores,
): ActivityEvent[] {
  const ids = inquiryIdsForContactName(contactName);
  const out: ActivityEvent[] = [];
  ids.forEach((id) => {
    out.push(...buildInquiryActivity(id, stores));
  });
  out.sort((a, b) => (a.at < b.at ? 1 : -1));
  return out;
}

/* ─── Quiet-gap post-processor ─── */

/** Insert `gap` pseudo-events between any two consecutive events that
    are ≥`gapHours` apart. Makes pacing visible in the rendered list.
    Called by the timeline component after filter + sort. */
export function insertQuietGaps(
  events: ActivityEvent[],
  gapHours = 24,
): ActivityEvent[] {
  if (events.length < 2) return events;
  const gapMs = gapHours * 60 * 60 * 1000;
  const out: ActivityEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    out.push(events[i]);
    const next = events[i + 1];
    if (!next) continue;
    const dt = Math.abs(new Date(events[i].at).getTime() - new Date(next.at).getTime());
    if (dt >= gapMs) {
      const days = Math.round(dt / (24 * 60 * 60 * 1000));
      const label =
        days >= 1
          ? `${days} day${days === 1 ? "" : "s"} quiet`
          : `${Math.round(dt / (60 * 60 * 1000))} hours quiet`;
      out.push({
        at: events[i].at, // anchors the gap to the earlier event
        kind: "gap",
        label,
        tone: "gray",
        inquiryId: events[i].inquiryId,
      });
    }
  }
  return out;
}
