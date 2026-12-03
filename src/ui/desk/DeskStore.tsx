"use client";

/* ═══ DeskStore — shared mutable state for all Desk screens ═══
   Owns: deals, messages, documents, appointments, contacts, opportunities.
   Every Desk screen reads from this store and mutates via dispatch methods.

   Phase A: Initialized from /data/ files on mount. Mutations update
   in-place within the session. No persistence.
   Phase B: Backend wiring replaces this with API calls.

   Usage:
     const { deals, createDeal, messages, createMessage, ... } = useDeskStore();
*/

import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { formatMoney, readLocaleFromStorage } from "@/lib/format";
import { coalesceTrailing } from "@/lib/coalesce";
import { emitToast } from "@/ui/Toast";
import { daysUntilISO, defaultApptTz } from "@/lib/time";

/* Honest-write helper — an optimistic action that already rolled its local
   state back on a failed Supabase write used to fail SILENTLY (console only),
   so the success toast the caller showed ("Archived", "Assigned", …) stayed a
   lie until the row popped back on the next reload. This logs AND raises a
   visible error toast via the module-level bus (Toast.tsx emitToast), so the
   operator learns the move didn't stick. Kept module-level so every catch
   block reads the same one line. */
function notifyWriteReverted(action: string, err: unknown): void {
  console.error(`[DeskStore] ${action} persist failed:`, err);
  emitToast(`Couldn't ${action} — reverted. Check your connection and retry.`, "error");
}
import {
  migrateLegacyStage,
  type InquiryKind,
  type StageProposal,
} from "@/data/tickets-v2";
import type { Ticket } from "@/data/inquiry-items";
import { contactsData } from "@/data/contacts";
import { withProposalAction, type AiProposalAction } from "@/logic/desk/aiProposals";
import { defaultOwnersFromContact, legalEntityOf } from "@/data/access-control";
import { useMessagesOptional } from "@/logic/stores/messagesStore";
import { documentsData, clampDocSeqCounters, type Document, type DocSubtype, type DocEntity } from "@/data/documents";
import { appts } from "@/data/appointments";
import { opportunities as oppsData } from "@/data/opportunities";
import {
  conversationsData,
  messagesData as conversationMessagesSeed,
  attachmentsData as attachmentsSeed,
  type Conversation,
  type Message as ConversationMessage,
  type Attachment,
  type ConversationState,
  type ConversationBucket,
  type SenderStanding,
  type SenderStandingValue,
  type SubTag,
  type MessageIntent,
  type ReleaseTrust,
  type Channel,
  DEFAULT_RELEASE_TRUST,
} from "@/data/conversations";
import { usersData, type User as TeamUser, CURRENT_USER_ID, NO_OPERATOR_ID, setActiveOperatorId, effectiveOperatorId, isUserDeleted } from "@/data/users";
import { useAllActiveUsers, useAllUsers } from "@/data/usersHooks";
import { sellerLinesData, type SellerLine } from "@/data/seller-lines";
import { useAllConnections, connectionKeyBrand, type IntegrationConnection } from "@/data/integrations";
import { brandKeyFor, keyHandle, legacyThreadKey } from "@/lib/inbox/brandKey";
import {
  useLineRule,
  userAccessibleLineIds,
  userMayAccessLine,
} from "@/data/line-access";
import {
  planOutbound,
  type OutboundMessage,
  type OutboundConversation,
  type OutboundContact,
} from "@/logic/desk/outboundPlan";
import { aiAgentsData, type AIAgent } from "@/data/ai-agents";
import {
  type StorefrontOrder,
  formatOrderNote,
} from "@/data/storefront-orders";
import { resolveChannelId, SEED_CHANNELS } from "@/data/channels";
import { lineForExt, lineForDialed } from "@/data/phone-lines";
import { phoneDigits, voiceKeyHandle } from "@/logic/desk/phoneMatch";
import {
  brandToEntity as brandToLegalEntity,
  resolveStorefrontSellerLineId,
  storefrontToDealType,
  formatOrderMoney,
  sourceLabel,
} from "@/logic/api/storefrontAdapter";
import { resolveClientLanguage } from "@/logic/lang/clientLanguage";
import { resolveConversationContact } from "@/logic/desk/resolveConversationContact";
import type {
  CertLab,
  DiamondClarity,
  DiamondColor,
  DiamondShape,
  InquirySpec,
} from "@/data/inquiries";
import { newDraftOffer, normalizeLegacyOffer, type Offer } from "@/data/offers";
import {
  draftStatusReply,
  toStatusStage,
  mockStatusInquiryText,
  stageLabel,
  type StatusLang,
  type StatusStage,
} from "@/logic/ai/statusResponder";
import { evaluateFraudOnDraft } from "@/data/fraud-evaluation";
import type { AllEntityId } from "@/ui/tokens";
import { ENTITY_META, ENTITY_ORDER } from "@/ui/tokens";
import { useAuth as useSupabaseAuth } from "@/lib/supabase/auth";
import { resolveOperatorId } from "@/lib/auth/operatorMap";
import { supabaseConfigured } from "@/lib/supabase/client";
import { defaultInquiryOwner } from "@/logic/desk/defaultInquiryOwner";
import { pushActivity } from "@/data/activity-log";
import {
  fetchContactsShared,
  invalidateContactsCache,
  subscribeToContacts as subscribeToContactsRealtime,
  upsertContactByLegacyId as upsertContactToSupabase,
} from "@/lib/supabase/contactsRepo";
import {
  enqueueOutbound,
  recordUnsendableOutbound,
  cancelScheduledSend as repoCancelScheduledSend,
  rescheduleScheduledSend as repoRescheduleScheduledSend,
  sendScheduledNow as repoSendScheduledNow,
  probeTakeBackMiss,
  type TakeBackMiss,
  type OutboundChannel,
} from "@/lib/supabase/pendingMessagesRepo";
import { wakeForSend } from "@/lib/sendTime";
import { markScheduledTakenBack } from "@/lib/supabase/scheduledTakebacks";
import { markLocalSendFailure } from "@/lib/supabase/localSendFailures";
import { shouldSuppressSend } from "@/lib/messaging/liveSendOrigin";
import {
  uploadOutboundAttachments,
  type OutboundStoredAttachment,
} from "@/lib/storage/outboundAttachmentUpload";
import {
  fetchOffers as fetchOffersFromSupabase,
  upsertOffer as upsertOfferToSupabase,
  deleteOffer as deleteOfferFromSupabase,
  subscribeToOffers as subscribeToOffersRealtime,
} from "@/lib/supabase/offersRepo";
import {
  fetchConversations as fetchConversationsFromSupabase,
  fetchConversationsForContact as fetchConversationsForContactFromSupabase,
  /* message fetch/subscribe moved to messagesStore */
  subscribeToConversations as subscribeToConversationsRealtime,
  peekSelfWriteEcho,
  subscribeToLivechatArrivals as subscribeToLivechatArrivalsRealtime,
  upsertConversation as upsertConversationToSupabase,
  conversationUpsertMovesBucket,
  appendMessage as appendMessageToSupabase,
  buildScheduledVisiblePayload,
  markConversationRead as markConversationReadInSupabase,
  setConversationStarred as setConversationStarredInSupabase,
  patchConversationFields as patchConversationFieldsInSupabase,
  moveSnoozeForScheduledSend,
  effectiveCategory,
  bucketOfRow,
  stampSenderStandingAuto,
} from "@/lib/supabase/inboxRepo";
import { insertUserNotification } from "@/lib/supabase/notificationsRepo";
import {
  alertLivechatArrival,
  installLivechatNotificationPrimer,
} from "@/logic/desk/livechatAlerts";
import { requestAppNavigation } from "@/ui/chrome/navBridge";
import {
  fetchDocumentsShared as fetchDocumentsSharedFromSupabase,
  invalidateDocumentsCache,
  subscribeToDocuments as subscribeToDocumentsRealtime,
  upsertDocument as upsertDocumentToSupabase,
  softDeleteDocument as softDeleteDocumentInSupabase,
} from "@/lib/supabase/documentsRepo";
/* Appointments domain now lives in appointmentsStore (desk-store-sectioning-plan).
   DeskStore delegates to it via this bridge so existing `useDeskStore()`
   consumers keep working unchanged while they migrate to useAppointments().
   The appointmentsRepo / calendarClient / selfBookBridge / appointmentActionsRepo
   imports moved with the domain. */
import {
  getNoisePatterns,
  withNoisePattern,
  withoutNoisePattern,
} from "@/lib/inbox/noisePatterns";
import {
  upsertInquiry as upsertInquiryToSupabase,
  softDeleteInquiry as softDeleteInquiryInSupabase,
  fetchInquiriesShared as fetchInquiriesSharedFromSupabase,
  invalidateInquiriesCache,
  subscribeToInquiries as subscribeToInquiriesRealtime,
  generateInquiryNo,
} from "@/lib/supabase/inquiriesRepo";
import {
  seedDeals,
  inquiryToDeal,
  resolveContactIdByName,
} from "@/logic/desk/inquiryDealBridge";
import {
  reconcileStage,
  isStageManuallySet,
  logPipeline,
} from "@/logic/desk/inquiryStageReconciler";

/* ─── Types ─── */

/* Stage enum — Ticket lifecycle, client-care end-to-end view.
   Locked 2026-04-20. Regrouped into three visual acts on the kanban:
     Stage I · Pre-sale:   new · inConvo · quoted · confirmed
     Stage II · Fulfillment: production · ready · ship
     Terminal:              won · lost
   Legacy rows still using `new/quoted/confirmed/production/ready/ship`
   remain valid — new values (`inConvo`, `won`, `lost`) are additive.
   Visible column labels come from `stageLabels` in tokens.ts — do NOT
   assume the code name matches the UI name (`confirmed` renders as
   "Agreed", `production` + `ready` merge into "In motion", etc.). */
/* Stage union — the canonical 10-token set per
   inquiry-deal-collapse.md §4 (locked 2026-04-26). Legacy v1-only
   tokens (`new`, `quoted`, `confirmed`) were dropped in Round 5c after
   every consumer was swept and seedDeals proven to normalize via
   migrateLegacyStage(). Any string-comparison call site that still
   handles the legacy tokens is doing belt-and-suspenders work for
   localStorage records produced before the collapse — those compares
   are intentionally kept (the equality is `stage === "intake" ||
   stage === "new"`-style) so a stale persisted record still resolves
   to the right action. */
/** What a cancelled scheduled send hands back so a surface can restore the
 *  composed text + files. The queue row's metadata.visible_payload.data is the
 *  full message the worker would have posted (signed body + embedded
 *  attachments); fall back to the row's own body column when it's absent. */
export type RestoredScheduledDraft = { body: string; attachments: Attachment[] };

export function restorableScheduledDraft(row: {
  metadata: Record<string, unknown> | null;
  body: string;
}): RestoredScheduledDraft {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const payload = meta.visible_payload as Record<string, unknown> | undefined;
  const data = payload?.data as Record<string, unknown> | undefined;
  /* Read the TOP-LEVEL payload fields (the messages columns the worker inserts
     + the thread renderer reads back), NOT the nested `data` mirror: the
     payload de-bloat (buildScheduledVisiblePayload, #6) empties data.attachments
     to avoid storing the base64 twice, so restoring a cancelled photo reply MUST
     come from payload.attachments. Fall back to the data mirror, then the row's
     own body column, for older rows built before the de-bloat. */
  const body =
    (typeof payload?.body === "string" && payload.body) ||
    (typeof data?.body === "string" && data.body) ||
    row.body ||
    "";
  const topAtts = Array.isArray(payload?.attachments) ? (payload.attachments as Attachment[]) : null;
  const dataAtts = Array.isArray(data?.attachments) ? (data.attachments as Attachment[]) : null;
  const attachments = (topAtts && topAtts.length ? topAtts : dataAtts) ?? [];
  return { body, attachments };
}

export type Stage =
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

/* Canonical iteration order — only the merged tokens. Legacy tokens
   are NOT iterated by anything that uses STAGES (kanban columns etc.)
   because seedDeals translates them on the way in.
   "captured" was dropped 2026-05-17 — AI-extracted candidates now
   land in "intake" carrying Inquiry.aiSuggested for the inline chip. */
export const STAGES: Stage[] = [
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

/* Reason a ticket was moved to `lost`. Required by the Lost-reason
   picker; standard codes mirror HubSpot/Salesforce closed-lost analytics. */
export type LostReason =
  | "competitor"
  | "budget"
  | "out-of-scope"
  | "ghosted"
  | "timing"
  | "other";
export const LOST_REASONS: { id: LostReason; label: string }[] = [
  { id: "competitor",   label: "Chose competitor" },
  { id: "budget",       label: "Out of budget" },
  { id: "out-of-scope", label: "Out of scope / not a fit" },
  { id: "ghosted",      label: "Client ghosted / went cold" },
  { id: "timing",       label: "Timing — revisit later" },
  { id: "other",        label: "Other" },
];

export type DealType = "diamond" | "jewelry" | "walkin" | "restock" | "repair" | "watch" | "general";

/* Deal-side entity is one of the 3 trading legal entities only — AA
   (production) / AJ / HD don't OWN deals; they're outbound brand
   identities under OJ. The "gd" code was renamed in-place to "gd"
   by the inquiry-deal-collapse Round 5 sweep (per §11 Q2). */
export type Entity = "br" | "oj" | "gd";

export type Block = { color: "red" | "amber"; label: string };
export type WO = { s: number; t: number; step?: string; who?: string };

export type StageEntry = { stage: Stage; at: string; by: string };

export type Deal = {
  id: string;
  /** v1 Deal id preserved post-collapse for back-compat with bookmarks
      / screenshots / audit logs / external references. Per
      inquiry-deal-collapse.md §11 Q5 (locked 2026-04-26): kept forever.
      Today equals `id` because the v1 id IS the legacy Deal id; once
      Round 5 generates new T-YYYYMMDD-XXXX ids, `legacyDealId` stays
      pointing at "D-2043" so old references resolve. */
  legacyDealId?: string;
  title: string;
  entity: Entity;
  type: DealType;
  /** Commercial axis — Sale / Return / Service / Buy-back. Added
      2026-05-12 in the rename sweep so the merged Deal carries the
      same locked commercial-kind field as the v2 Inquiry. Defaults
      to "Sale" when missing on legacy seeds. */
  kind?: InquiryKind;
  stage: Stage;

  contactName: string;
  contactId?: number;

  value: string;
  currency: "EUR" | "USD" | "GBP" | "AED";
  margin?: string;

  owner: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;

  channel: string;
  preview: string;
  unread?: boolean;
  /** DB-owned (needs-reply spine, 2026-07-10): the client had the last word
      on the linked conversation — we owe a reply. Stamped by Postgres
      triggers; carried through inquiryToDeal on hydration. Combine with
      stage before showing (intake / inConvo / quoted). */
  needsReply?: boolean;
  /** max(sent_at) of inbound messages on the linked conversation —
      oldest-unanswered-first ordering in the Needs-reply view. */
  lastInboundAt?: string;

  inboxThreadId?: string;
  documentIds: string[];
  woId?: string;
  appointmentIds: string[];
  opportunityId?: string;

  stone?: string;
  stoneId?: string;
  design?: string;
  dmdx?: string;
  atelier?: string;

  block?: Block;
  /** When the block was set by a Tier-2 Fraud Rule (auto-hold or
      flag-for-review), holds the matched rule id. Drives the
      click-through from the Inquiry block banner → Settings →
      Fraud Rules → that specific rule. Undefined when block was set
      manually by an operator or by some other source. */
  fraudRuleId?: string;
  /* Set when the deal has been stalled in its current stage longer than the
     stuck threshold (see SPRKS_IMPLEMENTATION_SPEC §daysInStage). Distinct
     from `block` (which is a hard stop). Drives the amber status stripe in
     the Pipeline via dealToTone(). */
  stuck?: boolean;
  wo?: WO;
  /** AI-proposed forward stage move (Phase 3), pending operator approval.
      Mirrors data.stageProposal written by the worker triage. */
  stageProposal?: StageProposal;

  stageHistory: StageEntry[];
  notes: string;

  /* Split / merge lineage — phase 8 (brief §2 decision 14).
     `splitIntoDealIds` is set on a source Deal AFTER it's split: lists
     the child Deals that took over its workstreams. The Deals page can
     render the source differently (muted, with a "split →" badge) and
     the Pipeline can route it to a separate bucket if needed.
     `splitFromDealId` is set on the child Deals — points back to the
     parent for audit / drill-up. Both fields are optional and undefined
     on non-split Deals. */
  splitIntoDealIds?: string[];
  splitFromDealId?: string;

  /* ─── Ticket metadata (tickets-inquiries-offers brief §2 decision 2) ───
     All optional so legacy seed rows + walk-ins don't require backfill. */
  /** ISO timestamp when the ticket should be resolved. Surfaced on
      the ticket row as "⏰ due tomorrow" when within 24h, red when
      overdue. */
  dueAt?: string;
  /** Seller-assigned priority. Defaults to "normal". */
  priority?: "low" | "normal" | "high";
  /** ISO timestamp for a reminder ping. When passed + not yet acted on,
      drives a notification bell entry. Separate from `dueAt` because
      reminders often fire earlier than the due date. */
  reminderAt?: string;
  /** Back-pointer to the inbound message this ticket was spawned from.
      Set by "Create inquiry from last inbound" (phase 6). */
  createdFromMessageId?: string;
  /** Ordered message ids this inquiry grew out of — whole-conversation
      provenance alongside the single createdFromMessageId birth anchor.
      Never fabricated; creation flows stamp it going forward
      (inbox-ai-deal-memory decision 6). */
  sourceMessageIds?: string[];

  /* ─── Inquiry spec (tickets-inquiries-offers brief §2 decision 3) ───
     Typed structured spec variant. One ticket, one inquiry. Undefined
     for legacy rows until the seller or AI fills it. */
  inquiry?: InquirySpec;

  /* ─── Line items (Tickets, the sub-item meaning) ───
     The v2 Inquiry carries its line items here too; the merged Deal
     keeps the field so a Deal-side write (DeskStore upsert) round-trips
     them through `data.items[]` instead of clobbering what the
     InquiryStore wrote. Populated at create time for repair inquiries
     (so the board count sees the kind:"repair" item the moment the
     repair is logged) and by the inquiry detail for everything else.
     Preserved through `inquiryToDeal` on hydration. */
  items?: Ticket[];

  /* Legacy line-item shape — pre-rename rows stored the same line items
     under `tickets[]` (the board count still matches that shape). Kept so a
     Deal-side upsert round-trips a legacy repair's line item instead of
     serializing it away and dropping the row out of the board count.
     Preserved through `inquiryToDeal` alongside `items`. */
  tickets?: Ticket[];

  /* Reason this ticket was moved to `lost`. Required when stage==="lost";
     undefined otherwise. Populated by the Lost-reason picker on drag-drop
     or by explicit stage change. `lostNote` is optional free-text shown
     when reason==="other". */
  lostReason?: LostReason;
  lostNote?: string;
};

/** Canonical alias post inquiry-deal collapse — `Inquiry` is the new
    vocabulary for the merged record. `Deal` stays as a deprecated
    alias for Ife's leadStore + contactProfile reads (per §11 Q4) and
    for older Ben-territory code that hasn't been swept yet. */
export type Inquiry = Deal;

/** Derived ticket status from stage. Pure helper — no stored field.
    `"opened"` while the work is live; `"closed"` once the ticket reaches
    a terminal stage (shipped / won / lost). */
export function ticketStatus(stage: Stage): "opened" | "closed" {
  return stage === "ship" || stage === "won" || stage === "lost" ? "closed" : "opened";
}

/** Terminal ticket stages — no forward motion from these. Used by the
    kanban's drag-to-terminal undo toast. Named distinctly from the
    line-item `TERMINAL_STAGES` in `ticket/lib/derivedStage.ts` to avoid
    the collision on import. */
export const TERMINAL_TICKET_STAGES: Stage[] = ["ship", "won", "lost"];

/** Days until due (negative when overdue). Returns null when there's
    no due date. Used for the "⏰ due …" row badge. */
export function daysUntilDue(dueAt: string | undefined): number | null {
  if (!dueAt) return null;
  return daysUntilISO(dueAt.slice(0, 10));
}

/* ─── Message type ─── */
export type Message = {
  id: string;
  dealId?: string;
  contactName: string;
  contactId?: number;
  from: "me" | "them";
  body: string;
  channel: string;
  at: string;
  read: boolean;
};

/* ─── Appointment types (typed, not any) ───
   Workflow-anchored appointments — every appointment is a typed engagement.
   Brief: src/docs/briefs/appointments-workflow-anchored.md.
   Locked 2026-05-21. */

/** The five engagement kinds. Drives the contextual create dialog,
    detail-panel context band, and the goods/work/doc spillover on
    capture-outcome. */
export type AppointmentKind =
  | "viewing"   /* BR-centric: contact comes to see stones */
  | "fitting"   /* OJ/AA-centric: client fitting against a WO or jewel */
  | "retail"    /* GD-centric: drop-off / pickup / sale / browse */
  | "supplier"  /* BR/OJ: supplier brings stones/pieces */
  | "sales";    /* generic commercial meeting against an inquiry */

/** Sub-kind for retail visits — drives the document picker behaviour. */
export type RetailSubKind = "drop-off" | "pickup" | "sale" | "browse";

/** Lifecycle status. `pending-confirmation` covers contact self-bookings
    awaiting an operator's 1-click confirm; `scheduled` is the steady state;
    `completed` and `cancelled` are terminal. */
export type AppointmentStatus =
  | "pending-confirmation"
  | "scheduled"
  | "completed"
  | "cancelled";

/** Per-stone reaction captured on a viewing's outcome — feeds the
    "shown to" history on each stone and the contact's rolled-up
    viewings summary. */
export type ViewingStoneReaction =
  | "liked"
  | "passed"
  | "wants-more-info"
  | "bought";

export type ViewingStoneOutcome = {
  stoneId: string;
  reaction: ViewingStoneReaction | null;
  note?: string;
};

export type AppointmentOutcomeStatus =
  | "scheduled"
  | "done"
  | "no-show"
  | "cancelled"
  | "reschedule-needed";

export type AppointmentOutcome = {
  status: AppointmentOutcomeStatus;
  capturedAt?: string;
  capturedBy?: string;
  freeText?: string;
  viewingStones?: ViewingStoneOutcome[];
  retailHandover?: {
    signedBy: string;
    signatureMode: "typed" | "drawn";
    signedAt: string;
  };
  fittingSizingNote?: string;
};

export type AppointmentReminder = {
  kind: "24h" | "1h";
  scheduledAt: string;
  sent: boolean;
  sentAt?: string;
};

export type AppointmentSelfBookSource = {
  requestedAt: string;
  requestedVia: "portal" | "ai-inbox-proposal";
  requestMessage?: string;
};

export type Appointment = {
  id: string;

  /* Engagement kind — drives the dialog, the chip, the detail panel
     context band, and which fields fire the spillover on outcome. */
  kind: AppointmentKind;

  /* Core scheduling */
  time: string;
  duration: string;
  title: string;
  callType: string;
  entity: Entity | null;
  /** Operator who OWNS / runs this appointment — a `User.id` (e.g.
      "u-asma"). Undefined = unassigned (a portal self-booking not yet
      claimed, or an internal block). Drives the soft Hol-Abs booking
      warning (we warn when the OWNER is off, and fall back to the entity's
      operators only while it's unassigned) and, later, who the pushed
      entity-calendar event is attributed to + "needs cover". Kept
      deliberately SEPARATE from the ghost-overlay subject key —
      appointment-ownership and person-absence are different truths
      (brief Codex refinement #1). */
  ownerId?: string;
  date: string;             /* ISO date string e.g. "2026-04-13" */
  /** IANA timezone the date+time wall-clock is expressed in (e.g.
      "Europe/Paris"). Defaults from the entity/location on create
      (GD→Paris, else Brussels); editable for phone/video calls. Drives
      the real reminder instant + the "(your time …)" cross-zone hint.
      Optional for back-compat — absent reads as the books zone. */
  tz?: string;

  /* Contact + agenda */
  contactName: string;
  company: string;
  /** Numeric link to the canonical Contact record (when the
      appointment's counterparty is in `src/data/contacts.ts`). Drives
      contact-name click navigation so the operator lands on that
      contact's detail instead of a generic Contacts page. */
  contactId?: number;
  agenda: string;
  prep: string[];
  /** Persisted indices of the `prep[]` checkboxes the operator has
      ticked. Survives navigation away + reload (previously
      component-local state, so toggling and switching tabs lost the
      progress). */
  prepDone?: number[];
  history: string[];
  notes: string;

  /** Live-call link the operator joins at appointment time. Optional —
      only set on Video / Phone / WhatsApp call types. The "Join call"
      action opens this; if missing, the operator is prompted to paste
      one (Zoom, Meet, Teams, wa.me/, tel:). Honest UX — no fake
      "Joining..." toast. */
  meetingUrl?: string;

  /* Legacy inquiry link — older naming kept for backward compat with
     the existing seed data + sales-meeting detail panel. New code
     should prefer `linkedInquiryId`. */
  linkedDealId?: string;
  linkedDealLabel?: string;

  /* Kind-specific links — each populated only when relevant to `kind`. */
  stoneIds?: string[];      /* viewing: stones the contact is coming to see */
  workOrderId?: string;     /* fitting: the WO this fitting tracks */
  documentId?: string;      /* retail: the doc (PR/SI/BQ) attached */
  retailSubKind?: RetailSubKind;
  supplierIntent?: string;  /* supplier: free-text what they're bringing */
  linkedInquiryId?: string; /* sales (and any kind that escalates) */

  /* Lifecycle */
  status?: AppointmentStatus; /* optional during transition — defaults to "scheduled" */
  cancelled: boolean;       /* legacy flag — kept for back-compat. Derive: status === "cancelled" */
  outcome?: AppointmentOutcome;

  /* Self-booking provenance + operator confirmation */
  selfBookSource?: AppointmentSelfBookSource;
  confirmedBy?: string;
  confirmedAt?: string;

  /* External sync — set after push to Apple Calendar via CalDAV */
  appleCalendarEventId?: string;
  appleSyncedAt?: string;
  /** CalDAV object URL + etag of the pushed event — used to overwrite (idempotent
      re-push) or delete the exact object. Ride in `data` jsonb (no migration). */
  appleCalendarObjectUrl?: string;
  appleCalendarEtag?: string;
  /** Content signature captured at the last Apple sync attempt; equal to the
      current signature ⇒ already in sync (skip). Excludes these write-back
      fields, so persisting a sync result never re-triggers a sync. */
  appleSyncedSig?: string;

  /* Notifications */
  reminders?: AppointmentReminder[];

  /* Audit — optional during transition */
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
};

/* TicketLite + the inquiry seed/bridge helpers (seedDeals, inquiryToDeal,
   resolveContactIdByName, seedInquiryFor / seedPriorityFor / seedDueAtFor)
   moved to src/logic/desk/inquiryDealBridge.ts (2026-06-05) to slim this
   store — see the import block above. */

/* Raw appointment shape from data file. `kind` and the kind-specific link
   fields default in the seed reader — older seeds without `kind` are
   treated as "sales" meetings. */
type RawAppt = {
  t: string;
  dur: string;
  d: string;
  c: string;
  e: string | null;
  contact: string;
  company: string;
  agenda: string;
  linkedDeal?: string;
  prep: string[];
  history: string[];
  /* Phase-1 additions — workflow-anchored appointments */
  kind?: AppointmentKind;
  stoneIds?: string[];
  workOrderId?: string;
  documentId?: string;
  retailSubKind?: RetailSubKind;
  supplierIntent?: string;
  linkedInquiryId?: string;
  /* Phase-7 — self-bookings (portal-originated, pending operator confirm) */
  status?: AppointmentStatus;
  selfBookSource?: AppointmentSelfBookSource;
};

/* ─── Seed functions ─── */


let _apptSeq = 1;

/* Captured ONCE at module load so initState computing the seed twice
   (SSR + client hydrate) uses the same value. DeskStore is a client
   store so this is effectively client-only, but pinning it avoids any
   midnight-straddle drift. */
const SEED_NOW = new Date();

/** Monday of the current week, local time, as a Date at 00:00. */
function seedMondayOfWeek(): Date {
  const d = new Date(SEED_NOW);
  d.setHours(0, 0, 0, 0);
  const dow = d.getDay();            /* 0=Sun … 6=Sat */
  d.setDate(d.getDate() - ((dow + 6) % 7));
  return d;
}

function seedDateKey(base: Date, addDays: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + addDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/* Message pagination page sizes moved to messagesStore (the two-phase loader
   lives there now). */

/* Stable empty appointments array — default for contactReferences' apptList
   param (appointments now live in appointmentsStore). */
const EMPTY_APPTS: Appointment[] = [];

/* Boot stagger — DeskStore fires 5 app-wide table fetches at mount. Firing them
   in one tick hammers PgBouncer (the PGRST003 "pool exhausted" storms seen in
   the logs) AND competes for the first-paint render budget. Spreading the INITIAL
   fetch of each over the first ~2.5s keeps ≤1-2 queries in flight at once, so the
   pool stays healthy and data actually arrives FASTER + more reliably (fewer
   timeouts/retries). Realtime subscriptions are unaffected (event-driven, cheap).
   Documents already self-staggered at 2500ms; the rest join the schedule.
   Order = rough "how soon the operator needs it": conversations (inbox) first,
   contacts (pickers/names), inquiries (badge/board), offers (inquiry-only) last. */
const BOOT_STAGGER_MS: Record<"conversations" | "contacts" | "inquiries" | "offers", number> = {
  conversations: 300,
  contacts: 700,
  inquiries: 1200,
  offers: 1800,
};

/* Lazy-boot domains — each of DeskStore's app-wide table fetches is gated on a
   mounted consumer asking for it (useDeskDomains), so a page that never shows a
   dataset never fetches it. See briefs/desk-lazy-boot-plan.md. */
export type DeskDomain =
  | "contacts"
  | "conversations"
  | "offers"
  | "documents"
  | "inquiries";

/* Stable fallbacks for the messages bridge (messagesStore owns the real data +
   methods; these keep DeskStore callable if the provider is ever absent). */
const EMPTY_CONV_MSGS: ConversationMessage[] = [];
const noopMsgAdd = (_msg: ConversationMessage): void => {};
const noopMsgUpdate = (_id: string, _patch: Partial<ConversationMessage>): void => {};
const noopMsgMark = (_id: string): void => {};
const noopMsgHydrate = (_msgs: ConversationMessage[]): void => {};
const falseTake = (_id: string): boolean => false;
const noopLoad = async (
  _conversationId: string,
  _uuid: string,
  _lastMessageAt: string | undefined,
  _opts?: { aroundMessageId?: string; force?: boolean },
): Promise<void> => {};

function seedAppointments(): Appointment[] {
  /* Spread the demo appointments Mon-Fri across the CURRENT week so
     the Week + Month grids + Cockpit tile populate on first open
     (rather than sitting on a fixed past day). Real appointment
     creation uses the action path with a live date. */
  const monday = seedMondayOfWeek();
  /* Per-index day offset from this week's Monday — keeps everything in
     the work week, lightly spread so the week grid shows variety. */
  const DAY_OFFSETS = [0, 0, 1, 1, 2, 2, 3, 4, 0];
  const createdIso = seedDateKey(monday, 0) + "T09:00:00Z";
  return (appts as RawAppt[]).map((a, i) => {
    const id = `APT-${String(_apptSeq++).padStart(3, "0")}`;
    /* Extract deal ID from "D-2043 · ~€85K" format */
    const dealMatch = a.linkedDeal?.match(/^(D-\d+)/);
    return {
      id,
      kind: a.kind ?? "sales",
      time: a.t,
      duration: a.dur,
      title: a.d,
      callType: a.c,
      entity: a.e as Entity | null,
      contactName: a.contact,
      company: a.company,
      contactId: resolveContactIdByName(a.contact, a.company),
      agenda: a.agenda,
      linkedDealId: dealMatch?.[1],
      linkedDealLabel: a.linkedDeal,
      stoneIds: a.stoneIds ? [...a.stoneIds] : undefined,
      workOrderId: a.workOrderId,
      documentId: a.documentId,
      retailSubKind: a.retailSubKind,
      supplierIntent: a.supplierIntent,
      linkedInquiryId: a.linkedInquiryId,
      selfBookSource: a.selfBookSource,
      prep: [...a.prep],
      history: [...a.history],
      notes: "",
      cancelled: false,
      status: a.status ?? "scheduled",
      date: seedDateKey(monday, DAY_OFFSETS[i] ?? 0),
      createdAt: createdIso,
      createdBy: "seed",
      updatedAt: createdIso,
    };
  });
}

function seedMessages(deals: Deal[]): Message[] {
  let seq = 1;
  const msgs: Message[] = [];
  for (const d of deals) {
    if (!d.preview) continue;
    /* Inbound message from contact */
    msgs.push({
      id: `MSG-${String(seq++).padStart(4, "0")}`,
      dealId: d.id,
      contactName: d.contactName,
      contactId: d.contactId,
      from: "them",
      body: d.preview,
      channel: d.channel,
      at: d.createdAt,
      read: d.stage !== "intake",
    });
    /* If deal is past "intake", add a reply */
    if (d.stage !== "intake") {
      msgs.push({
        id: `MSG-${String(seq++).padStart(4, "0")}`,
        dealId: d.id,
        contactName: d.contactName,
        contactId: d.contactId,
        from: "me",
        body: `Hi ${d.contactName.split(" ")[0]}, thanks for reaching out. Let me check and get back to you.`,
        channel: "mail",
        at: new Date(new Date(d.createdAt).getTime() + 30 * 60000).toISOString(),
        read: true,
      });
    }
    /* If deal is confirmed+, add more messages */
    if (["confirmed", "production", "ready", "ship"].includes(d.stage)) {
      msgs.push({
        id: `MSG-${String(seq++).padStart(4, "0")}`,
        dealId: d.id,
        contactName: d.contactName,
        contactId: d.contactId,
        from: "them",
        body: "Great, let's proceed. Please send the Pro Forma.",
        channel: d.channel,
        at: new Date(new Date(d.createdAt).getTime() + 3600000).toISOString(),
        read: true,
      });
      msgs.push({
        id: `MSG-${String(seq++).padStart(4, "0")}`,
        dealId: d.id,
        contactName: d.contactName,
        contactId: d.contactId,
        from: "me",
        body: "Pro Forma sent. Payment due within 5 business days.",
        channel: "mail",
        at: new Date(new Date(d.createdAt).getTime() + 5400000).toISOString(),
        read: true,
      });
    }
  }
  return msgs;
}

/* ─── State shape ─── */

type DeskState = {
  deals: Deal[];
  contacts: typeof contactsData;
  /* false until the Supabase contacts fetch SETTLES (success OR failure, or
     legacy/no-session where no fetch runs). Lets the UI tell "still loading"
     apart from "genuinely no contacts" instead of flashing the empty state. */
  contactsHydrated: boolean;
  /* true when the initial Supabase contacts fetch REJECTED (network / RLS /
     schema). Lets the UI show an honest error + Retry instead of the empty
     "No contacts yet" — a failed load must not masquerade as an empty book. */
  contactsLoadFailed: boolean;
  documents: Document[];
  messages: Message[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  opportunities: any[];
  nextDealNum: number;
  nextMsgNum: number;
  nextDocNum: number;
  archivedInboxIds: Set<string>;

  /* ── NEW conversation model (additive, per inbox-pipeline-rebuild brief) ── */
  conversations: Conversation[];
  /* conversationMessages + nextConvMsgNum moved to messagesStore. */
  attachments: Attachment[];
  nextAttachNum: number;
  /* ── Offers (tickets-inquiries-offers brief §2 decision 4) ── */
  offers: Offer[];
};

function initState(): DeskState {
  /* When Supabase is configured (staging / prod) the board is LIVE —
     start empty and let the public.inquiries hydration fill it, so no
     demo seed leaks onto the kanban or (via the reverse-upsert) into the
     table. Only un-configured local dev (no env keys) falls back to the
     seed for offline UX. Mirrors the v2 InquiryStore's seed gating. */
  const deals = supabaseConfigured() ? [] : seedDeals();
  const messages = seedMessages(deals);
  return {
    deals,
    contacts: [...contactsData],
    contactsHydrated: false,
    contactsLoadFailed: false,
    /* Seed-vs-live gate (2026-07-14, Desk go-live sweep): mirrors `deals` /
       `appointments` below. On a real backend the slice starts empty and
       public.documents hydration fills it — the 47-row seed otherwise
       survives forever because HYDRATE_DOCUMENTS merges rather than
       replaces, and it leaked into the Contacts Documents tab. */
    documents: supabaseConfigured() ? [] : [...documentsData],
    messages,
    opportunities: [...oppsData],
    nextDealNum: 2100,
    nextMsgNum: messages.length + 1,
    nextDocNum: 200,
    archivedInboxIds: new Set(),
    /* NEW conversation model seeds (conversationMessages now seeded in messagesStore) */
    conversations: [...conversationsData],
    attachments: [...attachmentsSeed],
    nextAttachNum: attachmentsSeed.length + 1,
    offers: [],
  };
}

/* ─── Actions ─── */

type Action =
  | { type: "CREATE_DEAL"; deal: Deal }
  | { type: "UPDATE_DEAL"; id: string; patch: Partial<Deal> }
  | { type: "DELETE_DEAL"; id: string }
  | { type: "RESTORE_DEAL"; deal: Deal }
  | { type: "MOVE_STAGE"; id: string; stage: Stage; by: string }
  | { type: "ADD_DEAL_NOTE"; id: string; note: string; by: string }
  | { type: "LINK_DOCUMENT"; dealId: string; docId: string }
  | { type: "CREATE_MESSAGE"; message: Message }
  | { type: "CREATE_DOCUMENT"; document: Document }
  | { type: "UPDATE_DOCUMENT"; doc: string; patch: Partial<Document> }
  | { type: "UPDATE_CONTACT"; id: number; patch: Record<string, unknown> }
  /* Additive contact creation — used by storefront ingest (phase 7) when
     the webhook's customer email/name doesn't match any existing contact.
     Future: unified contact upsert (phase 9) replaces this path. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | { type: "CREATE_CONTACT"; contact: any }
  /* Hard delete — only used when nothing references the row (caller
     should check via contactReferences() first). Locked-pattern action
     from briefs/delete-archive-pattern.md. */
  | { type: "DELETE_CONTACT"; id: number }
  /* Hydration action — replaces the entire contacts list, typically
     called once on mount after a Supabase fetch + on every realtime
     change. Keeps the seed shape intact for back-compat with the
     other state slices that haven't moved off the seed yet. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | { type: "HYDRATE_CONTACTS"; contacts: any[] }
  | { type: "MARK_CONTACTS_HYDRATED" } // contacts fetch settled (ok or failed) — stop the loading state
  | { type: "MARK_CONTACTS_FAILED" } // initial contacts fetch REJECTED — show honest error, not empty
  | { type: "RESET_CONTACTS_LOADING" } // Retry pressed — drop back to the loading skeleton
  /* Supabase hydration actions for new conversation model + documents. */
  | { type: "HYDRATE_CONVERSATIONS"; conversations: Conversation[] }
  | { type: "HYDRATE_DOCUMENTS"; documents: Document[] }
  | { type: "ARCHIVE_INBOX"; ticketId: string }
  | { type: "UNARCHIVE_INBOX"; ticketId: string }
  /* NEW conversation model actions. CREATE_CONV_MESSAGE now carries ONLY the
     cross-domain side-effects (inquiry stage advance + conversation timestamps);
     the message array itself lives in messagesStore. */
  | { type: "CREATE_CONV_MESSAGE"; message: ConversationMessage }
  | { type: "ADVANCE_ATT_MSG_COUNTERS"; nextAttachNum: number; nextMsgNum: number }
  | { type: "CREATE_ATTACHMENT"; attachment: Attachment }
  | { type: "CREATE_CONVERSATION"; conversation: Conversation }
  | { type: "UPDATE_CONVERSATION"; id: string; patch: Partial<Conversation> }
  /* Offer actions (tickets-inquiries-offers §2 dec 4) */
  | { type: "CREATE_OFFER"; offer: Offer }
  | { type: "UPDATE_OFFER"; id: string; patch: Partial<Offer> }
  | { type: "DELETE_OFFER"; id: string }
  | { type: "REPLACE_OFFERS"; offers: Offer[] }
  | { type: "HYDRATE_DEALS"; deals: Deal[] };

function reducer(state: DeskState, action: Action): DeskState {
  switch (action.type) {
    case "CREATE_DEAL": {
      /* Decision #7 (access-visibility-model.md): a new inquiry inherits its
         CLIENT's owner at creation — ownership is managed on the contact and
         propagates forward to new records, but each record keeps its own stamp.
         The contact's primary owner lands on the inquiry's `owner` (the inquiry
         model is a single lead owner + per-line owners; co-owner granularity is
         a later slice). Fail-open to status quo: a contact with no owners[]
         (every contact until Ben assigns them) leaves the caller's owner
         untouched — a no-op day-one. Central here so EVERY create path
         (createDeal, storefront ingest, split) inherits it. */
      const linkedContact =
        action.deal.contactId !== undefined
          ? (state.contacts as Array<{ id?: number | string; owners?: string[] | null }>).find(
              (c) => c.id === action.deal.contactId,
            )
          : undefined;
      const inheritedOwner = defaultOwnersFromContact(linkedContact)[0];
      const deal = inheritedOwner
        ? { ...action.deal, owner: inheritedOwner }
        : action.deal;
      return {
        ...state,
        deals: [deal, ...state.deals],
        nextDealNum: state.nextDealNum + 1,
      };
    }

    case "UPDATE_DEAL":
      return {
        ...state,
        deals: state.deals.map((d) =>
          d.id === action.id
            ? { ...d, ...action.patch, updatedAt: new Date().toISOString() }
            : d,
        ),
      };

    case "DELETE_DEAL":
      return {
        ...state,
        deals: state.deals.filter((d) => d.id !== action.id),
      };

    case "RESTORE_DEAL":
      /* Undo of a delete — re-insert the exact captured Deal. Idempotent (a
         double-run or an id that already came back is a no-op) and no
         nextDealNum bump: the number was minted at create, not now. */
      return state.deals.some((d) => d.id === action.deal.id)
        ? state
        : { ...state, deals: [action.deal, ...state.deals] };

    case "HYDRATE_DEALS": {
      /* Merge Supabase rows by id onto local state. Seeds without a
         Supabase counterpart survive (legacy fixtures still render).
         Locally-created rows whose upsert is still in flight are
         kept — the next fetch will overlay once the row lands. */
      if (action.deals.length === 0) return state;
      const byId = new Map<string, Deal>();
      for (const d of state.deals) byId.set(d.id, d);
      for (const d of action.deals) byId.set(d.id, d as Deal);
      const merged = Array.from(byId.values());
      /* Defense-in-depth: advance the D- counter past every hydrated id. Real
         inquiries are server-minted (generate_inquiry_no); this backstops the
         offline fallback. Only D-<int> ids participate — v2 T-… ids carry no
         counter. Same guard as HYDRATE_CONV_MESSAGES. */
      let maxDealNum = state.nextDealNum - 1;
      for (const d of merged) {
        const m = /^D-(\d+)$/.exec(d.id);
        if (m) {
          const n = parseInt(m[1], 10);
          if (n > maxDealNum) maxDealNum = n;
        }
      }
      return { ...state, deals: merged, nextDealNum: maxDealNum + 1 };
    }

    case "MOVE_STAGE": {
      const now = new Date().toISOString();
      return {
        ...state,
        deals: state.deals.map((d) =>
          d.id === action.id
            ? {
                ...d,
                stage: action.stage,
                updatedAt: now,
                stageHistory: [
                  ...d.stageHistory,
                  { stage: action.stage, at: now, by: action.by },
                ],
              }
            : d,
        ),
      };
    }

    case "ADD_DEAL_NOTE": {
      const now = new Date().toISOString();
      return {
        ...state,
        deals: state.deals.map((d) =>
          d.id === action.id
            ? {
                ...d,
                notes: d.notes
                  ? `${d.notes}\n[${action.by} · ${now.slice(0, 16)}] ${action.note}`
                  : `[${action.by} · ${now.slice(0, 16)}] ${action.note}`,
                updatedAt: now,
              }
            : d,
        ),
      };
    }

    case "LINK_DOCUMENT":
      return {
        ...state,
        deals: state.deals.map((d) => {
          if (d.id !== action.dealId) return d;
          const existing = d.documentIds ?? [];
          return existing.includes(action.docId)
            ? d
            : { ...d, documentIds: [...existing, action.docId] };
        }),
        /* Set the back-reference on the doc too, so the link is two-way.
           The inquiry's Documents tab reads documentIds[]; Goods-in-flight
           and the data-layer query read linkedDealId. Setting both at this
           single chokepoint means no link path can leave them divergent. */
        documents: state.documents.map((doc) =>
          doc.doc === action.docId &&
          (doc as { linkedDealId?: string }).linkedDealId !== action.dealId
            ? ({ ...doc, linkedDealId: action.dealId } as typeof doc)
            : doc,
        ),
      };

    /* CREATE/UPDATE/DELETE_APPOINTMENT removed — appointments live in appointmentsStore. */

    case "CREATE_MESSAGE":
      return {
        ...state,
        messages: [...state.messages, action.message],
        nextMsgNum: state.nextMsgNum + 1,
      };

    case "CREATE_DOCUMENT":
      return {
        ...state,
        documents: [action.document, ...state.documents],
        nextDocNum: state.nextDocNum + 1,
      };

    /* Patch a document by its natural key (the `doc` string, not the
       uuid). Used for in-place edits — file attachments, status flips,
       lifecycle updates. The documents diff effect at line 1817 picks
       up the change and pushes it to public.documents. */
    case "UPDATE_DOCUMENT":
      return {
        ...state,
        documents: state.documents.map((d) =>
          d.doc === action.doc ? { ...d, ...action.patch } : d,
        ),
      };

    case "UPDATE_CONTACT":
      return {
        ...state,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        contacts: (state.contacts as any[]).map((c: any) =>
          c.id === action.id ? { ...c, ...action.patch } : c,
        ) as typeof state.contacts,
      };

    case "CREATE_CONTACT":
      /* Additive: new contact appears at the top of the array. The
         contacts data file has no strict row type (all consumers treat
         rows as loose records) — we preserve that looseness. */
      return {
        ...state,
        contacts: [action.contact, ...state.contacts],
      };

    case "DELETE_CONTACT":
      /* Hard delete — removes from the local array entirely. The
         caller is responsible for verifying that nothing references
         this id (see contactReferences() helper). */
      return {
        ...state,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        contacts: state.contacts.filter((c: any) => c.id !== action.id),
      };

    case "HYDRATE_CONTACTS": {
      /* Merge by legacy id — Supabase rows overlay onto local state,
         but locally-created rows that haven't propagated through
         Supabase yet survive. Wholesale replace would clobber a
         contact that was just CREATE_CONTACT-dispatched and whose
         upsert is still in flight: a realtime subscription fired by
         any other write could refetch BEFORE our upsert lands,
         return stale rows, then this hydrate would erase the
         local-only new contact. Mirror the HYDRATE_CONVERSATIONS
         pattern below — merge, don't replace. */
      if (action.contacts.length === 0) {
        /* Server reached, just no rows — still a SUCCESSFUL (empty) load.
           Keep contacts as-is (don't clobber locally-created rows still
           propagating), but clear any prior load error so a self-heal
           refetch — realtime onReconnect / auth rerun — doesn't leave the
           page stuck on "Couldn't load contacts". */
        return state.contactsLoadFailed ? { ...state, contactsLoadFailed: false } : state;
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const incomingIds = new Set((action.contacts as any[]).map((c) => c?.id));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const byId = new Map<number | string, any>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const c of state.contacts as any[]) {
        if (c?.id === undefined) continue;
        /* Evict a SERVER-SOURCED (uuid-bearing) row the full RLS-filtered refetch
           omitted — RLS now hides it from this operator (an owner reassignment
           via set_contact_owners, or a share→private flip). Without this, the
           merge-never-evict below would keep the stale row (often still
           owners:[]) and the access/privacy filter would wrongly show it until a
           hard reload. Rows with NO uuid are locally-pending (an in-flight
           CREATE_CONTACT whose upsert hasn't propagated) — keep those, which is
           the original reason this merge never wholesale-replaced.
           ARCHIVED rows are absent from the DEFAULT fetch BY DESIGN (it filters
           deleted_at), NOT because RLS hid them — keep them so the "Show
           archived" / Restore flow still finds them locally. (Codex review,
           2026-06-16; archived-guard, Codex re-review.) */
        if (c.uuid && !c.archived && !incomingIds.has(c.id)) continue;
        byId.set(c.id, c);
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const c of action.contacts as any[]) {
        if (c?.id !== undefined) byId.set(c.id, c);
      }
      return {
        ...state,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        contacts: Array.from(byId.values()) as any,
        contactsHydrated: true,
        contactsLoadFailed: false, // a successful load clears any prior error
      };
    }
    case "MARK_CONTACTS_FAILED":
      // Initial fetch rejected — record it so the UI shows an honest error
      // state with Retry instead of the "No contacts yet" empty message.
      return state.contactsLoadFailed ? state : { ...state, contactsLoadFailed: true };
    case "RESET_CONTACTS_LOADING":
      // Retry — drop back to the loading skeleton while the re-fetch runs.
      return { ...state, contactsHydrated: false, contactsLoadFailed: false };
    case "MARK_CONTACTS_HYDRATED":
      // The contacts fetch settled (ok or failed) — flip the flag so the UI
      // stops showing the loading skeleton. Idempotent: keep the same state
      // reference when already hydrated, to avoid a needless re-render.
      return state.contactsHydrated ? state : { ...state, contactsHydrated: true };

    case "HYDRATE_CONVERSATIONS": {
      /* Merge — Supabase rows overlay onto seeds by id. Seeds without
         a Supabase counterpart are kept (so legacy fixtures still
         render). Supabase rows that don't exist locally get appended. */
      if (action.conversations.length === 0) return state;
      const byId = new Map<string, Conversation>();
      for (const c of state.conversations) byId.set(c.id, c);
      for (const c of action.conversations) byId.set(c.id, c);
      return { ...state, conversations: Array.from(byId.values()) };
    }

    /* HYDRATE_CONV_MESSAGES removed — messages hydrate in messagesStore (which
       advances its own CM-id counter). The ATT-/MSG- counter-advance guard that
       used to piggy-back here now runs as a passive effect (advanceAttMsgCounters)
       watching the bridge's conversationMessages. */
    case "ADVANCE_ATT_MSG_COUNTERS":
      return {
        ...state,
        nextAttachNum: Math.max(state.nextAttachNum, action.nextAttachNum),
        nextMsgNum: Math.max(state.nextMsgNum, action.nextMsgNum),
      };

    case "HYDRATE_DOCUMENTS": {
      if (action.documents.length === 0) return state;
      const byDoc = new Map<string, Document>();
      for (const d of state.documents) byDoc.set(d.doc, d);
      for (const d of action.documents) byDoc.set(d.doc, d);
      const merged = Array.from(byDoc.values());
      /* Advance the legacy doc counter past every hydrated id. The store's
         createDocument() still mints `{TYPE}-{YYYY}-{NNN}` from nextDocNum
         (seeded to 200 every fresh session); HYDRATE_DOCUMENTS never bumped
         it, so a second device whose counter trails the server could re-mint
         a `{TYPE}-{YYYY}-{NNN}` another machine already used and silently
         overwrite it under the upsert key. Only the legacy 3-part ids carry
         this counter; the canonical `{TYPE}{YY}-{SEQ}` ids minted by
         data/documents.ts are clamped separately (clampDocSeqCounters). Same
         counter-advance guard as HYDRATE_CONV_MESSAGES (locked 2026-06-10). */
      let maxDocNum = state.nextDocNum - 1;
      for (const d of merged) {
        /* Match ONLY the legacy 3-part shape `{TYPE}-{YYYY}-{NNN}` this
           counter mints — NOT the canonical `{TYPE}{YY}-{SEQ}` ids (those
           ride a separate clampDocSeqCounters counter; conflating them is
           harmless-but-untidy, so we keep the two sequences independent). */
        const m = /^[A-Z]+-\d{4}-(\d{3,4})$/.exec(d.doc);
        if (m) {
          const n = parseInt(m[1], 10);
          if (n > maxDocNum) maxDocNum = n;
        }
      }
      return { ...state, documents: merged, nextDocNum: maxDocNum + 1 };
    }

    /* HYDRATE_APPOINTMENTS removed — appointments hydrate in appointmentsStore. */

    case "ARCHIVE_INBOX": {
      const next = new Set(state.archivedInboxIds);
      next.add(action.ticketId);
      return { ...state, archivedInboxIds: next };
    }

    case "UNARCHIVE_INBOX": {
      const next = new Set(state.archivedInboxIds);
      next.delete(action.ticketId);
      return { ...state, archivedInboxIds: next };
    }

    /* ── NEW conversation model handlers ── */
    case "CREATE_CONV_MESSAGE": {
      const m = action.message;
      /* Auto-advance the linked inquiry New→Open (intake→inConvo) on the
         first client-visible outbound. Forward-only + respect-manual live
         in reconcileStage(); doing it here (not in the createConvMessage
         callback) catches EVERY dispatch path — composer, sendOffer, any
         future sender. Link match: explicit dealId on the message, or the
         inquiry's inboxThreadId === this conversation. */
      let deals = state.deals;
      if (m.direction === "out" && m.visibility === "client") {
        deals = state.deals.map((d) => {
          const linked =
            (!!m.dealId && d.id === m.dealId) ||
            (!!d.inboxThreadId && d.inboxThreadId === m.conversationId);
          if (!linked) return d;
          const target = reconcileStage(
            d.stage,
            { hasOutboundReply: true },
            { manualLock: isStageManuallySet(d.stageHistory) },
          );
          if (!target || target === d.stage) return d;
          const at = m.createdAt || new Date().toISOString();
          logPipeline("auto-advance", { dealId: d.id, from: d.stage, to: target, trigger: "reply" });
          return {
            ...d,
            stage: target,
            updatedAt: at,
            stageHistory: [...d.stageHistory, { stage: target, at, by: "auto" }],
          };
        });
      }
      /* Message array now lives in messagesStore (added via addBuiltMessage at
         the call site). This reducer keeps ONLY the cross-domain side-effects —
         inquiry stage auto-advance + parent-conversation timestamps/WA window. */
      return {
        ...state,
        deals,
        /* Update lastInboundAt / lastOutboundAt on the parent conversation */
        conversations: state.conversations.map((c) => {
          if (c.id !== m.conversationId) return c;
          const patch: Partial<Conversation> = {};
          if (m.direction === "in") patch.lastInboundAt = m.createdAt;
          if (m.direction === "out") patch.lastOutboundAt = m.createdAt;
          /* Update WA window if this is an inbound WA message */
          if (m.direction === "in" && m.channel === "whatsapp") {
            patch.whatsappWindowExpiresAt = new Date(
              new Date(m.createdAt).getTime() + 24 * 3600000,
            ).toISOString();
          }
          return { ...c, ...patch };
        }),
      };
    }

    /* UPDATE_CONV_MESSAGE / MARK_CONV_MSG_READ / HYDRATE_CONV_MESSAGES /
       RELEASE_CONV_MESSAGE removed — messages live in messagesStore; callers use
       the msgs bridge (updateMessage / markRead / hydrateMessages / addBuiltMessage). */

    case "CREATE_ATTACHMENT":
      return {
        ...state,
        attachments: [...state.attachments, action.attachment],
        nextAttachNum: state.nextAttachNum + 1,
      };

    case "CREATE_CONVERSATION":
      /* Additive: new Conversation appears at the top of the array so
         the Inbox auto-select picks it up without extra sorting. Used by
         walk-in entry (phase 6) and will be reused by the storefront
         bridge (phase 7). */
      return {
        ...state,
        conversations: [action.conversation, ...state.conversations],
      };

    case "UPDATE_CONVERSATION":
      return {
        ...state,
        conversations: state.conversations.map((c) =>
          c.id === action.id ? { ...c, ...action.patch } : c,
        ),
      };

    /* Offer actions. Keep it trivial — push for create, map-replace
       for update, filter for delete. Sort happens in the selector so
       storage order stays insertion order. */
    case "CREATE_OFFER":
      return { ...state, offers: [action.offer, ...state.offers] };

    case "UPDATE_OFFER": {
      const now = new Date().toISOString();
      const offers = state.offers.map((o) =>
        o.id === action.id ? { ...o, ...action.patch, updatedAt: now } : o,
      );
      /* Offer reaching "sent" IS the Quoted signal ("we've sent prices") —
         deterministic, no AI needed. Auto-advance the linked inquiry to
         Quoted (forward-only + respect-manual via reconcileStage). Persists
         through the deals→inquiries mirror (fresh object reference). */
      let deals = state.deals;
      if (action.patch.status === "sent") {
        const dealId = offers.find((o) => o.id === action.id)?.inquiryId;
        if (dealId) {
          deals = state.deals.map((d) => {
            if (d.id !== dealId) return d;
            const target = reconcileStage(
              d.stage,
              { hasSentOffer: true },
              { manualLock: isStageManuallySet(d.stageHistory) },
            );
            if (!target || target === d.stage) return d;
            logPipeline("auto-advance", { dealId: d.id, from: d.stage, to: target, trigger: "offer-sent" });
            return {
              ...d,
              stage: target,
              updatedAt: now,
              stageHistory: [...d.stageHistory, { stage: target, at: now, by: "auto" }],
            };
          });
        }
      }
      return { ...state, offers, deals };
    }

    case "DELETE_OFFER":
      return { ...state, offers: state.offers.filter((o) => o.id !== action.id) };

    /* Hydration replace — used by the offer-drafts localStorage effect
       to restore session-only drafts after a refresh. Only fires once
       on mount via offersHydrated guard, so it can safely overwrite
       the seed-empty array. */
    case "REPLACE_OFFERS":
      /* Normalize legacy persisted offers (priceUsd → price) on the way in —
         both the Supabase and localStorage hydration paths funnel here. */
      return { ...state, offers: action.offers.map(normalizeLegacyOffer) };

    default:
      return state;
  }
}

/* ─── Context ─── */

type DeskStoreCtx = {
  /* Data arrays. `deals` is the v1 name kept as a deprecated alias for
     Ife's leadStore + contactProfile reads (per inquiry-deal-collapse
     §11 Q4). New code should use `inquiries`. Both point at the same
     array — they're not parallel state, just two getters on one
     reducer slice. */
  deals: Deal[];
  inquiries: Inquiry[];
  contacts: typeof contactsData;
  contactsHydrated: boolean; // see DeskState — gates loading-vs-empty in the contacts UI
  contactsLoadFailed: boolean; // see DeskState — drives the honest error state
  retryContacts: () => void; // re-run the contacts fetch from the error state
  documents: Document[];
  /* Boot status of the public.documents hydrate: "pending" until the initial
     fetch settles, "loaded" on success (INCLUDING zero rows), "failed" on
     reject. Off-Supabase sessions are "loaded" (the local store IS the
     source). Lets consumers (Contacts statement print) tell "still loading /
     failed" apart from "genuinely no documents" (Codex P1/P2, 2026-07-14). */
  documentsBoot: "pending" | "loaded" | "failed";
  messages: Message[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  opportunities: any[];
  nextDealNum: number;
  archivedInboxIds: ReadonlySet<string>;

  /* Deal mutations — `createDeal` etc. stay as deprecated aliases per
     §11 Q4. New code should use the `createInquiry` alias below. */
  /* Async: the readable id (D-NNNN) is minted by the server when Supabase is
     configured, so two sessions can never land the same number. Awaitable —
     callers use the returned Deal/Inquiry after the create resolves. */
  createDeal: (draft: Omit<Deal, "id" | "createdAt" | "updatedAt" | "stageHistory" | "documentIds" | "appointmentIds" | "notes">) => Promise<Deal>;
  createInquiry: (draft: Omit<Inquiry, "id" | "createdAt" | "updatedAt" | "stageHistory" | "documentIds" | "appointmentIds" | "notes">) => Promise<Inquiry>;
  updateDeal: (id: string, patch: Partial<Deal>) => void;
  updateInquiry: (id: string, patch: Partial<Inquiry>) => void;
  deleteDeal: (id: string) => void;
  deleteInquiry: (id: string) => void;
  /** Undo a delete — re-insert a previously-captured Deal exactly as it was. */
  restoreDeal: (deal: Deal) => void;
  /** Returns TRUE only if a row actually moved. FALSE = nothing changed —
      either the lazy `inquiries` domain isn't loaded on this surface (the store
      requests it, so a retry can land) or the id is unknown. A caller that
      reports the move to the operator MUST check this instead of assuming. */
  moveDealStage: (id: string, stage: Stage, by?: string) => boolean;
  moveInquiryStage: (id: string, stage: Stage, by?: string) => boolean;
  addDealNote: (id: string, note: string, by?: string) => void;
  addInquiryNote: (id: string, note: string, by?: string) => void;
  linkDocument: (dealId: string, docId: string) => void;
  getDeal: (id: string) => Deal | undefined;
  getInquiry: (id: string) => Inquiry | undefined;

  /* Appointment mutations MOVED to appointmentsStore (useAppointments) — no
     longer on DeskStore's ctx, so appointment changes no longer re-render
     DeskStore consumers. The Appointment/AppointmentKind types stay exported. */

  /* Message mutations */
  createMessage: (draft: Omit<Message, "id">) => Message;
  getMessagesForDeal: (dealId: string) => Message[];
  getMessagesForContact: (contactName: string) => Message[];

  /* Document mutations */
  /* Returns undefined when document numbering hasn't hydrated yet (live boot
     window) — callers must toast + no-op rather than mint a colliding number. */
  createDocument: (subtype: DocSubtype, entity: DocEntity, contact: string, value: string, dealId?: string) => Document | undefined;
  updateDocument: (doc: string, patch: Partial<Document>) => void;

  /* Contact mutations */
  updateContact: (id: number, patch: Record<string, unknown>) => void;
  /** Minimal inline contact creation — used by the [+ New] dialog when a
      walk-in / call arrives from someone not yet in the book. Returns the
      provisional contact's numeric id so the caller can attach it to a
      freshly-opened Conversation. Phase B: full Contacts form w/ KYC. */
  createContact: (draft: {
    name: string;
    phone?: string;
    flag?: string;
    city?: string;
    entity?: Entity;
    /** How did this person reach us? Drives the Outreach > Acquire
        card chip + filter (briefs/outreach-funnel-and-channels.md §5).
        Defaults to "manual" when not provided — callers from the AI
        intake path (inbox worker / web form / RapNet listener)
        SHOULD pass the real source so the card stops mis-reading
        "Manual entry" for every AI-captured contact. */
    leadSource?: "web_form" | "rapnet_inbound" | "trade_show" | "referral" | "manual";
    /** Who owns this prospect — drives the Outreach > Acquire "My"
        scope filter. Usually the currently-signed-in seller; AI
        intake should default to the assigned seller. */
    leadOwner?: string;
  }) => number;
  /* Archive (soft-delete) — default action for contacts with attached
     rows. Sets `archived: true` locally + `deleted_at = now()` in
     Supabase. Reversible via unarchiveContact. Resolves `true` when the
     write actually landed, `false` when the DB refused it (so the caller
     can toast an honest error instead of a false success). */
  archiveContact: (id: number) => Promise<boolean>;
  unarchiveContact: (id: number) => Promise<boolean>;
  /* Hard delete — only safe when contactReferences(id).total === 0 AND the
     signed-in user is an admin (RLS: contacts_delete_admin). Resolves `false`
     when the DB refused it (non-admin) so the row is kept + honestly reported. */
  deleteContact: (id: number) => Promise<boolean>;
  /* Reference count, used by the delete/archive UI to decide which
     action to offer. */
  contactReferences: (id: number, apptList?: Appointment[]) => {
    deals: number;
    documents: number;
    conversations: number;
    appointments: number;
    total: number;
  };

  /* Inbox archive */
  archiveInbox: (ticketId: string) => void;
  unarchiveInbox: (ticketId: string) => void;

  /* ── NEW conversation model ── */
  conversations: Conversation[];
  /* conversationMessages + getConversationMessages + getConversationMsgLoadState
     moved OUT of this ctx to messagesStore — read them via useMessages() so a
     message change no longer recomputes this ctx (which re-rendered all ~64
     desk consumers). Write methods + loaders stay below (stable identity). */
  attachments: Attachment[];
  /* ── Offers ── */
  offers: Offer[];
  /** Users + seller lines + agents are static but exposed via the store for convenience */
  users: TeamUser[];
  sellerLines: SellerLine[];
  aiAgents: AIAgent[];
  currentUserId: string;
  /** Dev setter for user switching (role-aware Inbox QA). Replaced by
      auth-backed session in Phase B — no persistence in Phase A. */
  setCurrentUserId: (id: string) => void;
  /* Conversation mutations */
  createConvMessage: (draft: Omit<ConversationMessage, "id">) => ConversationMessage;
  updateConvMessage: (id: string, patch: Partial<ConversationMessage>) => void;
  markConvMessageRead: (id: string) => void;
  /** Send later — plan + enqueue a CLIENT send for a future time WITHOUT
      creating the visible thread message (the worker inserts it at the real
      send moment from the payload this stashes on the queue row, so
      previews / answered-counters can never see an unsent reply). Runs the
      same pure planner as the immediate path (brand sign-off, line pinning,
      threading, attachment selection), uploads the picked attachments, and
      snoozes the conversation until the send (+ follow-up) wakes it.
      Resolves to an honest outcome — `ok:false` keeps the composer text. */
  scheduleClientSend: (input: {
    conversationId: string;
    draft: Omit<ConversationMessage, "id" | "createdAt">;
    sendAt: string;
    nextStep: "none" | "wait_1d" | "wait_3d" | "wait_5d" | "wait_1w";
    toName: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  /** Send-later take-backs — the shared owners of a scheduled row's mutation
      PLUS its conversation snooze/wake bookkeeping, so the thread's Scheduled
      strip and the Outbound queue panel behave identically. Each takes a
      minimal row (id + conversation_id + metadata + next_attempt_at + body,
      which both PendingMessageRow and OutboundQueueRow satisfy). A false `ok`
      carries `missReason` — "gone" (already cancelled) vs "sending" (on its
      way) vs "unknown" — so the caller can toast the honest thing instead of
      always claiming "already sending". Cancel additionally returns the
      `restored` draft (text + files) for the caller to hand back. */
  cancelScheduledSend: (row: {
    id: string;
    conversation_id: string;
    metadata: Record<string, unknown> | null;
    next_attempt_at: string;
    body: string;
  }) => Promise<{ ok: boolean; missReason?: TakeBackMiss; restored?: RestoredScheduledDraft }>;
  sendScheduledRowNow: (row: {
    id: string;
    conversation_id: string;
    metadata: Record<string, unknown> | null;
    next_attempt_at: string;
    body: string;
  }) => Promise<{ ok: boolean; missReason?: TakeBackMiss }>;
  rescheduleScheduledRow: (
    row: {
      id: string;
      conversation_id: string;
      metadata: Record<string, unknown> | null;
      next_attempt_at: string;
      body: string;
    },
    newSendAtIso: string,
  ) => Promise<{ ok: boolean; missReason?: TakeBackMiss }>;
  /** Seed a CLIENT-VISIBLE outbound message for an operator-initiated forward
      (ForwardToBuyerDialog) so the forwarded bundle shows in the buyer's thread
      with a real queued/sent/failed chip — mirroring the normal composer flow
      (append the message, then enqueue keyed by its client id). Marks the id
      serverSourced so the outbound diff-effect does NOT also enqueue it (the
      dialog enqueues the send itself, with neutralised filenames + the
      first-contact override the generic planner can't produce). Returns the
      new message's client id (pass it as enqueueOutbound's client_message_id),
      or null if the conversation isn't in local state. */
  seedForwardedMessage: (args: {
    conversation: Conversation;
    queuedKey: string;
    body: string;
    attachments?: Attachment[];
    connectionId?: string;
    forwardedFromConversationId?: string;
    /** Channel the forward is sent on — WhatsApp (default) or email. Sets the
        seeded record's channel so its bubble + delivery chip render correctly. */
    channel?: Channel;
    /** Email subject shown on the seeded letter card (email forwards only). */
    subject?: string;
  }) => { id: string; persist: Promise<boolean> } | null;
  /* Durable side of "mark conversation read" — sets unread_count=0 in Supabase
     so the unread state survives reload. Local message read flags are flipped
     via markConvMessageRead. */
  markConversationReadInSupabase: (conversationUuid: string) => Promise<void>;
  /** The inbox reports which thread is OPEN on screen (null when none / on
      unmount). Ref-backed — it never re-renders a consumer. */
  setOpenConversation: (conversationId: string | null) => void;
  /** Is this conversation the one currently open? Accepts either the legacy
      CV- id or the Supabase uuid, because live signals carry the uuid and the
      inbox keys by the legacy id. Read from callbacks, not render. */
  isConversationOpen: (conversationRef: string) => boolean;
  createAttachment: (draft: Omit<Attachment, "id" | "createdAt"> & { createdAt?: string }) => Attachment;
  updateConversation: (id: string, patch: Partial<Conversation>) => void;
  snoozeConversation: (id: string, until: string) => void;
  unsnoozeConversation: (id: string) => void;
  /* Close / archive / reopen with a durable narrow write-through (the plain
     updateConversation is local-only and the diff-mirror skips worker rows).
     Returns the pre-move state so undo chips can restore it exactly. */
  setConversationLifecycle: (
    id: string,
    nextState: "active" | "closed" | "archived" | "snoozed",
    opts?: { owes?: "us" | "them" | null; snoozeUntil?: string | null },
  ) => { prevState?: string; prevOwes?: "us" | "them"; prevSnoozeUntil?: string } | undefined;
  /* Phase 6 — clear the auto-draft banner after Accept or Dismiss.
     Patches local state immediately; writes aiDraft: undefined to
     conversations.data so the banner doesn't reappear on reload. */
  dismissAiDraft: (conversationId: string) => void;
  /* inbox-ai-deal-memory later slices — durably record the operator's
     dismiss/consume of a proactive proposal (chase / offer / movement)
     under its stable anchor key. Optimistic local patch + narrow
     jsonb write-through with revert-on-failure (PERS-2/3). */
  recordAiProposalAction: (
    conversationId: string,
    key: string,
    action: "dismissed" | "consumed",
    /** Runs iff the durable write fails and the key is reverted — undo
        any side effect created alongside (e.g. discard the SS draft). */
    onRevert?: () => void,
  ) => void;
  /** Undo of an acted proposal — removes the key so the card may return. */
  clearAiProposalAction: (conversationId: string, key: string) => void;
  /* Team-inbox v1 — assign the operator working this thread.
     null clears the assignment. Locked 2026-05-17. */
  assignConversation: (id: string, userId: string | null) => void;
  /* Team-inbox v1 — fold a duplicate thread into another (same
     contact). Reversible. Locked 2026-05-18. */
  mergeConversation: (sourceId: string, targetId: string) => Promise<boolean>;
  unmergeConversation: (sourceId: string) => void;
  /** Ids of conversations merged into the given target (not incl. the
      target itself). Empty if none. */
  getMergedSourceIds: (targetId: string) => string[];
  /* ─── Triage mutations (brief §9) ───
     All wrappers over existing dispatches — backend replacements
     must preserve these semantics (brief §9.7). */
  /** Send the canned entity-signed decline reply, tag the conv as
      noise, promote sender to first_contact. */
  declineConversation: (id: string, kind?: "decline" | "unsubscribe") => void;
  /** Toggle per-contact mute (future inbound auto-routes to Noise). */
  muteContact: (contactId: number, muted: boolean) => void;
  /** Toggle per-contact block (hides all conversations with sender). */
  blockContact: (contactId: number, blocked: boolean) => void;
  /** STEP 4 noise learning loop — teach that ONE message TYPE (kind) is
      noise for THIS contact. Writes contact.data.noisePatterns[kind]="noise"
      (jsonb on the existing row, no migration); the worker reads it next
      triage to pre-classify repeats. Scoped to the type, never the whole
      sender; the guardrail still force-surfaces real business. See
      briefs/inbox-classification-model.md §3.5/§4. */
  teachContactNoise: (contactId: number, kind: string) => void;
  /** STEP 4 — the "correct the AI" / un-teach path: remove the learned
      noise pattern for ONE kind on THIS contact (deletes the key). */
  clearContactNoise: (contactId: number, kind: string) => void;
  /** Sender standing (brief inbox-sender-standing) — the human flip.
      value null = "Let AI decide": clears the stored standing so the next
      open re-derives. Sticky: origin "human" beats every later auto-stamp.
      No success toast — the chip changing IS the feedback; a failed write
      reverts + surfaces the standard write-reverted notice. */
  setSenderStanding: (id: string, value: SenderStandingValue | null) => void;
  /** Background auto-stamp of the derived standing (origin "auto") so the
      list-scale bucketer + server counts can read it. Idempotent; never
      writes "new"; never overwrites a human flip (server-guarded). */
  autoStampSenderStanding: (
    id: string,
    derived: { value: SenderStandingValue; reasons: string[] },
  ) => void;
  /** Presentation-only un-mute of set-aside messages in a known thread
      (shown=true → render full again). Takes the whole fold's member ids in
      ONE write — one dispatch + one Supabase patch, so expanding a stretch
      can't fan out N round-trips. Never touches the worker's per-message
      verdict. */
  setPromoUnmuted: (conversationId: string, messageIds: string[], shown: boolean) => void;
  /** Promote a classified conversation back to real_lead (seller
      overrides the AI). Drops noise tag if present. */
  promoteConversationCategory: (id: string) => void;
  /** Confirm the AI's non-lead classification — tag noise, mark
      confirmed. Non-destructive; the sender isn't blocked. */
  demoteConversationCategory: (id: string) => void;
  /** Mark as real spam (destructive) — closes conversation, blocks
      sender. Reversible from Settings → Blocked senders. */
  /* Returns whether a durable sender-block actually happened (only when a
     numeric-id contact is linked) so the caller's toast can tell the truth. */
  markConversationRealSpam: (id: string) => { blockedContact: boolean };
  /** Patch one-or-more fields of a Conversation's releaseTrust. Merges
      with `DEFAULT_RELEASE_TRUST` when the Conversation has never been
      touched before, so the seller sees dialog-mode defaults without
      DeskStore needing to seed every Conversation. */
  setConversationReleaseTrust: (id: string, patch: Partial<ReleaseTrust>) => void;
  /** Toggle the `starred` personal bookmark on a Conversation. v3
      copilot brief decision 8. No-op if the id doesn't resolve. */
  toggleConversationStar: (id: string) => void;
  /** Create a walk-in Conversation — contact walks into the Paris shop
      or the Antwerp reception. Per brief §2 decision 8: primaryChannel is
      forced to `in_person` and an internal-track opening note is seeded
      so the thread is never empty. Returns the new Conversation id so the
      caller can auto-select it in the Inbox.

      Entity-unification brief (2026-04-19): `primaryChannel` is now optional
      so the [+ New] dialog can seed `voice` (outbound call) or `whatsapp`
      (proactive message) in addition to walk-ins. Defaults to `in_person`
      to preserve the original walk-in semantics. */
  createWalkInConversation: (args: {
    /** Numeric legacy contact id (the UI mirror of contacts.legacy_id).
        Optional: a merged / imported / unmerged contact has only a UUID
        (legacy_id nulled) and no numeric mirror — pass `contactUuid` for
        those, so the thread still links to the person. */
    contactId?: number;
    /** Supabase contact UUID (contacts PK). Set for a UUID-only contact so
        the persisted row carries `contact_id` and the buyer is linked. */
    contactUuid?: string;
    /** Live WhatsApp line (integration_connections id) — the routing pin
        (= conversations.credential_id). Replaces the retired sellerLineId. */
    connectionId: string;
    /** The inbox tab the thread lands on — a legal entity (br/oj/gd) OR a
        first-class brand tag (aa/aj/hd). The implementation keeps the legal
        entity separately (via acctEntity) for books; this is the display/
        filter tag, so a branded walk-in shows under its brand chip. */
    primaryEntity: AllEntityId;
    createdByUserId: string;
    /** Plain-English summary (seller-typed) — becomes the first
        internal-track message body. Optional; if omitted we seed a
        placeholder like "Walk-in opened — no note". */
    openingNote?: string;
    /** Initial channel for the conversation. Defaults to `in_person`. */
    primaryChannel?: Channel;
    /** The contact's reachable handle, stamped onto the thread so the
        persisted row gets a real thread_key (`whatsapp:<digits>` /
        `email:<addr>`) instead of NULL — otherwise the contact's later
        inbound (deduped by thread_key in the worker) can't match it and
        spawns a duplicate conversation. Pass the one that fits the line's
        channel; forward-to-buyer passes `contactWhatsapp`. */
    contactWhatsapp?: string;
    contactPhone?: string;
    contactEmail?: string;
  }) => Conversation;
  /** Ingest a normalized storefront order. Per brief §5 criterion 6:
      creates a Deal in stage `confirmed`, finds-or-opens a Conversation
      on the brand's default seller line, and posts an internal-track
      order note so the team sees the fulfillment context even before
      the client says anything. Returns all three created/reused entities
      so the demo trigger (and E2E test) can auto-select the Conversation. */
  ingestStorefrontOrder: (order: StorefrontOrder) => Promise<{
    deal: Deal;
    conversation: Conversation;
    orderMessage: ConversationMessage;
  }>;
  /** Log an inbound voice call (Stage 1 — caller pop). Attaches to the caller's
      most-recent active conversation, or opens a new `voice` one (linked when a
      contact matched, unlinked when not), and appends a structured call-log
      message. AWAITS the Supabase write so the caller pop reflects REAL
      success/failure rather than a fire-and-forget placebo. Idempotent on
      `callId` — a retried DIDWW event never double-logs. Suggest-first: this
      NEVER creates an Inquiry; promoting a call to an inquiry stays human-
      confirmed via the normal flow. */
  logInboundCall: (args: {
    /** Stable external call id (the DIDWW/worker call id) — the dedupe key. */
    callId: string;
    /** Caller's number, any format. */
    fromNumber: string;
    /** Dialed line extension (e.g. "7200") — resolves brand + legal entity. */
    ext: string;
    status: "answered" | "missed" | "voicemail";
    durationSec?: number;
    startedAt?: string;
    /** The matched contact (from phoneMatch), or null for an unknown caller. */
    contact?: Record<string, unknown> | null;
    loggedByUserId?: string;
    /** The legal entity to log the call under when `ext` resolves to no known
        line. REQUIRED in that case — there is no safe default, and guessing one
        files a real call in the wrong company's books. Ignored when the line
        resolves (the line's own entity always wins). */
    entityOverride?: "br" | "oj" | "gd";
    /** True when fired by the preview "Simulate call" launcher — tags the log so
        a test call is never mistaken for real history. */
    simulated?: boolean;
  }) => Promise<{
    ok: boolean;
    conversationId: string;
    alreadyLogged?: boolean;
    error?: string;
  }>;
  /** Attach a voicemail/recording transcript + AI summary to an already-logged
      call (Stage 2). Patches the call message's eventPayload so the call card
      renders the summary, key points and a collapsible transcript. Local update
      — for real calls the worker is the durable writer; the in-app simulate path
      uses this for a sample summary. Returns false if no call with that id is on
      the timeline yet. */
  attachCallSummary: (
    callId: string,
    data: { transcript?: string; summary?: string; keyPoints?: string[]; recordingUrl?: string },
  ) => boolean;
  /** Post an AI "suggested inquiry" card on a call's conversation (Stage 3,
      suggest-first). Idempotent on the call id — re-suggesting the same call is a
      no-op. The card is human-approved (which creates the Inquiry) or dismissed;
      a call is NEVER auto-promoted. Returns false if no call with that id exists
      or a suggestion was already posted. */
  suggestInquiryFromCall: (
    callId: string,
    suggestion?: { title?: string; dealType?: string; summary?: string; valueHint?: string },
  ) => boolean;
  /** Split a Deal into N child Deals (phase 8 — brief §2 decision 14).
      - Each part gets its own Deal at the source's current stage.
      - The source Deal is annotated with `splitIntoDealIds` listing the
        new children; each child is annotated with `splitFromDealId`.
      - An internal-track system message is posted on the Conversation
        with eventType `deal_split` and a human-readable body listing
        the parts, so the audit trail is in the chat itself.
      Cross-brand splits are allowed — each part picks its own entity. */
  splitDeal: (args: {
    sourceDealId: string;
    conversationId: string;
    createdByUserId: string;
    parts: Array<{
      title: string;
      entity: Entity;
      type: DealType;
      value: string;
    }>;
  }) => Promise<{ sourceDeal: Deal; childDeals: Deal[]; splitMessage: ConversationMessage }>;
  releaseMessage: (sourceId: string, opts: {
    clientBody: string;
    clientLanguage?: string;
    clientChannel?: ConversationMessage["channel"];
    releasedByUserId: string;
    signedByUserId?: string;
    /** Delivery line — integration_connections id (= conversations.credential_id).
        Optional: a legacy thread with no stamped line releases without one. */
    connectionId?: string;
    attachmentIds?: string[];
    dealId?: string;
  }) => ConversationMessage;
  /** Phase 12 — Tier-1 status_responder demo trigger. Simulates a client
      status inquiry inbound, then either auto-sends a drafted reply
      (when `releaseTrust.autoStatus === true`) or drops a ProposalCard
      (status_update) for manual approval. The inbound and the response
      land on the same Conversation so the UX test can see both bubbles.
      Returns the pair so callers can focus or scroll-to-bottom. Real
      production path is: intent_detector tags inbound → status_responder
      reads deal.stage + ETA → same branch logic. This wrapper exists so
      the demo can trigger the flow without a live inbound pipeline. */
  simulateStatusInquiry: (conversationId: string) => {
    inbound: ConversationMessage;
    response: ConversationMessage | null;
  };

  /* ── Offers (tickets-inquiries-offers brief §2 decision 4 + 5) ── */
  /** Offers for a given ticket (deal). Sorted newest first. */
  offersForTicket: (ticketId: string) => Offer[];
  /** Start a new draft offer on a ticket. Returns the offer id so the
      caller can auto-expand the composer on the fresh draft. */
  createDraftOffer: (args: {
    inquiryId: string;
    draftedByUserId: string;
    /** Defaults to "sell" when omitted. */
    direction?: "sell" | "buy";
    /** Buy-direction: link to the candidate being quoted. */
    candidateId?: string;
    /** Buy-direction: supplier label for the card. */
    supplierName?: string;
  }) => Offer;
  /** Merge a partial patch into an existing offer (options, text,
      terms, etc). Used by the composer as the seller types. */
  updateOffer: (id: string, patch: Partial<Offer>) => void;
  /** Delete an offer outright — only useful for drafts the seller
      never sent. Sent offers remain as audit. */
  deleteOffer: (id: string) => void;
  /** One-click send: builds an outbound client message via the
      existing conversation pipeline and flips the offer to "sent". */
  sendOffer: (
    id: string,
    args: { conversationId: string; channel: ConversationMessage["channel"]; sellerLineId: string },
  ) => ConversationMessage | null;

  /* Selectors */
  /* Lazy-boot: a mounted consumer calls this (via useDeskDomains) to trigger
     the fetch for the datasets it needs. Idempotent + sticky for the session. */
  requestDeskDomains: (domains: DeskDomain[]) => void;
  getConversation: (id: string) => Conversation | undefined;
  /* getConversationMessages / getConversationMsgLoadState moved to messagesStore
     (useMessages()). loadConversationMessages stays — it resolves conv→uuid. */
  loadConversationMessages: (
    conversationId: string,
    /** When set, fetch a window centered on this message (cross-section
        "open in chat → exact message") instead of the newest N, and bypass
        the already-current short-circuit so an older target still loads. */
    opts?: { aroundMessageId?: string },
  ) => Promise<void>;
  /** Hydrate a thread's messages WITHOUT repointing the live subscription
      (which loadConversationMessages does). Lets the Combine-preview load its
      candidate threads' real messages without stealing the open thread's live
      delta stream. */
  prefetchConversationMessages: (conversationId: string) => Promise<void>;
  /** Merge a fetched batch of conversations into the store (no Supabase
      echo-back). The inbox pagination hook (useInboxList) feeds pages in
      through here so the bucketer + the open conversation see them. */
  hydrateConversations: (rows: Conversation[]) => void;
  /** Entity codes the current operator may see (brand tags expanded to their
      booking entity). useInboxList passes this into the server-side inbox
      fetch so the list + counts stay within the operator's scope. Undefined
      = no current user = see everything. */
  inboxAllowedEntities: readonly string[] | undefined;
  /** WhatsApp line (integration_connections) ids the current operator may
      see/operate, resolved from their per-line grant (src/data/line-access.ts).
      useInboxList passes this into the inbox fetch alongside inboxAllowedEntities.
      Undefined = no line narrowing (admins / unconstrained users). */
  inboxAllowedLineIds: readonly string[] | undefined;
  /** Admin-aware predicate: may the current operator see/use this WhatsApp line?
      Gate-on-write for line pickers + the outbound send-guard. */
  canUseLine: (
    conn: Pick<IntegrationConnection, "id" | "catalogId" | "entityId" | "brand" | "purposes">,
  ) => boolean;
  /** Live integration connections (WhatsApp + email + …). The real line source:
      line pickers offer from here, and chips resolve a thread's line via
      conversation.connectionId against this — replacing the dead sellerLines. */
  connections: IntegrationConnection[];
  getAttachmentsForMessage: (messageId: string) => Attachment[];
  /** Scratch-drawer attachments staged on a ticket — no messageId,
      attached via `Attachment.ticketId`. Tickets brief phase 7. */
  getAttachmentsForTicket: (ticketId: string) => Attachment[];
  getConversationsForContact: (contactId: number) => Conversation[];
  /** Threads linked to a UUID-only contact (merged / imported, no numeric
      legacy id) — matched on `contactUuid`. The uuid analogue of
      getConversationsForContact. */
  getConversationsForContactUuid: (contactUuid: string) => Conversation[];
  getConversationBucket: (conversationId: string) => ConversationBucket;
  /** Row-level sub-tags for the 5-pile Inbox (briefs/inbox-classification-model.md).
      A Conversation can carry multiple sub-tags simultaneously — they're
      rendered as Pills in the Inbox row. */
  getSubTags: (conversationId: string) => SubTag[];
};

const Ctx = createContext<DeskStoreCtx | null>(null);

/* ═══ SELECTOR LAYER (parallel to Ctx, additive) ═══
   `Ctx` re-renders EVERY consumer whenever its value identity changes, and
   `ctx` is rebuilt on every reducer dispatch (each realtime hydrate, each
   background tick). For the hot inbox path (message bubbles, the stream, the
   panel) a single mail-sync tick therefore repainted the whole open chat.
   This parallel store lets a consumer subscribe to a NARROW slice through
   useSyncExternalStore and re-render only when THAT slice actually changes.
   The reducer, actions and the whole `useDeskStore()` API are untouched. */
type DeskSubscribe = {
  subscribe: (cb: () => void) => () => void;
  getCtx: () => DeskStoreCtx;
};
const DeskSubscribeCtx = createContext<DeskSubscribe | null>(null);

const useIsoLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** Subscribe to a narrow slice of the desk store. A component using this is NOT
    a `Ctx` consumer, so it no longer re-renders on every dispatch — only when
    `selector(ctx)` changes under `isEqual` (default `Object.is`; pass
    `shallowEqualDesk` for a `{a,b,c}` slice object). */
export function useDeskSelector<T>(
  selector: (ctx: DeskStoreCtx) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const sub = useContext(DeskSubscribeCtx);
  if (!sub) {
    throw new Error("useDeskSelector must be used within DeskStoreProvider");
  }
  const { subscribe, getCtx } = sub;
  /* selector + isEqual held in refs so getSnapshot keeps a STABLE identity — an
     inline selector arrow must not re-subscribe every render. */
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const isEqualRef = useRef(isEqual);
  isEqualRef.current = isEqual;
  const cacheRef = useRef<{ has: boolean; value: T }>({
    has: false,
    value: undefined as unknown as T,
  });
  const getSnapshot = useCallback((): T => {
    const next = selectorRef.current(getCtx());
    if (
      cacheRef.current.has &&
      isEqualRef.current(cacheRef.current.value, next)
    ) {
      return cacheRef.current.value;
    }
    cacheRef.current = { has: true, value: next };
    return next;
  }, [getCtx]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Shallow object equality for slice selectors returning `{a, b, c}` — keeps the
    result referentially stable while none of the picked fields change. */
export function shallowEqualDesk<T extends Record<string, unknown>>(
  a: T,
  b: T,
): boolean {
  if (Object.is(a, b)) return true;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if (!Object.is(a[k], b[k])) return false;
  }
  return true;
}

export function DeskStoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, initState);
  /* Live mirror of reducer state for async callbacks. After an `await` (a
     server-id RPC), a useCallback's captured `state` is the PRE-await snapshot;
     any dispatch that landed during the await (e.g. a realtime inbound message
     advancing nextConvMsgNum) is invisible to it. Counter-derived ids must be
     read from deskStateRef.current at dispatch time, or they collide with ids
     the concurrent dispatch already consumed. */
  const deskStateRef = useRef(state);
  useEffect(() => {
    deskStateRef.current = state;
  }, [state]);

  /* ═══ MESSAGES BRIDGE ═══ conversationMessages + the read/load/subscription
     pipeline now live in messagesStore (mounted ABOVE this provider). DeskStore
     keeps the OUTBOUND send/persist effect (it needs conversations/contacts/
     attachments), reading messages through this bridge and writing signed bodies
     back via msgs.updateMessage. `conversationMessages` (below) replaces every
     old `conversationMessages` read; `convMsgsRef` replaces the
     convMsgsRef.current reads in async callbacks. */
  const msgs = useMessagesOptional();
  const conversationMessages = msgs?.conversationMessages ?? EMPTY_CONV_MSGS;
  /* Sync DURING render (not in a passive effect): callbacks that read this ref
     to stay stable (getSubTags, the send/release/inbound handlers) must see the
     CURRENT message array in the same render a new message lands — an effect
     would leave them one message behind (Codex 2026-07-23). Writing a latest-
     value ref during render is idempotent + safe (it's only read imperatively). */
  const convMsgsRef = useRef<ConversationMessage[]>(conversationMessages);
  convMsgsRef.current = conversationMessages;
  /* Stable no-op fallbacks so the bridge methods are always callable even if the
     provider is somehow absent (SSR / isolated test render). */
  const addBuiltMessageBridge = msgs?.addBuiltMessage ?? noopMsgAdd;
  const updateMessageBridge = msgs?.updateMessage ?? noopMsgUpdate;
  const markReadBridge = msgs?.markRead ?? noopMsgMark;
  const hydrateMessagesBridge = msgs?.hydrateMessages ?? noopMsgHydrate;
  const noteServerSourcedBridge = msgs?.noteServerSourced ?? noopMsgMark;
  const takeServerSourcedBridge = msgs?.takeServerSourced ?? falseTake;
  const loadConvMessagesBridge = msgs?.loadConversationMessages ?? noopLoad;
  const setActiveConversationBridge = msgs?.setActiveConversation ?? noopMsgMark;

  /* ═══ LAZY-BOOT GATING ═══ each app-wide table fetch below only fires when a
     mounted consumer asks for its domain via useDeskDomains(). contacts/documents/
     inquiries stay eager for now — their always-on shell consumers (pickers +
     collision, CreditLimitWatcher, the intake-count badge) still need them until
     those are reworked (briefs/desk-lazy-boot-plan.md). conversations + offers
     gate immediately (no always-on consumer). Once a domain is requested it stays
     requested for the session — no un-request thrash on nav-away; a page that
     NEVER needs a domain simply never loads it. */
  /* All domains start EAGER today — every one has an always-on consumer that
     needs the full app-wide dataset until it's reworked (see the disposition
     table in briefs/desk-lazy-boot-plan.md):
       • conversations → CallerPop.logInboundCall resolves an inbound caller's
         thread from this list; gating it races call-logging (duplicate threads)
         until logInboundCall resolves the thread server-side.
       • documents     → the always-on CreditLimitWatcher (Chrome) reads them.
       • inquiries      → the Chrome intake badge counts them.
       • offers         → Carats Singles reads them (+ inquiry surfaces).
       • contacts       → pickers / collision / orders app-wide.
     The gating INFRA is in place: each boot effect is guarded by its flag, and
     the consuming surfaces already call useDeskDomains(). Flip a domain to false
     here ONLY after its always-on consumer is reworked + live-verified — then it
     defers to the pages that requested it, with no regression. */
  const [requestedDomains, setRequestedDomains] = useState<
    Record<DeskDomain, boolean>
  >(() => ({
    contacts: true,
    /* LAZY (2026-07-23): its always-on consumer (CallerPop.logInboundCall) now
       server-resolves an inbound caller's thread on an in-memory miss — known
       (by contact) AND unknown (by voice handle) — and hydrates it into state so
       the line-stamp lands; unit-proven in DeskStore.inbound-call-thread.test.
       So Cockpit/Carats/Jewels/Accounting/etc. no longer pull the 200-row window
       or open its realtime sub; desk surfaces + CallerPop-on-ring request it. */
    conversations: false,
    /* LAZY: no always-on consumer — only Carats Singles + the inquiry Offer
       surfaces read offers, and all of them request it via useDeskDomains. */
    offers: false,
    /* LAZY: no always-on consumer (CreditLimitWatcher fetches on demand, doesn't
       read this boot). Requested by Documents / Contacts / Inquiries / inquiry
       detail / inbox conversation panel / Production / storefront orders. */
    documents: false,
    /* LAZY: the always-on shell no longer needs the full set — the Chrome intake
       badge reads a COUNT (useIntakeInquiryCount), and the draft-nudge/signals/
       Spotlight evaluators are empty-safe (desk-scoped). Desk surfaces + Carats
       matching + pickers + CallerPop-on-ring request it. */
    inquiries: false,
  }));
  const requestDeskDomains = useCallback((domains: DeskDomain[]) => {
    setRequestedDomains((prev) => {
      let changed = false;
      const draft = { ...prev };
      for (const d of domains) {
        if (!draft[d]) {
          draft[d] = true;
          changed = true;
        }
      }
      return changed ? draft : prev;
    });
  }, []);
  /* Synchronous CM-id mint. nextConvMsgNum only reaches deskStateRef via the
     passive effect above — invisible across an await and, crucially, within a
     single handler — so TWO mints in one handler (e.g. a walk-in seed plus the
     forwarded record on the new-buyer forward path) would otherwise read the
     same number and collide on one CM-id (duplicate React key + duplicate
     legacy_id on persist). This ref advances synchronously at mint time,
     reconciled up to whatever a concurrent dispatch (realtime inbound, hydrate)
     pushed nextConvMsgNum to, so every mint is unique within and across
     handlers. Callers that mint a CM-id in the same tick as another mint MUST
     use this (the documented nextConvMsgNum invariant). */
  const convMsgSeqRef = useRef(conversationMessagesSeed.length + 1);
  const mintConvMsgId = useCallback((): string => {
    /* Counter is now self-contained (messagesStore owns the message array). The
       numeric part is debug-only — the W-time + random-UUID tail below is the
       real uniqueness source (messages.legacy_id is globally unique), so the id
       never collides regardless of the counter's value. */
    const n = convMsgSeqRef.current;
    convMsgSeqRef.current = n + 1;
    /* Time-suffixed so the id is unique by CONSTRUCTION, not by counter
       luck: messages.legacy_id is GLOBALLY unique in Supabase, but the
       counter seeds from the messages THIS session happened to hydrate — a
       cold session (fresh browser, new operator, partial load) sits below
       the historical max and mints an id the DB already owns. The persist
       then 23505s and the forward's honest abort ("Forward failed — nothing
       was sent") blocks EVERY cold-session forward/walk-in seed — hit live
       in the 2026-07-11 headless verify. The RANDOM tail is the actual
       uniqueness source — wall-clock alone can collide across two cold tabs
       in the same millisecond (Codex review 2026-07-11); the time part stays
       for debuggability. Non-numeric CM ids are already an established shape
       (CM-sched-<uuid>); the hydration counter-advance regex (/^CM-(\d+)$/)
       simply skips them, and collapseEchoTwins' isLocalMsgId accepts the
       W-suffix so a forward's worker echo still collapses onto this
       optimistic record instead of rendering twice in a combined thread. */
    return `CM-${String(n).padStart(4, "0")}W${Date.now()
      .toString(36)
      .toUpperCase()}${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  }, []);
  /* Add a fully-built message: append it to messagesStore AND fire the reducer's
     cross-domain side-effects (inquiry stage advance + conversation timestamps).
     Replaces the old `dispatch({ type: "CREATE_CONV_MESSAGE", message })` — that
     action no longer touches the message array, only the side-effects. */
  const addConvMessage = useCallback(
    (message: ConversationMessage) => {
      addBuiltMessageBridge(message);
      dispatch({ type: "CREATE_CONV_MESSAGE", message });
    },
    [addBuiltMessageBridge],
  );
  /* The ATT-/MSG- counter-advance guard that used to live in HYDRATE_CONV_MESSAGES:
     hydrated/worker messages carry inline attachments (ATT-###) + legacy MSG- ids
     whose numbers must push DeskStore's mint counters, or a locally-minted id
     could collide with one already in Supabase. Messages now hydrate in the
     store, so scan the bridged array here and bump the counters when needed. */
  useEffect(() => {
    let maxAttachNum = 0;
    let maxMsgNum = 0;
    for (const m of conversationMessages) {
      const msgMatch = /^MSG-(\d+)$/.exec(m.id);
      if (msgMatch) {
        const n = parseInt(msgMatch[1], 10);
        if (n > maxMsgNum) maxMsgNum = n;
      }
      for (const a of m.attachments ?? []) {
        const am = /^ATT-(\d+)$/.exec(a.id);
        if (am) {
          const n = parseInt(am[1], 10);
          if (n > maxAttachNum) maxAttachNum = n;
        }
      }
    }
    if (maxAttachNum > 0 || maxMsgNum > 0) {
      dispatch({
        type: "ADVANCE_ATT_MSG_COUNTERS",
        nextAttachNum: maxAttachNum + 1,
        nextMsgNum: maxMsgNum + 1,
      });
    }
  }, [conversationMessages]);

  /* Install the legacy-id→uuid resolver into messagesStore so its getters keep
     resolving worker-imported threads (keyed by uuid) without every caller
     plumbing the uuid. Reads deskStateRef (always current) → install once. */
  useEffect(() => {
    msgs?.setConvUuidResolver((id) => {
      const conv = deskStateRef.current.conversations.find(
        (c) => c.id === id || (c as { uuid?: string }).uuid === id,
      );
      return (conv as { uuid?: string } | undefined)?.uuid;
    });
  }, [msgs]);
  /* "Acting as" override — the Inbox QA picker lets an admin exercise the app
     AS another operator without a real login. null = follow the live signed-in
     session (the derived sessionOperatorId below). */
  const [actingAsOverride, setActingAsOverride] = useState<string | null>(null);
  /* Live team roster — seed + any Settings→Team edits, reactive to
     changes. Drives the assignee pickers so added / removed teammates
     show without a reload. */
  const activeUsers = useAllActiveUsers();
  /* Identity roster — used ONLY to resolve the signed-in person's OWN
     identity/scope. Includes INACTIVE accounts (a hidden dev/owner account
     like u-ife, active:false, still logs in and must see their books) but
     EXCLUDES soft-deleted operators (a removed teammate with a stale session
     must stay fail-closed — Codex ship-gate P1, 2026-07-13). This is the
     middle list: useAllActiveUsers() wrongly drops inactive owners (→ empty
     inbox, Ife hit it live), useAllUsers() wrongly keeps deleted rows. Pickers
     keep using activeUsers so hidden/removed accounts stay out of dropdowns.
     IFE FUNCTION — flagged for Ben re-home if he wants a different source. */
  const allUsersUnfiltered = useAllUsers();
  const allUsersForIdentity = useMemo(
    () => allUsersUnfiltered.filter((u) => !isUserDeleted(u.id)),
    [allUsersUnfiltered],
  );

  /* Live integration connections — resolves a thread's WhatsApp line
     (conversation.connectionId → integration_connections row) so an
     outbound reply on a branded OJ line (Antwerp Ateliers / Ajediam /
     Hartenstein) signs as the brand and routes back out on the same line.
     Held in a ref (latest-value pattern, assigned during render) so the
     stable createConvMessage callback + the outbound diff-effect read the
     current list without re-subscribing or churning their identity. */
  const connections = useAllConnections();
  const connectionsRef = useRef<IntegrationConnection[]>(connections);
  connectionsRef.current = connections;
  /* Latest per-line access predicate, read by the outbound diff-effect (whose
     deps intentionally exclude the operator) so a send is always gated against
     the CURRENT operator, not a stale closure. Assigned with canUseLine below,
     mirroring the connectionsRef latest-value pattern. */
  const canUseLineRef = useRef<DeskStoreCtx["canUseLine"] | null>(null);
  /* Latest per-line access SCOPE for the current operator, read by the same
     outbound diff-effect: undefined = unconstrained (admin / no rule / mode
     'all'); an array (possibly empty) = a RESTRICTED operator. Lets the send
     gate fail CLOSED for a restricted operator when the thread's line can't be
     resolved (no / forbidden connectionId) instead of falling through to the
     worker's first-connected-line guess. */
  const inboxRestrictedLineIdsRef = useRef<readonly string[] | undefined>(undefined);

  /* Hydration gate — `Date.now()`-driven sub-tags (overdue_followup,
     wa_closing) diverge between SSR and the first client render. Suppress
     them until mount, then flip to true to trigger a re-render with the
     real values. See CLAUDE.md "Hydration-safe Zustand" note. */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  /* Supabase auth — needed by every diff effect below. Declared up top
     so the offers persistence effect (and any future effects) can read
     it without forward-references. */
  const supaAuth = useSupabaseAuth();

  /* Appointments fully moved to appointmentsStore (useAppointments) — all
     consumers repointed, so DeskStore no longer bridges/re-exposes it. */

  /* Resolve the live operator from the signed-in session, every render (not in
     a lagging effect), so permission gates never flash admin on first paint and
     an unmapped session can't inherit the seed admin's rights. Also stamps
     team-note mentions FROM the real sender (not always Ben) and powers the
     per-operator self-mention guard.
       • Supabase unconfigured (local prototype / SSR) → the seed admin (Ben),
         exactly as before — the prototype has no auth.
       • configured + session maps to an operator → that operator.
       • configured + session but NO mapped operator (unmapped email / missing
         operator_id) → fail closed (NO_OPERATOR_ID), NEVER Ben. */
  const sessionOperatorId = useMemo<string>(() => {
    if (!supabaseConfigured()) return CURRENT_USER_ID;
    const user = supaAuth.session?.user;
    const opId = user ? resolveOperatorId(user.email, user.app_metadata) : null;
    return opId ?? NO_OPERATOR_ID;
  }, [supaAuth.session]);

  /* Stable auth identity for the hydrate effects below. They used to key on
     the session OBJECT, which Supabase swaps on every ~hourly token refresh
     and on tab wake — each swap tore down six realtime channels and replayed
     the entire boot fetch suite (documents + inquiries + appointments + offers
     + contacts + the 200-row conversations window) for no data reason
     (2026-07-07 perf audit). The user id changes only on a real sign-in/out,
     which is exactly when a full re-hydrate IS wanted. The effect closures
     still read supaAuth.session for truthiness — an id implies a session. */
  const supaUserId = supaAuth.session?.user?.id;

  /* Is the REAL signed-in operator an admin? Gates the QA override below so it
     can only de-escalate — a non-admin who flips the dev flag can't impersonate
     an admin to reopen the gates. */
  const realOperatorIsAdmin = useMemo(
    () => !!allUsersForIdentity.find((u) => u.id === sessionOperatorId)?.canViewOperations,
    [allUsersForIdentity, sessionOperatorId],
  );

  /* The "Acting as" override (admin QA) wins ONLY for an admin session;
     otherwise follow the live session. */
  const currentUserId = effectiveOperatorId(
    sessionOperatorId,
    actingAsOverride,
    realOperatorIsAdmin,
  );

  /* Keep the module-level active operator — read by getCurrentUser() and every
     permission gate that resolves through it — in lockstep with currentUserId,
     synchronously during render (same latest-value pattern as connectionsRef
     above). A consumer rendering later in the same commit therefore reads the
     right operator with no effect-tick lag. */
  setActiveOperatorId(currentUserId);

  /* ── Desk → live activity feed (2026-07-14, Ife) ──
     Business-meaningful Desk mutations mirror into the org activity feed
     (pushActivity → POST /api/activity-logs → activity_log). Desk actions
     were the ONE surface with no feed writes at all — an inquiry could be
     created, assigned and moved through every stage without a single
     Recent-Activity row. Micro-actions (read/star/snooze/typing) stay out
     by design: the feed is "who did what", not a keylogger. */
  const deskActor = useCallback((): string => {
    /* Identity roster, not activeUsers — a hidden/inactive account (u-ife)
       still acts and must log its display name, not its slug. */
    const u = allUsersForIdentity.find((x) => x.id === currentUserId);
    return u?.name ?? currentUserId ?? "System";
  }, [allUsersForIdentity, currentUserId]);
  const ownerDisplayName = useCallback(
    (ownerId?: string): string => {
      if (!ownerId) return "unassigned";
      const u = allUsersForIdentity.find((x) => x.id === ownerId);
      return u?.name ?? ownerId;
    },
    [allUsersForIdentity],
  );

  /* Exposed as setCurrentUserId for back-compat (the Inbox "Acting as" picker):
     it now sets the override rather than a standalone state. */
  const setCurrentUserId = useCallback((id: string) => {
    setActingAsOverride(id);
  }, []);

  /* Offer drafts persistence — Supabase-backed via offersRepo.
     Hydrates once on mount + subscribes to realtime so drafts survive
     refresh AND propagate cross-device. Falls back to localStorage
     when Supabase isn't configured (legacy mode + offline). */
  const OFFERS_KEY = "sprks.desk.offers.v1";
  const offersHydrated = useRef(false);
  const prevOffersRef = useRef<Offer[]>([]);
  const skipNextOffersPersist = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    /* Lazy: offers are shown only on inquiry Offer surfaces + Carats Singles.
       A page that requests neither never pulls offers or subscribes. */
    if (!requestedDomains.offers) return;

    /* Supabase path — hydrate once + subscribe to realtime. */
    if (supabaseConfigured() && supaAuth.session) {
      let cancelled = false;
      let unsub: (() => void) | undefined;
      const hydrate = async (attempt = 0) => {
        try {
          const rows = await fetchOffersFromSupabase();
          if (cancelled) return;
          skipNextOffersPersist.current = true;
          dispatch({ type: "REPLACE_OFFERS", offers: rows });
          prevOffersRef.current = rows;
          offersHydrated.current = true;
        } catch (err) {
          console.error("[DeskStore] fetch offers", err);
          offersHydrated.current = true;
          if (!cancelled && attempt < 3) {
            setTimeout(() => { if (!cancelled) void hydrate(attempt + 1); }, 2000 * (attempt + 1));
          }
        }
      };
      /* Staggered (offers are the least time-critical boot). */
      const bootTimer = setTimeout(() => { if (!cancelled) void hydrate(); }, BOOT_STAGGER_MS.offers);
      /* Coalesced: a burst of offer writes = one trailing refetch. */
      const runner = coalesceTrailing(() => hydrate(), 1500);
      unsub = subscribeToOffersRealtime(() => runner.trigger());
      return () => {
        cancelled = true;
        clearTimeout(bootTimer);
        runner.cancel();
        unsub?.();
      };
    }

    /* Legacy path — localStorage only. */
    try {
      const raw = window.localStorage.getItem(OFFERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          dispatch({ type: "REPLACE_OFFERS", offers: parsed as Offer[] });
        }
      }
    } catch {
      /* swallow — corrupted blob means start fresh */
    }
    offersHydrated.current = true;
  }, [supaUserId, requestedDomains.offers]);

  /* Diff effect — upsert / delete to Supabase on every mutation.
     Tracks the previous offers list so we can detect adds/updates
     vs deletes precisely (avoids upserting every offer on every render). */
  useEffect(() => {
    if (!offersHydrated.current) return;
    if (typeof window === "undefined") return;

    if (skipNextOffersPersist.current) {
      skipNextOffersPersist.current = false;
      prevOffersRef.current = state.offers;
      return;
    }

    if (supabaseConfigured() && supaAuth.session) {
      const prev = prevOffersRef.current;
      const prevMap = new Map(prev.map((o) => [o.id, o]));
      const nextMap = new Map(state.offers.map((o) => [o.id, o]));
      /* Upsert new + changed. Reference identity is enough — the
         reducer always produces new objects on update. */
      for (const o of state.offers) {
        if (prevMap.get(o.id) !== o) {
          upsertOfferToSupabase(o).catch((err) =>
            console.error("[DeskStore] upsert offer", o.id, err),
          );
        }
      }
      /* Delete rows that vanished. */
      for (const o of prev) {
        if (!nextMap.has(o.id)) {
          deleteOfferFromSupabase(o.id).catch((err) =>
            console.error("[DeskStore] delete offer", o.id, err),
          );
        }
      }
      prevOffersRef.current = state.offers;
      return;
    }

    /* Legacy localStorage mirror. */
    try {
      window.localStorage.setItem(OFFERS_KEY, JSON.stringify(state.offers));
    } catch {
      /* swallow quota / private mode failures */
    }
    prevOffersRef.current = state.offers;
  }, [state.offers, supaAuth.session]);

  /* Supabase contacts hydration — pulls the live contacts list when
     env vars are set + the user is signed in. Falls back to the seed
     (already in state) when Supabase isn't configured or auth is
     missing, so legacy mode keeps working. Real-time changes flow
     back via the subscription. Imports are deferred (require) so the
     module loads cleanly when Supabase env vars aren't present.
     supaAuth was hoisted up so the offers effect can share it. */
  useEffect(() => {
    // Not configured at all (legacy/offline) → no fetch will ever run; show the
    // real seed/empty state immediately, never a stuck skeleton.
    if (!supabaseConfigured()) {
      dispatch({ type: "MARK_CONTACTS_HYDRATED" });
      return;
    }
    // Auth is still reading the persisted session from localStorage. Hold the
    // skeleton — flipping hydrated now would flash "No contacts yet" during the
    // fetch that fires the instant the session resolves a tick later.
    if (supaAuth.loading) return;
    // Auth resolved and genuinely signed out → no fetch; show the real state.
    if (!supaAuth.session) {
      dispatch({ type: "MARK_CONTACTS_HYDRATED" });
      return;
    }
    let cancelled = false;
    /* Shared boot read — dedupes against every useContacts() consumer so the
       full contacts table is fetched ONCE at sign-in, not once per surface.
       Staggered (BOOT_STAGGER_MS.contacts) so this heavy ~3k-row pull doesn't
       fire in the same tick as the other boots and starve the pool. */
    const runContactsBoot = () => {
      fetchContactsShared()
        .then((rows) => {
          if (cancelled) return;
          /* Tell the upsert diff-effect to skip this state change — it came
             from the server, echoing it back would be wasteful. */
          skipNextContactsPersist.current = true;
          dispatch({ type: "HYDRATE_CONTACTS", contacts: rows });
        })
        .catch((err) => {
          console.warn("[DeskStore] contacts hydrate failed (non-fatal):", err);
          // Record the failure so the UI shows an honest error, not "No contacts yet".
          if (!cancelled) dispatch({ type: "MARK_CONTACTS_FAILED" });
        })
        .finally(() => {
          // Settled — success or failure — so stop the loading state either way.
          if (!cancelled) dispatch({ type: "MARK_CONTACTS_HYDRATED" });
        });
    };
    const bootTimer = setTimeout(() => { if (!cancelled) runContactsBoot(); }, BOOT_STAGGER_MS.contacts);
    /* Coalesced 1.5s: a worker import / dedup merge touching N contact rows
       used to trigger N undebounced full-table (~3k rows) refetches in every
       open tab — the single hottest contacts cost in the 2026-07-07 perf
       audit. Bursts now collapse to one trailing refetch; the invalidate
       stays INSIDE the run so the refetch is always fresh. */
    const contactsRunner = coalesceTrailing(async () => {
      invalidateContactsCache();
      try {
        const rows = await fetchContactsShared();
        if (cancelled) return;
        skipNextContactsPersist.current = true;
        dispatch({ type: "HYDRATE_CONTACTS", contacts: rows });
      } catch (err) {
        console.error("[DeskStore] contacts realtime fetch failed:", err);
      }
    }, 1500);
    const unsub = subscribeToContactsRealtime(() => contactsRunner.trigger());
    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      contactsRunner.cancel();
      unsub();
    };
  }, [supaUserId, supaAuth.loading]);

  /* Manual retry from the contacts error state: drop back to the skeleton,
     then re-run the same fetch — success clears the error, failure re-shows
     it. (Transient drops also self-heal via the realtime onReconnect
     re-fetch; this is the explicit user-driven path.) */
  const retryContacts = useCallback(() => {
    dispatch({ type: "RESET_CONTACTS_LOADING" });
    /* Explicit user retry after an error → force-fresh past the shared cache. */
    invalidateContactsCache();
    fetchContactsShared()
      .then((rows) => {
        skipNextContactsPersist.current = true;
        dispatch({ type: "HYDRATE_CONTACTS", contacts: rows });
      })
      .catch((err) => {
        console.warn("[DeskStore] contacts retry failed:", err);
        dispatch({ type: "MARK_CONTACTS_FAILED" });
      })
      .finally(() => dispatch({ type: "MARK_CONTACTS_HYDRATED" }));
  }, []);

  /* Supabase conversations + messages hydration — mirrors the contacts
     pattern. Conversations and messages live in their own tables (per
     wiring-03-inbox.md); they hydrate independently and reconcile via
     conversation_id. Tables empty on first load fall through to the
     seed which was already placed in initial state. */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) return;
    /* Lazy: only Desk + Sales surfaces show conversations — a non-desk page
       (Cockpit / Carats / Jewels / Accounting) never requests this domain and
       so never pulls the 200-row window or opens its realtime subscription. */
    if (!requestedDomains.conversations) return;
    let cancelled = false;
    /* Initial hydrate: drain EVERY 500-row page until the DB inside the
       2-year inbox cutoff is fully in the store. The bucket headers
       (Needs action / Waiting / Done / Noise) compute their counts from
       what's loaded — a partial load leaves them showing the wrong
       totals and an operator has no honest way to read the inbox at a
       glance. */
    /* Baseline load: just the most-recent page of conversations so
       cross-surface consumers (contact pages, the conversation panel,
       profiles) have data even before the Inbox is opened. The Inbox itself
       pages the full DB on demand via useInboxList — this is a recent-window
       seed, NOT the inbox list source. Replaces the old "drain the entire
       2-year inbox into memory on mount" model, which made the bucket counts
       promise rows the list hadn't loaded yet (the empty/dead rows bug). */
    const BASELINE = 200;
    /* Signature of the last window we hydrated. The realtime sub re-pulls the
       whole 200-row window on EVERY worker event (heartbeats, batches, events
       on rows outside this window). HYDRATE_CONVERSATIONS always rebuilds the
       array (new reference) → new state → every useDeskStore() consumer
       re-renders even when nothing the UI shows actually changed. Skipping the
       dispatch when the fetched window is byte-identical to the last one kills
       that churn — the single biggest re-render driver on the inbox. Scoped to
       this effect run (resets on session change → fresh hydrate). */
    let lastConvSig = "";
    const loadRecent = async (attempt = 0) => {
      try {
        const rows = await fetchConversationsFromSupabase(BASELINE, 0);
        if (cancelled || rows.length === 0) return;
        /* Guaranteed-correct change signal: any material change to any row (or a
           new/dropped row as the window shifts) produces a different string, so
           a real update always dispatches; only a truly unchanged window skips.
           JSON.stringify of ≤200 mapped rows on a 1.5s-debounced event is cheap
           next to re-rendering ~64 components. */
        const sig = JSON.stringify(rows);
        if (sig === lastConvSig) return;
        lastConvSig = sig;
        skipNextConvsPersist.current = true;
        dispatch({
          type: "HYDRATE_CONVERSATIONS",
          conversations: rows as unknown as Conversation[],
        });
      } catch (err) {
        console.warn("[DeskStore] conversations baseline load failed (non-fatal):", err);
        if (!cancelled && attempt < 3) {
          setTimeout(() => { if (!cancelled) void loadRecent(attempt + 1); }, 2000 * (attempt + 1));
        }
      }
    };
    /* Staggered so the 5 boots don't burst PgBouncer at mount (see BOOT_STAGGER_MS). */
    const bootTimer = setTimeout(() => { if (!cancelled) void loadRecent(); }, BOOT_STAGGER_MS.conversations);
    /* Realtime — re-pull the recent window so cross-surface views catch new
       worker inbound. The Inbox list has its own realtime via useInboxList.
       Debounced: rapid-fire events (e.g. worker batch) collapse into one fetch
       to avoid exhausting PgBouncer with 40+ concurrent 200-row queries.

       Self-echo skip (peek, never consume — useInboxList owns the consuming
       read): our OWN optimistic writes (mark-read on every chat open, assign,
       star…) echo back on this channel too; the store already holds their
       result, so re-pulling 200 rows per chat open was pure waste (~200KB per
       click, measured 2026-07-24). Classified at event-ARRIVAL (before either
       1.5s flush, so the consuming reader can't have deleted the entry yet).
       Any foreign / unclassifiable event in the window → fetch as before. */
    let recentTimer: ReturnType<typeof setTimeout> | null = null;
    let recentFlushForeign = false;
    const debouncedLoadRecent = () => {
      if (recentTimer) clearTimeout(recentTimer);
      recentTimer = setTimeout(() => {
        recentTimer = null;
        const foreign = recentFlushForeign;
        recentFlushForeign = false;
        if (foreign) void loadRecent();
      }, 1500);
    };
    const unsubC = subscribeToConversationsRealtime((event) => {
      if (
        !event ||
        event.eventType !== "UPDATE" ||
        !peekSelfWriteEcho(event.id).echo
      ) {
        recentFlushForeign = true;
      }
      debouncedLoadRecent();
    });
    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      if (recentTimer) clearTimeout(recentTimer);
      unsubC();
    };
  }, [supaUserId, requestedDomains.conversations]);

  /* Which conversation the operator has OPEN on screen, as reported by the
     inbox. Ref-backed on purpose: the only reader is a live-signal callback
     asking "are they already looking at this thread?", and re-rendering every
     desk consumer on each row selection to answer that would be absurd. */
  const openConversationRef = useRef<string | null>(null);
  const conversationsForOpenCheckRef = useRef(state.conversations);
  conversationsForOpenCheckRef.current = state.conversations;

  const setOpenConversation = useCallback((conversationId: string | null) => {
    openConversationRef.current = conversationId;
  }, []);

  /* Accepts either key. Live signals carry the Supabase uuid; the inbox selects
     by the legacy CV- id. Resolving through the loaded conversations is what
     makes "is the visitor's thread the one on screen?" answerable from either. */
  const isConversationOpen = useCallback((conversationRef: string): boolean => {
    const open = openConversationRef.current;
    if (!open || !conversationRef) return false;
    if (open === conversationRef) return true;
    const conv = conversationsForOpenCheckRef.current.find(
      (c) => c.id === conversationRef || (c as { uuid?: string }).uuid === conversationRef,
    );
    if (!conv) return false;
    return conv.id === open || (conv as { uuid?: string }).uuid === open;
  }, []);

  /* Live-chat arrival ping — ALWAYS-ON, deliberately NOT gated on the
     conversations domain: livechat is the ONE inbox channel with a visitor
     waiting for a reply right now, so a NEW inbound livechat message earns a
     subtle chime + a hidden-tab browser notification (logic/desk/livechatAlerts)
     no matter which section the operator is on. It reads the message row from the
     realtime payload (brand + preview) — it never touches the conversations list,
     so it stands alone. The permission primer arms on the operator's first
     gesture (never on load). Split out of the conversations boot effect
     2026-07-23 when that fetch went lazy (Codex review).

     Two things the ping now knows (2026-08-02): the conversation it belongs to,
     so the chime can be rate-limited per thread and stay quiet while the
     operator is already reading that very thread; and where to GO, so clicking
     the OS notification lands in the conversation instead of merely focusing
     the window on whatever screen was last open. */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) return;
    const stopPrimer = installLivechatNotificationPrimer();
    const unsubLive = subscribeToLivechatArrivalsRealtime((a) => {
      const meta = a.entity && a.entity in ENTITY_META ? ENTITY_META[a.entity as AllEntityId] : undefined;
      alertLivechatArrival({
        conversationId: a.conversationId,
        brandLabel: meta?.label,
        senderName: a.senderName,
        preview: a.preview,
        isThreadOpen: isConversationOpen(a.conversationId),
        onFocus: a.conversationId
          ? () => {
              /* Routes to the Inbox AND selects the thread — openConversation
                 resolves the uuid to the inbox's own id. False means Chrome
                 isn't mounted, in which case there is nowhere to land and the
                 window focus the notification already did is all there is. */
              requestAppNavigation({ kind: "conversation", id: a.conversationId });
            }
          : undefined,
      });
    });
    return () => {
      unsubLive();
      stopPrimer();
    };
  }, [supaUserId, isConversationOpen]);

  /* Supabase documents hydration — single universal table per
     wiring-05-documents.md, covers CO/CI/SI/PI/DN/PR/WF/ST/VR/RN/WO/CWR
     subtypes. Falls through to seed when table is empty. */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) {
      /* No server to clamp the legacy doc counter against — never gate creates. */
      docsHydratedRef.current = true;
      if (!supabaseConfigured()) setDocumentsBoot("loaded");
      return;
    }
    /* Lazy: only the surfaces that show or create documents request this domain
       (Documents / Contacts / Inquiries / inquiry detail / conversation panel /
       Production / storefront orders). Every store.createDocument caller is on one
       of those, so a page that never touches documents skips the ~600KB pull —
       and the createDocument gate (docsHydratedRef) is only reached on pages that
       DID request it, where it arms as before. */
    if (!requestedDomains.documents) return;
    /* Live: hold createDocument's legacy-number mint until the boot hydrate
       clamps nextDocNum (released in the .then / .catch below). */
    docsHydratedRef.current = false;
    let cancelled = false;
    /* Delay 2500ms — documents are non-critical at mount; staggering
       prevents PGRST003 pool exhaustion. */
    const bootTimer = setTimeout(() => {
      if (cancelled) return;
      fetchDocumentsSharedFromSupabase()
        .then((rows) => {
          if (!cancelled) {
            /* Arm the persist-skip ONLY when the dispatch will change state.
               An empty payload no-ops in the reducer, the persist effect
               never fires, and a pre-armed skip would silently eat the FIRST
               real document's upsert on a fresh/purged tenant (Codex P1,
               2026-07-14). */
            if (rows.length > 0) skipNextDocsPersist.current += 1;
            clampDocSeqCounters(rows as Array<{ doc?: string; subtype?: string }>);
            dispatch({ type: "HYDRATE_DOCUMENTS", documents: rows as unknown as Document[] });
            /* Counter now clamped past the server's highest legacy id — release
               the createDocument gate so a mint can't re-use an existing legacy
               number under the (entity, legacy_doc_no) upsert key. Inside the
               !cancelled guard: a SUPERSEDED run (session/token refresh re-ran
               this effect) must NOT open the gate without having clamped — the
               fresh run reset the ref false and will clamp + release itself. */
            docsHydratedRef.current = true;
            setDocumentsBoot("loaded");
          }
        })
        .catch((err) => {
          if (!cancelled) {
            /* This run's fetch genuinely failed — degrade to minting from the
               seed counter rather than blocking creates for the whole session
               (the documents boot has no retry). No worse than the pre-stagger
               behavior. A superseded (cancelled) run never reaches here, so it
               can't open the gate without a clamp. */
            docsHydratedRef.current = true;
            setDocumentsBoot("failed");
          }
          console.warn("[DeskStore] documents hydrate failed (non-fatal):", err);
        });
    }, 2500);
    /* Coalesced 1.5s with an in-flight guard (was a bare 250ms timer): a
       commit cascade or another device's boot writing N document rows costs
       one trailing full refetch, never N stacked ~600KB pulls. */
    const docsRunner = coalesceTrailing(async () => {
      if (cancelled) return;
      try {
        /* A live change must bypass the shared cache so the refetch is fresh. */
        invalidateDocumentsCache();
        const rows = await fetchDocumentsSharedFromSupabase();
        if (cancelled) return;
        /* Same empty-payload rule as the boot fetch (Codex P1 2026-07-14). */
        if (rows.length > 0) skipNextDocsPersist.current += 1;
        clampDocSeqCounters(rows as Array<{ doc?: string; subtype?: string }>);
        dispatch({ type: "HYDRATE_DOCUMENTS", documents: rows as unknown as Document[] });
        /* A realtime hydrate also clamps the counter — release the gate
           so the create isn't needlessly blocked waiting on the boot
           fetch (the gate tracks "counter clamped", not "boot settled"). */
        docsHydratedRef.current = true;
        setDocumentsBoot("loaded");
      } catch (err) {
        if (!cancelled) console.error("[DeskStore] documents realtime fetch failed:", err);
      }
    }, 1500);
    const unsub = subscribeToDocumentsRealtime(() => docsRunner.trigger());
    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      docsRunner.cancel();
      unsub();
    };
  }, [supaUserId, requestedDomains.documents]);

  /* Appointments hydrate + realtime MOVED to appointmentsStore (bridge). */

  /* ═══ Mutation persistence — diff effects per state slice. ═══
     Each effect compares prev vs next on every render where the slice
     ref changed, and upserts/soft-deletes the diff to Supabase. The
     skipNextXPersist flags short-circuit echoes from server-driven
     state updates (initial hydration + realtime refetches). Pattern
     mirrors InquiryStore (v2). */

  const prevDealsRef = useRef<Deal[]>(state.deals);
  const skipNextDealsPersist = useRef(true);

  const prevContactsRef = useRef<typeof state.contacts>(state.contacts);
  const skipNextContactsPersist = useRef(true);

  const prevConvsRef = useRef<Conversation[]>(state.conversations);
  const skipNextConvsPersist = useRef(true);

  const prevConvMsgsRef = useRef<ConversationMessage[]>(conversationMessages);
  /* True ONLY for the very first persist cycle on mount — skips mirroring the
     seed/hydrated batch back to Supabase. */
  const skipNextConvMsgsPersist = useRef(true);
  /* serverSourcedMsgIds moved to messagesStore — DeskStore's persist effect
     reads/consumes it via takeServerSourcedBridge; creators mark via
     noteServerSourcedBridge. */
  /* Call ids whose voice call-log message is CONFIRMED persisted to Supabase.
     Lets logInboundCall tell a true retry (already saved → no-op) from a retry
     after a FAILED save (re-attempt), so the caller pop never shows a placebo
     "saved" when the durable write didn't land. */
  const persistedCallIds = useRef<Set<string>>(new Set());

  const prevDocsRef = useRef<Document[]>(state.documents);
  /* Skip COUNTERS, not booleans: initial hydrate + a realtime refetch can
     both land before the persist effect runs; a boolean lets the second
     hydrate echo server rows back up (same class as the conv-msgs Set fix,
     locked-decisions 2026-06-10). Each hydrate buys one skipped pass;
     starts at 1 for the mount-time run. */
  const skipNextDocsPersist = useRef(1);
  /* Reactive twin of docsHydratedRef for CONSUMERS (the ref gates the
     internal mint path; this drives UI decisions like the Contacts
     statement print). See DeskStoreCtx.documentsBoot. */
  const [documentsBoot, setDocumentsBoot] = useState<"pending" | "loaded" | "failed">("pending");
  /* Gate for createDocument's legacy-number mint. True whenever it's safe to
     mint: off-Supabase (seed only, no server to collide with) OR once the boot
     hydrate has clamped nextDocNum past the server's highest legacy id. Held
     false only during the live boot window (see the documents hydrate effect)
     so a mint can't re-use an existing number under the upsert key. */
  const docsHydratedRef = useRef(false);

  /* Appointment persist refs MOVED to appointmentsStore (bridge). */

  /* state.contacts → public.contacts upsert.
     DISABLED 2026-05-14 after a fetch-storm regression. The bail-out
     heuristic ("skip when many contacts change in a tick") didn't hold
     because realtime echoes drip-feed individual changes one at a
     time, slipping past the threshold. Each one triggered an upsert,
     each upsert triggered a realtime echo, and the cycle saturated
     Chrome's per-origin connection pool (ERR_INSUFFICIENT_RESOURCES).
     Re-enable when contact-edit handlers can call upsert directly
     from the user-action site (rather than inferring intent from
     array-reference diffs). Until then, contact edits persist
     locally only — KYC verify, financial event append, section
     profile patch, family link add are NOT mirrored to Supabase. */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) return;
    if (skipNextContactsPersist.current) {
      skipNextContactsPersist.current = false;
    }
    /* Mirror disabled. Track prev so re-enabling later is a one-line change. */
    prevContactsRef.current = state.contacts;
  }, [state.contacts, supaAuth.session]);

  /* public.inquiries → state.deals hydration. Fetches on mount +
     subscribes to realtime so newly created inquiries survive a reload.
     skipNextDealsPersist prevents the upsert diff-effect from echoing
     these rows back to Supabase. */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) return;
    /* Lazy: the desk surfaces (Inquiries board, inquiry detail, inbox threads,
       Contacts, Sales, Appointments, Team, Carats matching, pickers) request this;
       the always-on shell doesn't — the Chrome intake badge reads a cheap COUNT
       (useIntakeInquiryCount) and the draft-nudge/signals/Spotlight evaluators are
       empty-safe (desk-scoped by design, 2026-07-23). So Cockpit/Accounting/
       Settings/Operations/Jewels never pull the ~3000-row inquiries set. */
    if (!requestedDomains.inquiries) return;
    let cancelled = false;
    const refresh = (attempt = 0) => {
      fetchInquiriesSharedFromSupabase()
        .then((rows) => {
          if (cancelled) return;
          skipNextDealsPersist.current = true;
          /* Route hydrated rows through inquiryToDeal so every record
             gets the same defaults a seed Deal carries — most importantly
             documentIds ?? [], appointmentIds ?? [], stageHistory ?? [...].
             Without this map, Supabase rows whose JSONB blob lacks
             documentIds hydrate as Deal.documentIds = undefined, and the
             kanban detail-pane crashes on `.documentIds.includes(...)`. */
          dispatch({ type: "HYDRATE_DEALS", deals: rows.map(inquiryToDeal) });
        })
        .catch((err) => {
          console.warn("[DeskStore] inquiries hydrate failed (non-fatal):", err);
          if (!cancelled && attempt < 3) {
            setTimeout(() => { if (!cancelled) refresh(attempt + 1); }, 2000 * (attempt + 1));
          }
        });
    };
    /* Staggered so it doesn't burst the pool with the other boots. */
    const bootTimer = setTimeout(() => { if (!cancelled) refresh(); }, BOOT_STAGGER_MS.inquiries);
    /* Coalesced 1.5s: every inquiry edit (including the echo of your own card
       drag) used to re-pull the whole table TWICE — here undebounced and again
       in InquiryStore. This runner is the CACHE OWNER: it invalidates then
       refetches; InquiryStore's (slightly later) refetch joins the same shared
       read, so a burst costs ONE network pull for both stores. */
    const runner = coalesceTrailing(() => {
      invalidateInquiriesCache();
      refresh();
    }, 1500);
    const unsub = subscribeToInquiriesRealtime(() => runner.trigger());
    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      runner.cancel();
      unsub();
    };
  }, [supaUserId, requestedDomains.inquiries]);

  /* state.deals → public.inquiries upsert. Deal shape overlaps with
     Inquiry on every queryable column (id/kind/stage/entity/contact/
     title/value/currency/etc.); the full record round-trips through
     `data` jsonb. Soft-deletes go through softDeleteInquiry. */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) return;
    if (skipNextDealsPersist.current) {
      skipNextDealsPersist.current = false;
      prevDealsRef.current = state.deals;
      return;
    }
    const prev = prevDealsRef.current;
    const prevMap = new Map(prev.map((d) => [d.id, d]));
    const nextMap = new Map(state.deals.map((d) => [d.id, d]));
    for (const d of state.deals) {
      if (prevMap.get(d.id) !== d) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        upsertInquiryToSupabase(d as any).catch((err) =>
          console.error("[DeskStore] upsert deal as inquiry", d.id, err),
        );
      }
    }
    for (const d of prev) {
      if (!nextMap.has(d.id)) {
        softDeleteInquiryInSupabase(d.id).catch((err) =>
          console.error("[DeskStore] soft-delete deal", d.id, err),
        );
      }
    }
    prevDealsRef.current = state.deals;
  }, [state.deals, supaAuth.session]);

  /* Appointments persist-diff MOVED to appointmentsStore (bridge). */

  /* state.conversations → public.conversations upsert. */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) return;
    if (skipNextConvsPersist.current) {
      skipNextConvsPersist.current = false;
      prevConvsRef.current = state.conversations;
      return;
    }
    const prev = prevConvsRef.current;
    const prevMap = new Map(prev.map((c) => [c.id, c]));
    const changed = state.conversations.filter((c) => prevMap.get(c.id) !== c);
    prevConvsRef.current = state.conversations;
    if (changed.length === 0) return;
    // Serial to avoid exhausting the PgBouncer pool when many convs change at once.
    void (async () => {
      for (const c of changed) {
        /* Register this diff-mirror write as a self-echo (round 2). bucketMoving
           is derived from prev-vs-next so a chat-open mirror (unreadCount only)
           suppresses the whole page-0 + counts refetch its echo used to trigger,
           while a real state/category/standing change still refreshes the chips. */
        const bucketMoving = conversationUpsertMovesBucket(
          prevMap.get(c.id) as unknown as Record<string, unknown> | undefined,
          c as unknown as Record<string, unknown>,
        );
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await upsertConversationToSupabase(c as any, { bucketMoving }).catch((err) =>
          console.error("[DeskStore] upsert conversation", c.id, err),
        );
      }
    })();
  }, [state.conversations, supaAuth.session]);

  /* conversationMessages → public.messages insert (append-only).
     Maps legacy conversationId → uuid via state.conversations lookup.
     New messages without a resolvable parent uuid are skipped silently
     (happens for messages on conversations created in legacy mode that
     haven't yet been persisted with a uuid). */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) return;
    if (skipNextConvMsgsPersist.current) {
      skipNextConvMsgsPersist.current = false;
      prevConvMsgsRef.current = conversationMessages;
      return;
    }
    const prev = prevConvMsgsRef.current;
    const prevIds = new Set(prev.map((m) => m.id));
    const convByLegacy = new Map<string, Conversation>();
    for (const c of state.conversations) convByLegacy.set(c.id, c);
    for (const m of conversationMessages) {
      if (prevIds.has(m.id)) continue;
      /* Server-sourced (lazy fetch / realtime echo) — already in Supabase,
         don't mirror it back. Consume the marker so a later genuine edit of
         the same id still persists. A real user message is never in this set,
         so it always persists even right after a thread open. */
      if (takeServerSourcedBridge(m.id)) {
        continue;
      }
      const conv = convByLegacy.get(m.conversationId);
      if (!conv) continue;
      /* Outbound send decision — brand sign-off, line-credential pinning, the
         per-line access gate, target-handle resolution, email threading, and
         attachment selection — now live in ONE pure planner
         (src/logic/desk/outboundPlan, fully unit-tested). This is still the
         SINGLE place every outbound (reply, release, order, auto-response)
         flows through; the effect just executes the plan it returns. */
      const rawBody = (m.body as string | undefined) ?? "";
      /* web_chat folds to livechat for EVERYTHING the executor writes — the
         queue row, the dead-letter row, the failure chip metadata. The plan
         does the same fold internally (outboundPlan), but the plan doesn't
         return a channel, and pending_messages' CHECK constraint only allows
         the worker's real channel names: an enqueue with 'web_chat' was
         rejected by the DB, surfaced as a lying "network or permission" chip,
         and the no-handle dead-letter insert failed the same way (a fully
         silent drop). Review find, 2026-07-03. */
      const rawChannelStr = (m.channel as string | undefined) ?? "";
      const channelStr = rawChannelStr === "web_chat" ? "livechat" : rawChannelStr;
      // UUID-first so we read the right handle for a uuid-only contact.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const contact = resolveConversationContact(state.contacts, conv) as any;
      const plan = planOutbound(m as unknown as OutboundMessage, conv as unknown as OutboundConversation, {
        connections: connectionsRef.current,
        contact: contact as OutboundContact | null,
        priorMessages: conversationMessages as unknown as OutboundMessage[],
        operatorLineScope: {
          canUseLine: canUseLineRef.current ?? undefined,
          restrictedLineIds: inboxRestrictedLineIdsRef.current,
        },
        attachmentsById: (id) => state.attachments.find((a) => a.id === id),
      });
      /* Mirror the signed body into the visible message so the operator's
         thread shows exactly what was delivered — covers paths that build the
         message outside createConvMessage (e.g. releaseMessage's direct
         dispatch). Loop-safe: m.id is already in prevIds by the next effect
         pass, so this never re-enqueues or re-appends. */
      if (plan.signedBody !== rawBody) {
        updateMessageBridge(m.id, { body: plan.signedBody });
      }
      /* Pass the FULL conversation — appendMessage upserts the parent if it
         doesn't already exist in Supabase (seed conversations don't have uuids
         until first persisted). The persisted record carries the signed body so
         the stored thread matches what's sent. SKIP persistence entirely when
         the send is line-blocked: a blocked send stays local-only, shown
         in-thread flagged not-sent. */
      const mPersist = plan.signedBody !== rawBody ? { ...m, body: plan.signedBody } : m;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (!plan.lineBlocked) appendMessageToSupabase(mPersist as any, conv as any).catch((err) =>
        console.error("[DeskStore] append message", m.id, err),
      );

      /* Team-note mention → ping the addressed teammate. Writes a per-user
         notification row; the recipient's session has a live subscription
         (useUserNotifications) so their bell pings without a reload. Sender-
         side fire-and-forget, like the message append above. Skip self-
         mentions. Carry the legacy conversation id so the bell can deep-link
         the inbox straight onto this thread. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mm = m as any;
      if (
        mm.addressedToUserId &&
        mm.addressedToUserId !== mm.fromUserId &&
        mm.direction === "internal"
      ) {
        const sender = usersData.find((u) => u.id === mm.fromUserId);
        const senderName = sender?.name ?? "A teammate";
        const preview = ((mm.body as string | undefined) ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 80);
        void insertUserNotification({
          recipientUserId: mm.addressedToUserId as string,
          actorUserId: mm.fromUserId as string | undefined,
          kind: "team_note_mention",
          title: `${senderName} mentioned you in a team note`,
          body: preview,
          conversationLegacyId: conv.id,
          messageLegacyId: m.id,
        }).catch((err) =>
          console.error("[DeskStore] notify mention", m.id, err),
        );
      }

      /* M2 — execute the outbound send plan. The DECISION (which channel target,
         email threading, attachment selection, and the blocked / unsendable /
         send branch) is the planner's; the effect only performs the I/O for the
         chosen kind. Internal/team-note messages plan as 'none' and never
         transmit (they live only in public.messages). */
      switch (plan.send.kind) {
        case "none":
          break;
        case "unsendable": {
          /* No email/phone/WhatsApp handle on file. Don't silently drop it — the
             message would otherwise sit in the thread looking sent while the
             worker never receives anything. Record a terminal 'failed' row so
             the conversation's dead-letter banner surfaces it honestly with a
             Discard affordance. */
          console.warn(
            "[DeskStore] outbound not sent — no target handle for channel",
            { conv: conv.id, channel: channelStr, contactId: conv.contactId },
          );
          void recordUnsendableOutbound({
            conversationId: conv.id,
            channel: channelStr as OutboundChannel,
            body: (m.body as string | undefined) ?? "",
            reason: plan.send.reason,
            clientMessageId: m.id as string,
          });
          break;
        }
        case "blocked": {
          /* Line the operator isn't granted. Record a local failure mark so the
             message shows "not sent" rather than silently leaving via the line —
             never enqueue it (the append above was already skipped). */
          const blocked = plan.send;
          markLocalSendFailure({
            conversationId: conv.id,
            messageId: m.id as string,
            channel: channelStr,
            reason: blocked.reason,
            at: Date.now(),
            targetHandle: blocked.targetHandle,
            body: plan.signedBody,
            attachments: [],
            metadata: blocked.threadingMeta ?? undefined,
            credentialId: plan.credentialId,
          });
          break;
        }
        case "send": {
          const sendPlan = plan.send;
          /* Enqueue, then CHECK the result. enqueueOutbound resolves to the
             queue-row id, or null when the INSERT itself failed (network / RLS /
             constraint). A null (or thrown error) writes the SAME terminal
             'failed' dead-letter so the per-message "! send failed" chip + the
             dead-letter banner + Retry all surface it — never a silent
             ghost-send. The metadata carries client_message_id so
             usePendingStatusMap can key the delivery chip off it. */
          void (async () => {
            /* Upload the planner-selected staged attachments (inline data-URIs +
               id-backed, de-duped) to the bucket so the worker can transmit them.
               On upload failure DON'T silently deliver text-only — mark it a
               failed send so the operator knows. */
            let storedAttachments: OutboundStoredAttachment[] = [];
            if (sendPlan.attachmentsToUpload.length > 0) {
              try {
                storedAttachments = await uploadOutboundAttachments(
                  sendPlan.attachmentsToUpload,
                  conv.id,
                );
              } catch (err) {
                console.error(
                  "[DeskStore] outbound attachment upload failed — treating as a failed send",
                  err,
                );
                markLocalSendFailure({
                  conversationId: conv.id,
                  messageId: m.id as string,
                  channel: channelStr,
                  reason:
                    "Not sent — couldn't upload the attached file(s). Resend once you're back online.",
                  at: Date.now(),
                  targetHandle: sendPlan.targetHandle,
                  body: plan.signedBody,
                  attachments: [],
                  metadata: sendPlan.threadingMeta ?? undefined,
                  credentialId: plan.credentialId,
                });
                return;
              }
            }

            /* Quote-reply passthrough — when the composer pinned this send to a
               specific message, hand the worker the quoted message's WhatsApp
               id + a body snapshot + whose message it was, so the RECIPIENT's
               phone shows a native reply-quote (adapter builds the Baileys
               stub from exactly these keys). WhatsApp-only: the quoted row
               must carry a whatsapp: external id. 2026-07-07 inbox overhaul. */
            const replyMeta: Record<string, unknown> = {};
            const inReplyToId = (m as { inReplyToMessageId?: string }).inReplyToMessageId;
            if (inReplyToId && channelStr === "whatsapp") {
              const quoted = conversationMessages.find(
                (q) => q.id === inReplyToId,
              ) as { externalId?: string; body?: string | null; direction?: string } | undefined;
              if (quoted?.externalId?.startsWith("whatsapp:")) {
                replyMeta.in_reply_to_external_id = quoted.externalId;
                replyMeta.in_reply_to_body = (quoted.body ?? "").slice(0, 300);
                replyMeta.in_reply_to_from_me = quoted.direction === "out";
              }
            }
            let queueId: string | null = null;
            try {
              queueId = await enqueueOutbound({
                conversationId: conv.id,
                channel: channelStr as "email" | "whatsapp" | "livechat" | "sms" | "voice",
                targetHandle: sendPlan.targetHandle,
                body: plan.signedBody,
                attachments: storedAttachments,
                /* Pin a branded WhatsApp reply to the line it arrived on so it
                   sends from the brand's number (else null → worker fallback). */
                credentialId: plan.credentialId,
                metadata: { ...(sendPlan.threadingMeta ?? {}), ...replyMeta, client_message_id: m.id as string },
              });
            } catch (err) {
              console.error(
                "[DeskStore] enqueueOutbound threw — treating as a failed send",
                err,
              );
            }
            if (!queueId) {
              /* The queue insert returned null / threw — the send did NOT get
                 queued. Record ONLY an in-session local mark (zero DB dependency;
                 usePendingStatusMap self-clears it when a real pending row
                 appears). We deliberately do NOT write a second 'failed' row that
                 could duplicate one the insert really created and risk a
                 double-send on Retry. Recipient + body + already-uploaded
                 attachments (storagePaths, not data-URIs) + threading = the
                 resend payload.

                 TWO honest reasons, never conflated: enqueueOutbound returns null
                 the instant it suppresses a send on a non-live instance (localhost
                 / private origin — the safety gate that stops a test box firing a
                 real message), BEFORE it ever touches the network. Reporting that
                 as "network or permission — resend when back online" is the lying
                 chip flagged 2026-07-03: it sends the operator chasing a phantom
                 outage and Retry can never succeed here. So classify it: a
                 suppressed instance says so plainly (open the live site); only a
                 genuine null on a LIVE instance is the network/RLS message. */
              const suppressedHere = shouldSuppressSend();
              markLocalSendFailure({
                conversationId: conv.id,
                messageId: m.id as string,
                channel: channelStr,
                reason: suppressedHere
                  ? "Not sent — this is the local test version, where real sends are switched off so a test can't fire a real message. Open the live site to send it."
                  : "Not sent — couldn't reach the send queue (network or permission). Resend when you're back online.",
                at: Date.now(),
                targetHandle: sendPlan.targetHandle,
                body: plan.signedBody,
                attachments: storedAttachments,
                metadata: sendPlan.threadingMeta ?? undefined,
                credentialId: plan.credentialId,
              });
            } else {
              /* First outbound on a still-unassigned thread assigns the sender
                 (Ben's rule, 2026-07-03): whoever actually answers a client
                 owns the conversation — deterministic, no AI guess. Only after
                 the enqueue durably succeeded (a failed send must never claim
                 ownership), only when unassigned (a manual assignment or the
                 line-default stamp always wins — never overwrite), fail-closed
                 on a null operator. Optimistic local patch + the same narrow
                 data write-through assignConversation uses. */
              const alreadyAssigned = (conv as { assignedToUserId?: string }).assignedToUserId;
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const convUuid = (conv as any).uuid as string | undefined;
              if (!alreadyAssigned && currentUserId && convUuid) {
                dispatch({
                  type: "UPDATE_CONVERSATION",
                  id: conv.id,
                  patch: { assignedToUserId: currentUserId },
                });
                patchConversationFieldsInSupabase(convUuid, {
                  data: {
                    assignedToUserId: currentUserId,
                    assignment: { via: "outbound-sender", at: new Date().toISOString() },
                  },
                }).catch((err) => {
                  console.error("[DeskStore] assign-on-send persist failed:", err);
                  dispatch({
                    type: "UPDATE_CONVERSATION",
                    id: conv.id,
                    patch: { assignedToUserId: undefined },
                  });
                });
              }
            }
          })();
          break;
        }
      }
    }
    prevConvMsgsRef.current = conversationMessages;
  }, [conversationMessages, state.conversations, supaAuth.session]);

  /* state.documents → public.documents upsert. Document's natural key
     is `doc` (e.g. "SI26-087"), not `id`. */
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session) return;
    if (skipNextDocsPersist.current > 0) {
      skipNextDocsPersist.current -= 1;
      prevDocsRef.current = state.documents;
      return;
    }
    const prev = prevDocsRef.current;
    const prevMap = new Map(prev.map((d) => [d.doc, d]));
    const nextMap = new Map(state.documents.map((d) => [d.doc, d]));
    for (const d of state.documents) {
      if (prevMap.get(d.doc) !== d) {
        // Repo expects an object with `id` (legacy doc no) — map doc → id.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        upsertDocumentToSupabase({ ...d, id: d.doc, docNo: d.doc } as any).catch((err) =>
          console.error("[DeskStore] upsert document", d.doc, err),
        );
      }
    }
    for (const d of prev) {
      if (!nextMap.has(d.doc)) {
        softDeleteDocumentInSupabase(d.doc).catch((err) =>
          console.error("[DeskStore] soft-delete document", d.doc, err),
        );
      }
    }
    prevDocsRef.current = state.documents;
  }, [state.documents, supaAuth.session]);

  /* ── Deal methods ── */
  const createDeal = useCallback(
    async (draft: Omit<Deal, "id" | "createdAt" | "updatedAt" | "stageHistory" | "documentIds" | "appointmentIds" | "notes">) => {
      const now = new Date().toISOString();
      /* Server-authoritative inquiry number when Supabase is live: the D- id
         is written to legacy_id (the upsert conflict key), so a client-minted
         collision silently overwrites the other session's inquiry. The RPC is
         atomic + row-locked, so concurrent callers can never share a number.
         RPC failure throws → the create aborts (nothing persisted). Offline /
         no-Supabase → local counter, which never syncs (persistence is gated
         on the same supabaseConfigured() check). */
      const id =
        supabaseConfigured() && supaAuth.session
          ? await generateInquiryNo()
          : `D-${state.nextDealNum}`;
      /* Tier-2 fraud evaluation — fires on every new Inquiry. If a rule
         trips, attaches a block (red = auto-hold, amber = flag-for-review)
         + carries the matched rule id so the inquiry detail banner can
         deep-link back to Settings → Fraud Rules. Caller-provided
         block wins (e.g. operator manual-flagged). */
      const existingForContact = draft.contactId !== undefined
        ? state.deals.filter((d) => d.contactId === draft.contactId).length
        : 0;
      const fraud = evaluateFraudOnDraft({
        contactId: draft.contactId,
        value: draft.value,
        existingDealsForContact: existingForContact,
      });
      const deal: Deal = {
        ...draft,
        id,
        createdAt: now,
        updatedAt: now,
        stageHistory: [{ stage: draft.stage, at: now, by: draft.createdBy }],
        documentIds: [],
        appointmentIds: [],
        notes: "",
        /* The commercial axis defaults at BIRTH, not only at the write
           boundary: the column is NOT NULL server-side, and a local deal
           without kind renders/filters differently until the next reload
           re-hydrates the server default. Three of four create call sites
           omit it. */
        kind: draft.kind ?? "Sale",
        /* Born-owned (Ife rule 2026-07-14): Ben by default; gd→Laurent,
           aa+Service→Dima, br+Service→Asma. Caller-provided owner wins. */
        owner: draft.owner ?? defaultInquiryOwner(draft.entity, draft.kind),
        block: draft.block ?? fraud.block,
        ...(fraud.matchedRuleId && !draft.block ? { fraudRuleId: fraud.matchedRuleId } : {}),
      };
      dispatch({ type: "CREATE_DEAL", deal });
      pushActivity({
        actor: deskActor(),
        action: "created",
        target: deal.id,
        targetType: "deal",
        detail: `${deal.title ?? deal.kind} · owner ${ownerDisplayName(deal.owner)}`,
        entity: deal.entity ?? undefined,
        navId: "sf-pipe",
      });
      /* Audit log — when a Tier-2 rule tripped (auto-hold / flag /
         log-only), write a system message to the linked conversation
         (when one exists). Surfaces the trip in the timeline + lets
         the operator see what fired. log-only trips also get logged
         here even though there's no visible block. */
      if (fraud.matchedRuleId && draft.inboxThreadId) {
        const auditMsg: ConversationMessage = {
          id: mintConvMsgId(),
          conversationId: draft.inboxThreadId,
          dealId: deal.id,
          direction: "internal",
          visibility: "team",
          channel: "system",
          fromUserId: "system",
          eventType: "fraud_rule_tripped",
          eventPayload: {
            ruleId: fraud.matchedRuleId,
            block: fraud.block ? `${fraud.block.color}: ${fraud.block.label}` : "log-only",
          },
          body: fraud.block
            ? `[Fraud · Tier 2] Rule "${fraud.matchedRuleId}" tripped — Inquiry ${fraud.block.color === "red" ? "auto-held" : "flagged for review"}: ${fraud.block.label}. Open Settings → Fraud Rules to inspect.`
            : `[Fraud · Tier 2] Rule "${fraud.matchedRuleId}" matched (log-only) — no block applied.`,
          createdAt: now,
        };
        addConvMessage(auditMsg);
      }
      return deal;
    },
    [state.nextDealNum, mintConvMsgId, state.deals, supaAuth.session, deskActor, ownerDisplayName],
  );

  const updateDeal = useCallback(
    (id: string, patch: Partial<Deal>) => {
      /* Assignment is the ONE field-edit that's feed-worthy (Ife 2026-07-14). */
      const prior = state.deals.find((d) => d.id === id);
      dispatch({ type: "UPDATE_DEAL", id, patch });
      if (patch.owner !== undefined && patch.owner !== prior?.owner) {
        pushActivity({
          actor: deskActor(),
          action: "assigned",
          target: id,
          targetType: "deal",
          detail: `→ ${ownerDisplayName(patch.owner)}`,
          entity: prior?.entity ?? undefined,
          navId: "sf-pipe",
        });
      }
    },
    [state.deals, deskActor, ownerDisplayName],
  );

  const deleteDeal = useCallback(
    (id: string) => {
      const prior = state.deals.find((d) => d.id === id);
      dispatch({ type: "DELETE_DEAL", id });
      pushActivity({
        actor: deskActor(),
        action: "deleted",
        target: id,
        targetType: "deal",
        detail: prior?.title,
        entity: prior?.entity ?? undefined,
        navId: "sf-pipe",
      });
    },
    [state.deals, deskActor],
  );

  const restoreDeal = useCallback(
    (deal: Deal) => {
      dispatch({ type: "RESTORE_DEAL", deal });
      pushActivity({
        actor: deskActor(),
        action: "restored",
        target: deal.id,
        targetType: "deal",
        detail: deal.title,
        entity: deal.entity ?? undefined,
        navId: "sf-pipe",
      });
    },
    [deskActor],
  );

  /* Returns whether a row was ACTUALLY moved. The inquiries domain is lazy
     (requestedDomains.inquiries), so on a surface that never requested it
     `state.deals` is empty: MOVE_STAGE then matches nothing and changes nothing,
     while the caller happily reports "inquiry → <stage>" as done — a phantom
     success. Callers that surface a result to the operator (the Movements board's
     advance fan-out) must check this flag instead of assuming. When the miss is
     the unloaded domain we also REQUEST it, so the surface hydrates and the
     operator's retry lands rather than failing identically forever. */
  const moveDealStage = useCallback(
    (id: string, stage: Stage, by = "Ben"): boolean => {
      const prior = state.deals.find((d) => d.id === id);
      if (!prior) {
        /* Don't dispatch a no-op. Distinguish the two misses honestly: an
           unloaded domain is recoverable (request it), an unknown id is not. */
        if (!requestedDomains.inquiries) {
          requestDeskDomains(["inquiries"]);
          console.warn(
            `[DeskStore] moveInquiryStage(${id} → ${stage}) did nothing — the inquiries domain isn't loaded on this surface. Requesting it now; retry once it hydrates.`,
          );
        } else {
          console.warn(
            `[DeskStore] moveInquiryStage(${id} → ${stage}) did nothing — no inquiry with that id.`,
          );
        }
        return false;
      }
      /* `by` drives the LOCAL stageHistory display (the card's shown mover);
         the persistent cross-device activity feed must record the TRUE current
         operator — deskActor() — not the display default, mirroring
         createDeal/updateDeal/deleteDeal. Call sites pass by="Ben" as a
         display default, so `by || deskActor()` mis-attributed every non-Ben
         operator's stage move to Ben in the who-did-what trail. */
      dispatch({ type: "MOVE_STAGE", id, stage, by });
      if (prior.stage !== stage) {
        pushActivity({
          actor: deskActor(),
          action: "moved",
          target: id,
          targetType: "deal",
          detail: `${prior.stage} → ${stage}`,
          entity: prior.entity ?? undefined,
          navId: "sf-pipe",
        });
      }
      /* A same-stage re-drop is still a real, matched row — honest `true`. */
      return true;
    },
    [state.deals, deskActor, requestedDomains.inquiries, requestDeskDomains],
  );

  const addDealNote = useCallback(
    (id: string, note: string, by = "Ben") => dispatch({ type: "ADD_DEAL_NOTE", id, note, by }),
    [],
  );

  const linkDocument = useCallback(
    (dealId: string, docId: string) => dispatch({ type: "LINK_DOCUMENT", dealId, docId }),
    [],
  );

  const getDeal = useCallback(
    (id: string) => state.deals.find((d) => d.id === id),
    [state.deals],
  );

  /* ── Appointment methods — fully MOVED to appointmentsStore (useAppointments);
     all consumers repointed, so DeskStore no longer re-exposes them. ── */

  /* state.appointments → Apple Calendar (CalDAV OUT). App-global so an
     appointment created / confirmed / rescheduled / cancelled from ANY surface
     (the dialog, an Inquiry, Contacts, the confirm band) reconciles to iCloud —
     not just the confirm button. Gated like the Supabase persist effect, so
     it's a clean no-op in legacy mode; the route + a content signature make it
     idempotent, and the write-back fields are excluded from that signature so
     persisting a result can't loop. */
  /* Apple Calendar OUT reconcile MOVED to appointmentsStore (bridge). */

  /* Contact-portal self-booking drain MOVED to appointmentsStore (bridge). */

  /* ── Message methods ── */
  const createMessage = useCallback(
    (draft: Omit<Message, "id">) => {
      const msg: Message = {
        ...draft,
        id: `MSG-${String(state.nextMsgNum).padStart(4, "0")}`,
      };
      dispatch({ type: "CREATE_MESSAGE", message: msg });
      return msg;
    },
    [state.nextMsgNum],
  );

  const getMessagesForDeal = useCallback(
    (dealId: string) => state.messages.filter((m) => m.dealId === dealId),
    [state.messages],
  );

  const getMessagesForContact = useCallback(
    (contactName: string) => state.messages.filter((m) => m.contactName === contactName),
    [state.messages],
  );

  /* ── Document methods ── */
  const createDocument = useCallback(
    (subtype: DocSubtype, entity: DocEntity, contact: string, value: string, dealId?: string) => {
      /* Don't mint a legacy {TYPE}-{YYYY}-{NNN} number before the documents
         have hydrated. On a live session nextDocNum seeds to 200 and is only
         clamped past the server's real high-water mark when HYDRATE_DOCUMENTS
         lands (staggered ~2.5s to spare the pool); a mint in that window can
         collide with an existing doc under the (entity, legacy_doc_no) upsert
         key and silently overwrite it. The ref is already true off-Supabase, so
         local-dev seed minting is unaffected. Callers toast + no-op on null.
         (2026-06-25) */
      if (!docsHydratedRef.current) return undefined;
      const groupMap: Record<string, string> = {
        PF: "sales", SI: "sales", CN: "sales",
        CO: "consignments", CI: "consignments",
        PI: "purchases", PS: "purchases",
        WO: "work", CWR: "work",
        VR: "reports", ST: "reports",
        DN: "shipping", RN: "shipping", SS: "shipping",
      };
      const typeMap: Record<string, string> = {
        PF: "Pro Forma", SI: "Sales Invoice", CN: "Credit Note",
        CO: "Consignment Out", CI: "Consignment In",
        PI: "Purchase Invoice", PS: "Purchase",
        WO: "Work Order", CWR: "CW Report",
        VR: "Valuation", ST: "Stock Take",
        DN: "Delivery Note", RN: "Return Note", SS: "Shipping Slip",
      };
      const year = new Date().getFullYear();
      const num = String(state.nextDocNum).padStart(3, "0");
      const docId = `${subtype}-${year}-${num}`;
      const doc: Document = {
        doc: docId,
        group: (groupMap[subtype] || "sales") as Document["group"],
        subtype,
        entity,
        type: typeMap[subtype] || subtype,
        contact,
        items: "—",
        val: value || "—",
        col: "blue",
        status: "Draft",
        date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short" }),
        detail: `Created from deal ${dealId || "—"}`,
        actions: ["View", "Edit", "Send"],
        /* Two-way link from birth — the inquiry back-reference the data
           layer + Goods-in-flight read. LINK_DOCUMENT also sets this, but
           setting it here keeps the doc self-consistent immediately. */
        ...(dealId ? { linkedDealId: dealId } : {}),
      };
      dispatch({ type: "CREATE_DOCUMENT", document: doc });
      /* Auto-link to deal if dealId provided */
      if (dealId) {
        dispatch({ type: "LINK_DOCUMENT", dealId, docId });
      }
      return doc;
    },
    [state.nextDocNum],
  );

  /* In-place patch — used by the DocumentsPane drag-drop attachments
     flow to push new files onto an existing doc. The documents diff
     effect picks the change up and writes it to public.documents. */
  const updateDocument = useCallback(
    (doc: string, patch: Partial<Document>) =>
      dispatch({ type: "UPDATE_DOCUMENT", doc, patch }),
    [],
  );

  /* ── Contact methods ── */
  /* Fire-and-forget Supabase mirror on contact mutations.
     Wired at the dispatch site (rather than via array-diff) so realtime
     echoes can't slip past the threshold. The drip-feed feedback storm
     that disabled the diff-effect approach is gone — we only fire when
     the user actively mutates, so realtime echoes have no extra
     mutations to chase. */
  function mirrorContactToSupabase(merged: Record<string, unknown>) {
    if (!supabaseConfigured() || !supaAuth.session) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    upsertContactToSupabase(merged as any).catch((err) =>
      console.error("[DeskStore] mirror contact", (merged as { id?: unknown }).id, err),
    );
  }

  const updateContact = useCallback(
    (id: number, patch: Record<string, unknown>) => {
      dispatch({ type: "UPDATE_CONTACT", id, patch });
      /* Compute the merged contact for mirroring. state.contacts may be
         stale by one render but the patch is what actually changed, so
         merging it over the snapshot is correct for upsert.

         When `current` is missing — typically because this updateContact
         fires in the same render as a just-dispatched CREATE_CONTACT (the
         drawer's Add flow does exactly that) — fall back to mirroring
         {id, ...patch} so the rich fields still reach Supabase. Without
         this fallback the create's minimal stub would be the only thing
         Supabase ever sees, and the realtime echo would then overwrite
         the local rich state with that stub. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const current = (state.contacts as any[]).find((c) => c.id === id);
      const merged = current ? { ...current, ...patch } : { id, ...patch };
      mirrorContactToSupabase(merged);
    },
    [state.contacts, supaAuth.session],
  );

  /* Minimal inline contact creation (brief 2026-04-19): the [+ New] dialog
     can mint a provisional row with just name + phone + flag so sellers
     never get stuck behind contact admin during a walk-in. Loose shape
     matches the rest of contactsData; Phase B replaces with a proper
     service call + KYC workflow. */
  const createContact = useCallback(
    (draft: {
      name: string;
      phone?: string;
      flag?: string;
      city?: string;
      entity?: Entity;
      leadSource?: "web_form" | "rapnet_inbound" | "trade_show" | "referral" | "manual";
      leadOwner?: string;
    }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const contacts = state.contacts as any[];
      const maxId = contacts.reduce(
        (acc, c) => (typeof c.id === "number" && c.id > acc ? (c.id as number) : acc),
        0,
      );
      const id = maxId + 1;
      /* leadSource defaults to "manual" when not explicitly set —
         keeps the Acquire card chip honest about provenance. AI
         intake paths (worker / web form / RapNet listener) pass the
         real source. leadOwner defaults to the currently-signed-in
         seller so the per-seller "My" scope in Outreach > Acquire
         picks it up immediately. */
      const leadSource = draft.leadSource ?? "manual";
      const leadOwner = draft.leadOwner ?? currentUserId;
      const contact = {
        id,
        name: draft.name,
        co: "—",
        city: draft.city ?? "—",
        flag: draft.flag ?? "",
        phone: draft.phone ?? "",
        role: "Consumer",
        roleDetail: "Private Client",
        ents: draft.entity ? [draft.entity] : [],
        vip: false,
        rev: "0 €",
        deals: 0,
        bal: "0 €",
        ai: "Provisional — created inline from [+ New] dialog.",
        status: "green",
        last: "now",
        channel: "",
        currency: "EUR",
        referrer: "",
        kyc: "L0",
        risk: "R0",
        prepay: false,
        terms: "—",
        payMethods: [],
        kycDocs: [],
        buy: [],
        sell: [],
        referrals: [],
        convos: 0,
        tickets: 0,
        memos: 0,
        /* Acquisition stage: only a genuine INBOUND lead (web form / RapNet /
           trade show / referral) starts in the Outreach → Acquire funnel as a
           "New" prospect. A MANUAL create (the "+ New Contact" drawer + the
           ContactPicker quick-add both call in with leadSource "manual") is a
           deliberate address-book entry, NOT an unqualified lead — it gets NO
           stage so it shows in the main Contacts list immediately, like the
           worker-created contacts (which carry a null stage). Hiding manual
           adds behind the prospect filter is the bug this closes. */
        acqStage: leadSource === "manual" ? undefined : "New",
        leadSource,
        leadOwner,
        creditLim: "—",
        creditUsed: "—",
        consignLim: "—",
        consignUsed: "—",
      };
      dispatch({ type: "CREATE_CONTACT", contact });
      mirrorContactToSupabase(contact);
      return id;
    },
    [state.contacts, supaAuth.session, currentUserId],
  );

  /* ── Archive / Unarchive / Hard-delete contact ──────────────────────
     Locked-pattern from briefs/delete-archive-pattern.md.
     - archiveContact() = soft delete (sets `archived: true` locally,
       sets `deleted_at = now()` in Supabase). Default for any contact
       with referenced rows. Reversible via unarchiveContact().
     - unarchiveContact() = clear the archived flag, restore to active.
     - deleteContact() = hard delete. Caller MUST first verify that
       contactReferences(id) returns zero refs. */
  /* PESSIMISTIC on the DB path: write first, only mutate local state once the
     DB confirms a row actually changed. The repo writers now THROW on a 0-row
     write (RLS-blocked / stale id), so a refused write can never masquerade as
     success — the caller gets `false` and shows an honest error, keeping the
     row. In local-only mode (no Supabase/session) local state IS the truth, so
     dispatch immediately and report success. */
  const archiveContact = useCallback(
    async (id: number): Promise<boolean> => {
      const patch = { archived: true, deletedAt: new Date().toISOString() };
      if (!supabaseConfigured() || !supaAuth.session) {
        dispatch({ type: "UPDATE_CONTACT", id, patch });
        return true;
      }
      try {
        const { softDeleteContactByLegacyId } = await import("@/lib/supabase/contactsRepo");
        await softDeleteContactByLegacyId(id);
        dispatch({ type: "UPDATE_CONTACT", id, patch });
        return true;
      } catch (err) {
        console.error("[DeskStore] archive contact", id, err);
        return false;
      }
    },
    [supaAuth.session],
  );

  const unarchiveContact = useCallback(
    async (id: number): Promise<boolean> => {
      const patch = { archived: false, deletedAt: null };
      if (!supabaseConfigured() || !supaAuth.session) {
        dispatch({ type: "UPDATE_CONTACT", id, patch });
        return true;
      }
      try {
        const { unarchiveContactByLegacyId } = await import("@/lib/supabase/contactsRepo");
        await unarchiveContactByLegacyId(id);
        dispatch({ type: "UPDATE_CONTACT", id, patch });
        return true;
      } catch (err) {
        console.error("[DeskStore] unarchive contact", id, err);
        return false;
      }
    },
    [supaAuth.session],
  );

  const deleteContact = useCallback(
    async (id: number): Promise<boolean> => {
      if (!supabaseConfigured() || !supaAuth.session) {
        dispatch({ type: "DELETE_CONTACT", id });
        return true;
      }
      try {
        const { deleteContactByLegacyId } = await import("@/lib/supabase/contactsRepo");
        await deleteContactByLegacyId(id);
        dispatch({ type: "DELETE_CONTACT", id });
        return true;
      } catch (err) {
        console.error("[DeskStore] delete contact", id, err);
        return false;
      }
    },
    [supaAuth.session],
  );

  /* Count rows that reference a contact id. Returns the breakdown so
     the UI can show "3 inquiries · 2 documents" in the danger button
     tooltip. Decides delete-vs-archive: if `total === 0`, the contact
     is safe to hard-delete; otherwise archive only. */
  const contactReferences = useCallback(
    /* `apptList` passed by the caller (from useAppointments) since appointments
       left DeskStore — keeps the delete-vs-archive appointment guard correct
       without DeskStore re-subscribing to appointment changes. */
    (id: number, apptList: Appointment[] = EMPTY_APPTS) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const deals = (state.deals as any[]).filter((d) => d.contactId === id).length;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const documents = (state.documents as any[]).filter((d) => d.counterpartyId === id || d.contactId === id).length;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const conversations = (state.conversations as any[]).filter((c) => c.contactId === id).length;
      /* Appointments link by contactId when the booking knows the contact.
         Older / portal-self-booked / name-only appointments carry just
         contactName, so fall back to a name match — a contact with a
         scheduled meeting must never be offered a permanent delete. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const targetName = (state.contacts as any[]).find((c) => c.id === id)?.name?.trim().toLowerCase();
      const appointments = apptList.filter(
        (a) =>
          a.contactId === id ||
          (typeof a.contactId !== "number" &&
            !!targetName &&
            a.contactName?.trim()?.toLowerCase() === targetName),
      ).length;
      const total = deals + documents + conversations + appointments;
      return { deals, documents, conversations, appointments, total };
    },
    [state.deals, state.documents, state.conversations, state.contacts],
  );

  /* ── Inbox archive ── */
  const archiveInbox = useCallback(
    (ticketId: string) => dispatch({ type: "ARCHIVE_INBOX", ticketId }),
    [],
  );
  const unarchiveInbox = useCallback(
    (ticketId: string) => dispatch({ type: "UNARCHIVE_INBOX", ticketId }),
    [],
  );

  /* ── NEW conversation model mutations ── */
  const createConvMessage = useCallback(
    (draft: Omit<ConversationMessage, "id">) => {
      const msg: ConversationMessage = {
        ...draft,
        id: mintConvMsgId(),
      };
      addConvMessage(msg);
      return msg;
    },
    [mintConvMsgId],
  );

  const updateConvMessage = useCallback(
    (id: string, patch: Partial<ConversationMessage>) =>
      updateMessageBridge(id, patch),
    [updateMessageBridge],
  );

  const markConvMessageRead = useCallback(
    (id: string) => markReadBridge(id),
    [markReadBridge],
  );

  const createAttachment = useCallback(
    (draft: Omit<Attachment, "id" | "createdAt"> & { createdAt?: string }) => {
      const att: Attachment = {
        ...draft,
        id: `ATT-${String(state.nextAttachNum).padStart(3, "0")}`,
        createdAt: draft.createdAt ?? new Date().toISOString(),
      };
      dispatch({ type: "CREATE_ATTACHMENT", attachment: att });
      return att;
    },
    [state.nextAttachNum],
  );

  const updateConversation = useCallback(
    (id: string, patch: Partial<Conversation>) =>
      dispatch({ type: "UPDATE_CONVERSATION", id, patch }),
    [],
  );

  /* Snooze / unsnooze — optimistic local dispatch (the row moves buckets
     instantly because getConversationBucket reads the live store) + a NARROW
     write-through. The `state` column AND `snoozed_until` column are what the
     server-side bucketer (bucketOfRow: state === "snoozed" → Snoozed) and the
     Mine/page fetch filter on, so they MUST land on the row — the whole-object
     diff-mirror skips worker-created inbound, so without this the snooze
     reverted on reload. Mirror state into the data blob too (conversationToRow
     keeps them in lock-step). Revert local state on write failure. */
  const snoozeConversation = useCallback(
    (id: string, until: string) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const prevState = conv.state;
      const prevSnooze = (conv as { snoozeUntil?: string }).snoozeUntil;
      dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { state: "snoozed", snoozeUntil: until } });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          columns: { state: "snoozed", snoozed_until: until },
          data: { state: "snoozed", snoozeUntil: until },
        }).catch((err) => {
          notifyWriteReverted("snooze this conversation", err);
          dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { state: prevState, snoozeUntil: prevSnooze } });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  const unsnoozeConversation = useCallback(
    (id: string) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const prevState = conv.state;
      const prevSnooze = (conv as { snoozeUntil?: string }).snoozeUntil;
      dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { state: "active", snoozeUntil: undefined } });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          /* conversationToRow canonicalizes "active" itself; write it plainly so
             the column matches the local dispatch + the bucketer's non-snoozed
             read. Clear snoozed_until so a past wake time can't linger. */
          columns: { state: "active", snoozed_until: null },
          data: { state: "active", snoozeUntil: null },
        }).catch((err) => {
          notifyWriteReverted("reopen this conversation", err);
          dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { state: prevState, snoozeUntil: prevSnooze } });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* ─── Send later — schedule a client send for a future time ───
     The immediate path appends a visible message and lets the outbound
     diff-effect plan + enqueue it. The SCHEDULED path must not create the
     visible message (the DB trigger stamps last_message_* / last_outbound_at
     on any 'out' insert, and previews/counters/matchers read messages — an
     unsent reply must not exist there). So this action runs the SAME pure
     planner directly, uploads the picked attachments, and enqueues a queue
     row whose next_attempt_at is the chosen time, carrying
     metadata.visible_payload = the exact messages row the worker inserts at
     dispatch. The thread's Scheduled strip renders from the queue row. */
  const scheduleClientSend = useCallback(
    async (input: {
      conversationId: string;
      draft: Omit<ConversationMessage, "id" | "createdAt">;
      sendAt: string;
      nextStep: "none" | "wait_1d" | "wait_3d" | "wait_5d" | "wait_1w";
      toName: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const conv = state.conversations.find((c) => c.id === input.conversationId);
      if (!conv) return { ok: false, error: "Conversation not found." };

      /* Submit-time clock guard (#9): the picker filters past presets only at
         render, so a preset chosen minutes later — the operator got pulled into
         a call — can already be in the past. A past next_attempt_at makes the
         worker's next poll dispatch it IMMEDIATELY, sending the very message the
         operator chose to DELAY, with no strip row to take it back. Refuse it
         here so the composer keeps the text and the operator re-picks. */
      if (new Date(input.sendAt).getTime() <= Date.now() + 30_000) {
        return { ok: false, error: "That time just passed — pick a new time." };
      }

      /* Scheduled ids live outside the CM-#### counter space (that counter
         only advances through createConvMessage renders). Uniqueness is what
         matters — the id becomes messages.legacy_id at dispatch. */
      const m: ConversationMessage = {
        ...(input.draft as ConversationMessage),
        id: `CM-sched-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: new Date().toISOString(),
      };

      const rawChannelStr = (m.channel as string | undefined) ?? "";
      if (rawChannelStr !== "email" && rawChannelStr !== "whatsapp") {
        return { ok: false, error: "Send later works for email and WhatsApp only." };
      }

      /* Same planner, same context as the outbound diff-effect. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const contact = resolveConversationContact(state.contacts, conv) as any;
      const plan = planOutbound(
        m as unknown as OutboundMessage,
        conv as unknown as OutboundConversation,
        {
          connections: connectionsRef.current,
          contact: contact as OutboundContact | null,
          priorMessages: convMsgsRef.current as unknown as OutboundMessage[],
          operatorLineScope: {
            canUseLine: canUseLineRef.current ?? undefined,
            restrictedLineIds: inboxRestrictedLineIdsRef.current,
          },
          attachmentsById: (id) => state.attachments.find((a) => a.id === id),
        },
      );
      if (plan.send.kind === "none") {
        return { ok: false, error: "Nothing to send on this thread." };
      }
      if (plan.send.kind === "unsendable" || plan.send.kind === "blocked") {
        return { ok: false, error: plan.send.reason };
      }
      const sendPlan = plan.send;

      /* Upload NOW so the files are in the bucket when the worker fires.
         On failure the schedule is refused — composer keeps everything. */
      let storedAttachments: OutboundStoredAttachment[] = [];
      if (sendPlan.attachmentsToUpload.length > 0) {
        try {
          storedAttachments = await uploadOutboundAttachments(
            sendPlan.attachmentsToUpload,
            conv.id,
          );
        } catch (err) {
          console.error("[DeskStore] scheduled attachment upload failed", err);
          return { ok: false, error: "Couldn't upload the attached file(s) — not scheduled." };
        }
      }

      /* The visible message the worker will insert at dispatch — signed body,
         same shape the immediate path writes (via the shared row builder). */
      const visibleMessage = { ...m, body: plan.signedBody };
      let visiblePayload: Record<string, unknown>;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        visiblePayload = await buildScheduledVisiblePayload(visibleMessage as any, conv as any);
      } catch (err) {
        console.error("[DeskStore] scheduled visible-payload build failed", err);
        return { ok: false, error: "Couldn't reach the send queue — not scheduled." };
      }

      /* Wake: the reply goes out at sendAt — resurface the thread then, or at
         the follow-up chase time when one is picked. wakeForSend is the ONE
         shared policy (also used by the strip + panel take-backs) so a moved or
         fired send can never compute a different wake than the one set here. */
      const wakeIso = wakeForSend(input.sendAt, input.nextStep);

      let queueId: string | null = null;
      try {
        queueId = await enqueueOutbound({
          conversationId: conv.id,
          channel: rawChannelStr,
          targetHandle: sendPlan.targetHandle,
          body: plan.signedBody,
          attachments: storedAttachments,
          credentialId: plan.credentialId,
          metadata: {
            ...(sendPlan.threadingMeta ?? {}),
            client_message_id: m.id,
            scheduled: true,
            next_step: input.nextStep,
            wake_at: wakeIso,
            to_name: input.toName,
            visible_payload: visiblePayload,
          },
          sendAt: input.sendAt,
        });
      } catch (err) {
        console.error("[DeskStore] scheduled enqueue threw", err);
      }
      if (!queueId) {
        /* Same honest split as the immediate path: a null here on a non-live
           instance is the suppress-send safety gate, NOT a queue outage — say
           so instead of the phantom-outage line the operator can't act on. */
        return {
          ok: false,
          error: shouldSuppressSend()
            ? "Not scheduled — this is the local test version, where real sends are switched off. Open the live site to schedule it."
            : "Couldn't reach the send queue — not scheduled.",
        };
      }

      /* Park the thread until the send: it leaves the active pile now (the
         operator has handled it) and resurfaces exactly when the message
         goes out — or at the chase time. Cancel un-snoozes. */
      snoozeConversation(conv.id, wakeIso);

      /* Assign-on-first-outbound parity with the immediate path (#10, Ben's
         rule 2026-07-03): whoever schedules the first answer on a still-
         unassigned thread owns it. Without this a Send-later reply silently
         diverges from an identical immediate send — the thread stays
         unassigned, the Mine scope misses it, a teammate double-handles.
         Only after the enqueue durably succeeded (queueId set), only when
         unassigned (a manual assignment or line-default stamp always wins),
         fail-closed on a null operator. Same optimistic patch + narrow
         write-through the immediate path uses. */
      const alreadyAssigned = (conv as { assignedToUserId?: string }).assignedToUserId;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const convUuid = (conv as any).uuid as string | undefined;
      if (!alreadyAssigned && currentUserId && convUuid) {
        dispatch({
          type: "UPDATE_CONVERSATION",
          id: conv.id,
          patch: { assignedToUserId: currentUserId },
        });
        patchConversationFieldsInSupabase(convUuid, {
          data: {
            assignedToUserId: currentUserId,
            assignment: { via: "outbound-sender-scheduled", at: new Date().toISOString() },
          },
        }).catch((err) => {
          console.error("[DeskStore] scheduled assign-on-send persist failed:", err);
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: { assignedToUserId: undefined },
          });
        });
      }
      return { ok: true };
    },
    [
      state.conversations,
      state.contacts,
      /* messages read via convMsgsRef (stable) — not a dep */
      state.attachments,
      snoozeConversation,
      currentUserId,
    ],
  );

  /* ─── Send-later take-backs — the ONE owner of a scheduled row's mutation
     PLUS its conversation side-effects (snooze/wake move, honest 0-row
     messaging), shared by the thread's Scheduled strip AND the Outbound queue
     panel. Before this, the panel called the bare repo mutations with none of
     the bookkeeping — a panel Cancel left the thread asleep until a now-dead
     wake, a panel Change-time never moved the wake at all, and every 0-row
     miss claimed "already sending" even when the row had in fact been
     cancelled. Routing both surfaces through here collapses that divergence.

     Each takes a minimal row shape both surfaces already hold. Snooze/wake is
     applied in-store when the conversation is loaded (always true for the
     strip; usually for the panel) and, when it isn't (a panel row for a
     paged-out thread), via a conditional DB write keyed on the row's
     conversation_id — so the thread is never left buried. On a 0-row miss the
     row's live status is probed so the caller can say the honest thing. */
  type ScheduledRowLike = {
    id: string;
    conversation_id: string;
    metadata: Record<string, unknown> | null;
    next_attempt_at: string;
    body: string;
  };
  type TakeBackResult = { ok: boolean; missReason?: TakeBackMiss; restored?: RestoredScheduledDraft };

  const findLoadedConversation = useCallback(
    (conversationKey: string) =>
      state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === conversationKey || (c as any).uuid === conversationKey,
      ),
    [state.conversations],
  );

  /* The snooze a scheduled send parked is only OURS to move if the thread is
     still snoozed to exactly the wake we stamped — a manual snooze the operator
     set afterwards must never be clobbered. Compare by INSTANT, not raw string:
     conv.snoozeUntil is the local ISO in-session but a Postgres timestamptz
     serialization after a reload ("…+00" vs "…Z"), which would never string-
     match metadata.wake_at for the same moment. */
  const scheduledSnoozeStillOurs = (
    conv: Conversation | undefined,
    wakeAt: string | null,
  ): boolean => {
    if (!wakeAt || !conv || conv.state !== "snoozed") return false;
    const snooze = (conv as { snoozeUntil?: string }).snoozeUntil;
    if (!snooze) return false;
    const cur = new Date(snooze).getTime();
    const want = new Date(wakeAt).getTime();
    return Number.isFinite(cur) && Number.isFinite(want) && cur === want;
  };

  const cancelScheduledSend = useCallback(
    async (row: ScheduledRowLike): Promise<TakeBackResult> => {
      const restored = restorableScheduledDraft(row);
      const meta = (row.metadata ?? {}) as Record<string, unknown>;
      const askConvUuid =
        meta.identityAsk === true && typeof meta.conversationUuid === "string"
          ? meta.conversationUuid
          : null;
      /* Identity-ask take-back: the pending row AND the once-EVER claim must clear
         together, or the sender strands (banner lies "asking in ~2 min", re-ask
         blocked). The release is service-role, so one atomic API route deletes the
         queued row and releases only if that delete hit; AWAIT it so the take-back
         result is honest. Normal scheduled sends keep the direct client delete. */
      const ok = askConvUuid
        ? await (async () => {
            try {
              const r = await fetch("/api/identity/cancel", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ pendingId: row.id, conversationUuid: askConvUuid }),
              });
              const j = (await r.json().catch(() => ({}))) as { ok?: boolean };
              return r.ok && j.ok === true;
            } catch {
              return false;
            }
          })()
        : await repoCancelScheduledSend(row.id);
      if (!ok) return { ok: false, missReason: await probeTakeBackMiss(row.id) };
      /* Hide it in EVERY strip immediately — a background thread strip won't get
         the DELETE over its column-filtered realtime channel (see scheduledTakebacks). */
      markScheduledTakenBack(row.id);
      const wakeAt = typeof meta.wake_at === "string" ? meta.wake_at : null;
      const conv = findLoadedConversation(row.conversation_id);
      if (conv) {
        if (scheduledSnoozeStillOurs(conv, wakeAt)) unsnoozeConversation(conv.id);
      } else if (wakeAt) {
        await moveSnoozeForScheduledSend(row.conversation_id, wakeAt, null);
      }
      return { ok: true, restored };
    },
    [findLoadedConversation, unsnoozeConversation],
  );

  const sendScheduledRowNow = useCallback(
    async (row: ScheduledRowLike): Promise<TakeBackResult> => {
      const ok = await repoSendScheduledNow(row.id);
      if (!ok) return { ok: false, missReason: await probeTakeBackMiss(row.id) };
      /* Fired now — it leaves the scheduled window this instant; drop it from
         every strip (the flip out of "scheduled" may not reach a background
         strip's filtered realtime channel). */
      markScheduledTakenBack(row.id);
      const meta = (row.metadata ?? {}) as Record<string, unknown>;
      const wakeAt = typeof meta.wake_at === "string" ? meta.wake_at : null;
      /* It goes out within seconds — move the wake to what "sent now" means:
         a follow-up chase from today, or just reopen as it sends. */
      const newWake =
        meta.next_step && meta.next_step !== "none"
          ? wakeForSend(new Date().toISOString(), meta.next_step as string)
          : null;
      const conv = findLoadedConversation(row.conversation_id);
      if (conv) {
        if (scheduledSnoozeStillOurs(conv, wakeAt)) {
          if (newWake) snoozeConversation(conv.id, newWake);
          else unsnoozeConversation(conv.id);
        }
      } else if (wakeAt) {
        await moveSnoozeForScheduledSend(row.conversation_id, wakeAt, newWake);
      }
      return { ok: true };
    },
    [findLoadedConversation, snoozeConversation, unsnoozeConversation],
  );

  const rescheduleScheduledRow = useCallback(
    async (row: ScheduledRowLike, newSendAtIso: string): Promise<TakeBackResult> => {
      const meta = (row.metadata ?? {}) as Record<string, unknown>;
      const oldWake = typeof meta.wake_at === "string" ? meta.wake_at : null;
      const newWake = wakeForSend(newSendAtIso, (meta.next_step as string) ?? "none");
      const ok = await repoRescheduleScheduledSend(row.id, newSendAtIso, {
        ...meta,
        wake_at: newWake,
      });
      if (!ok) return { ok: false, missReason: await probeTakeBackMiss(row.id) };
      const conv = findLoadedConversation(row.conversation_id);
      if (conv) {
        if (scheduledSnoozeStillOurs(conv, oldWake)) snoozeConversation(conv.id, newWake);
      } else if (oldWake) {
        await moveSnoozeForScheduledSend(row.conversation_id, oldWake, newWake);
      }
      return { ok: true };
    },
    [findLoadedConversation, snoozeConversation],
  );

  /* Close / archive / reopen — the lifecycle moves behind the `d` and `x`
     shortcuts, the panel's "✓ Mark closed" and every undo chip. Optimistic
     local dispatch + the SAME narrow write-through as snooze: these moves
     only lived in local state before, and the whole-object diff-mirror skips
     worker-created inbound (99% of the real inbox), so a close/archive
     silently REVERTED on reload — the top trust bug of the 2026-07-02 audit.
     Closing also stamps `owes:"them"` (the documented "manual Caught up tap"
     contract) so the ball-in-court roll-up agrees with the manual move; a
     restore passes the captured previous owes back via `opts.owes`. */
  const setConversationLifecycle = useCallback(
    (
      id: string,
      nextState: "active" | "closed" | "archived" | "snoozed",
      opts?: { owes?: "us" | "them" | null; snoozeUntil?: string | null },
    ): { prevState?: string; prevOwes?: "us" | "them"; prevSnoozeUntil?: string } | undefined => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return undefined;
      const prevState = conv.state;
      const prevOwes = conv.owes;
      const prevSnoozeUntil = (conv as { snoozeUntil?: string }).snoozeUntil;
      /* Closing/archiving hands the ball back ("them") unless the caller
         restores an explicit value; reopening leaves owes untouched unless
         told (so an undo can put the exact prior state back). */
      const owesProvided = opts && "owes" in opts;
      const nextOwes = owesProvided
        ? opts?.owes
        : nextState === "closed" || nextState === "archived"
          ? ("them" as const)
          : undefined;
      const nextSnooze = nextState === "snoozed" ? (opts?.snoozeUntil ?? undefined) : undefined;
      const patch: Partial<Conversation> = { state: nextState, snoozeUntil: nextSnooze };
      if (owesProvided || nextState === "closed" || nextState === "archived") {
        patch.owes = (nextOwes ?? undefined) as Conversation["owes"];
      }
      dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        const dataPatch: Record<string, unknown> = {
          state: nextState,
          snoozeUntil: nextSnooze ?? null,
        };
        if (owesProvided || nextState === "closed" || nextState === "archived") {
          dataPatch.owes = nextOwes ?? null;
        }
        patchConversationFieldsInSupabase(uuid, {
          columns: { state: nextState, snoozed_until: nextSnooze ?? null },
          data: dataPatch,
        }).catch((err) => {
          notifyWriteReverted("move this conversation", err);
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: { state: prevState, owes: prevOwes, snoozeUntil: prevSnoozeUntil },
          });
        });
      }
      return { prevState, prevOwes, prevSnoozeUntil };
    },
    [state.conversations, supaAuth.session],
  );

  /* Phase 6: dismiss the auto-draft banner (Accept or Dismiss clicked).
     Clears aiDraft locally AND null-patches it on the row by uuid — the old
     comment claimed the diff-mirror would persist it, but that mirror skips
     worker-created inbound, exactly where every real aiDraft lives, so a
     dismissed draft re-pinned on any other device. Fire-and-forget: the
     per-browser consumed-set still covers the failure window. */
  const dismissAiDraft = useCallback(
    (conversationId: string) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === conversationId || (c as any).uuid === conversationId,
      );
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv?.id ?? conversationId,
        patch: { aiDraft: undefined },
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any)?.uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, { data: { aiDraft: null } }).catch((err) =>
          console.warn("[DeskStore] dismissAiDraft persist failed:", err),
        );
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* inbox-ai-deal-memory later slices — durable dismiss/consume of a
     proactive proposal, keyed on its stable anchor (PERS-2/3, AC-10/12).
     Same narrow-write discipline as assignConversation: optimistic
     local patch, one-row jsonb merge by uuid (lands on worker-created
     rows), and REVERT + visible error when the write fails — a
     dismissal must never look saved when it isn't. */
  const recordAiProposalAction = useCallback(
    (
      conversationId: string,
      key: string,
      action: "dismissed" | "consumed",
      onRevert?: () => void,
    ) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === conversationId || (c as any).uuid === conversationId,
      );
      if (!conv) return;
      const prev = (conv as { aiProposalActions?: Record<string, AiProposalAction> })
        .aiProposalActions;
      const next = withProposalAction(prev, key, action, new Date().toISOString());
      /* Approval spine (control room Phase 2): a consume/dismiss on a mapped
         proposal kind is a judgement on the agent that proposed it. Fire-and-
         forget — feedback must never block the operator's action. Unmapped
         keys (ask cards etc.) emit nothing. */
      const reportsFeedback =
        key.startsWith("chase:") || key.startsWith("offer:") || key.startsWith("movement:");
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { aiProposalActions: next } as Partial<Conversation>,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          data: { aiProposalActions: next },
        })
          .then(() => {
            /* Report the judgement AFTER the action persists, so the server can
               read conversations.data.aiProposalActions[key] and derive the
               outcome authoritatively (the browser no longer asserts it). */
            if (reportsFeedback) {
              void fetch("/api/agents/feedback", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ sourceKey: key }),
              }).catch(() => {});
            }
          })
          .catch((err) => {
          notifyWriteReverted("save this AI suggestion choice", err);
          /* Surgical revert: undo ONLY this key on the CURRENT map —
             restoring the call-time snapshot wiped every action recorded
             since (review: dismissing B was lost when A's write failed). */
          const cur = deskStateRef.current.conversations.find(
            (c) => c.id === conv.id,
          ) as { aiProposalActions?: Record<string, AiProposalAction> } | undefined;
          const curMap = cur?.aiProposalActions;
          /* Key re-recorded or already gone meanwhile — leave it alone. */
          if (!curMap || curMap[key]?.action !== action) return;
          const reverted: Record<string, AiProposalAction> = { ...curMap };
          if (prev && prev[key]) reverted[key] = prev[key];
          else delete reverted[key];
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: { aiProposalActions: reverted } as Partial<Conversation>,
          });
          onRevert?.();
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* Undo path for an acted proposal (born-from undo, movement revert):
     REMOVE the key so the card may honestly return. Same optimistic +
     narrow-write + surgical-revert discipline as recording. */
  const clearAiProposalAction = useCallback(
    (conversationId: string, key: string) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === conversationId || (c as any).uuid === conversationId,
      );
      if (!conv) return;
      const prev = (conv as { aiProposalActions?: Record<string, AiProposalAction> })
        .aiProposalActions;
      if (!prev || !(key in prev)) return;
      const prevEntry = prev[key];
      const next: Record<string, AiProposalAction> = { ...prev };
      delete next[key];
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { aiProposalActions: next } as Partial<Conversation>,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          data: { aiProposalActions: next },
        }).catch((err) => {
          notifyWriteReverted("restore this AI suggestion", err);
          const cur = deskStateRef.current.conversations.find(
            (c) => c.id === conv.id,
          ) as { aiProposalActions?: Record<string, AiProposalAction> } | undefined;
          const curMap = cur?.aiProposalActions ?? {};
          if (key in curMap) return; // re-recorded meanwhile — leave it
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: {
              aiProposalActions: { ...curMap, [key]: prevEntry },
            } as Partial<Conversation>,
          });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* Team-inbox v1 (brief team-inbox.md, locked 2026-05-17). Optimistic local
     dispatch + NARROW write-through. assignedToUserId lives in the `data` jsonb
     (the "Mine" scope filters on data->>assignedToUserId), and the whole-object
     diff-mirror it used to rely on skips worker-created inbound — exactly the
     routed inbound this feature targets — so ownership reverted on reload. Write
     null explicitly on unassign so the column reads null, not a stale id. */
  const assignConversation = useCallback(
    (id: string, userId: string | null) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const prevAssigned = (conv as { assignedToUserId?: string }).assignedToUserId;
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { assignedToUserId: userId ?? undefined },
      });
      if (userId !== prevAssigned) {
        pushActivity({
          actor: deskActor(),
          action: userId ? "assigned" : "unassigned",
          target: conv.id,
          targetType: "conversation",
          detail: userId ? `→ ${ownerDisplayName(userId)}` : undefined,
          entity: legalEntityOf(conv.primaryEntity),
          navId: "inbox",
        });
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          data: {
            assignedToUserId: userId ?? null,
            /* Provenance stamp — distinguishes a human pick from the
               line-default trigger / creator / outbound-sender stamps. */
            assignment: { via: "manual", at: new Date().toISOString() },
          },
        }).catch((err) => {
          notifyWriteReverted("reassign this conversation", err);
          dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { assignedToUserId: prevAssigned } });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* Team-inbox v1 merge (brief team-inbox.md, locked 2026-05-18).
     Logical merge: the SOURCE points at the target via mergedIntoId.
     No message rows are reparented — fully reversible. Rides the
     conversations→Supabase diff-mirror via the whole-object `data`
     column, so no migration / repo work. */
  const mergeConversation = useCallback(
    async (sourceId: string, targetId: string): Promise<boolean> => {
      if (sourceId === targetId) return false;
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === sourceId || (c as any).uuid === sourceId,
      );
      if (!conv) return false;
      /* Cycle guard: refuse if the target is already (transitively) merged
         into the source. Folding them would make each thread claim the other
         and hide BOTH from the inbox until Unmerge. Walk the target's merge
         chain; bail if it reaches the source. The `seen` set also stops an
         infinite loop on any pre-existing corrupt cycle. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sourceKeys = new Set([conv.id, (conv as any).uuid].filter(Boolean));
      const seen = new Set<string>();
      let cursor: string | undefined = targetId;
      while (cursor && !seen.has(cursor)) {
        if (sourceKeys.has(cursor)) return false;
        seen.add(cursor);
        const next = state.conversations.find(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (c) => c.id === cursor || (c as any).uuid === cursor,
        );
        cursor = next
          ? (next as { mergedIntoId?: string }).mergedIntoId
          : undefined;
      }
      const prevMerged = (conv as { mergedIntoId?: string }).mergedIntoId;
      const prevMergedAt = (conv as { mergedAt?: string }).mergedAt;
      /* Stamp WHEN the fold happened. The inbox uses this as the baseline that
         distinguishes a genuine post-fold customer reply (must resurface, else
         it's silently lost) from a thread that merely already needed action when
         it was folded (stays hidden). */
      const mergedAt = new Date().toISOString();
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { mergedIntoId: targetId, mergedAt },
      });
      pushActivity({
        actor: deskActor(),
        action: "merged",
        target: conv.id,
        targetType: "conversation",
        detail: `into ${targetId}`,
        entity: legalEntityOf(conv.primaryEntity),
        navId: "inbox",
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        try {
          await patchConversationFieldsInSupabase(uuid, {
            data: { mergedIntoId: targetId, mergedAt },
          });
          return true;
        } catch (err) {
          notifyWriteReverted("merge these conversations", err);
          dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { mergedIntoId: prevMerged, mergedAt: prevMergedAt } });
          return false;
        }
      }
      /* Local-only conversation (no server row to persist) — the optimistic
         local update IS the complete state, so the merge genuinely happened. */
      return true;
    },
    [state.conversations, supaAuth.session],
  );
  const unmergeConversation = useCallback(
    (sourceId: string) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === sourceId || (c as any).uuid === sourceId,
      );
      if (!conv) return;
      const prevMerged = (conv as { mergedIntoId?: string }).mergedIntoId;
      const prevMergedAt = (conv as { mergedAt?: string }).mergedAt;
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { mergedIntoId: undefined, mergedAt: undefined },
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          data: { mergedIntoId: null, mergedAt: null },
        }).catch((err) => {
          notifyWriteReverted("un-merge this conversation", err);
          dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { mergedIntoId: prevMerged, mergedAt: prevMergedAt } });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* ─── Inbound triage mutations (brief §9, locked 2026-04-22) ───
     Per-category actions the row surfaces on hover. Each one is a
     thin wrapper over UPDATE_CONVERSATION / UPDATE_CONTACT so the
     store stays lean. Backend endpoints that ultimately replace
     these should preserve the same semantics (see brief §9.7). */

  /* Entity-scoped decline templates. Defaults match the wording
     locked in brief §9.4 — no personal signature, entity-only,
     explicit "please stop" ask. Editable per entity in Settings
     once the triage Settings panel ships (see open items). */
  const DECLINE_TEMPLATES: Record<string, string> = {
    br: "Thank you for reaching out. SampleTradingCo is not accepting new supplier offers at this time. Please be so kind as to not send us any stock or offers in future, and remove us from your lead list.\n\nBest regards,\nSampleTradingCo BV",
    oj: "Thank you for reaching out. SampleJewelryCo is not accepting new supplier offers at this time. Please be so kind as to not send us any stock or offers in future, and remove us from your lead list.\n\nBest regards,\nSampleJewelryCo BV",
    aa: "Thank you for reaching out. Antwerp Ateliers is not accepting new supplier offers at this time. Please be so kind as to not send us any stock or offers in future, and remove us from your lead list.\n\nBest regards,\nAntwerp Ateliers",
    au: "Thank you for reaching out. Auctions is not accepting new supplier offers at this time. Please be so kind as to not send us any stock or offers in future, and remove us from your lead list.\n\nBest regards,\nAuctions",
    aj: "Thank you for reaching out. Ajediam is not accepting new supplier offers at this time. Please be so kind as to not send us any stock or offers in future, and remove us from your lead list.\n\nBest regards,\nAjediam",
    gd: "Thank you for reaching out. SampleRetailCo is not accepting new supplier offers at this time. Please be so kind as to not send us any stock or offers in future, and remove us from your lead list.\n\nBest regards,\nSampleRetailCo",
  };

  /* Entity-scoped polite "take us off your mailing list" templates — the
     newsletter / marketing-blast sibling of DECLINE_TEMPLATES (Ben's #3 button,
     2026-06-05). Asks to be removed from a mailing list rather than declining a
     supplier offer. Editable per entity in Settings alongside the decline copy. */
  const UNSUBSCRIBE_TEMPLATES: Record<string, string> = {
    br: "Thank you for your message. Could you please remove this address from your mailing list? We would prefer not to receive further newsletters or promotional emails. We appreciate it.\n\nBest regards,\nSampleTradingCo BV",
    oj: "Thank you for your message. Could you please remove this address from your mailing list? We would prefer not to receive further newsletters or promotional emails. We appreciate it.\n\nBest regards,\nSampleJewelryCo BV",
    aa: "Thank you for your message. Could you please remove this address from your mailing list? We would prefer not to receive further newsletters or promotional emails. We appreciate it.\n\nBest regards,\nAntwerp Ateliers",
    au: "Thank you for your message. Could you please remove this address from your mailing list? We would prefer not to receive further newsletters or promotional emails. We appreciate it.\n\nBest regards,\nAuctions",
    aj: "Thank you for your message. Could you please remove this address from your mailing list? We would prefer not to receive further newsletters or promotional emails. We appreciate it.\n\nBest regards,\nAjediam",
    gd: "Thank you for your message. Could you please remove this address from your mailing list? We would prefer not to receive further newsletters or promotional emails. We appreciate it.\n\nBest regards,\nSampleRetailCo",
  };

  /* Send the canned decline reply on an industry_outreach (or any)
     conversation. Marks `declinedAt`, adds "noise" tag if missing,
     and sets the sender's trust tier to "first_contact" since we
     DID reply (even if just to decline). Uses the existing
     createConvMessage wrapper so ID generation + nextConvMsgNum
     bookkeeping happens in one place. */
  const declineConversation = useCallback(
    (id: string, kind: "decline" | "unsubscribe" = "decline") => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const templates = kind === "unsubscribe" ? UNSUBSCRIBE_TEMPLATES : DECLINE_TEMPLATES;
      const template = templates[conv.primaryEntity] ?? templates[legalEntityOf(conv.primaryEntity)] ?? templates.br;
      const now = new Date().toISOString();
      createConvMessage({
        conversationId: id,
        direction: "out",
        visibility: "client",
        channel: conv.primaryChannel,
        sellerLineId: conv.sellerLineId,
        fromUserId: currentUserId,
        body: template,
        createdAt: now,
      });
      const nextTags = Array.from(new Set([...(conv.tags ?? []), "noise"]));
      const prevTags = conv.tags;
      const prevDeclinedAt = (conv as { declinedAt?: string }).declinedAt;
      const prevConfirmed = (conv as { categoryConfirmed?: boolean }).categoryConfirmed;
      const prevLastOutbound = (conv as { lastOutboundAt?: string }).lastOutboundAt;
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: {
          declinedAt: now,
          tags: nextTags,
          categoryConfirmed: true,
          lastOutboundAt: now,
        },
      });
      pushActivity({
        actor: deskActor(),
        action: kind === "unsubscribe" ? "unsubscribed" : "declined",
        target: conv.id,
        targetType: "conversation",
        entity: legalEntityOf(conv.primaryEntity),
        navId: "inbox",
      });
      /* Persist the conversation-row side of the decline: the noise `tags`
         column (bucketer reads it → moves the thread to Noise), plus declinedAt
         / categoryConfirmed / lastOutboundAt / tags in the data jsonb. The
         outbound reply message + the sender trust-tier bump are separate paths
         (createConvMessage / mirrorContactToSupabase below) — only the
         conversation fields go here. The whole-object diff-mirror skipped these
         worker rows, so the decline reverted on reload. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          columns: { tags: nextTags },
          data: { declinedAt: now, categoryConfirmed: true, lastOutboundAt: now, tags: nextTags },
        }).catch((err) => {
          notifyWriteReverted("decline this conversation", err);
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: {
              declinedAt: prevDeclinedAt,
              tags: prevTags,
              categoryConfirmed: prevConfirmed,
              lastOutboundAt: prevLastOutbound,
            },
          });
        });
      }
      /* Numeric-id WRITE path: the UPDATE_CONTACT dispatch + Supabase mirror
         key on the legacy numeric id, which uuid-only contacts lack. Bumping
         trust for a uuid-only contact needs the contact-update path widened to
         uuid ids (UPDATE_CONTACT id: number→string) + a uuid-aware contactsRepo
         upsert — backend follow-up tracked in the contact-identity-uuid HANDOFF. */
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const contact = state.contacts.find((c: any) => c.id === conv.contactId);
      if (contact && (contact as any).trustTier !== "known") {
        dispatch({
          type: "UPDATE_CONTACT",
          id: conv.contactId,
          patch: { trustTier: "first_contact" },
        });
        mirrorContactToSupabase({ ...contact, trustTier: "first_contact" });
      }
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
    [state.conversations, state.contacts, currentUserId, DECLINE_TEMPLATES, UNSUBSCRIBE_TEMPLATES, createConvMessage, supaAuth.session],
  );

  /* Per-contact mute. Future inbound from a muted sender is auto-
     routed to Noise (reducer/bucketer reads contact.muted). No
     reply is sent. Reversible. */
  const muteContact = useCallback(
    (contactId: number, muted: boolean) => {
      dispatch({ type: "UPDATE_CONTACT", id: contactId, patch: { muted } });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const current = (state.contacts as any[]).find((c) => c.id === contactId);
      if (current) mirrorContactToSupabase({ ...current, muted });
    },
    [state.contacts, supaAuth.session],
  );

  /* Per-contact block — destructive. Used by "Mark real spam" and
     the per-row Block action. Hides all conversations with this
     sender. Reversible from a Blocked list in Settings. */
  const blockContact = useCallback(
    (contactId: number, blocked: boolean) => {
      dispatch({ type: "UPDATE_CONTACT", id: contactId, patch: { blocked } });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const current = (state.contacts as any[]).find((c) => c.id === contactId);
      if (current) mirrorContactToSupabase({ ...current, blocked });
    },
    [state.contacts, supaAuth.session],
  );

  /* ─── STEP 4 noise learning loop (briefs/inbox-classification-model.md §4) ─
     Teach / un-teach that a message TYPE is noise for one contact. Both write
     contact.noisePatterns (a plain object on the rehydrated contact); the
     contactsRepo round-trips it into data.noisePatterns jsonb, which the worker
     reads next triage to pre-classify repeats — no new table, no migration.
     Both go through updateContact so they inherit its dispatch + immediate
     Supabase mirror (persists across reload). Computing the next patterns off
     the current snapshot keeps the whole map on the row, never a single key. */
  const teachContactNoise = useCallback(
    (contactId: number, kind: string) => {
      if (!kind) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const current = (state.contacts as any[]).find((c) => c.id === contactId);
      const next = withNoisePattern(getNoisePatterns(current), kind);
      updateContact(contactId, { noisePatterns: next });
    },
    [state.contacts, updateContact],
  );

  const clearContactNoise = useCallback(
    (contactId: number, kind: string) => {
      if (!kind) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const current = (state.contacts as any[]).find((c) => c.id === contactId);
      const next = withoutNoisePattern(getNoisePatterns(current), kind);
      updateContact(contactId, { noisePatterns: next });
    },
    [state.contacts, updateContact],
  );

  /* "Real lead, promote" — the seller disagrees with the AI's
     industry_outreach or bs_lookalike call. Clear the category
     (treat as real_lead), drop the noise tag if present, mark
     confirmed. Triggers trust-tier promotion too because promoting
     a sender to real_lead is an implicit vote of confidence. */
  /* ─── Sender standing (brief inbox-sender-standing, 2026-07-08) ───
     The WHO axis, parallel to the worker's verdict. Three actions:
     human flip (sticky), background auto-stamp (guarded server-side so it
     can never clobber a human flip — spar race finding), and the
     presentation-only promo un-mute. None of them touch the worker's
     ai_classification.verdict or per-message actionability (contract INV-3). */
  const setSenderStanding = useCallback(
    (id: string, value: SenderStandingValue | null) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const prevStanding =
        (conv as { senderStanding?: SenderStanding | null }).senderStanding ?? null;
      const next: SenderStanding | null = value
        ? {
            value,
            origin: "human",
            at: new Date().toISOString(),
            reasons: ["set by you"],
          }
        : null;
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { senderStanding: next } as unknown as Partial<Conversation>,
      });
      /* Persist into the data jsonb (null clears the key → "Let AI decide"
         re-derives on next open). No success toast (FORB-1) — the chip
         changing is the feedback; failure reverts + tells the truth. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          data: { senderStanding: next },
        }).catch((err) => {
          notifyWriteReverted("update how this sender is treated", err);
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: { senderStanding: prevStanding } as unknown as Partial<Conversation>,
          });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  const autoStampSenderStanding = useCallback(
    (id: string, derived: { value: SenderStandingValue; reasons: string[] }) => {
      if (derived.value === "new") return; // absence IS "new" — never stamp it
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const cur =
        (conv as { senderStanding?: SenderStanding | null }).senderStanding ?? null;
      if (cur?.origin === "human") return; // sticky human flip
      if (cur?.origin === "auto" && cur.value === derived.value) return; // idempotent
      const standing: SenderStanding = {
        value: derived.value,
        origin: "auto",
        at: new Date().toISOString(),
        reasons: derived.reasons,
      };
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { senderStanding: standing } as unknown as Partial<Conversation>,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        stampSenderStandingAuto(uuid, standing)
          .then((written) => {
            if (!written) {
              /* Guarded out — a human flip (this tab lost the race) or a
                 concurrent stamp won. Restore what we had; the realtime echo
                 delivers the winner. Silent: background bookkeeping. */
              dispatch({
                type: "UPDATE_CONVERSATION",
                id: conv.id,
                patch: { senderStanding: cur } as unknown as Partial<Conversation>,
              });
            }
          })
          .catch(() => {
            dispatch({
              type: "UPDATE_CONVERSATION",
              id: conv.id,
              patch: { senderStanding: cur } as unknown as Partial<Conversation>,
            });
          });
      }
    },
    [state.conversations, supaAuth.session],
  );

  const setPromoUnmuted = useCallback(
    (conversationId: string, messageIds: string[], shown: boolean) => {
      if (messageIds.length === 0) return;
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === conversationId || (c as any).uuid === conversationId,
      );
      if (!conv) return;
      const prevMap =
        (conv as { senderStandingPromoUnmuted?: Record<string, boolean> })
          .senderStandingPromoUnmuted ?? {};
      const next: Record<string, boolean> = { ...prevMap };
      /* Muted is the default, so re-folding DELETES keys instead of writing
         false tombstones — the map only ever holds `true` entries, which
         keeps it far from the cap and makes a re-fold shrink it. A re-shown
         id is deleted first so it re-enters at the newest insertion
         position (the cap below evicts oldest-first). */
      for (const id of messageIds) {
        delete next[id];
        if (shown) next[id] = true;
      }
      /* Cap the map so the jsonb can't grow unbounded (mirrors the
         aiProposalActions cap-on-write rule): keep the newest 200 keys.
         Insertion order is only guaranteed for NON-numeric string keys —
         message ids are uuids / prefixed strings today; a bare-integer id
         scheme would break oldest-first eviction. */
      const keys = Object.keys(next);
      if (keys.length > 200) {
        for (const k of keys.slice(0, keys.length - 200)) delete next[k];
      }
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { senderStandingPromoUnmuted: next } as unknown as Partial<Conversation>,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          data: { senderStandingPromoUnmuted: next },
        }).catch((err) => {
          notifyWriteReverted(
            shown ? "show these messages again" : "set these messages aside",
            err,
          );
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: { senderStandingPromoUnmuted: prevMap } as unknown as Partial<Conversation>,
          });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  const promoteConversationCategory = useCallback(
    (id: string) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const prevTags = conv.tags;
      const prevCategory = conv.category;
      const prevConfirmed = (conv as { categoryConfirmed?: boolean }).categoryConfirmed;
      const nextTags = (conv.tags ?? []).filter((t) => t !== "noise");
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: {
          category: "real_lead",
          categoryConfirmed: true,
          tags: nextTags,
        },
      });
      /* Persist category + categoryConfirmed (the override the bucketer reads via
         effectiveCategory) in the data jsonb, AND the noise-stripped `tags` on
         the real column — the server bucketer (fetchInboxBucketCounts) selects
         `tags` and `data->>category`/`data->>categoryConfirmed` directly, so all
         three must land for the row to actually leave Noise for teammates / on
         reload. The whole-object diff-mirror skipped worker rows, so this move
         reverted. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          columns: { tags: nextTags },
          data: { category: "real_lead", categoryConfirmed: true, tags: nextTags },
        }).catch((err) => {
          notifyWriteReverted("re-file this conversation", err);
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: { category: prevCategory, categoryConfirmed: prevConfirmed, tags: prevTags },
          });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* "Move to Noise" — opposite of promote. Confirms the AI's
     classification and pushes the row out of Needs action. Used
     on bs_lookalike when Ben agrees it's not a real lead, without
     wanting to outright block the sender. */
  const demoteConversationCategory = useCallback(
    (id: string) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const prevTags = conv.tags;
      const prevCategory = conv.category;
      const prevConfirmed = (conv as { categoryConfirmed?: boolean }).categoryConfirmed;
      const nextCategory = conv.category ?? "industry_outreach";
      const nextTags = Array.from(new Set([...(conv.tags ?? []), "noise"]));
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: {
          category: nextCategory,
          categoryConfirmed: true,
          tags: nextTags,
        },
      });
      /* Mirror of promote: persist the confirmed category + the noise-added
         `tags` column + the data mirror so the demote lands server-side and the
         row stays in Noise on reload / for teammates. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          columns: { tags: nextTags },
          data: { category: nextCategory, categoryConfirmed: true, tags: nextTags },
        }).catch((err) => {
          notifyWriteReverted("re-file this conversation", err);
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: { category: prevCategory, categoryConfirmed: prevConfirmed, tags: prevTags },
          });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* "Mark real spam" — destructive. Closes the conversation,
     blocks the sender, records the classification. Reversible
     from Settings → Blocked senders (future Settings panel). */
  const markConversationRealSpam = useCallback(
    (id: string): { blockedContact: boolean } => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return { blockedContact: false };
      const prevCategory = conv.category;
      const prevConfirmed = conv.categoryConfirmed;
      const prevState = conv.state;
      const prevOwes = conv.owes;
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: {
          category: "real_spam",
          categoryConfirmed: true,
          state: "closed",
          owes: "them",
        },
      });
      /* NARROW write-through — the confirmed real_spam verdict + the close must
         land on the row itself (the server bucketer reads data->>category /
         categoryConfirmed and the state column), else the thread bounced back
         out of Spam on reload for every worker-created row. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, {
          columns: { state: "closed" },
          data: { category: "real_spam", categoryConfirmed: true, state: "closed", owes: "them" },
        }).catch((err) => {
          notifyWriteReverted("mark this as spam", err);
          dispatch({
            type: "UPDATE_CONVERSATION",
            id: conv.id,
            patch: {
              category: prevCategory,
              categoryConfirmed: prevConfirmed,
              state: prevState,
              owes: prevOwes,
            },
          });
        });
      }
      /* Numeric-id WRITE path (see the trust-tier note above): blocking a
         uuid-only contact needs the UPDATE_CONTACT id widened + a uuid-aware
         upsert. Backend follow-up tracked in the contact-identity-uuid HANDOFF.
         Report honestly whether a durable sender-block actually happened so the
         caller's toast can tell the truth (an unlinked sender gets NO block —
         only the conversation itself is filed as spam). */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const target = (state.contacts as any[]).find((c) => c.id === conv.contactId);
      if (target) {
        dispatch({
          type: "UPDATE_CONTACT",
          id: conv.contactId,
          patch: { blocked: true },
        });
        mirrorContactToSupabase({ ...target, blocked: true });
        return { blockedContact: true };
      }
      return { blockedContact: false };
    },
    [state.conversations, state.contacts, supaAuth.session],
  );

  /* v3 copilot — star toggle. Optimistic local flip + a NARROW Supabase
     write-through. The local dispatch drives the live `starred` the inbox row
     reads (via getConversation) and the open-thread header, so the star
     responds instantly. The write-through is what was MISSING: the whole-object
     upsert diff-mirror skips worker-created inbound rows (autoCreatedByWorker),
     so on real inbound mail the star never reached Supabase — it neither
     persisted nor (no DB write → no realtime refresh) repainted, which read to
     the operator as "starring is broken". setConversationStarred targets the
     one `data.starred` field by uuid and lands on those rows too. */
  const toggleConversationStar = useCallback(
    (id: string) => {
      /* Match tolerantly on legacy id OR uuid — the keyboard shortcut passes
         the open thread's id, which can be the uuid for worker-imported rows. */
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const prev = !!conv.starred;
      const next = !prev;
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { starred: next },
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        setConversationStarredInSupabase(uuid, next).catch((err) => {
          notifyWriteReverted("star this conversation", err);
          /* The write is fire-and-forget on top of the optimistic flip — if it
             rejects (RLS, network, constraint) snap the local state back to the
             pre-toggle value so the star reflects truth instead of reading as
             stuck until a silent realtime echo / reload flips it back. */
          dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { starred: prev } });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  /* Phase 10 — releaseTrust patcher. Reads the current Conversation's
     trust object (falling back to DEFAULT_RELEASE_TRUST so the first
     flip doesn't clobber the other two flags), merges the incoming
     patch, and dispatches through UPDATE_CONVERSATION so there's no
     new action type for a derived field. */
  const setConversationReleaseTrust = useCallback(
    (id: string, patch: Partial<ReleaseTrust>) => {
      const conv = state.conversations.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.id === id || (c as any).uuid === id,
      );
      if (!conv) return;
      const current = conv.releaseTrust ?? DEFAULT_RELEASE_TRUST;
      const next = { ...current, ...patch };
      dispatch({
        type: "UPDATE_CONVERSATION",
        id: conv.id,
        patch: { releaseTrust: next },
      });
      /* NARROW write-through — these are durable per-thread trust settings
         (one-click release / auto-translate / auto-status). They only lived in
         local state, so every toggle silently reverted on reload for
         worker-created rows. Rollback on failure so the switch shows truth. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const uuid = (conv as any).uuid as string | undefined;
      if (supabaseConfigured() && supaAuth.session && uuid) {
        patchConversationFieldsInSupabase(uuid, { data: { releaseTrust: next } }).catch((err) => {
          notifyWriteReverted("update the trust setting", err);
          dispatch({ type: "UPDATE_CONVERSATION", id: conv.id, patch: { releaseTrust: current } });
        });
      }
    },
    [state.conversations, supaAuth.session],
  );

  const createWalkInConversation = useCallback(
    (args: {
      /* Numeric legacy contact id. Optional — a UUID-only contact (merged /
         imported, legacy_id nulled) passes `contactUuid` instead. */
      contactId?: number;
      /* Supabase contact UUID (contacts PK) — the durable link for a
         UUID-only contact that has no numeric mirror. */
      contactUuid?: string;
      /* The live WhatsApp line this thread opens on — integration_connections
         id (= conversations.credential_id), the real outbound routing pin.
         Replaces the retired sellerLineId. */
      connectionId: string;
      /* Accepts the full AllEntityId union (br/oj/gd + brand tags
         aa/aj/hd) — see the Conversation.primaryEntity comment in
         conversations.ts. */
      primaryEntity: AllEntityId;
      createdByUserId: string;
      openingNote?: string;
      primaryChannel?: Channel;
      /* The buyer/contact's reachable handle, stamped onto the thread so
         conversationToRow derives a real thread_key (`whatsapp:<digits>` /
         `email:<addr>`) instead of NULL. Without it a browser-created thread
         is keyless, and the contact's later inbound (deduped by thread_key in
         the worker) can't match it → a duplicate conversation. Pass the one
         that fits the line's channel; the forward-to-buyer flow passes
         contactWhatsapp. Mirrors the worker / inbound-voice handle stamp. */
      contactWhatsapp?: string;
      contactPhone?: string;
      contactEmail?: string;
    }) => {
      const now = new Date().toISOString();
      /* Base36 timestamp keeps the id short and globally unique without a
         counter — walk-ins are infrequent and the ordering is irrelevant
         (they sort by lastInboundAt anyway). */
      const convId = `CV-W${Date.now().toString(36).toUpperCase()}`;
      /* Default preserves original walk-in semantics (brief §2 decision 8).
         NewDialog (2026-04-19) may pass `voice` for outbound calls or
         `whatsapp` for proactive messages — any future reply on the same
         line becomes an additional connectedChannel. */
      const channel: Channel = args.primaryChannel ?? "in_person";
      /* A WhatsApp/email thread's brand comes from the LINE it opens on —
         worker parity (per-brand keying, fdb2483): the worker keys the
         customer's next inbound on this line by the line's brand, so the
         thread we mint here must carry the SAME brand or the reply forks a
         second conversation. The caller's tag stays authoritative for
         line-agnostic channels (in-person / voice / web_chat — voice keys by
         legal entity by design). `lineResolved` tracks whether we actually
         found the line: if not, we must NOT mint a 3-segment brand_key from a
         guessed brand (the worker would never adopt a wrong-brand 3-segment
         row — it only adopts brand_key-null 2-segment legacy rows), so a
         connections-miss falls back to the legacy 2-segment shape below. */
      const isBrandChannel = channel === "whatsapp" || channel === "email";
      let primaryEntity = args.primaryEntity;
      let lineResolved = !isBrandChannel;
      if (isBrandChannel) {
        const line = connections.find((x) => x.id === args.connectionId);
        if (line) {
          /* connectionKeyBrand reads the raw non-secret mirror (credentials.brand,
             populated for email too), NOT the WhatsApp-only display field — the
             shared definition every writer uses (Codex review 2026-07-11). */
          primaryEntity = connectionKeyBrand(line) as AllEntityId;
          lineResolved = true;
        }
      }
      /* Tag and seed event-type are channel-aware so the feed/context panel
         read correctly. Walk-in stays the canonical "operator opened this"
         tag for in-person; outbound call/message get their own. */
      const tagForChannel: Record<Channel, string> = {
        in_person: "walk_in",
        voice: "outbound_call",
        whatsapp: "outbound_message",
        email: "outbound_message",
        instagram: "outbound_message",
        web_chat: "walk_in",
        system: "walk_in",
        ai: "walk_in",
      };
      const eventTypeForChannel: Record<Channel, string> = {
        in_person: "walk_in_opened",
        voice: "outbound_call_opened",
        whatsapp: "outbound_message_opened",
        email: "outbound_message_opened",
        instagram: "outbound_message_opened",
        web_chat: "walk_in_opened",
        system: "walk_in_opened",
        ai: "walk_in_opened",
      };
      const defaultNoteForChannel: Record<Channel, string> = {
        in_person: "Walk-in opened — no note yet.",
        voice: "Outbound call opened — no note yet.",
        whatsapp: "Outbound message opened — no note yet.",
        email: "Outbound email opened — no note yet.",
        instagram: "Outbound message opened — no note yet.",
        web_chat: "Conversation opened — no note yet.",
        system: "Conversation opened — no note yet.",
        ai: "Conversation opened — no note yet.",
      };
      /* Auto-resolve channelId from the entity + inbound channel hint.
         The entity comes from the picked line's legal entity (primaryEntity
         is already the host legal entity for brand tags via ENTITY_META);
         the old seller-line lookup is dead. Walk-ins (in_person) attribute
         to the entity's shop channel when one exists; outbound calls /
         messages fall back to the entity's direct channel. See
         `resolveChannelId` in data/channels.ts. brief §11.5. 2026-04-22. */
      const resolvedChannelId = resolveChannelId(SEED_CHANNELS, {
        entity: ENTITY_META[primaryEntity].acctEntity,
        inboundChannel:
          channel === "in_person" || channel === "voice" || channel === "email" ||
          channel === "whatsapp" || channel === "web_chat"
            ? channel
            : undefined,
      });
      /* Stamp only the handle(s) actually supplied — a conditional, typed
         object spread first so conversationToRow can derive the thread_key,
         while undefined handles are omitted (not written as null). Spreading a
         variable (not a fresh literal) keeps TS's excess-property check off the
         Conversation literal, so no type change is needed for these de-facto
         fields conversationToRow already reads. */
      const handleFields: {
        contactWhatsapp?: string;
        contactPhone?: string;
        contactEmail?: string;
      } = {};
      if (args.contactWhatsapp?.trim()) handleFields.contactWhatsapp = args.contactWhatsapp.trim();
      if (args.contactPhone?.trim()) handleFields.contactPhone = args.contactPhone.trim();
      if (args.contactEmail?.trim()) handleFields.contactEmail = args.contactEmail.trim();
      /* Stamp the identity key onto the object AT BIRTH so it is IMMUTABLE from
         creation. Without this, a walk-in/forward row persisted this session has
         no threadKey/brandKey on its store object (those live only after a
         realtime rowToConversation hydration), so a later upsert — e.g. the
         operator retags the thread's entity before the echo lands — re-derives
         the key from the new brand and silently re-keys the live row (or 23505s
         and the widened upsert swallow discards the whole patch). Minting here,
         from the SAME shared helpers conversationToRow uses, makes the persist
         echo the key verbatim forever after (Codex review 2026-07-11). Only
         brand channels need it: voice/in-person keys carry no brand, so a retag
         can't move them. When the line didn't resolve we mint the LEGACY
         2-segment shape (no brandKey) so the worker can still adopt it. */
      const keyFields: { threadKey?: string; brandKey?: string } = {};
      if (isBrandChannel) {
        /* Select the handle field the SAME channel-aware way conversationToRow
           does (email prefers the address; whatsapp/voice/instagram prefer the
           number) so the at-birth stamp can never disagree with what the persist
           path would derive for this row — a channel-blind pick would key an
           email walk-in carrying only a phone as email:<brand>:<phone>, forking
           the customer's address-keyed reply (Claude review 2026-07-11). */
        const numberHandle = handleFields.contactWhatsapp ?? handleFields.contactPhone;
        const emailHandle = handleFields.contactEmail;
        const kh = keyHandle(
          channel,
          channel === "email"
            ? (emailHandle ?? numberHandle)
            : (numberHandle ?? emailHandle),
          phoneDigits,
        );
        if (kh) {
          if (lineResolved) {
            const bk = brandKeyFor(channel, primaryEntity, kh);
            keyFields.brandKey = bk;
            keyFields.threadKey = bk;
          } else {
            keyFields.threadKey = legacyThreadKey(channel, kh);
          }
        }
      }
      /* The operator who STARTS a thread owns it (Ben's rule, 2026-07-03): a
         conversation opened from SPRKS is assigned to its creator at birth,
         before the line-default DB trigger sees the row (that trigger only
         fills rows arriving unassigned). Same variable-spread trick as
         handleFields — assignedToUserId lives in the data jsonb, not on the
         Conversation type. Fail-closed: no resolved operator → no stamp. */
      const assignFields: Record<string, unknown> = args.createdByUserId
        ? {
            assignedToUserId: args.createdByUserId,
            assignment: { via: "creator", at: now },
          }
        : {};
      const conversation: Conversation = {
        ...handleFields,
        ...keyFields,
        ...(assignFields as Partial<Conversation>),
        id: convId,
        /* No numeric contact id when the thread is identified only by
           `contactUuid` (a merged / imported buyer). Writing 0 would let
           conversationToRow persist a real `contact_legacy_id = 0`, grouping
           unrelated UUID-only threads together — null keeps them distinct, the
           real link is `contactUuid`. Mirrors the inbound-voice path. */
        contactId: (args.contactId ?? null) as unknown as number,
        contactUuid: args.contactUuid,
        primaryEntity,
        primarySellerUserId: args.createdByUserId,
        /* connectionId is the live line link; sellerLineId is the dead
           legacy field (required by the type) — left empty on new threads. */
        connectionId: args.connectionId,
        sellerLineId: "",
        primaryChannel: channel,
        connectedChannels: [channel],
        state: "active",
        openedAt: now,
        lastInboundAt: now,
        lastOutboundAt: now,
        teamUserIds: [args.createdByUserId],
        tags: [tagForChannel[channel]],
        channelId: resolvedChannelId,
      };
      dispatch({ type: "CREATE_CONVERSATION", conversation });

      /* Seed the first internal-track message so the Conversation thread
         is never empty and the rationale is visible in ContextPanel even
         days later (C4 — same thread picks up WA reply 2 days on). */
      const seedBody = args.openingNote?.trim().length
        ? args.openingNote.trim()
        : defaultNoteForChannel[channel];
      const seedMsg: ConversationMessage = {
        /* Synchronous mint — a forward to a brand-new buyer creates this walk-in
           seed AND a forwarded record in the same handler; reading the captured
           counter for both would collide on one CM-id (see mintConvMsgId). */
        id: mintConvMsgId(),
        conversationId: convId,
        direction: "internal",
        visibility: "team",
        channel: "system",
        fromUserId: args.createdByUserId,
        eventType: eventTypeForChannel[channel],
        body: seedBody,
        createdAt: now,
      };
      addConvMessage(seedMsg);
      return conversation;
    },
    [mintConvMsgId, connections],
  );

  /* ── Inbound voice call logging (Stage 1 — caller pop) ──
     Mirrors createWalkInConversation's seed pattern, but inbound + honest about
     persistence: the existing message diff-effect mirrors new messages to
     Supabase fire-and-forget (logs failures to console only). For a caller-pop
     "Logged ✓" we must KNOW it saved — so we suppress the auto-mirror for this
     id (serverSourcedMsgIds) and AWAIT an explicit append, surfacing real
     success/failure to the pop. Idempotent on callId so a retried worker event
     never double-logs. Suggest-first: never creates an Inquiry. */
  const logInboundCall = useCallback(
    async (args: {
      callId: string;
      fromNumber: string;
      ext: string;
      status: "answered" | "missed" | "voicemail";
      durationSec?: number;
      startedAt?: string;
      contact?: Record<string, unknown> | null;
      loggedByUserId?: string;
      entityOverride?: "br" | "oj" | "gd";
      simulated?: boolean;
    }): Promise<{
      ok: boolean;
      conversationId: string;
      alreadyLogged?: boolean;
      error?: string;
    }> => {
      const line = lineForExt(args.ext) ?? lineForDialed(args.ext);
      /* An unrecognised extension must still RING (a real customer is on a real
         line the phone system knows about and this config doesn't). It must NOT
         still be LOGGED under a guessed company. This used to fall back to "oj",
         so a SampleTradingCo call on a line added to phone.systems but not yet to
         SPRKS was filed in SampleJewelryCo' books — silently, and permanently. The
         caller has to say which company it belongs to. */
      if (!line && !args.entityOverride) {
        return {
          ok: false,
          conversationId: "",
          error: "unknown line — pick the company this call belongs to before logging it",
        };
      }
      const now = args.startedAt ?? new Date().toISOString();
      const userId = args.loggedByUserId ?? currentUserId;
      /* ONLY a duplicate on `external_id` (= this callId) means THIS call already
         landed → an idempotent success. A 23505 on `legacy_id` (a CM-id clash) or
         `thread_key` (a different conversation) is a REAL, unrelated failure and
         must surface honestly — never reported as "saved". The Supabase error
         string carries the constraint name + the `Key (external_id)=…` detail. */
      const isCallIdDuplicate = (err: unknown): boolean => {
        const s = (err instanceof Error ? err.message : String(err)).toLowerCase();
        return (s.includes("23505") || s.includes("duplicate key")) && s.includes("external_id");
      };

      /* Idempotency — a DIDWW retry/reconnect (or a reload then re-log) must not
         double-log. A message that carries a server `uuid` (or a recorded
         persistedCallId) is already durable → true no-op. An unsaved local one
         (prior save failed) gets its save re-attempted, and a duplicate-key on
         that re-attempt is read as "already saved", never a placebo failure. */
      const existing = convMsgsRef.current.find(
        (m) => m.externalId === args.callId,
      );
      if (existing) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const hasServerId = !!(existing as any).uuid;
        if (persistedCallIds.current.has(args.callId) || hasServerId) {
          persistedCallIds.current.add(args.callId);
          return { ok: true, conversationId: existing.conversationId, alreadyLogged: true };
        }
        const existingConv = deskStateRef.current.conversations.find(
          (c) => c.id === existing.conversationId,
        );
        if (!existingConv) {
          return { ok: false, conversationId: existing.conversationId, error: "conversation missing" };
        }
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await appendMessageToSupabase(existing as any, existingConv as any);
          persistedCallIds.current.add(args.callId);
          return { ok: true, conversationId: existing.conversationId, alreadyLogged: true };
        } catch (err) {
          if (isCallIdDuplicate(err)) {
            persistedCallIds.current.add(args.callId);
            return { ok: true, conversationId: existing.conversationId, alreadyLogged: true };
          }
          return {
            ok: false,
            conversationId: existing.conversationId,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }

      /* The line's own entity always wins; the override only fills the gap the
         guard above already proved exists (no line, explicit pick). */
      const entity = (line?.entity ?? args.entityOverride) as AllEntityId;
      /* The line's brand IS its inbox tab (AA/AJ/HD are first-class entity
         values). A branded OJ phone line (e.g. Antwerp Ateliers) must land on
         its brand tab, not plain OJ — so stamp the conversation's primaryEntity
         with the brand when the line carries one, else the legal entity. The
         legal `entity` above still drives channel resolution + books. */
      const callPrimaryEntity = (
        line?.brand ? line.brand.toLowerCase() : entity
      ) as AllEntityId;
      const contact = args.contact ?? null;
      const contactNumericId = typeof contact?.id === "number" ? (contact.id as number) : undefined;
      const contactUuid = typeof contact?.uuid === "string" ? (contact.uuid as string) : undefined;
      const contactName =
        typeof contact?.name === "string" ? (contact.name as string) : undefined;

      /* Attach to the caller's most-recent ACTIVE conversation when we know who
         they are; otherwise open a fresh voice thread (unlinked if unknown). */
      let conv: Conversation | undefined;
      if (contact) {
        conv = deskStateRef.current.conversations
          .filter(
            (c) =>
              c.state === "active" &&
              ((contactNumericId !== undefined && c.contactId === contactNumericId) ||
                (contactUuid !== undefined && c.contactUuid === contactUuid)),
          )
          .sort((a, b) => (b.lastInboundAt ?? "").localeCompare(a.lastInboundAt ?? ""))[0];
      } else {
        /* Unknown caller — reuse the existing active unlinked voice thread for
           this number instead of spawning a duplicate. Match on the SAME
           canonical key the thread will persist under (voiceKeyHandle), NOT the
           looser last-8-digits sameNumber: the persisted thread_key is keyed by
           voiceKeyHandle, so reusing on a looser rule could merge two different
           callers that share their last 8 digits into one thread, then save it
           under a single key. Keying both layers identically keeps them honest. */
        conv = deskStateRef.current.conversations
          .filter(
            (c) =>
              c.state === "active" &&
              c.primaryChannel === "voice" &&
              !!c.unlinkedSender?.handle &&
              voiceKeyHandle(c.unlinkedSender.handle) === voiceKeyHandle(args.fromNumber),
          )
          .sort((a, b) => (b.lastInboundAt ?? "").localeCompare(a.lastInboundAt ?? ""))[0];
      }

      /* Server fallback — the in-memory list holds only the ~200 most-recent
         threads, and is EMPTY on a page that hasn't loaded conversations (once
         the domain goes lazy). A caller whose active thread isn't in memory would
         otherwise mint a DUPLICATE. So on a miss, pull the recent window + (for a
         known caller) their threads directly from Supabase and re-resolve — both
         the known (by contact) AND unknown (by voice handle) branches. When found,
         HYDRATE it into state.conversations so the reuse branch's line-stamp
         actually lands + persists (a fetched-but-unhydrated thread makes
         UPDATE_CONVERSATION a no-op → the call would miss the dialed-line filter).
         Best-effort: any failure falls through to create — no worse than before. */
      if (!conv) {
        try {
          const [recent, byContact] = await Promise.all([
            fetchConversationsFromSupabase(200, 0),
            contact
              ? fetchConversationsForContactFromSupabase(
                  contactNumericId ?? null,
                  contactUuid ?? null,
                  20,
                )
              : Promise.resolve([] as Awaited<ReturnType<typeof fetchConversationsForContactFromSupabase>>),
          ]);
          const pool = [...byContact, ...recent] as unknown as Conversation[];
          conv = contact
            ? pool
                .filter(
                  (c) =>
                    c.state === "active" &&
                    ((contactNumericId !== undefined && c.contactId === contactNumericId) ||
                      (contactUuid !== undefined && c.contactUuid === contactUuid)),
                )
                .sort((a, b) => (b.lastInboundAt ?? "").localeCompare(a.lastInboundAt ?? ""))[0]
            : pool
                .filter(
                  (c) =>
                    c.state === "active" &&
                    c.primaryChannel === "voice" &&
                    !!c.unlinkedSender?.handle &&
                    voiceKeyHandle(c.unlinkedSender.handle) === voiceKeyHandle(args.fromNumber),
                )
                .sort((a, b) => (b.lastInboundAt ?? "").localeCompare(a.lastInboundAt ?? ""))[0];
          if (conv) {
            /* Land it locally so the reuse branch (and its Supabase persist) sees it. */
            dispatch({ type: "HYDRATE_CONVERSATIONS", conversations: [conv] });
          }
        } catch (err) {
          console.warn("[DeskStore] logInboundCall server thread lookup failed (non-fatal):", err);
        }
      }

      if (!conv) {
        const channelId = resolveChannelId(SEED_CHANNELS, {
          entity: ENTITY_META[entity].acctEntity,
          inboundChannel: "voice",
        });
        conv = {
          id: `CV-V${Date.now().toString(36).toUpperCase()}`,
          /* No numeric contact id when the thread is identified only by
             `contactUuid` (uuid-only contact) or `unlinkedSender` (unknown
             caller) — writing 0 would let `conversationToRow` persist a real
             `contact_legacy_id = 0`, grouping unrelated threads. Null keeps them
             distinct (the real link is contactUuid / unlinkedSender). */
          contactId: (contactNumericId ?? null) as unknown as number,
          contactUuid,
          primaryEntity: callPrimaryEntity,
          primarySellerUserId: userId,
          sellerLineId: "",
          primaryChannel: "voice",
          connectedChannels: ["voice"],
          /* Stamp the dialed voice line (= conversations.credential_id) so the
             call filters by line in the Inbox like a WhatsApp number — mirrors
             the worker's conn-voice-<ext> stamp + migration 0176. Unknown DID
             (no resolved line) → left unstamped, hence ungated. */
          ...(line ? { connectionId: `conn-voice-${line.ext}` } : {}),
          state: "active",
          openedAt: now,
          lastInboundAt: now,
          lastOutboundAt: now,
          teamUserIds: [userId],
          tags: [
            "inbound_call",
            ...(contact ? [] : ["unmatched"]),
            /* Flag a DID that isn't in the known-line map so the call is NOT
               silently treated as a clean SampleJewelryCo call — it needs manual
               attribution before it books anywhere. */
            ...(line ? [] : ["unmatched-line"]),
          ],
          channelId,
          /* No name for an unknown caller — the inbox falls back to the number
             (handle), so distinct unknown callers stay distinguishable instead
             of all showing as one generic "Unknown caller". */
          ...(contact ? {} : { unlinkedSender: { handle: args.fromNumber } }),
        };
        dispatch({ type: "CREATE_CONVERSATION", conversation: conv });
      } else {
        /* Reuse: refresh the line this thread last arrived on (latest-line-wins,
           matching the worker's atomic restamp + email). Unknown DID → keep the
           prior stamp rather than clearing it (the thread's known-line history). */
        dispatch({
          type: "UPDATE_CONVERSATION",
          id: conv.id,
          patch: { lastInboundAt: now, ...(line ? { connectionId: `conn-voice-${line.ext}` } : {}) },
        });
      }

      const statusWord =
        args.status === "answered" ? "Answered" : args.status === "missed" ? "Missed" : "Voicemail";
      const durTxt =
        typeof args.durationSec === "number" && args.durationSec > 0
          ? ` · ${Math.floor(args.durationSec / 60)}m ${args.durationSec % 60}s`
          : "";
      const lineLabel = line?.label ?? "Unknown line";
      const callerLabel = contactName ?? args.fromNumber;
      const body = `${statusWord} call — ${callerLabel} · ${lineLabel}${durTxt}`;

      const msg: ConversationMessage = {
        /* Unique-by-construction CM-id (mintConvMsgId): the raw counter seeds
           only from THIS session's hydrated messages, so a cold session mints
           an id the DB already owns and the mirror insert 23505s (silent loss).
           The synchronous mint also survives two calls before a re-render — the
           documented invariant near nextConvMsgNum. */
        id: mintConvMsgId(),
        conversationId: conv.id,
        direction: "in",
        visibility: "team",
        channel: "voice",
        fromContactId: contactNumericId,
        eventType: "inbound_call",
        externalId: args.callId,
        body,
        createdAt: now,
        eventPayload: {
          kind: "call",
          direction: "inbound",
          status: args.status,
          ext: args.ext,
          e164: line?.e164,
          lineLabel,
          brand: line?.brand,
          entity,
          durationSec: args.durationSec,
          startedAt: now,
          fromNumber: args.fromNumber,
          contactName,
          callId: args.callId,
          /* Honest: recording needs Voice OUT (not enabled yet) — no fake URL. */
          recording: null,
          transcript: null,
          /* Test ring from the preview launcher — marks the log so it's never
             mistaken for real customer history. */
          ...(args.simulated ? { simulated: true } : {}),
        },
      };

      /* Suppress the fire-and-forget auto-mirror for this id; we persist
         explicitly below and report the real result. */
      noteServerSourcedBridge(msg.id);
      addConvMessage(msg);

      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await appendMessageToSupabase(msg as any, conv as any);
        persistedCallIds.current.add(args.callId);
        return { ok: true, conversationId: conv.id };
      } catch (err) {
        /* A duplicate-key here means the row already landed (a prior attempt) —
           that's a success, not a placebo. Otherwise the local log stands but the
           durable save genuinely failed → report it honestly. */
        if (isCallIdDuplicate(err)) {
          persistedCallIds.current.add(args.callId);
          return { ok: true, conversationId: conv.id, alreadyLogged: true };
        }
        return {
          ok: false,
          conversationId: conv.id,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    /* messages read via convMsgsRef (stable) — not a dep */
    [state.conversations, mintConvMsgId, currentUserId],
  );

  /* ── Voicemail/recording → AI summary (Stage 2) ──
     Patches a logged call's eventPayload with the transcript + AI summary so the
     call card renders it. Local dispatch only: for real calls the worker writes
     the transcript/summary to the message server-side (it owns message rows);
     the simulate path uses this to show a sample. Merges into the existing
     eventPayload so the Stage-1 call fields (status/line/etc.) survive. */
  const attachCallSummary = useCallback(
    (
      callId: string,
      data: { transcript?: string; summary?: string; keyPoints?: string[]; recordingUrl?: string },
    ): boolean => {
      const msg = convMsgsRef.current.find((m) => m.externalId === callId);
      if (!msg) return false;
      const prev = (msg.eventPayload ?? {}) as Record<string, unknown>;
      updateMessageBridge(msg.id, {
        eventPayload: {
          ...prev,
          ...(data.transcript !== undefined ? { transcript: data.transcript } : {}),
          ...(data.summary !== undefined ? { summary: data.summary } : {}),
          ...(data.keyPoints !== undefined ? { keyPoints: data.keyPoints } : {}),
          ...(data.recordingUrl !== undefined ? { recording: data.recordingUrl } : {}),
        },
      } as Partial<ConversationMessage>);
      return true;
    },
    [],
  );

  /* ── Suggest-first: AI proposes an Inquiry from a call (Stage 3) ──
     Posts an `inquiry_suggestion` ProposalCard message on the call's
     conversation. It renders through the existing AIAgentBubble→ProposalCard
     path; Approve (handled in ConversationPanel) creates the Inquiry, Reject
     dismisses. Idempotent on a deterministic `inquiry-suggestion:<callId>`
     external id so a retried suggestion never duplicates. Never auto-creates. */
  const suggestInquiryFromCall = useCallback(
    (
      callId: string,
      suggestion?: { title?: string; dealType?: string; summary?: string; valueHint?: string },
    ): boolean => {
      const callMsg = convMsgsRef.current.find(
        (m) => m.externalId === callId,
      );
      if (!callMsg) return false;
      const suggExternalId = `inquiry-suggestion:${callId}`;
      if (convMsgsRef.current.some((m) => m.externalId === suggExternalId)) {
        return false;
      }
      const cp = (callMsg.eventPayload ?? {}) as Record<string, unknown>;
      const rawEntity = typeof cp.entity === "string" ? cp.entity : "oj";
      const entity = (rawEntity === "br" || rawEntity === "gd" ? rawEntity : "oj") as
        | "br"
        | "oj"
        | "gd";
      const callerLabel =
        (typeof cp.contactName === "string" && cp.contactName) ||
        (typeof cp.fromNumber === "string" ? cp.fromNumber : "caller");
      const msg: ConversationMessage = {
        id: mintConvMsgId(),
        conversationId: callMsg.conversationId,
        direction: "internal",
        visibility: "team",
        /* `system` (NOT `ai`): the suggestion renders INLINE in the timeline,
           co-located with the call, via a dedicated MessageBubble branch. `ai`
           messages are filtered out of the main stream into the Copilot rail —
           a call→inquiry suggestion belongs next to the call, not in the rail. */
        channel: "system",
        externalId: suggExternalId,
        fromAIAgent: "voice-triage",
        body: "Suggesting an inquiry from this call.",
        proposalKind: "inquiry_suggestion",
        proposalPayload: {
          kind: "inquiry_suggestion",
          summary: suggestion?.summary ?? "This call looks like a new inquiry — create one?",
          title: suggestion?.title ?? `Call — ${callerLabel}`,
          dealType: suggestion?.dealType ?? "general",
          entity,
          sourceCallMessageId: callMsg.id,
          valueHint: suggestion?.valueHint,
        },
        createdAt: new Date().toISOString(),
      };
      noteServerSourcedBridge(msg.id);
      addConvMessage(msg);
      /* Persist the suggestion (like logInboundCall persists the call) so it
         survives reload + the deterministic `inquiry-suggestion:<callId>` id can
         dedupe retries. The marker above stops the diff-effect double-appending.
         Best-effort: in production the worker writes it server-side; a local
         failure just leaves it in memory (still shown this session). */
      const parentConv = deskStateRef.current.conversations.find(
        (c) => c.id === callMsg.conversationId,
      );
      if (parentConv) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        void appendMessageToSupabase(msg as any, parentConv as any).catch((err) =>
          console.error("[DeskStore] persist inquiry suggestion", msg.id, err),
        );
      }
      return true;
    },
    [mintConvMsgId],
  );

  /* ── Forwarded-stone outbound seed (ForwardToBuyerDialog) ──
     Create the client-visible record for a supplier→buyer forward and persist
     it, mirroring the normal composer path (message first, then a queue row
     keyed to its client id). The forward can't ride the generic
     compose→diff-effect→enqueue flow — it needs neutralised filenames,
     price-as-caption ordering, the anti-ban first-contact override, and an
     explicit delivery line — so the dialog enqueues the send itself. This just
     records the visible message and, crucially, marks the id serverSourced so
     the outbound diff-effect SKIPS it: without that marker the effect would
     enqueue a SECOND copy and the buyer would get the stone twice. */
  const seedForwardedMessage = useCallback(
    (args: {
      conversation: Conversation;
      queuedKey: string;
      body: string;
      attachments?: ConversationMessage["attachments"];
      connectionId?: string;
      forwardedFromConversationId?: string;
      channel?: Channel;
      subject?: string;
    }): { id: string; persist: Promise<boolean> } | null => {
      if (!args.conversation) return null;
      const msg: ConversationMessage = {
        /* Synchronous mint — on the new-buyer path the walk-in seed was minted
           earlier in THIS handler; the captured/ref counter wouldn't reflect it
           yet, so reuse the same synchronous source to avoid a duplicate id. */
        id: mintConvMsgId(),
        /* Tag the record to the SAME key the queue row is enqueued under (the
           resolved display key the dialog passes), NOT the local walk-in id.
           usePendingStatusMap reads a thread's pending rows by this key and a
           later Resend re-enqueues under it — so on a thread_key collision
           (walk-in id ≠ resolved key) the chip still flips and Resend targets a
           key the pending_messages RLS accepts. On the normal path the two are
           identical. appendMessage below routes the persist to the same resolved
           row via the conversation object's ensureConversation. */
        conversationId: args.queuedKey,
        direction: "out",
        visibility: "client",
        channel: args.channel ?? "whatsapp",
        connectionId: args.connectionId,
        fromUserId: currentUserId,
        body: args.body,
        ...(args.subject ? { subject: args.subject } : {}),
        attachments: args.attachments ?? [],
        createdAt: new Date().toISOString(),
        ...(args.forwardedFromConversationId
          ? { eventPayload: { forwardedFrom: args.forwardedFromConversationId } }
          : {}),
      };
      /* Suppress the outbound auto-enqueue diff-effect for this id — the dialog
         enqueues this send itself. The effect consumes the marker, so a later
         genuine edit of the same id still persists. */
      noteServerSourcedBridge(msg.id);
      addConvMessage(msg);
      /* Persist so the record survives reload (the marker stops the effect from
         double-appending). Pass the conversation OBJECT: on a thread_key
         collision its ensureConversation resolves the worker row, landing the
         message under the same id the queue row uses — so it shows on reload
         even when that worker thread isn't in local state this session (the rare
         returning-buyer case). The persist promise is RETURNED so the forward
         dialog can await it BEFORE enqueueing — a send whose durable record
         failed to write must not go out (the recipient would get a message the
         operator's thread loses on reload — a masked audit hole, Codex 07-10). */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const persist = appendMessageToSupabase(msg as any, args.conversation as any)
        .then(() => true)
        .catch((err) => {
          console.error("[DeskStore] persist forwarded message", msg.id, err);
          return false;
        });
      return { id: msg.id, persist };
    },
    [currentUserId, mintConvMsgId],
  );

  /* ── Storefront order ingest ──
     Per brief §4 Phase 7 + §5 criterion 6. Flow:
       1. Match contact by email (phase A falls back to name) or create
       2. Resolve seller line from brand (HD → placeholder, OJ → Asma, …)
       3. Find or create Conversation on (contact × sellerLine)
       4. Create Deal in stage `confirmed` tagged with storefront source
       5. Post internal-track system message with formatOrderNote(order)
     All dispatches happen in one tick so the UI settles with everything
     in place. */
  const ingestStorefrontOrder = useCallback(
    async (order: StorefrontOrder) => {
      const entity: Entity = brandToLegalEntity(order.brand);
      const sellerLineId = resolveStorefrontSellerLineId(order.brand);

      /* Reserve the server-authoritative inquiry number FIRST — before any
         CREATE_CONTACT / CREATE_CONVERSATION dispatch — so a failed RPC aborts
         the whole ingest cleanly instead of leaving a stray contact/thread
         with no deal. Same authority as createDeal (every D- path shares it).
         Offline → local counter, which never persists. */
      const dealId =
        supabaseConfigured() && supaAuth.session
          ? await generateInquiryNo()
          : `D-${state.nextDealNum}`;

      /* ── 1. Resolve contact ──
         Phase A contacts have no `email` field in the mock data — we match
         by name (case-insensitive) when possible, else create a fresh row.
         Phase B: proper email-keyed upsert in the contacts service. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      type ContactRow = any;
      const contacts = deskStateRef.current.contacts as ContactRow[];
      const targetName = order.contact.name?.trim().toLowerCase();
      let contact: ContactRow | undefined = targetName
        ? contacts.find(
            (c) => (c.name as string | undefined)?.toLowerCase() === targetName,
          )
        : undefined;

      if (!contact) {
        /* Generate next id — contacts use integer ids, highest wins. */
        const maxId = contacts.reduce(
          (acc, c) =>
            typeof c.id === "number" && c.id > acc ? (c.id as number) : acc,
          0,
        );
        contact = {
          id: maxId + 1,
          name: order.contact.name ?? "Storefront customer",
          co: order.source === "shopify"
            ? "Shopify customer"
            : order.source === "custom"
              ? "Configurator"
              : "Auction winner",
          city: order.contact.city ?? "—",
          flag: "",
          role: "Consumer",
          roleDetail: "Private Client ▸ Storefront",
          ents: [entity],
          vip: false,
          rev: formatOrderMoney(order),
          deals: 1,
          bal: "0 €",
          ai: `Acquired via ${sourceLabel(order)} — ${order.externalId}.`,
          status: "green",
          last: "now",
          channel: order.source === "shopify" ? "Email" : "WhatsApp",
          currency: order.currency,
          referrer: sourceLabel(order),
          kyc: "L1",
          risk: "R1",
          prepay: true,
          terms: "Paid at checkout",
          payMethods: ["Card", "Wire"],
          kycDocs: [],
          buy: [],
          sell: [],
          referrals: [],
          convos: 1,
          tickets: 0,
          memos: 0,
          acqStage: "Converted",
          creditLim: "—",
          creditUsed: "—",
          consignLim: "—",
          consignUsed: "—",
        };
        dispatch({ type: "CREATE_CONTACT", contact });
      }

      const contactId = contact.id as number;

      /* ── 2. Find or create Conversation ──
         Reuse rule: a Conversation with the same (contactId × sellerLineId)
         that isn't archived. Archived threads stay dormant. */
      const existingConv = state.conversations.find(
        (c) =>
          c.contactId === contactId &&
          c.sellerLineId === sellerLineId &&
          c.state !== "archived",
      );

      let conversation: Conversation;
      if (existingConv) {
        conversation = existingConv;
      } else {
        const now = order.placedAt;
        const convId = `CV-S${Date.now().toString(36).toUpperCase()}`;
        /* Storefront brand → domain hint for the channel resolver.
           AUCTION orders skip the domain and use the auctions kind
           hint so they attribute to the entity's auctions channel.
           brief §11.5. 2026-04-22. */
        const BRAND_DOMAIN: Record<string, string> = {
          HD: "hartenstein-diamonds.com",
          OJ: "onlyjewels.com",
          AA: "antwerpateliers.com",
          AJ: "ajediam.com",
          GD: "gdparis.com",
          AU: "onlyjewels.com",
          RG: "realgems.com",
          AD: "antwerp-diamonds.com",
          VH: "vheny.com",
        };
        const resolvedChannelId = resolveChannelId(SEED_CHANNELS, {
          entity: entity === "gd" ? "gd" : (entity as "br" | "oj"),
          inboundDomain:
            order.source === "auction" ? undefined : BRAND_DOMAIN[order.brand],
          inboundChannel:
            order.source === "auction" ? "auctions" : "web_chat",
        });
        conversation = {
          id: convId,
          contactId,
          primaryEntity: entity,
          /* Storefront orders land on the brand's default line owner until
             a human seller claims it. currentUserId is the current logged-in
             user — it may or may not be the line owner; either way the
             conversation surfaces in needs_action. */
          primarySellerUserId: currentUserId,
          sellerLineId,
          /* All three storefront sources share `web_chat` as the Conversation
             channel — the actual origin (shopify/custom/auction) is preserved
             on the order note's eventPayload. A later WA reply from the same
             contact lands on the same thread because the line is the same. */
          primaryChannel: "web_chat",
          connectedChannels: ["web_chat"],
          state: "active",
          openedAt: now,
          lastInboundAt: now,
          lastOutboundAt: now,
          teamUserIds: [currentUserId],
          tags: ["storefront_order", order.source],
          channelId: resolvedChannelId,
        };
        dispatch({ type: "CREATE_CONVERSATION", conversation });
      }

      /* ── 3. Create Deal in stage `confirmed` ──
         Storefront orders are by definition paid (or contractually
         committed, in auction's case) — the deal goes straight past
         `quoted` into `confirmed`, ready for fulfillment. */
      const dealTitle = `${order.brand} ${sourceLabel(order)} · ${order.externalId}`;
      const dealMoney = formatOrderMoney(order);
      const now = new Date().toISOString();
      /* Tier-2 fraud evaluation — fires on every storefront-spawned
         Inquiry too. Same engine as createDeal(). Storefront-side will
         eventually pass storefrontRiskScore once the platform webhooks
         are wired (Shopify Radar / Stripe Radar / Adyen).
         Audit message is written below alongside the storefront order
         note so the timeline shows both events together. */
      const existingForContact = state.deals.filter((d) => d.contactId === contactId).length;
      const fraud = evaluateFraudOnDraft({
        contactId,
        value: dealMoney,
        existingDealsForContact: existingForContact,
      });
      /* Storefront orders skip the conversation phase — payment is
         already through, so they land directly in "agreed" (post-
         collapse canonical, was "confirmed" pre-Round 2). */
      const deal: Deal = {
        id: dealId,
        title: dealTitle,
        entity,
        type: storefrontToDealType(order),
        stage: "agreed",
        contactName: contact.name ?? "Storefront customer",
        contactId,
        value: dealMoney,
        currency: order.currency,
        owner: currentUserId,
        createdBy: `storefront:${order.source}`,
        createdAt: now,
        updatedAt: now,
        channel: "web",
        preview: order.items[0]?.title ?? "",
        unread: true,
        documentIds: [],
        appointmentIds: [],
        stageHistory: [
          {
            stage: "agreed",
            at: now,
            by: `storefront:${order.source}`,
          },
        ],
        notes: "",
        ...(fraud.block ? { block: fraud.block } : {}),
        ...(fraud.matchedRuleId ? { fraudRuleId: fraud.matchedRuleId } : {}),
      };
      dispatch({ type: "CREATE_DEAL", deal });

      /* ── 4. Post internal-track order note ──
         `formatOrderNote` is re-used from storefront-orders.ts so tests /
         re-replay produce identical bodies. `eventType` lets the Timeline
         filter / icon storefront events distinctly later. */
      const noteBody = formatOrderNote(order);
      const orderMessage: ConversationMessage = {
        id: mintConvMsgId(),
        conversationId: conversation.id,
        dealId: deal.id,
        direction: "internal",
        visibility: "team",
        channel: "system",
        fromUserId: "system",
        eventType: "storefront_order_received",
        eventPayload: {
          source: order.source,
          externalId: order.externalId,
          totalValue: order.totalValue,
          currency: order.currency,
        },
        body: noteBody,
        createdAt: now,
      };
      addConvMessage(orderMessage);

      /* Audit log for storefront-side fraud trip. */
      if (fraud.matchedRuleId) {
        const auditMsg: ConversationMessage = {
          id: mintConvMsgId(),
          conversationId: conversation.id,
          dealId: deal.id,
          direction: "internal",
          visibility: "team",
          channel: "system",
          fromUserId: "system",
          eventType: "fraud_rule_tripped",
          eventPayload: {
            ruleId: fraud.matchedRuleId,
            block: fraud.block ? `${fraud.block.color}: ${fraud.block.label}` : "log-only",
          },
          body: fraud.block
            ? `[Fraud · Tier 2] Rule "${fraud.matchedRuleId}" tripped — Inquiry ${fraud.block.color === "red" ? "auto-held" : "flagged for review"}: ${fraud.block.label}. Open Settings → Fraud Rules to inspect.`
            : `[Fraud · Tier 2] Rule "${fraud.matchedRuleId}" matched (log-only) — no block applied.`,
          createdAt: now,
        };
        addConvMessage(auditMsg);
      }

      return { deal, conversation, orderMessage };
    },
    [
      state.contacts,
      state.conversations,
      state.deals,
      state.nextDealNum,
      mintConvMsgId,
      currentUserId,
      supaAuth.session,
    ],
  );

  /* ── Split Deal ──
     Phase 8 (brief §2 decision 14 + §5 criterion 10).
     Takes one source Deal and replaces it with N child Deals on the same
     Conversation. Source Deal is kept but marked via `splitIntoDealIds`
     (keeping it lets Pipeline show the lineage; deleting would drop the
     context). Each child inherits contact + createdBy from source. */
  const splitDeal = useCallback(
    async (args: {
      sourceDealId: string;
      conversationId: string;
      createdByUserId: string;
      parts: Array<{
        title: string;
        entity: Entity;
        type: DealType;
        value: string;
      }>;
    }) => {
      const source = state.deals.find((d) => d.id === args.sourceDealId);
      if (!source) {
        throw new Error(`Source deal ${args.sourceDealId} not found for split`);
      }
      if (args.parts.length < 2) {
        throw new Error(
          `splitDeal requires at least 2 parts (got ${args.parts.length})`,
        );
      }
      const now = new Date().toISOString();

      /* Child ids share the same authority as createDeal — server-minted when
         Supabase is live (one row-locked RPC per child, so all N are distinct
         and can't collide with another session's split), contiguous local
         counter ids offline (never sync). */
      const serverChildIds =
        supabaseConfigured() && supaAuth.session
          ? await Promise.all(args.parts.map(() => generateInquiryNo()))
          : null;
      const baseNum = state.nextDealNum;
      const childDeals: Deal[] = args.parts.map((part, i) => ({
        id: serverChildIds ? serverChildIds[i] : `D-${baseNum + i}`,
        title: part.title,
        entity: part.entity,
        type: part.type,
        stage: source.stage,
        contactName: source.contactName,
        contactId: source.contactId,
        value: part.value,
        currency: source.currency,
        owner: source.owner,
        createdBy: args.createdByUserId,
        createdAt: now,
        updatedAt: now,
        channel: source.channel,
        preview: `Split from ${source.id} — ${part.title}`,
        unread: false,
        inboxThreadId: source.inboxThreadId,
        documentIds: [],
        appointmentIds: [],
        stageHistory: [
          { stage: source.stage, at: now, by: args.createdByUserId },
        ],
        notes: `Split from ${source.id} at ${now}. Parent title: "${source.title}".`,
        splitFromDealId: source.id,
      }));

      /* Dispatch each child deal creation — the reducer increments
         nextDealNum by 1 per CREATE_DEAL, which matches our baseNum+i. */
      childDeals.forEach((d) => dispatch({ type: "CREATE_DEAL", deal: d }));

      /* Annotate the source deal with the child ids so the Pipeline can
         render lineage. We don't touch stage — the source stays where it
         was; the children carry it forward. */
      const childIds = childDeals.map((d) => d.id);
      dispatch({
        type: "UPDATE_DEAL",
        id: source.id,
        patch: { splitIntoDealIds: childIds },
      });

      /* Post the internal-track split event on the Conversation. The body
         is human-readable so seller + atelier both see the lineage in
         chat without needing to click into Deals. */
      const partsLines = args.parts
        .map((p, i) => `  ${i + 1}. ${p.title} · ${p.entity.toUpperCase()} · ${p.value}`)
        .join("\n");
      const splitBody = `Deal ${source.id} ("${source.title}") split into:\n${partsLines}`;
      const splitMessage: ConversationMessage = {
        id: mintConvMsgId(),
        conversationId: args.conversationId,
        dealId: source.id,
        direction: "internal",
        visibility: "team",
        channel: "system",
        fromUserId: args.createdByUserId,
        eventType: "deal_split",
        eventPayload: {
          sourceDealId: source.id,
          sourceTitle: source.title,
          childDealIds: childIds,
          parts: args.parts.map((p) => ({
            title: p.title,
            entity: p.entity,
            type: p.type,
            value: p.value,
          })),
        },
        body: splitBody,
        createdAt: now,
      };
      addConvMessage(splitMessage);

      return { sourceDeal: { ...source, splitIntoDealIds: childIds }, childDeals, splitMessage };
    },
    [state.deals, state.nextDealNum, mintConvMsgId, supaAuth.session],
  );

  const releaseMessage = useCallback(
    (sourceId: string, opts: {
      clientBody: string;
      clientLanguage?: string;
      clientChannel?: ConversationMessage["channel"];
      releasedByUserId: string;
      signedByUserId?: string;
      /* The WhatsApp line to deliver on — integration_connections id
         (= conversations.credential_id). Optional: a legacy thread with no
         stamped line releases without a line chip. Replaces sellerLineId. */
      connectionId?: string;
      attachmentIds?: string[];
      dealId?: string;
    }) => {
      const source = convMsgsRef.current.find((m) => m.id === sourceId);
      if (!source) {
        throw new Error(`Source message ${sourceId} not found for release`);
      }
      const now = new Date().toISOString();
      const released: ConversationMessage = {
        id: mintConvMsgId(),
        conversationId: source.conversationId,
        dealId: opts.dealId ?? source.dealId,
        direction: "out",
        visibility: "client",
        channel: opts.clientChannel ?? "whatsapp",
        connectionId: opts.connectionId,
        fromUserId: opts.releasedByUserId,
        signedByUserId: opts.signedByUserId ?? opts.releasedByUserId,
        body: opts.clientBody,
        bodyLanguage: opts.clientLanguage,
        attachmentIds: opts.attachmentIds ?? source.attachmentIds,
        releasedFromMessageId: sourceId,
        releasedAt: now,
        releasedByUserId: opts.releasedByUserId,
        createdAt: now,
      };
      /* Was RELEASE_CONV_MESSAGE (one reducer op): mark the source internal
         message released + append the new outbound. Both are pure message ops
         now → the bridge. Parity: the released outbound appends WITHOUT the
         inquiry-stage/conversation-timestamp side-effects (the old case didn't
         fire them either); the persist effect still picks it up and sends it. */
      updateMessageBridge(sourceId, { releasedAt: now });
      addBuiltMessageBridge(released);
      return released;
    },
    /* messages read via convMsgsRef (stable) — not a dep */
    [mintConvMsgId, updateMessageBridge, addBuiltMessageBridge],
  );

  /* Phase 12 — Tier-1 status_responder simulator.
     Real architecture:
       inbound → intent_detector (tags status_inquiry) → status_responder
       (reads deal.stage + ETA, drafts client-lang reply) → branch on
       conversation.releaseTrust.autoStatus.
     Here we expose the branch directly via a kebab trigger — the inbound
     pipeline doesn't exist yet, so the seller fires both sides of the
     simulation in one click to see what the responder would do. Two
     messages get dispatched: the inbound inquiry in the client's
     language, then either the auto-sent reply (outbound, with 10s recall
     window — same UX as the translator in phase 11) or an internal
     ProposalCard (status_update) waiting for approval. */
  const simulateStatusInquiry = useCallback(
    (conversationId: string) => {
      const conv = state.conversations.find((c) => c.id === conversationId);
      if (!conv) {
        throw new Error(`Conversation ${conversationId} not found`);
      }

      /* Resolve contact + client language (same resolver the release
         paths use so translator / status_responder / manual release all
         agree on the client's language — manual override > detected). */
      const contact = resolveConversationContact(state.contacts, conv) as
        | { id: number; name?: string }
        | undefined;

      /* Find the deal to reference. Priority: most-recent message with a
         dealId, then any deal for this contact. If neither exists we
         still produce an inbound (so the seller sees the simulation) but
         skip the responder — no stage = no drafted reply. */
      const convMessages = convMsgsRef.current
        .filter((m) => m.conversationId === conversationId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const language = resolveClientLanguage(contact, convMessages) as StatusLang;
      const latestMsgWithDeal = [...convMessages]
        .reverse()
        .find((m) => !!m.dealId);
      const deal =
        (latestMsgWithDeal?.dealId
          ? state.deals.find((d) => d.id === latestMsgWithDeal.dealId)
          : undefined) ??
        state.deals.find((d) => d.contactId === conv.contactId);

      /* Inbound: simulated "any update?" from the client, routed through
         the Conversation's primary channel. Intent is pre-tagged so the
         bucket logic picks it up as a status_check even though we didn't
         run the real intent_detector. */
      const now = new Date();
      const inboundId = mintConvMsgId();
      const inbound: ConversationMessage = {
        id: inboundId,
        conversationId,
        dealId: deal?.id,
        direction: "in",
        visibility: "client",
        channel: conv.primaryChannel === "in_person" ? "whatsapp" : conv.primaryChannel,
        fromContactId: conv.contactId,
        body: mockStatusInquiryText(language),
        bodyLanguage: language,
        intent: "status_check",
        intentConfidence: 0.96,
        read: false,
        createdAt: now.toISOString(),
      };
      addConvMessage(inbound);

      /* No deal context — can't generate a stage-aware reply. Return the
         inbound alone; the seller will see the inquiry in the thread and
         reply manually. */
      if (!deal) return { inbound, response: null };

      const owner = usersData.find((u) => u.id === conv.primarySellerUserId);
      const ownerName = owner?.name ?? "Team";
      /* Canonical stage may be intake/inConvo/agreed (post-collapse) or
         the legacy v1 token — toStatusStage() collapses both into the
         client-facing StatusStage taxonomy. Terminal stages return null
         and we bail early because the client doesn't get a status reply
         for won/lost/archived. */
      const statusStage = toStatusStage(deal.stage);
      if (!statusStage) return { inbound, response: null };
      const draft = draftStatusReply({
        stage: statusStage,
        dealTitle: deal.title,
        signedByName: ownerName,
        entity: conv.primaryEntity,
        language,
      });

      const trust = conv.releaseTrust ?? DEFAULT_RELEASE_TRUST;
      /* Second mint in this handler — mintConvMsgId advances its synchronous
         counter past the inbound minted above, so the response gets a DISTINCT
         unique-by-construction id. Both dispatches read the same captured
         state, so a bare counter would hand both messages the same CM-id. */
      const responseId = mintConvMsgId();
      /* Small stagger so the response sorts after the inquiry in the
         timeline (messages sort by createdAt). */
      const responseAt = new Date(now.getTime() + 1500).toISOString();

      let response: ConversationMessage;
      if (trust.autoStatus) {
        /* Tier-1 path — auto-send outbound client reply with a 10s
           recall window. `fromAIAgent: status_responder` marks it as
           agent-authored so MessageBubble shows the violet AI avatar. */
        const recallDeadline = new Date(now.getTime() + 10_000).toISOString();
        response = {
          id: responseId,
          conversationId,
          dealId: deal.id,
          direction: "out",
          visibility: "client",
          channel: conv.primaryChannel === "in_person" ? "whatsapp" : conv.primaryChannel,
          sellerLineId: conv.sellerLineId,
          fromUserId: conv.primarySellerUserId,
          fromAIAgent: "status_responder",
          signedByUserId: conv.primarySellerUserId,
          body: draft,
          bodyLanguage: language,
          recallableUntil: recallDeadline,
          createdAt: responseAt,
        };
      } else {
        /* Tier-2 fallback — drop a ProposalCard so the seller approves
           before it goes out. Uses the existing `status_update` variant
           that phase 3 already renders in MessageBubble. `fromStage`
           reads as "Client inquiry" because there's no actual transition
           here — the card is reporting the current stage, not a delta. */
        response = {
          id: responseId,
          conversationId,
          dealId: deal.id,
          direction: "internal",
          visibility: "team",
          channel: "ai",
          fromAIAgent: "status_responder",
          body: `Client asked for status on ${deal.title}. Drafted reply below.`,
          proposalKind: "status_update",
          proposalPayload: {
            kind: "status_update",
            fromStage: "Client inquiry",
            toStage: stageLabel(statusStage, language),
            draft,
            draftLang: language,
          },
          createdAt: responseAt,
        };
      }
      addConvMessage(response);

      return { inbound, response };
    },
    [
      state.conversations,
      /* messages read via convMsgsRef (stable) — not a dep */
      state.contacts,
      state.deals,
      mintConvMsgId,
    ],
  );

  /* ── Offer actions (inquiries-offers-v2 §2 dec 4 + 5) ── */
  const offersForTicket = useCallback(
    (ticketId: string) =>
      state.offers
        .filter((o) => o.inquiryId === ticketId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [state.offers],
  );

  const createDraftOffer = useCallback(
    (args: {
      inquiryId: string;
      draftedByUserId: string;
      direction?: "sell" | "buy";
      candidateId?: string;
      supplierName?: string;
    }) => {
      const offer = newDraftOffer(
        args.inquiryId,
        args.draftedByUserId,
        args.direction ?? "sell",
        { candidateId: args.candidateId, supplierName: args.supplierName },
      );
      dispatch({ type: "CREATE_OFFER", offer });
      return offer;
    },
    [],
  );

  const updateOffer = useCallback(
    (id: string, patch: Partial<Offer>) =>
      dispatch({ type: "UPDATE_OFFER", id, patch }),
    [],
  );

  const deleteOffer = useCallback(
    (id: string) => dispatch({ type: "DELETE_OFFER", id }),
    [],
  );

  /* Send = build outbound Conversation message + flip offer status.
     The body is composed from the offer text + stone option list +
     terms so the client sees one coherent message. Reuses
     createConvMessage to keep the message pipeline consistent with
     manual replies. */
  const sendOffer = useCallback(
    (
      id: string,
      args: { conversationId: string; channel: ConversationMessage["channel"]; sellerLineId: string },
    ) => {
      const offer = state.offers.find((o) => o.id === id);
      if (!offer || offer.status !== "draft") return null;
      /* Price labels follow the offer's own currency (set from the candidate
         at draft), falling back to the inquiry currency — so a EUR option on a
         USD inquiry reads € to the client, not a mislabelled $. */
      const currency = offer.currency ?? state.deals.find((d) => d.id === offer.inquiryId)?.currency ?? "USD";
      /* Compose body: intro + option list + terms. */
      const lines: string[] = [];
      if (offer.text.trim()) lines.push(offer.text.trim());
      const filledOptions = offer.options.filter((o) => o.label.trim() || o.stoneRef.trim());
      if (filledOptions.length > 0) {
        lines.push("");
        lines.push("Options:");
        for (const o of filledOptions) {
          const price = typeof o.price === "number" ? ` — ${formatMoney(o.price, currency, { decimals: 0, locale: readLocaleFromStorage() })}` : "";
          const ref = o.stoneRef ? ` (${o.stoneRef})` : "";
          lines.push(`• ${o.label}${ref}${price}`);
          if (o.note) lines.push(`   ${o.note}`);
        }
      }
      const terms: string[] = [];
      if (offer.eta) terms.push(`ETA: ${offer.eta}`);
      if (offer.paymentTerms) terms.push(`Terms: ${offer.paymentTerms}`);
      if (offer.shipping) terms.push(`Shipping: ${offer.shipping}`);
      if (offer.insurance) terms.push(`Insurance: ${offer.insurance}`);
      if (terms.length > 0) {
        lines.push("");
        lines.push(terms.join(" · "));
      }
      const body = lines.join("\n");

      const now = new Date();
      const msgId = mintConvMsgId();
      const aggregateAttachmentIds = filledOptions.flatMap((o) => o.attachmentIds);
      const msg: ConversationMessage = {
        id: msgId,
        conversationId: args.conversationId,
        dealId: offer.inquiryId,
        direction: "out",
        visibility: "client",
        channel: args.channel,
        sellerLineId: args.sellerLineId,
        fromUserId: offer.draftedByUserId,
        body,
        attachmentIds: aggregateAttachmentIds.length > 0 ? aggregateAttachmentIds : undefined,
        createdAt: now.toISOString(),
      };
      addConvMessage(msg);
      dispatch({
        type: "UPDATE_OFFER",
        id,
        patch: { status: "sent", sentViaMessageId: msgId },
      });
      return msg;
    },
    [state.offers, state.deals, mintConvMsgId],
  );

  /* Derive the WhatsApp 24h window from the live message set instead of
     trusting the stored `whatsappWindowExpiresAt` field. That field was
     never persisted to Supabase nor rehydrated, so it vanished on every
     reload / realtime refetch and the gate silently defaulted to "open"
     forever (it only ever worked transiently for the dev simulation).
     Ife's prior SPRKS computed the window on the fly from the latest
     inbound WhatsApp message (window = lastInbound + 24h); we mirror
     that formula here so the value is correct after reload, after a
     realtime refetch, and for worker-delivered inbound messages. */
  /* Stable-reference across message changes that DON'T move any WA window: the
     body reruns on every message (cheap), but returns the PREVIOUS map object
     when the result is value-identical — so a non-WA message (or any message
     that doesn't extend a window) never changes this reference, and the ctx
     selectors that depend on it (getSubTags, the bucket helper) don't recompute.
     Only a real WA-window change mints a new map (correct — wa_closing updates). */
  const waWindowRef = useRef<Map<string, string>>(new Map());
  const waWindowExpiryByConv = useMemo(() => {
    const latestInboundWa = new Map<string, number>();
    for (const m of conversationMessages) {
      if (m.direction !== "in" || m.channel !== "whatsapp") continue;
      const t = new Date(m.createdAt).getTime();
      if (!Number.isFinite(t)) continue;
      const prev = latestInboundWa.get(m.conversationId) ?? 0;
      if (t > prev) latestInboundWa.set(m.conversationId, t);
    }
    const out = new Map<string, string>();
    for (const [cid, t] of latestInboundWa) {
      out.set(cid, new Date(t + 24 * 3600000).toISOString());
    }
    const prevMap = waWindowRef.current;
    let same = prevMap.size === out.size;
    if (same) {
      for (const [k, v] of out) {
        if (prevMap.get(k) !== v) { same = false; break; }
      }
    }
    if (same) return prevMap;
    waWindowRef.current = out;
    return out;
  }, [conversationMessages]);

  /* ── Selectors ── */
  const getConversation = useCallback(
    (id: string) => {
      const c = state.conversations.find((cv) => cv.id === id);
      if (!c) return undefined;
      const derived = waWindowExpiryByConv.get(id);
      if (derived === undefined || derived === c.whatsappWindowExpiresAt) {
        return c;
      }
      return { ...c, whatsappWindowExpiresAt: derived };
    },
    [state.conversations, waWindowExpiryByConv],
  );

  /* getConversationMessages / getConversationMsgLoadState removed from DeskStore
     — consumers read them from useMessages() (which resolves conv→uuid via the
     resolver DeskStore installs). Keeping them out of this ctx is what stops a
     message change from re-rendering all desk consumers. */

  /* Fetch a thread's messages from Supabase and hydrate them into the store,
     honoring the already-current short-circuit — but WITHOUT touching the live
     subscription. Shared core of loadConversationMessages (which also repoints
     the subscription) and prefetchConversationMessages (which must not, so a
     Combine-preview can hydrate candidate threads without stealing the open
     thread's live delta stream). */
  /* Thread open — resolve conv→uuid + last-message stamp (conversations still
     live here), point messagesStore's live subscription at it, and delegate the
     fetch / hydrate / two-phase pagination / short-circuit to the store. The
     store owns the message state + the per-thread subscription now, so DeskStore
     no longer runs either. */
  const loadConversationMessages = useCallback(
    async (conversationId: string, opts?: { aroundMessageId?: string }) => {
      if (!supabaseConfigured() || !supaAuth.session) return;
      const conv = state.conversations.find(
        (c) =>
          c.id === conversationId ||
          (c as { uuid?: string }).uuid === conversationId,
      );
      const uuid: string =
        (conv as { uuid?: string } | undefined)?.uuid ?? conversationId;
      const lastMessageAt = (conv as { lastMessageAt?: string } | undefined)
        ?.lastMessageAt;
      setActiveConversationBridge(uuid);
      await loadConvMessagesBridge(conversationId, uuid, lastMessageAt, opts);
    },
    [
      state.conversations,
      supaAuth.session,
      setActiveConversationBridge,
      loadConvMessagesBridge,
    ],
  );

  const prefetchConversationMessages = useCallback(
    async (conversationId: string) => {
      if (!supabaseConfigured() || !supaAuth.session) return;
      const conv = state.conversations.find(
        (c) =>
          c.id === conversationId ||
          (c as { uuid?: string }).uuid === conversationId,
      );
      const uuid: string =
        (conv as { uuid?: string } | undefined)?.uuid ?? conversationId;
      const lastMessageAt = (conv as { lastMessageAt?: string } | undefined)
        ?.lastMessageAt;
      /* force=true: the preview needs a truthful total, so never trust a
         partially-loaded thread as complete. It also does NOT setActiveConversation
         — a prefetch must not steal the open thread's live subscription. */
      await loadConvMessagesBridge(conversationId, uuid, lastMessageAt, {
        force: true,
      });
    },
    [state.conversations, supaAuth.session, loadConvMessagesBridge],
  );

  /* Operator entity scope — the entity codes the current user is allowed to
     see, resolved once and handed to useInboxList so the server-side inbox
     fetch (paged list + bucket counts) only ever returns conversations in
     scope. A conversation's primaryEntity can be a brand tag (aa/aj/hd) that
     books at OJ, so scope-check via acctEntity. No current user → undefined =
     see everything. This replaces the old client-side count tick + the
     loadMoreConversations eager-drain, both removed when inbox loading moved
     server-side (useInboxList). */
  /* The current operator, resolved against the LIVE roster (seed + Team-created,
     overrides applied) — not just the static seed — and memoized. Any id not in
     the roster (the NO_OPERATOR_ID sentinel, a stale/unknown app_metadata
     operator id, a removed operator) resolves to undefined, so every scope below
     fails CLOSED (sees nothing) instead of the old undefined "see everything"
     fall-through. Real admins still get no narrowing via their own user object
     (full entityScope / unconstrained line grant), not via a missing operator. */
  const currentOperator = useMemo(
    () => allUsersForIdentity.find((u) => u.id === currentUserId),
    [allUsersForIdentity, currentUserId],
  );
  const inboxAllowedEntities = useMemo<readonly string[] | undefined>(() => {
    return currentOperator
      ? ENTITY_ORDER.filter((id) => currentOperator.entityScope.includes(ENTITY_META[id].acctEntity))
      : [];
  }, [currentOperator]);

  /* Per-LINE scope — the WhatsApp lines the current operator may see/use. Mirrors
     inboxAllowedEntities but at line granularity: resolves the operator's grant
     (src/data/line-access.ts) against the live WhatsApp connections. An admin /
     unconstrained operator yields undefined (no narrowing) via their user object;
     an unresolved operator fails closed to []. A null-credential thread is never
     line-gated (handled in applyInboxFilters), so email/legacy stay governed by
     entity scope. The grant sits UNDER entity scope — both axes AND together. */
  const lineRule = useLineRule(currentUserId);
  const inboxAllowedLineIds = useMemo<readonly string[] | undefined>(() => {
    if (!currentOperator) return []; // unresolved → fail closed, no lines
    return userAccessibleLineIds(currentOperator, lineRule, connectionsRef.current);
    // connections in deps so a newly-paired/branded line re-resolves the set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentOperator, lineRule, connections]);
  const canUseLine = useCallback(
    (conn: Pick<IntegrationConnection, "id" | "catalogId" | "entityId" | "brand" | "purposes">) => {
      if (!currentOperator) return false; // unresolved → fail closed
      return userMayAccessLine(currentOperator, lineRule, conn);
    },
    [currentOperator, lineRule],
  );
  canUseLineRef.current = canUseLine;
  inboxRestrictedLineIdsRef.current = inboxAllowedLineIds;

  /* Merge a fetched batch of conversations into the store without echoing
     them back to Supabase (the skip flag). The inbox pagination hook feeds
     each page in through here so the bucketer + the open conversation see
     the rows it loaded — and the merge reducer never evicts, so the open
     thread survives paging away from its row. */
  const hydrateConversations = useCallback((rows: Conversation[]) => {
    if (rows.length === 0) return;
    skipNextConvsPersist.current = true;
    dispatch({ type: "HYDRATE_CONVERSATIONS", conversations: rows });
  }, []);

  const getAttachmentsForMessage = useCallback(
    (messageId: string) => state.attachments.filter((a) => a.messageId === messageId),
    [state.attachments],
  );

  const getAttachmentsForTicket = useCallback(
    (ticketId: string) => state.attachments.filter((a) => a.ticketId === ticketId),
    [state.attachments],
  );

  const getConversationsForContact = useCallback(
    (contactId: number) => state.conversations.filter((c) => c.contactId === contactId),
    [state.conversations],
  );

  /* UUID-only contacts (merged / imported, legacy_id nulled) carry no numeric
     contactId, so getConversationsForContact can't find their threads — match
     on contactUuid instead. */
  const getConversationsForContactUuid = useCallback(
    (contactUuid: string) =>
      contactUuid
        ? state.conversations.filter((c) => c.contactUuid === contactUuid)
        : [],
    [state.conversations],
  );

  /* Simple bucketing heuristic (mock of intent_detector + queue logic):
     - snoozed if snoozed
     - noise if tags contain 'noise'
     - proposed if the most recent internal message is an AI draft awaiting approval
     5-pile rules (briefs/inbox-classification-model.md):
     - snoozed   → conversation.state === "snoozed"
     - done      → state === "closed" OR category real_spam / automated
     - noise     → tags includes "noise" OR category industry_outreach /
                   bs_lookalike OR sender contact is muted/blocked
     - needs_action otherwise (default active bucket)

     Category overrides (brief §9; bs_lookalike re-routed by Ife 2026-06-03):
     - category === "real_spam" or "automated" (a thread whose only
       inbound is a bounce / out-of-office) → Done. real_spam usually
       already has the closed state from markConversationRealSpam; we
       mirror here so a stale category alone also hides the row.
     - category === "industry_outreach" or "bs_lookalike" → Noise, so
       Needs action holds only real customers (real_lead) and not-yet-
       triaged threads. bs_lookalike still shows its amber "AI doubt"
       chip in the list — moved here from Needs action 2026-06-03. */
  const getMergedSourceIds = useCallback(
    (targetId: string): string[] =>
      state.conversations
        .filter((c) => c.mergedIntoId === targetId)
        .map((c) => c.id),
    [state.conversations],
  );

  const getConversationBucket = useCallback(
    (conversationId: string): ConversationBucket => {
      const c = state.conversations.find((cv) => cv.id === conversationId);
      if (!c) return "needs_action";
      /* UUID-first so a blocked/muted uuid-only contact still routes to Spam. */
      const contact = resolveConversationContact(state.contacts, c) as
        | { blocked?: boolean; muted?: boolean }
        | undefined;
      // Blocked sender → Spam quarantine, ahead of every other signal. The
      // server count skips this (no contacts join) — a documented, few-row
      // accepted drift; the real_spam verdict itself is handled in bucketOfRow.
      if (contact?.blocked) return "spam";
      /* Verdict-first effective category — the SAME source the server count
         reads (fetchInboxBucketCounts → effectiveCategory): the worker's
         ai_classification.verdict first, then data.category. Computed fresh from
         the live fields (category can be re-set by promote / demote) and run
         through the shared bucketOfRow, so the header chip totals and this list
         placement are provably in lock-step and can never drift apart. The old
         code read raw c.category here, so a worker-stamped real_spam / automated /
         industry_outreach verdict with no mirrored category landed in a different
         pile than the chip counted it.
         categoryConfirmed flips the precedence so a confirmed human override
         (promote / demote / mark-spam) wins over the stale worker verdict —
         otherwise "Real lead, promote" on a noise-verdict thread would bounce
         straight back into Noise. Passed on both sides, so they stay matched. */
      const ev = effectiveCategory(
        c.verdict ?? null,
        c.category ?? null,
        c.categoryConfirmed === true,
      );
      /* STEP 2: ball-in-court (owes) drives the Needs action / Caught up split —
         but ONLY for AI-managed rows. On a human-confirmed row the operator's
         category already won (folded into `ev` via effectiveCategory), so owes
         is withheld to honour the manual move. Absent owes → unchanged
         verdict-based placement (no regression on un-triaged rows). */
      const owesForBucket =
        c.categoryConfirmed === true ? undefined : (c.owes ?? undefined);
      /* A snooze whose wake time has already passed is no longer snoozed —
         treat it as active so it rejoins the live flow. The bucketer is
         time-blind and nothing else auto-wakes a past-due snooze, so without
         this a thread snoozed to a time that has come and gone sat in Waiting
         forever. (The server snoozed-count is time-blind too — the same
         documented FE-overlay drift as blocked/muted above.) */
      const rawState = String(c.state ?? "").toLowerCase();
      const snoozeUntil = (c as { snoozeUntil?: string }).snoozeUntil;
      const effState =
        rawState === "snoozed" && snoozeUntil && snoozeUntil <= new Date().toISOString()
          ? "active"
          : rawState;
      /* Sender standing — STORED value only (human flip or auto-stamp), never
         a live derivation, so this reads the identical field the server count
         selects (data.senderStanding.value) and the chip totals stay in
         lock-step. "known" reroutes only the verdict-noise arm inside
         bucketOfRow; manual demote (noise tag / confirmed category) still wins. */
      const standing =
        (c as { senderStanding?: { value?: string } | null }).senderStanding?.value ?? null;
      const bucket = bucketOfRow(
        effState,
        Array.isArray(c.tags) ? c.tags : [],
        ev,
        owesForBucket,
        standing,
      );
      // Muted sender → Noise, but only when nothing more specific applied
      // (the same FE-only overlay the server count skips).
      if (bucket === "needs_action" && contact?.muted) return "noise";
      return bucket;
    },
    [state.conversations, state.contacts],
  );

  /* Sub-tags expose the old 5-bucket signals as row-level pills inside
     the 5-pile model. A Conversation can carry several simultaneously:
     - new_inbound      → unread inbound after last outbound (or ever, if
                          there's no outbound yet)
     - draft_ready      → any AI actionable draft pending approval
                          (reply_drafter / quote_composer / payment_notifier /
                          shipping_notifier / mounting_matcher / follow_up_drafter)
     - overdue_followup → last outbound > 3 days ago with no inbound since
     - wa_closing       → WhatsApp 24h window expiring in ≤4h
     Only emitted for conversations in needs_action bucket — snoozed/
     caught_up/noise/spam don't need row pills (their state is already
     their banner). */
  const getSubTags = useCallback(
    (conversationId: string): SubTag[] => {
      const c = state.conversations.find((cv) => cv.id === conversationId);
      if (!c) return [];
      if (c.state === "snoozed" || c.state === "closed") return [];
      if (c.tags?.includes("noise")) return [];
      const tags: SubTag[] = [];
      /* Read the STABLE message ref (not the reactive alias) so this callback's
         identity doesn't change on every message → keeps it out of the ctx-memo
         recompute path. Pills stay fresh because their primary signals
         (unreadCount, owes, timestamps) live on the conversation, which DOES
         update when a message arrives (CREATE_CONV_MESSAGE stamps it). */
      const msgs = convMsgsRef.current
        .filter((m) => m.conversationId === conversationId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const lastOutbound = msgs.find((m) => m.direction === "out");
      const lastInbound = msgs.find((m) => m.direction === "in");
      /* new_inbound — unread inbound, or inbound newer than last outbound.
         The DB's worker-maintained unread_count comes FIRST: messages are
         lazy-loaded per opened thread, so the message-derived check alone was
         structurally blind for every unopened row (the Filters "New" count
         read 1 while the DB held hundreds of unread). */
      const unreadCount = (c as { unreadCount?: number }).unreadCount ?? 0;
      if (
        unreadCount > 0 ||
        (lastInbound &&
          (!lastInbound.read ||
            !lastOutbound ||
            lastInbound.createdAt > lastOutbound.createdAt))
      ) {
        tags.push("new_inbound");
      }
      /* draft_ready — actionable AI draft */
      const hasDraft = msgs.some(
        (m) =>
          m.channel === "ai" &&
          !m.aiHandled &&
          /reply_drafter|quote_composer|payment_notifier|shipping_notifier|mounting_matcher|follow_up_drafter/.test(
            m.fromAIAgent || "",
          ),
      );
      if (hasDraft) tags.push("draft_ready");
      /* overdue_followup + wa_closing depend on Date.now() — skip on the
         server render so SSR/client agree, then resume after mount. */
      if (mounted) {
        const now = Date.now();
        /* overdue_followup — WE spoke last and they've gone quiet 3+ days
           (time to chase). The worker keeps `owes` + last_message_at fresh on
           every write; the old gate compared lastOutboundAt/lastInboundAt,
           which the worker stamps ONCE at thread creation (outbound = epoch),
           so this pill could never fire on real inbox rows. Falls back to the
           legacy timestamp compare for local/demo threads without `owes`. */
        const owes = (c as { owes?: "us" | "them" }).owes;
        const lastMsgAt = (c as { lastMessageAt?: string }).lastMessageAt;
        if (owes) {
          if (
            owes === "them" &&
            lastMsgAt &&
            now - new Date(lastMsgAt).getTime() > 3 * 86400000
          ) {
            tags.push("overdue_followup");
          }
        } else {
          const lastOutboundAt = c.lastOutboundAt
            ? new Date(c.lastOutboundAt).getTime()
            : 0;
          const lastInboundAt = c.lastInboundAt
            ? new Date(c.lastInboundAt).getTime()
            : 0;
          if (
            lastOutboundAt > lastInboundAt &&
            now - lastOutboundAt > 3 * 86400000
          ) {
            tags.push("overdue_followup");
          }
        }
        const waExpiry =
          waWindowExpiryByConv.get(c.id) ?? c.whatsappWindowExpiresAt;
        if (waExpiry) {
          const expiresAt = new Date(waExpiry).getTime();
          const hoursLeft = (expiresAt - now) / 3600000;
          if (hoursLeft > 0 && hoursLeft <= 4) tags.push("wa_closing");
        }
      }
      return tags;
    },
    /* convMsgsRef (stable) not conversationMessages — see the ref comment. */
    [state.conversations, waWindowExpiryByConv, mounted],
  );

  /* Memoised context value — a fresh object literal here re-rendered EVERY
     consumer app-wide on EVERY provider render (each realtime hydrate, each
     background tick), which is why the whole shell + open section repainted
     while mail synced (2026-07-07 perf audit). Same pattern productionStore
     already documents. Deps: `state` covers every state.* slice; everything
     else referenced below is listed explicitly. */
  const ctx: DeskStoreCtx = useMemo(() => ({
    deals: state.deals,
    /* `inquiries` is the canonical alias post inquiry-deal collapse —
       same array as `deals`, exposed under the new name for new code.
       Old consumers (leadStore, contactProfile per §11 Q4) stay on
       the `deals` getter until Ife coordinates the rename. */
    inquiries: state.deals,
    contacts: state.contacts,
    contactsHydrated: state.contactsHydrated,
    contactsLoadFailed: state.contactsLoadFailed,
    retryContacts,
    documents: state.documents,
    documentsBoot,
    messages: state.messages,
    opportunities: state.opportunities,
    nextDealNum: state.nextDealNum,
    archivedInboxIds: state.archivedInboxIds,
    createDeal,
    createInquiry: createDeal,
    updateDeal,
    updateInquiry: updateDeal,
    deleteDeal,
    deleteInquiry: deleteDeal,
    restoreDeal,
    moveDealStage,
    moveInquiryStage: moveDealStage,
    addDealNote,
    addInquiryNote: addDealNote,
    linkDocument,
    getDeal,
    getInquiry: getDeal,
    createMessage,
    getMessagesForDeal,
    getMessagesForContact,
    createDocument,
    updateDocument,
    updateContact,
    archiveContact,
    unarchiveContact,
    deleteContact,
    contactReferences,
    archiveInbox,
    unarchiveInbox,
    /* NEW conversation model */
    conversations: state.conversations,
    attachments: state.attachments,
    users: activeUsers,
    sellerLines: sellerLinesData,
    aiAgents: aiAgentsData,
    currentUserId,
    setCurrentUserId,
    createConvMessage,
    scheduleClientSend,
    cancelScheduledSend,
    sendScheduledRowNow,
    rescheduleScheduledRow,
    updateConvMessage,
    markConvMessageRead,
    markConversationReadInSupabase,
    setOpenConversation,
    isConversationOpen,
    createAttachment,
    updateConversation,
    snoozeConversation,
    setConversationLifecycle,
    unsnoozeConversation,
    dismissAiDraft,
    recordAiProposalAction,
    clearAiProposalAction,
    assignConversation,
    mergeConversation,
    unmergeConversation,
    getMergedSourceIds,
    declineConversation,
    muteContact,
    blockContact,
    teachContactNoise,
    clearContactNoise,
    setSenderStanding,
    autoStampSenderStanding,
    setPromoUnmuted,
    promoteConversationCategory,
    demoteConversationCategory,
    markConversationRealSpam,
    setConversationReleaseTrust,
    toggleConversationStar,
    createWalkInConversation,
    createContact,
    ingestStorefrontOrder,
    logInboundCall,
    attachCallSummary,
    suggestInquiryFromCall,
    seedForwardedMessage,
    splitDeal,
    releaseMessage,
    simulateStatusInquiry,
    /* Offers (phase 5 of tickets-inquiries-offers) */
    offers: state.offers,
    offersForTicket,
    createDraftOffer,
    updateOffer,
    deleteOffer,
    sendOffer,
    requestDeskDomains,
    getConversation,
    loadConversationMessages,
    prefetchConversationMessages,
    hydrateConversations,
    inboxAllowedEntities,
    inboxAllowedLineIds,
    canUseLine,
    connections,
    getAttachmentsForMessage,
    getAttachmentsForTicket,
    getConversationsForContact,
    getConversationsForContactUuid,
    getConversationBucket,
    getSubTags,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [
    state,
    retryContacts,
    documentsBoot,
    createDeal, updateDeal, deleteDeal, restoreDeal, moveDealStage, addDealNote,
    linkDocument, getDeal,
    createMessage, getMessagesForDeal, getMessagesForContact,
    createDocument, updateDocument,
    updateContact, archiveContact, unarchiveContact, deleteContact,
    contactReferences, archiveInbox, unarchiveInbox,
    activeUsers, currentUserId, setCurrentUserId,
    createConvMessage, scheduleClientSend, updateConvMessage,
    markConvMessageRead, markConversationReadInSupabase,
    setOpenConversation, isConversationOpen, createAttachment,
    updateConversation, snoozeConversation, setConversationLifecycle,
    unsnoozeConversation, dismissAiDraft, recordAiProposalAction,
    assignConversation, mergeConversation, unmergeConversation,
    getMergedSourceIds, declineConversation, muteContact, blockContact,
    teachContactNoise, clearContactNoise, setSenderStanding,
    autoStampSenderStanding, setPromoUnmuted, promoteConversationCategory,
    demoteConversationCategory, markConversationRealSpam,
    setConversationReleaseTrust, toggleConversationStar,
    createWalkInConversation, createContact, ingestStorefrontOrder,
    logInboundCall, attachCallSummary, suggestInquiryFromCall,
    seedForwardedMessage, splitDeal, releaseMessage, simulateStatusInquiry,
    offersForTicket, createDraftOffer, updateOffer, deleteOffer, sendOffer,
    requestDeskDomains,
    getConversation,
    loadConversationMessages,
    hydrateConversations, inboxAllowedEntities, inboxAllowedLineIds,
    canUseLine, connections,
    getAttachmentsForMessage, getAttachmentsForTicket,
    getConversationsForContact, getConversationsForContactUuid,
    getConversationBucket, getSubTags,
  ]);

  /* Feed the selector layer: keep the latest ctx in a ref (read synchronously by
     getSnapshot) and notify subscribers when it changes. The ref write in render
     is idempotent and matches the existing convMsgsRef pattern above; the notify
     runs in a layout effect so a selected slice repaints in the same commit (no
     one-frame tear). `deskSubscribe` is stable so its Provider never fans out. */
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const subscribersRef = useRef<Set<() => void>>(new Set());
  const deskSubscribe = useMemo<DeskSubscribe>(
    () => ({
      subscribe: (cb: () => void) => {
        subscribersRef.current.add(cb);
        return () => {
          subscribersRef.current.delete(cb);
        };
      },
      getCtx: () => ctxRef.current,
    }),
    [],
  );
  useIsoLayoutEffect(() => {
    for (const cb of subscribersRef.current) cb();
  }, [ctx]);

  return (
    <Ctx.Provider value={ctx}>
      <DeskSubscribeCtx.Provider value={deskSubscribe}>
        {children}
      </DeskSubscribeCtx.Provider>
    </Ctx.Provider>
  );
}

export function useDeskStore(): DeskStoreCtx {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("useDeskStore must be used within DeskStoreProvider");
  }
  return ctx;
}

/* Declare the DeskStore datasets a surface needs — triggers their lazy fetch on
   mount (idempotent + sticky). A page that never calls this for a gated domain
   (conversations, offers, …) never pays that fetch. Call it at the section entry
   point; sub-components ride the section's request. */
export function useDeskDomains(domains: DeskDomain[]): void {
  const requestDeskDomains = useContext(Ctx)?.requestDeskDomains;
  const key = domains.join(",");
  useEffect(() => {
    requestDeskDomains?.(domains);
    // domains is re-created each render; `key` is the stable signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, requestDeskDomains]);
}
