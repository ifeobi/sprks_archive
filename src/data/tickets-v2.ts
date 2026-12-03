/* ═══ Inquiries — multi-item, four kinds, focus-mode inquiry detail ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §3.1.

   An Inquiry is the commercial thread with one person — parent of one
   or more Tickets (the concrete sub-items inside). Previously called
   TicketV2; renamed 2026-04-23 per
   src/docs/briefs/leads-primary-rename.md.

   - Inquiry.kind in {source_stones, sell_from_client, jewel_new, jewel_repair}
   - Inquiry.items: Ticket[] (sub-items are the unit of work)
   - jewelSpec / repairSpec preserved verbatim from v1
   - linkedInquiryIds for jewel_new ↔ source_stones spawn pairs

   v1 store rows still load — see specMigration in
   src/ui/desk/inquiry/lib/specMigration.ts (planned, not yet shipped).

   NOTE (filename): the file is still `tickets-v2.ts` for import-stability
   during the Inquiry + Ticket rename. Physical rename happens in Phase 2
   (§9.5 of leads-primary-rename.md). */

import type { Ticket, FieldSource } from "@/data/inquiry-items";
import type { InquirySpec } from "@/data/inquiries";

/** AI-extracted update to a Ticket spec, awaiting user approval.
    Created when a new inbound message changes what we know about
    what the client wants. Per `inquiry-workbench-rework.md` §9.3. */
export type SpecProposal = {
  id: string;
  ticketId: string;
  fieldPath: string;        // e.g. "diamond.clarityMin", "colored.species"
  oldValue: unknown;
  newValue: unknown;
  source: FieldSource;
  confidence: number;       // 0–1
  /** Which inbound Message this update came from. */
  messageId: string;
  /** AI's assessment of whether this is a refinement (small change,
      same shopping target) or a pivot (different shopping target —
      candidate set substantially shifts). Drives the user choice in
      the Ticket-row banner: `Apply` for refinement, `Apply or split`
      for pivot. Per `inquiry-workbench-rework.md` §10. */
  driftKind: "refinement" | "pivot";
  createdAt: string;
  status: "pending" | "applied" | "dismissed" | "split";
};

/* InquiryKind = the commercial axis. Locked vocabulary 2026-05-12 —
   replaces the earlier mixed "source_stones / sell_from_client /
   jewel_new / jewel_repair" enum that conflated commercial intent with
   goods shape. Goods shape (jewelry vs repair vs stones vs walkin) now
   lives entirely on the orthogonal InquiryType field.

   Sale — we sell to a counterparty (covers ALL sales-side flows:
          stones-from-stock, sourcing, atelier production).
   Return — counterparty sends goods back (any returns flow).
   Service — recertification, repair, cleaning, restoration, resize.
   Buy-back — we buy back goods from a former customer / counterparty. */
export type InquiryKind = "Sale" | "Return" | "Service" | "Buy-back";

export const INQUIRY_KIND_LABELS: Record<InquiryKind, string> = {
  Sale: "Sale",
  Return: "Return",
  Service: "Service",
  "Buy-back": "Buy-back",
};

export const INQUIRY_KIND_DESCRIPTIONS: Record<InquiryKind, string> = {
  Sale: "We sell — direct stock, sourcing, or atelier production.",
  Return: "Counterparty sends goods back — change-of-mind, faulty, memo unsold, etc.",
  Service: "Recertification, repair, cleaning, restoration, resize.",
  "Buy-back": "We buy back goods from a former customer.",
};

export const INQUIRY_KIND_ICONS: Record<InquiryKind, string> = {
  Sale: "💎",
  Return: "↩",
  Service: "🔧",
  "Buy-back": "↪",
};

export type InquiryEntity = "br" | "oj" | "aa" | "aj" | "hd" | "au" | "rg" | "ad" | "vh" | "gd";

/* Merged stage union — locked by inquiry-deal-collapse.md §4 (2026-04-26).
   Replaces the prior v2-only `active | offered` pair with the v1 set
   that absorbed the `quoted` discrete stage into `inConvo` (pricing
   back-and-forth is conversational, not a separate state) and kept
   `agreed` as the explicit "buyer said yes" moment.

   - intake: on the kanban (rendered as "New"), no conversation yet.
     AI-extracted candidates also land here, distinguished by the
     `aiSuggested` field carrying confidence + extraction signal.
     (Captured triage stage dissolved 2026-05-17 — AI signals now
     live on the New column with an inline chip; see
     leads-primary-rename.md §4.2.)
   - inConvo: live discussion (includes price counter-offers — there's
     no separate "Quoted" stage; pricing happens in conversation).
   - agreed: buyer explicitly accepted. Lock the deal.
   - production: atelier work in flight (jewel-new / jewel-repair only).
   - ready: atelier finished, awaiting ship.
   - ship: in transit / delivered.
   - won: complete, paid.
   - lost: declined / ghosted / out of scope.
   - archived: terminal post-won/lost, hidden from active filter. */
export type InquiryStage =
  | "intake"
  | "inConvo"
  | "quoted"
  | "agreed"
  | "production"
  | "ready"
  | "ship"
  | "delivered"
  | "won"
  | "lost"
  | "archived";

export const INQUIRY_STAGES: InquiryStage[] = [
  "intake",
  "inConvo",
  "quoted",
  "agreed",
  "production",
  "ready",
  "ship",
  "delivered",
  "won",
  "lost",
  "archived",
];

/* AI-proposed stage move (Phase 3). The worker triage writes this onto
   data.stageProposal when a customer message signals agreement or that a
   price was exchanged; the SPRKS card + pinned modal render a chip the
   operator accepts (applies the move) or dismisses. NON-destructive — it
   never moves the card on its own. */
export type StageProposal = {
  from: InquiryStage;
  to: InquiryStage;
  reason: string;
  confidence: number;
  source: string;
  at: string;
};

export type InquiryStatus = "open" | "waiting" | "blocked" | "done";
export type InquiryPriority = "low" | "normal" | "high";

/* Legacy v1 → merged stage migration (per brief §4).
   - new → intake
   - quoted → quoted (first-class again — restored per the 2026-05-14 "Quoted"
     lock; the §4 absorb-into-conversation was never finished in the type
     layer, so the column was dead. This completes it.)
   - confirmed → agreed
   - captured → intake (Captured triage dissolved 2026-05-17 — AI origin
     signal now lives on Inquiry.aiSuggested, not on its own stage)
   - everything else → identity
   Used by seedDeals + by anything that reads pre-2026-04-26 persisted
   stage values until full data migration. */
export function migrateLegacyStage(s: string): InquiryStage {
  switch (s) {
    case "new":       return "intake";
    case "quoted":    return "quoted";
    case "confirmed": return "agreed";
    case "offered":   return "quoted";  // v2 legacy — an offer was sent
    case "active":    return "inConvo"; // v2 legacy
    case "captured":  return "intake";  // dissolved 2026-05-17
    case "intake":
    case "inConvo":
    case "agreed":
    case "production":
    case "ready":
    case "ship":
    case "delivered":
    case "won":
    case "lost":
    case "archived":
      return s as InquiryStage;
    default:
      return "intake";
  }
}

/* Legacy entity → merged entity normaliser. v1 used "gd"; v2 + post-
   collapse use "gd". Locked 2026-04-26 (no alias retained — every
   reader normalises on the way in). */
export function migrateLegacyEntity(e: string): InquiryEntity {
  if (e === "gd") return "gd";
  if (e === "br" || e === "oj" || e === "aa" || e === "aj" || e === "hd" || e === "gd" || e === "au" || e === "rg" || e === "ad" || e === "vh") {
    return e;
  }
  return "br";
}

/** Subset of v1 Deal kinds carried on Inquiry.type for kanban-card
    icon continuity. The `kind` field above is the canonical v2 axis;
    `type` is preserved so the existing icon mapping in
    src/ui/desk/Deals.tsx (DEAL_KIND_ICON) keeps rendering without a
    second mapping table. */
export type InquiryType = "diamond" | "jewelry" | "walkin" | "restock" | "repair" | "watch" | "general";

/** Block flag — red blocks stage advancement, amber warns. */
export type InquiryBlock = { color: "red" | "amber"; label: string };

/** Production WO summary (the small inline progress chip). */
export type InquiryWO = { s: number; t: number; step?: string; who?: string };

/** Stage transition record. */
export type StageEntry = { stage: InquiryStage; at: string; by: string };

/* The merged record. Per inquiry-deal-collapse.md §5 (locked
   2026-04-26): every v1 Deal field + every v2 Inquiry field lives
   here. Most v1-origin fields are optional so v2-native creation
   paths (createInquiry, lazy inquiry detail creation) don't need to
   provide them. */
export type Inquiry = {
  /* ── Identity ── */
  id: string;
  /** v1 Deal id (`D-NNNN` format) preserved post-collapse for
      back-compat with bookmarks, screenshots, audit logs, and
      external references. Per brief §11 Q5: kept forever. */
  legacyDealId?: string;

  /* ── Classification ── */
  kind: InquiryKind;
  /** v1 DealType — drives kanban card icon (DEAL_KIND_ICON mapping
      in Deals.tsx + InquiryHeader.tsx). Optional because v2-native
      creation paths don't always know it; falls back to "general"
      when reading. */
  type?: InquiryType;
  entity: InquiryEntity;

  /* ── Linkage ── */
  conversationId?: string;
  /** Required for kanban card render order + relationship-anchor
      lookup. v2-native creation accepts `number | string`. */
  contactId?: number | string;
  /** Snapshot — always present so the kanban card can render before
      a Contact join completes (offline read of `store.deals` doesn't
      always have access to contacts data). */
  contactName?: string;
  /** v1 Deal id → v2 Inquiry resolution (set by the inquiry detail when
      lazy-creating a v2 row for a v1 Deal). Stays for the duration of
      the migration; obsolete once the collapse fully ships. */
  dealId?: string;
  createdFromMessageId?: string;
  /** Ordered message ids this inquiry grew out of — WHOLE-conversation
      provenance (a deal usually emerges from several messages, not one).
      Additive alongside createdFromMessageId (the single birth anchor,
      kept for back-compat + the birth chip). Never fabricated: absent on
      legacy rows and manual creations; populated by create-from-message
      flows going forward. Persists for free inside the inquiry row's
      `data` jsonb — no column, no migration (ownerUserId precedent).
      inbox-ai-deal-memory decision 6. */
  sourceMessageIds?: string[];
  inboxThreadId?: string;
  /** DB-owned (needs-reply spine, 2026-07-10): latest non-deleted in/out
      message on the linked conversation is INBOUND — the client had the
      last word, we owe a reply. Pure conversation fact; consumers combine
      it with stage. Stamped by Postgres triggers on messages + inquiries;
      never written from the client (inquiryToRow deliberately omits it).
      See src/docs/briefs/needs-reply-spine.md. */
  needsReply?: boolean;
  /** DB-owned companion: max(sent_at) of inbound messages on the linked
      conversation. NULL/undefined = no inbound recorded. Drives
      oldest-unanswered-first ordering in the Needs-reply view. */
  lastInboundAt?: string;

  /* ── Lifecycle ── */
  stage: InquiryStage;
  status: InquiryStatus;
  priority: InquiryPriority;
  /** Sub-state inside the Quoted stage. Ignored unless stage="quoted".
      Drives the chip on the Quoted-lane kanban card so operators can
      scan whether the ball is in the client's court for an answer
      (`awaiting-ok`), waiting on a deposit/payment to clear
      (`awaiting-deposit`), or paid and ready to advance to Confirmed
      (`paid`). Locked 2026-05-14 — see leads-primary-rename.md §2. */
  quotedSubState?: "awaiting-ok" | "awaiting-deposit" | "paid";
  /** AI-proposed forward stage move (Phase 3), pending operator approval. */
  stageProposal?: StageProposal;
  dueAt?: string;
  reminderAt?: string;
  assignedToUserId?: string;
  /** v1 Deal `owner` field — short user id ("ben", "asma"). */
  owner?: string;
  /** v1 Deal `createdBy` — short user id of whoever created the
      Inquiry. Defaults to current user on createInquiry. */
  createdBy?: string;
  /** Stage transition log. Pushed to whenever stage changes. */
  stageHistory?: StageEntry[];
  /** Set when the Inquiry has stalled in its current stage longer
      than the stuck threshold (see SPRKS_IMPLEMENTATION_SPEC
      §daysInStage). Distinct from `block` (a hard stop). Drives the
      amber status stripe in the Pipeline. */
  stuck?: boolean;
  /** Hard / soft stop. Red blocks stage advancement; amber warns. */
  block?: InquiryBlock;

  /* ── Money + display ── */
  /** v1 `title` — the Inquiry title shown on cards / inquiry detail
      header. Optional only because v2-native creation may have
      empty title at first; the inquiry detail prompts for one. */
  title?: string;
  /** Free-text "€18.6K" or "$28K" — not a number. Format depends on
      currency. */
  value?: string;
  currency?: "EUR" | "USD" | "GBP" | "AED";
  margin?: string;

  /* ── Inbox + channel ── */
  /** Channel of the originating message ("mail", "wa", "web", …). */
  channel?: string;
  /** First-line / latest-snippet preview shown on the inbox row. */
  preview?: string;
  /** Inbox unread flag. */
  unread?: boolean;

  /* ── Cross-section linkage ── */
  documentIds?: string[];
  woId?: string;
  appointmentIds?: string[];
  opportunityId?: string;

  /* ── Carats-specific shortcuts (v1 Deal had these inline; the
       canonical truth lives on the linked stone / piece) ── */
  stone?: string;
  stoneId?: string;
  design?: string;
  dmdx?: string;
  atelier?: string;
  /** Production WO summary chip data. */
  wo?: InquiryWO;

  /* ── Notes / freeform ── */
  /** v2 single-line note (legacy v2 field). */
  note?: string;
  /** v1 multi-paragraph notes field. Kept distinct from `note` for
      back-compat — eventually merge in a follow-up commit. */
  notes?: string;

  /* ── Split / merge lineage (v1 phase 8) ── */
  splitIntoDealIds?: string[];
  splitFromDealId?: string;

  /* ── Multi-item Inquiry (v2 native) ── */
  /** The new sub-item axis. Per Inquiry detail v3 §4b/§4c — for jewel
      inquiries each stone position is a Ticket. */
  items?: Ticket[];
  /** Preserved from v1 (jewel piece-level data). */
  jewelSpec?: unknown;
  /** Preserved from v1 (repair piece-level data). */
  repairSpec?: unknown;
  /** Cross-inquiry linkage (atelier ↔ sourcing pairs). */
  linkedInquiryIds?: string[];

  /* ── AI-living spec (rework Pass 2) ── */
  /** Pending AI-extracted updates to any Ticket in this Inquiry. */
  pendingProposals?: SpecProposal[];

  /** AI-origin signal — set when the inquiry was created by the
      extraction worker rather than by a human. Replaces the dissolved
      `stage: "captured"` triage queue (2026-05-17): AI-extracted
      candidates land directly in the "New" column with this chip,
      and the operator dismisses (→ stage:"lost") or accepts (clears
      the chip) inline on the card. `confidence` is 0–1 from the
      extraction model. */
  aiSuggested?: {
    confidence: number;
    extractedAt?: string;
    messageId?: string;
  };

  /* ── Legacy single-spec field (v1 Deal.inquiry) ── */
  /** Deprecated — single spec from v1. Post-collapse, the spec lives
      on `items[0]`. Kept readable so the kanban-card summary keeps
      rendering until every consumer migrates to read items[0]. Only
      written by seedDeals + CreateInquiryDialog single-mode. */
  inquiry?: InquirySpec;

  /* ── Timestamps ── */
  createdAt: string;
  updatedAt: string;
};

export function newInquiry(
  kind: InquiryKind,
  entity: InquiryEntity,
  contactId: number | string,
  conversationId?: string,
  dealId?: string,
): Inquiry {
  const now = new Date().toISOString();
  return {
    id: `T-${now.slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    kind,
    entity,
    contactId,
    conversationId,
    dealId,
    stage: "intake",
    status: "open",
    priority: "normal",
    /* All four kinds use items[] — for jewel inquiries, each stone position
       is a Ticket (Inquiry detail v3 §4b/§4c). Piece-level data stays in
       jewelSpec / repairSpec. */
    items: [],
    createdAt: now,
    updatedAt: now,
  };
}

/* Demo seed — 3 Inquiries covering the 4 kinds + 3 Captured Inquiries
   migrated from the old Lead seeds. */
export const inquiriesSeed: Inquiry[] = [
];

/** Filter the inquiry seed by entity + commercial kind. Excludes
    terminal stages (won/lost/archived) so the per-entity Overview
    tiles surface only "still open" work. */
export function openInquiriesByKind(entity: InquiryEntity | "all", kind: InquiryKind): Inquiry[] {
  return inquiriesSeed.filter((iq) =>
    (entity === "all" || iq.entity === entity) &&
    iq.kind === kind &&
    iq.stage !== "won" &&
    iq.stage !== "lost" &&
    iq.stage !== "archived"
  );
}
