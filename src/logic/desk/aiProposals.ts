/* ═══ aiProposals — proactive, object-scoped prepared moves ═══
   Per brief inbox-ai-deal-memory decision 11 + CONTRACT INV-6..8,
   EDGE-5/6, AC-7..10.

   The same deal-memory engine reacting to EVENTS instead of waiting to
   be asked: silence past the follow-up threshold → a prepared chase; a
   price ask on an open inquiry → a prepared offer; a shipping ask on an
   agreed/ready inquiry → a prepared Shipping Slip. Derived FRESH from
   real signals on every render — only the operator's ACTIONS
   (dismiss/consume) are stored (Conversation.data.aiProposalActions).

   Proposals are OBJECT-SCOPED (decision 7): every proposal names its
   conversation, its inquiry (when one is involved) and the messages it
   grew from — one contact running three inquiries gets three distinct
   offer keys, and dismissing one never hides another (EDGE-5).

   PREPARE-ONLY (decision 10 / INV-8): a proposal never sends, never
   claims. Chase/offer route through the real Sonnet draft expansion
   into the REAL composer; movement creates a real draft document.

   Pure: no React, no store, no I/O, `now` injected. */

import { classifyAskTopic, type OutstandingAsk } from "@/logic/desk/outstandingAsks";

/* Trade-spine extension (2026-07-18): the trading agent's proposal kinds join
   the union. The three original kinds stay client-derived (deriveProposals
   below); the four trade kinds arrive through the ai_trade_proposals feed
   table and are rendered by the card registry (proposalCardRegistry.ts) —
   deriveProposals never emits them. */
export type AiProposalKind =
  | "chase"
  | "offer"
  | "movement"
  | "want"            // want detected in a conversation → prefilled draft Inquiry+Ticket
  | "stock_match"     // own-stock hit for an open Ticket
  | "sighting_match"  // stone_registry sighting hit for an open Ticket
  | "relay";          // buyer ask relayable to a known supplier thread

export interface AiProposal {
  /** Stable anchor key — dismissals persist under it. Chase keys on the
      silence anchor timestamp (a new message mints a new key); offer /
      movement key on inquiry + ask. */
  key: string;
  conversationId: string;
  inquiryId?: string;
  sourceMessageIds: string[];
  kind: AiProposalKind;
  /** Card headline, e.g. "Follow up — quiet 4 days". */
  title: string;
  /** Honest derivation line — WHY this is proposed, real facts only. */
  reason: string;
  /** For chase/offer: the freeform intent handed to the real draft
      expansion service. Movement carries none (it creates a document). */
  intent?: string;
}

/** Minimal structural view of the conversation. */
export interface ProposalConversation {
  id: string;
  state?: string;
  tags?: string[];
  owes?: string;
  lastMessageAt?: string;
  lastInboundAt?: string;
  lastOutboundAt?: string;
  /** Precomputed verdict-first effective category, when the caller
      already ran inboxRepo's effectiveCategory(). Highest precedence. */
  effectiveCategory?: string;
  category?: string;
  verdict?: string;
  /** Operator confirmed the category (promote/demote/mark-spam) — flips
      triage precedence to category-first, mirroring effectiveCategory(). */
  categoryConfirmed?: boolean;
}

/* Classifications that must never be chased/offered at — found live:
   a lab-grown vendor blast sat owes=them + quiet 3d and would have
   earned a chase card without this wall. Exported so the rail's view
   classifier (railView.ts) walls off the SAME classes — two copies of
   this list would drift silently. */
export const NON_BUSINESS_CLASSES = new Set([
  "real_spam",
  "industry_outreach",
  "bs_lookalike",
  "automated",
  "auto_reply",
  "bounce",
]);

/** Minimal structural view of the linked inquiry card. */
export interface ProposalInquiry {
  id: string;
  title?: string;
  stage?: string;
}

const DAY_MS = 86_400_000;
/** Follow-up threshold — mirrors the inbox's overdue_followup (3 days,
    strictly greater: EDGE-6). */
export const CHASE_QUIET_MS = 3 * DAY_MS;

/** Stages where a price offer still makes sense (pre-agreement). */
const OFFER_OPEN_STAGES = new Set(["intake", "inConvo", "quoted"]);
/** Stages where preparing shipping papers makes sense (AC-9). */
const MOVEMENT_STAGES = new Set(["agreed", "ready"]);

function daysQuiet(now: number, sinceIso: string): number {
  return Math.floor((now - new Date(sinceIso).getTime()) / DAY_MS);
}

/**
 * Derive the proposal stack for one conversation. Real signals only:
 *
 * - CHASE (AC-7): ball in THEIR court (`owes === "them"`) and quiet
 *   strictly longer than 3 days since `lastMessageAt` — mirroring the
 *   inbox's overdue_followup, including its local-row fallback (no
 *   `owes`: we spoke last and 3+ days passed since our outbound).
 * - OFFER (AC-8): an outstanding price-topic ask + a linked inquiry
 *   still open (intake / inConvo / quoted).
 * - MOVEMENT (AC-9): an outstanding shipping-topic ask + the linked
 *   inquiry agreed or ready.
 *
 * Guards mirror getSubTags: a snoozed / closed conversation or a
 * noise-tagged thread proposes NOTHING. Dismissed/consumed keys are
 * filtered here so the caller renders the returned list as-is (AC-10).
 */
export function deriveProposals(input: {
  conversation: ProposalConversation | null | undefined;
  asks: readonly OutstandingAsk[];
  inquiry?: ProposalInquiry | null;
  /** Injected clock (ms epoch) — keeps the derivation pure. */
  now: number;
  /** Keys the operator already acted on (dismissed or consumed). */
  actedKeys?: ReadonlySet<string>;
}): AiProposal[] {
  const { conversation, asks, inquiry, now, actedKeys } = input;
  if (!conversation) return [];
  if (conversation.state === "snoozed" || conversation.state === "closed")
    return [];
  if (Array.isArray(conversation.tags) && conversation.tags.includes("noise"))
    return [];
  /* Triage precedence MUST mirror inboxRepo.effectiveCategory(): the
     worker's verdict wins unless the operator confirmed the category.
     Category-first here let a stale `category: "real_lead"` outrank a
     fresh `verdict: "industry_outreach"` — the thread sat in Noise in
     the inbox yet still earned a follow-up card (review P1). */
  const triage =
    conversation.effectiveCategory ??
    (conversation.categoryConfirmed
      ? (conversation.category ?? conversation.verdict)
      : (conversation.verdict ?? conversation.category));
  if (triage && NON_BUSINESS_CLASSES.has(String(triage).toLowerCase()))
    return [];

  const out: AiProposal[] = [];

  /* ── CHASE ── */
  const chase = (() => {
    if (conversation.owes === "them" && conversation.lastMessageAt) {
      const lastMs = new Date(conversation.lastMessageAt).getTime();
      /* The FE sends without updating owes/lastMessageAt locally (worker
         round-trip lag) — a local outbound NEWER than the rollup means we
         just spoke: no "quiet N days" card seconds after hitting Send. */
      const localOutMs = conversation.lastOutboundAt
        ? new Date(conversation.lastOutboundAt).getTime()
        : 0;
      if (localOutMs > lastMs) return null;
      const quiet = now - lastMs;
      if (quiet > CHASE_QUIET_MS)
        return { anchor: conversation.lastMessageAt };
      return null;
    }
    /* Local/demo rows without the worker's `owes`: we spoke last and
       the silence exceeds the threshold (the overdue_followup fallback). */
    if (!conversation.owes && conversation.lastOutboundAt) {
      const outAt = new Date(conversation.lastOutboundAt).getTime();
      const inAt = conversation.lastInboundAt
        ? new Date(conversation.lastInboundAt).getTime()
        : 0;
      if (outAt > inAt && now - outAt > CHASE_QUIET_MS)
        return { anchor: conversation.lastOutboundAt };
    }
    return null;
  })();
  if (chase) {
    const days = daysQuiet(now, chase.anchor);
    out.push({
      key: `chase:${conversation.id}:${chase.anchor}`,
      conversationId: conversation.id,
      inquiryId: inquiry?.id,
      sourceMessageIds: [],
      kind: "chase",
      title: `Follow up — quiet ${days} day${days === 1 ? "" : "s"}`,
      reason: "You replied last and they've gone quiet past the follow-up window.",
      intent:
        "Write a short, friendly follow-up nudge on our last message — no pressure, just keeping the thread warm and asking if they had a chance to look.",
    });
  }

  /* ── OFFER / MOVEMENT — ask-driven, inquiry-scoped ── */
  if (inquiry?.id) {
    const stage = inquiry.stage ?? "";
    for (const ask of asks) {
      const topic = ask.topic ?? classifyAskTopic(ask.text);
      if (topic === "price" && OFFER_OPEN_STAGES.has(stage)) {
        out.push({
          key: `offer:${conversation.id}:${inquiry.id}:${ask.key}`,
          conversationId: conversation.id,
          inquiryId: inquiry.id,
          sourceMessageIds: [ask.messageId],
          kind: "offer",
          title: `Prepare an offer — ${inquiry.id}`,
          reason: `They asked: "${ask.text}"`,
          intent: `Draft a price-offer reply for inquiry ${inquiry.id}${inquiry.title ? ` (${inquiry.title})` : ""} answering: "${ask.text}". Use only facts I provide or that are already in the thread — never invent a price; leave a clearly marked gap where I should fill the number if none exists.`,
        });
      } else if (topic === "shipping" && MOVEMENT_STAGES.has(stage)) {
        out.push({
          key: `movement:${conversation.id}:${inquiry.id}:${ask.key}`,
          conversationId: conversation.id,
          inquiryId: inquiry.id,
          sourceMessageIds: [ask.messageId],
          kind: "movement",
          title: `Start shipping papers — ${inquiry.id}`,
          reason: `They asked: "${ask.text}" · inquiry is ${stage}`,
        });
      }
    }
  }

  return actedKeys && actedKeys.size > 0
    ? out.filter((p) => !actedKeys.has(p.key))
    : out;
}

/* ─── Acted-keys persistence shape (Conversation.data.aiProposalActions) ───
   { [proposalKey]: { action: "dismissed" | "consumed", at: ISO } } —
   capped so years of proposals can't grow the conversation row without
   bound. Eviction is oldest-first by `at`. */

export type AiProposalAction = {
  action: "dismissed" | "consumed";
  at: string;
};

export const PROPOSAL_ACTIONS_CAP = 50;

/** Next actions-map with `key` recorded and the cap enforced. */
export function withProposalAction(
  current: Record<string, AiProposalAction> | undefined,
  key: string,
  action: AiProposalAction["action"],
  atIso: string,
): Record<string, AiProposalAction> {
  const next: Record<string, AiProposalAction> = { ...(current ?? {}) };
  next[key] = { action, at: atIso };
  const keys = Object.keys(next);
  if (keys.length > PROPOSAL_ACTIONS_CAP) {
    keys
      .sort((a, b) => (next[a].at < next[b].at ? -1 : 1))
      .slice(0, keys.length - PROPOSAL_ACTIONS_CAP)
      .forEach((k) => delete next[k]);
  }
  return next;
}

/** Read the acted keys off an untrusted actions map (worker/db JSON). */
export function actedKeysOf(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v && typeof v === "object" && typeof (v as AiProposalAction).action === "string")
      out.add(k);
  }
  return out;
}
