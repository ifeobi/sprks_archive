"use client";

/* ═══ CopilotRail — 320px right-side AI copilot ═══
   Per brief: src/docs/briefs/inbox-v3-copilot.md §2 decision 4 + 5 + §3.6.

   Stacks contact intelligence, deal state, AI suggestion, drafts
   queue, and milestones in one scrollable rail. Phase 6 ships the
   first three sections + milestones; phase 7 wires the drafts queue
   (now a placeholder that reads any AI messages awaiting approval
   from the store — the full queue / trigger simulator lives in the
   next phase). */

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Conversation } from "@/data/conversations";
import {
  classifyRailView,
  type RailSectionId,
} from "@/logic/desk/railView";
import { AskChecklist } from "@/ui/desk/conversation/AskChecklist";
import type { AskFacts } from "@/logic/desk/askFacts";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useMessages } from "@/logic/stores/messagesStore";
import { legalEntityOf } from "@/data/access-control";
import { useToast } from "@/ui/Toast";
import { buildContactProfile } from "@/logic/ai/contactProfile";
import {
  buildContactActivity,
  formatChannels,
  formatLastHeard,
  formatReplyLag,
  useContactIntel,
  yearOf,
} from "@/ui/desk/conversation/useContactIntel";
import { ConversationMilestones } from "@/ui/desk/conversation/ConversationMilestones";
import { SmartReplyStrip } from "@/ui/desk/conversation/ShortComposer";
import { extractDraftBody } from "@/ui/desk/conversation/draftBody";
import { usableAiSummary } from "@/logic/desk/aiSummarySanity";
import { TierChip } from "@/ui/Shared";
import {
  selectConversationDisplayName,
  selectConversationDisplayHandle,
} from "@/logic/desk/selectConversationDisplayName";
import { classifyMessage } from "@/logic/desk/classifyMessage";
import { resolveConversationContact } from "@/logic/desk/resolveConversationContact";
import {
  InlineAiCard,
  CollapsibleSection,
  getRailFold,
  setRailFold,
} from "@/ui/shared/InlineAiRail";
import {
  deriveProposals,
  actedKeysOf,
  type AiProposal,
} from "@/logic/desk/aiProposals";
import { TradeProposalCards } from "@/ui/desk/conversation/tradeCards/TradeProposalCards";
import type { TradeProposalRow } from "@/lib/supabase/tradeProposalsRepo";
import type { TradeCardActions } from "@/ui/desk/conversation/tradeCards/TradeCardActions";
import { deriveBirthBackfills } from "@/logic/desk/provenanceBackfill";
import type { OutstandingAsk } from "@/logic/desk/outstandingAsks";
import { useUndo } from "@/ui/chrome/UndoStore";
import {
  composeBriefing,
  type Briefing,
  type BriefingOffersInput,
  type NeedsYouQuestion,
} from "@/logic/desk/briefing";
import { isNeedsYouActionKey } from "@/logic/desk/canonicalAsks";
import type { TraceMessage, TraceOfferEntry } from "@/logic/desk/archiveTrace";
import { rankChipsForInbound } from "@/ui/desk/conversation/ShortComposer";
import { fetchOfferLedgerCached } from "@/lib/supabase/offerLedgerRepo";
import { normContactKey } from "@/data/opportunities";
import { stonesData } from "@/data/stones";
import { useLocaleConfig } from "@/lib/format";
import {
  resolveClientLanguages,
  type LangMessageLike,
} from "@/logic/lang/clientLanguage";
import { LANGS, LANG_META, langLabel } from "@/lib/lang/userLanguages";
import { LangTags } from "@/ui/shared/LangTag";
import { TranslatedText } from "@/ui/desk/conversation/TranslatedText";
import { CopilotChat } from "@/ui/desk/CopilotChat";

/* Payment-signal chip tone — higher score = more reliable payer.
   Null (not computed) renders neutral gray, never a fake "good". */
function paymentTone(score: number | null): string {
  if (score == null) return "border-gray-200 bg-gray-50 text-gray-600";
  if (score >= 70) return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (score >= 40) return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-red-200 bg-red-50 text-red-700";
}

/* ─── Offer history for the briefing — CHECKED, so failure is honest ───
   ReOfferGuard's useContactOfferHistory keeps last-good silently; the
   briefing must instead say "couldn't check offer history" when the
   read fails (CONTRACT AC-6), so this thin hook tracks status
   explicitly. Same contact-matching discipline as ReOfferGuard: exact
   normContactKey match, name fallback ONLY when one side lacks an id —
   never two different id-keyed contacts sharing a name (AUTH-1). */
function useOfferHistoryChecked(
  contactUuid: string | null,
  /* The LEGACY contact id — both FE ledger writers (offer-composer
     mirror, trade-board manual log) key rows by it, while worker rows
     key by uuid. Matching on the uuid alone silently dropped every
     FE-logged row (both sides id-keyed → name fallback disabled) and
     the briefing then claimed "no record we offered it" over a ledger
     that HAD the offer — the P1 class one layer down (swarm review,
     2026-07-09). Match on EITHER id space. */
  contactLegacyId: number | string | null,
  contactName?: string,
): BriefingOffersInput {
  /* State is keyed by its inputs: on a conversation switch the previous
     contact's "ready" entries must never serve even for one frame — a
     wrong-contact archive/offers claim is worse than a loading tick
     (swarm review, 2026-07-09). */
  const inputKey = `${contactUuid ?? ""}|${contactLegacyId ?? ""}|${contactName ?? ""}`;
  const [state, setState] = useState<{ key: string; v: BriefingOffersInput }>({
    key: inputKey,
    v: { status: "loading", entries: [] },
  });
  useEffect(() => {
    let alive = true;
    if (!contactUuid && contactLegacyId == null && !contactName?.trim()) {
      /* Nothing to key on (fully unlinked sender) — the check is
         inapplicable, not failed; the briefing renders no Offers chip. */
      setState({ key: inputKey, v: { status: "skipped", entries: [] } });
      return;
    }
    setState({ key: inputKey, v: { status: "loading", entries: [] } });
    fetchOfferLedgerCached()
      .then((all) => {
        if (!alive) return;
        const wants = new Set<string>();
        if (contactUuid)
          wants.add(normContactKey(contactUuid, contactName));
        if (contactLegacyId != null)
          wants.add(normContactKey(String(contactLegacyId), contactName));
        if (wants.size === 0) wants.add(normContactKey(undefined, contactName));
        const anyWantIsName = [...wants].some((w) => w.startsWith("nm:"));
        const wantName = (contactName || "").trim().toLowerCase();
        const entries: TraceOfferEntry[] = all
          .filter((e) => {
            const k = normContactKey(e.contactId, e.contactName);
            if (wants.has(k)) return true;
            /* Name fallback ONLY when one side lacks an id — never two
               different id-keyed contacts sharing a name (AUTH-1). */
            const oneSideHasNoId = anyWantIsName || k.startsWith("nm:");
            if (!oneSideHasNoId) return false;
            const en = (e.contactName || "").trim().toLowerCase();
            return !!wantName && en === wantName;
          })
          .map((e) => ({
            id: e.id,
            stoneCert: e.stoneCert,
            offeredAt: e.offeredAt,
            priceTotal: e.priceTotal,
            pricePerCt: e.pricePerCt,
            currency: e.currency,
            outcome: e.outcome,
            needsConfirm: e.needsConfirm,
          }));
        setState({ key: inputKey, v: { status: "ready", entries } });
      })
      .catch(() => {
        if (alive)
          setState({ key: inputKey, v: { status: "error", entries: [] } });
      });
    return () => {
      alive = false;
    };
  }, [contactUuid, contactLegacyId, contactName, inputKey]);
  return state.key === inputKey ? state.v : { status: "loading", entries: [] };
}

type CopilotRailProps = {
  conversation: Conversation;
  /** Close toggle from the header — the rail itself shows a small
      chevron in the top-right that calls this. */
  onClose: () => void;
  /** Deep-link to the drafts queue / Deals when the section links fire. */
  onNavigate?: (id: string, filter?: string) => void;
  /** Fold-aware jump into the OPEN thread (provided by ConversationPanel, which
      bridges it to SingleStreamChat.handleShowSource). Preferred over the local
      raw scroll so a jump to a message inside a collapsed call/set-aside fold
      expands the fold first — otherwise the anchor is a hidden zero-height node
      behind the pill and the operator never sees the target. */
  onJumpToMessage?: (messageId: string) => void;
  /** Approve/reject/edit wired from ConversationPanel so rail drafts
      mirror the inline chat actions (2026-04-19 inbox-refinement #6). */
  onApproveDraft?: (messageId: string) => void;
  onRejectDraft?: (messageId: string) => void;
  onEditDraft?: (messageId: string) => void;
  /** Quick-reply props — when set, the rail mounts a SmartReplyStrip
      above Next step so the operator can fire a draft from the rail
      without dropping into the main composer. Same draft handler the
      main composer uses, so the DraftPreviewBanner lands above the
      composer in one consistent place. Per 2026-05-27 brainstorm. */
  latestInboundKind?: string;
  latestInboundConfidence?: "low" | "medium" | "high";
  draftActive?: boolean;
  onDraftRequest?: (req: import("./ShortComposer").ShortComposerDraftRequest) => void;
  onSwitchToLong?: () => void;
  /** The SAME resolved auto-draft the composer pin shows (one
      resolveAutoDraft call in ConversationPanel, one consumed-key
      discipline — inbox-ai-deal-memory decision 8). Null when nothing
      fresh is prepared; the Next-move card then falls back to the
      rule-based stage hint. */
  autoDraft?: {
    body: string;
    why: string;
    isDemo: boolean;
    chipLabel?: string;
  } | null;
  /** Prepare = prefill the REAL composer with the draft (the existing
      edit path — nothing sends until the operator does). */
  onPrepareAutoDraft?: (body: string) => void;
  /** Dismiss = the existing reject path; clears the composer pin too. */
  onDismissAutoDraft?: () => void;
  /* ─── Proactive proposals (inbox-ai-deal-memory later slices) ───
     Derived in the rail from these real inputs — the panel supplies the
     single-source asks + linked inquiry so both surfaces agree on the
     objects (decision 7/8). */
  outstandingAsks?: OutstandingAsk[];
  /** The worker's OWN uncertainty questions (split out of the extract's
      asks by canonicalizeAsks) — rendered ONLY in the Needs-you slot,
      never as client asks (inbox-copilot-briefing decision 4). */
  metaQuestions?: OutstandingAsk[];
  linkedInquiry?: { id: string; title?: string; stage?: string } | null;
  /** Prepare routes through the panel: chase/offer → real expansion into
      the editable composer; movement → a real Shipping Slip draft. */
  onPrepareProposal?: (p: AiProposal) => void | Promise<void>;
  /** Durable dismissal (persisted per stable key). */
  onDismissProposal?: (p: AiProposal) => void;
  /** Key currently expanding — renders that card's button as busy. */
  preparingProposalKey?: string | null;
  /** Grounded facts for the To-answer checklist — the SAME map the
      composer's counter popover reads (one source, decision 6). */
  askFacts?: ReadonlyMap<string, AskFacts>;
  /** Drops a checklist fact snippet into the REAL composer. */
  onInsertSnippet?: (text: string) => void;
  /* ─── Trading agent proposals (trade-cards) ───
     The open ai_trade_proposals rows for THIS conversation (want /
     stock_match / sighting_match / relay), fetched by the panel, plus the
     prepare-only actions a card fires. Rendered BELOW the client-derived
     proposals — agent suggestions rank under the urgent client ones. */
  tradeProposals?: TradeProposalRow[];
  tradeCardActions?: TradeCardActions;
};

/* Fold state + the collapsible section primitive moved to the shared
   rail module (2026-07-11) when the Inquiry-detail rail gained the same
   adaptive treatment — one implementation, two surfaces. This surface
   keeps its own store key so inbox fold memory survives the move. */
const FOLD_STORE_KEY = "sprks.inbox.railFolds.v1";

/* Short absolute date for the deal-birth list. Includes the year once
   the deal is older than ~6 months so a multi-year thread still reads
   unambiguously (e.g. "15 Jan 2024" vs "15 Jan 2026"). */
function formatBirthDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const older = now.getTime() - d.getTime() > 180 * 86_400_000;
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    ...(sameYear && !older ? {} : { year: "numeric" }),
  });
}

/* AI-agent → visible-name map. Used on draft cards so the seller sees
   "Translator" or "Status reply" instead of the raw internal id. */
const AGENT_LABELS: Record<string, string> = {
  translator: "Translator",
  status_responder: "Status reply",
  draft_trigger: "Smart reply",
  intent_classifier: "Intent",
};

/* Tier-1 agents run auto-send when trust flags allow it; Tier-2 always
   wait for human approval. Used by DraftCard to flip the badge tone +
   label (2026-04-19 inbox-refinement #7). Keep in sync with the trust
   model in ConversationPanel / releaseTrust. */
const TIER_1_AGENTS = new Set(["translator", "status_responder"]);

/* Inline draft card — rendered in the rail's Drafts section. Shows the
   draft text, an expandable "show source" for translator/status-reply
   drafts (diff against the original body), and inline Approve/Reject/
   Edit buttons so the seller never has to scroll into the chat stream
   to act on a queued draft. 2026-04-19 inbox-refinement #6. */
function DraftCard({
  message,
  onApprove,
  onReject,
  onEdit,
}: {
  message: {
    id: string;
    body: string;
    fromAIAgent?: string;
    proposalPayload?: unknown;
  };
  onApprove?: (id: string) => void;
  onReject?: (id: string) => void;
  onEdit?: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [showSource, setShowSource] = useState(false);

  const agent = message.fromAIAgent ?? "";
  const isTier1 = TIER_1_AGENTS.has(agent);
  const agentLabel =
    AGENT_LABELS[agent] ??
    (agent.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) ||
      "AI draft");

  /* Draft body comes from the shared extractor (draftBody.ts) so the rail
     preview is byte-identical to what Approve / Edit drops in the composer —
     no more hand-mirrored parse drifting from ConversationPanel. `payload`
     and `quoted` are kept below for the separate source/context derivation. */
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const payload = message.proposalPayload as any;
  const quoted = message.body.match(/"([^"]+)"/);
  const draftText = extractDraftBody(message);
  /* Source/context: for translator → original body text, for status
     responder → the pre-quote explanation. */
  const sourceText: string | null = (() => {
    if (payload && typeof payload.originalBody === "string")
      return payload.originalBody;
    if (quoted) {
      /* Strip the first quoted segment out of body — what remains is
         the AI's explanation / source context. */
      const before = message.body.split(`"${quoted[1]}"`)[0]?.trim();
      if (before && before.length > 0) return before;
    }
    return null;
  })();
  const canDiff = sourceText !== null && sourceText.length > 0;

  return (
    <div className="border border-gray-200 bg-white rounded-md p-2 text-[11px] leading-snug">
      <div className="flex items-center gap-1.5 mb-1">
        <span className="text-[9px] font-semibold uppercase tracking-wider text-gray-700">
          {agentLabel}
        </span>
        <TierChip tier={isTier1 ? "1" : "2"} size="sm" />
      </div>
      <div className={`text-gray-800 ${expanded ? "" : "line-clamp-3"}`}>
        {draftText}
      </div>
      {draftText.length > 120 && (
        <button
          onClick={() => setExpanded((p) => !p)}
          className="text-[9px] text-gray-400 hover:text-gray-600 mt-0.5"
        >
          {expanded ? "less" : "more"}
        </button>
      )}
      {canDiff && (
        <div className="mt-1.5">
          <button
            onClick={() => setShowSource((p) => !p)}
            className="text-[9px] text-gray-500 hover:text-gray-700 underline-offset-2 hover:underline"
          >
            {showSource ? "hide source" : "show source"}
          </button>
          {showSource && (
            <div className="mt-1 p-1.5 rounded bg-gray-50 border border-gray-100 text-[10px] text-gray-600 italic whitespace-pre-wrap">
              {sourceText}
            </div>
          )}
        </div>
      )}
      <div className="flex items-center gap-1 mt-2">
        {onApprove && (
          <button
            onClick={() => onApprove(message.id)}
            className="px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px] font-medium hover:bg-emerald-100"
            title="Send draft as-is"
          >
            Approve
          </button>
        )}
        {onEdit && (
          <button
            onClick={() => onEdit(message.id)}
            className="px-1.5 py-0.5 rounded border border-gray-200 bg-white text-gray-700 text-[10px] font-medium hover:bg-gray-50"
            title="Open in reply box"
          >
            Edit
          </button>
        )}
        {onReject && (
          <button
            onClick={() => onReject(message.id)}
            className="px-1.5 py-0.5 rounded border border-gray-200 bg-white text-gray-500 text-[10px] font-medium hover:bg-gray-50 ml-auto"
            title="Discard draft"
          >
            Reject
          </button>
        )}
      </div>
    </div>
  );
}

/* Section is aliased to the shared InlineAiCard so the Inbox body reads
   with the same sentence-case 11px card chrome that Outreach + Inquiry
   detail use. The old uppercase-tracked Section primitive was retired
   2026-05-27 per Ben's three-rails-should-look-the-same lock. */
const Section = InlineAiCard;

export function CopilotRail({
  conversation,
  onClose,
  onNavigate,
  onJumpToMessage,
  onApproveDraft,
  onRejectDraft,
  onEditDraft,
  latestInboundKind,
  latestInboundConfidence,
  draftActive,
  onDraftRequest,
  onSwitchToLong,
  autoDraft,
  onPrepareAutoDraft,
  onDismissAutoDraft,
  outstandingAsks,
  metaQuestions,
  linkedInquiry,
  onPrepareProposal,
  onDismissProposal,
  preparingProposalKey,
  askFacts,
  onInsertSnippet,
  tradeProposals,
  tradeCardActions,
}: CopilotRailProps) {
  const store = useDeskStore();
  const msgs = useMessages();
  const toast = useToast();
  const { pushUndo } = useUndo();
  const [, bumpFold] = useReducer((x: number) => x + 1, 0);

  /* Draft-trigger arming state + the context predicate that decided which
     armed trigger applied to a thread both lived HERE only to feed the demo
     "Suggested triggers" module — removed 2026-07-07 (honest-UI). With no
     live consumer they were dead code, so they're gone; the trigger
     PREFERENCE still persists (Settings → Desk → Drafts, labelled "not live
     yet"), and the live-triggers wiring will bring its own arming + predicate
     when it's real. */

  /* Resolve contact once — used by multiple sections. UUID-first so a
     uuid-only contact (no numeric id) still resolves; the old numeric-only
     find showed "Unknown" / the email for those threads. */
  const contact = resolveConversationContact(store.contacts, conversation) as
    | { id: number; name?: string; vip?: boolean; country?: string; flag?: string }
    | undefined;

  /* Contact deals — derived once, used by profile + milestones + next-
     action. Memo dep includes `contact` (full object) rather than
     just `contact?.name` so the React Compiler's inference matches. */
  const contactDeals = useMemo(
    () =>
      store.deals.filter(
        (d) =>
          /* Guard the numeric clause: a uuid-only / unlinked thread has
             contactId undefined, so undefined === undefined would wrongly
             match every contactId-less deal. uuid-only contacts match by
             name (contact resolves uuid-first, so its name is present). */
          (conversation.contactId != null && d.contactId === conversation.contactId) ||
          (contact?.name && d.contactName === contact.name),
      ),
    [store.deals, conversation.contactId, contact],
  );

  /* Contact UUID — the AI tables (profile / payment / cadence) key on the
     Supabase contact uuid, which rides on the hydrated conversation /
     contact (the legacy `contactId` number won't match). Derived BEFORE
     allConversations so uuid-linked threads can group by it. */
  const contactUuid =
    (conversation as { contactUuid?: string }).contactUuid ??
    (contact as { uuid?: string } | undefined)?.uuid ??
    null;

  /* All conversations for this contact (phase 9 unified timeline uses
     the same projection; we reuse it here so milestones can see the
     earliest openedAt across every thread). */
  const allConversations = useMemo(
    () =>
      /* A linked contact groups all their threads — by legacy contactId
         when present, else by the contact UUID (worker-imported threads
         often carry ONLY the uuid; grouping just this thread there made
         the archive scan miss the contact's other conversations and the
         briefing claim "no record we sent it" over history it never
         searched — Codex P1, 2026-07-09). A FULLY unlinked sender (no
         id, no uuid) still scopes to just this conversation — grouping
         by null would pool every unlinked thread and fabricate "first
         contact" facts for the wrong sender. */
      conversation.contactId != null
        ? store.conversations.filter((c) => c.contactId === conversation.contactId)
        : contactUuid
          ? store.conversations.filter(
              (c) =>
                c.id === conversation.id ||
                (c as { contactUuid?: string }).contactUuid === contactUuid,
            )
          : store.conversations.filter((c) => c.id === conversation.id),
    [store.conversations, conversation.contactId, conversation.id, contactUuid],
  );

  /* Messages across all of this contact's conversations. Worker-imported
     rows can carry the conversation UUID instead of the legacy id, so
     match tolerantly on both — a strict id filter returned NOTHING for
     those threads and the archive trace silently skipped (review P2,
     2026-07-08; same tolerance as the store's getConversationMessages). */
  const contactMessages = useMemo(() => {
    const keys = new Set<string>();
    for (const c of allConversations) {
      keys.add(c.id);
      const u = (c as { uuid?: string }).uuid;
      if (u) keys.add(u);
    }
    return msgs.conversationMessages.filter((m) => {
      const mm = m as { conversationId: string; conversationUuid?: string };
      return (
        keys.has(mm.conversationId) ||
        (mm.conversationUuid != null && keys.has(mm.conversationUuid))
      );
    });
  }, [msgs.conversationMessages, allConversations]);

  /* THE one per-thread message list — uuid-tolerant (worker-imported
     rows key by conversation uuid) + chronologically sorted, computed
     ONCE and shared by every this-thread read below (briefing input,
     deal births, birth-backfill, latest-inbound, activity, drafts
     queue). Depending on the messages array + this conversation only
     (NOT the store's conversations array) keeps unrelated changes —
     another thread's unread tick — from re-deriving the briefing
     (swarm review, 2026-07-09). */
  const threadMessages = useMemo(() => {
    const uuid = (conversation as { uuid?: string }).uuid;
    return msgs.conversationMessages
      .filter((m) => {
        const mm = m as { conversationId: string; conversationUuid?: string };
        return (
          mm.conversationId === conversation.id ||
          (uuid != null &&
            (mm.conversationId === uuid || mm.conversationUuid === uuid))
        );
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [msgs.conversationMessages, conversation]);

  /* Is the contact's WHOLE history actually in the store? Messages load
     per-thread on open, so the archive scan may only see part of the
     contact's other conversations. The negative verdict's wording must
     say so (brief §4E: per-loaded-scope wording, never "all") — same
     freshness heuristic the store's loader uses: a thread counts as
     loaded when we hold a message at least as new as its last-message
     stamp (swarm review, 2026-07-09). */
  const contactHistoryComplete = useMemo(() => {
    const newestHeld = new Map<string, string>();
    for (const m of contactMessages) {
      const mm = m as { conversationId: string; conversationUuid?: string; createdAt: string };
      for (const k of [mm.conversationId, mm.conversationUuid]) {
        if (!k) continue;
        const prev = newestHeld.get(k);
        if (!prev || mm.createdAt > prev) newestHeld.set(k, mm.createdAt);
      }
    }
    return allConversations.every((c) => {
      const last = (c as { lastMessageAt?: string }).lastMessageAt;
      if (!last) return true; // nothing known to fetch
      const u = (c as { uuid?: string }).uuid;
      const held = [c.id, u]
        .map((k) => (k ? newestHeld.get(k) : undefined))
        .filter(Boolean)
        .sort()
        .pop();
      return held != null && held >= last;
    });
  }, [allConversations, contactMessages]);

  /* Deals born from a message inside THIS conversation. Over years of
     back-and-forth on one thread, this becomes the definitive index of
     "every ticket that came out of this relationship" — newest first
     so the reader sees recent work at the top of the rail, and clicks
     jump the chat to the originating message. */
  const conversationDealBirths = useMemo(() => {
    const convMsgIds = new Set(threadMessages.map((m) => m.id));
    return store.deals
      .filter((d) => d.createdFromMessageId && convMsgIds.has(d.createdFromMessageId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [store.deals, threadMessages]);

  const profile = buildContactProfile(conversation, contactDeals);

  /* Real activity facts — true today, derived from the messages already in
     the store (no backend dependency). For a LINKED contact, summarise
     their whole cross-thread history; for an UNLINKED sender, only this
     thread — otherwise every unlinked conversation (contactId null) would
     pool together and inflate the count. */
  const activityMessages =
    conversation.contactId != null ? contactMessages : threadMessages;
  const activity = useMemo(() => buildContactActivity(activityMessages), [activityMessages]);

  /* AI enrichment — worker-computed dossier + payment + cadence. Empty
     (honest "not analysed yet") until the worker has run for this contact. */
  const intel = useContactIntel(contactUuid, (conversation as { uuid?: string }).uuid ?? null);
  const fastestLagMinutes =
    intel.cadence.length > 0
      ? Math.min(...intel.cadence.map((c) => c.typicalLagMinutes))
      : null;

  /* Manual "Analyze now" — force a priority triage + highlights for a thread the
     worker skipped, errored on, or hasn't reached yet. Enqueues a priority
     ai_pending row (the worker drains it first, bypassing the daily budget cap,
     then refreshes the highlights inline) and polls the result back in. */
  const analyzeConvUuid = (conversation as { uuid?: string }).uuid ?? null;
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeErr, setAnalyzeErr] = useState<string | null>(null);
  const reloadIntel = intel.reload;
  const hasProfile = Boolean(intel.profile);
  useEffect(() => {
    if (!analyzing) return;
    const started = Date.now();
    const t = setInterval(() => {
      if (hasProfile || Date.now() - started > 40_000) {
        setAnalyzing(false);
        clearInterval(t);
        return;
      }
      reloadIntel();
    }, 3_000);
    return () => clearInterval(t);
  }, [analyzing, hasProfile, reloadIntel]);
  async function handleAnalyzeNow() {
    if (!analyzeConvUuid || analyzing) return;
    setAnalyzeErr(null);
    try {
      const res = await fetch("/api/desk/triage-now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: analyzeConvUuid }),
      });
      const data = (await res.json()) as { ok?: boolean; enqueued?: boolean; reason?: string };
      if (!data.ok) {
        setAnalyzeErr(data.reason ?? "Couldn't queue analysis.");
        return;
      }
      if (!data.enqueued && !/already queued/i.test(data.reason ?? "")) {
        /* Nothing to classify (e.g. an outbound-only thread with no message from
           them yet) — show the honest reason instead of spinning to a timeout. */
        setAnalyzeErr(data.reason ?? "Nothing to analyze yet.");
        return;
      }
      setAnalyzing(true); // kicks off the poll-for-result effect
    } catch {
      setAnalyzeErr("Couldn't reach the analyzer.");
    }
  }

  /* Active deal on this conversation. Same heuristic ConversationPanel
     uses — latest CLIENT-VISIBLE inbound's dealId, else any non-shipped
     deal for this contact + entity. (A team-internal inbound-shaped row
     must not drive deal attachment — matches latestClientVisibleInbound.)
     Reads the shared uuid-tolerant thread list — the old strict-id
     filter missed worker-imported rows (swarm review, 2026-07-09). */
  const latestInbound = [...threadMessages]
    .filter((m) => classifyMessage(m).isInboundClient)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const deal =
    (latestInbound?.dealId ? contactDeals.find((d) => d.id === latestInbound.dealId) : undefined) ??
    contactDeals.find(
      // Compare by legal entity so OJ brand tags (aa/aj/hd) roll up together and
      // an entity self-heal flip (2026-07-04) doesn't mis-pick the active deal.
      (d) => legalEntityOf(d.entity) === legalEntityOf(conversation.primaryEntity) && d.stage !== "ship",
    );

  /* ─── The briefing — the rail's answer, composed from checks that
     actually RAN (inbox-copilot-briefing decisions 1-3). This replaces
     the old per-stage advice stub, which showed the SAME fabricated
     numbers ("-24%", "36h") to every contact — deleted 2026-07-08
     (honest-UI; CONTRACT FORB-1). Pure composition; offer history is
     the one async input and carries its own honest status. */
  const offers = useOfferHistoryChecked(
    contactUuid,
    conversation.contactId ?? (contact as { id?: number } | undefined)?.id ?? null,
    contact?.name,
  );
  /* Operator's EFFECTIVE Regional-format preset (org policy folded in) —
     briefing price labels follow the picker, not the module default
     (review P2, 2026-07-08). Re-renders on preset flip. */
  const locale = useLocaleConfig().effective;

  /* The contact's other open inquiries (same legal entity) — feeds the
     which-inquiry Needs-you question when the thread is ambiguous. */
  const openInquiries = useMemo(
    () =>
      contactDeals
        .filter(
          (d) =>
            d.stage !== "ship" &&
            legalEntityOf(d.entity) === legalEntityOf(conversation.primaryEntity),
        )
        .map((d) => ({ id: d.id, title: d.title, stage: d.stage })),
    [contactDeals, conversation.primaryEntity],
  );

  const briefing: Briefing = useMemo(() => {
    const le = legalEntityOf(conversation.primaryEntity);
    const entity = le === "oj" || le === "gd" ? le : "br";
    return composeBriefing({
      conversation: conversation as unknown as {
        id: string;
        owes?: string;
        lastMessageAt?: string;
        lastInboundAt?: string;
        lastOutboundAt?: string;
      },
      clientAsks: outstandingAsks ?? [],
      metaQuestions: metaQuestions ?? [],
      threadMessages: threadMessages as unknown as TraceMessage[],
      contactMessages: contactMessages as unknown as TraceMessage[],
      contactHistoryComplete,
      stones: stonesData,
      entity,
      inquiry: deal
        ? { id: deal.id, title: deal.title, stage: deal.stage, value: deal.value }
        : linkedInquiry ?? null,
      openInquiries,
      offers,
      proposalActions: (conversation as { aiProposalActions?: unknown })
        .aiProposalActions,
      /* Date.now() is safe here — the rail mounts only after the
         client-side open toggle, never during hydration (same rule as
         the proposals memo below). */
      now: Date.now(),
      locale,
    });
  }, [
    conversation,
    outstandingAsks,
    metaQuestions,
    threadMessages,
    contactMessages,
    contactHistoryComplete,
    deal,
    linkedInquiry,
    openInquiries,
    offers,
    locale,
  ]);

  /* ── The view plan — the panel reads the room (decision 3) ──
     Pure classifier over facts already in hand; re-derives on inbound/
     state change like the briefing, never on keystroke. Section ORDER
     + initial fold state come from here; the operator's manual toggle
     (durable fold override) wins per (conversation, section). */
  const effectiveInquiry = deal ?? linkedInquiry ?? null;
  const contactFirstSeenDays = useMemo(() => {
    if (!activity.firstAt) return null;
    const t = Date.parse(activity.firstAt);
    if (!Number.isFinite(t)) return null;
    return Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
  }, [activity.firstAt]);
  const livePlan = useMemo(
    () =>
      classifyRailView({
        owes: (conversation as { owes?: string }).owes,
        openAskCount: outstandingAsks?.length ?? 0,
        offerCount:
          offers.status === "ready"
            ? offers.entries.filter((e) => !e.needsConfirm).length
            : 0,
        inquiryStage: effectiveInquiry?.stage ?? null,
        /* Known if we resolved a contact OR carry a contact link (UUID-only
           contacts have no numeric contactId but are still established, so keying
           on contactId alone mis-labelled them as first-contact/unknown). */
        contactKnown:
          contact != null ||
          contactUuid != null ||
          conversation.contactId != null,
        contactFirstSeenDays,
        contactMessageCount: activity.messageCount,
        state: (conversation as { state?: string }).state,
        effectiveCategory: (conversation as { effectiveCategory?: string })
          .effectiveCategory,
        category: (conversation as { category?: string }).category,
        verdict: (conversation as { verdict?: string }).verdict,
        categoryConfirmed: (conversation as { categoryConfirmed?: boolean })
          .categoryConfirmed,
        tags: (conversation as { tags?: string[] }).tags,
        /* "All answered" is a claim — never make it about a newest
           inbound the worker hasn't read (freshness gate, 2026-07-11). */
        latestInboundAnalyzed: briefing.askFreshness !== "stale",
      }),
    [
      conversation,
      outstandingAsks,
      offers,
      effectiveInquiry,
      contactFirstSeenDays,
      activity.messageCount,
      briefing.askFreshness,
    ],
  );

  /* ── Hold the plan steady mid-read (hardening, 2026-07-11) ──
     A new inbound re-classifies the thread; re-sorting the sections
     under Ben's eyes is disorienting. The RENDERED plan re-syncs to the
     live one only on: a conversation switch, the offer-ledger read
     settling (first seconds only — a loading ledger classifies with
     offerCount 0), a freshness flip (his own Analyze tap resolving),
     or window refocus. Section CONTENT stays fully live throughout —
     only order + auto-expand hold still. */
  const planSyncKey = `${conversation.id}|${offers.status !== "loading"}|${briefing.askFreshness}`;
  const [heldPlan, setHeldPlan] = useState({
    key: planSyncKey,
    plan: livePlan,
  });
  if (heldPlan.key !== planSyncKey) {
    /* Render-time re-sync — the sanctioned previous-render-state pattern
       (same as AskChecklist's conversation-switch reset). */
    setHeldPlan({ key: planSyncKey, plan: livePlan });
  }
  const livePlanRef = useRef(livePlan);
  livePlanRef.current = livePlan;
  useEffect(() => {
    const refresh = () =>
      setHeldPlan((h) =>
        h.plan === livePlanRef.current
          ? h
          : { key: h.key, plan: livePlanRef.current },
      );
    const onVis = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  const viewPlan = heldPlan.plan;

  /* Section open/closed: operator override (durable, localStorage-backed)
     beats the view default; a section missing from the plan defaults
     collapsed. order() gives the CSS `order` so one JSX block reflows
     per view (sections keep stable keys → no remount, no lost scroll). */
  const sectionOpen = (id: RailSectionId): boolean => {
    const override = getRailFold(FOLD_STORE_KEY, conversation.id, id);
    if (override !== undefined) return override;
    return viewPlan.expanded[id] ?? false;
  };
  const toggleSection = (id: RailSectionId) => {
    setRailFold(FOLD_STORE_KEY, conversation.id, id, !sectionOpen(id));
    bumpFold();
  };
  const sectionOrder = (id: RailSectionId): number => {
    const i = viewPlan.order.indexOf(id);
    return i < 0 ? 90 : i * 10;
  };

  /* Needs-you answers persist under option-encoded keys in the SAME
     per-conversation actions map the proposal buttons use — no new
     storage (CONTRACT PERS-1..3); undo per the take-back standard. */
  const handleNeedsYouAnswer = (q: NeedsYouQuestion, optionId: string) => {
    const fullKey = `${q.key}:${optionId}`;
    store.recordAiProposalAction(conversation.id, fullKey, "consumed");
    const undoConvId = conversation.id;
    pushUndo({
      id: `needsyou-${fullKey}`,
      label: "noted answer",
      undo: () => store.clearAiProposalAction(undoConvId, fullKey),
    });
    toast.show("Noted — the briefing remembers it. Undo if wrong.", "success");
  };
  const handleNeedsYouSkip = (q: NeedsYouQuestion) => {
    store.recordAiProposalAction(conversation.id, q.key, "dismissed");
    const undoConvId = conversation.id;
    pushUndo({
      id: `needsyou-skip-${q.key}`,
      label: "hidden question",
      undo: () => store.clearAiProposalAction(undoConvId, q.key),
    });
  };

  /* Receipt-chip → evidence jump: message receipts scroll the thread. Prefer
     the thread's fold-aware reveal-and-scroll (ConversationPanel bridges it to
     SingleStreamChat) so a jump into a collapsed call/set-aside fold expands it
     first; fall back to a raw scroll only when the bridge isn't wired. */
  const jumpToMessage = (messageId: string) => {
    if (onJumpToMessage) {
      onJumpToMessage(messageId);
      return;
    }
    const el = document.getElementById(`msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("ring-2", "ring-accent-ring", "rounded-lg");
    window.setTimeout(() => {
      el.classList.remove("ring-2", "ring-accent-ring", "rounded-lg");
    }, 1800);
  };

  /* ─── Proactive proposals (inbox-ai-deal-memory later slices) ───
     Chase / offer / movement, derived FRESH from real signals (pure,
     unit-tested deriveProposals); only operator actions persist, read
     back as actedKeys. Date.now() is safe here — the rail mounts only
     after the client-side open toggle, never during hydration. */
  const proposals = useMemo(
    () =>
      deriveProposals({
        conversation: conversation as unknown as {
          id: string;
          state?: string;
          tags?: string[];
          owes?: string;
          lastMessageAt?: string;
          lastInboundAt?: string;
          lastOutboundAt?: string;
          /* Triage trio — deriveProposals mirrors effectiveCategory()
             (verdict-first unless confirmed) so a Noise-bucketed thread
             can never earn a follow-up card (review P1). */
          category?: string;
          verdict?: string;
          categoryConfirmed?: boolean;
        },
        asks: outstandingAsks ?? [],
        inquiry: linkedInquiry,
        now: Date.now(),
        actedKeys: actedKeysOf(
          (conversation as { aiProposalActions?: unknown }).aiProposalActions,
        ),
      }),
    [conversation, outstandingAsks, linkedInquiry],
  );

  /* Lifetime suggestion outcomes across every loaded thread — reads
     the per-conversation action maps the Prepare/Confirm ("consumed")
     and Dismiss writes maintain. No new storage, no query: the loaded
     working set IS the record (actions only exist where an operator
     clicked). */
  const suggestionTally = useMemo(() => {
    let used = 0;
    let hidden = 0;
    let answered = 0;
    let receipts = 0;
    let listThreads = 0;
    for (const c of store.conversations) {
      const actions = c.aiProposalActions;
      if (!actions) continue;
      for (const [k, v] of Object.entries(actions)) {
        if (isNeedsYouActionKey(k)) {
          /* A Needs-you tap is Ben ANSWERING the AI's question, not a
             suggestion being taken — counting it as "used" inflates the
             accuracy metric the autonomy gate reads (review P3,
             2026-07-08). Tracked as its own count; skips don't count
             anywhere (hiding a question ≠ hiding a suggestion). */
          if (v?.action === "consumed") answered++;
          continue;
        }
        /* New-interaction telemetry (hardening, 2026-07-11) — each in
           its honest bucket so the autonomy gate's used/hidden ratio
           stays a measure of suggestion QUALITY only:
           - askfact: a grounded chip inserted into the reply = a
             suggestion genuinely taken → counts as used (falls through).
           - receipt: evidence opened (deadline jump) — verification
             behavior, its own count.
           - engaged: the ask list opened from the composer counter —
             one per conversation, engagement only. */
        if (k.startsWith("receipt:")) {
          if (v?.action === "consumed") receipts++;
          continue;
        }
        if (k === "engaged:asklist") {
          if (v?.action === "consumed") listThreads++;
          continue;
        }
        if (v?.action === "consumed") used++;
        else if (v?.action === "dismissed") hidden++;
      }
    }
    return { used, hidden, answered, receipts, listThreads };
  }, [store.conversations]);

  /* ─── Provenance back-fill (inbox-ai-deal-memory later slices) ───
     For contact inquiries with NO birth data, the scorer proposes the
     most likely birth message in THIS thread — confidence-labeled,
     operator-confirmed only, never silent (FORB-3). One card at a time
     keeps the rail calm; the next-best appears once this one is
     handled. */
  const birthBackfill = useMemo(() => {
    const acted = actedKeysOf(
      (conversation as { aiProposalActions?: unknown }).aiProposalActions,
    );
    return (
      deriveBirthBackfills({
        deals: contactDeals,
        messages: threadMessages,
        actedKeys: acted,
      })[0] ?? null
    );
  }, [threadMessages, conversation, contactDeals]);

  const confirmBirthBackfill = () => {
    if (!birthBackfill) return;
    /* sourceMessageIds ONLY — createdFromMessageId means "created from
       this flow" and back-fill isn't that (INV-10/EDGE-8). Persists via
       the existing deals diff-effect → inquiry data blob. */
    store.updateDeal(birthBackfill.inquiryId, {
      sourceMessageIds: [birthBackfill.messageId],
    });
    store.recordAiProposalAction(conversation.id, birthBackfill.key, "consumed");
    const undoConvId = conversation.id;
    const undoKey = birthBackfill.key;
    pushUndo({
      id: `backfill-${birthBackfill.inquiryId}`,
      label: "born-from link",
      undo: () => {
        store.updateDeal(birthBackfill.inquiryId, {
          sourceMessageIds: undefined,
        });
        /* Also un-consume the proposal — undo that clears the link but
           leaves the key consumed would bury the suggestion forever
           (review): the operator could neither re-confirm nor reject. */
        store.clearAiProposalAction(undoConvId, undoKey);
      },
    });
    toast.show(
      `${birthBackfill.inquiryId} now links back to that message — undo if it's wrong`,
      "success",
    );
  };

  /* Drafts queue — any non-ai-handled AI message in this conversation.
     Includes translator + status_responder + draft_trigger drops. */
  const pendingDrafts = useMemo(
    () => threadMessages.filter((m) => m.channel === "ai" && !m.aiHandled),
    [threadMessages],
  );

  /* Demo "Suggested triggers" module removed 2026-07-07 (honest-UI): the
     context-narrowing (applicableArmed) + simulateTrigger helpers that fed it
     went with it — they only ever produced a fake queued draft. Trigger arming
     still lives in Settings → Desk → Drafts; the live wiring will bring its own
     surface when it's real. */

  return (
    <aside className="w-[320px] shrink-0 border-l border-gray-200 bg-white flex flex-col min-h-0">
      {/* Rail header — sparkle + section name + view-label + collapse
          chevron. Height + top padding are locked to the conversation
          panel header (px py-2.5, total 59px) so "Copilot" sits TOP-
          aligned on the exact same horizontal line as the contact name
          (which is the top row of that header) and the two header
          bottom-borders align. The contact name is NOT repeated here —
          it already leads the conversation header. items-start puts the
          title on the name's line; the right-hand controls self-center
          in the bar. The Inbox rail keeps its parent-controlled close
          (the Inbox layout owns visibility). */}
      <div className="shrink-0 flex items-start justify-between px-3 py-2.5 h-[59px] border-b border-gray-200">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13px] text-gray-700" aria-hidden="true">✦</span>
          <div className="text-[12px] font-semibold text-gray-900">
            Copilot
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 ml-2 self-center">
          {/* View label — descriptive only (decision 4): it names what
              the panel is showing so a reorder never feels random; the
              operator's lever is expand/collapse, not this. */}
          <span
            className="text-[9px] px-1.5 py-0.5 rounded-full border border-gray-200 bg-gray-50 text-gray-500 whitespace-nowrap"
            title="The Copilot arranges itself for this conversation"
          >
            {viewPlan.label}
          </span>
          <button
            onClick={onClose}
            className="text-[13px] text-gray-400 hover:text-gray-700 w-6 h-6 inline-flex items-center justify-center rounded hover:bg-gray-50"
            title="Collapse rail"
            aria-label="Collapse rail"
          >
            ▸
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 bg-gray-50/40 px-3 py-3 flex flex-col gap-2">
        {/* ─── To answer — the ONE ask home (decision 6). The composer's
            old "They asked" box now lives here: the full canonical client
            list, live coverage ticks, grounded insert chips. Deadlines
            ride on top when a dated commitment is open. Renders only with
            asks (earns-its-place). */}
        {outstandingAsks && outstandingAsks.length > 0 && (
          <CollapsibleSection
            title={`To answer · ${outstandingAsks.length}`}
            essence={`${outstandingAsks.length} open`}
            open={sectionOpen("asks")}
            onToggle={() => toggleSection("asks")}
            order={sectionOrder("asks")}
          >
            {briefing.deadlines.length > 0 && (
              <div className="mb-2 space-y-1">
                {briefing.deadlines.map((d) => (
                  <button
                    key={d.dueIso}
                    type="button"
                    onClick={() => {
                      /* Receipt-open telemetry — counted separately from
                         "used" (checking evidence ≠ taking a suggestion).
                         Recorded once per receipt: each record round-trips
                         to the server and the capped map evicts oldest. */
                      const rk = `receipt:deadline:${d.jumpMessageId ?? d.dueIso}`;
                      const acted = (
                        conversation as {
                          aiProposalActions?: Record<string, { action?: string }>;
                        }
                      ).aiProposalActions;
                      if (acted?.[rk]?.action !== "consumed")
                        store.recordAiProposalAction(
                          conversation.id,
                          rk,
                          "consumed",
                        );
                      if (d.jumpMessageId) jumpToMessage(d.jumpMessageId);
                    }}
                    className="w-full flex items-center gap-1.5 text-left"
                    title={`From: “${d.sourceText}” — click to jump`}
                  >
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded border font-medium tabular-nums whitespace-nowrap ${
                        d.overdue
                          ? "border-amber-200 bg-amber-50 text-amber-700"
                          : "border-gray-200 bg-white text-gray-600"
                      }`}
                    >
                      ◷ {d.label}
                    </span>
                    <span className="text-[10px] text-gray-500 truncate">
                      {d.distance}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <AskChecklist
              conversationId={conversation.id}
              asks={outstandingAsks}
              askFacts={askFacts}
              onInsert={onInsertSnippet}
              onFactInserted={(k) => {
                /* Skip when already recorded — every record round-trips
                   to the server and the 50-key map evicts oldest, so
                   repeat telemetry must not churn real actions out. */
                const acted = (
                  conversation as {
                    aiProposalActions?: Record<string, { action?: string }>;
                  }
                ).aiProposalActions;
                if (acted?.[`askfact:${k}`]?.action === "consumed") return;
                store.recordAiProposalAction(
                  conversation.id,
                  `askfact:${k}`,
                  "consumed",
                );
              }}
            />
          </CollapsibleSection>
        )}

        {/* ─── The briefing — the rail ANSWERS the thread's live question
            from checks that ran, each claim with a receipt; a check that
            couldn't run says so (inbox-copilot-briefing decisions 1-3).
            Under it: Needs-you one-taps, then the prepared reply (same
            single-source draft as the composer pin — decision 8/10:
            Prepare pre-fills the REAL composer, nothing sends). */}
        <CollapsibleSection
          title="✦ Checked for you"
          essence={
            briefing.checks.filter((c) => c.status === "ran").length > 0
              ? `${briefing.checks.filter((c) => c.status === "ran").length} checks`
              : undefined
          }
          open={sectionOpen("briefing")}
          onToggle={() => toggleSection("briefing")}
          order={sectionOrder("briefing")}
        >
          {/* Situation line — tri-state (spar fold, 2026-07-11). "Nothing
              open" is a CLAIM; it renders only when the newest inbound was
              actually analyzed. Awaiting-analysis renders the honest state
              plus a one-tap Analyze (same endpoint as the Profile button);
              with older asks still open the wording says the list may be
              behind rather than pretending it's current. */}
          {briefing.askFreshness === "stale" ? (
            <div className="mb-1">
              <div className="text-[11px] font-semibold text-gray-900 leading-snug">
                {briefing.question
                  ? "Newest message not analyzed yet — the list may be behind."
                  : "Newest message not analyzed yet."}
              </div>
              <div className="flex items-center gap-1.5 mt-1">
                <button
                  type="button"
                  onClick={handleAnalyzeNow}
                  disabled={analyzing || !analyzeConvUuid}
                  title="Run AI triage + extraction for this conversation now"
                  className="text-[10px] px-2 py-1 rounded border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-default inline-flex items-center gap-1"
                >
                  <span
                    aria-hidden="true"
                    className={analyzing ? "animate-spin" : ""}
                  >
                    {analyzing ? "⟳" : "✦"}
                  </span>
                  <span>{analyzing ? "Analyzing…" : "Analyze now"}</span>
                </button>
                {analyzeErr && (
                  <span className="text-[9px] text-amber-600">{analyzeErr}</span>
                )}
              </div>
            </div>
          ) : !briefing.question ? (
            <div className="text-[11px] font-semibold text-gray-900 leading-snug">
              Nothing open from them right now.
            </div>
          ) : null}

          {/* Answer sentences — facts only, click jumps to evidence. */}
          {briefing.sentences.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {briefing.sentences.map((s, i) => (
                <li key={`${s.check}-${i}`} className="flex gap-1.5 items-start">
                  <span className="text-gray-300 shrink-0 leading-snug" aria-hidden="true">
                    ·
                  </span>
                  {s.jumpMessageId ? (
                    <button
                      type="button"
                      onClick={() => jumpToMessage(s.jumpMessageId!)}
                      className="text-left text-[10.5px] text-gray-700 leading-snug hover:text-gray-700"
                      title="Jump to the message this is based on"
                    >
                      <TranslatedText text={s.text} />
                    </button>
                  ) : (
                    <span className="text-[10.5px] text-gray-700 leading-snug">
                      <TranslatedText text={s.text} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {/* Operator memory — answers already given. */}
          {briefing.noted.map((n) => (
            <div key={n} className="mt-1 text-[10px] text-gray-500 italic">
              <TranslatedText text={n} />
            </div>
          ))}

          {/* Receipts — what was checked; ○ = couldn't check + why. */}
          {briefing.checks.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap mt-1.5">
              {briefing.checks.map((c) => (
                <span
                  key={c.id}
                  className={`inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded border tabular-nums ${
                    c.status === "ran"
                      ? "border-gray-200 bg-white text-gray-500"
                      : "border-amber-200 bg-amber-50 text-amber-700"
                  }`}
                  title={
                    c.status === "ran"
                      ? `Checked: ${c.label.toLowerCase()}`
                      : c.reason ?? "couldn't check"
                  }
                >
                  <span aria-hidden="true">{c.status === "ran" ? "✓" : "○"}</span>
                  <span>{c.label}</span>
                </span>
              ))}
            </div>
          )}

          {/* Needs-you — the AI's own blockers as one-tap questions.
              An answer persists on the conversation (undo available)
              and re-derives the briefing + the composer strip. */}
          {briefing.needsYou.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {briefing.needsYou.map((q) => (
                <li
                  key={q.key}
                  className="border border-blue-200 bg-blue-50/40 rounded-md p-2"
                >
                  <div className="text-[9px] font-semibold uppercase tracking-wider text-blue-700 mb-0.5">
                    ✦ The AI can't tell
                  </div>
                  <div className="text-[10.5px] text-gray-800 leading-snug">
                    <TranslatedText text={q.question} />
                  </div>
                  <div className="flex items-center gap-1 flex-wrap mt-1.5">
                    {q.options.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => handleNeedsYouAnswer(q, o.id)}
                        className="px-1.5 py-0.5 rounded border border-blue-300 bg-white text-blue-700 text-[10px] font-medium hover:bg-blue-50"
                        title="One tap — saved to this conversation's memory, undo available"
                      >
                        {o.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleNeedsYouSkip(q)}
                      className="px-1.5 py-0.5 rounded border border-gray-200 bg-white text-gray-500 text-[10px] font-medium hover:bg-gray-50 ml-auto"
                      title="Hide this question for this thread"
                    >
                      Skip
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Prepared reply — the worker's draft, single source with the
              composer pin. Labeled a suggestion, visually subordinate to
              the fact sentences above (decision 3). */}
          {autoDraft ? (
            <div className="border border-gray-200 bg-white rounded-md p-2 mt-2">
              <div className="flex items-center gap-1.5 mb-1">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-gray-700">
                  ✦ Suggested {autoDraft.chipLabel ?? "reply"} — your voice
                </span>
                {autoDraft.isDemo && (
                  <span className="text-[8px] font-bold text-amber-600 border border-amber-300 rounded px-1">
                    ✦ DEMO
                  </span>
                )}
              </div>
              <div className="text-[11px] text-gray-800 leading-snug line-clamp-3 whitespace-pre-wrap">
                {autoDraft.body}
              </div>
              {autoDraft.why && (
                /* The RATIONALE renders in the viewer's language; the draft
                   BODY above deliberately does not — that text is what will
                   leave for the client, in the client's language, and
                   swapping it on screen would show the operator something
                   other than what they are about to send. */
                <div className="text-[9px] text-gray-400 mt-1 line-clamp-2">
                  <TranslatedText text={autoDraft.why} />
                </div>
              )}
              <div className="flex items-center gap-1 mt-2">
                <button
                  type="button"
                  onClick={() => onPrepareAutoDraft?.(autoDraft.body)}
                  className="px-1.5 py-0.5 rounded border border-gray-300 bg-gray-50 text-gray-700 text-[10px] font-medium hover:bg-gray-100"
                  title="Open the reply box pre-filled with this draft — nothing sends until you do"
                >
                  Prepare reply
                </button>
                <button
                  type="button"
                  onClick={() => onDismissAutoDraft?.()}
                  className="px-1.5 py-0.5 rounded border border-gray-200 bg-white text-gray-500 text-[10px] font-medium hover:bg-gray-50 ml-auto"
                  title="Discard this suggestion"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ) : (
            <div className="text-[9px] text-gray-400 italic mt-1.5">
              ✦ Nothing pre-drafted for this thread yet.
            </div>
          )}

          {/* Proactive proposals — the same engine reacting to events
              (decision 11): silence → chase, price ask on an open
              inquiry → offer, shipping ask on an agreed/ready inquiry →
              movement papers. PREPARE-only: chase/offer land in the
              editable composer, movement creates a draft document —
              nothing sends, nothing claims (decision 10). Dismiss is
              durable per stable key. Capped stack; the overflow line
              stays honest. */}
          {proposals.length > 0 && (
            <ul className="space-y-1.5 mt-2">
              {proposals.slice(0, 3).map((p) => {
                const busy = preparingProposalKey === p.key;
                const kindLabel =
                  p.kind === "chase"
                    ? "Follow up"
                    : p.kind === "offer"
                      ? "Offer"
                      : "Shipping";
                return (
                  <li
                    key={p.key}
                    className="border border-gray-200 bg-white rounded-md p-2"
                  >
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="text-[9px] font-semibold uppercase tracking-wider text-gray-700">
                        ✦ {kindLabel}
                      </span>
                      {p.inquiryId && (
                        <span className="font-mono text-[9px] text-gray-400 tabular-nums">
                          {p.inquiryId}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-medium text-gray-800 leading-snug">
                      {p.title}
                    </div>
                    <div className="text-[10px] text-gray-500 leading-snug mt-0.5">
                      <TranslatedText text={p.reason} />
                    </div>
                    <div className="flex items-center gap-1 mt-1.5">
                      {onPrepareProposal && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onPrepareProposal(p)}
                          className="px-1.5 py-0.5 rounded border border-gray-300 bg-gray-50 text-gray-700 text-[10px] font-medium hover:bg-gray-100 disabled:opacity-60"
                          title={
                            p.kind === "movement"
                              ? "Create a Shipping Slip draft — nothing sends"
                              : "Write this in your voice into the reply box — nothing sends until you do"
                          }
                        >
                          {busy
                            ? "✦ Writing…"
                            : p.kind === "movement"
                              ? "Prepare papers"
                              : "Prepare reply"}
                        </button>
                      )}
                      {onDismissProposal && (
                        <button
                          type="button"
                          onClick={() => onDismissProposal(p)}
                          className="px-1.5 py-0.5 rounded border border-gray-200 bg-white text-gray-500 text-[10px] font-medium hover:bg-gray-50 ml-auto"
                          title="Hide this suggestion — a green Undo appears in case of a mis-click"
                        >
                          Dismiss
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
              {proposals.length > 3 && (
                <li className="text-[9px] text-gray-400 px-0.5">
                  +{proposals.length - 3} more suggestion
                  {proposals.length - 3 === 1 ? "" : "s"}
                </li>
              )}
            </ul>
          )}
          {/* Trading agent cards (want / stock / sighting / relay) — the
              ai_trade_proposals feed, rendered BELOW the client-derived
              proposals above. Prepare-only: every action drafts or writes a
              Ticket/Candidate, never sends (2026-07-17 rule). */}
          {tradeProposals && tradeProposals.length > 0 && tradeCardActions && (
            <TradeProposalCards
              proposals={tradeProposals}
              actions={tradeCardActions}
            />
          )}
          {/* Honesty meter for the whole surface — outcomes of AI
              suggestions across the threads currently loaded, read from
              the same per-conversation action maps the buttons write.
              Copy says "loaded threads", never "all" — the store may be
              paginated, so an absolute claim could undercount silently.
              This is the number that decides whether the cards earn more
              autonomy (used) or a rethink (mostly hidden). */}
          {suggestionTally.used +
            suggestionTally.hidden +
            suggestionTally.answered +
            suggestionTally.receipts +
            suggestionTally.listThreads >
            0 && (
            <div className="mt-1.5 pt-1.5 border-t border-gray-100 text-[9px] text-gray-400">
              {/* Segments render only when non-zero — an answers-only state
                  must not read "0 used · 0 hidden" under a Suggestions
                  label (Codex P3, 2026-07-09). */}
              ✦ Copilot, loaded threads:{" "}
              {[
                suggestionTally.used + suggestionTally.hidden > 0
                  ? `${suggestionTally.used} used · ${suggestionTally.hidden} hidden`
                  : null,
                suggestionTally.answered > 0
                  ? `${suggestionTally.answered} question${suggestionTally.answered === 1 ? "" : "s"} answered`
                  : null,
                suggestionTally.receipts > 0
                  ? `${suggestionTally.receipts} receipt${suggestionTally.receipts === 1 ? "" : "s"} opened`
                  : null,
                suggestionTally.listThreads > 0
                  ? `list opened in ${suggestionTally.listThreads} thread${suggestionTally.listThreads === 1 ? "" : "s"}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
        </CollapsibleSection>

        {/* ─── Inquiry & history — the business trace in ONE compact
            section (was four stacked boxes: Current inquiry / births /
            Born-from / Milestones — merged per inbox-copilot-briefing
            decision 6). Live inquiry first, then inquiries born in this
            thread (click → jump to the origin message), the confidence-
            labeled born-from suggestion when one exists, then real
            dated milestones. Collapsed to a summary row off first-
            contact/quiet views (decision 4). */}
        <CollapsibleSection
          title="Inquiry & history"
          essence={
            deal
              ? `${deal.id} · ${deal.stage}`
              : conversationDealBirths.length > 0
                ? `${conversationDealBirths.length} started here`
                : activity.firstAt
                  ? `first contact ${formatBirthDate(activity.firstAt)}`
                  : undefined
          }
          open={sectionOpen("history")}
          onToggle={() => toggleSection("history")}
          order={sectionOrder("history")}
        >
          <div className="space-y-2">
            {deal && (
              <div className="text-[11px] text-gray-800">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[9px] text-gray-400 tabular-nums">{deal.id}</span>
                  <span className="truncate flex-1">{deal.title}</span>
                </div>
                <div className="flex items-center gap-2 mt-1 text-[10px] text-gray-500">
                  <span className="capitalize font-medium">{deal.stage}</span>
                  <span className="text-gray-300">·</span>
                  <span className="tabular-nums">{deal.value}</span>
                  <button
                    onClick={() => onNavigate?.("sf-pipe")}
                    className="ml-auto text-[10px] text-gray-600 hover:text-gray-700 font-medium"
                  >
                    Open in Tickets →
                  </button>
                </div>
              </div>
            )}

            {conversationDealBirths.length > 0 && (
              <div>
                <div className="text-[9px] font-medium text-gray-400 mb-1">
                  Started in this conversation · {conversationDealBirths.length}
                </div>
                <ul className="space-y-1">
                  {conversationDealBirths.map((d) => (
                    <li key={d.id}>
                      <button
                        onClick={() => {
                          const mid = d.createdFromMessageId;
                          if (mid) jumpToMessage(mid);
                        }}
                        className="w-full text-left p-2 rounded-md border border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50 transition-colors"
                        title={`Jump to origin message · ${d.title}`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[9px] tabular-nums text-gray-700">
                            {d.id}
                          </span>
                          <span className="text-[10px] text-gray-400 tabular-nums" suppressHydrationWarning>
                            · {formatBirthDate(d.createdAt)}
                          </span>
                          <span className="ml-auto text-[8px] uppercase tracking-wider text-gray-400 font-medium capitalize">
                            {d.stage}
                          </span>
                        </div>
                        <div className="text-[11px] text-gray-800 leading-snug truncate mt-0.5">
                          {d.title}
                        </div>
                        {d.value && (
                          <div className="text-[9.5px] text-gray-500 tabular-nums mt-0.5">
                            {d.value}
                          </div>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Born-from suggestion — confidence-labeled, operator-
                confirmed only (honest-UI lock). The evidence quote
                renders ONLY when the message has text (FORB-4: an
                empty “” quote is furniture, not evidence — the jump
                still works from Confirm's context). */}
            {birthBackfill && (
              <div className="border border-gray-200 bg-white rounded-md p-2 text-[11px] text-gray-800 leading-snug">
                <div className="flex items-center gap-1.5">
                  <span className="text-[8px] uppercase tracking-wider font-semibold text-gray-400">
                    Born from — suggested · {birthBackfill.confidence}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="font-mono text-[9px] text-gray-700 tabular-nums">
                    {birthBackfill.inquiryId}
                  </span>
                  {birthBackfill.inquiryTitle && (
                    <span className="truncate flex-1">{birthBackfill.inquiryTitle}</span>
                  )}
                </div>
                <div className="text-[10px] text-gray-500 mt-0.5">
                  <TranslatedText text={birthBackfill.reason} />
                </div>
                {birthBackfill.messagePreview.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => jumpToMessage(birthBackfill.messageId)}
                    className="mt-1 w-full text-left text-[10px] text-gray-600 italic border border-gray-100 bg-gray-50 rounded px-1.5 py-1 hover:border-gray-300 hover:bg-gray-50"
                    title="Jump to this message in the thread"
                  >
                    “{birthBackfill.messagePreview}”
                  </button>
                )}
                <div className="flex items-center gap-1 mt-1.5">
                  <button
                    type="button"
                    onClick={confirmBirthBackfill}
                    className="px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px] font-medium hover:bg-emerald-100"
                    title="Save this as the inquiry's origin — undo available"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      store.recordAiProposalAction(
                        conversation.id,
                        birthBackfill.key,
                        "dismissed",
                      )
                    }
                    className="px-1.5 py-0.5 rounded border border-gray-200 bg-white text-gray-500 text-[10px] font-medium hover:bg-gray-50 ml-auto"
                    title="Not the origin — hide this suggestion for good"
                  >
                    Not this
                  </button>
                </div>
              </div>
            )}

            <ConversationMilestones
              conversation={conversation}
              allConversations={allConversations}
              contactDeals={contactDeals}
              contactMessages={contactMessages}
            />
          </div>
        </CollapsibleSection>

        {/* Tools — Smart Chat + Drafts, ordered as one group by the view plan
            (decision 4). Rendered only when the active view includes tools: the
            noise/minimal view intentionally omits them, so a junk thread no
            longer shows Smart Chat + Drafts expanded with no way to collapse.
            Each child still earns its place (substance-gated, decision 6). */}
        {viewPlan.order.includes("tools") && (
        <div
          style={{ order: sectionOrder("tools") }}
          className="flex flex-col gap-2 empty:hidden"
        >
          {/* Smart Chat — smart-pill strip mirroring the main composer.
              Renders ONLY when there are actual pills for this inbound.
              Hidden too while a draft is active: the draft card in the
              briefing already owns that moment. */}
          {onDraftRequest &&
            !draftActive &&
            rankChipsForInbound(latestInboundKind, latestInboundConfidence)
              .length > 0 && (
              <Section title="✦ Smart Chat" badge="AI">
                <SmartReplyStrip
                  latestInboundKind={latestInboundKind}
                  latestInboundConfidence={latestInboundConfidence}
                  draftActive={draftActive}
                  onDraftRequest={onDraftRequest}
                  onSwitchToLong={onSwitchToLong}
                />
              </Section>
            )}

          {/* Drafts queue — only when something is actually waiting. */}
          {pendingDrafts.length > 0 && (
            <Section title="Drafts" badge={String(pendingDrafts.length)}>
              <ul className="space-y-1.5">
                {pendingDrafts.map((m) => (
                  <li key={m.id}>
                    <DraftCard
                      message={m}
                      onApprove={onApproveDraft}
                      onReject={onRejectDraft}
                      onEdit={onEditDraft}
                    />
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
        )}

        {/* De-slop / honest-UI (2026-07-07): the "Suggested triggers · Demo"
            module was REMOVED from the daily view. Codex-agreed: clickable
            sample triggers that drop a fake draft into the queue read as live
            AI to the operator — an honesty violation, not just cosmetic noise.
            Trigger arming/disarming still lives in Settings → Desk → Drafts;
            when the triggers are truly wired live they earn a place back here. */}

        {/* Contact background — collapsed to a one-line row by default
            (decision 5); in first-contact view it LEADS expanded as
            "Who is this?" (the view plan puts profile first + open). */}
        <CollapsibleSection
          title={viewPlan.view === "first-contact" ? "Who is this?" : "Profile"}
          essence={
            activity.messageCount > 0
              ? `${activity.messageCount} message${activity.messageCount === 1 ? "" : "s"}${fastestLagMinutes != null ? ` · replies ${formatReplyLag(fastestLagMinutes)}` : ""}`
              : conversation.contactId == null
                ? "unknown sender"
                : undefined
          }
          open={sectionOpen("profile")}
          onToggle={() => toggleSection("profile")}
          order={sectionOrder("profile")}
        >
          <div className="text-[11px] text-gray-700 leading-snug">
            <div className="flex items-center gap-1 mb-1">
              <span className="font-semibold text-gray-900">{selectConversationDisplayName(conversation, contact)}</span>
              {contact?.flag && <span className="text-[11px]">{contact.flag}</span>}
              {contact?.vip && (
                <span className="text-[8px] font-bold text-amber-600 border border-amber-300 rounded px-1">
                  VIP
                </span>
              )}
            </div>
            {(() => {
              const handle = selectConversationDisplayHandle(conversation, contact);
              return handle ? (
                <div
                  className="text-[10px] text-gray-500 truncate"
                  title={handle}
                >
                  {handle}
                </div>
              ) : null;
            })()}
            {/* Real activity facts — true today, derived from the message
                store (no backend dependency, no fabrication). */}
            <div className="text-[10px] text-gray-500 tabular-nums mt-0.5">
              {activity.messageCount > 0
                ? `${activity.messageCount} message${activity.messageCount === 1 ? "" : "s"} · last heard ${formatLastHeard(activity.lastActiveAt)}`
                : "No messages on record yet"}
            </div>
            {(() => {
              const since = yearOf(activity.firstAt);
              const parts = [
                since ? `Since ${since}` : null,
                activity.channels.length ? formatChannels(activity.channels) : null,
                profile.dealCount > 0
                  ? `${profile.dealCount} ${profile.dealCount === 1 ? "inquiry" : "inquiries"}`
                  : null,
              ].filter(Boolean);
              return parts.length ? (
                <div className="text-[10px] text-gray-400 tabular-nums">{parts.join(" · ")}</div>
              ) : null;
            })()}

            {/* Language — the "they speak X" anchor driving inbound
                translation + outbound reply language (multilingual-inbox).
                Detected from their real messages; pinnable on the linked
                contact. Unlinked senders show detection only. */}
            <ContactLanguageRow
              contact={contact}
              messages={
                contactMessages.length > 0
                  ? contactMessages
                  : msgs.getConversationMessages(conversation.id)
              }
              onSet={
                contact?.id != null
                  ? (v) =>
                      store.updateContact(contact.id as number, {
                        preferredLanguage: v,
                      })
                  : undefined
              }
            />

            {/* Payment + reply-rhythm chips — only when the worker has
                actually computed them; absent (not faked) otherwise. */}
            {(intel.payment || fastestLagMinutes != null) && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {intel.payment && (
                  <span
                    className={`text-[9px] font-medium px-1.5 py-0.5 rounded border ${paymentTone(intel.payment.score)}`}
                    title={`Payment signal from ${intel.payment.sampleSize} settled invoice${intel.payment.sampleSize === 1 ? "" : "s"}`}
                  >
                    {intel.payment.avgDaysToPay != null
                      ? intel.payment.basis === "due"
                        ? intel.payment.avgDaysToPay <= 0
                          ? "Pays on time"
                          : `Pays ~${Math.round(intel.payment.avgDaysToPay)}d late`
                        : `Pays in ~${Math.round(intel.payment.avgDaysToPay)}d`
                      : "Payment"}
                    {intel.payment.score != null ? ` · ${intel.payment.score}` : ""}
                  </span>
                )}
                {fastestLagMinutes != null && (
                  <span
                    className="text-[9px] font-medium px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-gray-600"
                    title="Typical reply speed, from past threads"
                  >
                    Replies {formatReplyLag(fastestLagMinutes)}
                  </span>
                )}
              </div>
            )}

            {/* AI highlights — glanceable "who is this": a one-line headline +
                a few insight bullets. Honest "not generated yet" until the
                worker has run. */}
            {intel.profile ? (
              <div className="mt-2 space-y-1">
                {intel.profile.headline && (
                  <div className="text-[10.5px] font-medium text-gray-700 leading-snug">
                    <TranslatedText text={intel.profile.headline} />
                  </div>
                )}
                {intel.profile.highlights.length > 0 && (
                  <ul className="space-y-0.5">
                    {intel.profile.highlights.map((h, i) => (
                      <li key={i} className="text-[10.5px] text-gray-600 leading-snug flex gap-1">
                        <span className="text-gray-300">·</span>
                        <span>
                          <TranslatedText text={h} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {intel.profile.generatedAt && (
                  <div className="text-[9px] text-gray-300">
                    ✦ AI highlights · {formatLastHeard(intel.profile.generatedAt)}
                    {intel.profile.provisional ? " · provisional" : ""}
                  </div>
                )}
              </div>
            ) : intel.error ? (
              /* The read itself failed (missing migration, RLS reject, or
                 network) — surface it honestly, not as merely-absent data. */
              <div
                className="mt-2 text-[10px] text-amber-600 italic flex items-center gap-1"
                title={intel.error}
              >
                <span aria-hidden="true">⚠</span>
                <span>AI highlights failed to load</span>
              </div>
            ) : intel.loaded && !intel.loading ? (
              <div className="mt-2 space-y-1.5">
                <div className="text-[10px] text-gray-400 italic flex items-center gap-1">
                  <span aria-hidden="true">✦</span>
                  <span>
                    {analyzing
                      ? "Analyzing this conversation…"
                      : "AI highlights not generated yet"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleAnalyzeNow}
                  disabled={analyzing || !analyzeConvUuid}
                  title="Run AI triage + highlights for this conversation now"
                  className="text-[10px] px-2 py-1 rounded border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-default inline-flex items-center gap-1"
                >
                  <span aria-hidden="true" className={analyzing ? "animate-spin" : ""}>
                    {analyzing ? "⟳" : "✦"}
                  </span>
                  <span>{analyzing ? "Analyzing…" : "Analyze now"}</span>
                </button>
                {analyzeErr && (
                  <div className="text-[9px] text-amber-600">{analyzeErr}</div>
                )}
              </div>
            ) : null}
            {usableAiSummary(conversation.aiSummary) && (
              <div className="mt-2 text-[10.5px] text-gray-600 leading-relaxed italic">
                <TranslatedText text={usableAiSummary(conversation.aiSummary) ?? ""} />
              </div>
            )}
          </div>
        </CollapsibleSection>
      </div>

      {/* Embedded chat. Lookups run in the agent loop. A write comes
          back here for Approve — this thread is the place it runs. */}
      <CopilotChat
        originScreen="inbox"
        entity={conversation.primaryEntity}
        inquiryId={linkedInquiry?.id ?? null}
        contextLabel={`Inbox · ${selectConversationDisplayName(conversation, contact)}`}
        contextNote={`You are the inbox copilot for conversation ${conversation.id} with ${selectConversationDisplayName(conversation, contact)}. Use tools and the open record to answer and to carry out what the operator asks.`}
      />
    </aside>
  );
}

/* ─── Contact language row (multilingual-inbox, 2026-07-11) ───
   "Writes in: RU · detected  [Pin]" inside the Profile section — a
   neutral language tag, never a country flag (a language is not a
   nationality). A bilingual client shows the whole set ("EN · DE"), not a
   badge that flip-flops to whichever they last wrote in. The resolver's
   source tag keeps it honest: manual pin vs detection vs the en default.
   The pin writes contact.preferredLanguage through the normal contact
   update path (persists + syncs); "Auto" clears it back to detection. */
function ContactLanguageRow({
  contact,
  messages,
  onSet,
}: {
  contact: unknown;
  messages: LangMessageLike[];
  onSet?: (v: string | null) => void;
}) {
  const info = useMemo(
    () => resolveClientLanguages(contact, messages),
    [contact, messages],
  );
  const [editing, setEditing] = useState(false);
  const multi = info.langs.length > 1;
  const sourceLabel =
    info.source === "manual"
      ? "set by you"
      : info.source === "detected"
        ? "detected"
        : "assumed";
  return (
    <div className="flex items-center flex-wrap gap-1 text-[10px] text-gray-500 mt-0.5">
      {/* "Writes in" when they use more than one language — the set, not a
          single badge that flip-flops to whichever they last wrote in. */}
      <span>{multi ? "Writes in:" : "Language:"}</span>
      <LangTags langs={info.langs} />
      {!multi && (
        <span className="text-gray-700 font-medium">{langLabel(info.langs[0])}</span>
      )}
      <span className="text-gray-400">· {sourceLabel}</span>
      {onSet &&
        (editing ? (
          <select
            autoFocus
            value={info.source === "manual" ? info.langs[0] : "auto"}
            onChange={(e) => {
              onSet(e.target.value === "auto" ? null : e.target.value);
              setEditing(false);
            }}
            onBlur={() => setEditing(false)}
            className="ml-1 border border-gray-200 rounded bg-white text-[10px] text-gray-700 px-1 py-[1px]"
          >
            <option value="auto">Auto (detect)</option>
            {LANGS.map((l) => (
              <option key={l} value={l}>
                {LANG_META[l].name}
              </option>
            ))}
          </select>
        ) : (
          /* Surface the pin: an explicit "Pin" when it's still auto-detected,
             "change" once the operator has locked one. Locking sets the
             language replies are sent in. */
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="ml-0.5 text-[9px] font-medium text-gray-600 border border-gray-200 bg-white hover:bg-gray-50 rounded px-1 leading-none py-[1px]"
            title="Pin the language your replies are sent in (overrides auto-detect)"
          >
            {info.source === "manual" ? "Change" : "Pin"}
          </button>
        ))}
    </div>
  );
}
