/* ═══ railView — the Copilot panel reads the room ═══
   Per brief copilot-adaptive-panel decisions 3/4/5 (2026-07-10).

   A pure classifier: existing conversation facts in → ONE view plan
   out (section order + which sections start expanded + the header
   label). No LLM, no I/O, no clock — same determinism lock as the
   briefing composer. The plan REORDERS and FOLDS sections; it never
   hides one (decision 4): every section stays reachable, collapsed
   sections render as one-line summary rows, and an operator's manual
   toggle (stored per conversation by the rail) beats the plan default.

   Ambiguity resolves toward "deal" — the most complete view; a wrong
   "first-contact" lead on a known trader is worse than a generic deal
   layout (brief §10). */

import { NON_BUSINESS_CLASSES } from "@/logic/desk/aiProposals";

export type RailViewId =
  | "deal"
  | "first-contact"
  | "logistics"
  | "follow-up"
  | "minimal";

export type RailSectionId =
  | "asks" /* the To-answer checklist card */
  | "briefing" /* Checked for you — facts, receipts, needs-you, prepared */
  | "tools" /* Smart Chat + Drafts (substance-gated as before) */
  | "history" /* Inquiry & history */
  | "profile"; /* contact background / Who is this? */

export interface RailViewPlan {
  view: RailViewId;
  /** Small header label — descriptive only, never a control. */
  label: string;
  order: RailSectionId[];
  /** Initial expanded state per section; a section missing from the
      map defaults to collapsed. Operator overrides win over this. */
  expanded: Partial<Record<RailSectionId, boolean>>;
}

export interface RailViewInput {
  /** Ball-in-court marker off the conversation ("us" | "them" | …). */
  owes?: string;
  /** Open canonical CLIENT asks (meta questions excluded). */
  openAskCount: number;
  /** CONFIRMED offer-ledger entries for this contact — 0 while the
      ledger is loading/error/skipped (never guess from an unread
      ledger; the deal view has other triggers). */
  offerCount: number;
  /** Linked inquiry's stage, when one is linked. */
  inquiryStage?: string | null;
  /** True when the conversation resolves to a real contact record. */
  contactKnown: boolean;
  /** Days since the contact's first message across their threads —
      null when there's no activity to date it. */
  contactFirstSeenDays: number | null;
  /** Total messages on record with this contact. */
  contactMessageCount: number;
  /** Conversation lifecycle state ("snoozed" | "closed" | …). */
  state?: string;
  /** False when the newest client inbound hasn't been analyzed yet —
      "zero open asks" is then UNVERIFIED, so the classifier must never
      land on follow-up ("all answered" is a claim); ambiguity resolves
      to deal, the complete layout (spar fold, 2026-07-11). Default
      true (analyzed, or no inbound to analyze). */
  latestInboundAnalyzed?: boolean;
  /* Triage trio + optional precomputed effectiveCategory — precedence
     MUST mirror aiProposals/inboxRepo (verdict-first unless the
     operator confirmed the category). */
  effectiveCategory?: string;
  category?: string;
  verdict?: string;
  categoryConfirmed?: boolean;
  tags?: readonly string[];
}

/* First-contact thresholds — validated against the dev contact corpus
   (2026-07-10): unknown senders are first-contact regardless of age;
   a KNOWN contact still reads first-contact only while genuinely new
   (first heard ≤7 days ago) AND thin (<10 messages). */
const FIRST_CONTACT_MAX_DAYS = 7;
const FIRST_CONTACT_MAX_MESSAGES = 10;

/* Inquiry stages that mean the inquiry is in physical motion — the CANONICAL
   Stage tokens (DeskStore): "ready" = staged/awaiting dispatch, "ship" = in
   transit. ("shipping"/"dispatch" were never real stages, so the active
   dispatch-prep phase never got this view and it only appeared after shipment.) */
const LOGISTICS_STAGES = new Set(["ready", "ship"]);

const LABELS: Record<RailViewId, string> = {
  /* Locked vocabulary: the user-facing term is "Inquiry", never "Deal" (deprecated). */
  deal: "Inquiry view",
  "first-contact": "New contact view",
  logistics: "Shipping view",
  "follow-up": "Follow-up view",
  minimal: "Noise view",
};

function plan(
  view: RailViewId,
  order: RailSectionId[],
  expanded: Partial<Record<RailSectionId, boolean>>,
): RailViewPlan {
  return { view, label: LABELS[view], order, expanded };
}

/** True when the conversation's effective triage is a non-business
    class — same precedence as deriveProposals (review P1 there). */
export function isNoiseTriage(input: RailViewInput): boolean {
  if (Array.isArray(input.tags) && input.tags.includes("noise")) return true;
  const triage =
    input.effectiveCategory ??
    (input.categoryConfirmed
      ? (input.category ?? input.verdict)
      : (input.verdict ?? input.category));
  return Boolean(
    triage && NON_BUSINESS_CLASSES.has(String(triage).toLowerCase()),
  );
}

/**
 * Pick the view. First match wins; anything ambiguous lands on "deal"
 * (the complete layout).
 */
export function classifyRailView(input: RailViewInput): RailViewPlan {
  /* Real open questions we owe answers to are NEVER noise — even on a
     thread the worker flagged junk or "AI doubt". Verifying on real dev
     data (2026-07-10) surfaced a thread with two genuine client asks
     ("Do you have Serhat's number?") sitting under an unresolved AI-doubt
     banner: forcing it to the folded minimal view hid the questions we
     owe. Honesty + "when in doubt, deal" (brief §10) both say show them.
     The noise wall still holds for the case it exists for — a vendor
     blast / spam with nothing to answer. */
  /* An UNANALYZED newest inbound also breaks out of the noise fold — a
     prior "noise" verdict can't speak for a message nobody has read yet;
     folding it to minimal is the same false-all-clear the deal branch
     guards (review 2026-07-11). */
  const owedSomething = input.openAskCount > 0 || input.owes === "us";
  if (
    isNoiseTriage(input) &&
    !owedSomething &&
    input.latestInboundAnalyzed !== false
  ) {
    return plan("minimal", ["briefing", "history", "profile"], {});
  }

  /* First contact — lead with WHO IS THIS (profile expanded); an
     inquiry on the thread means real business regardless of age. */
  const isNew =
    !input.contactKnown ||
    ((input.contactFirstSeenDays ?? Infinity) <= FIRST_CONTACT_MAX_DAYS &&
      input.contactMessageCount < FIRST_CONTACT_MAX_MESSAGES);
  const hasInquiry = Boolean(input.inquiryStage);
  if (isNew && !hasInquiry && input.offerCount === 0) {
    return plan(
      "first-contact",
      ["profile", "asks", "briefing", "tools", "history"],
      { profile: true, asks: true, briefing: true },
    );
  }

  /* Physical motion — deadlines + dispatch facts lead. */
  if (
    input.inquiryStage &&
    LOGISTICS_STAGES.has(String(input.inquiryStage).toLowerCase())
  ) {
    return plan(
      "logistics",
      ["briefing", "asks", "tools", "history", "profile"],
      { briefing: true, asks: true, tools: true },
    );
  }

  /* Live deal — anything open from them, owed by us, or priced before.
     An UNANALYZED newest inbound also lands here: follow-up would claim
     "all answered" about a message nobody read yet. */
  if (
    input.openAskCount > 0 ||
    input.owes === "us" ||
    input.offerCount > 0 ||
    input.latestInboundAnalyzed === false
  ) {
    return plan(
      "deal",
      ["asks", "briefing", "tools", "history", "profile"],
      { asks: true, briefing: true, tools: true },
    );
  }

  /* Quiet / snoozed / all answered — the follow-up proposal leads. */
  return plan(
    "follow-up",
    ["briefing", "tools", "history", "profile"],
    { briefing: true, tools: true },
  );
}

/* ═══ Inquiry-detail rail — the same read-the-room idea, that surface's
   facts (hardening slice 2026-07-11, Ben-authorized follow-up to
   copilot-adaptive-panel decision 10). The inquiry's derived stage IS
   the situation; the four cards reorder + fold to lead with what the
   stage needs. Pure + deterministic, same discipline as above. */

export type InquiryRailViewId = "intake" | "negotiation" | "motion" | "closed";
export type InquiryRailCardId = "stage" | "next" | "comms" | "price";

export interface InquiryRailViewPlan {
  view: InquiryRailViewId;
  label: string;
  order: InquiryRailCardId[];
  expanded: Partial<Record<InquiryRailCardId, boolean>>;
}

export interface InquiryRailViewInput {
  /** deriveTicketStage rollup — a LineItemStage or "lost". */
  stage: string;
  itemCount: number;
  /** The Inquiry's own pipeline stage (intake…won/lost/archived). A deal
      closed at pipeline level with zero line items must read CLOSED, not
      "intake — add a position to start" (live-probe find, 2026-07-11:
      the item rollup alone derives "new" for empty inquiries). */
  inquiryStage?: string;
}

const INQUIRY_LABELS: Record<InquiryRailViewId, string> = {
  intake: "Intake view",
  negotiation: "Negotiation view",
  motion: "In motion view",
  closed: "Closed view",
};

const INQUIRY_TERMINAL = new Set(["lost", "won", "archived"]);
const INQUIRY_MOTION = new Set(["agreed", "production", "ready", "ship", "delivered"]);
const ITEM_MOTION = new Set(["confirmed", "production", "ready", "shipped"]);

export function classifyInquiryRailView(
  input: InquiryRailViewInput,
): InquiryRailViewPlan {
  const s = String(input.stage).toLowerCase();
  const iq = String(input.inquiryStage ?? "").toLowerCase();
  const make = (
    view: InquiryRailViewId,
    order: InquiryRailCardId[],
    expanded: Partial<Record<InquiryRailCardId, boolean>>,
  ): InquiryRailViewPlan => ({ view, label: INQUIRY_LABELS[view], order, expanded });

  /* Terminal — a closed inquiry answers "what happened", nothing else.
     The pipeline verdict wins even with zero line items. */
  if (s === "lost" || INQUIRY_TERMINAL.has(iq)) {
    return make("closed", ["stage", "comms", "price", "next"], { stage: true });
  }
  /* Agreed onward — execution: the move + latest comms lead. Either the
     pipeline or the items being in motion is enough. */
  if (INQUIRY_MOTION.has(iq) || ITEM_MOTION.has(s)) {
    return make("motion", ["next", "comms", "stage", "price"], {
      next: true,
      comms: true,
    });
  }
  /* Price talk live — comparisons + the move lead; stage folds. */
  if (s === "quoted" || iq === "quoted") {
    return make("negotiation", ["price", "next", "comms", "stage"], {
      price: true,
      next: true,
    });
  }
  /* Getting started (incl. inConvo with nothing specced) — what to DO
     leads; stage context under it. */
  return make("intake", ["next", "stage", "comms", "price"], {
    next: true,
    stage: true,
  });
}
