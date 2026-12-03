"use client";

/* ═══ ConversationPanel — the central conversation UI ═══
   Full-width chat surface (no 3rd context column). Contact card opens
   as a 420px slide-in drawer on demand.

   Shows:
   - Sticky header: contact avatar + name + entity + [Contact] + [⋯ actions]
   - SingleStreamChat (one chronological scroll, client + team + AI + system
     all interleaved with distinct visual lanes — v3 copilot rebuild)
   - ReplyBox at the bottom
   - ReleaseDialog modal when a seller releases internal content
   - ContactDrawer slide-in on "Contact" button */

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { RoleChip } from "@/ui/shared/RoleChip";
import { useDeskSelector, shallowEqualDesk } from "@/ui/desk/DeskStore";
import { useMessages } from "@/logic/stores/messagesStore";
import { useToast } from "@/ui/Toast";
import { channelWord, icons, ChannelIcon } from "@/ui/Icons";
import { collapseEchoTwins } from "@/logic/desk/collapseEchoTwins";
import { confirmDialog } from "@/ui/confirm";
import { EntityBadge, Pill } from "@/ui/Shared";
import { SingleStreamChat } from "@/ui/desk/conversation/SingleStreamChat";
import { MessageBubble } from "@/ui/desk/conversation/MessageBubble";
import { CallBackButton } from "@/ui/chrome/softphone/CallBackButton";
import { mostRecentInboundCall, resolveCallbackLine, callbackNumberFor } from "@/logic/desk/callbackTarget";
import { AttachmentCard, attKind, attName, attImageSrc, formatBytes } from "@/ui/desk/conversation/AttachmentCard";
import { AttachmentViewer } from "@/ui/desk/conversation/AttachmentViewer";
import {
  useSignedAttachmentMap,
  applySignedUrls,
  ThreadSignedUrlContext,
} from "@/ui/desk/conversation/useSignedAttachments";
import { InquiryStageStrip } from "@/ui/desk/conversation/InquiryStageStrip";
import { UnlinkedSenderBanner } from "@/ui/desk/conversation/UnlinkedSenderBanner";
import { parkConversation } from "@/lib/supabase/reconcileRepo";
import { CreateInquiryDialog } from "@/ui/desk/inquiry/CreateInquiryDialog";
import { useUndo, createInquiryUndoEntry } from "@/ui/chrome/UndoStore";
import { useInquiryStoreOptional } from "@/ui/desk/inquiry/InquiryStore";
import { detectMeetingIntent, setPendingAppointmentDraft } from "@/ui/desk/appointments/meetingIntent";
import { usePersonRoles } from "@/data/contactTaxonomy";
import { personRoleLabel, derivePersonRolePrimary } from "@/data/contactTaxonomySeed";
import { KIND_META } from "@/ui/desk/appointments/kindMeta";
import { isOperatorOffNow, holAbsFreshness } from "@/ui/desk/appointments/absenceOverlay";
import { CopilotRail } from "@/ui/desk/conversation/CopilotRail";
import {
  latestClientVisible,
  latestClientVisibleInbound,
} from "@/ui/desk/conversation/messageQueries";
import { extractDraftBody } from "@/ui/desk/conversation/draftBody";
import { ErrorBoundary } from "@/ui/shared/ErrorBoundary";
import { ActivityTimeline } from "@/ui/shared/activity/ActivityTimeline";
import { buildContactActivity } from "@/ui/shared/activity/events";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import { cleanImportedDisplayName } from "@/ui/shared/appleContactsSync";
import { TeammateLocalTime } from "@/ui/operations/TeammateLocalTime";
import { useLeads } from "@/logic/stores/leadStore";
import { useDraftDocuments } from "@/logic/stores/draftDocumentStore";
import { useWorkOrderStore } from "@/logic/stores/workOrderStore";
import { useSprksNavigate } from "@/ui/chrome/Chrome";
import { useContacts } from "@/lib/supabase/useContacts";
import { buildContactProfile } from "@/logic/ai/contactProfile";
import {
  useAllConnections,
  whatsappTransportForEntity,
  getWaTransport,
} from "@/data/integrations";
import { ENTITY_META } from "@/ui/tokens";
import { usersForLegalEntity } from "@/data/users";
import { suggestConversationOwner } from "@/lib/inbox/suggestOwner";
import { handleFromKey as extractHandleFromKey } from "@/lib/inbox/brandKey";
import { formatPhoneDisplay } from "@/lib/inbox/phoneDisplay";
import {
  ReplyBox,
  type ReplyBoxHandle,
  type ReplyNextStep,
  type RestoreOutcome,
} from "@/ui/desk/conversation/ReplyBox";
import { usePendingSend } from "@/ui/desk/conversation/PendingSend";
import { useComposerDrafts } from "@/ui/desk/conversation/ComposerDrafts";
import { ScheduledSendsStrip } from "@/ui/desk/conversation/ScheduledSendsStrip";
import { sendTimeLabel } from "@/lib/sendTime";
import { getSendDelayMs } from "@/ui/desk/conversation/sendDelay";
import { ReleaseDialog } from "@/ui/desk/conversation/ReleaseDialog";
import { ForwardToBuyerDialog } from "@/ui/desk/conversation/ForwardToBuyerDialog";
import {
  fetchTradeProposalsForConversation,
  setTradeProposalStatus,
  type TradeProposalRow,
} from "@/lib/supabase/tradeProposalsRepo";
import {
  upsertInquiry as persistInquiryNow,
  softDeleteInquiry as softDeleteInquiryLate,
} from "@/lib/supabase/inquiriesRepo";
import {
  bindRelayCandidate,
  unbindRelayCandidate,
  confirmRelaySent,
  RELAY_TRACKING_FAILED_NOTE,
} from "@/logic/desk/relayConfirm";
import {
  buildForwardPrefill,
  type PrefillAttachment,
  type ForwardChannel as PrefillChannel,
} from "@/logic/desk/forwardPrefill";
import {
  readWant,
  readStockMatch,
  readSighting,
  readRelay,
  stockOfferDraft,
  sightingAskDraft,
  type CardFmt,
  type RelaySeller,
} from "@/logic/desk/tradeProposalCards";
import {
  pushTicketUpsert,
  pushTicketDelete,
  pushCandidateUpsert,
  pushCandidateDelete,
} from "@/lib/supabase/inquiryTicketsRepo";
import type { TradeCardActions } from "@/ui/desk/conversation/tradeCards/TradeCardActions";
import { newTicket, type Candidate } from "@/data/inquiry-items";
import type { InquirySpec } from "@/data/inquiries";
import { useFormat } from "@/lib/format";
import { ForwardToRoomDialog, type ForwardToRoomSource } from "@/ui/team/ForwardToRoomDialog";
import { DraftPreviewBanner } from "@/ui/desk/conversation/DraftPreviewBanner";
import { OutboundLanguageStrip } from "@/ui/desk/conversation/OutboundLanguageStrip";
import { LanguageHandoffHint } from "@/ui/desk/conversation/LanguageHandoffHint";
import { ContactDrawer } from "@/ui/desk/conversation/ContactDrawer";
import { FilingDrawer } from "@/ui/desk/filing/FilingDrawer";
import { useFilingSuggestions } from "@/ui/desk/filing/useFilingSuggestions";
import {
  projectMessagesToFileItems,
  inboundFileToAttachment,
  messageAttachmentItemId,
  filedWhereLabel,
  useFiling,
  type ProjectableMessage,
  type ProjectableConversation,
  type TrayItem,
  type FilingDraft,
} from "@/data/filing";
import {
  CANONICAL_CHIPS,
  ShortComposer,
  SwitchToShortAffordance,
  SwitchToUnifiedAffordance,
  useComposerMode,
  useComposerLayout,
  type ShortComposerDraftRequest,
} from "@/ui/desk/conversation/ShortComposer";
import {
  expandDraft,
  draftFailureMessage,
  type DraftExpansionResult,
} from "@/lib/supabase/draftExpandRepo";
import { SplitDealDialog } from "@/ui/desk/conversation/SplitDealDialog";
import {
  DEFAULT_RELEASE_TRUST,
  deriveSenderStanding,
  type Channel,
  type Message,
  type Attachment,
  type Conversation,
  type SenderStanding,
  type SenderStandingValue,
} from "@/data/conversations";
import { draftReleaseCaption } from "@/logic/api/releaseCaption";
import { resolveClientLanguageInfo } from "@/logic/lang/clientLanguage";
import {
  detectSenderLanguage,
  isTranslatable,
  type TranslatorLang,
} from "@/logic/ai/translatorAgent";
import { translateText as requestOutboundTranslation } from "@/logic/lang/translateClient";
import { selectConversationDisplayName } from "@/logic/desk/selectConversationDisplayName";
import { groupInitials, isGroupConversation } from "@/lib/inbox/groupName";
import { resolveAutoDraft } from "@/logic/desk/resolveAutoDraft";
import { deriveOutstandingAsks } from "@/logic/desk/outstandingAsks";
import { canonicalizeAsks } from "@/logic/desk/canonicalAsks";
import { deriveAskFacts } from "@/logic/desk/askFacts";
import {
  deriveProposals,
  actedKeysOf,
  type AiProposal,
} from "@/logic/desk/aiProposals";
import { stonesData } from "@/data/stones";
import { legalEntityOf } from "@/data/access-control";
import { classifyMessage } from "@/logic/desk/classifyMessage";
import { resolveConversationContact } from "@/logic/desk/resolveConversationContact";
import {
  resolveUnlinkedSendHandle,
  type UnlinkedSendConversation,
} from "@/logic/desk/resolveUnlinkedSendHandle";
import {
  CollisionBanner,
  useCollisions,
  getCompanyIdFor,
} from "@/ui/shared/collisions";
import { requestAbbreviationBackfill } from "@/lib/supabase/abbreviationRepo";

/* Durable "auto-draft already handled" guard (Phase 6 ✦ Suggested reply
   banner). A dismissed / accepted suggestion must stay gone across
   reloads. dismissAiDraft can NOT clear the slot in Supabase for
   worker-owned conversation rows — inboxRepo.upsertConversation skips
   those (the worker owns the row under RLS) — so the dismissal is
   persisted here, keyed on the inbound message id / worker-draft
   messageId. Capped to bound localStorage growth. 2026-05-29. */
const AUTO_DRAFT_CONSUMED_LS_KEY = "sprks.inbox.autoDraftConsumed";
const AUTO_DRAFT_CONSUMED_CAP = 1000;
/* Role-based routing hint (unknown-senders P5): WHAT the person does at their
 * company, straight in the conversation header — so an invoice thread visibly
 * belongs with their accounting person and a rough offer with their rough
 * buyer. Reads the structured personRole (P1), falls back to a legacy
 * free-text role that names a job; renders nothing when neither exists. */
function PersonRoleChip({
  personRole,
  legacyRole,
}: {
  personRole: { primary: string; hats?: string[]; detail?: string } | null;
  legacyRole: string | null;
}) {
  const roles = usePersonRoles();
  const primaryId = personRole?.primary ?? derivePersonRolePrimary(legacyRole ?? null);
  if (!primaryId) return null;
  const label = personRoleLabel(primaryId, roles) ?? primaryId;
  const hats = (personRole?.hats ?? [])
    .map((h) => personRoleLabel(h, roles))
    .filter((h): h is string => Boolean(h));
  return (
    <RoleChip
      label={`${label}${hats.length > 0 ? ` +${hats.length}` : ""}`}
      token={label}
      size="sm"
      title={`Their part at the company: ${label}${hats.length ? ` (also ${hats.join(", ")})` : ""}${personRole?.detail ? ` — ${personRole.detail}` : ""}. Helps route who on our side should answer.`}
    />
  );
}

function loadAutoDraftConsumed(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(AUTO_DRAFT_CONSUMED_LS_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [],
    );
  } catch {
    return new Set();
  }
}
function persistAutoDraftConsumed(set: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    /* Sets preserve insertion order — keep the most-recent CAP keys. */
    const arr = [...set];
    const capped =
      arr.length > AUTO_DRAFT_CONSUMED_CAP ? arr.slice(-AUTO_DRAFT_CONSUMED_CAP) : arr;
    window.localStorage.setItem(AUTO_DRAFT_CONSUMED_LS_KEY, JSON.stringify(capped));
  } catch {
    /* ignore quota / serialization errors — guard is best-effort */
  }
}

/* A thread attachment that may carry its needs-filing key — the EXACT
   `${messageId}::${attachmentIndex}` id the filing projection uses. Stamped in
   the thread-attachment walk below; survives signing (spread-through). Only an
   attachment holding this key offers "File this" — persistence never falls
   back to a loose name/size match (two same-named files must not collide). */
type FileableAttachment = Attachment & { filingItemId?: string };
const filingIdOf = (a: Attachment): string | undefined =>
  (a as FileableAttachment).filingItemId;

/* Combined-thread same-send twin collapse (local optimistic bubble + its
   cross-thread worker echo) lives in @/logic/desk/collapseEchoTwins —
   pure + unit-tested there; the merged-stream assembly below applies it. */

/* Drawer-scoped wrapper — mounts the AI suggest engine ONLY while the filing
   drawer is actually open. suggestFiling scans the whole contact book +
   catalog per item and useFilingSuggestions drags the catalog hydrate +
   subscription in with it; running that eagerly for every open conversation
   was pure waste (review: efficiency). The drawer already applies a
   late-arriving suggestion, so computing it on open loses nothing. */
function ConversationFilingDrawer({
  item,
  onClose,
  onFile,
}: {
  item: TrayItem;
  onClose: () => void;
  onFile: (draft: FilingDraft) => void;
}) {
  const suggestions = useFilingSuggestions(useMemo(() => [item], [item]));
  return (
    <FilingDrawer
      key={item.id}
      item={item}
      att={inboundFileToAttachment(item)}
      suggestion={suggestions.get(item.id)}
      onClose={onClose}
      onFile={onFile}
    />
  );
}

type ConversationPanelProps = {
  conversationId: string;
  dealId?: string;
  /** Navigate to other sections (Pipeline, Contacts) */
  onNavigate?: (id: string, filter?: string) => void;
  /** Nudge the Inbox's live "to match" count when a sender is resolved from
   *  here (linked or parked) so the reconcile strip drops immediately instead
   *  of waiting for the next lazy refresh. delta -1 = one fewer, +1 = undo. */
  onReconcileResolved?: (delta: number) => void;
  /** A deep-link jump is landing on this message — passed to the stream so it
   *  suppresses auto-scroll-to-bottom until the target is reached (else the two
   *  scrolls fight). Null on a normal open. */
  scrollToMessageId?: string | null;
  /** What the live band left behind on this thread, already worded by
   *  `liveDecay` — "Chat went unanswered — visitor waited 4m 12s" and its
   *  siblings. Passed down rather than re-read here so there is exactly ONE
   *  live-events subscription in the inbox. Null on a thread that owes nobody
   *  anything, which is nearly all of them. */
  decayNote?: string | null;
};

/* Dev-tools flag gates dev-only affordances (e.g. "Simulate client
   status inquiry") so they don't show up in production demos for
   Laurent / Dima / Asma. Set `NEXT_PUBLIC_SPRKS_DEV_TOOLS=1` in
   `.env.local` to re-enable. Same pattern as InboxV2.tsx. */
const DEV_TOOLS_ENABLED = process.env.NEXT_PUBLIC_SPRKS_DEV_TOOLS === "1";

/* ─── Combine-threads confirm body ───────────────────────────────────────
   The interactive body of the "Combine … conversations into one?" dialog.
   Split out as a component (not inline JSX) so each thread row can hold its
   own expand state and the dialog can hydrate the candidate threads' real
   messages on open — counts, spans and the scrollable transcript are all
   derived from REAL loaded messages, never a fabricated zero. */
function CombineThreadHandle(c: Conversation): string | undefined {
  /* Thread-specific number/address — the unlinked sender's handle, else this
     thread's own `<channel>:<handle>` key (legacy 2-seg or brand-scoped 3-seg;
     the shared parser strips channel AND brand). We do NOT fall back to the
     contact card's saved number: two WhatsApp threads for one person would
     then show the SAME number and be indistinguishable (Codex 2026-07-09). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unlinked = (c as any).unlinkedSender?.handle as string | undefined;
  if (unlinked) return formatPhoneDisplay(unlinked);
  const k = c.threadKey?.trim();
  if (!k) return undefined;
  const h = extractHandleFromKey(k).trim();
  return h ? formatPhoneDisplay(h) : undefined;
}

function CombineTranscript({
  messages,
  conversation,
}: {
  messages: Message[];
  conversation: Conversation;
}) {
  const scroller = useRef<HTMLDivElement | null>(null);
  /* Open on the newest message — the thread's current state — with earlier
     history one scroll up. */
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  /* Render the REAL inbox chat bubbles (Ben 2026-07-11: "visually the same as
     the inbox chat") — same avatars, sender headers, colours, timestamps and
     attachment chips as the conversation feed, on the same gray wallpaper. The
     action handlers (reply / react / release …) are intentionally omitted: a
     merge preview is read-only, so MessageBubble degrades to a clean,
     non-interactive transcript. `prevMessage` drives the same streak grouping
     (consecutive same-sender bubbles share an avatar) as the live feed. */
  return (
    <div className="px-2 pb-2">
      <div
        ref={scroller}
        className="max-h-96 overflow-y-auto rounded-md bg-gray-100 border border-gray-200 px-3 py-2"
      >
        {messages.map((m, idx) => (
          <MessageBubble
            key={m.id}
            message={m}
            conversation={conversation}
            prevMessage={idx > 0 ? messages[idx - 1] : undefined}
          />
        ))}
      </div>
    </div>
  );
}

function CombineThreadsPreview({
  keep,
  folds,
  displayName,
}: {
  keep: Conversation;
  folds: Conversation[];
  displayName: string;
}) {
  const store = useDeskSelector(
    (c) => ({ prefetchConversationMessages: c.prefetchConversationMessages }),
    shallowEqualDesk,
  );
  const msgStore = useMessages();
  const n = folds.length;
  const [openId, setOpenId] = useState<string | null>(null);
  /* Which threads have finished their prefetch — lets a genuinely empty (or
     failed-to-load) thread say "no messages yet" instead of a stuck
     "Loading…" (Codex 2026-07-11). */
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set());
  /* Threads whose prefetch FAILED — separate from "finished" so a swallowed
     fetch error can't let the result card claim an exact total/date-span it
     doesn't actually have (Codex ship-gate 2026-07-12). */
  const [erroredIds, setErroredIds] = useState<Set<string>>(new Set());

  /* Fold-in candidates aren't hydrated until you open a thread — prefetch
     every candidate (+ the destination) on open so counts, spans and the
     transcript are REAL and not a fabricated zero (Codex 2026-07-11). Uses the
     non-subscribing prefetch so the open thread keeps its live delta stream. */
  const idsKey = [keep.id, ...folds.map((f) => f.id)].join("|");
  useEffect(() => {
    let cancelled = false;
    setLoadedIds(new Set());
    setErroredIds(new Set());
    for (const id of idsKey.split("|")) {
      void store
        .prefetchConversationMessages(id)
        .catch(() => {
          if (cancelled) return;
          setErroredIds((prev) => new Set(prev).add(id));
        })
        .finally(() => {
          if (cancelled) return;
          setLoadedIds((prev) => {
            const next = new Set(prev);
            next.add(id);
            return next;
          });
        });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  /* Evidence, not guessed causes (Codex spar 2026-07-12): a thread is
     labelled by what its DATA shows relative to the kept one — same number /
     a different address / no number recorded. Never invent WHY it split. */
  /* The comparable identity of a thread. A phone handle reduces to its digits;
     an email/username handle compares as its lowercased self — stripping an
     email down to digits would wrongly read as "no number saved" and would
     stop two identical addresses from matching (Codex ship-gate 2026-07-12). */
  const identityOf = (
    c: Conversation,
  ): { key: string; kind: "phone" | "address" | "none" } => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const unlinked = (c as any).unlinkedSender?.handle as string | undefined;
    const raw = (
      unlinked ??
      (c.threadKey ? extractHandleFromKey(c.threadKey) : "") ??
      ""
    ).trim();
    if (!raw) return { key: "", kind: "none" };
    const digits = raw.replace(/\D/g, "");
    const looksPhone = digits.length >= 6 && /^[+\d()\-.\s]+$/.test(raw);
    return looksPhone
      ? { key: digits, kind: "phone" }
      : { key: raw.toLowerCase(), kind: "address" };
  };
  const keepId = identityOf(keep);
  const evidenceOf = (c: Conversation): { text: string; none: boolean } => {
    const id = identityOf(c);
    if (id.kind === "none")
      return { text: "no contact detail was saved on this one", none: true };
    if (id.key === keepId.key && id.kind === keepId.kind)
      return {
        text:
          id.kind === "phone"
            ? "same number as your current chat"
            : "same address as your current chat",
        none: false,
      };
    const ch = channelWord(c.primaryChannel)?.trim();
    return {
      text: ch
        ? `a different address (${ch.toLowerCase()})`
        : "a different address",
      none: false,
    };
  };

  const fmtDay = (iso: string) =>
    new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  /* Date-order the whole story, oldest chapter first; a not-yet-hydrated
     thread falls back to its list timestamp so the order stays stable. */
  const firstAt = (c: Conversation): string =>
    msgStore.getConversationMessages(c.id)[0]?.createdAt ??
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (((c as any).lastMessageAt as string | undefined) ?? "");
  const ordered = [...folds, keep].sort((a, b) =>
    firstAt(a).localeCompare(firstAt(b)),
  );

  /* The result card — computed ONLY from actually-loaded messages. */
  const allMsgs = [keep, ...folds]
    .flatMap((c) => msgStore.getConversationMessages(c.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const allLoaded = [keep, ...folds].every((c) => loadedIds.has(c.id));
  const anyErrored = [keep, ...folds].some((c) => erroredIds.has(c.id));

  const row = (c: Conversation) => {
    const isKeep = c.id === keep.id;
    const msgs = msgStore.getConversationMessages(c.id);
    const count = msgs.length;
    const chan = c.primaryChannel || msgs[0]?.channel;
    const chWord = channelWord(chan)?.trim();
    const handle = CombineThreadHandle(c);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const preview = ((c as any).lastMessagePreview as string | undefined)?.trim();
    const evidence = evidenceOf(c);
    const span = (() => {
      if (count === 0) return null;
      const a = fmtDay(msgs[0].createdAt);
      const b = fmtDay(msgs[count - 1].createdAt);
      return a === b ? `all on ${b}` : `${a} → ${b}`;
    })();
    const open = openId === c.id;
    return (
      <div key={c.id} className="relative pl-6">
        {/* Timeline dot — filled blue marks the thread that stays open. */}
        <span
          className={
            "absolute left-0 top-2 w-3 h-3 rounded-full border-2 " +
            (isKeep
              ? "bg-accent border-accent"
              : "bg-white border-gray-300")
          }
          aria-hidden="true"
        />
        <div
          className={
            "rounded-md border " +
            (isKeep
              ? "bg-blue-50 border-blue-200"
              : "bg-white border-gray-200")
          }
        >
          <button
            type="button"
            onClick={() => count > 0 && setOpenId(open ? null : c.id)}
            className="w-full flex items-start gap-2 px-2.5 py-2 text-left"
          >
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-1.5 min-w-0">
                {chWord && (
                  <ChannelIcon
                    channel={chan}
                    mode="icon"
                    className="shrink-0"
                  />
                )}
                <span className="font-medium text-gray-800 truncate">
                  {handle ?? chWord ?? "Thread"}
                </span>
                {span && (
                  <span className="text-[10px] text-gray-500 shrink-0 tabular-nums">
                    {span}
                  </span>
                )}
              </span>
              {count > 0 ? (
                <span className="block text-[10px] mt-0.5">
                  {isKeep ? (
                    <span className="text-blue-700 font-medium">
                      your current chat — stays open · {count} message
                      {count === 1 ? "" : "s"}
                    </span>
                  ) : (
                    <span
                      className={
                        evidence.none ? "text-amber-700" : "text-gray-600"
                      }
                    >
                      {evidence.text} · {count} message{count === 1 ? "" : "s"}
                    </span>
                  )}
                </span>
              ) : loadedIds.has(c.id) ? (
                <span className="block truncate text-[10px] text-gray-500 mt-0.5">
                  {preview || "No messages in this thread yet"}
                </span>
              ) : (
                <span className="block truncate text-[10px] text-gray-400 mt-0.5 italic">
                  Loading messages…
                </span>
              )}
            </span>
            {count > 0 && (
              <span className="text-[9px] text-gray-400 shrink-0 pt-0.5 flex items-center gap-1">
                {open ? "Hide" : "Read"}
                <span
                  className={
                    "transition-transform " + (open ? "rotate-90" : "")
                  }
                >
                  ▸
                </span>
              </span>
            )}
          </button>
          {open && count > 0 && (
            <CombineTranscript messages={msgs} conversation={c} />
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-2.5">
      {/* The story, in order — each thread says what it IS (evidence), and
          the card at the end shows exactly what combining produces. */}
      <div className="text-[11px] text-gray-600 leading-snug">
        {displayName}&apos;s messages ended up in{" "}
        <span className="font-medium text-gray-800">
          {n + 1} threads over time
        </span>{" "}
        — here they are in order. Combining stitches them back into one.
      </div>

      <div className="relative space-y-1.5">
        <span
          className="absolute left-[5px] top-3 bottom-3 w-0.5 bg-gray-200"
          aria-hidden="true"
        />
        {ordered.map((c) => row(c))}
      </div>

      {/* Outcome + reassurance + the exact undo path, in one place. */}
      <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2">
        <div className="text-[9px] font-semibold uppercase tracking-wider text-emerald-600 mb-0.5">
          After combining
        </div>
        <div className="text-[11px] text-emerald-800 font-medium tabular-nums">
          {allLoaded && !anyErrored && allMsgs.length > 0
            ? `One thread · ${allMsgs.length} messages · ${fmtDay(
                allMsgs[0].createdAt,
              )} → ${fmtDay(allMsgs[allMsgs.length - 1].createdAt)}`
            : "One thread — counting messages…"}
        </div>
        <div className="text-[10px] text-emerald-700 mt-0.5">
          Nothing is deleted — undo anytime via{" "}
          <span className="font-medium">Merge</span> →{" "}
          <span className="font-medium">Unmerge</span>.
        </div>
      </div>
    </div>
  );
}

/* Crash guard (board-Reply "rendered fewer hooks" crash): the body below derives
   `conversation` and then calls many hooks that assume it is non-null. When a
   board card points at an unloaded or ORPHANED thread (an "AI captured" card can
   carry a ref to a conversation that no longer exists), `conversation` is null and
   the body's later `if (!conversation) return` bailed out BEFORE those hooks ran —
   React then throws "rendered fewer hooks than expected" and the section
   ErrorBoundary tears the whole inbox down. This thin wrapper resolves the null
   case with exactly ONE hook before its own early return, so the body's hook order
   is invariant and can never under-run. The body keeps its own guard (now
   effectively unreachable with a null conversation) purely for TypeScript. */
/* Per-proposal memo of relay-prep pieces already created (inquiry + ticket +
   candidate objects, minted ONCE). A retry after a mid-chain failure re-runs
   the idempotent upserts with the SAME ids instead of minting fresh ones —
   re-minting was review-flagged twice: a failed candidate write + retry made
   two inquiries, and a commit-with-lost-response made duplicate tickets.
   MODULE scope, not a ref: the panel remounts on every conversation switch,
   and a per-mount memo forgets half-created pieces (orphan factory returns).
   Keyed by proposal uuid, so entries can never collide across conversations;
   entries are dropped on success (the bind is then the durable truth) and on
   an inquiry-gone failure (so the next tap starts clean). Tab-scoped. */
const relayPrepByProposal = new Map<
  string,
  { inquiryId: string; ticket: ReturnType<typeof newTicket>; cand: Candidate }
>();

export function ConversationPanel(props: ConversationPanelProps) {
  const getConversation = useDeskSelector((c) => c.getConversation);
  const conversation = getConversation(props.conversationId);
  if (!conversation) {
    return (
      <div className="flex-1 flex items-center justify-center text-[12px] text-gray-400">
        No conversation selected
      </div>
    );
  }
  return <ConversationPanelBody {...props} />;
}

function ConversationPanelBody({
  conversationId,
  dealId,
  onNavigate,
  onReconcileResolved,
  scrollToMessageId,
  decayNote,
}: ConversationPanelProps) {
  /* Narrow desk subscription (was useDeskStore, which re-rendered this whole
     panel on every desk dispatch — mail sync, background hydrate). Every field
     the body reads is picked here; tsc enforces completeness, so a missing one
     is a compile error, not a silent stale-UI bug. Actions are stable refs, so
     shallow equality keeps this panel from re-rendering unless a slice it
     actually shows changes. */
  const store = useDeskSelector(
    (c) => ({
      assignConversation: c.assignConversation,
      autoStampSenderStanding: c.autoStampSenderStanding,
      canUseLine: c.canUseLine,
      clearAiProposalAction: c.clearAiProposalAction,
      contacts: c.contacts,
      conversations: c.conversations,
      createConvMessage: c.createConvMessage,
      createDeal: c.createDeal,
      createInquiry: c.createInquiry,
      currentUserId: c.currentUserId,
      deals: c.deals,
      declineConversation: c.declineConversation,
      deleteDeal: c.deleteDeal,
      demoteConversationCategory: c.demoteConversationCategory,
      dismissAiDraft: c.dismissAiDraft,
      getAttachmentsForMessage: c.getAttachmentsForMessage,
      getConversation: c.getConversation,
      getConversationBucket: c.getConversationBucket,
      getDeal: c.getDeal,
      getMergedSourceIds: c.getMergedSourceIds,
      inquiries: c.inquiries,
      loadConversationMessages: c.loadConversationMessages,
      markConvMessageRead: c.markConvMessageRead,
      markConversationReadInSupabase: c.markConversationReadInSupabase,
      markConversationRealSpam: c.markConversationRealSpam,
      mergeConversation: c.mergeConversation,
      muteContact: c.muteContact,
      promoteConversationCategory: c.promoteConversationCategory,
      recordAiProposalAction: c.recordAiProposalAction,
      releaseMessage: c.releaseMessage,
      scheduleClientSend: c.scheduleClientSend,
      setConversationLifecycle: c.setConversationLifecycle,
      setConversationReleaseTrust: c.setConversationReleaseTrust,
      setSenderStanding: c.setSenderStanding,
      simulateStatusInquiry: c.simulateStatusInquiry,
      snoozeConversation: c.snoozeConversation,
      unmergeConversation: c.unmergeConversation,
      updateConvMessage: c.updateConvMessage,
      updateConversation: c.updateConversation,
      users: c.users,
    }),
    shallowEqualDesk,
  );
  const msgStore = useMessages();
  const toast = useToast();
  const { pushUndo } = useUndo();
  const composerDrafts = useComposerDrafts();
  const draftsStore = useDraftDocuments();
  const inquiryStoreV2 = useInquiryStoreOptional();
  const pendingSend = usePendingSend();
  const { contacts: contactsData } = useContacts();
  const allConnections = useAllConnections();

  const conversation = store.getConversation(conversationId);
  const messages = msgStore.getConversationMessages(conversationId);

  /* The client's still-unanswered questions — worker-extracted ask
     sentences from inbounds since our last client-visible reply (pure,
     unit-tested derivation). Feeds the composer's "They asked" coverage
     strip; recomputes only when the thread changes.

     Canonical pass ON TOP of the outstanding memory (order matters —
     coverage + age-out first, then presentation): near-duplicate
     paraphrases of one question collapse (latest wins, key preserved so
     ticks + facts stay anchored) and the worker's OWN uncertainty
     questions split out — they are NOT the client's words, so they
     never render under "They asked"; the rail's Needs-you slot owns
     them (inbox-copilot-briefing decisions 4/5). */
  const outstandingAsksRaw = useMemo(
    () => deriveOutstandingAsks(messages),
    [messages],
  );
  const { clientAsks: outstandingAsks, metaQuestions } = useMemo(
    () => canonicalizeAsks(outstandingAsksRaw),
    [outstandingAsksRaw],
  );

  /* Every attachment across the whole thread — powers the header
     "📎 Files (N)" gallery. Built fresh each render (cheap) and signed so
     private-bucket inbound media (worker-ingested photos / PDFs / voice
     notes) is viewable. useSignedAttachments is keyed on the storage-path
     set, so it only refetches when the set actually changes. */
  const threadRawAttachments: FileableAttachment[] = [];
  for (const m of messages) {
    /* Filing keys only exist for attachments read off the message row ITSELF —
       that's what the needs-filing projection keys on (`${messageId}::${index}`),
       so an exact-id match is guaranteed. The store-side fallback list has no
       stable index into messages.attachments → no filing key (File this simply
       doesn't show there; never a loose name-match that could file the wrong
       row). */
    const own = !!(m.attachments && m.attachments.length > 0);
    const atts = own ? m.attachments! : store.getAttachmentsForMessage(m.id);
    /* Stamp the owning message id onto each attachment ONLY for CLIENT-visible
       messages — the viewer's Reply/Comment anchor a client send to this id,
       and a team note / AI / system message was never client-visible, so
       quoting one would mis-anchor (and leak internal content into a client
       reply). Non-client attachments get NO messageId, so the viewer hides
       those actions. The stamp survives signing (useSignedAttachments spreads
       {...a}); m.id is authoritative over any worker-ingested messageId. */
    const clientVisible = classifyMessage(m).clientVisible;
    atts.forEach((a, i) =>
      threadRawAttachments.push({
        ...a,
        messageId: clientVisible ? m.id : undefined,
        ...(own && m.direction === "in"
          ? { filingItemId: messageAttachmentItemId(m.id, i) }
          : {}),
      }),
    );
  }
  /* Sign the WHOLE thread's attachments in ONE batched call and hand the
     resulting path→url map down via ThreadSignedUrlContext, so each message
     bubble reads a pre-signed URL instead of firing its OWN per-bubble signing
     RPC (a 20-image thread went from ~20 signing calls + this panel batch to
     just this one). threadAttachments (the header "Files (N)" gallery + viewer +
     forward dialog) is the same injected array as before — identical shape.
     One batched signing call per thread open replaces ~N per-bubble RPCs. */
  const threadSignedMap = useSignedAttachmentMap(threadRawAttachments);
  const threadAttachments = applySignedUrls(threadRawAttachments, threadSignedMap);

  /* ── Conversation-level filing (2026-07-04) ──
     The same promote-on-confirm flow as the needs-filing tray, reachable while
     READING the chat a file arrived in: this conversation's inbound messages
     project to the same InboundFileItems the tray lists (same ids, same
     overlay), so filing here decrements the Inbox tile count and the tray —
     one source of truth. The viewer's "File this" resolves the current
     attachment via the exact filingItemId stamped above.

     Deliberately NOT memoized: the store getters return fresh identities every
     render, so a useMemo on [messages, conversation] never hits — the honest
     form is a plain per-render projection (sub-ms; useFiling keys its fetch
     effect on a value-stable id string, so no refetch churn). The conversation
     map is keyed by every message's OWN conversationId — worker rows can carry
     the conversation's uuid where the panel prop holds the legacy id, and a
     missed lookup would silently stamp entity "br" on an OJ/GD file. */
  const filingConvsById: Record<string, ProjectableConversation | undefined> = {};
  if (conversation) {
    filingConvsById[conversationId] = conversation as unknown as ProjectableConversation;
    for (const m of messages)
      if (m.conversationId) filingConvsById[m.conversationId] = conversation as unknown as ProjectableConversation;
  }
  const filingBase = projectMessagesToFileItems(
    messages as unknown as ProjectableMessage[],
    filingConvsById,
  );
  const filing = useFiling(filingBase);
  const filingItemById = useMemo(
    () => new Map(filing.items.map((it) => [it.id, it])),
    [filing.items],
  );
  /* The drawer target is stored as an ID and re-derived LIVE each render
     (mirrors the tray's openId pattern) — so a filing landing meanwhile
     (teammate / auto-filer / realtime) flips the item to filed and the drawer
     below unmounts instead of silently overwriting the newer record. */
  const [filingTargetId, setFilingTargetId] = useState<string | null>(null);
  const filingTarget = filingTargetId ? filingItemById.get(filingTargetId) ?? null : null;

  const [releaseTargetId, setReleaseTargetId] = useState<string | null>(null);
  const [contactDrawerOpen, setContactDrawerOpen] = useState(false);
  /* "📎 Files (N)" gallery — a 420px slide-in listing every photo /
     document / voice note / cert in the thread (reuses AttachmentCard).
     Opened from the header. */
  const [filesGalleryOpen, setFilesGalleryOpen] = useState(false);
  /* Universal forward dialog — pass any message (text / voice note / photo /
     video / doc / email) to any contact, on their channel. Opened from the
     header (whole thread's files) or a message's ⌄ menu. */
  const [forwardOpen, setForwardOpen] = useState(false);
  /* Per-message forward (v3 hover menu): the picked message(s)' own files +
     text prefill the same Forward dialog the header flow uses. */
  const [forwardMsgSource, setForwardMsgSource] = useState<{
    attachments: Attachment[];
    note: string;
    channel?: Channel;
    subject?: string;
  } | null>(null);
  /* Send a single inbox message into a Team room — writes a forward with a
     back-link to this conversation; the room renders it as a pinned quote card. */
  const [teamRoomSource, setTeamRoomSource] = useState<ForwardToRoomSource | null>(null);
  const handleSendToTeamRoom = (message: Message) => {
    const convUuid = (conversation as { uuid?: string } | undefined)?.uuid ?? conversationId;
    const atts = (message.attachments ?? []) as { type?: string }[];
    const firstType = atts[0]?.type;
    const mediaKind: ForwardToRoomSource["mediaKind"] =
      message.channel === "email" ? "email"
      : firstType === "audio" ? "voice"
      : firstType === "video" ? "video"
      : firstType === "image" ? "image"
      : atts.length ? "document"
      : "text";
    const preview = ((message as { subject?: string }).subject || message.body || "").slice(0, 140) || "(media)";
    setTeamRoomSource({
      conversationId: convUuid,
      messageId: message.id,
      channel: message.channel,
      preview,
      contactName: contact?.name ?? undefined,
      mediaKind,
    });
  };
  const handleForwardMessage = (msgs: Message[]) => {
    const ids = new Set(msgs.map((m) => m.id));
    /* The thread's SIGNED attachment list is already stamped with its owning
       message id (client-visible rows only) — filter it to this message/run so
       thumbnails render and the storagePaths are the real re-send references. */
    const atts = threadAttachments.filter(
      (a) => (a as { messageId?: string }).messageId && ids.has((a as { messageId?: string }).messageId!),
    );
    /* Note = the message's text. An HTML-only email (marketing blasts, some
       clients) has an empty plain body — fall back to its tag-stripped HTML so
       forwarding the email actually carries its words, not an empty note. */
    const textOf = (m: Message): string => {
      const plain = (m.body ?? "").trim();
      if (plain) return plain;
      const html = (m as { bodyHtml?: string | null }).bodyHtml ?? "";
      if (!html) return "";
      return html
        .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&quot;/gi, '"')
        .replace(/[ \t]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    };
    const note = msgs
      .map(textOf)
      .filter(Boolean)
      .join("\n");
    /* Carry the source channel + (email) subject so the forward defaults to the
       destination's matching channel and an email forward gets a "Fwd: …". */
    const channel = msgs[0]?.channel;
    const subject = msgs.map((m) => (m.subject ?? "").trim()).find(Boolean);
    setForwardMsgSource({ attachments: atts, note, channel, subject });
  };
  /* In-app attachment viewer — index into threadAttachments (the signed,
     chronological thread file list). Clicking any chip or gallery item opens
     the docked viewer here; prev/next pages across the whole thread. null =
     closed. Opening an attachment never opens a new browser tab. */
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  /* Match the clicked attachment to its slot in the signed thread list.
     Worker-ingested files carry `filename`/`storagePath` (not the UI
     `fileName`) and may lack a stable id, so a naive id/fileName compare
     fell through to index 0. Key on id → storagePath → name+size+date so the
     viewer always opens on the file you actually clicked. */
  const openAttachment = (att: Attachment) => {
    const keyOf = (a: Attachment) => {
      const sp = (a as Attachment & { storagePath?: string }).storagePath;
      if (a.id) return `id:${a.id}`;
      if (sp) return `sp:${sp}`;
      return `nm:${attName(a)}|${a.sizeBytes ?? ""}|${a.createdAt ?? ""}`;
    };
    const k = keyOf(att);
    const idx = threadAttachments.findIndex((a) => keyOf(a) === k);
    setViewerIndex(idx >= 0 ? idx : 0);
  };
  /* Activity drawer — opens from the header "Activity" button, shows
     the conversation-scoped lifecycle (messages + stages + docs + WOs
     + payments across every Inquiry this contact ever had). Added
     2026-04-24: the timeline lives where the conversation lives. Same
     420px pattern as ContactDrawer. */
  const [activityDrawerOpen, setActivityDrawerOpen] = useState(false);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  /* Team-inbox v1 — header assignment menu (brief team-inbox.md). */
  const [assignOpen, setAssignOpen] = useState(false);
  /* Team-inbox v1 — merge-duplicate-thread menu. */
  const [mergeOpen, setMergeOpen] = useState(false);
  /* Manual merge — free-text search to fold ANY other conversation into
     this one (not just the auto-detected same-contact duplicates), so an
     unlinked thread can be merged without linking it to a contact first. */
  const [mergeSearch, setMergeSearch] = useState("");
  /* Clear the search on EVERY close path (toggle button, backdrop, after a
     merge or unmerge) so a stale query + its results don't reappear next open. */
  useEffect(() => {
    if (!mergeOpen) setMergeSearch("");
  }, [mergeOpen]);
  /* Single-slot header (2026-07-04) — right after the operator overrides
     the AI verdict with Keep, the link banner reframes as the natural
     next question ("Kept — now, who is this?"). sessionStorage, not
     plain state: promote refiles the thread across buckets and the
     panel REMOUNTS, so useState alone loses the flag before the link
     banner ever renders. Session-scoped + cleared on link → no stale
     framing. */
  const justKeptKey = `sprks.justKept.${conversationId}`;
  const [justKept, setJustKept] = useState(false);
  useEffect(() => {
    setJustKept(window.sessionStorage.getItem(justKeptKey) === "1");
  }, [justKeptKey]);
  const markJustKept = () => {
    try {
      window.sessionStorage.setItem(justKeptKey, "1");
    } catch {
      /* storage blocked — framing is cosmetic, skip it */
    }
    setJustKept(true);
  };
  const clearJustKept = () => {
    try {
      window.sessionStorage.removeItem(justKeptKey);
    } catch {
      /* ignore */
    }
    setJustKept(false);
  };
  /* Escape closes the transient overlays (merge popover, files gallery) —
     canonical drawer behaviour; both only closed via backdrop/× before. */
  useEffect(() => {
    if (!mergeOpen && !filesGalleryOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      /* Yield to overlays stacked ABOVE the gallery (attachment viewer /
         filing drawer): they close via their own window-level Escape
         handlers, which this document-level stopPropagation fires BEFORE and
         would otherwise eat — the top overlay ignored the first Escape while
         the gallery closed invisibly underneath. Escape now unwinds
         top-down: viewer/drawer → gallery → chat. */
      if (viewerIndex !== null || filingTargetId) return;
      e.stopPropagation();
      setMergeOpen(false);
      setFilesGalleryOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mergeOpen, filesGalleryOpen, viewerIndex, filingTargetId]);
  /* ReplyBox handle — lets handleEditAI drop draft text into the
     composer. 2026-04-20 next-inbox #2. */
  const replyBoxRef = useRef<ReplyBoxHandle>(null);
  /* Quote-reply target — the specific message the operator picked to answer
     (hover "↩ Reply" on a bubble). Feeds the composer's quote strip and is
     stamped onto the send as inReplyToMessageId. Cleared after each send so
     the next message isn't accidentally pinned to a stale target. */
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  /* Composer layout preference (per-operator, persisted) — "unified" is the
     ✦ Smart Chat single ReplyBox (default); "classic" restores the previous
     layout (chip-strip ShortComposer + short/long toggle). The ↩ links on
     each composer flip between them. */
  const { layout: composerLayout, setLayout: setComposerLayout } =
    useComposerLayout(store.currentUserId);
  const { mode: composerMode, setMode: setComposerMode } = useComposerMode(
    store.currentUserId,
  );
  /* Single composer (2026-05-30) — the ReplyBox is the one composer, with
     ✦ Smart Chat folded in behind a command-menu button. The old
     short/long toggle + separate chip strip were dissolved per the Smart
     Chat write-side preview (Model C). */
  /* Active draft — when set, the DraftPreviewBanner
     renders above the composer with the voice-cloned expansion +
     Approve / Edit / Reject actions. The draft comes from the real
     Sonnet expansion (/api/abbreviation/expand) or a worker-written
     aiDraft slot — there is no fabricated fallback. */
  const [activeDraft, setActiveDraft] = useState<{
    result: DraftExpansionResult;
    source: "chip" | "freeform" | "auto";
    chipEmoji?: string;
    chipLabel?: string;
    /** For source:"auto" — the EXACT key resolveAutoDraft returned. The
        consume sites mark THIS key (not latestInbound.id) so a worker
        draft without a messageId anchor (consumedKey = aidraft-<conv>)
        stays dismissed across remounts. One key source, no split-brain
        with the rail card (inbox-ai-deal-memory decision 8 / FORB-3). */
    consumedKey?: string;
  } | null>(null);
  /* Loading state for the real expansion call — spinner shows while
     Sonnet generates the reply. */
  const [draftLoading, setDraftLoading] = useState(false);
  /* Track which INBOUND MESSAGES / worker drafts have already been
     accepted or dismissed so we don't re-pin on re-mount. Keyed on the
     message id (or the worker draft's messageId). Persisted to
     localStorage (capped, see loadAutoDraftConsumed) so a handled
     suggestion stays gone across reloads — needed because dismissAiDraft
     can't clear the slot in Supabase for worker-owned rows. */
  const [autoDraftConsumed, setAutoDraftConsumed] = useState<Set<string>>(
    loadAutoDraftConsumed,
  );
  const setConsumedAutoDraftFor = (messageId: string) => {
    setAutoDraftConsumed((prev) => {
      const next = new Set(prev);
      next.add(messageId);
      persistAutoDraftConsumed(next);
      return next;
    });
  };
  const handleShortDraftRequest = async (req: ShortComposerDraftRequest) => {
    /* Latest inbound message — drives the language heuristic for the
       real expansion call. */
    const latestInbound = latestClientVisibleInbound(messages);
    /* Tone heuristic: contact's clientType drives trade vs retail voice. */
    const contactClientType = (() => {
      if (typeof contact !== "object" || contact === null) return "trade";
      const ct = (contact as { clientType?: string }).clientType;
      if (ct === "CLIENT") return "retail";
      if (ct === "supplier" || ct === "dealer") return "trade";
      return "trade";
    })();
    /* Drafts are client-facing replies — write them in the CLIENT's
       language (resolver: pin > detected), so an un-translated send is
       already right and the auto-translate path has nothing to change. */
    const operatorLang = clientLangInfo.lang;
    const operatorFirstName = meUser?.name?.split(" ")[0] ?? "Ben";

    /* Chip source metadata — drives the draft's source label. */
    const chip = req.chipId !== "freeform"
      ? CANONICAL_CHIPS.find((c) => c.id === req.chipId)
      : undefined;
    const source = req.chipId === "freeform" ? "freeform" : "chip";

    /* Real Sonnet expansion is the only draft source — no fabricated
       fallback. operatorPersonaId derived from the first name
       ("Ben" → "ben") to match the persona registry. */
    const operatorPersonaId = operatorFirstName.toLowerCase();
    setDraftLoading(true);
    /* Send the conversation's UUID, never the CV- legacy key. The draft route
       authorises by SELECTing conversations.id, which is a uuid column — handed
       a "CV-…" key Postgres rejects the type, the route returns 403, and the UI
       reported it as "the AI draft service isn't reachable". Every conversation
       with a legacy key drafted that way (Ben, 2026-08-07). Same resolution the
       team-room forward already uses. */
    const draftConvId = (conversation as { uuid?: string } | undefined)?.uuid ?? conversationId;
    const result = draftConvId
      ? await expandDraft(req, {
          conversationId: draftConvId,
          operatorName: operatorFirstName,
          counterpartyName: displayName,
          tone: contactClientType as "trade" | "retail",
          operatorLang,
          operatorPersonaId,
          channel: conversation?.primaryChannel,
        })
      : null;

    setDraftLoading(false);
    if (!result || !result.ok) {
      /* Honest failure — say WHICH failure it was (busy model vs refused vs
         genuinely unreachable) rather than pinning a templated stand-in or
         always blaming the network. */
      toast.show(
        result
          ? draftFailureMessage(result.reason)
          : draftFailureMessage("unreachable"),
        "error",
      );
      return false;
    }
    setActiveDraft({
      result: result.draft,
      source,
      chipEmoji: chip?.emoji,
      chipLabel: chip?.label,
    });
    /* Signal success so the composer clears the typed shorthand only now — a
       failed draft (returned false above) must keep the operator's text. */
    return true;
  };
  const handleApproveDraft = (approvedBody?: string) => {
    /* Phase 6 mock send — append the outbound message to the
       conversation stream so Ben can see the full approve-to-stream
       loop. The real worker-routed send is Phase 5 of the brief (Ife's
       lane); this mock writes locally to DeskStore so the draft
       lands as a visible outbound bubble immediately. Marked with
       `aiHandled: true` plus a generic "demo-send" tag so the operator
       can spot mock-sent messages distinct from real ones.
       `approvedBody` is the operator-edited textarea value from the
       banner — falls back to the original AI body only if undefined. */
    if (!activeDraft || !conversation) {
      setActiveDraft(null);
      return;
    }
    const bodyToSend = approvedBody ?? activeDraft.result.body;
    const nowIso = new Date().toISOString();
    store.createConvMessage({
      conversationId: conversation.id,
      direction: "out",
      visibility: "client",
      channel: conversation.primaryChannel,
      fromUserId: store.currentUserId,
      body: bodyToSend,
      bodyLanguage: "en",
      createdAt: nowIso,
      read: true,
      aiHandled: true,
      /* Mirror the operator's voice-clone approval into the new
         abbreviation immediately so the abbreviated feed shows the
         outbound as a compact row alongside the inbound it replied to. */
      aiAbbreviation: activeDraft.source === "chip"
        ? `Sent ${activeDraft.chipLabel?.toLowerCase() ?? "reply"} reply`
        : "Sent voice-clone draft",
      aiAbbreviationLang: "en",
      aiTags: {
        kind: "general-chatter",
        confidence: "high",
        entity_refs: {},
      },
      aiAbbrevAt: nowIso,
    });
    /* Update conversation's lastOutboundAt locally so the bucket logic
       reflects the new state on next render. */
    store.updateConversation?.(conversation.id, { lastOutboundAt: nowIso });
    setActiveDraft(null);
    /* Clear the worker-written draft slot (Phase 6) so the accepted
       reply doesn't re-pin on reload + the cleared state mirrors to
       Supabase via the store's diff-effect. No-op when the draft was
       the FE mock (no slot to clear). */
    if (conversation.aiDraft) store.dismissAiDraft(conversation.id);
    /* Mark the draft consumed so we don't re-suggest it on re-mount.
       For an AUTO draft, consume the EXACT resolveAutoDraft consumedKey
       (a worker draft without a messageId keys as aidraft-<conv> — the
       inbound id alone would let it re-pin after dismiss, because
       dismissAiDraft can't clear worker-owned rows). EXACT KEY ONLY —
       never also the latest inbound: if a NEWER message arrived while a
       stale pin sat on screen, consuming latestInbound.id would silently
       pre-consume the worker's upcoming fresh draft for a message the
       operator never acted on (review finding). Chip/freeform drafts
       carry no key and fall back to the inbound id — the intended
       "operator already replied to this" silencer. */
    if (activeDraft?.consumedKey) {
      setConsumedAutoDraftFor(activeDraft.consumedKey);
    } else {
      const latestInbound = latestClientVisibleInbound(messages);
      if (latestInbound) setConsumedAutoDraftFor(latestInbound.id);
    }
  };
  const handleEditDraft = (currentBody: string) => {
    /* Flip to long form composer pre-filled with the draft body.
       Mark the draft consumed too (exact key, else inbound id — see
       handleApproveDraft) so the auto-draft useEffect doesn't
       immediately re-pin the banner above the long composer. */
    if (activeDraft?.consumedKey) {
      setConsumedAutoDraftFor(activeDraft.consumedKey);
    } else {
      const latestInbound = latestClientVisibleInbound(messages);
      if (latestInbound) setConsumedAutoDraftFor(latestInbound.id);
    }
    /* Clear the persisted worker draft — the operator is taking it into
       the composer, so the pinned banner should not return. */
    if (conversation?.aiDraft) store.dismissAiDraft(conversation.id);
    setActiveDraft(null);
    /* Drop the body into the composer so the operator edits the full draft.
       In Classic layout the editable ReplyBox only exists in "long" mode,
       so reveal it first. (No-op in unified — its ReplyBox is always live.) */
    if (composerLayout === "classic") setComposerMode("long");
    setTimeout(() => {
      replyBoxRef.current?.loadDraft(currentBody);
    }, 0);
  };
  const handleRejectDraft = () => {
    /* Same consumption pattern as handleApproveDraft (exact key, else
       inbound id — never both). */
    if (activeDraft?.consumedKey) {
      setConsumedAutoDraftFor(activeDraft.consumedKey);
    } else {
      const latestInbound = latestClientVisibleInbound(messages);
      if (latestInbound) setConsumedAutoDraftFor(latestInbound.id);
    }
    /* Clear the persisted worker draft so a dismissed suggestion stays
       dismissed across reloads (mirrors aiDraft: undefined to Supabase). */
    if (conversation?.aiDraft) store.dismissAiDraft(conversation.id);
    setActiveDraft(null);
  };

  /* ─── Proactive proposal actions (inbox-ai-deal-memory later slices) ───
     Prepare NEVER sends and never routes through the suggestion ghost —
     the ghost's Accept is still the mock send (Codex spar caught the
     placebo path). Chase/offer expand through the REAL Sonnet service
     straight into the EDITABLE composer; movement creates a real
     Shipping Slip draft with an undo. Honest failure keeps the card and
     records nothing. */
  const [preparingProposalKey, setPreparingProposalKey] = useState<string | null>(null);
  /* Refs, not state: a double-click must hit the guard INSIDE the same
     frame (state hasn't re-rendered yet — two Shipping Slips, review),
     and the await below must detect a thread switch (the closure's
     conversationId is frozen at click time). */
  const proposalBusyRef = useRef(false);
  /* Bridge the thread's fold-aware jump (SingleStreamChat.handleShowSource) to
     the CopilotRail, which is rendered here as a SIBLING of the stream. Without
     it, the rail's "jump to origin message" does a raw getElementById scroll
     that lands on the zero-height anchor of a folded call and the operator sees
     nothing. The stream registers its handler here; the rail calls it. */
  const showSourceRef = useRef<((id: string) => void) | null>(null);
  const registerStreamShowSource = useCallback((fn: (id: string) => void) => {
    showSourceRef.current = fn;
  }, []);
  const jumpToStreamMessage = useCallback((id: string) => {
    showSourceRef.current?.(id);
  }, []);
  const liveConversationIdRef = useRef(conversationId);
  useEffect(() => {
    liveConversationIdRef.current = conversationId;
  }, [conversationId]);
  const handleProposalPrepare = async (p: AiProposal) => {
    if (!conversation) return;
    if (proposalBusyRef.current || preparingProposalKey) return;
    if (p.kind === "movement") {
      proposalBusyRef.current = true;
      try {
        /* Papers book under the INQUIRY's entity when the card is
           inquiry-scoped — a dealId-linked inquiry can sit at another
           legal entity than the conversation (review: wrong doc
           sequence + currency default). */
        const ssDeal = p.inquiryId ? store.getDeal(p.inquiryId) : undefined;
        const le = legalEntityOf(ssDeal?.entity ?? conversation.primaryEntity);
        const entity = le === "oj" || le === "gd" ? le : "br";
        const created = draftsStore.createDraft({
          subtype: "SS",
          entity,
          contact: displayName,
          contactId:
            typeof conversation.contactId === "number"
              ? conversation.contactId
              : undefined,
        });
        /* If the durable consume fails, the card honestly returns — the
           draft must not outlive that revert (a retry would mint a
           SECOND slip, review). */
        store.recordAiProposalAction(conversation.id, p.key, "consumed", () =>
          draftsStore.discardDraft(created.doc),
        );
        pushUndo({
          id: `ai-proposal-ss-${created.doc}`,
          label: "shipping slip draft",
          undo: () => draftsStore.discardDraft(created.doc),
        });
        toast.show(
          `Shipping Slip ${created.doc} drafted — it's in Documents → Drafts, nothing sent`,
          "success",
        );
      } finally {
        proposalBusyRef.current = false;
      }
      return;
    }
    if (!p.intent) return;
    /* Same expansion context handleShortDraftRequest builds — kept in
       lock-step (twin derivation; extract if a third caller appears). */
    const latestInboundMsg = latestClientVisibleInbound(messages);
    const contactClientType = (() => {
      if (typeof contact !== "object" || contact === null) return "trade";
      const ct = (contact as { clientType?: string }).clientType;
      if (ct === "CLIENT") return "retail";
      if (ct === "supplier" || ct === "dealer") return "trade";
      return "trade";
    })();
    const operatorFirstName = meUser?.name?.split(" ")[0] ?? "Ben";
    proposalBusyRef.current = true;
    setPreparingProposalKey(p.key);
    const startedFor = conversationId;
    /* UUID, not the CV- legacy key — see the note on the ShortComposer draft
       path above; the route's authorisation SELECT is on a uuid column. */
    const proposalConvId = (conversation as { uuid?: string } | undefined)?.uuid ?? conversationId;
    const result = proposalConvId
      ? await expandDraft(
          { chipId: "freeform", intent: p.intent, freeformText: p.intent },
          {
            conversationId: proposalConvId,
            operatorName: operatorFirstName,
            counterpartyName: displayName,
            tone: contactClientType as "trade" | "retail",
            operatorLang: clientLangInfo.lang,
            operatorPersonaId: operatorFirstName.toLowerCase(),
            channel: conversation.primaryChannel,
          },
        )
      : null;
    setPreparingProposalKey(null);
    proposalBusyRef.current = false;
    /* Thread switched while Sonnet was writing: the panel is unkeyed, so
       this instance now shows ANOTHER conversation — injecting the body
       would put client A's follow-up in client B's composer, one send
       away from the wrong client (review P1). Drop silently; nothing is
       consumed, the card waits on thread A. */
    if (liveConversationIdRef.current !== startedFor) return;
    if (!result || !result.ok) {
      toast.show(
        result
          ? draftFailureMessage(result.reason)
          : draftFailureMessage("unreachable"),
        "error",
      );
      return;
    }
    if (composerLayout === "classic") setComposerMode("long");
    const draftBody = result.draft.body;
    setTimeout(() => {
      replyBoxRef.current?.loadDraft(draftBody);
    }, 0);
    store.recordAiProposalAction(conversation.id, p.key, "consumed");
  };
  const handleProposalDismiss = (p: AiProposal) => {
    if (!conversation) return;
    store.recordAiProposalAction(conversation.id, p.key, "dismissed");
    /* Take-back (UNDO_STANDARD): a dismissal is durable — for offer /
       movement keys it would otherwise hide that suggestion for good,
       so a mis-click gets the same green undo born-from confirm has. */
    const undoConvId = conversation.id;
    const undoKey = p.key;
    pushUndo({
      id: `proposal-dismiss-${undoKey}`,
      label: "hidden suggestion",
      undo: () => {
        store.clearAiProposalAction(undoConvId, undoKey);
      },
    });
    toast.show("Suggestion hidden — undo to bring it back", "success");
  };

  /* ═══ Trading agent proposals (trade-cards) ═══════════════════════════════
     The ai_trade_proposals feed for THIS conversation (want / stock_match /
     sighting_match / relay). Every action is PREPARE-ONLY — it drafts,
     prefills, or writes a Ticket/Candidate row; NOTHING sends. The relay's
     candidate advances only on the forward dialog's real send-complete →
     confirmRelaySent (never on a card tap; 2026-07-17 rule). */
  const numberFormat = useFormat();
  const cardFmt = useMemo<CardFmt>(
    () => ({
      carat: (n) => numberFormat.carat(n),
      money: (n, ccy) =>
        numberFormat.money(n, (ccy ?? "EUR") as Parameters<typeof numberFormat.money>[1]),
      percent: (n) => numberFormat.percent(n),
    }),
    [numberFormat],
  );

  const [tradeProposals, setTradeProposals] = useState<TradeProposalRow[]>([]);
  const tradeProposalsRef = useRef<TradeProposalRow[]>([]);
  tradeProposalsRef.current = tradeProposals;
  const [tradeBusyId, setTradeBusyId] = useState<string | null>(null);
  const [relayForward, setRelayForward] = useState<{
    proposalId: string;
    stage: "ask" | "nudge" | "return";
    recipient: {
      id?: string | number;
      uuid?: string;
      name?: string | null;
      email?: string | null;
      phone?: string | null;
      whatsapp?: string | null;
    };
    note: string;
    preselectPaths: string[];
    sourceChannel: PrefillChannel;
    attachments: typeof threadAttachments;
  } | null>(null);
  const [wantEdit, setWantEdit] = useState<{ spec: InquirySpec; title: string; proposalId: string } | null>(null);

  const tradeConvUuid = (conversation as { uuid?: string } | null | undefined)?.uuid ?? null;
  const tradeConvId = conversation?.id ?? null;
  useEffect(() => {
    let alive = true;
    setTradeProposals([]);
    if (!tradeConvId && !tradeConvUuid) return;
    fetchTradeProposalsForConversation([tradeConvId, tradeConvUuid]).then((rows) => {
      if (alive) setTradeProposals(rows);
    });
    return () => {
      alive = false;
    };
  }, [tradeConvId, tradeConvUuid]);
  const refetchTradeProposals = () => {
    return fetchTradeProposalsForConversation([tradeConvId, tradeConvUuid]).then((rows) =>
      setTradeProposals(rows),
    );
  };
  const dropTradeProposalLocal = (id: string) =>
    setTradeProposals((ps) => ps.filter((p) => p.id !== id));
  const findTradeRow = (id: string) =>
    tradeProposalsRef.current.find((p) => p.id === id) ?? null;

  /* Resolve a contact (by uuid or legacy id) to recipient handles for a
     forward — used for the relay RETURN buyer, whose payload carries only an
     id. Falls back to the id alone so the dialog can still show its honest
     "no handle" note rather than crash. */
  const resolveContactRecipient = (contactId: string | null | undefined) => {
    if (!contactId) return null;
    const c = store.contacts.find(
      (x) =>
        (x as { uuid?: string }).uuid === contactId ||
        String((x as { id?: number }).id ?? "") === contactId,
    ) as
      | { id?: number; uuid?: string; name?: string; phone?: string; whatsapp?: string; email?: string }
      | undefined;
    if (!c) return { uuid: contactId };
    return {
      id: c.id,
      uuid: c.uuid ?? contactId,
      name: c.name,
      phone: c.phone,
      whatsapp: c.whatsapp,
      email: c.email,
    };
  };

  const handleRelaySendComplete = async (
    rf: NonNullable<typeof relayForward>,
    info: { conversationId: string; messageId: string | null; queueId: string },
  ) => {
    setRelayForward(null);
    if (!info.messageId) {
      /* The send HAPPENED; only the tracking id is missing. Never phrase this
         as a send failure (relay contract). */
      toast.show(RELAY_TRACKING_FAILED_NOTE, "warn");
      refetchTradeProposals();
      return;
    }
    const res = await confirmRelaySent({
      proposalId: rf.proposalId,
      stage: rf.stage,
      sentMessageId: info.messageId,
      conversationId: info.conversationId,
    });
    if (!res.tracked) toast.show(RELAY_TRACKING_FAILED_NOTE, "warn");
    else if (!res.replay) toast.show("Sent — the relay is tracking it.", "success");
    refetchTradeProposals();
  };

  const buildRelayCandidate = (specLine: string, sourceRef: string | null): Candidate => {
    const now = new Date().toISOString();
    return {
      id: `CD-RLY-${now.slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      label: "A",
      source: "outreach",
      status: "new",
      sourceRef: sourceRef ?? undefined,
      specLine,
      createdAt: now,
      updatedAt: now,
    };
  };

  const tradeCardActions: TradeCardActions = {
    busyProposalId: tradeBusyId,

    dismiss: (proposalId) => {
      const row = findTradeRow(proposalId);
      if (!row) return;
      /* Never dismiss out from under an in-flight accept/approve on the SAME
         card — the prep RPCs would land on a proposal that is no longer open
         and strand the created pieces (the cards also disable their buttons
         while busy; this is the non-UI backstop). */
      if (tradeBusyId === proposalId) return;
      dropTradeProposalLocal(proposalId);
      /* Keep the in-flight write so a lightning Undo can be SERIALIZED after
         it — two unordered RPCs could otherwise land dismissed-last and the
         card would stay hidden despite the green Undo. */
      const write = setTradeProposalStatus(proposalId, "dismissed").then((r) => {
        if (!r.ok) {
          toast.show("Couldn't hide it — try again.", "error");
          refetchTradeProposals();
        }
        return r;
      });
      pushUndo({
        id: `trade-dismiss-${proposalId}`,
        label: "hidden suggestion",
        /* The closure reverses a SERVER write that can fail — it reports its
           own outcome; the header's blanket "Undone" would lie on failure. */
        suppressToast: true,
        undo: async () => {
          await write.catch(() => null);
          const r = await setTradeProposalStatus(proposalId, "proposed");
          refetchTradeProposals();
          if (r.ok) toast.show("Suggestion restored.", "success");
          else toast.show("Couldn't bring it back — it stays hidden. Try again.", "error");
        },
      });
      toast.show("Suggestion hidden — undo to bring it back", "success");
    },

    acceptWantDraft: (proposalId) => {
      const row = findTradeRow(proposalId);
      if (!row) return;
      dropTradeProposalLocal(proposalId);
      setTradeProposalStatus(proposalId, "accepted").then((r) => {
        if (!r.ok) {
          toast.show("Couldn't accept it — try again.", "error");
          refetchTradeProposals();
        }
      });
      pushUndo({
        id: `trade-accept-${proposalId}`,
        label: "accepted suggestion",
        suppressToast: true,
        undo: async () => {
          const r = await setTradeProposalStatus(proposalId, "proposed");
          refetchTradeProposals();
          if (r.ok) toast.show("Suggestion restored.", "success");
          else toast.show("Couldn't take it back — still accepted. Try again.", "error");
        },
      });
      toast.show("Accepted — opening your inquiries. Undo if wrong.", "success");
      onNavigate?.("sf-pipe");
    },

    materializeWantTicket: async (proposalId) => {
      const row = findTradeRow(proposalId);
      if (!row) return;
      const view = readWant(row.payload, cardFmt);
      const inqId = view.inquiryLegacyId;
      const ticketId = view.ticketLegacyId;
      if (!inqId || !ticketId) {
        toast.show("This inquiry isn't ready for a ticket yet.", "warn");
        return;
      }
      setTradeBusyId(proposalId);
      try {
        const spec = (row.payload as { spec?: unknown }).spec;
        const stoneType = ((row.payload as { stoneType?: string }).stoneType ?? "diamond_nat") as
          | "diamond_nat"
          | "diamond_lab"
          | "colored";
        const lotType = ((row.payload as { lotType?: string }).lotType ?? "single") as
          | "single"
          | "pair"
          | "layout"
          | "parcel";
        const ticket = newTicket(inqId, 1, lotType, stoneType, view.specLine, "stone");
        ticket.id = ticketId;
        if (spec && typeof spec === "object")
          (ticket as { spec: unknown }).spec = spec;
        await pushTicketUpsert(inqId, ticket, 0);
        const st = await setTradeProposalStatus(proposalId, "accepted");
        if (!st.ok) {
          /* The ticket landed but the proposal stayed open — refetch so the
             card comes back honest instead of silently resurrecting later. */
          toast.show("Ticket added, but the suggestion couldn't be marked done — try Accept again.", "error");
          refetchTradeProposals();
          return;
        }
        dropTradeProposalLocal(proposalId);
        pushUndo({
          id: `trade-want-ticket-${proposalId}`,
          label: "added ticket",
          suppressToast: true,
          undo: async () => {
            await pushTicketDelete(inqId, ticketId);
            const r = await setTradeProposalStatus(proposalId, "proposed");
            refetchTradeProposals();
            if (r.ok) toast.show("Ticket removed — suggestion restored.", "success");
            else toast.show("Ticket removed, but the suggestion stayed accepted.", "error");
          },
        });
        toast.show("Ticket added to the inquiry — undo if wrong.", "success");
      } catch {
        toast.show("Couldn't add the ticket — try again.", "error");
      } finally {
        setTradeBusyId(null);
      }
    },

    editWant: (proposalId) => {
      const row = findTradeRow(proposalId);
      if (!row) return;
      const view = readWant(row.payload, cardFmt);
      const stoneType = (row.payload as { stoneType?: string }).stoneType;
      /* Carry the WHOLE parsed spec into the dialog — the payload's
         spec.diamond is the DiamondInquiry shape (caratMin/Max, shape[],
         makePreset, color/clarity windows). Dropping it to a bare kind made
         the operator re-type everything the parser already understood. */
      const payloadSpec = (row.payload as { spec?: { diamond?: Record<string, unknown> } }).spec;
      const parsed = payloadSpec?.diamond && typeof payloadSpec.diamond === "object"
        ? payloadSpec.diamond
        : {};
      const lotType = (row.payload as { lotType?: string }).lotType;
      const form =
        lotType === "pair" || lotType === "layout" || lotType === "parcel" ? lotType : "single";
      const spec: InquirySpec =
        stoneType === "gem"
          ? { kind: "gem", form: "single" }
          : ({
              ...parsed,
              kind: "diamond",
              material: stoneType === "diamond_lab" ? "lab" : "natural",
              form,
            } as InquirySpec);
      setWantEdit({ spec, title: view.specLine, proposalId });
    },

    draftStockOffer: async (proposalId) => {
      const row = findTradeRow(proposalId);
      if (!row) return;
      const view = readStockMatch(row.payload, cardFmt);
      const draft = stockOfferDraft(view);
      if (composerLayout === "classic") setComposerMode("long");
      setTimeout(() => replyBoxRef.current?.loadDraft(draft), 0);
      /* Also confirm the stock candidates on the ticket (best-effort — the
         draft is the primary artifact and has already loaded). */
      const inqId = view.inquiryLegacyId;
      const ticketId = view.ticketLegacyId;
      const written: string[] = [];
      if (inqId && ticketId) {
        for (let i = 0; i < view.matches.length; i++) {
          const m = view.matches[i];
          if (!m.stoneId) continue;
          const now = new Date().toISOString();
          const cand: Candidate = {
            id: `CD-STK-${m.stoneId}`,
            label: m.label ?? String.fromCharCode(65 + i),
            source: "stock",
            status: "shortlisted",
            sourceRef: m.stoneId,
            specLine: m.specLine,
            createdAt: now,
            updatedAt: now,
          };
          try {
            await pushCandidateUpsert(inqId, ticketId, cand);
            written.push(cand.id);
          } catch {
            /* a single candidate write failing must not lose the draft */
          }
        }
      }
      const st = await setTradeProposalStatus(proposalId, "accepted");
      if (!st.ok) {
        /* The draft is already in the composer (the primary artifact) — say
           so honestly instead of letting the card silently resurrect. */
        toast.show("Offer drafted — but the suggestion couldn't be marked done.", "error");
        refetchTradeProposals();
        return;
      }
      dropTradeProposalLocal(proposalId);
      pushUndo({
        id: `trade-stock-${proposalId}`,
        label: "drafted offer",
        suppressToast: true,
        undo: async () => {
          if (inqId && ticketId)
            for (const cid of written) await pushCandidateDelete(inqId, ticketId, cid);
          const r = await setTradeProposalStatus(proposalId, "proposed");
          refetchTradeProposals();
          if (r.ok) toast.show("Suggestion restored — clear the draft yourself if unwanted.", "success");
          else toast.show("Couldn't restore the suggestion.", "error");
        },
      });
      toast.show("Offer drafted in your reply box — nothing sent. Undo if wrong.", "success");
    },

    confirmSighting: async (proposalId) => {
      const row = findTradeRow(proposalId);
      if (!row) return;
      const view = readSighting(row.payload, cardFmt);
      const inqId = view.inquiryLegacyId;
      const ticketId = view.ticketLegacyId;
      if (!inqId || !ticketId) {
        toast.show("No open ticket to add this candidate to.", "warn");
        return;
      }
      setTradeBusyId(proposalId);
      const now = new Date().toISOString();
      const cand: Candidate = {
        id: `CD-SIGHT-${now.slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        label: "A",
        source: "sighting",
        status: "shortlisted",
        sourceRef: view.sourceRef ?? undefined,
        specLine: view.specLine,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await pushCandidateUpsert(inqId, ticketId, cand);
        const st = await setTradeProposalStatus(proposalId, "accepted");
        if (!st.ok) {
          toast.show("Candidate added, but the suggestion couldn't be marked done — try again.", "error");
          refetchTradeProposals();
          return;
        }
        dropTradeProposalLocal(proposalId);
        pushUndo({
          id: `trade-sighting-${proposalId}`,
          label: "added candidate",
          suppressToast: true,
          undo: async () => {
            await pushCandidateDelete(inqId, ticketId, cand.id);
            const r = await setTradeProposalStatus(proposalId, "proposed");
            refetchTradeProposals();
            if (r.ok) toast.show("Candidate removed — suggestion restored.", "success");
            else toast.show("Candidate removed, but the suggestion stayed accepted.", "error");
          },
        });
        toast.show(
          "Candidate added — see it in the inquiry's candidates. Undo if wrong.",
          "success",
        );
      } catch {
        toast.show("Couldn't add the candidate — try again.", "error");
      } finally {
        setTradeBusyId(null);
      }
    },

    draftSightingAsk: (proposalId) => {
      const row = findTradeRow(proposalId);
      if (!row) return;
      const view = readSighting(row.payload, cardFmt);
      if (composerLayout === "classic") setComposerMode("long");
      setTimeout(() => replyBoxRef.current?.loadDraft(sightingAskDraft(view)), 0);
      toast.show("Availability ask drafted in your reply box — nothing sent.", "success");
    },

    relayApprove: async (proposalId, pickedSellerContactId) => {
      const row = findTradeRow(proposalId);
      if (!row || !conversation) return;
      const view = readRelay(row.payload, cardFmt);

      /* Resolve the recipient + the media to forward per stage. */
      let recipient: NonNullable<typeof relayForward>["recipient"] | null = null;
      let media: PrefillAttachment[] = [];
      let dialogAttachments: typeof threadAttachments = [];
      if (view.stage === "return") {
        recipient = resolveContactRecipient(view.buyer?.contactId ?? null);
        const rawMedia = Array.isArray((row.payload as { media?: unknown }).media)
          ? ((row.payload as { media: unknown[] }).media)
          : [];
        media = rawMedia
          .map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>) : null))
          .filter((m): m is Record<string, unknown> => !!m && typeof m.storagePath === "string")
          .map((m) => ({
            storagePath: String(m.storagePath),
            mimeType: typeof m.mimeType === "string" ? m.mimeType : "application/octet-stream",
            sizeBytes: typeof m.sizeBytes === "number" ? m.sizeBytes : 0,
          }));
        dialogAttachments = threadAttachments;
      } else {
        const seller: RelaySeller | undefined = pickedSellerContactId
          ? view.sellers.find((s) => s.contactId === pickedSellerContactId)
          : view.sellers[0];
        if (!seller) {
          toast.show("Pick who to relay to first.", "warn");
          return;
        }
        /* NUDGE payloads carry only {contactId, name} — no handles (the
           worker deliberately doesn't copy them). Resolve through the contact
           store like the return path does, else the prefill's reachability
           gate always blocked and the follow-up was un-sendable (verified
           against tradeRelay's RelayNudgePayload). Ask payloads carry full
           handles; the store lookup still wins when available so a stale
           payload handle can't beat the contact card. */
        const resolved = resolveContactRecipient(seller.contactId ?? null);
        recipient = resolved ?? {
          uuid: seller.contactId ?? undefined,
          name: seller.name,
          phone: seller.phone,
          whatsapp: seller.whatsapp,
          email: seller.email,
        };
        if (resolved && !(resolved.whatsapp || resolved.phone || resolved.email)) {
          /* Contact exists but has no handle on file — fall back to the
             payload's handles rather than dead-ending. */
          recipient = {
            uuid: seller.contactId ?? undefined,
            name: resolved.name ?? seller.name,
            phone: seller.phone,
            whatsapp: seller.whatsapp,
            email: seller.email,
          };
        }
      }
      if (!recipient) {
        toast.show("Couldn't work out who to send to.", "warn");
        return;
      }

      /* ASK: prep the candidate first — create the inquiry+ticket+candidate
         when the payload says so (createOnAccept), else use the existing one —
         then bind it to the proposal. NO send, NO status write. */
      if (view.stage === "ask") {
        setTradeBusyId(proposalId);
        try {
          /* Re-approve after a cancelled dialog: the proposal is ALREADY
             BOUND (row.candidateId carries the DB uuid) — reuse that chain
             and go straight back to the dialog. Creating again would mint a
             SECOND draft inquiry, and re-binding with a uuid would miss the
             RPC's legacy-id space. Cancelling the dialog is a contract-
             blessed path — approve must loop, never fork. */
          const alreadyBound = !!row.candidateId;
          let candidateLegacyId = view.candidateId ?? null;
          let createdHere: { inquiryId: string; ticketId: string } | null = null;
          if (!alreadyBound && !candidateLegacyId) {
            let made = relayPrepByProposal.get(proposalId);
            if (!made) {
              const le = legalEntityOf(conversation.primaryEntity);
              const entity = le === "oj" || le === "gd" ? le : "br";
              const deal = await store.createDeal({
                title: `Relay — ${view.specLine}`,
                entity,
                type: "diamond",
                stage: "intake",
                contactName: view.buyer?.name ?? "Buyer",
                value: "",
                currency: entity === "br" ? "USD" : "EUR",
                owner: store.currentUserId,
                createdBy: store.currentUserId,
                channel: conversation.primaryChannel ?? "mail",
                preview: view.specLine,
                unread: false,
                priority: "normal",
                sourceMessageIds: [],
              });
              /* The store persists deals fire-and-forget, but the ticket +
                 candidate RPCs below resolve the inquiry SERVER-side — so the
                 row must be CONFIRMED there first (the live failure mode was
                 exactly this race: RPC before row). Same idempotent upsert the
                 store uses; its own later echo is a harmless duplicate. If the
                 confirmed write fails, take the optimistic inquiry back out so
                 no ghost is left on the board — and sweep once more later, in
                 case the store's slow echo lands AFTER the removal effect's
                 soft-delete retries gave up (review-flagged; real on 4G). */
              try {
                await persistInquiryNow(deal as unknown as Parameters<typeof persistInquiryNow>[0]);
              } catch (e) {
                store.deleteDeal(deal.id);
                setTimeout(() => {
                  softDeleteInquiryLate(deal.id).catch(() => {});
                }, 20_000);
                throw e;
              }
              /* Ticket + candidate ids mint ONCE, here — every retry re-runs
                 the SAME idempotent upserts (ticket updates by its legacy id,
                 candidate dedups on its source ref), so a lost response can
                 never fork duplicate rows on the next tap. */
              made = {
                inquiryId: deal.id,
                ticket: newTicket(deal.id, 1, "single", "diamond_nat", view.specLine, "stone"),
                cand: buildRelayCandidate(view.specLine, view.sourceRef),
              };
              relayPrepByProposal.set(proposalId, made);
            }
            await pushTicketUpsert(made.inquiryId, made.ticket, 0);
            await pushCandidateUpsert(made.inquiryId, made.ticket.id, made.cand);
            candidateLegacyId = made.cand.id;
            createdHere = { inquiryId: made.inquiryId, ticketId: made.ticket.id };
          }
          if (!alreadyBound && candidateLegacyId) {
            const bind = await bindRelayCandidate({ proposalId, candidateId: candidateLegacyId });
            if (!bind.ok) {
              /* Bind failed after the prep rows were minted — take the draft
                 inquiry (and its ticket + candidate) back off the board so no
                 orphan is left with no undo, same "no ghost" rule as the
                 persist-failure path above. Drop the memo so the next tap
                 starts clean. Bind is atomic, so nothing is bound to unwind. */
              if (createdHere) store.deleteDeal(createdHere.inquiryId);
              relayPrepByProposal.delete(proposalId);
              toast.show(`Couldn't set up the relay — ${bind.reason ?? "try again"}.`, "error");
              setTradeBusyId(null);
              return;
            }
            /* Chain complete — the bind is the durable truth. AWAIT the
               refetch so the LOCAL row carries the bound candidate before the
               dialog opens: a cancel + re-approve then short-circuits on
               row.candidateId and reuses this chain instead of minting a
               duplicate draft inquiry (live design gap — cancel is contract-
               blessed, approve must loop, never fork). Then the memo goes:
               keeping it would re-target a dead inquiry after a board delete
               (the FKs SET NULL heals the proposal; the memo wouldn't know). */
            await refetchTradeProposals().catch(() => {});
            relayPrepByProposal.delete(proposalId);
            /* The take-back (undo standard, GREEN tier): approving prepared a
               draft inquiry + ticket + candidate. Undo must UNBIND FIRST —
               all three proposal links cascade on delete, so deleting the
               created rows while still bound silently destroys the suggestion
               itself (live-proven today). Then the pieces go in child-first
               order and the card returns to its untouched state. */
            if (createdHere) {
              const undoOf = createdHere;
              pushUndo({
                id: `trade-relay-prep-${proposalId}`,
                label: "prepared relay inquiry",
                /* Reverses server writes that can fail — reports its own
                   outcome; the header's blanket "Undone" must not speak. */
                suppressToast: true,
                undo: async () => {
                  const un = await unbindRelayCandidate({ proposalId });
                  if (!un.ok) {
                    toast.show("Couldn't take the relay prep back — the suggestion is still set up.", "error");
                    return;
                  }
                  try {
                    await pushTicketDelete(undoOf.inquiryId, undoOf.ticketId);
                  } catch (delErr) {
                    /* "Already gone" is expected and fine. Don't silently
                       swallow a REAL failure: the proposal is already unbound
                       and the FKs are now ON DELETE SET NULL, so the board
                       still clears and any lingering line is harmless — but log
                       it rather than hide it (the swallow was review-flagged). */
                    const gone = /not found|P0002|no rows/i.test(
                      delErr instanceof Error ? delErr.message : String(delErr),
                    );
                    if (!gone) console.error("[relayUndo] ticket delete failed (harmless, already unbound)", delErr);
                  }
                  store.deleteDeal(undoOf.inquiryId);
                  refetchTradeProposals();
                  toast.show("Relay prep taken back — the suggestion is untouched.", "success");
                },
              });
            }
          }
        } catch (e) {
          console.error("[relayApprove] prep failed", e);
          /* An inquiry-gone failure means the memoised pieces point at a
             deleted draft — drop them so the next tap starts clean instead of
             error-toasting forever against a dead id (review-flagged). Other
             failures KEEP the memo: reuse-not-remint is the orphan guard. */
          const gone = /not found|P0002/i.test(e instanceof Error ? e.message : String(e));
          if (gone) relayPrepByProposal.delete(proposalId);
          toast.show("Couldn't prepare the relay — try again.", "error");
          setTradeBusyId(null);
          return;
        }
        setTradeBusyId(null);
      }

      /* Resolve the forward through the relay's OWN prefill util — same entity +
         credential + filename gates the dialog applies, so a card that can't
         complete says why instead of opening a broken dialog. */
      const availableLines = allConnections
        .filter((c) => store.canUseLine(c))
        .map((c) => ({
          id: c.id,
          catalogId: c.catalogId,
          status: c.status,
          entityId: c.entityId ?? null,
          label: c.label,
        }));
      const prefill = buildForwardPrefill({
        source: {
          conversationId: conversation.id,
          primaryEntity: conversation.primaryEntity,
          connectionId: conversation.connectionId ?? null,
          channel: (conversation.primaryChannel === "email" ? "email" : "whatsapp") as PrefillChannel,
        },
        recipient,
        attachments: media,
        note: view.draftText ?? "",
        availableLines,
        legalEntityOf,
      });
      if (!prefill.ok) {
        toast.show(prefill.message, "warn");
        return;
      }
      setRelayForward({
        proposalId,
        stage: view.stage,
        recipient,
        note: prefill.note,
        preselectPaths: prefill.preselectPaths,
        sourceChannel: prefill.channel,
        attachments: dialogAttachments,
      });
    },
  };

  /* ─── Proactive auto-draft (per brief §4.5) ───
     When a conversation is opened AND the worker has written a fresh
     voice-clone draft to `Conversation.data.aiDraft` for the latest
     inbound, pin it as `source: "auto"` above the composer. Operator
     can Accept (approve gate → send via createConvMessage), Edit
     (opens the ReplyBox pre-filled), or Dismiss. No FE fabrication —
     when the worker hasn't drafted one, nothing is pinned. */
  useEffect(() => {
    if (!conversation) return;
    /* Never disturb a draft that's already showing — the auto-draft only ever
       surfaces a fresh worker-written slot, so there's nothing to "upgrade". */
    if (activeDraft) return;

    /* The whole freshness gate — stale-if-counterparty-not-last,
       tagged-inbound-no-longer-latest, wrong-voice (team-inbox persona
       mismatch), already-consumed — lives in the pure, unit-tested
       resolveAutoDraft (src/logic/desk). It returns UI-neutral draft facts +
       a chipId; we map the chipId to its canonical chip (emoji/label) here at
       the UI boundary. */
    const me = store.users.find((u) => u.id === store.currentUserId);
    const operatorName = me?.name?.split(" ")[0] ?? "Ben";
    const draft = resolveAutoDraft({
      conversation,
      latestClient: latestClientVisible(messages),
      operatorName,
      consumed: autoDraftConsumed,
    });
    if (!draft) return;

    const chip = CANONICAL_CHIPS.find((c) => c.id === draft.chipId);
    setActiveDraft({
      result: {
        body: draft.body,
        whyThisWording: draft.why,
        isDemo: draft.isDemo,
      },
      source: "auto",
      chipEmoji: chip?.emoji,
      chipLabel: chip?.label,
      consumedKey: draft.consumedKey,
    });
  }, [
    conversation,
    messages,
    store.users,
    store.currentUserId,
    autoDraftConsumed,
    activeDraft,
  ]);
  /* v3 copilot rail visibility. SSR-safe initial value = false (hidden)
     to avoid hydration mismatch; the effect below flips it to the
     stored-or-wide-viewport default after mount. */
  const [copilotOpen, setCopilotOpen] = useState(false);
  /* Below this width the open rail can't sit BESIDE the thread without
     crushing it, so it renders as a right-edge overlay instead of an
     inline squeeze (copilot-adaptive-panel decision 2). */
  const RAIL_FIT_WIDTH = 1180;
  const [railOverlay, setRailOverlay] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const stored = window.localStorage.getItem("sprks.inbox.copilotOpen");
    /* Default is now OPEN (decision 2) — a stored choice still wins in
       both directions; only the no-preference default flipped from
       ≥1440-only to always-open. */
    // eslint-disable-next-line react-hooks/set-state-in-effect -- SSR hydration guard + localStorage read
    if (stored === "1") setCopilotOpen(true);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- SSR hydration guard + localStorage read
    else if (stored === "0") setCopilotOpen(false);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- SSR hydration guard + no stored pref → open
    else setCopilotOpen(true);
    const applyFit = () => setRailOverlay(window.innerWidth < RAIL_FIT_WIDTH);
    applyFit();
    window.addEventListener("resize", applyFit);
    return () => window.removeEventListener("resize", applyFit);
  }, []);
  const toggleCopilot = () => {
    setCopilotOpen((p) => {
      const next = !p;
      if (typeof window !== "undefined") {
        window.localStorage.setItem("sprks.inbox.copilotOpen", next ? "1" : "0");
      }
      return next;
    });
  };
  /* Split-deal dialog open state (phase 8). Opens only when there's a
     `latestDealId` in context, because splitting requires a concrete
     source Deal. Button is disabled otherwise. */
  const [splitDialogOpen, setSplitDialogOpen] = useState(false);
  /* Create-ticket-from-message dialog (tickets brief phase 6).
     Holds the source message id so the dialog can extract spec from
     body + route the new deal back to the right conversation. */

  /* Reset mode when conversation changes */
  useEffect(() => {
    setReleaseTargetId(null);
    setContactDrawerOpen(false);
    setActionMenuOpen(false);
    setSplitDialogOpen(false);
    /* The filing drawer must NOT survive a thread switch — the list column
       stays clickable under it, so a stale drawer would file thread A's photo
       while the operator is looking at thread B (review finding, confirmed by
       both model families). */
    setFilingTargetId(null);
    /* Same rule for the trade-card surfaces: a relay forward dialog or want
       edit opened for thread A must not sit over thread B (the prep RPCs it
       fired keep running harmlessly — bound state is server-side and the card
       shows bound on return). The busy marker resets so B's cards are live. */
    setRelayForward(null);
    setWantEdit(null);
    setTradeBusyId(null);
  }, [conversationId]);

  /* Phase 3 — lazy abbreviation backfill.
     On first open of a conversation that has unabbreviated inbound
     messages, enqueue them into ai_pending. The worker drains the
     queue and writes ai_abbreviation + companions; realtime UPDATE
     fires and swaps the abbreviated row in the live feed. */
  /* Fire once per conversation, but only AFTER messages actually load.
     Messages hydrate asynchronously (store.loadConversationMessages), so the
     old [conversationId]-only effect ran while `messages` was still empty on
     first open → hasUnabbreviated was false → it silently queued nothing, and
     never re-ran because messages arriving didn't re-trigger it. Depending on
     `messages` lets it re-evaluate when the thread hydrates; the ref guard
     keeps it to a single request per conversation (the server also dedupes,
     so a stray extra call is harmless). */
  const backfillRequestedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!conversationId || conversationId.startsWith("demo-")) return;
    if (backfillRequestedRef.current.has(conversationId)) return;
    const hasUnabbreviated = messages.some(
      (m) => m.direction === "in" && !m.aiAbbreviation,
    );
    if (!hasUnabbreviated) return; // also the not-yet-loaded case (empty → false)
    backfillRequestedRef.current.add(conversationId);
    void requestAbbreviationBackfill(conversationId);
  }, [conversationId, messages]);

  /* Mark the thread read on open. Flips each inbound message's read flag
     (clears the list's blue unread dot + the header "N new" count) and zeroes
     unread_count in Supabase so it survives reload. Before this, nothing in the
     open/reply path ever marked a conversation read, so the unread signal stayed
     lit forever in server mode. Skips demo threads; only acts when there is
     actually unread inbound, and converges (re-runs no-op once all are read). */
  useEffect(() => {
    if (!conversationId || conversationId.startsWith("demo-")) return;
    const unread = messages.filter((m) => m.direction === "in" && !m.read);
    /* The DB's unread_count can be >0 even when every LOADED message reads as
       read (only the newest 100 load; read flags are per-message). The list's
       unread dot now reads conv.unreadCount, so opening must clear BOTH the
       message flags and the counter — locally (else the dot lingers until a
       refetch) and durably. */
    const unreadCount =
      (conversation as { unreadCount?: number } | undefined)?.unreadCount ?? 0;
    if (unread.length === 0 && unreadCount === 0) return;
    /* ONE state update for the whole batch (was one dispatch per message, each
       remapping the entire message array — a render storm on every open). */
    msgStore.markReadBatch(unread.map((m) => m.id));
    if (unreadCount > 0) {
      store.updateConversation(conversation?.id ?? conversationId, { unreadCount: 0 });
    }
    /* Persist by the conversation's real PK (uuid), not the local id — which
       is the legacy_id for worker-created rows (the common case). An update
       keyed on the legacy id matches 0 rows in Supabase (no error), so the
       unread_count never clears and the badge relights on reload. Resolve
       uuid the same way every other write-through in the store does. */
    const uuid = (conversation as { uuid?: string } | undefined)?.uuid ?? conversationId;
    void store
      .markConversationReadInSupabase(uuid)
      .catch((e) => console.warn("[ConversationPanel] markConversationRead failed", e));
  }, [conversationId, messages]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!conversation) {
    return (
      <div className="flex-1 flex items-center justify-center text-[12px] text-gray-400">
        No conversation selected
      </div>
    );
  }

  /* Contact identity is UUID-first: a thread linked to a uuid-only contact
     has no numeric contactId, so the old `id === contactId` find resolved to
     nothing and the header showed the email instead of the name. */
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const contact = resolveConversationContact(store.contacts, conversation) as any;
  /* The client's language — manual override on the contact > latest
     confident inbound > majority > en (multilingual-inbox INV-2). One
     memo so the send path, the release captions and the trust chip all
     agree. Replaces the retired name-guess heuristic. */
  const clientLangInfo = useMemo(
    () => resolveClientLanguageInfo(contact, messages),
    [contact, messages],
  );
  /* Single source of truth for the conversation's display name. Mirrors
     the inbox list row's fallback chain (InboxV2.tsx ~L1620) so list +
     header + rail never disagree when a contact isn't linked yet. */
  /* A GROUP's subject is exact — it must NOT go through the contact-import
     sanitizer, which strips flag emoji and the VIP marker (those are junk in an
     imported PERSON's name, but real characters in a group somebody named
     "🇳🇱 NL trade"). Without this the header quietly disagreed with the list and
     the copilot rail, which show the subject verbatim. */
  const rawDisplayName = selectConversationDisplayName(conversation, contact);
  /* Code-point safe: the old positional slice split a surrogate pair, so a group
     genuinely named "🇳🇱 NL trade" rendered half an emoji in the header. */
  const headerInitials = groupInitials(
    isGroupConversation(conversation)
      ? rawDisplayName
      : cleanImportedDisplayName(rawDisplayName),
  );
  const displayName = isGroupConversation(conversation)
    ? rawDisplayName
    : cleanImportedDisplayName(rawDisplayName);
  const primarySeller = store.users.find(
    (u) => u.id === conversation.primarySellerUserId,
  );
  /* Team-inbox v1 — who is actively working this thread (distinct
     from the seller line above). brief team-inbox.md. */
  const assignee = store.users.find(
    (u) => u.id === conversation.assignedToUserId,
  );
  const meUser = store.users.find((u) => u.id === store.currentUserId);

  /* Call-back target (Lane B) — a VOICE thread can be called back. Resolve the
     line + number from the thread's most recent REAL inbound call (its recorded
     ext/e164/lineLabel/fromNumber): calling back a SampleTradingCo thread shows the
     SampleTradingCo number (brief §6). Unresolvable line/number → CallBackButton
     shows disabled with the exact reason (INV-6/EDGE-2). Only voice threads
     qualify — WhatsApp calls out are technically impossible (locked). */
  const callBackTarget = useMemo(() => {
    if (conversation.primaryChannel !== "voice") return null;
    const convUuid = (conversation as { uuid?: string }).uuid;
    const callP = mostRecentInboundCall(messages);
    const line = resolveCallbackLine(callP);
    const toNumber =
      callbackNumberFor(callP) ??
      (conversation.unlinkedSender?.handle as string | undefined) ??
      (contact?.phone as string | undefined) ??
      null;
    return {
      toNumber,
      conversationUuid: convUuid,
      line,
      contactName: (contact?.name as string | undefined) ?? undefined,
      sender: {
        id: store.currentUserId,
        name: meUser?.name ?? null,
        handle: (meUser?.email as string | undefined) ?? null,
      },
    };
  }, [conversation, messages, contact, meUser, store.currentUserId]);

  /* Entity-scoped assignee list — only teammates who work THIS
     conversation's business are offered. Brand tags (aa/aj/hd) resolve
     to their host legal entity via acctEntity, so an Antwerp Ateliers
     thread offers SampleJewelryCo people. Ben (all entities) always
     qualifies. brief team-roster-assign 2026-06-08. Shares the ONE roster
     rule (usersForLegalEntity) with the Inbox owner filter — includes the
     current user (assign-to-self is a real move here). */
  const assignEntity =
    ENTITY_META[conversation.primaryEntity]?.acctEntity ??
    conversation.primaryEntity;
  const assignableUsers = usersForLegalEntity(store.users, assignEntity);

  /* Suggested owner (learned-routing v1, brief ai-assignment-routing.md).
     Reads WHO HAS BEEN ANSWERING this thread from the replies' authorship
     (signed author / in-app author / WhatsApp line / sign-off) and offers
     them as a one-tap suggestion. Suggest-first: shown ONLY while the
     thread is unassigned; a manual choice always wins. Scoped to
     `assignableUsers` (entity-eligible roster) — never suggest someone the
     manual Assign menu wouldn't offer, even if they authored a reply while
     covering a thread outside their business. */
  const ownerSuggestion = assignee
    ? null
    : suggestConversationOwner(messages, assignableUsers);
  const suggestedOwner = ownerSuggestion
    ? assignableUsers.find((u) => u.id === ownerSuggestion.userId)
    : undefined;

  /* Second-as-cover suggestion (brief second-cover-routing.md). The contact's
     designated Second steps in ONLY when the Lead can't — so surface a one-click
     "Cover: <Second>" when the client's Lead (owners[0]) is off NOW per the
     shared Hol-Abs feed, OR the thread is unowned (unassigned).
     Guards (Codex spar): never route to a Second who is themselves off now, nor
     to someone already on the thread, nor over a PRESENT assignee who's clearly
     handling it. Scoped to `assignableUsers` like the owner suggestion, so we
     never offer someone the manual Assign menu wouldn't. Naming/assign only —
     no standing access is granted here (a later slice). */
  const contactSecondId =
    contact && typeof contact.secondUserId === "string" ? contact.secondUserId : undefined;
  const secondUser = contactSecondId
    ? assignableUsers.find((u) => u.id === contactSecondId)
    : undefined;
  const contactLeadId =
    contact && Array.isArray(contact.owners) ? (contact.owners[0] as string | undefined) : undefined;
  const leadUser = contactLeadId
    ? store.users.find((u) => u.id === contactLeadId)
    : undefined;
  const leadOffNow = contactLeadId ? isOperatorOffNow(contactLeadId) : false;
  const assigneePresent = assignee ? !isOperatorOffNow(assignee.id) : false;
  const coverCandidate =
    !!secondUser &&
    !isOperatorOffNow(secondUser.id) &&
    secondUser.id !== assignee?.id &&
    !assigneePresent;
  const showCoverForLeadOff = coverCandidate && leadOffNow;
  /* Surface the designated Second on EVERY unowned thread (brief: "the thread is
     unowned"), even when a learned "who's-been-answering" suggestion also exists
     — the two are different signals and both stay useful. The learned chip below
     only de-dups when it points at the SAME person as the cover. */
  const showCoverForUnowned = coverCandidate && !assignee;
  const showCover = showCoverForLeadOff || showCoverForUnowned;

  /* Team-inbox v1 merge (brief team-inbox.md, locked 2026-05-18).
     Threads folded INTO this one — their messages join this stream;
     candidates = other live threads for the SAME contact. Logical
     merge, fully reversible (Unmerge clears the pointer). */
  const mergedSourceIds = store.getMergedSourceIds(conversationId);
  const mergedSources = store.conversations.filter((c) =>
    mergedSourceIds.includes(c.id),
  );
  /* Folded-in sub-threads must hydrate their messages too — the host's lazy
     loader only fetches the SELECTED thread, so on a fresh session a combined
     thread rendered WITHOUT its merged-in messages (they only existed in
     memory for whoever clicked Combine; 2026-07-08, found verifying the
     twin-collapse fix). Fire-and-forget per source; loadConversationMessages
     already skips threads whose messages are current. */
  const mergedSourceKey = mergedSourceIds.join("|");
  useEffect(() => {
    if (!mergedSourceKey) return;
    for (const id of mergedSourceKey.split("|"))
      void store.loadConversationMessages(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, mergedSourceKey]);
  /* D1 + D2 (brief inbox-conversation-grouping.md, 2026-06-08): only offer
     REAL same-person, same-entity duplicates.
     Contact identity prefers the real Supabase uuid (`contactUuid`) and falls
     back to the legacy numeric id (`contactId`) for seed data. This matters:
     newer contacts are uuid-only (no legacy_id — 4 of 10 in dev), so matching
     on the numeric id alone silently missed EVERY link to such a contact (the
     thread reads linked but groups with nothing). An UNLINKED thread has
     neither id → key is null → it must offer NOTHING (never match another
     no-id thread, the old undefined===undefined bug). Never cross entities. */
  const contactKeyOf = (c: {
    contactUuid?: string;
    contactId?: number;
  }): string | null =>
    c.contactUuid ?? (c.contactId != null ? `n:${c.contactId}` : null);
  const myContactKey = contactKeyOf(conversation);
  const mergeCandidates =
    myContactKey == null
      ? []
      : store.conversations.filter(
          (c) =>
            c.id !== conversationId &&
            contactKeyOf(c) === myContactKey &&
            c.primaryEntity === conversation.primaryEntity &&
            !c.mergedIntoId &&
            c.state !== "archived",
        );
  /* Manual merge targets — ANY other live thread in the SAME entity that
     isn't already an auto-detected candidate. Lets the operator fold a
     thread in by hand (e.g. two Sherly threads where one is still unlinked)
     without first linking it to a contact. Entity stays a hard wall — never
     merge across legal books. Searchable by name / handle / id; capped so
     the menu stays tight. Merge only sets a reversible pointer, so a
     mistaken pick is one Unmerge click away. */
  const candidateIds = new Set(mergeCandidates.map((c) => c.id));
  const manualMergeQuery = mergeSearch.trim().toLowerCase();
  const manualMergeTargets = store.conversations
    .filter(
      (c) =>
        c.id !== conversationId &&
        !candidateIds.has(c.id) &&
        c.primaryEntity === conversation.primaryEntity &&
        !c.mergedIntoId &&
        c.state !== "archived" &&
        !mergedSourceIds.includes(c.id) &&
        /* Never offer the thread THIS one is already folded into — picking it
           would point the two at each other (a merge loop). The store guards
           this too, but not offering it is the cleaner UX. */
        conversation.mergedIntoId !== c.id,
    )
    .map((c) => {
      const cContact = resolveConversationContact(store.contacts, c);
      /* A GROUP's subject is exact — the import sanitizer strips flag emoji
         and the VIP marker, which are junk in a person's imported name but
         real characters in a group subject. Same rule as the header above. */
      const cRawName = selectConversationDisplayName(c, cContact);
      const cName = isGroupConversation(c) ? cRawName : cleanImportedDisplayName(cRawName);
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const cHandle = (c as any).unlinkedSender?.handle as string | undefined;
      return { conv: c, name: cName, handle: cHandle ?? "" };
    })
    .filter((t) =>
      manualMergeQuery.length === 0
        ? false /* require a search term — the full thread list would be huge */
        : `${t.name} ${t.handle} ${formatPhoneDisplay(t.handle)} ${t.conv.id}`
            .toLowerCase()
            .includes(manualMergeQuery),
    )
    .slice(0, 8);
  /* Combined stream = this thread's messages + every merged-in
     source's, ordered by time, with same-send twin copies collapsed
     (collapseEchoTwins — the local bubble + its cross-thread worker echo).
     `messages` (own only) still drives deal-context detection below so
     merge doesn't reshuffle that. */
  const streamMessages =
    mergedSourceIds.length === 0
      ? messages
      : collapseEchoTwins(
          [
            ...messages,
            ...mergedSourceIds.flatMap((id) =>
              msgStore.getConversationMessages(id),
            ),
          ]
            .slice()
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        );

  /* Most recent CLIENT-VISIBLE inbound — drives deal attachment. A
     team-internal inbound-shaped row (direction "in", visibility "team")
     must not pick the deal; that was a latent wrong-deal bug. */
  const latestInbound = latestClientVisibleInbound(messages);
  const latestDealId = dealId ?? latestInbound?.dealId;
  const deal = latestDealId ? store.getDeal(latestDealId) : undefined;

  /* Grounded facts for the composer's "They asked" strip — REAL stock
     matches (entity-walled, AVL-only via matchStones) + the linked
     inquiry's stated value. Pure derivation; no fact ⇒ no entry ⇒ the
     strip shows nothing extra (honest empty). */
  const askFactsByKey = useMemo(() => {
    const le = legalEntityOf(conversation?.primaryEntity);
    const entity = le === "oj" || le === "gd" ? le : "br";
    return deriveAskFacts({
      asks: outstandingAsks,
      messages,
      stones: stonesData,
      entity,
      linkedInquiry: deal ? { id: deal.id, value: deal.value } : null,
    });
  }, [outstandingAsks, messages, conversation?.primaryEntity, deal]);

  /* Prepared-suggestion count for the Copilot toggle badge — the SAME
     pure derivation the rail runs (same inputs, same acted-key
     discipline), so the doorbell matches the cards behind it. (The two
     memos sample Date.now() at slightly different moments, so in the few
     seconds either side of a CHASE crossing its 3-day edge the count can
     differ by one until the next render — a doorbell, not an audited
     ledger.) deriveProposals reads Date.now() (chase = quiet > 3d), so
     the badge is gated behind a mount flag: the header renders in the
     SSR first paint (unlike the rail, which mounts only after the
     client-side toggle), and a server/client Date.now() split right at
     the 3-day edge would flip the count and warn on hydrate. Zero until
     mounted → server and first client render agree. */
  const [copilotBadgeReady, setCopilotBadgeReady] = useState(false);
  useEffect(() => setCopilotBadgeReady(true), []);
  const proposalCountRaw = useMemo(
    () =>
      deriveProposals({
        conversation: conversation as unknown as Parameters<
          typeof deriveProposals
        >[0]["conversation"],
        asks: outstandingAsks,
        inquiry: deal
          ? { id: deal.id, title: deal.title, stage: deal.stage }
          : null,
        now: Date.now(),
        actedKeys: actedKeysOf(
          (conversation as { aiProposalActions?: unknown })?.aiProposalActions,
        ),
      }).length,
    [conversation, outstandingAsks, deal],
  );
  const proposalCount = copilotBadgeReady ? proposalCountRaw : 0;

  /* Relationship profile — lifted to component scope so the header can
     use the anchor inline (no more orphaned gray banner below). */
  /* Deals carry only the legacy numeric contactId (no uuid), so a uuid-only
     contact matches by NAME (contact now resolves uuid-first, so its name is
     present). Guard the numeric clause: an unlinked / uuid-only thread has
     contactId undefined, and undefined === undefined would wrongly match every
     deal that also lacks a contactId. */
  const contactDeals = store.deals.filter(
    (d) =>
      (conversation.contactId != null && d.contactId === conversation.contactId) ||
      (contact?.name != null && d.contactName === contact.name),
  );
  const profile = buildContactProfile(conversation, contactDeals);
  const showAnchor = profile.years > 0 || profile.dealCount > 0;

  /* WhatsApp 24h window */
  const waWindowOpen = (() => {
    if (!conversation.whatsappWindowExpiresAt) return true;
    return new Date(conversation.whatsappWindowExpiresAt).getTime() > Date.now();
  })();
  /* Is this conversation's WhatsApp number an official WhatsApp
     Business connection? Drives whether the 24h window is a hard
     block (official — Meta-enforced) or advisory (linked phone).
     Prefer THIS thread's actual line: conversations now carry the
     connection they arrived on (credential_id), so read that line's
     transport directly — a linked-phone thread never inherits an
     official sibling's hard block, and vice-versa. Only fall back to
     the entity-wide rule for unstamped legacy threads (no connectionId).
     Brand tags (aa/aj/hd) book at their host legal entity, so resolve
     via acctEntity before matching connections. */
  const waLegalEntity =
    ENTITY_META[conversation.primaryEntity]?.acctEntity ??
    conversation.primaryEntity;
  const threadLine = conversation.connectionId
    ? allConnections.find((c) => c.id === conversation.connectionId)
    : undefined;
  const whatsappOfficial =
    threadLine && threadLine.catalogId === "whatsapp"
      ? getWaTransport(threadLine) === "official"
      : whatsappTransportForEntity(waLegalEntity, allConnections) === "official";

  /* Counterparty collision — joins on the COMPANY (not the person), so
     anyone on our team live with anyone @ KGK counts as the same hit.
     Tone driven by entity match: same-entity = amber "coordinate"
     (real merge / pricing-alignment opportunity); cross-entity = grey
     "FYI" (separate commercial logic per entity). Surfaces in two
     spots: header banner (awareness on convo open) + composer ribbon
     (at-action signal at type time). */
  /* companyId-first: read it off the (uuid-first) resolved contact so a
     uuid-only contact still triggers collision detection; fall back to the
     numeric-id lookup for seed contacts whose record lacks companyId. */
  const collisionCompanyId =
    (contact?.companyId as string | undefined) ??
    getCompanyIdFor(conversation.contactId);
  const collisions = useCollisions({
    companyId: collisionCompanyId,
    myEntity: deal?.entity ?? conversation.primaryEntity,
    myContactId: conversation.contactId,
    excludeKey: deal ? { source: "deal", id: deal.id } : undefined,
  });
  const [collisionDismissedIds, setCollisionDismissedIds] = useState<Set<string>>(() => new Set());
  const collisionDismissed = collisionDismissedIds.has(conversation.id);
  const dismissCollision = () => {
    setCollisionDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(conversation.id);
      return next;
    });
  };
  /* No Ping/coordinate CTA: the old handler only toasted "coordination flow
     coming soon" — a visible button that did nothing real (2026-07-02 audit).
     The banner stays informational (who else is live + Jump) until an actual
     notification path exists to wire. */
  const showCollision = collisions.items.length > 0 && !collisionDismissed;

  /* D2 (brief inbox-conversation-grouping.md) — combine suggestion.
     When this (linked) person has other live same-entity threads
     (`mergeCandidates`, already same-contact + same-entity guarded by D1),
     gently offer to fold them into this one. Suggest+confirm, never silent —
     nothing disappears unless the operator clicks Combine; fully reversible
     via Unmerge. Dismiss is per-conversation, in-memory (resets on remount),
     mirroring the collision banner. This is the chosen realisation of
     "group a person's threads" — it sidesteps the paginated-list problem
     because it acts on the open thread, not the list rows. */
  const [combineDismissedIds, setCombineDismissedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const showCombine =
    mergeCandidates.length > 0 && !combineDismissedIds.has(conversation.id);
  const dismissCombine = () => {
    setCombineDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(conversation.id);
      return next;
    });
  };
  const handleCombineThreads = async () => {
    const n = mergeCandidates.length;
    if (n === 0) return;
    const merged = (
      await Promise.all(
        mergeCandidates.map((c) =>
          store.mergeConversation(c.id, conversationId),
        ),
      )
    ).filter(Boolean).length;
    if (merged === n) {
      toast.show(
        `Combined ${n} thread${n === 1 ? "" : "s"} into one — Unmerge any from the Merge menu`,
        "success",
      );
    } else if (merged > 0) {
      toast.show(`Combined ${merged} of ${n} — the rest didn't save, try again`, "warn");
    } else {
      toast.show("Couldn't combine — try again", "warn");
    }
  };
  /* Ben 2026-07-08 → 07-11: clicking Combine blind was scary — "how do I know
     what I'm combining?" The confirm shows every thread's identity (channel +
     number/address), how many messages it holds and over what span, and lets
     you EXPAND any thread into a scrollable transcript of its real messages
     (Ben 07-11: "see more messages, not just first and last") before folding.
     Reversible via Merge → Unmerge. Rendered by CombineThreadsPreview so the
     rows can hold their own expand state + hydrate candidate messages. */
  const confirmCombineThreads = () => {
    const n = mergeCandidates.length;
    if (n === 0) return;
    confirmDialog({
      title: `Combine ${displayName}'s conversations into one?`,
      body: (
        <CombineThreadsPreview
          keep={conversation}
          folds={mergeCandidates}
          displayName={displayName}
        />
      ),
      confirmLabel: "Combine into one thread",
      size: "wide",
      onConfirm: () => {
        void handleCombineThreads();
      },
    });
  };

  /* ── Handlers ── */
  /* Outbound client send. Phase 11 layers the Tier-1 translator on top:
     when `releaseTrust.autoTranslate === true` AND the detected sender
     language differs from the client's preferred language, the body is
     auto-rewritten into the client's language, the original is parked
     in `bodyTranslations[senderLang]`, and `recallableUntil` opens a
     10-second window during which ClientBubble shows an Undo button.
     If any of those guards is false we fall through to a plain send so
     the default Tier-2 behaviour is unchanged. */
  /* Apply the ball-in-court state picked in the ReplyBox picker. For
     wait_* the conversation moves into the Waiting bucket with a
     return timestamp N days out at 09:00; `none` leaves state alone.
     Called after the outbound message is created so the state change
     reflects a real reply having just landed. 2026-04-22. */
  const handleSendClient = (opts: {
    body: string;
    channel: Message["channel"];
    sellerLineId: string;
    attachments?: Attachment[];
    nextStep: ReplyNextStep;
    /** Send later (ISO). Set → the draft is planned + parked on the send
        queue for that moment instead of the countdown; the Scheduled strip
        above the composer is its take-back surface until it goes. */
    sendAt?: string;
  }): boolean | Promise<boolean> => {
    /* Pre-flight handle check. DeskStore's diff effect silently drops
       the enqueue if the contact has no email/phone/whatsapp for the
       chosen channel — without this guard the UI would show a green
       sent bubble for a message the worker never receives. Return false so
       the composer keeps the text instead of clearing it. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c = contact as any;
    /* Unlinked sender: no contact record yet, but the inbound address / wa
       number rides on the conversation — reply to that so a missing contact
       card doesn't block answering the same thread. */
    const unlinked = resolveUnlinkedSendHandle(
      conversation as unknown as UnlinkedSendConversation,
      opts.channel,
    );
    const handle =
      opts.channel === "email"
        ? c?.email ?? unlinked
        : opts.channel === "whatsapp"
          ? c?.whatsapp ?? c?.phone ?? unlinked
          : "stub"; // in_person / voice / system / ai / web_chat / instagram don't need a stored handle
    if (!handle) {
      toast.show(
        `Can't send via ${channelWord(opts.channel)}: ${c?.name ?? "this contact"} has no ${
          opts.channel === "email" ? "email address" : "phone number"
        } on file. Add it from the Contact tab.`,
        "warn",
      );
      return false;
    }

    /* Auto-translate decision is computed here (enqueue time), where the
       contact + language helpers live, and frozen into the queued send. The
       PendingSend provider only stamps fire-time timestamps when it actually
       fires — so the held send is tied to THIS conversation and survives the
       operator switching threads while it counts down. */
    const trust = conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST;
    const clientLang = clientLangInfo.lang as TranslatorLang;
    const senderLang = detectSenderLanguage(opts.body);
    const shouldTranslate =
      trust.autoTranslate &&
      senderLang !== null &&
      senderLang !== clientLang &&
      isTranslatable(senderLang) &&
      isTranslatable(clientLang);

    const baseDraft = {
      conversationId,
      dealId: latestDealId,
      /* Pin the answer to the specific message the operator picked (if any).
         Renders the quoted snippet on the sent bubble + is what the worker
         will map to the email In-Reply-To header / WhatsApp quoted-context
         id so the quote travels to the client's side too. */
      inReplyToMessageId: replyingTo?.id,
      direction: "out" as const,
      visibility: "client" as const,
      channel: opts.channel,
      sellerLineId: opts.sellerLineId,
      fromUserId: store.currentUserId,
      attachments: opts.attachments,
    };

    /* The queued draft ALWAYS carries the typed original (stamped with its
       detected language for teammates' viewer-set display). When auto-
       translate applies, the REAL translation resolves during the countdown
       and PendingSend's commit swaps it in atomically — after the outgoing
       text + read-back have been shown on the hold (INV-7). The old inline
       dictionary stub is gone. */
    const draft = {
      ...baseDraft,
      body: opts.body,
      ...(senderLang ? { bodyLanguage: senderLang } : {}),
    };

    /* ─── Send later ─── same preflight + translate as an immediate send,
       then the store plans it and parks it on the send queue for the chosen
       moment. No visible message is created until it truly goes (previews /
       answered-counters stay honest); the Scheduled strip above the composer
       carries Send now / Change time / Cancel until then. Async so the
       composer only clears on a confirmed ok. */
    if (opts.sendAt) {
      const sendAt = opts.sendAt;
      return store
        .scheduleClientSend({
          conversationId,
          draft,
          sendAt,
          nextStep: opts.nextStep,
          toName: displayName,
        })
        .then((res) => {
          if (!res.ok) {
            toast.show(res.error ?? "Couldn't schedule the send.", "warn");
            return false;
          }
          toast.show(
            shouldTranslate
              ? `Scheduled — ${sendTimeLabel(sendAt)}. Goes exactly as typed (auto-translate applies to live sends).`
              : `Scheduled — ${sendTimeLabel(sendAt)}. Change or cancel it below until it sends.`,
            "info",
          );
          setReplyingTo(null);
          return true;
        });
    }

    const sendDelayMs = getSendDelayMs();
    /* Auto-translate hold: token guards a stale resolve (Undo + requeue);
       the deadline gives the translation the whole countdown plus 8s of
       grace before commit falls back to the original as typed. */
    const translationToken =
      shouldTranslate && senderLang
        ? `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        : null;
    pendingSend.queueClientSend({
      conversationId,
      toName: displayName,
      channel: opts.channel,
      draft,
      /* Translator path keeps its 10s recall, measured from the real fire. */
      recallOffsetMs: shouldTranslate ? 10_000 : undefined,
      nextStep: opts.nextStep,
      display: {
        body: opts.body,
        attachments: opts.attachments ?? [],
        nextStep: opts.nextStep,
      },
      durationMs: sendDelayMs,
      ...(translationToken && senderLang
        ? {
            translation: {
              token: translationToken,
              status: "pending" as const,
              targetLang: clientLang,
              sourceLang: senderLang,
              deadlineMs: Date.now() + sendDelayMs + 8_000,
            },
          }
        : {}),
    });
    if (translationToken && senderLang) {
      requestOutboundTranslation({
        text: opts.body,
        targetLang: clientLang,
        sourceLangHint: senderLang,
        wantBackTranslation: true,
      }).then((r) =>
        pendingSend.resolveTranslation(
          conversationId,
          translationToken,
          r.ok
            ? { ok: true, body: r.text, backTranslation: r.backTranslation }
            : { ok: false, reason: r.reason },
        ),
      );
    }
    /* Reply sent — drop the quote target so the next message starts fresh. */
    setReplyingTo(null);
    return true;
  };

  const handleSendInternal = (opts: {
    body: string;
    attachments?: Attachment[];
    nextStep?: ReplyNextStep;
    addressedToUserId?: string;
    inReplyToMessageId?: string;
  }) => {
    /* Team notes never advance the ball-in-court state; `nextStep`
       is forced to `none` by the ReplyBox but we also guard here. */
    store.createConvMessage({
      conversationId,
      dealId: latestDealId,
      direction: "internal",
      visibility: "team",
      channel: "system",
      fromUserId: store.currentUserId,
      body: opts.body,
      attachments: opts.attachments,
      addressedToUserId: opts.addressedToUserId,
      inReplyToMessageId: opts.inReplyToMessageId,
      createdAt: new Date().toISOString(),
    });
    const addressee = opts.addressedToUserId
      ? store.users.find((u) => u.id === opts.addressedToUserId)
      : undefined;
    toast.show(
      addressee ? `Team note posted · for ${addressee.name}` : "Team note posted",
      "success",
    );
    /* Drop the anchor (the client line being commented on) so the next
       note starts fresh. */
    setReplyingTo(null);
  };

  /* "Comment on this" on a client message — start an internal team note
     anchored to that message. Switches the composer to team mode and pins
     the client line as the note's `re:` reference. Distinct from "Reply",
     which answers the client directly. */
  const handleCommentInternal = (message: Message) => {
    setReplyingTo(message);
    /* Classic layout's editable ReplyBox only exists in "long" mode — reveal
       it first, then defer the ref call until it has mounted (mirrors
       handleEditDraft). Without this, Comment from short mode (or from the
       full-screen viewer over a short composer) hits a null ref and the
       anchor never surfaces. No-op in unified (its ReplyBox is always live). */
    if (composerLayout === "classic") setComposerMode("long");
    setTimeout(() => replyBoxRef.current?.startTeamComment(), 0);
  };

  /* Reply to the CLIENT, anchored to a specific message/picture. Flips the
     composer to client mode FIRST — otherwise a Reply fired while the
     composer is still in team mode (e.g. right after a Comment, or from the
     full-screen viewer) would submit as an internal note instead of a client
     reply. Reveals the long composer in Classic layout (the ReplyBox is
     unmounted in short mode), then defers the mode flip until it mounts. Used
     by every Reply entry point (per-bubble, album, and the attachment viewer). */
  const handleReplyToClient = (message: Message) => {
    setReplyingTo(message);
    if (composerLayout === "classic") setComposerMode("long");
    setTimeout(() => replyBoxRef.current?.startClientReply(), 0);
  };

  /* The client-ready version of a team note — internal shorthand cleaned
     into prose the client can actually receive. Shown on the FIRST click
     of the two-click release guard so the operator sees (and can edit)
     exactly what goes out before the second click sends it. Same drafter
     the ReleaseDialog uses, so the wording is identical either way. */
  const getReleaseDraft = (messageId: string): string => {
    const source = messages.find((m) => m.id === messageId);
    if (!source) return "";
    const author = source.fromUserId
      ? store.users.find((u) => u.id === source.fromUserId)
      : undefined;
    return draftReleaseCaption({
      sourceBody: source.body,
      signedByUserName: author?.name ?? "Team",
      entity: conversation.primaryEntity,
      language: clientLangInfo.lang,
    });
  };

  /* Release a team note to the client. Two entry shapes:
       • finalText present  → the two-click guard's SECOND click. The
         operator has already seen + edited the cleaned client text in the
         note bubble, so send it as-is. This is the default path and the
         whole point of the guard: raw internal shorthand never reaches the
         client verbatim — only the previewed/edited text does.
       • finalText absent    → the "More options" affordance. Open the full
         ReleaseDialog for per-attachment + send-line control. */
  const handleRelease = (messageId: string, finalText?: string) => {
    const source = messages.find((m) => m.id === messageId);
    if (!source) return;
    if (finalText != null) {
      /* SECOND click of the two-click guard. What goes out is the reviewed
         client text ONLY — never fall back to source.body (the raw internal
         note): an empty reviewed field must BLOCK the send, not leak internal
         shorthand to the client verbatim (the whole point of the guard). */
      const body = finalText.trim();
      if (!body) {
        toast.show(
          "Nothing to send — the client message is empty. Edit it in the bubble, or use More options.",
          "warn",
        );
        return;
      }
      /* Attachments: include all non-atelier-only attachments by default
         (mirrors the dialog's default selection). Atelier-only ones stay
         locked — the operator opens "More options" to include them. */
      const attachmentIds = store
        .getAttachmentsForMessage(source.id)
        .filter((a) => !a.atelierOnly)
        .map((a) => a.id);
      store.releaseMessage(source.id, {
        clientBody: body,
        clientLanguage: clientLangInfo.lang,
        clientChannel: conversation.primaryChannel,
        releasedByUserId: store.currentUserId,
        signedByUserId: source.fromUserId ?? store.currentUserId,
        connectionId: conversation.connectionId,
        attachmentIds,
      });
      toast.show("Released to client", "success");
      return;
    }
    setReleaseTargetId(messageId);
  };

  /* Voice channel Stage 3 — approving an inquiry_suggestion CREATES an Inquiry,
     it does NOT send anything to the client. This MUST be handled before the
     default draft-send path below, or the suggestion text would be delivered to
     the customer. Awaited createInquiry; mark handled only on success. */
  const approveInquirySuggestion = async (source: Message) => {
    const p = source.proposalPayload;
    if (!p || p.kind !== "inquiry_suggestion") return;
    const callMsg = messages.find((m) => m.id === p.sourceCallMessageId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cp = (callMsg?.eventPayload ?? {}) as Record<string, any>;
    const contactName =
      (typeof cp.contactName === "string" && cp.contactName) ||
      (typeof cp.fromNumber === "string" ? cp.fromNumber : "Unknown caller");
    const contactId =
      typeof callMsg?.fromContactId === "number"
        ? callMsg.fromContactId
        : typeof conversation.contactId === "number" && conversation.contactId > 0
          ? conversation.contactId
          : undefined;
    try {
      const createdFromCall = await store.createInquiry({
        title: p.title,
        entity: p.entity,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        type: p.dealType as any,
        stage: "intake",
        contactName,
        contactId,
        value: "",
        currency: p.entity === "br" ? "USD" : "EUR",
        owner: store.currentUserId,
        createdBy: store.currentUserId,
        channel: "voice",
        preview: p.title.slice(0, 140),
        unread: false,
        inboxThreadId: conversationId,
        createdFromMessageId: p.sourceCallMessageId,
        /* Whole-conversation provenance starts at the call message. */
        sourceMessageIds: p.sourceCallMessageId ? [p.sourceCallMessageId] : undefined,
      });
      store.updateConvMessage(source.id, { aiHandled: true });
      toast.show("Inquiry created from this call", "success");
      /* Reversible create — Undo (⌘Z) removes the inquiry this call spun up,
         un-retires the approve card (without that, undo leaves the inquiry
         gone AND the suggestion permanently dead — strictly worse than before
         the approve), and removes the v2 copy if the inquiry was opened in
         between. */
      pushUndo(
        createInquiryUndoEntry({
          createdId: createdFromCall.id,
          deleteNow: () => {
            store.deleteDeal(createdFromCall.id);
            store.updateConvMessage(source.id, { aiHandled: false });
            inquiryStoreV2?.deleteInquiryByDealId(createdFromCall.id);
          },
          onStale: (m) => toast.show(m, "warn"),
          onUndone: (m) => toast.show(m, "info"),
        }),
      );
    } catch (err) {
      toast.show(
        `Couldn't create the inquiry — ${err instanceof Error ? err.message : "try again"}`,
        "error",
      );
    }
  };

  const handleApproveAI = (messageId: string) => {
    const source = messages.find((m) => m.id === messageId);
    if (!source) return;
    /* Suggest-first inquiry from a call — create the Inquiry, never send a
       client message (voice channel Stage 3). */
    if (source.proposalKind === "inquiry_suggestion") {
      void approveInquirySuggestion(source);
      return;
    }
    /* Phase 12 — when the source message is a structured ProposalCard
       (status_update / translation with a `.draft` field), send that
       draft verbatim. Falls through to the old regex parse for legacy
       AI drafts that live as plain text with quoted segments. */
    const bodyToSend = extractDraftBody(source);
    const structuredLang =
      source.proposalPayload && "draftLang" in source.proposalPayload
        ? source.proposalPayload.draftLang
        : undefined;

    store.createConvMessage({
      conversationId,
      dealId: latestDealId ?? source.dealId,
      direction: "out",
      visibility: "client",
      channel: conversation.primaryChannel,
      sellerLineId: conversation.sellerLineId,
      fromUserId: store.currentUserId,
      fromAIAgent: source.fromAIAgent,
      body: bodyToSend,
      bodyLanguage: structuredLang,
      createdAt: new Date().toISOString(),
    });
    /* Mark the source AI message as handled */
    store.updateConvMessage(messageId, { aiHandled: true });
    toast.show("AI draft approved and sent", "success");
  };

  const handleEditAI = (messageId: string) => {
    const source = messages.find((m) => m.id === messageId);
    if (!source) return;
    /* Extract the draft body (same parse order as handleApproveAI): prefer
       the structured proposal draft, fall back to quoted segment, then
       whole body. Drop it into the reply box and mark the source handled
       so the draft card in the rail clears. 2026-04-20 next-inbox. */
    const draftText = extractDraftBody(source);
    replyBoxRef.current?.loadDraft(draftText);
    store.updateConvMessage(messageId, { aiHandled: true });
    toast.show("Draft opened in composer — edit then send", "info");
  };

  const handleRejectAI = (messageId: string) => {
    store.updateConvMessage(messageId, { aiHandled: true });
    toast.show("AI draft rejected", "info");
  };

  /* Resolve the source message for the ReleaseDialog */
  const releaseSource = releaseTargetId
    ? messages.find((m) => m.id === releaseTargetId) ?? null
    : null;

  /* Quick-action handlers — snooze, close, convert to PF */
  const handleSnooze = () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    store.snoozeConversation(conversationId, tomorrow.toISOString());
    toast.show("Moved to Waiting · chase tomorrow 09:00", "success");
    setActionMenuOpen(false);
  };

  const handleClose = () => {
    /* Lifecycle helper = durable write-through; the bare updateConversation
       was local-only and the close reverted on reload for worker rows. */
    const prev = store.setConversationLifecycle(conversationId, "closed");
    toast.show("Conversation closed", "success");
    setActionMenuOpen(false);
    /* Same undo the keyboard close (x/d) already had — closing from the menu
       was silently NOT undoable, an inconsistency the audit flagged. */
    pushUndo({
      id: `conv-close:${conversationId}`,
      label: "close conversation",
      undo: () =>
        store.setConversationLifecycle(
          conversationId,
          (prev?.prevState as "active" | "closed" | "snoozed" | "archived") ?? "active",
          { owes: prev?.prevOwes ?? null, snoozeUntil: prev?.prevSnoozeUntil ?? null },
        ),
    });
  };

  /* "No Inquiry linked · Create →" banner — fallback when AI didn't
     auto-extract an Inquiry from the inbound. Clicking opens the
     CreateInquiryDialog pre-filled with the newest inbound message
     so the seller reviews before committing. Default path is still
     AI auto-extract to New (the ✦ AI-suggested chip); this manual
     trigger only fires on the edge cases (voice note, walk-in, AI
     miss). */
  const [createInquirySrcId, setCreateInquirySrcId] = useState<string | null>(null);
  const handleCreateInquiryClick = () => {
    const lastInbound = latestClientVisibleInbound(messages);
    if (!lastInbound) {
      toast.show(
        "No inbound message to extract spec from — reply once or add a note first",
        "warn",
      );
      return;
    }
    setCreateInquirySrcId(lastInbound.id);
  };

  /* Meeting-intent detection — scans the newest inbound for scheduling
     language (heuristic until the worker's ai_extract carries it). When
     it fires, an honest "Looks like a meeting request — book it?" chip
     renders; clicking stashes a one-shot draft + jumps to Appointments
     which opens the create dialog pre-filled. */
  const meetingIntentLast = (() => {
    const lastInbound = latestClientVisibleInbound(messages);
    if (!lastInbound) return null;
    const intent = detectMeetingIntent(lastInbound.body);
    return intent.isMeeting ? { intent, msg: lastInbound } : null;
  })();

  const handleBookFromMessage = () => {
    if (!meetingIntentLast) return;
    setPendingAppointmentDraft({
      kind: meetingIntentLast.intent.suggestedKind,
      contactName: contact?.name ?? undefined,
      agenda: meetingIntentLast.msg.body.split("\n").slice(0, 2).join(" ").slice(0, 120),
      time: meetingIntentLast.intent.suggestedTime,
    });
    toast.show("Opening Appointments — pre-filled from this message", "info");
    onNavigate?.("appointments");
  };

  /* Tier-1 status_responder demo trigger (dev-only).
     No real inbound pipeline exists yet, so this kebab item fires a
     simulated client "any update?" message and lets the responder run
     end-to-end. If `releaseTrust.autoStatus === true` the reply auto-
     sends with a 10s recall banner; otherwise a status_update
     ProposalCard drops into the internal track for manual approval. */
  const handleSimulateStatusInquiry = () => {
    const trust = conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST;
    const { response } = store.simulateStatusInquiry(conversationId);
    setActionMenuOpen(false);
    if (!response) {
      toast.show(
        "Simulated inquiry sent · no linked deal, reply manually",
        "info",
      );
      return;
    }
    if (trust.autoStatus) {
      toast.show("Status auto-reply sent · undo in 10s", "success");
    } else {
      toast.show("Status draft ready for approval", "info");
    }
  };

  /* ═══ Header banner slot — one decision at a time (preview pick 2026-07-04) ═══
     The old header stacked every pending banner at once — up to six strips,
     and the loudest CTA asked to file a sender the AI was calling junk.
     Now a single slot renders the FIRST pending item in decision order:
     verdict (is this real?) → link sender (who is this?) → collision →
     combine-threads → meeting → create-Inquiry fallback. Resolving one
     advances to the next; nothing downstream (CRM filing, Inquiry work)
     is asked for before the keep-or-kill call. The Inquiry stage strip
     (deal linked) is persistent context, not a queued decision. */
  const convUnlinked = conversation as unknown as {
    unlinkedSender?: { name?: string; handle?: string; channel?: string };
    uuid?: string;
    contactUuid?: string;
    /* Rides onto the conversation via `...base` (row.data spread in
       rowToConversation). true once the operator marked the sender "Not a
       contact" (reconcile_park) — drop the link prompt so it stops asking. */
    reconcileParked?: boolean;
  };
  /* A WhatsApp GROUP conversation is ALWAYS unlinked by design (contact_id
     stays permanently null — whatsapp-groups-inbox.md, locked decision #3),
     so it must never show the "is this <name>? [Link]" banner — a group has
     no single sender to link to a contact card. contactResolutionRepo's
     linkConversationToContact now also refuses this server-side; hiding the
     banner here avoids the confusing dead-end of clicking Link and getting
     an error. */
  const unlinkedHandle =
    !conversation.contactId &&
    !convUnlinked.contactUuid &&
    convUnlinked.reconcileParked !== true &&
    !isGroupConversation(conversation)
      ? convUnlinked.unlinkedSender?.handle
      : undefined;
  /* ─── Sender standing — WHO this person is (brief inbox-sender-standing) ──
     Live derivation from the loaded thread + inquiries. Display precedence:
     human flip > live derivation (when it found something) > stored auto
     stamp > "new". The stored stamp exists so the list-scale bucketer and
     the server counts can read standing without messages; here, with the
     thread open and signals fresh, live derivation beats a stale stamp. */
  const standingSignals = useMemo(() => {
    let repliesFromUs = 0;
    let inboundCount = 0;
    let taggedInbound = 0;
    let noiseInbound = 0;
    for (const m of messages) {
      // Genuine outbound replies to the CLIENT only — team-only notes
      // (visibility "team") never count as "we replied to them". ("internal"
      // isn't a visibility value, so the old !== check silently counted team
      // notes and tripped a no-overlap type error.)
      if (m.direction === "out" && m.visibility === "client") repliesFromUs++;
      if (m.direction === "in") {
        inboundCount++;
        const act = m.aiTags?.actionability;
        if (act) {
          taggedInbound++;
          if (act === "noise") noiseInbound++;
        }
      }
    }
    const linkedBusiness =
      conversation.contactId != null
        ? store.inquiries.filter(
            (q) =>
              q.contactId != null &&
              String(q.contactId) === String(conversation.contactId),
          ).length
        : 0;
    return {
      repliesFromUs,
      linkedBusiness,
      inboundCount,
      blastShare: taggedInbound > 0 ? noiseInbound / taggedInbound : null,
      inquiriesHydrated: store.inquiries.length > 0,
    };
  }, [messages, store.inquiries, conversation.contactId]);
  const derivedStanding = useMemo(
    () => deriveSenderStanding(standingSignals),
    [standingSignals],
  );
  const storedStanding =
    (conversation as { senderStanding?: SenderStanding | null }).senderStanding ??
    null;
  const standingValue: SenderStandingValue =
    storedStanding?.origin === "human"
      ? storedStanding.value
      : derivedStanding.value !== "new"
        ? derivedStanding.value
        : (storedStanding?.value ?? "new");
  const standingReasons: string[] =
    storedStanding?.origin === "human"
      ? storedStanding.reasons
      : derivedStanding.value !== "new"
        ? derivedStanding.reasons
        : (storedStanding?.reasons ?? []);
  const standingPartnerGrade =
    derivedStanding.partnerGrade ||
    (standingValue === "known" && standingSignals.linkedBusiness >= 1);
  /* Auto-stamp the derived standing (origin auto) so the inbox list + server
     counts can read it. The store action is idempotent and the write is
     server-guarded against overwriting a human flip; the ref only stops
     same-render-cycle repeats (StrictMode double-fire). */
  const standingStampRef = useRef<string | null>(null);
  useEffect(() => {
    if (derivedStanding.value === "new") return;
    const key = `${conversationId}:${derivedStanding.value}`;
    if (standingStampRef.current === key) return;
    standingStampRef.current = key;
    store.autoStampSenderStanding(conversationId, derivedStanding);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, derivedStanding]);
  const triagePending =
    (conversation.category === "bs_lookalike" ||
      conversation.category === "industry_outreach") &&
    !conversation.categoryConfirmed &&
    /* Known / promo-only senders never see the doubt banner — the
       lead-or-not question is only honest for a brand-new sender. Their
       filing is handled by standing (bucket roll-up + set-aside), not by
       a per-thread interrogation. */
    standingValue === "new";
  const bannerSlot = triagePending
    ? "triage"
    : unlinkedHandle
      ? "link"
      : showCollision
        ? "collision"
        : showCombine
          ? "combine"
          : meetingIntentLast
            ? "meeting"
            : !deal
              ? "inquiry"
              : null;

  return (
    <ThreadSignedUrlContext.Provider value={threadSignedMap}>
    <div className="flex-1 flex flex-row min-h-0 bg-white relative">
      {/* ═══ Main column — header + banner + chat + ribbon + composer ═══ */}
      <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {/* ═══ Sticky header ═══ */}
      <div className="shrink-0 px-4 py-2.5 border-b border-gray-200 flex items-center gap-3">
        <button
          onClick={() => setContactDrawerOpen(true)}
          className="w-9 h-9 rounded-full bg-gray-200 text-gray-600 flex items-center justify-center text-[11px] font-bold shrink-0 hover:ring-2 hover:ring-blue-300 transition-all"
          title="Open contact"
        >
          {headerInitials}
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setContactDrawerOpen(true)}
              className="text-[14px] font-bold text-gray-900 truncate hover:text-blue-600 transition-colors"
              title="Open contact"
            >
              {displayName}
            </button>
            <span className="text-[12px]">{contact?.flag ?? ""}</span>
            {contact?.vip && (
              <span className="text-[9px] font-bold text-amber-600 border border-amber-300 rounded px-1">
                VIP
              </span>
            )}
            {/* ONE chip, never two (briefs/live-attention-band.md D1). The
                RELATIONSHIP standing wins over the job role whenever it has
                something to say — it is what changes how the thread is treated,
                and the pair used to render "Partner" twice in two colours. The
                standing chip renders nothing for a stranger, and only then does
                the job role take the slot. */}
            {standingValue === "new" && (
              <PersonRoleChip personRole={contact?.personRole ?? null} legacyRole={contact?.role ?? null} />
            )}
            <SenderStandingChip
              value={standingValue}
              partnerGrade={standingPartnerGrade}
              reasons={standingReasons}
              humanSet={storedStanding?.origin === "human"}
              onFlip={(v) => store.setSenderStanding(conversationId, v)}
            />
            {standingValue === "promo_only" &&
              store.getConversationBucket(conversationId) === "needs_action" && (
                /* The future-value moment: a sender who only ever blasted
                   promos wrote a real targeted ask — say WHY it broke
                   through instead of letting it look like a mis-file. */
                <Pill t="orange">First direct ask</Pill>
              )}
            <EntityBadge id={conversation.primaryEntity} />
            {conversation.state === "snoozed" && <Pill t="blue">Snoozed</Pill>}
            {conversation.state === "closed" && <Pill t="gray">Closed</Pill>}
          </div>
          {/* The live layer's residue — the visitor who was waiting here is gone,
              and how long they waited is the one thing the next person to open
              this thread needs to know. Read-only: there is nothing to tick off
              somebody who already left. */}
          {decayNote && (
            <div className="mt-0.5 text-[11px] text-red-600 font-medium">{decayNote}</div>
          )}
          <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-gray-500 tabular-nums">
            {/* Identity header — working context only (owner / assigned /
                relationship / deal). The contact's reach details (email,
                phone, WhatsApp) live in the Contact card that opens on the
                name / avatar / Contact click — NOT duplicated here. The
                per-message source tag + the list row's latest-source icon
                already say which channel a message arrived on. Slimmed 2026-06-09. */}
            {primarySeller?.name && (
              <>
                <span>
                  Owner: {primarySeller.name.split(" ")[0]}
                  {primarySeller.homeCountry && (
                    <TeammateLocalTime
                      homeCountry={primarySeller.homeCountry}
                      suffix=""
                      className="ml-1 text-gray-400 font-normal tabular-nums"
                    />
                  )}
                </span>
                <span className="text-gray-300">·</span>
              </>
            )}
            {/* Team-inbox v1 — assignment (who is working this now).
                Distinct from "Owner" (seller line). brief team-inbox.md */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setAssignOpen((p) => !p)}
                className="inline-flex items-center gap-1 hover:text-gray-700"
                title="Assign this conversation to a teammate"
              >
                <span>Assigned:</span>
                {assignee ? (
                  <span className="inline-flex items-center gap-1 font-medium text-gray-700">
                    {/* De-slop color law (2026-07-07): the assigned-operator
                        badge is colorless gray, not the operator's green/tinted
                        avatarColor — Ben on the mix: "make the BA bubble
                        colorless." Identity is the first-name label beside it,
                        not the dot's hue. Neutral gray reads as white-on-gray. */}
                    <UserAvatar
                      id={assignee.id}
                      initials={assignee.initials}
                      color="#9ca3af"
                      name={assignee.name}
                      size="xs"
                      px={14}
                    />
                    {assignee.name.split(" ")[0]}
                    {assignee.homeCountry && (
                      <TeammateLocalTime
                        homeCountry={assignee.homeCountry}
                        suffix=""
                        className="text-gray-400 font-normal tabular-nums"
                      />
                    )}
                  </span>
                ) : (
                  <span className="font-medium text-amber-600">Unassigned</span>
                )}
                <span className="text-gray-400" aria-hidden="true">▾</span>
              </button>
              {assignOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setAssignOpen(false)}
                  />
                  <div className="absolute left-0 top-full mt-1 z-30 w-52 bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden py-1">
                    <div className="px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-gray-400">
                      Assign to
                    </div>
                    {meUser &&
                      assignableUsers.some((u) => u.id === meUser.id) &&
                      assignee?.id !== meUser.id && (
                      <button
                        type="button"
                        onClick={() => {
                          store.assignConversation(conversation.id, meUser.id);
                          setAssignOpen(false);
                          toast.show("Assigned to you", "success");
                        }}
                        className="w-full px-3 py-1.5 text-left text-[11px] font-medium text-blue-700 hover:bg-blue-50"
                      >
                        ● Assign to me
                      </button>
                    )}
                    {assignableUsers.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => {
                          store.assignConversation(conversation.id, u.id);
                          setAssignOpen(false);
                          toast.show(
                            `Assigned to ${u.name.split(" ")[0]}`,
                            "success",
                          );
                        }}
                        className="w-full px-3 py-1.5 text-left text-[11px] text-gray-700 hover:bg-gray-50 flex items-center gap-2"
                      >
                        <UserAvatar
                          id={u.id}
                          initials={u.initials}
                          color="#9ca3af"
                          name={u.name}
                          size="xs"
                          px={16}
                        />
                        <span className="flex-1 truncate">{u.name.split(" ")[0]}</span>
                        {u.homeCountry && (
                          <TeammateLocalTime
                            homeCountry={u.homeCountry}
                            className="text-[10px] text-gray-400 tabular-nums shrink-0"
                          />
                        )}
                        {assignee?.id === u.id && (
                          <span className="text-emerald-600" aria-hidden="true">✓</span>
                        )}
                      </button>
                    ))}
                    {assignee && (
                      <>
                        <div className="my-1 border-t border-gray-100" />
                        <button
                          type="button"
                          onClick={() => {
                            store.assignConversation(conversation.id, null);
                            setAssignOpen(false);
                            toast.show("Unassigned", "success");
                          }}
                          className="w-full px-3 py-1.5 text-left text-[11px] text-gray-500 hover:bg-gray-50"
                        >
                          Unassign
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
            {showCover && secondUser && (
              <button
                type="button"
                onClick={() => {
                  store.assignConversation(conversation.id, secondUser.id);
                  toast.show(
                    `Assigned to ${secondUser.name.split(" ")[0]}`,
                    "success",
                  );
                }}
                title={
                  showCoverForLeadOff
                    ? `${leadUser?.name.split(" ")[0] ?? "The lead"} is off — ${secondUser.name.split(" ")[0]} is this client's designated cover. Click to assign.${
                        holAbsFreshness().label ? ` · ${holAbsFreshness().label}` : ""
                      }`
                    : `Not assigned yet — ${secondUser.name.split(" ")[0]} is this client's designated cover. Click to assign.`
                }
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-[10px] font-medium text-gray-700 hover:bg-gray-100 transition-colors"
              >
                <span className="text-gray-500">Cover:</span>
                <UserAvatar
                  id={secondUser.id}
                  initials={secondUser.initials}
                  color="#9ca3af"
                  name={secondUser.name}
                  size="xs"
                  px={14}
                />
                <span>{secondUser.name.split(" ")[0]}</span>
                {secondUser.homeCountry && (
                  <TeammateLocalTime
                    homeCountry={secondUser.homeCountry}
                    suffix=""
                    className="text-gray-400 font-normal tabular-nums"
                  />
                )}
              </button>
            )}
            {!assignee &&
              ownerSuggestion &&
              suggestedOwner &&
              !(showCover && suggestedOwner.id === secondUser?.id) && (
              <button
                type="button"
                onClick={() => {
                  store.assignConversation(conversation.id, suggestedOwner.id);
                  toast.show(
                    `Assigned to ${suggestedOwner.name.split(" ")[0]}`,
                    "success",
                  );
                }}
                title={`Suggested from who's been answering — ${ownerSuggestion.reason}. Click to assign.`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-[10px] font-medium text-gray-700 hover:bg-gray-100 transition-colors"
              >
                <span aria-hidden="true">✦</span>
                <UserAvatar
                  id={suggestedOwner.id}
                  initials={suggestedOwner.initials}
                  color="#9ca3af"
                  name={suggestedOwner.name}
                  size="xs"
                  px={14}
                />
                <span>{suggestedOwner.name.split(" ")[0]}?</span>
                {suggestedOwner.homeCountry && (
                  <TeammateLocalTime
                    homeCountry={suggestedOwner.homeCountry}
                    suffix=""
                    className="text-gray-400 font-normal tabular-nums"
                  />
                )}
              </button>
            )}
            {showAnchor && (
              <>
                <span className="text-gray-300">·</span>
                <span
                  className="text-gray-700 font-medium cursor-help"
                  title={profile.longLine}
                >
                  {profile.shortLine}
                </span>
              </>
            )}
            {deal && (
              <>
                <span className="text-gray-300">·</span>
                <button
                  onClick={() => onNavigate?.("sf-pipe")}
                  className="font-medium text-gray-700 hover:text-blue-600"
                >
                  {deal.id}
                </button>
                <span className="text-gray-300">·</span>
                <span>{deal.value}</span>
              </>
            )}
          </div>
        </div>
        {/* Header actions — simple flat bordered mini-buttons per UI_STANDARDS */}
        <div className="flex items-center gap-1 shrink-0">
          {threadAttachments.length > 0 && (
            <button
              onClick={() => setFilesGalleryOpen(true)}
              className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 inline-flex items-center gap-1"
              title="All photos, documents & voice notes in this thread"
            >
              <span aria-hidden="true">📎</span> Files
              <span className="font-semibold text-gray-900 tabular-nums">
                {threadAttachments.length}
              </span>
            </button>
          )}
          {threadAttachments.length > 0 && (
            <button
              onClick={() => setForwardOpen(true)}
              className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 inline-flex items-center gap-1"
              title="Forward messages or files from this thread to any contact — on their WhatsApp or email"
            >
              <span aria-hidden="true">↗</span> Forward
            </button>
          )}
          {/* Contact + Activity buttons removed (2026-06-10 header
              simplification): the avatar and the contact NAME are the
              ContactDrawer's click targets — one drawer doesn't need three
              doors — and the Activity timeline (a convenience duplicate of
              the Contact card's Timeline tab) moved into the ⋯ menu. */}
          {/* Split moved to the Inquiry stage-strip below (D4, brief
              inbox-conversation-grouping.md 2026-06-08): Split acts on the
              INQUIRY, not the thread, so it lives with the Inquiry context —
              not paired next to Merge (a thread action) as a false inverse. */}
          {/* Call-back (Lane B) — voice threads only. Dials the caller back from
              the brand line their call came in on; disabled with the exact
              missing reason until the softphone is online + outbound-enabled. */}
          {callBackTarget && <CallBackButton target={callBackTarget} />}
          {/* Team-inbox v1 — merge a duplicate thread for this same
              contact into this one. Manual + same-contact only;
              reversible via Unmerge. brief team-inbox.md */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMergeOpen((p) => !p)}
              className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 inline-flex items-center gap-1"
              title="Fold a duplicate thread for this contact into this one"
            >
              Merge
              {mergedSources.length > 0 && (
                <span className="inline-flex items-center justify-center min-w-[15px] h-[15px] px-1 rounded-full bg-gray-200 text-gray-600 text-[9px] font-bold tabular-nums">
                  {mergedSources.length}
                </span>
              )}
            </button>
            {mergeOpen && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => {
                    setMergeOpen(false);
                    setMergeSearch("");
                  }}
                />
                <div className="absolute right-0 top-full mt-1 z-30 w-72 bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden py-1">
                  <div className="px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-gray-400">
                    Merge a duplicate into this thread
                  </div>
                  {mergeCandidates.length === 0 && (
                    <div className="px-3 py-2 text-[11px] text-gray-400">
                      {conversation.contactId == null
                        ? "Link this thread to a person first — then their other threads group on their own."
                        : "No other open threads for this contact."}
                    </div>
                  )}
                  {mergeCandidates.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={async () => {
                        const ok = await store.mergeConversation(
                          c.id,
                          conversationId,
                        );
                        setMergeOpen(false);
                        toast.show(
                          ok
                            ? "Thread merged in — Unmerge from the Merge menu"
                            : "Couldn't merge — try again",
                          ok ? "success" : "warn",
                        );
                      }}
                      className="w-full px-3 py-1.5 text-left text-[11px] text-gray-700 hover:bg-gray-50 flex items-center gap-2"
                      title={`Fold ${c.id} into this thread`}
                    >
                      <span className="flex-1 truncate">
                        {channelWord(c.primaryChannel)} ·{" "}
                        <span className="text-gray-400 font-mono">{c.id}</span>
                      </span>
                      <span className="text-gray-400 tabular-nums shrink-0">
                        {new Date(
                          c.lastInboundAt || c.openedAt,
                        ).toLocaleDateString("en-GB", {
                          day: "2-digit",
                          month: "short",
                        })}
                      </span>
                    </button>
                  ))}
                  {/* Manual merge — search ANY thread in this entity and fold
                      it in by hand. Works even when neither thread is linked
                      to a contact yet (the two-Sherly-threads case). */}
                  <div className="my-1 border-t border-gray-100" />
                  <div className="px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-gray-400">
                    Or merge any conversation in
                  </div>
                  <div className="px-2 pb-1">
                    <input
                      type="text"
                      value={mergeSearch}
                      onChange={(e) => setMergeSearch(e.target.value)}
                      placeholder="Search by name, email or phone…"
                      className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white focus:outline-none focus:border-gray-400"
                    />
                  </div>
                  {manualMergeQuery.length > 0 &&
                    manualMergeTargets.length === 0 && (
                      <div className="px-3 py-1.5 text-[11px] text-gray-400">
                        No other threads match.
                      </div>
                    )}
                  {manualMergeTargets.map((t) => (
                    <button
                      key={t.conv.id}
                      type="button"
                      onClick={async () => {
                        const ok = await store.mergeConversation(
                          t.conv.id,
                          conversationId,
                        );
                        setMergeOpen(false);
                        setMergeSearch("");
                        toast.show(
                          ok
                            ? "Thread merged in — Unmerge from the Merge menu"
                            : "Couldn't merge — try again",
                          ok ? "success" : "warn",
                        );
                      }}
                      className="w-full px-3 py-1.5 text-left text-[11px] text-gray-700 hover:bg-gray-50 flex items-center gap-2"
                      title={`Fold ${t.conv.id} into this thread`}
                    >
                      <span className="flex-1 min-w-0">
                        <span className="block truncate text-gray-800">
                          {t.name}
                        </span>
                        <span className="block truncate text-[10px] text-gray-400">
                          {channelWord(t.conv.primaryChannel)}
                          {t.handle ? ` · ${formatPhoneDisplay(t.handle)}` : ""}
                        </span>
                      </span>
                      <span className="text-gray-400 tabular-nums shrink-0">
                        {new Date(
                          t.conv.lastInboundAt || t.conv.openedAt,
                        ).toLocaleDateString("en-GB", {
                          day: "2-digit",
                          month: "short",
                        })}
                      </span>
                    </button>
                  ))}
                  {mergedSources.length > 0 && (
                    <>
                      <div className="my-1 border-t border-gray-100" />
                      <div className="px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-gray-400">
                        Merged in ({mergedSources.length})
                      </div>
                      {mergedSources.map((s) => (
                        <div
                          key={s.id}
                          className="w-full px-3 py-1.5 text-[11px] text-gray-600 flex items-center gap-2"
                        >
                          <span className="flex-1 truncate">
                            {channelWord(s.primaryChannel)} ·{" "}
                            <span className="text-gray-400 font-mono">
                              {s.id}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              store.unmergeConversation(s.id);
                              setMergeOpen(false);
                              toast.show("Thread separated again", "success");
                            }}
                            className="text-[10px] text-gray-500 hover:text-gray-800 border border-gray-200 rounded px-1.5 py-0.5 shrink-0"
                          >
                            Unmerge
                          </button>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </>
            )}
          </div>
          <div className="relative">
            <button
              onClick={() => setActionMenuOpen((p) => !p)}
              className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
              title="More actions"
            >
              ⋯
            </button>
            {actionMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setActionMenuOpen(false)}
                />
                <div className="absolute right-0 top-full mt-1 z-30 w-48 bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden">
                  {/* Per-Conversation release trust + thread housekeeping
                      (snooze / close / Activity timeline since 2026-06-10).
                      Commercial actions (Create PF, Create Inquiry, Open
                      Ticket) still belong on the Inquiry detail / entity
                      surfaces, never this kebab. Simplified 2026-04-24. */}
                  <div className="px-3 py-1.5 text-[9px] font-bold uppercase tracking-wider text-gray-400">
                    Release trust
                  </div>
                  <TrustToggleRow
                    label="Release"
                    leftLabel="Dialog"
                    rightLabel="One-click"
                    active={
                      (conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST)
                        .mode === "oneclick"
                        ? "right"
                        : "left"
                    }
                    onToggle={() => {
                      const cur =
                        (conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST)
                          .mode;
                      store.setConversationReleaseTrust(conversation.id, {
                        mode: cur === "oneclick" ? "dialog" : "oneclick",
                      });
                      toast.show(
                        cur === "oneclick"
                          ? "Release trust: Dialog"
                          : "Release trust: One-click",
                        "success",
                      );
                    }}
                  />
                  <TrustToggleRow
                    label="Translator"
                    leftLabel="Draft"
                    rightLabel="Auto"
                    active={
                      (conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST)
                        .autoTranslate
                        ? "right"
                        : "left"
                    }
                    onToggle={() => {
                      const cur = (
                        conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST
                      ).autoTranslate;
                      store.setConversationReleaseTrust(conversation.id, {
                        autoTranslate: !cur,
                      });
                      toast.show(
                        cur ? "Translator: Draft" : "Translator: Auto-send",
                        "success",
                      );
                    }}
                  />
                  <TrustToggleRow
                    label="Status replies"
                    leftLabel="Draft"
                    rightLabel="Auto"
                    active={
                      (conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST)
                        .autoStatus
                        ? "right"
                        : "left"
                    }
                    onToggle={() => {
                      const cur = (
                        conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST
                      ).autoStatus;
                      store.setConversationReleaseTrust(conversation.id, {
                        autoStatus: !cur,
                      });
                      toast.show(
                        cur ? "Status replies: Draft" : "Status replies: Auto",
                        "success",
                      );
                    }}
                  />
                  <div className="border-t border-gray-100" />
                  {/* Activity timeline relocated here from a header button
                      (2026-06-10) — rare-use convenience duplicate of the
                      Contact card's Timeline tab. */}
                  <MenuItem
                    label="🕒 Activity timeline"
                    onClick={() => {
                      setActivityDrawerOpen(true);
                      setActionMenuOpen(false);
                    }}
                  />
                  <MenuItem
                    label="⏰ Snooze until tomorrow 09:00"
                    onClick={handleSnooze}
                  />
                  {conversation.state !== "closed" && (
                    <MenuItem label="✓ Mark closed" onClick={handleClose} />
                  )}
                  {/* Dev trigger for the Tier-1 status_responder. No real
                      inbound pipeline exists yet, so this item fires a
                      simulated "any update?" inbound and the responder
                      reacts (auto-send if autoStatus, else ProposalCard).
                      Gated behind NEXT_PUBLIC_SPRKS_DEV_TOOLS=1 so it
                      doesn't leak to Laurent / Dima / Asma. */}
                  {DEV_TOOLS_ENABLED && (
                    <>
                      <div className="border-t border-gray-100" />
                      <MenuItem
                        label="⚡ Simulate client status inquiry"
                        onClick={handleSimulateStatusInquiry}
                      />
                    </>
                  )}
                </div>
              </>
            )}
          </div>
          {/* Copilot rail toggle. Reads as a panel-side button, not an
              AI invocation — the top-right ✦ is the only sparkle in
              the app, so this one stays neutral to avoid doubling up
              the "AI" signal. Matches Contact / Split styling. */}
          <button
            onClick={toggleCopilot}
            className={`px-2 py-1 text-[10px] rounded border flex items-center gap-1 transition-colors ${
              copilotOpen
                ? "border-gray-300 bg-gray-100 text-gray-700 hover:bg-gray-50"
                : "border-gray-200 hover:bg-gray-50 text-gray-600"
            }`}
            title={
              copilotOpen
                ? "Hide copilot panel"
                : proposalCount > 0
                  ? `Show copilot panel — ${proposalCount} prepared suggestion${proposalCount === 1 ? "" : "s"} waiting`
                  : "Show copilot panel — profile, drafts, milestones"
            }
            aria-pressed={copilotOpen}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              className="shrink-0"
            >
              <rect x="2" y="3" width="12" height="10" rx="1.5" />
              <line x1="10" y1="3" x2="10" y2="13" />
              {copilotOpen && (
                <rect x="10.5" y="3.5" width="3" height="9" fill="currentColor" opacity="0.5" />
              )}
            </svg>
            <span>Copilot</span>
            {/* Prepared-suggestion count — the cards live inside a
                default-closed panel; without this they'd wait unseen.
                Muted when the panel is already open (the cards are on
                screen — the count is a doorbell, not a scoreboard). */}
            {proposalCount > 0 && !copilotOpen && (
              <span className="px-1 rounded border border-gray-200 bg-gray-50 text-gray-700 text-[9px] font-semibold leading-4">
                ✦ {proposalCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ═══ Slot: AI verdict (triage) — brief §9 + single-slot rework ═══
          FIRST in the queue: the keep-or-kill call gates everything below
          (no CRM filing, no Inquiry work for a thread about to be declined
          — and durable mute lives on the contact, so linking a sender you
          are killing is wasted work). Keep/Real-lead confirms the category
          and the slot advances to the next pending step. */}
      {bannerSlot === "triage" && (
        <TriageBanner
          conversation={conversation}
          onPromote={() => {
            store.promoteConversationCategory(conversationId);
            markJustKept();
            toast.show("Promoted — treating as real inquiry", "success");
          }}
          onDemote={() => {
            store.demoteConversationCategory(conversationId);
            toast.show("Moved to Noise", "success");
          }}
          onDecline={() => {
            store.declineConversation(conversationId);
            toast.show("Decline reply sent", "success");
          }}
          onUnsubscribe={() => {
            store.declineConversation(conversationId, "unsubscribe");
            toast.show("Unsubscribe request sent · moved to Noise", "success");
          }}
          onMute={() => {
            /* Mute rides the CONTACT record (contact.muted routes future
               inbound to Noise) — with no linked numeric contact there is
               nothing durable to mute, so say so instead of toasting a lie. */
            const muteTarget = (store.contacts as Array<{ id: unknown }>).find(
              (c) => c.id === conversation.contactId,
            );
            if (!muteTarget) {
              toast.show("Link the sender to a contact first — mute lives on the contact", "warn");
              return;
            }
            store.muteContact(conversation.contactId, true);
            toast.show("Sender muted — future messages go to Noise", "success");
          }}
          onMarkSpam={() => {
            confirmDialog({
              title: "Mark real spam?",
              body: "Files this conversation as spam. If the sender is a linked contact, they're blocked too (reversible from Settings → Blocked senders).",
              tone: "red",
              confirmLabel: "Mark spam",
              onConfirm: () => {
                const res = store.markConversationRealSpam(conversationId);
                toast.show(
                  res.blockedContact
                    ? "Marked as real spam · sender blocked"
                    : "Marked as real spam · moved to Spam (no linked contact to block)",
                  "success",
                );
              },
            });
          }}
        />
      )}

      {/* ═══ Slot: unlinked sender — D1 contact resolution ═══
          Second in the queue (first when nothing is flagged): resolving
          the sender unlocks everything downstream (trust tier, deal
          history, collision detection, durable mute). Disappears the
          moment contact_id flips via the conversations realtime sub. */}
      {bannerSlot === "link" && unlinkedHandle && (
        <UnlinkedSenderBanner
          key={convUnlinked.uuid}
          conversationUuid={convUnlinked.uuid}
          senderName={
            convUnlinked.unlinkedSender?.name ||
            formatPhoneDisplay(unlinkedHandle)
          }
          senderHandle={unlinkedHandle}
          channel={
            convUnlinked.unlinkedSender?.channel ??
            conversation.primaryChannel ??
            ""
          }
          keptFraming={justKept}
          defaultEntity={
            (conversation.primaryEntity as
              | "br"
              | "oj"
              | "gd"
              | "aa"
              | "aj"
              | "hd") ?? "br"
          }
          /* Update the local store copy the instant the link succeeds so it
             matches what was just written to the server. Without this the
             conversations→Supabase mirror later pushes the stale unlinked
             copy and nulls the link back out (the "link doesn't stick"
             bug). Also flips hasContact → the banner hides immediately. */
          onLinked={(legacyId, contactUuid) => {
            store.updateConversation(conversation.id, {
              contactUuid,
              ...(legacyId != null ? { contactId: legacyId } : {}),
            });
            /* This sender is now filed — drop it from the Inbox "to match"
               strip immediately (it used to stay stale until a lazy refresh). */
            onReconcileResolved?.(-1);
            clearJustKept();
          }}
          /* "Not a contact" — park the sender so it stops asking AND drops from
             the Reconcile count, with a REAL take-back (pushUndo → un-park).
             Optimistic store patch flips reconcileParked so the link slot
             advances immediately; realtime rehydrate then confirms it. */
          onNotContact={async () => {
            const uuid = convUnlinked.uuid;
            if (!uuid) return;
            const cid = conversation.id;
            try {
              await parkConversation(uuid, true);
              store.updateConversation(cid, {
                reconcileParked: true,
              } as unknown as Partial<typeof conversation>);
              onReconcileResolved?.(-1);
              clearJustKept();
              toast.show("Marked not a contact", "success");
              pushUndo({
                id: `reconcile-park:${uuid}`,
                label: "not a contact",
                /* The reverse is a server write — this entry owns its own
                   success AND failure feedback so the global bar never claims
                   "Undone" when the un-park RPC actually failed. */
                suppressToast: true,
                undo: async () => {
                  try {
                    await parkConversation(uuid, false);
                    store.updateConversation(cid, {
                      reconcileParked: false,
                    } as unknown as Partial<typeof conversation>);
                    onReconcileResolved?.(1);
                    toast.show("Restored — kept in the match list", "success");
                  } catch {
                    toast.show("Couldn't undo — it's still marked not a contact", "warn");
                  }
                },
              });
            } catch (err) {
              toast.show(
                err instanceof Error ? err.message : "Couldn't update — try again",
                "warn",
              );
              /* Re-throw so the banner clears its busy state and the operator
                 can retry instead of being stuck behind a dead disable. */
              throw err instanceof Error ? err : new Error("park failed");
            }
          }}
        />
      )}

      {/* ═══ Slot: counterparty collision — header awareness ═══
          Shown once per conversation until dismissed (in-memory; resets
          on remount). */}
      {bannerSlot === "collision" && (
        <CollisionBanner
          items={collisions.items}
          tone={collisions.tone}
          variant="header"
          onJump={(item) => onNavigate?.(item.navTarget, item.id)}
          onDismiss={dismissCollision}
        />
      )}

      {/* ═══ Slot: combine-threads suggestion (D2) ═══
          This person has other live same-entity threads. Gentle
          suggest+confirm: fold them into this one (reversible via Unmerge).
          Never auto-folds — nothing disappears unless the operator clicks
          Combine. Styling mirrors the meeting-intent banner below. */}
      {bannerSlot === "combine" && (
        <div className="shrink-0 w-full px-4 py-2 border-b border-blue-100 bg-blue-50/50 flex items-center gap-2 text-[11px]">
          <span aria-hidden="true">🔗</span>
          <span className="font-medium text-blue-800">
            {displayName} has {mergeCandidates.length} other open thread
            {mergeCandidates.length === 1 ? "" : "s"}
          </span>
          <span className="text-gray-600">— combine into one?</span>
          <button
            type="button"
            onClick={confirmCombineThreads}
            className="ml-auto text-blue-600 font-medium hover:text-blue-700"
            title="See which threads would fold into this one before combining"
          >
            Combine →
          </button>
          <button
            type="button"
            onClick={dismissCombine}
            className="text-gray-400 hover:text-gray-600 px-1"
            title="Dismiss"
            aria-label="Dismiss combine suggestion"
          >
            ✕
          </button>
        </div>
      )}

      {/* ═══ Inquiry stage strip — persistent context, NOT a queued
          decision. When an Inquiry is linked it always shows "where we
          stand right now" (stage + days-in-stage + jump-to), regardless
          of what the banner slot is asking. */}
      {deal && (() => {
        let daysInStage: number | undefined;
        const lastEntry = [...deal.stageHistory]
          .reverse()
          .find((e) => e.stage === deal.stage);
        if (lastEntry) {
          // eslint-disable-next-line react-hooks/purity -- derived display value, matches waWindowOpen pattern
          const ms = Date.now() - new Date(lastEntry.at).getTime();
          daysInStage = Math.max(0, Math.floor(ms / 86_400_000));
        }
        return (
          <div className="shrink-0 px-4 py-1.5 border-b border-gray-100 flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <InquiryStageStrip
                stage={deal.stage}
                dealId={deal.id}
                daysInStage={daysInStage}
                onClick={() => onNavigate?.("sf-pipe")}
              />
            </div>
            {/* Split this Inquiry into independent Inquiries — an Inquiry
                action, so it sits with the Inquiry context (D4). */}
            <button
              type="button"
              onClick={() => setSplitDialogOpen(true)}
              className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 shrink-0"
              title={`Split ${deal.id} into independent Inquiries`}
            >
              Split
            </button>
          </div>
        );
      })()}

      {/* ═══ Slot: create-Inquiry fallback ═══ — the quiet last step of
          the queue: once the thread is kept + linked and nothing louder
          is pending, offer to attach the Inquiry. Replaces the old
          kebab-buried "Create Inquiry from this conversation" flow
          (2026-04-24). AI auto-extraction stays the primary path. */}
      {bannerSlot === "inquiry" && (
        <button
          type="button"
          onClick={handleCreateInquiryClick}
          className="shrink-0 w-full px-4 py-2 border-b border-gray-100 flex items-center gap-2 text-[11px] text-left hover:bg-gray-50 transition-colors"
          title="Open the Create Inquiry dialog pre-filled from the last inbound message"
        >
          <span className="font-medium text-gray-700">No Inquiry linked</span>
          <span className="text-gray-300">·</span>
          <span className="text-blue-600 font-medium">Create →</span>
          <span className="ml-auto text-[10px] text-gray-400">
            AI auto-extracts to New when it can — this is the manual fallback
          </span>
        </button>
      )}

      {/* ═══ Slot: meeting-intent chip ═══ — fires when the newest inbound
          message reads like a scheduling request. Honest heuristic (clear
          phrases only); clicking opens Appointments pre-filled. */}
      {bannerSlot === "meeting" && meetingIntentLast && (
        <button
          type="button"
          onClick={handleBookFromMessage}
          className="shrink-0 w-full px-4 py-2 border-b border-gray-200 bg-gray-50 flex items-center gap-2 text-[11px] text-left hover:bg-gray-50 transition-colors"
          title={`Detected scheduling language: "${meetingIntentLast.intent.matchedOn ?? ""}"`}
        >
          <span>📅</span>
          <span className="font-medium text-gray-700">Looks like a meeting request</span>
          <span className="text-gray-400">·</span>
          <span className="text-gray-600">
            book a {KIND_META[meetingIntentLast.intent.suggestedKind].label.toLowerCase()}
            {meetingIntentLast.intent.suggestedTime ? ` at ${meetingIntentLast.intent.suggestedTime}` : ""}?
          </span>
          <span className="ml-auto text-gray-600 font-medium">Book →</span>
        </button>
      )}

      {/* ═══ Single-stream chat (v3) ═══
          One chronological stream. No more Client/Team tab toggle —
          team notes interleave with client messages and are visually
          distinguished by an amber left gutter.
          NO key={conversationId} anymore: a per-switch remount threw away the
          cached thread and re-rendered from scratch (the measured warm-switch
          cost). The stream now persists across switches and resets its own
          per-thread view state on a conversationId change (see the render-time
          reset in SingleStreamChat), so a back-switch paints instantly from
          memory with no leak between threads. */}
      <SingleStreamChat
        messages={streamMessages}
        conversationId={conversationId}
        conversation={conversation}
        scrollToMessageId={scrollToMessageId}
        registerShowSource={registerStreamShowSource}
        onReply={handleReplyToClient}
        onCommentInternal={handleCommentInternal}
        onForwardMessage={handleForwardMessage}
        onSendToTeamRoom={handleSendToTeamRoom}
        onRelease={handleRelease}
        releaseDraftFor={getReleaseDraft}
        onApproveAI={handleApproveAI}
        onEditAI={handleEditAI}
        onRejectAI={handleRejectAI}
        onOpenDeal={() => onNavigate?.("sf-pipe")}
        onEntityClick={(kind, id) => {
          /* Route the entity-ref chip click to the right surface.
             v1: jump to the section + pass id as filter; the destination
             surface decides what to do with it (open the row, scroll
             to it, or honest "not yet linked" toast). Smart Chat chip
             brainstorm 2026-05-28 Q3 A. */
          if (kind === "stone") onNavigate?.("br-d-s", id);
          else if (kind === "inquiry") onNavigate?.("sf-pipe", id);
          else if (kind === "document") onNavigate?.("br-docs", id);
          else if (kind === "appointment") onNavigate?.("appointments", id);
        }}
        onOpenAttachment={openAttachment}
      />

      {/* Pinned last-inbound ribbon retired 2026-05-28 per Smart Chat
          chip brainstorm Q5 — the smart-reply pill row above the
          composer already says "what you're answering", so the
          ribbon duplicated context and stole vertical space. */}

      {/* ═══ Composer ribbon — at-action collision signal ═══
          Sits directly above the ReplyBox so it's impossible to miss
          when you start typing. Same data as the header banner but
          framed for the moment-of-action. Dismissible with the header. */}
      {showCollision && (
        <CollisionBanner
          items={collisions.items}
          tone={collisions.tone}
          variant="composer"
          onJump={(item) => onNavigate?.(item.navTarget, item.id)}
          onDismiss={dismissCollision}
        />
      )}

      {/* ═══ Model B (2026-05-31) — the AI draft no longer mounts as a
              separate banner here. It renders as an inline ghost INSIDE the
              composer below (type to steer · Tab to accept · Approve+Send).
              Loading + body + accept/edit/dismiss all flow through ReplyBox. ═══ */}

      {/* ═══ Composer — the single ReplyBox. Smart Chat is the inline ghost
              (Model B, 2026-05-31): a pre-written voice-clone draft renders
              right below the input — type to steer, ⇥ Tab to take it, or
              Approve + Send. The ✦ menu stays for picking a reply intent /
              "expand what I typed" on a cold thread; whatever it produces
              lands as the same inline ghost.
              Per `briefs/ai-abbreviated-inbox-and-voice-expansion.md`. ═══ */}
      {/* ═══ Draft preview banner — Classic layout only. The unified
              composer shows the AI draft as an inline ghost inside the box;
              in Classic the voice-cloned expansion + Approve / Edit / Reject
              live in this banner above the composer (pre-unify behavior). ═══ */}
      {composerLayout === "classic" && draftLoading && (
        <div className="border-t border-gray-200 bg-gray-50 px-3 py-2.5 flex items-center gap-2 text-[11px] text-gray-700">
          <svg className="animate-spin w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
          </svg>
          ✦ Writing reply in your voice…
        </div>
      )}
      {composerLayout === "classic" && !draftLoading && activeDraft && (
        <DraftPreviewBanner
          draft={activeDraft.result}
          source={activeDraft.source}
          chipEmoji={activeDraft.chipEmoji}
          chipLabel={activeDraft.chipLabel}
          counterpartyName={displayName}
          onApprove={handleApproveDraft}
          onEdit={handleEditDraft}
          onReject={handleRejectDraft}
        />
      )}

      {/* Send-later home: a scheduled reply has no bubble until it truly
          goes out, so this strip above the composer IS the message until
          then — with its take-backs (Send now / Change time / Cancel).
          Cancel restores the text + files straight into the live composer. */}
      <ScheduledSendsStrip
        conversationId={conversationId}
        onRestoreToComposer={(draft): RestoreOutcome => {
          const rb = replyBoxRef.current;
          if (rb) return rb.restoreDraft(draft);
          /* #11 — the classic "short" layout mounts a ShortComposer, NOT a
             ReplyBox, so replyBoxRef is null. The old code optional-chained to
             a silent no-op while the strip still toasted "your text is back in
             the reply box" — a lie that dropped the text. Park it as a durable
             draft on this conversation instead (the short composer reads the
             same store), so it's recoverable and the strip toasts honestly.
             MERGE below any draft the operator may already be writing there —
             the same "never clobber" rule ReplyBox.restoreDraft and
             OutboundQueueTab.onCancelScheduled already follow; this was the
             one path of the three that skipped it and silently destroyed a
             real in-progress draft under a reassuring toast. */
          const existing = composerDrafts.getDraft(conversationId, "client");
          const had = Boolean(existing && (existing.body.trim() || existing.attachments.length));
          const base = existing ? existing.body.replace(/\s+$/, "") : "";
          composerDrafts.saveDraft(conversationId, "client", {
            body: had && base ? `${base}\n\n${draft.body}` : draft.body,
            attachments: existing ? [...existing.attachments, ...draft.attachments] : draft.attachments,
            nextStep: existing?.nextStep ?? "wait_5d",
          });
          return had ? "merged" : "parked";
        }}
      />

      {/* Language trust surface — the auto-translate hold preview (what
          will leave + what it reads back as) or the one-time "translate
          your replies?" chip. multilingual-inbox §4. */}
      <OutboundLanguageStrip
        conversation={conversation}
        clientLangInfo={clientLangInfo}
        contactName={displayName}
        onEnableAutoTranslate={() =>
          store.setConversationReleaseTrust(conversation.id, {
            autoTranslate: true,
          })
        }
      />

      {/* Language handoff hint — thread language outside the viewer's
          reading set + a teammate reads it natively → one quiet
          dismissible line reusing the assign menu (language-tiers
          decision 10). */}
      <LanguageHandoffHint
        conversation={conversation}
        clientLangInfo={clientLangInfo}
        users={assignableUsers}
        onHandOff={() => setAssignOpen(true)}
      />

      {(() => {
        /* Derive the smart-reply context from the latest client-visible
           message — same data the auto-draft effect reads — so the ✦ menu
           highlights the suggested intents for this inbound. */
        const latestClientMsg = latestClientVisibleInbound(messages);
        const inboundKind = latestClientMsg?.aiTags?.kind;
        const inboundConfidence = latestClientMsg?.aiTags?.confidence;

        /* CLASSIC — the previous (pre-unify) composer: chip-strip
           ShortComposer in "short", the full ReplyBox in "long" (toggled
           via useComposerMode). A ↩ Smart Chat link returns to unified. */
        if (composerLayout === "classic") {
          return (
            <>
              <SwitchToUnifiedAffordance
                onSwitchToUnified={() => setComposerLayout("unified")}
              />
              {composerMode === "short" ? (
                <ShortComposer
                  operatorId={store.currentUserId}
                  counterpartyName={displayName}
                  onSwitchToLong={() => setComposerMode("long")}
                  onDraftRequest={handleShortDraftRequest}
                  latestInboundKind={inboundKind}
                  latestInboundConfidence={inboundConfidence}
                  draftActive={Boolean(activeDraft)}
                />
              ) : (
                <>
                  <ReplyBox
                    ref={replyBoxRef}
                    conversation={conversation}
                    dealId={latestDealId}
                    whatsappWindowOpen={waWindowOpen}
                    whatsappOfficial={whatsappOfficial}
                    whatsappWindowExpiresAt={conversation.whatsappWindowExpiresAt}
                    onSendClient={handleSendClient}
                    onSendInternal={handleSendInternal}
                    replyingTo={replyingTo}
                    onCancelReply={() => setReplyingTo(null)}
                    outstandingAsks={outstandingAsks}
                    askFacts={askFactsByKey}
                  />
                  <SwitchToShortAffordance
                    onSwitchToShort={() => setComposerMode("short")}
                  />
                </>
              )}
            </>
          );
        }

        /* UNIFIED (default) — the ✦ Smart Chat single ReplyBox. No UI path
           into Classic remains (calm composer, 2026-07-05) — operators with
           a stored classic preference still get the branch above. */
        return (
          <ReplyBox
            ref={replyBoxRef}
            conversation={conversation}
            dealId={latestDealId}
            whatsappWindowOpen={waWindowOpen}
            whatsappOfficial={whatsappOfficial}
            whatsappWindowExpiresAt={conversation.whatsappWindowExpiresAt}
            onSendClient={handleSendClient}
            onSendInternal={handleSendInternal}
            replyingTo={replyingTo}
            onCancelReply={() => setReplyingTo(null)}
            onDraftRequest={handleShortDraftRequest}
            latestInboundKind={inboundKind}
            latestInboundConfidence={inboundConfidence}
            draftActive={Boolean(activeDraft)}
            pendingDraftBody={activeDraft?.result.body}
            pendingDraftLoading={draftLoading}
            pendingDraftIsDemo={activeDraft?.result.isDemo}
            pendingDraftStartCollapsed={activeDraft?.source === "auto"}
            pendingDraftKey={
              activeDraft
                ? activeDraft.source === "auto"
                  ? conversation.aiDraft?.messageId ?? `auto-${conversation.id}`
                  : `${activeDraft.source}-${conversation.id}`
                : undefined
            }
            pendingDraftLabel={
              activeDraft?.source === "auto"
                ? `✦ Ready from ${displayName}'s last message — type to steer, or ⇥ Tab to accept`
                : "✦ Smart Chat wrote this — ⇥ Tab to accept, or type to steer"
            }
            onAcceptDraft={() => handleApproveDraft()}
            onEditDraft={() => {
              if (activeDraft) handleEditDraft(activeDraft.result.body);
            }}
            onDismissDraft={handleRejectDraft}
            outstandingAsks={outstandingAsks}
            askFacts={askFactsByKey}
          />
        );
      })()}

      {/* ═══ Release dialog ═══ */}
      <ReleaseDialog
        open={!!releaseSource}
        sourceMessage={releaseSource}
        conversation={conversation}
        onClose={() => setReleaseTargetId(null)}
      />

      {/* ═══ Forward — pass any message to anyone, on their channel ═══ */}
      <ForwardToBuyerDialog
        open={forwardOpen || !!forwardMsgSource}
        conversation={conversation}
        attachments={forwardMsgSource ? forwardMsgSource.attachments : threadAttachments}
        initialNote={forwardMsgSource?.note}
        preselectPaths={
          forwardMsgSource
            ? forwardMsgSource.attachments
                .map((a) => ((a as { storagePath?: string }).storagePath ?? "").trim())
                .filter(Boolean)
            : undefined
        }
        sourceChannel={forwardMsgSource ? forwardMsgSource.channel : conversation?.primaryChannel}
        sourceSubject={forwardMsgSource?.subject}
        onClose={() => {
          setForwardOpen(false);
          setForwardMsgSource(null);
        }}
      />

      {/* ═══ Relay forward — the Trading Relay opens THIS toward the picked
          seller (ask / nudge) or the buyer (return), prefilled. The operator's
          own Forward tap sends; only its send-complete advances the candidate
          via confirmRelaySent. Nothing here sends on its own. ═══ */}
      {relayForward && (
        <ForwardToBuyerDialog
          open
          conversation={conversation}
          attachments={relayForward.attachments}
          initialNote={relayForward.note}
          preselectPaths={relayForward.preselectPaths}
          sourceChannel={relayForward.sourceChannel}
          presetRecipient={relayForward.recipient}
          onSendComplete={(info) => handleRelaySendComplete(relayForward, info)}
          onClose={() => setRelayForward(null)}
        />
      )}

      {/* ═══ Send to Team room — pipe this client message into an internal channel ═══ */}
      {teamRoomSource && (
        <ForwardToRoomDialog source={teamRoomSource} onClose={() => setTeamRoomSource(null)} />
      )}

      {/* ═══ Create-Inquiry dialog — triggered by the header banner ═══
          when no Inquiry is linked. Pre-filled with the most recent
          inbound client message so the seller just confirms + tweaks. */}
      <CreateInquiryDialog
        open={!!createInquirySrcId}
        sourceMessage={
          createInquirySrcId
            ? messages.find((m) => m.id === createInquirySrcId) ?? null
            : null
        }
        onClose={() => setCreateInquirySrcId(null)}
        onCreated={() => {
          setCreateInquirySrcId(null);
          onNavigate?.("sf-pipe");
        }}
      />

      {/* ═══ Want Edit — CreateInquiryDialog prefilled from a want proposal's
          parsed spec so the operator adjusts before creating. Creating the
          inquiry RESOLVES the suggestion (accepted, undoable) — before this,
          the card stayed open after the operator had already acted on it. ═══ */}
      <CreateInquiryDialog
        open={!!wantEdit}
        sourceMessage={null}
        prefillSpec={wantEdit?.spec ?? null}
        prefillTitle={wantEdit?.title ?? null}
        onClose={() => setWantEdit(null)}
        onCreated={() => {
          const pid = wantEdit?.proposalId;
          setWantEdit(null);
          if (pid) {
            dropTradeProposalLocal(pid);
            setTradeProposalStatus(pid, "accepted").then((r) => {
              if (!r.ok) refetchTradeProposals();
            });
            pushUndo({
              id: `trade-want-edit-${pid}`,
              label: "accepted suggestion",
              suppressToast: true,
              undo: async () => {
                const r = await setTradeProposalStatus(pid, "proposed");
                refetchTradeProposals();
                if (r.ok) toast.show("Suggestion restored — the inquiry you created stays.", "success");
                else toast.show("Couldn't restore the suggestion.", "error");
              },
            });
          }
          onNavigate?.("sf-pipe");
        }}
      />

      {/* ═══ Contact drawer (slide-in, 420px overlay) ═══ */}
      <ContactDrawer
        open={contactDrawerOpen}
        conversation={conversation}
        dealId={latestDealId}
        onClose={() => setContactDrawerOpen(false)}
        onNavigate={onNavigate}
      />

      {/* ═══ Activity drawer — conversation-scoped timeline ═══
          420px slide-in, opened from the header Activity button.
          Uses `buildContactActivity` so the stream includes every
          Inquiry this contact ever had + the seeded lifecycle moments
          between them. Grouped by Inquiry (collapsible) so a VIP's
          years of history stay readable. */}
      <ConversationActivityDrawer
        open={activityDrawerOpen}
        onClose={() => setActivityDrawerOpen(false)}
        contactName={
          conversation
            ? contactsData.find((c) => c.id === conversation.contactId)?.name
            : undefined
        }
        onNavigate={onNavigate}
      />

      {/* ═══ Files & media gallery (420px slide-in) ═══
          Every photo / document / voice note / cert in the thread,
          reusing AttachmentCard so each renders with its real preview +
          open affordance. Mirrors the ContactDrawer overlay pattern. */}
      {filesGalleryOpen && (
        <>
          <div
            className="absolute inset-0 z-30 bg-black/10"
            onClick={() => setFilesGalleryOpen(false)}
            aria-label="Close files gallery"
          />
          <div
            className="absolute top-0 right-0 bottom-0 z-40 w-[420px] bg-white border-l border-gray-200 shadow-2xl flex flex-col"
            style={{ transition: "transform 180ms ease-out" }}
            role="dialog"
            aria-modal="true"
            aria-label="Files and media in this conversation"
          >
            <div className="shrink-0 px-4 py-3 border-b border-gray-200 flex items-center gap-2">
              <span aria-hidden="true">📎</span>
              <span className="text-[13px] font-semibold text-gray-900">
                Files &amp; media
              </span>
              <span className="text-[11px] text-gray-400 tabular-nums">
                {threadAttachments.length}
              </span>
              <button
                onClick={() => setFilesGalleryOpen(false)}
                className="ml-auto w-6 h-6 inline-flex items-center justify-center rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 text-[16px] leading-none"
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {threadAttachments.length === 0 ? (
                <div className="text-[11px] text-gray-400 m-auto">
                  No files in this thread yet.
                </div>
              ) : (() => {
                /* Media viewer — section the thread's files: a photo/video
                   thumbnail grid, a compact document list, voice players.
                   Uses the AttachmentCard helpers so classification + open
                   URLs match the in-feed cards exactly. */
                const media = threadAttachments.filter((a) => {
                  const k = attKind(a);
                  return k === "image" || k === "video";
                });
                const voice = threadAttachments.filter((a) => attKind(a) === "audio");
                const docs = threadAttachments.filter((a) => {
                  const k = attKind(a);
                  return k !== "image" && k !== "video" && k !== "audio";
                });
                const head = (t: string, n: number) => (
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1.5">
                    {t} <span className="tabular-nums">{n}</span>
                  </div>
                );
                return (
                  <div className="flex flex-col gap-5">
                    {media.length > 0 && (
                      <section>
                        {head("Photos & video", media.length)}
                        <div className="grid grid-cols-3 gap-1.5">
                          {media.map((a, i) => {
                            const src = attImageSrc(a);
                            return (
                              <button
                                key={a.id ?? a.fileName ?? i}
                                type="button"
                                onClick={() => openAttachment(a)}
                                title={attName(a)}
                                className="block aspect-square rounded-md overflow-hidden bg-gray-100 border border-gray-200 hover:border-gray-300 transition-colors"
                              >
                                {src ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={src} alt={attName(a)} className="w-full h-full object-cover" />
                                ) : (
                                  <span className="w-full h-full flex items-center justify-center text-[9px] text-gray-400 px-1 text-center break-all leading-tight">
                                    {attName(a)}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    )}
                    {docs.length > 0 && (
                      <section>
                        {head("Documents", docs.length)}
                        <div className="rounded-lg border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                          {docs.map((a, i) => {
                            const nm = attName(a);
                            const ext = nm.includes(".")
                              ? nm.slice(nm.lastIndexOf(".") + 1).toUpperCase().slice(0, 4)
                              : attKind(a).toUpperCase();
                            return (
                              <button
                                key={a.id ?? nm ?? i}
                                type="button"
                                onClick={() => openAttachment(a)}
                                className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left hover:bg-gray-50 transition-colors"
                              >
                                <span className="text-[8px] font-semibold leading-none px-1 py-[2px] rounded bg-gray-100 text-gray-500 shrink-0">
                                  {ext}
                                </span>
                                <span className="text-[11px] text-gray-700 truncate flex-1 min-w-0">{nm}</span>
                                <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                                  {formatBytes(a.sizeBytes)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    )}
                    {voice.length > 0 && (
                      <section>
                        {head("Voice notes", voice.length)}
                        <div className="flex flex-col gap-2">
                          {voice.map((a, i) => (
                            <AttachmentCard key={a.id ?? a.fileName ?? i} att={a} />
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </>
      )}

      {/* ═══ In-app attachment viewer (docked side panel) ═══
          Opens over the conversation when a chip or a Files-gallery item is
          clicked. Pages across every file in the thread. Never a new tab. */}
      {viewerIndex !== null && threadAttachments.length > 0 && (
        <AttachmentViewer
          key={viewerIndex}
          attachments={threadAttachments}
          startIndex={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onReply={(mid) => {
            const msg = messages.find((m) => m.id === mid);
            if (msg && classifyMessage(msg).clientVisible) handleReplyToClient(msg);
          }}
          onComment={(mid) => {
            const msg = messages.find((m) => m.id === mid);
            if (msg && classifyMessage(msg).clientVisible) handleCommentInternal(msg);
          }}
          filingFor={(a) => {
            /* Until the durable overlay has hydrated, an already-filed item
               reads as unfiled — offering "File this" then invites a silent
               double-file. No affordance beats a wrong one. */
            if (!filing.ready) return null;
            const fid = filingIdOf(a);
            const it = fid ? filingItemById.get(fid) : undefined;
            if (!it) return null; // outbound / non-message / no exact key → not fileable here
            return {
              filed: it.filed,
              filedTo: it.filing ? filedWhereLabel(it.filing) : undefined,
              open: () => setFilingTargetId(it.id),
            };
          }}
        />
      )}

      {/* ═══ Filing drawer (conversation-level "File this") ═══
          Same 420px promote-on-confirm drawer as the needs-filing tray, scoped
          to this panel (the root is `relative`, like ContactDrawer). The
          viewer closes when it opens — the drawer carries its own preview.
          Gated on !filed: the target re-derives LIVE, so a filing that lands
          meanwhile (teammate / auto-filer) unmounts the drawer instead of
          letting a stale confirm overwrite the newer record. */}
      {filingTarget && !filingTarget.filed && (
        <ConversationFilingDrawer
          item={filingTarget}
          onClose={() => setFilingTargetId(null)}
          onFile={async (draft) => {
            const where = filedWhereLabel(draft);
            const id = filingTarget.id;
            setFilingTargetId(null); // optimistic close — the chat stays put
            try {
              await filing.fileItem(id, draft);
              toast.show(`Filed to ${where || "client"}`);
            } catch {
              toast.show("Couldn't file — please try again");
            }
          }}
        />
      )}

      {/* ═══ Split-deal dialog (phase 8) ═══
          Only mounted when a deal is present — the button upstream is
          disabled otherwise, but the guard here protects against stale
          state during conversation switches. */}
      {deal && (
        <SplitDealDialog
          open={splitDialogOpen}
          onClose={() => setSplitDialogOpen(false)}
          sourceDeal={{
            id: deal.id,
            title: deal.title,
            entity: deal.entity,
            type: deal.type,
            value: deal.value,
            stage: deal.stage,
          }}
          conversationId={conversation.id}
          createdByUserId={store.currentUserId}
          onSplit={() => {
            /* The store action already posts the internal system message
               that narrates the split; nothing more needed here. The chat
               auto-refreshes because conversationMessages changed. */
          }}
        />
      )}
      </div>
      {/* ═══ Copilot rail (v3 phase 6) ═══
          Mounted inline to the right of the main column when open.
          320px fixed width — main column gets the remaining flex-1
          space. Collapsed when user toggled it off or viewport is
          below the 1440px default-open threshold. */}
      {copilotOpen && (() => {
        /* Same inbound-context derivation the main composer uses, so
           the rail's quick-reply pills stay in sync. */
        const latestClientMsg = latestClientVisibleInbound(messages);
        const inboundKind = latestClientMsg?.aiTags?.kind;
        const inboundConfidence = latestClientMsg?.aiTags?.confidence;
        return (
          <ErrorBoundary label="Copilot rail">
            {/* Below the fit width the rail overlays the right edge (with
                a scrim to dismiss) instead of squeezing the thread; at
                fit width it sits inline in the flex row as before. */}
            {railOverlay && (
              <div
                className="absolute inset-0 z-20 bg-black/20"
                onClick={toggleCopilot}
                aria-hidden="true"
              />
            )}
            <div
              className={
                railOverlay
                  ? "absolute right-0 top-0 bottom-0 z-20 shadow-xl flex"
                  : "contents"
              }
            >
            <CopilotRail
              conversation={conversation}
              onClose={toggleCopilot}
              onNavigate={onNavigate}
              onJumpToMessage={jumpToStreamMessage}
              onApproveDraft={handleApproveAI}
              onRejectDraft={handleRejectAI}
              onEditDraft={handleEditAI}
              latestInboundKind={inboundKind}
              latestInboundConfidence={inboundConfidence}
              draftActive={Boolean(activeDraft)}
              onDraftRequest={handleShortDraftRequest}
              /* Next-move card — the SAME resolved auto-draft the composer
                 pin shows (one resolveAutoDraft call, one consumed-key
                 discipline; decision 8). Prepare routes through the
                 existing edit path (prefills the REAL composer — never a
                 send); Dismiss routes through the existing reject path,
                 so acting from either surface clears both. */
              autoDraft={
                activeDraft?.source === "auto"
                  ? {
                      body: activeDraft.result.body,
                      why: activeDraft.result.whyThisWording,
                      isDemo: activeDraft.result.isDemo,
                      chipLabel: activeDraft.chipLabel,
                    }
                  : null
              }
              onPrepareAutoDraft={handleEditDraft}
              onDismissAutoDraft={handleRejectDraft}
              /* Proactive proposals (chase / offer / movement) — the rail
                 derives them fresh from these real inputs; only operator
                 actions persist. Prepare routes through the panel so it
                 lands in the REAL composer / a real draft document. */
              outstandingAsks={outstandingAsks}
              metaQuestions={metaQuestions}
              linkedInquiry={
                deal ? { id: deal.id, title: deal.title, stage: deal.stage } : null
              }
              onPrepareProposal={handleProposalPrepare}
              onDismissProposal={handleProposalDismiss}
              preparingProposalKey={preparingProposalKey}
              /* The To-answer checklist lives in the rail now — grounded
                 facts + insert route to the SAME composer as the counter
                 popover (copilot-adaptive-panel decision 6). */
              askFacts={askFactsByKey}
              onInsertSnippet={(t) => replyBoxRef.current?.insertSnippet(t)}
              /* Trading agent proposals (want / stock / sighting / relay) —
                 fetched for this conversation, rendered below the client-derived
                 proposals. Every action is prepare-only. */
              tradeProposals={tradeProposals}
              tradeCardActions={tradeCardActions}
            />
            </div>
          </ErrorBoundary>
        );
      })()}

    </div>
    </ThreadSignedUrlContext.Provider>
  );
}

function MenuItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left px-3 py-2 text-[11px] text-gray-700 hover:bg-gray-50 transition-colors"
    >
      {label}
    </button>
  );
}

/* ─── TrustToggleRow ───
   Compact two-state pill row used inside the kebab menu to flip a single
   release-trust flag. Shows the current position (left = default, right
   = auto/one-click) with the active segment inked. The whole row is
   clickable; clicking anywhere toggles. */
function TrustToggleRow({
  label,
  leftLabel,
  rightLabel,
  active,
  onToggle,
}: {
  label: string;
  leftLabel: string;
  rightLabel: string;
  active: "left" | "right";
  onToggle: () => void;
}) {
  return (
    <button
      onClick={onToggle}
      className="w-full flex items-center gap-2 px-3 py-1.5 text-[11px] text-gray-700 hover:bg-gray-50 transition-colors"
    >
      <span className="text-gray-500">{label}</span>
      <span className="ml-auto inline-flex rounded border border-gray-200 overflow-hidden">
        <span
          className={`px-1.5 py-0.5 text-[9px] font-medium ${
            active === "left"
              ? "bg-gray-900 text-white"
              : "bg-white text-gray-400"
          }`}
        >
          {leftLabel}
        </span>
        <span
          className={`px-1.5 py-0.5 text-[9px] font-medium border-l border-gray-200 ${
            active === "right"
              ? "bg-gray-900 text-white"
              : "bg-white text-gray-400"
          }`}
        >
          {rightLabel}
        </span>
      </span>
    </button>
  );
}

/* ═══ SenderStandingChip — the WHO axis on the thread header ═══
   Brief inbox-sender-standing (2026-07-08). Known / promo chips show WHY
   (the reasons come from the same helper that made the call, so label and
   explanation can't drift) and flip in one click; "new" renders nothing —
   no badge for strangers, the triage banner is their surface. A flip
   persists sticky (origin human); "Let AI decide" clears back to auto. */
function SenderStandingChip({
  value,
  partnerGrade,
  reasons,
  humanSet,
  onFlip,
}: {
  value: SenderStandingValue;
  partnerGrade: boolean;
  reasons: string[];
  humanSet: boolean;
  onFlip: (v: SenderStandingValue | null) => void;
}) {
  const [open, setOpen] = useState(false);
  if (value === "new") return null;
  const label =
    value === "known" ? (partnerGrade ? "Partner" : "You know them") : "Promo sender";
  /* Emerald IS the canonical partner tone (ui/shared/RoleChip) — this chip was
     the surface that already had it right; the pink and grey Partners on the
     other three surfaces moved to match it, not the other way round. A promo
     sender is not a role at all, so it keeps its own quiet grey. */
  const tone =
    value === "known"
      ? "text-emerald-700 border-emerald-300 hover:bg-emerald-50"
      : "text-gray-500 border-gray-300 hover:bg-gray-100";
  const opts: Array<{
    v: SenderStandingValue | null;
    label: string;
    hint: string;
    active: boolean;
  }> = [
    {
      v: "known",
      label: "Someone you know",
      hint: "No doubt banner; promos set aside quietly",
      active: value === "known" && humanSet,
    },
    {
      v: "promo_only",
      label: "Promo sender",
      hint: "Blasts file to Noise silently, stay searchable",
      active: value === "promo_only" && humanSet,
    },
    {
      v: null,
      label: "Let AI decide",
      hint: "Re-reads the relationship from your history",
      active: !humanSet,
    },
  ];
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className={`text-[9px] font-bold border rounded px-1 ${tone}`}
        title="How this sender is treated — click to change"
      >
        {label}
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-10"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div className="absolute left-0 top-full mt-1 z-20 w-64 bg-white border border-gray-200 rounded-lg shadow-lg p-2">
            <div className="text-[10px] font-semibold text-gray-700 px-1">
              How this sender is treated
            </div>
            {reasons.length > 0 && (
              <div className="text-[10px] text-gray-500 px-1 mt-0.5">
                {reasons.join(" · ")}
                {humanSet ? "" : " — read from your history"}
              </div>
            )}
            <div className="mt-1.5 flex flex-col gap-0.5">
              {opts.map((o) => (
                <button
                  key={o.label}
                  type="button"
                  onClick={() => {
                    onFlip(o.v);
                    setOpen(false);
                  }}
                  className={`text-left px-2 py-1.5 rounded text-[11px] hover:bg-gray-50 ${
                    o.active ? "bg-gray-50 font-semibold text-gray-900" : "text-gray-700"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    {o.label}
                    {o.active && (
                      <span className="text-emerald-600 text-[10px]">✓</span>
                    )}
                  </span>
                  <span className="block text-[9.5px] text-gray-400 font-normal">
                    {o.hint}
                  </span>
                </button>
              ))}
            </div>
            <div className="text-[9px] text-gray-400 px-1 mt-1 border-t border-gray-100 pt-1">
              The doubt banner only asks about brand-new senders.
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ═══ TriageBanner — inline banner for flagged conversations ═══
   Brief §9, locked 2026-04-22. Shown above SingleStreamChat when the
   classifier has flagged the conversation as not-a-real-lead and the
   seller hasn't confirmed or overridden yet. Tone and actions vary by
   category. Disappears after the seller confirms — the row chip
   remains for history. */
function TriageBanner({
  conversation,
  onPromote,
  onDemote,
  onDecline,
  onUnsubscribe,
  onMute,
  onMarkSpam,
}: {
  conversation: import("@/data/conversations").Conversation;
  onPromote: () => void;
  onDemote: () => void;
  onDecline: () => void;
  onUnsubscribe: () => void;
  onMute: () => void;
  onMarkSpam: () => void;
}) {
  const isDoubt = conversation.category === "bs_lookalike";
  const [moreOpen, setMoreOpen] = useState(false);
  const tone = isDoubt
    ? "border-amber-200 bg-amber-50 text-amber-900"
    : "border-gray-200 bg-gray-50 text-gray-700";
  const title = isDoubt ? "AI doubt" : "Cold offer";
  /* Neutral "Move to Noise" button tone, matched to the banner colour. */
  const noiseTone = isDoubt
    ? "border-amber-300 text-amber-900 hover:bg-amber-100"
    : "border-gray-300 text-gray-800 hover:bg-gray-100";
  return (
    <div
      className={`shrink-0 border-b ${tone} px-4 py-1.5 flex items-center gap-3`}
      role="region"
      aria-label="Triage suggestion"
    >
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-semibold flex items-center gap-2">
          <span aria-hidden="true" className="inline-flex items-center [&_svg]:w-4 [&_svg]:h-4">{isDoubt ? "⚠" : icons.mail}</span>
          <span>{title}</span>
          <span className="text-[11px] font-normal opacity-60">
            · AI suggestion — your call
          </span>
        </div>
        {conversation.categoryReason && (
          <div className="text-[11px] leading-relaxed mt-1 opacity-90">
            {conversation.categoryReason}
          </div>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Primary neutral action — one tap, files to Noise with no reply.
            Never depends on a linked contact (unlike Mute), so it always
            works; the same shape on both variants keeps the calm-file path
            consistent. Replaces the cold-offer row that had no working
            move-to-Noise (its only noise path was Mute, which silently
            no-ops on an unlinked sender). */}
        <button
          type="button"
          onClick={onDemote}
          className={`px-2.5 py-1 text-[11px] font-medium rounded-md border bg-white ${noiseTone}`}
          title="File this to Noise without replying"
        >
          Move to Noise
        </button>
        <span className="w-px h-4 bg-current opacity-20 mx-0.5" aria-hidden="true" />
        <button
          type="button"
          onClick={onPromote}
          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50"
          title="Override the AI — treat as a real inquiry and set it up"
        >
          {isDoubt ? "Real lead →" : "Keep — it's real →"}
        </button>
        {/* Overflow — reply-based + destructive actions, one step back from
            the two everyday choices. Mirrors the header kebab pattern. */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setMoreOpen((p) => !p)}
            className="px-2 py-1 text-[13px] leading-none rounded-md border border-transparent hover:bg-black/5 text-current opacity-70"
            title="More actions"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
          >
            ⋯
          </button>
          {moreOpen && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => setMoreOpen(false)}
              />
              <div
                role="menu"
                className="absolute right-0 top-full mt-1 z-30 w-56 bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden py-1 text-gray-800"
              >
                {!isDoubt && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMoreOpen(false); onDecline(); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-gray-50"
                    >
                      <span className="block text-[11px] font-medium">Decline politely</span>
                      <span className="block text-[10px] text-gray-400">Send a signed decline, ask to be removed</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMoreOpen(false); onUnsubscribe(); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-gray-50"
                    >
                      <span className="block text-[11px] font-medium">Unsubscribe</span>
                      <span className="block text-[10px] text-gray-400">Request removal from their list · to Noise</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMoreOpen(false); onMute(); }}
                      className="w-full text-left px-3 py-1.5 hover:bg-gray-50"
                    >
                      <span className="block text-[11px] font-medium">Mute sender</span>
                      <span className="block text-[10px] text-gray-400">Silence future messages (needs a linked contact)</span>
                    </button>
                    <div className="my-1 border-t border-gray-100" />
                  </>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMoreOpen(false); onMarkSpam(); }}
                  className="w-full text-left px-3 py-1.5 hover:bg-red-50"
                >
                  <span className="block text-[11px] font-medium text-red-700">Mark real spam</span>
                  <span className="block text-[10px] text-red-400">Blocks the sender · hides the thread</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ═══ ConversationActivityDrawer ═══
   Right-side 420px slide-in that hosts the ActivityTimeline scoped to
   the current conversation's contact. One-way coupling: takes a
   contactName in, resolves every Inquiry for that contact, and mounts
   the shared timeline with `groupByInquiry` so each Inquiry renders
   as a collapsible block.
   Mirrors the ContactDrawer shell pattern (scrim + flex side panel +
   sticky header + flex body) so opening either drawer feels the same. */
function ConversationActivityDrawer({
  open,
  onClose,
  contactName,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  contactName: string | undefined;
  /** Route-level navigate (sidebar-style, e.g. "br-d-s" / "br-bank")
      so the drawer can route stone / journal links to the right
      Carats / Accounting screen. */
  onNavigate?: (id: string, filter?: string) => void;
}) {
  const leadsStore = useLeads();
  const draftsStore = useDraftDocuments();
  const workOrdersStore = useWorkOrderStore();
  const sprksNavigate = useSprksNavigate();

  if (!open) return null;

  const events = contactName
    ? buildContactActivity(contactName, {
        leads: leadsStore,
        drafts: draftsStore,
        workOrders: workOrdersStore,
      })
    : [];

  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="flex-1 bg-black/20" onClick={onClose} aria-hidden="true" />
      <div className="w-[420px] bg-white shadow-xl flex flex-col border-l border-gray-200">
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-gray-200 shrink-0">
          <span className="text-[12px] font-semibold text-gray-900">Activity</span>
          {contactName && (
            <span className="text-[10px] text-gray-500 truncate">· {contactName}</span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto text-[14px] text-gray-400 hover:text-gray-700 w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100"
            title="Close (Esc)"
          >
            ✕
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 bg-gray-50/30">
          <ActivityTimeline
            events={events}
            groupByInquiry
            emptyCopy={contactName ? `No activity yet with ${contactName}.` : "No activity."}
            onOpenLink={(link) => {
              /* Routing rules per link type:
                 - doc / wo / inquiry: existing NavTarget kinds (Documents,
                   Production, sf-pipe respectively)
                 - thread: scroll to message in conversation (in-place,
                   no nav) — handled by Inbox if/when we add a scroll
                   anchor; for now treated as no-op so the click feels
                   intentional but doesn't navigate away
                 - journal: route to BR Accounting (entity TBD by id;
                   default br-bank as the catch-all entity ledger)
                 - stone: BR Singles (BR is the only entity that holds
                   stones today)
                 - cert / policy / tracking: external — open in new tab
                 - note / flag: inline-only, no nav (the EventDetailPanel
                   already shows them) */
              switch (link.type) {
                case "doc":      sprksNavigate({ kind: "doc", id: link.id }); break;
                case "wo":       sprksNavigate({ kind: "workorder", id: link.id }); break;
                case "inquiry":  sprksNavigate({ kind: "inquiry", id: link.id }); break;
                case "stone":    onNavigate?.("br-d-s"); break;
                case "journal":  onNavigate?.("br-bank"); break;
                case "tracking":
                case "cert":
                case "policy": {
                  /* External / file-based links — open in new tab when
                     a URL is supplied. Otherwise fall back to a toast
                     so the user knows the action registered. */
                  const url = (link as { url?: string }).url;
                  if (url) window.open(url, "_blank", "noopener,noreferrer");
                  break;
                }
                case "thread":
                case "note":
                case "flag":
                  /* Inline-only — no navigation. */
                  break;
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
