"use client";

/* ═══ SingleStreamChat — one chronological scroll, visual lanes ═══
   Per brief: src/docs/briefs/inbox-v3-copilot.md §2 decision 2 + §3.4.

   Replaces the Phase 5 DualTrackChat (two tabs: Client / Team). The
   mental model there — write in one tab, context scrolls away in the
   other — broke the seller's flow. The v3 brief takes the opposite
   stance: ONE stream, visual lanes distinguish who-sees-what.

   Lane conventions (implemented by the bubble components themselves
   in MessageBubble.tsx; this wrapper just picks the right variant):
     - Client inbound   — gray avatar, left-aligned body, no gutter
     - Client outbound  — colored avatar, right-aligned body, no gutter
     - Team note        — amber left gutter + "TEAM" chip
     - AI proposal      — violet left gutter + AI icon
     - System event     — thin horizontal divider (full width)

   Behaviour preserved from DualTrackChat:
     - Auto-scroll to bottom on new messages
     - `onShowSource(id)` scrolls to + highlights the source of a
       released message (used by MessageBubble's "↷ source" link)
     - Click-through handlers for Release / Approve AI / Edit AI /
       Reject AI stay the same shape so ConversationPanel didn't need
       to change its handler wiring.

   Day dividers: inserted between messages whose local date differs
   from the previous. Sticky within the scroll area so you can tell
   what date cluster you're reading. */

import {
  Fragment,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { MessageBubble, PhotoAlbumBubble } from "@/ui/desk/conversation/MessageBubble";
import { PhoneCallCostProvider } from "@/ui/desk/conversation/PhoneCallCostContext";
import { isPlainMedia } from "@/ui/desk/conversation/MediaMosaic";
import {
  historyScrollAction,
  shouldLoadOlderMessages,
  type MessageEdge,
} from "@/ui/desk/conversation/scrollHistory";
import { useDeskSelector, shallowEqualDesk } from "@/ui/desk/DeskStore";
import { useMeasuredWindow } from "@/ui/desk/windowingHooks";
import { buildIndexLookup } from "@/logic/desk/windowing";
import { useMessages } from "@/logic/stores/messagesStore";
import { groupParticipantKey, isGroupConversation } from "@/lib/inbox/groupName";
import { resolveConversationContact } from "@/logic/desk/resolveConversationContact";
import { classifyMessage } from "@/logic/desk/classifyMessage";
import { getNoisePatterns } from "@/lib/inbox/noisePatterns";
import { ConversationEventRail } from "@/ui/desk/conversation/ConversationEventRail";
import { usePendingStatusMap } from "@/lib/supabase/usePendingStatusMap";
import {
  retryPendingMessage,
  discardPendingMessage,
  enqueueOutbound,
  fetchPendingForConversation,
  type OutboundChannel,
} from "@/lib/supabase/pendingMessagesRepo";
import {
  getLocalSendFailure,
  clearLocalSendFailure,
  markLocalSendFailure,
} from "@/lib/supabase/localSendFailures";
import {
  setMessageStar,
  softDeleteComment,
  restoreComment,
  resolveMessageUuid,
} from "@/lib/supabase/inboxRepo";
import {
  fetchReactionsForConversation,
  subscribeToReactions,
  setMyReaction,
  type MessageReactionRow,
} from "@/lib/supabase/messageReactionsRepo";
import {
  fetchHiddenMessageIds,
  hideMessageForOperator,
  unhideMessageForOperator,
  subscribeToHides,
  fetchRevokesForConversation,
  requestWhatsAppRevoke,
  subscribeToRevokes,
  type MessageRevokeRow,
} from "@/lib/supabase/messageDeleteRepo";
import type { ReactionBadge } from "@/ui/desk/conversation/MessageActions";
import { useUndo } from "@/ui/chrome/UndoStore";
import { uploadOutboundAttachments } from "@/lib/storage/outboundAttachmentUpload";

/** Outbox entries (a send whose queue-insert failed) ride the same banner as
 *  DB dead-letters but carry no DB row — their synthetic id is `local-fail:<id>`. */
const LOCAL_FAIL_PREFIX = "local-fail:";
import { useToast } from "@/ui/Toast";
import { ChannelIcon } from "@/ui/Icons";
import { confirmDialog } from "@/ui/confirm";
import {
  computeSetAsideRuns,
  computeCallRuns,
  callFoldRowFromEvent,
  hasAnyNavigableEntityRef,
  type Attachment,
  type Conversation,
  type Message,
  type SetAsideFoldRow,
  type SetAsideRun,
  type CallRun,
} from "@/data/conversations";

type SingleStreamChatProps = {
  messages: Message[];
  /** Required for the event rail — used to key per-conversation
      "hidden events" preferences in localStorage. */
  conversationId: string;
  /** The conversation row itself — threaded through so per-message
      bubbles can fall back to `conversation.unlinkedSender` for name +
      initials when the message's `fromContactId` doesn't resolve to a
      linked Contact. Optional so legacy call sites compile. */
  conversation?: Conversation;
  /** Release a team note to the client. `finalText` carries the edited,
      client-ready text from the two-click guard's confirm step; when
      absent the handler opens the full ReleaseDialog (More options). */
  onRelease?: (messageId: string, finalText?: string) => void;
  /** Cleaned, client-ready version of a team note — shown editable on the
      first click of the release guard so the operator sees what goes out. */
  releaseDraftFor?: (messageId: string) => string;
  onApproveAI?: (messageId: string) => void;
  onEditAI?: (messageId: string) => void;
  onRejectAI?: (messageId: string) => void;
  /** Open a ticket/deal when its inline origin chip is clicked on the
      message that spawned it. Scoped the same way as `onRelease`:
      ConversationPanel owns the navigation, the chat just fires the id. */
  onOpenDeal?: (dealId: string) => void;
  /** Click an entity-ref chip on a message card — jumps to the linked
      stone / inquiry / document / appointment. Bubbles via MessageBubble
      to the ClientBubble soft card. Smart Chat 2026-05-28. */
  onEntityClick?: (
    kind: "stone" | "inquiry" | "document" | "appointment",
    id: string,
  ) => void;
  /** Open an attachment in the in-app viewer (docked panel, paged across the
      whole thread). ConversationPanel owns the viewer + the signed file list;
      the chat just fires the clicked attachment. */
  onOpenAttachment?: (att: Attachment) => void;
  /** Quote-reply — fired when the operator picks a specific message to
      answer (hover "↩ Reply" on a bubble). ConversationPanel holds the
      reply target + feeds the composer; the stream just reports which
      message was chosen. The quoted snippet on each bubble is resolved
      here from `inReplyToMessageId`. */
  onReply?: (message: Message) => void;
  /** "Comment on this" on a client message — start an internal team note
      anchored to it (composer flips to team mode, message pinned as `re:`).
      Distinct from onReply, which answers the client. */
  onCommentInternal?: (message: Message) => void;
  /** Forward one message (or a photo-album run) to a buyer — opens the
      pass-to-buyer dialog scoped to that message's files + text. */
  onForwardMessage?: (messages: Message[]) => void;
  /** Send one message into a Team room (internal channel). */
  onSendToTeamRoom?: (message: Message) => void;
  /** A cross-section deep-link is landing on this message id. While set, the
      auto-scroll-to-bottom is suppressed so it doesn't fight the external
      scroll-to-target (InboxV2.scrollToMessageWhenReady) — otherwise the
      thread yanks to the newest message just as the jump tries to center the
      target. Null/absent on a normal open. */
  scrollToMessageId?: string | null;
  /** Lets a SIBLING surface (e.g. the CopilotRail, rendered outside this
      component) trigger this thread's fold-aware reveal-and-scroll. Called once
      with the stable handler so a jump to a message that sits inside a collapsed
      call/set-aside fold expands the fold first — instead of landing on the
      hidden zero-height anchor behind the pill. */
  registerShowSource?: (fn: (id: string) => void) => void;
};

/* Centered hairline row shared by the set-aside fold line and its
   "Set aside again" take-back — one component so the two can't drift. */
function FoldRule({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 my-1.5" title={title}>
      <div className="flex-1 h-px bg-gray-200" />
      {children}
      <div className="flex-1 h-px bg-gray-200" />
    </div>
  );
}

/* Collapsed "N calls" pill (2026-07-21) — the Signal-inspired chip that folds
   a back-to-back stretch of call logs (phone + WhatsApp together). Centered
   like the call cards it stands in for; one click expands the whole run. A run
   holding any MISSED call flags red even collapsed, so an unanswered caller is
   never hidden by the fold. */
function CallFoldPill({ run, onExpand }: { run: CallRun; onExpand: () => void }) {
  return (
    <div className="flex justify-center my-2">
      <button
        type="button"
        onClick={onExpand}
        aria-expanded={false}
        title={`Show ${run.total} calls`}
        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-gray-200 bg-gray-50 text-[11px] text-gray-600 hover:bg-gray-100 transition-colors"
      >
        {/* Neutral phone glyph — the run can mix phone + WhatsApp calls, so it
            deliberately does NOT wear either channel's colour. */}
        <span
          className="inline-flex items-center leading-none text-gray-500"
          aria-hidden="true"
        >
          <svg
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            viewBox="0 0 14 14"
          >
            <path d="M2.5 2.5h2.5l1.2 3-1.2 1.2a7 7 0 0 0 2.3 2.3l1.2-1.2 3 1.2v2.5a1 1 0 0 1-1 1A9 9 0 0 1 1.5 3.5a1 1 0 0 1 1-1z" />
          </svg>
        </span>
        <span className="font-medium tabular-nums">{run.total} calls</span>
        {run.missedCount > 0 && (
          <span className="inline-flex items-center gap-1 text-red-600">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
            <span className="font-medium tabular-nums">{run.missedCount} missed</span>
          </span>
        )}
        <svg
          className="text-gray-400"
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
    </div>
  );
}

/* The per-row check circle shown in select mode — sits over the avatar
   gutter so it never covers the words. */
function SelectDot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`absolute left-0 top-2 z-20 flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${
        on
          ? "border-accent bg-accent text-white"
          : "border-gray-300 bg-white text-transparent"
      }`}
    >
      ✓
    </span>
  );
}

/* Banner shown above the chat when one or more outbound messages have
   landed in the dead-letter bucket. The worker tried 5 times and gave
   up; the operator must Retry (re-queue) or Discard (drop). Without
   this, failed sends are silent — a real reputation hit. */
function DeadLetterBanner({
  failed,
  toast,
  onResendLocal,
}: {
  failed: Array<{ id: string; channel: string; last_error: string | null }>;
  toast: ReturnType<typeof useToast>;
  /** Resend an outbox entry (no DB row) — handled by the parent, which can
   *  reach the message body. DB dead-letters re-queue inline by row id. */
  onResendLocal: (msgId: string) => void | Promise<void>;
}) {
  if (failed.length === 0) return null;
  return (
    <div className="mx-4 my-2 border border-red-200 bg-red-50 text-red-800 rounded-lg p-2.5 text-[12px] space-y-1.5">
      {failed.slice(0, 3).map((f) => (
        <div key={f.id} className="flex items-start gap-2">
          <ChannelIcon channel={f.channel} mode="badge" tinted={false} className="mt-[3px]" />
          <div className="flex-1 min-w-0">
            <div className="text-[11px] text-red-700 truncate" title={f.last_error ?? "unknown error"}>
              Failed to send — {f.last_error?.slice(0, 100) ?? "no detail returned"}
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              if (f.id.startsWith(LOCAL_FAIL_PREFIX)) {
                await onResendLocal(f.id.slice(LOCAL_FAIL_PREFIX.length));
                return;
              }
              const ok = await retryPendingMessage(f.id);
              toast.show(ok ? "Re-queued — worker will retry" : "Retry failed", ok ? "success" : "warn");
            }}
            className="px-2 py-0.5 text-[10px] font-medium text-white bg-red-600 rounded hover:bg-red-700 shrink-0"
          >
            {f.id.startsWith(LOCAL_FAIL_PREFIX) ? "Resend" : "Retry"}
          </button>
          {/* Discard only for real DB dead-letters. An outbox entry (never
              queued) has no honest "discarded" state — clearing it would revert
              the message to the default sent ✓. So it can only be resent (or it
              ages out via the TTL); a future remove-message path could restore
              a true discard. */}
          {!f.id.startsWith(LOCAL_FAIL_PREFIX) && (
            <button
              type="button"
              onClick={() => {
                confirmDialog({
                  title: "Discard this message?",
                  body: "It will never be sent.",
                  tone: "red",
                  confirmLabel: "Discard",
                  onConfirm: async () => {
                    const ok = await discardPendingMessage(f.id);
                    toast.show(ok ? "Discarded" : "Discard failed", ok ? "success" : "warn");
                  },
                });
              }}
              className="px-2 py-0.5 text-[10px] font-medium text-red-700 bg-white border border-red-300 rounded hover:bg-red-100 shrink-0"
            >
              Discard
            </button>
          )}
        </div>
      ))}
      {failed.length > 3 && (
        <div className="text-[10px] text-red-700">+{failed.length - 3} more failed messages</div>
      )}
    </div>
  );
}

export function SingleStreamChat({
  messages,
  conversationId,
  conversation,
  onRelease,
  releaseDraftFor,
  onApproveAI,
  onEditAI,
  onRejectAI,
  onOpenDeal,
  onEntityClick,
  onOpenAttachment,
  onReply,
  onCommentInternal,
  onForwardMessage,
  onSendToTeamRoom,
  scrollToMessageId,
  registerShowSource,
}: SingleStreamChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  /* Message ids the operator explicitly navigated to (↷ source / event-rail
     jump). A set-aside fold containing one renders open for the REST OF THIS
     SESSION — no persisted write (peeking at context must not restructure
     the thread durably), and no stale-snapshot problem (the partition memo
     below reads this state directly, so it always sees current folds). */
  const [jumpRevealedIds, setJumpRevealedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  /* Call-fold expansion — the first-message ids of the "N calls" runs the
     operator has clicked open. Session-only local state (like jumpRevealedIds,
     never a persisted write): a folded stretch of calls is presentation, and
     peeking at it must not restructure the thread durably. */
  const [expandedCallRunIds, setExpandedCallRunIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  /* Live pending-status map for the active conversation. Drives the
     per-message "sending…/sent/failed" chip in MessageBubble and the
     dead-letter banner above the chat. */
  const toast = useToast();
  const pendingMap = usePendingStatusMap(conversationId);
  /* Store access is read-only here — used to resolve each message's
     attachments (same fallback as MessageBubble) when grouping a photo
     burst into one album. No mutation; grouping is purely visual. */
  const store = useDeskSelector(
    (c) => ({
      currentUserId: c.currentUserId,
      updateConvMessage: c.updateConvMessage,
      inquiries: c.inquiries,
      contacts: c.contacts,
      getAttachmentsForMessage: c.getAttachmentsForMessage,
      setPromoUnmuted: c.setPromoUnmuted,
    }),
    shallowEqualDesk,
  );
  const msgs = useMessages();

  /* Force a fresh message load for this thread — the Retry affordance on the
     error state, and the quiet stale-hint's re-check. force:true skips the
     already-current short-circuit and re-runs the timeout+retry fetch. */
  const forceReloadMessages = () => {
    const uuid =
      (conversation as { uuid?: string } | undefined)?.uuid ?? conversationId;
    const lastAt = (conversation as { lastMessageAt?: string } | undefined)
      ?.lastMessageAt;
    void msgs.loadConversationMessages(conversationId, uuid, lastAt, {
      force: true,
    });
  };

  /* ── Older-history paging (WhatsApp full history, 2026-07-27) ─────────────
     A top-scroll loads the next stored page from Supabase; when the database
     is drained on a WhatsApp thread, ask the linked device for one ON_DEMAND
     page and briefly poll for its arrival. Viewport positioning for the
     prepend is handled by the edge-aware growth effect below (windowing-
     aware) — this block only fetches. */
  const loadingOlderRef = useRef(false);
  /* Which conversation the in-flight older-load belongs to — the spinner and
     the remote poll must not leak across a thread switch (the poll can outlive
     one). */
  const [loadingOlderUuid, setLoadingOlderUuid] = useState<string | null>(null);
  const activeUuidRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    activeUuidRef.current = conversation?.uuid;
  }, [conversation?.uuid]);
  /* Conversations whose linked phone already answered "no more history" — do
     not re-ask WhatsApp (and re-poll for 12s) on every further top-scroll. A
     reload clears the memo, so newly-crawlable history is picked up again. */
  const remoteDrainedRef = useRef<Set<string>>(new Set());
  /* A page that DIDN'T arrive inside the 12s poll window is not proof the
     phone has nothing — the worker is allowed to take minutes, and media takes
     longer still. Treating that silence as "drained" locks the thread out of
     history for the rest of the session even though the page may land seconds
     later. So an unanswered request only earns a cool-off: the thread stops
     re-asking for a minute, then becomes askable again (Codex ship-gate,
     2026-07-28). Only an explicit exhausted answer drains it for good. */
  const remoteQuietUntilRef = useRef<Map<string, number>>(new Map());
  const REMOTE_QUIET_MS = 60_000;
  /* Consecutive rounds that asked the phone and got nothing. Three of them is
     the terminal signal — the thread joins remoteDrainedRef and stops asking
     for the rest of the session. */
  const remoteEmptyRoundsRef = useRef<Map<string, number>>(new Map());
  const REMOTE_EMPTY_ROUNDS_MAX = 3;
  /* The thread's oldest loaded row as of the last gesture — the cursor-order
     identity the poll below already trusts. Comparing it across gestures is
     what makes a realtime-delivered page visible as progress. */
  const lastOldestKeyRef = useRef<Map<string, string>>(new Map());
  /* Threads already toasted about a failed phone request this session — the
     failure stays honest (one visible warning) without re-toasting on every
     further scroll gesture while a line is down. The request itself IS retried
     per gesture, so a re-paired line recovers without a reload. */
  const remoteFailWarnedRef = useRef<Set<string>>(new Set());

  const loadOlderAtTop = useCallback(async () => {
    if (loadingOlderRef.current || messages.length === 0) return;
    const uuid = conversation?.uuid;
    if (!uuid) return;

    loadingOlderRef.current = true;
    setLoadingOlderUuid(uuid);
    try {
      const local = await msgs.loadOlderMessages(conversationId, uuid);
      /* Did the phone deliver a page since we last looked? Measured the SAME
         way the poll below measures it — by the thread's oldest row moving —
         and NOT by `loaded`. On the normal path realtime hydrates a late page
         into the store before this gesture runs, so this call re-reads state
         that already contains it and honestly reports `loaded: 0` while the
         oldest row has clearly moved. Keying on `loaded` therefore misses
         exactly the deliveries this check exists to catch, and three slow-but-
         successful pages could still shut the thread down (Codex ship-gate
         rounds 3 + 4). Real progress clears the streak AND lifts the terminal
         marker: the thread only earned it through slow answers, never through
         the phone saying it had nothing left. */
      const seenOldest = lastOldestKeyRef.current.get(uuid);
      const movedOldest =
        local.oldestKey != null && seenOldest != null && local.oldestKey !== seenOldest;
      if (local.oldestKey != null) lastOldestKeyRef.current.set(uuid, local.oldestKey);
      if (local.loaded > 0 || movedOldest) {
        remoteEmptyRoundsRef.current.delete(uuid);
        remoteDrainedRef.current.delete(uuid);
        remoteQuietUntilRef.current.delete(uuid);
      }
      if (
        local.databaseExhausted &&
        !remoteDrainedRef.current.has(uuid) &&
        (remoteQuietUntilRef.current.get(uuid) ?? 0) <= Date.now() &&
        conversation?.primaryChannel === "whatsapp" &&
        conversation.connectionId
      ) {
        const response = await fetch(
          `/api/worker/wa/history/${encodeURIComponent(conversation.connectionId)}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ conversation_id: uuid }),
          },
        );
        /* 202 = this thread's request was accepted. A 409 does NOT mean that:
           the line has ONE crawler, and it answers 409 when it is busy on
           another conversation, when its socket is reconnecting, and when the
           cursor was rejected. None of those asked WhatsApp anything for THIS
           thread, so none may count toward the empty-round streak that
           eventually stops asking — three transient 409s would otherwise lock a
           thread out of its own history until a reload. Only an explicit
           acceptance (a 409 that names this conversation, or says accepted)
           counts (Codex ship-gate rounds 1 + 3, 2026-07-28). */
        let notAccepted = false;
        if (response.status === 409) {
          const body = (await response.json().catch(() => null)) as
            | { reason?: unknown; conversation_id?: unknown; accepted?: unknown }
            | null;
          const namesThisThread =
            typeof body?.conversation_id === "string" && body.conversation_id === uuid;
          notAccepted = body?.accepted === false || !namesThisThread;
        }
        if (notAccepted) {
          /* Nothing to wait for and nothing to remember — leave the thread
             retryable and let the next gesture ask again. */
          return;
        }
        if (response.status === 202 || response.status === 409) {
          /* Progress = the thread's OLDEST row moved, not "the poll's own
             fetch returned rows" — on the normal path realtime hydrates the
             crawled page BEFORE the first poll, so the poll finds nothing new
             itself and `loaded` alone would misfile a delivered page as
             "phone has no more" (Codex review). */
          let gotPage = false;
          for (let attempt = 0; attempt < 8; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 1_500));
            /* The operator moved on — stop polling for a thread they left. */
            if (activeUuidRef.current !== uuid) return;
            const page = await msgs.loadOlderMessages(conversationId, uuid);
            if (
              page.loaded > 0 ||
              (page.oldestKey != null &&
                local.oldestKey != null &&
                page.oldestKey !== local.oldestKey)
            ) {
              gotPage = true;
              break;
            }
          }
          /* Nothing arrived inside the poll window. That is NOT proof the phone
             is out of history — only that it hasn't answered yet. Cool the
             thread off so scrolling doesn't re-ask every gesture, and let it
             become askable again shortly; the page may well land in between,
             in which case the local pages carry it and no request is needed. */
          if (!gotPage) {
            /* Bounded, not endless: a thread that goes three full rounds
               without a single row really has nothing more to give, and must
               reach a terminal state — otherwise an exhausted thread polls for
               12s and cools off for a minute over and over for the whole
               session (Codex ship-gate round 2). */
            const misses = (remoteEmptyRoundsRef.current.get(uuid) ?? 0) + 1;
            remoteEmptyRoundsRef.current.set(uuid, misses);
            if (misses >= REMOTE_EMPTY_ROUNDS_MAX) {
              remoteDrainedRef.current.add(uuid);
            } else {
              remoteQuietUntilRef.current.set(uuid, Date.now() + REMOTE_QUIET_MS);
            }
          } else {
            remoteEmptyRoundsRef.current.delete(uuid);
          }
        } else {
          /* The phone request FAILED (line down / not authorized / worker
             error). Silence here would be indistinguishable from "no older
             messages" — say it once per thread, and do NOT mark the thread
             drained (a later gesture retries, so a re-paired line recovers).
             Only while the operator is still ON this thread — the pane
             survives switches, and a late failure must not toast retry
             advice over an unrelated conversation. */
          if (
            activeUuidRef.current === uuid &&
            !remoteFailWarnedRef.current.has(uuid)
          ) {
            remoteFailWarnedRef.current.add(uuid);
            toast.show(
              "Couldn't ask the phone for older WhatsApp history — the line may be offline. Scroll up again to retry.",
              "warn",
            );
          }
        }
      }
    } catch (err) {
      console.warn("[SingleStreamChat] older history load failed", err);
      /* Same active-thread gate as above — no stale toast over another thread. */
      if (activeUuidRef.current === uuid) {
        toast.show(
          "Couldn't load older messages — check your connection and scroll up again to retry.",
          "warn",
        );
      }
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlderUuid(null);
    }
  }, [messages.length, conversation, conversationId, msgs, toast]);

  /* Resend an outbox entry (a send whose queue-insert failed) from its stored
     payload — works even after a reload when the message never reached the
     server. Reconcile first so an original that actually committed (response
     lost) isn't sent twice; clear before the await so a double-click can't. */
  const resendLocal = async (msgId: string) => {
    const lf = getLocalSendFailure(msgId);
    if (!lf) {
      toast.show("Nothing to resend", "warn");
      return;
    }
    clearLocalSendFailure(msgId);
    const existing = await fetchPendingForConversation(lf.conversationId);
    /* Only an IN-FLIGHT row (queued / claimed / sent) means "don't resend" — a
       failed/dead row is a prior failed attempt, so let the resend re-enqueue. */
    const inFlight = existing.find((r) => {
      const cid =
        r.metadata && typeof r.metadata === "object"
          ? (r.metadata as Record<string, unknown>).client_message_id
          : undefined;
      const mine = cid === msgId || r.visible_message_id === msgId;
      return (
        mine &&
        (r.status === "queued" || r.status === "claimed" || r.status === "sent")
      );
    });
    if (inFlight) {
      toast.show(
        inFlight.status === "sent" ? "Already sent" : "Already in the send queue",
        "success",
      );
      return;
    }
    /* Recover the files when the ORIGINAL send failed at the upload step: no
       stored paths were saved (lf.attachments is empty), but the data-URIs are
       still on the message row. Re-upload them so the resend actually carries
       the file(s) instead of silently going text-only — the whole point of
       marking it a failed send rather than delivering text without them. */
    let attachmentsToSend: unknown[] = lf.attachments ?? [];
    if (attachmentsToSend.length === 0) {
      const orig = messages.find((m) => m.id === msgId);
      const inline = (orig && Array.isArray(orig.attachments)
        ? orig.attachments
        : []) as Attachment[];
      if (inline.length > 0) {
        try {
          attachmentsToSend = await uploadOutboundAttachments(inline, lf.conversationId);
        } catch {
          markLocalSendFailure(lf);
          toast.show(
            "Still offline — couldn't upload the file(s). Try again once your connection is back",
            "warn",
          );
          return;
        }
      }
    }
    const queueId = await enqueueOutbound({
      conversationId: lf.conversationId,
      channel: lf.channel as OutboundChannel,
      targetHandle: lf.targetHandle,
      body: lf.body,
      attachments: attachmentsToSend,
      // Re-pin the SAME line the initial send used, so Resend doesn't drop to
      // the worker's first-connected fallback (= the wrong number) on a
      // multi-line thread. Undefined = no pin (fallback), as before.
      credentialId: lf.credentialId,
      metadata: { ...(lf.metadata ?? {}), client_message_id: msgId },
    });
    if (queueId) {
      toast.show("Resending…", "success");
    } else {
      markLocalSendFailure(lf);
      toast.show("Still offline — try again once your connection is back", "warn");
    }
  };

  /* Auto-scroll to the newest message any time the list grows. We key
     on length rather than the array reference because the store hands
     us a new reference on every render even without a real change.

     Suppressed while a deep-link jump is landing: the window-around-target
     fetch grows `messages.length` too, and without this guard the bottom-scroll
     would fire on that growth and yank the operator to the newest message just
     as the external scroller tries to center the target — the two fight and the
     target loses. Read the suppress flag through a REF so the effect stays keyed
     on length ONLY: keying on scrollToMessageId directly would re-fire the
     effect when the jump clears the flag (null transition) and scroll to bottom
     right after landing — exactly the yank we're preventing. The flag is
     transient (InboxV2 clears it once the jump lands or times out), so the next
     genuine new message auto-scrolls as normal. */
  const suppressBottomScrollRef = useRef(false);
  suppressBottomScrollRef.current = !!scrollToMessageId;
  /* Per-conversation scrollTop memory. The pane no longer remounts per thread
     (the render-time reset below replaces the old key={conversationId} wipe), so
     a back-switch must restore where the operator was reading rather than snap
     to the bottom. Written continuously as the operator scrolls. */
  const scrollPosByConvRef = useRef<Map<string, number>>(new Map());
  /* Distance from the bottom as of the LAST user scroll / positioning pass —
     the growth effect reads this PRE-growth value to decide "was the reader
     near the bottom", because by the time that effect runs the new rows have
     already inflated scrollHeight and the live reading would under-count
     (a reader 100px up measures 188px the instant one 88px row lands —
     Codex review). 0 = at bottom (the mount position). */
  const distanceFromBottomRef = useRef(0);
  /* Where the top VIEWPORT-INTERSECTING row sits on screen, as of the latest
     scroll or finished commit. On a history prepend this is the pre-prepend
     position of the row the operator is actually reading — the exact-anchor
     correction below pins the same row back to this exact pixel once it
     re-renders (the model-based shift alone is off by the estimate error of
     the boundary rows, measured ~78px in the landing canary). Deliberately
     NOT the first rendered row: that can be a pure overscan row above the
     fold whose own height mutates across the prepend (streak-grouping drops
     its header when an older same-sender message lands above), and pinning
     an off-screen row's stale geometry would shift what IS visible (Codex
     round 5). */
  const prevFirstRectRef = useRef<{ key: string; top: number } | null>(null);
  /* One-shot exact-anchor target, armed by the growth effect on a prepend. */
  const pendingAnchorRef = useRef<{ key: string; top: number; tries: number } | null>(null);
  const recordAnchorRow = useCallback((el: HTMLElement) => {
    const paneTop = el.getBoundingClientRect().top;
    const rows = el.querySelectorAll<HTMLElement>("[data-w-key]");
    let pick: HTMLElement | null = null;
    for (const r of Array.from(rows)) {
      if (r.getBoundingClientRect().bottom > paneTop) {
        pick = r;
        break;
      }
    }
    prevFirstRectRef.current = pick
      ? {
          key: pick.dataset.wKey ?? "",
          top: pick.getBoundingClientRect().top,
        }
      : null;
  }, []);
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    scrollPosByConvRef.current.set(conversationId, el.scrollTop);
    distanceFromBottomRef.current =
      el.scrollHeight - el.clientHeight - el.scrollTop;
    recordAnchorRow(el);
    if (
      shouldLoadOlderMessages({
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        loading: loadingOlderRef.current,
      })
    ) {
      void loadOlderAtTop();
    }
  }, [conversationId, loadOlderAtTop, recordAnchorRow]);
  /* Thread-switch scroll restore, growth auto-bottom, handleShowSource and the
     registerShowSource bridge are all WINDOWING-AWARE now — they need the
     windowing hook (which needs streamMessages), so they're declared just below
     it. A jump first brings its target into the render window, then fine-scrolls
     once the real node mounts; the switch/growth scrolls call win.syncNow so the
     rendered slice matches the new scroll position before paint. */

  /* Filter AI drafts out of the chat stream entirely — they live in the
     Copilot rail now (2026-04-20). Duplicating them in both places
     doubled the purple noise between client messages; the rail is the
     single place where drafts get approved / edited / rejected.
     Completed AI messages (aiHandled === true) still render in the
     stream so the timeline keeps its record of sent translations etc. */
  /* ─── v3 hover actions: star + comment delete (write-first, then patch —
     a success toast only after the row REALLY changed; CONTRACT FORB-5). ─── */
  const { pushUndo } = useUndo();
  const messageUuidOf = (m: Message): string | null => {
    const u = (m as unknown as { uuid?: string }).uuid;
    if (u) return u;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(m.id)
      ? m.id
      : null;
  };
  /* Write key: the uuid when the row carries one, else the UI id (the repo
     matches legacy_id and verifies the write TOUCHED a row — a fresh local
     message that hasn't persisted yet fails honestly, never silently). */
  const messageKeyOf = (m: Message): string =>
    (m as unknown as { uuid?: string }).uuid ?? m.id;

  /* Per-operator hides + revoke-queue state — declared before streamMessages
     so the hidden filter can read hiddenIds. Fetched + subscribed further down
     (alongside reactions). hiddenIds is keyed by the message UUID (what the DB
     stores + what messageUuidOf yields), so the filter matches messageUuidOf. */
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  /* UI ids of rows hidden THIS session whose uuid hasn't round-tripped yet —
     kept separate from hiddenIds because the realtime refetch REPLACES that
     set with server truth (uuids only) and would drop a local id mid-flicker. */
  const [localHiddenIds, setLocalHiddenIds] = useState<Set<string>>(new Set());
  const [revokeRows, setRevokeRows] = useState<Map<string, MessageRevokeRow>>(
    new Map(),
  );

  const streamMessages = useMemo(
    () =>
      messages.filter((m) => {
        if (m.channel === "ai" && !m.aiHandled) return false;
        if (m.deletedAt) return false;
        /* Match by uuid AND by local id — a just-sent optimistic row hasn't
           round-tripped its uuid yet, so the hide also stamps the local id
           (matrix-check gap, 2026-07-16: "Deleted for you" toast while the
           bubble lingered until hydration). */
        const uuid = messageUuidOf(m);
        if (uuid && hiddenIds.has(uuid)) return false;
        if (localHiddenIds.has(m.id)) return false;
        return true;
      }),
    // messageUuidOf is a stable pure closure over the message; excluding it
    // from deps is intentional (matches the reactions/star closures below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, hiddenIds, localHiddenIds],
  );

  /* ── Growth positioning (windowing-aware history paging) ────────────────
     Replaces the old unconditional "any in-thread growth → bottom" effect.
     Reads the thread's EDGE ids to tell what actually grew, then either
     follows the newest message (first page / near-bottom live growth), holds
     the exact reading position across a history PREPEND, or leaves the
     viewport alone (live message while reading history must not yank).

     DECLARED BEFORE the useMeasuredWindow call ON PURPOSE. Layout effects run
     in declaration order, so on a prepend commit this effect shifts scrollTop
     using the SAME estimate-model offsets the just-committed render used for
     its pads (win.offsetOf), and the hook's own layout pass — running right
     after — measures the newly rendered rows and anchor-holds the viewport
     onto the exact pre-prepend row before paint. Declared after
     streamMessages (its data dep); win/idToIndex are read through refs
     assigned later in this same render, which is safe — refs are populated
     during render, before any layout effect fires. */
  const bottomScrollConvRef = useRef(conversationId);
  const previousEdgeRef = useRef<MessageEdge | null>(null);
  useLayoutEffect(() => {
    const isSwitch = bottomScrollConvRef.current !== conversationId;
    bottomScrollConvRef.current = conversationId;
    if (isSwitch) pendingAnchorRef.current = null; // stale target from the old thread
    const previous = previousEdgeRef.current;
    const firstId = streamMessages[0]?.id;
    const lastId = streamMessages[streamMessages.length - 1]?.id;
    previousEdgeRef.current = { conversationId, firstId, lastId };
    const el = scrollRef.current;
    if (!el) return;
    const previousFirstIndex =
      previous?.firstId != null
        ? (idToIndexRef.current.get(previous.firstId) ?? null)
        : null;
    const action = historyScrollAction({
      conversationId,
      firstId,
      lastId,
      previous,
      previousFirstIndex,
      /* PRE-growth distance (see distanceFromBottomRef) — the live value is
         already inflated by the rows this very commit added. */
      nearBottom: distanceFromBottomRef.current < 180,
      suppressBottomScroll: suppressBottomScrollRef.current,
      isSwitch,
    });
    if (action.kind === "bottom") {
      el.scrollTop = el.scrollHeight;
      winRef.current.syncNow();
      scrollPosByConvRef.current.set(conversationId, el.scrollTop);
    } else if (action.kind === "compensate") {
      /* Shift by the MODELED height of everything now sitting above the old
         top row — never raw scrollHeight deltas, which are estimate-polluted
         under windowing. The model is only estimate-accurate, so ALSO arm the
         one-shot exact correction: the pre-prepend on-screen position of the
         reader's top visible row was recorded on the previous pass, and the
         effect below pins that same row back to that exact pixel once it
         re-renders (still pre-paint). Without it the boundary rows' estimate
         error showed up as a ~78px hop in the landing canary. Armed for ANY
         prepend whose recorded row still exists — including the SECOND page
         of the local-then-phone sequence, where the recorded row is a
         mid-thread row, not the stream's first (Codex round 5). */
      const target = prevFirstRectRef.current;
      if (target && target.key && idToIndexRef.current.has(target.key)) {
        pendingAnchorRef.current = { ...target, tries: 0 };
      }
      el.scrollTop += winRef.current.offsetOf(action.prependedCount);
      winRef.current.syncNow();
      scrollPosByConvRef.current.set(conversationId, el.scrollTop);
    }
    /* Keyed on LENGTHS, not the arrays — the store hands out fresh array refs
       every render; edge ids are read from the current render's closure.
       (The pre-growth distance rebaselines in the every-commit effect below
       the windowing hook — it must reflect resizes too, not just growth.) */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, streamMessages.length, conversationId]);

  /* ── Windowed rendering (W2.9) ──────────────────────────────────────────
     The stream keeps only a measured slice of bubbles in the DOM (~viewport +
     overscan) instead of all 100+. Pure math in @/logic/desk/windowing; the
     hook measures each rendered row, holds scroll steady across late image /
     translation resize, sticks to the newest on inbound, and exposes a
     scroll-to-index so every msg-<id> jump path still lands (the target is
     brought into the window first, then fine-scrolled once its node mounts).
     Zero visual change: the skipped rows above/below become plain spacer divs
     so scrollHeight — and thus the per-thread scrollTop restore + the event
     rail's %-positions — are identical to a fully-rendered stream. */
  const streamContentRef = useRef<HTMLDivElement>(null);
  const streamKeyOf = useCallback(
    (i: number) => streamMessages[i]?.id ?? `w-${i}`,
    [streamMessages],
  );
  const win = useMeasuredWindow({
    count: streamMessages.length,
    keyOf: streamKeyOf,
    estimateHeight: 88,
    overscanPx: 500,
    scrollRef,
    contentRef: streamContentRef,
    resetKey: conversationId,
    stickToBottom: true,
    anchor: true,
  });
  /* id → stream index, honoring the DB-uuid alias (a deep link may carry the
     uuid while the row's anchor is keyed on the UI id). Drives both the jump
     scroll-to-index and the event rail's off-screen %-position resolver. */
  const idToIndex = useMemo(
    () => buildIndexLookup(streamMessages, (m) => [m.id, messageUuidOf(m)]),
    // messageUuidOf is a stable pure closure (matches streamMessages' deps).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [streamMessages],
  );
  /* Refs so the jump + scroll effects stay STABLE (win is a fresh object each
     render; a stable handleShowSource keeps registerShowSource a one-time bind
     and keeps the restore effect keyed on conversationId alone). */
  const winRef = useRef(win);
  winRef.current = win;
  const idToIndexRef = useRef(idToIndex);
  idToIndexRef.current = idToIndex;

  /* Event-rail offset resolver: an off-screen (windowed-out) event message has
     no DOM node, so the rail falls back to this estimated content-space top —
     `contentRef.offsetTop + offsets[index]` matches a rendered node's
     offsetTop exactly (same offsetParent, the outer relative wrapper). Keeps
     every scrubber anchor present + correctly placed under windowing. */
  const resolveEventOffsetTop = useCallback((messageId: string): number | null => {
    const idx = idToIndexRef.current.get(messageId);
    if (idx == null) return null;
    const base = streamContentRef.current?.offsetTop ?? 0;
    return base + winRef.current.offsetOf(idx);
  }, []);

  /* When the seller clicks "↷ source" (also the event rail's onJump and the
     CopilotRail receipt bridge via registerShowSource): reveal any fold holding
     the target, bring it into the render window, then fine-scroll + flash.
     Stable (deps []) — reads win/idToIndex through refs. */
  const handleShowSource = useCallback((sourceId: string) => {
    /* Reveal a set-aside fold holding the target so its anchor node exists. */
    setJumpRevealedIds((prev) =>
      prev.has(sourceId) ? prev : new Set(prev).add(sourceId),
    );
    setHighlightedMsgId(sourceId);
    /* Bring the target into the render window (it may be far outside it). */
    const idx = idToIndexRef.current.get(sourceId);
    if (idx != null) winRef.current.scrollToIndex(idx);
    /* Poll for the (now-windowed-in) anchor node, then center on it. Windowing
       needs a commit or two to mount the target after scrollToIndex. */
    let tries = 0;
    const land = () => {
      const el = document.getElementById(`msg-${sourceId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        winRef.current.clearForced();
        setTimeout(() => setHighlightedMsgId(null), 2000);
        return;
      }
      if (tries++ < 40) {
        setTimeout(land, 40);
      } else {
        winRef.current.clearForced();
        setTimeout(() => setHighlightedMsgId(null), 2000);
      }
    };
    setTimeout(land, 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Publish the fold+window-aware jump upward so a sibling surface (CopilotRail)
     routes its receipt-chip jump through the SAME reveal-window-scroll path. */
  useEffect(() => {
    registerShowSource?.(handleShowSource);
  }, [registerShowSource, handleShowSource]);

  /* A cross-section deep link (InboxV2 → scrollToMessageId) polls getElementById
     itself; bring its target into the render window so that poll finds a node.
     Re-runs as messages stream in (the target may not be loaded on first set).
     Clearing the id releases the forced-render pin. */
  useEffect(() => {
    if (!scrollToMessageId) {
      winRef.current.clearForced();
      return;
    }
    const idx = idToIndexRef.current.get(scrollToMessageId);
    if (idx != null) winRef.current.scrollToIndex(idx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToMessageId, streamMessages.length]);

  /* Thread-switch scroll restore (windowing-aware): position BEFORE paint —
     restore the saved position (back-switch, instant from the measured cache)
     or drop to the newest (fresh thread) — then syncNow so the rendered slice
     matches. A deep-link open lets the external target-centering scroller win. */
  useLayoutEffect(() => {
    if (suppressBottomScrollRef.current) {
      winRef.current.syncNow();
      return;
    }
    const el = scrollRef.current;
    if (!el) return;
    const saved = scrollPosByConvRef.current.get(conversationId);
    el.scrollTop = saved != null ? saved : el.scrollHeight;
    winRef.current.syncNow();
  }, [conversationId]);

  /* Rebaseline the pre-growth bottom distance after EVERY commit — including
     the resize-driven ones (image decode / translation swap) that change
     scrollHeight without a scroll event or a length change, which would
     otherwise leave the ref stale and let a live message yank a reader who
     has drifted far from the bottom (Codex round 2). Declared AFTER both the
     windowing hook AND the switch-restore effect above (Codex round 3): on a
     back-switch the hook can transiently pin the bottom before the restore
     moves to the saved history position, and a baseline recorded between the
     two would read 0 — one live append in that window would then yank the
     restored reader to the newest message. Here, each commit's value reflects
     that commit's FINISHED positioning; the growth effect reads the previous
     commit's value, which is exactly the pre-growth reading it needs. */
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    /* One-shot exact prepend anchor: once the old top row re-renders after
       the model-based shift (the range update lands a commit later), pin it
       back to its exact pre-prepend pixel — still before paint, so the
       operator never sees the estimate-error hop. Give up after a few
       commits (the row can only stay unrendered if the operator has already
       scrolled far away, where the correction no longer matters). */
    const pending = pendingAnchorRef.current;
    if (pending) {
      const node = el.querySelector<HTMLElement>(
        `[data-w-key="${CSS.escape(pending.key)}"]`,
      );
      if (node) {
        const delta = node.getBoundingClientRect().top - pending.top;
        if (Math.abs(delta) >= 1) {
          el.scrollTop += delta;
          winRef.current.syncNow();
          scrollPosByConvRef.current.set(conversationId, el.scrollTop);
        }
        pendingAnchorRef.current = null;
      } else if (pending.tries >= 3) {
        pendingAnchorRef.current = null;
      } else {
        pending.tries += 1;
      }
    }
    distanceFromBottomRef.current =
      el.scrollHeight - el.clientHeight - el.scrollTop;
    recordAnchorRow(el);
  });
  /* (The old unconditional "any in-thread growth → bottom" effect is gone —
     growth positioning is owned by the edge-aware history effect declared
     above the windowing hook.) */

  const handleStarToggle = async (m: Message) => {
    const starring = !m.starredAt;
    const res = await setMessageStar(
      messageKeyOf(m),
      starring
        ? {
            starredAt: new Date().toISOString(),
            starredBy: store.currentUserId ?? null,
          }
        : null,
    );
    if (!res.ok) {
      toast.show(`Couldn't ${starring ? "star" : "unstar"} — ${res.error ?? "try again"}`, "error");
      return;
    }
    store.updateConvMessage(m.id, {
      starredAt: starring ? new Date().toISOString() : undefined,
      starredByUserId: starring ? (store.currentUserId ?? undefined) : undefined,
    });
    toast.show(starring ? "Starred for the team" : "Star removed", "success");
  };

  /* ─── Reactions — live state per message (fetch + realtime). Keyed by the
     message's DB uuid; grouped to badges at render. The rows' own status
     drives the honest pending/failed styling (CONTRACT FORB-2). ─── */
  const conversationUuid =
    (conversation as unknown as { uuid?: string } | undefined)?.uuid ?? null;
  const [reactionRows, setReactionRows] = useState<Map<string, MessageReactionRow[]>>(
    new Map(),
  );
  useEffect(() => {
    if (!conversationUuid) {
      setReactionRows(new Map());
      return;
    }
    let alive = true;
    const load = () => {
      fetchReactionsForConversation(conversationUuid)
        .then((rows) => {
          if (!alive) return;
          const byMsg = new Map<string, MessageReactionRow[]>();
          for (const r of rows) {
            const arr = byMsg.get(r.message_id) ?? [];
            arr.push(r);
            byMsg.set(r.message_id, arr);
          }
          setReactionRows(byMsg);
        })
        .catch((err) => {
          /* Never swallowed (CONTRACT FORB-6): reactions simply don't render
             when the read fails, but the failure is visible in the console. */
          console.error("[reactions] fetch failed:", err?.message ?? err);
        });
    };
    load();
    const unsubscribe = subscribeToReactions(conversationUuid, load);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [conversationUuid]);

  /* ─── Per-operator hides + WhatsApp revoke state (2026-07-15) ───
     hiddenIds = the messages THIS operator removed from their own view (RLS
     already scopes the read to me); revokeRows = the delete-for-everyone queue
     rows, so a bubble can show honest "deleting…" / "couldn't delete" before
     the worker's tombstone lands. Both fetch on open + subscribe to realtime,
     exactly like reactions above. */
  useEffect(() => {
    setLocalHiddenIds(new Set()); // session-local optimistic hides never carry across threads
    if (!conversationUuid) {
      setHiddenIds(new Set());
      setRevokeRows(new Map());
      return;
    }
    let alive = true;
    const loadHides = () => {
      fetchHiddenMessageIds(conversationUuid)
        .then((ids) => {
          if (alive) setHiddenIds(ids);
        })
        .catch((err) =>
          console.error("[hides] fetch failed:", err?.message ?? err),
        );
    };
    const loadRevokes = () => {
      fetchRevokesForConversation(conversationUuid)
        .then((rows) => {
          if (!alive) return;
          const byMsg = new Map<string, MessageRevokeRow>();
          for (const r of rows) byMsg.set(r.message_id, r);
          setRevokeRows(byMsg);
        })
        .catch((err) =>
          console.error("[revokes] fetch failed:", err?.message ?? err),
        );
    };
    loadHides();
    loadRevokes();
    const unsubHides = subscribeToHides(conversationUuid, loadHides);
    const unsubRevokes = subscribeToRevokes(conversationUuid, loadRevokes);
    return () => {
      alive = false;
      unsubHides();
      unsubRevokes();
    };
  }, [conversationUuid]);

  const revokeStateOf = useCallback(
    (
      m: Message,
    ): {
      pending: boolean;
      failed: boolean;
      done: boolean;
      error?: string | null;
      mine: boolean;
    } | null => {
      const uuid = messageUuidOf(m);
      const row = uuid ? revokeRows.get(uuid) : undefined;
      if (!row) return null;
      /* Only the operator who requested the revoke can re-queue it (RLS binds the
         update to requested_by = current_operator_id); a teammate's Retry would
         always fail, so the bubble only offers Retry when this is `mine`. */
      const mine = !!store.currentUserId && row.requested_by === store.currentUserId;
      if (row.status === "queued")
        return { pending: true, failed: false, done: false, mine };
      if (row.status === "failed")
        return { pending: false, failed: true, done: false, error: row.last_error, mine };
      /* status 'sent' = the worker transmitted the revoke + stamped revoked_at
         server-side. `done` drives the tombstone directly, so it lands even in
         a MERGED view — there the message's OWN conversation_id isn't the one
         realtime is subscribed to, so the revoked_at UPDATE may never arrive,
         but the revoke QUEUE row IS subscribed (it's keyed to this panel
         conversation). Not optimistic: 'sent' is the worker's own confirmation. */
      return { pending: false, failed: false, done: true, mine };
    },
    [revokeRows, store.currentUserId],
  );

  const reactionsOf = useCallback(
    (m: Message): { badges: ReactionBadge[]; mine: string | null } => {
      const uuid = messageUuidOf(m);
      const rows = uuid ? (reactionRows.get(uuid) ?? []) : [];
      if (rows.length === 0) return { badges: [], mine: null };
      const byEmoji = new Map<string, MessageReactionRow[]>();
      for (const r of rows) {
        if (r.emoji === "") continue; // an in-flight removal renders as gone
        const arr = byEmoji.get(r.emoji) ?? [];
        arr.push(r);
        byEmoji.set(r.emoji, arr);
      }
      let mine: string | null = null;
      const badges: ReactionBadge[] = [];
      for (const [emoji, group] of byEmoji) {
        /* The operator's WhatsApp line is one identity, so the single team
           reaction is "mine" whether I tapped it in SPRKS (carries my uuid) or
           on my phone (arrives with reacted_by null). Recognising it as mine
           highlights it AND makes it tappable to change/remove — so a reaction
           made in WhatsApp is manageable here, not a frozen "their reaction". */
        const my = group.find((r) => r.actor === "team");
        if (my) mine = emoji;
        badges.push({
          emoji,
          count: group.length,
          mine: !!my,
          pending: my?.status === "queued",
          failed: my?.status === "failed",
          error: my?.last_error,
        });
      }
      return { badges, mine };
    },
    [reactionRows, store.currentUserId],
  );

  /* Star/unstar a whole ALBUM run as one action (any member starred → the run
     reads starred; toggling stars the missing members, or clears them all).
     Same write path as bulkStar; per-member because stars live per message. */
  const handleStarToggleRun = async (msgs: Message[]) => {
    const anyStarred = msgs.some((m) => m.starredAt);
    const targets = anyStarred ? msgs.filter((m) => m.starredAt) : msgs;
    let failed = 0;
    for (const m of targets) {
      const stamp = new Date().toISOString();
      const res = await setMessageStar(
        messageKeyOf(m),
        anyStarred
          ? null
          : { starredAt: stamp, starredBy: store.currentUserId ?? null },
      );
      if (res.ok) {
        store.updateConvMessage(m.id, {
          starredAt: anyStarred ? undefined : stamp,
          starredByUserId: anyStarred
            ? undefined
            : (store.currentUserId ?? undefined),
        });
      } else {
        failed += 1;
      }
    }
    toast.show(
      failed > 0
        ? `Couldn't ${anyStarred ? "unstar" : "star"} ${failed} photo${failed > 1 ? "s" : ""} — try again`
        : anyStarred
          ? "Star removed"
          : "Starred for the team",
      failed > 0 ? "error" : "success",
    );
  };

  /* Run-aware reactions for a photo ALBUM: each photo in a burst is its own
     WhatsApp message, so a client can react to ANY member — the album must
     show reactions from ALL of them, not just the last (matrix-check bug,
     2026-07-15). `mineTarget` is the member holding MY reaction, so replace/
     remove ops route to the right message (never a second reaction on
     another member). */
  const reactionsOfRun = useCallback(
    (
      msgs: Message[],
    ): { badges: ReactionBadge[]; mine: string | null; mineTarget: Message | null } => {
      const byEmoji = new Map<string, MessageReactionRow[]>();
      let mine: string | null = null;
      let mineTarget: Message | null = null;
      for (const m of msgs) {
        const uuid = messageUuidOf(m);
        const rows = uuid ? (reactionRows.get(uuid) ?? []) : [];
        for (const r of rows) {
          if (r.emoji === "") continue; // in-flight removal renders as gone
          const arr = byEmoji.get(r.emoji) ?? [];
          arr.push(r);
          byEmoji.set(r.emoji, arr);
          if (r.actor === "team") {
            mine = r.emoji;
            mineTarget = m;
          }
        }
      }
      const badges: ReactionBadge[] = [];
      for (const [emoji, group] of byEmoji) {
        const my = group.find((r) => r.actor === "team");
        badges.push({
          emoji,
          count: group.length,
          mine: !!my,
          pending: my?.status === "queued",
          failed: my?.status === "failed",
          error: my?.last_error,
        });
      }
      return { badges, mine, mineTarget };
    },
    [reactionRows],
  );

  const handleReact = async (m: Message, emoji: string) => {
    const uuid = messageUuidOf(m) ?? (await resolveMessageUuid(m.id));
    if (!uuid) {
      toast.show("This message isn't saved yet — can't react to it", "warn");
      return;
    }
    if (!store.currentUserId) {
      toast.show("No signed-in operator — can't react", "warn");
      return;
    }
    const res = await setMyReaction({
      messageUuid: uuid,
      conversationUuid,
      emoji,
      userId: store.currentUserId,
      targetExternalId: m.externalId ?? null,
    });
    if (!res.ok) {
      toast.show(`Couldn't react — ${res.error}`, "error");
      return;
    }
    /* Patch the local map with the row's REAL DB state (queued → the badge
       renders pending until the worker confirms). Removal drops my row. */
    setReactionRows((prev) => {
      const next = new Map(prev);
      /* Drop EVERY team row (there is exactly one team reaction per message —
         mine or a phone-echo I'm now claiming), keep client rows, then add the
         one true row back. Filtering only "mine" left a phone-echo row (reacted_by
         null) behind and briefly showed a phantom "2". */
      const arr = (next.get(uuid) ?? []).filter((r) => r.actor !== "team");
      if (res.row) arr.push(res.row); // a ''-emoji removal row renders as gone
      next.set(uuid, arr);
      return next;
    });
  };

  /* ─── Select mode (v3 ⌄ menu → "Select messages") ───
     Checkboxes on every row + a bulk bar: Copy / Forward / Star / Delete
     (Delete only when EVERY pick is an internal comment — the DB guard
     would reject anything else anyway). While selecting, row clicks toggle
     instead of driving bubble-internal actions. */
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);

  /* ── Per-thread view-state reset (replaces the removed key={conversationId}
     remount on this component in ConversationPanel) ──
     The stream instance now persists across thread switches so a back-switch
     paints instantly from memory. That means EVERY piece of view state the
     remount used to wipe must be reset here, or thread A's selection, highlight,
     jump/call-fold reveals and per-operator hides/revokes/reactions would bleed
     into thread B. Done during render (guarded on the id change) so the reset
     lands in the SAME commit as the new thread — no one-frame flash of A over B.
     Server-backed maps (hides/revokes/reactions) are re-fetched by their
     conversationUuid effects; clearing them here just kills the stale flash. */
  const [prevConvId, setPrevConvId] = useState(conversationId);
  if (conversationId !== prevConvId) {
    setPrevConvId(conversationId);
    setHighlightedMsgId(null);
    setJumpRevealedIds(new Set());
    setExpandedCallRunIds(new Set());
    setSelectedIds(null);
    setHiddenIds(new Set());
    setLocalHiddenIds(new Set());
    setRevokeRows(new Map());
    setReactionRows(new Map());
  }

  const selecting = selectedIds !== null;
  /* System events, AI rows and call logs are structural/audit chrome — not
     selectable (WhatsApp doesn't select system lines either; bulk ops on them
     wrote invisible state — matrix-check gap, 2026-07-16). */
  const isSelectable = (m: Message) =>
    m.channel !== "system" && m.channel !== "ai" && m.channel !== "voice";
  const enterSelect = (m: Message) => {
    /* An album head selects its WHOLE run — matching toggleSelected — so a
       long-press / right-click on a photo burst picks the whole burst, not
       just the first tile. */
    const run = albumByFirstId.get(m.id);
    setSelectedIds(new Set(run ? run.map((r) => r.id) : [m.id]));
  };
  /* Long-press (touch) + right-click (desktop) both drop into select mode on
     a message — the gesture people bring from WhatsApp. The hover ⌄ → "Select
     messages" entry still works; this just makes multi-select reachable the
     way it's reached for. No-op while already selecting (the row's
     click-capture toggles then). */
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelLongPress = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  /* Never let a pending long-press fire after the thread unmounts. */
  useEffect(
    () => () => {
      if (longPressTimer.current) clearTimeout(longPressTimer.current);
    },
    [],
  );
  const selectEntryHandlers = (m: Message) =>
    selecting || !isSelectable(m)
      ? undefined
      : {
          onContextMenu: (e: ReactMouseEvent<HTMLDivElement>) => {
            /* Leave the native menu on links / media / buttons — right-click
               there should still copy-link / save-image the usual way. */
            if (
              (e.target as HTMLElement).closest(
                'a, img, video, button, [role="button"]',
              )
            ) {
              return;
            }
            e.preventDefault();
            enterSelect(m);
          },
          onTouchStart: () => {
            cancelLongPress();
            longPressTimer.current = setTimeout(() => enterSelect(m), 500);
          },
          onTouchEnd: cancelLongPress,
          onTouchMove: cancelLongPress,
          onTouchCancel: cancelLongPress,
        };
  const exitSelect = () => setSelectedIds(null);
  const toggleSelected = (m: Message) => {
    if (!isSelectable(m)) return; // system/AI/call rows never toggle
    /* An album row selects/deselects its WHOLE run — forwarding "these
       photos" is the point of selecting an album. */
    const run = albumByFirstId.get(m.id);
    const ids = run ? run.map((r) => r.id) : [m.id];
    setSelectedIds((prev) => {
      const next = new Set(prev ?? []);
      const on = ids.every((id) => next.has(id));
      ids.forEach((id) => (on ? next.delete(id) : next.add(id)));
      return next;
    });
  };
  const selectedMessages = useMemo(
    () =>
      selecting
        ? streamMessages.filter((m) => selectedIds!.has(m.id))
        : [],
    [selecting, selectedIds, streamMessages],
  );
  /* Delete is legal ONLY for real team NOTES — classifyMessage peels voice-call
     logs, system events and AI rows off before the team_note role, so a raw
     `visibility === "team"` gate would let the bulk bar soft-delete those audit
     records (the single hover-delete already excludes them). Match the role. */
  const allSelectedAreComments =
    selectedMessages.length > 0 &&
    selectedMessages.every((m) => classifyMessage(m).isTeamNote);

  const bulkCopy = () => {
    const texts = selectedMessages
      .map((m) => (m.body ?? "").trim())
      .filter(Boolean);
    if (texts.length === 0) {
      toast.show("Nothing to copy — the selection has no text", "warn");
      return;
    }
    void navigator.clipboard
      .writeText(texts.join("\n"))
      .then(() => {
        /* Honest count: photos/media in the selection carry no text — say how
           many messages actually reached the clipboard, not how many were
           picked (matrix-check gap, 2026-07-15). */
        toast.show(`Copied ${texts.length} message${texts.length > 1 ? "s" : ""}`, "success");
        exitSelect();
      })
      .catch(() => toast.show("Couldn't copy — clipboard blocked", "warn"));
  };

  const bulkStar = async () => {
    const targets = selectedMessages.filter((m) => !m.starredAt);
    let ok = 0;
    let failed = 0;
    for (const m of targets) {
      const stamp = new Date().toISOString(); // one stamp — DB write + optimistic patch agree
      const res = await setMessageStar(messageKeyOf(m), {
        starredAt: stamp,
        starredBy: store.currentUserId ?? null,
      });
      if (res.ok) {
        ok += 1;
        store.updateConvMessage(m.id, {
          starredAt: stamp,
          starredByUserId: store.currentUserId ?? undefined,
        });
      } else {
        failed += 1;
      }
    }
    if (failed > 0) {
      toast.show(
        ok > 0 ? `Starred ${ok}, but ${failed} didn't save — try again` : `Couldn't star ${failed} message${failed > 1 ? "s" : ""}`,
        "error",
      );
    } else {
      toast.show(
        ok > 0 ? `Starred ${ok} message${ok > 1 ? "s" : ""}` : "Nothing new to star",
        ok > 0 ? "success" : "warn",
      );
    }
    exitSelect();
  };

  const bulkDelete = async () => {
    const picks = [...selectedMessages];
    const undoTargets: Array<{ id: string; uuid: string }> = [];
    for (const m of picks) {
      const key = messageKeyOf(m);
      const res = await softDeleteComment(key, store.currentUserId ?? null);
      if (res.ok) {
        undoTargets.push({ id: m.id, uuid: key });
        store.updateConvMessage(m.id, {
          deletedAt: new Date().toISOString(),
          deletedByUserId: store.currentUserId ?? undefined,
        });
      } else {
        toast.show(`Couldn't delete — ${res.error ?? "try again"}`, "error");
      }
    }
    if (undoTargets.length > 0) {
      toast.show(`Deleted ${undoTargets.length} comment${undoTargets.length > 1 ? "s" : ""}`, "success");
      pushUndo({
        id: `msg-del-bulk:${undoTargets.map((t) => t.id).join(",").slice(0, 60)}`,
        label: "delete comments",
        /* Own our toast — a restore is an async DB write that can fail, so the
           generic "Undone" would lie if a row stayed deleted. Report the truth. */
        suppressToast: true,
        undo: async () => {
          let restored = 0;
          let failed = 0;
          for (const t of undoTargets) {
            const r = await restoreComment(t.uuid);
            if (r.ok) {
              restored += 1;
              store.updateConvMessage(t.id, {
                deletedAt: undefined,
                deletedByUserId: undefined,
              });
            } else {
              failed += 1;
            }
          }
          toast.show(
            failed > 0
              ? `Restored ${restored}, but ${failed} stayed deleted — try again`
              : `Restored ${restored} comment${restored > 1 ? "s" : ""}`,
            failed > 0 ? "error" : "success",
          );
        },
      });
    }
    exitSelect();
  };

  const handleDeleteComment = async (m: Message) => {
    const key = messageKeyOf(m);
    const res = await softDeleteComment(key, store.currentUserId ?? null);
    if (!res.ok) {
      /* The DB trigger also lands here if anything but a team comment ever
         reaches this path — surfaced, never swallowed. */
      toast.show(`Couldn't delete — ${res.error ?? "try again"}`, "error");
      return;
    }
    store.updateConvMessage(m.id, {
      deletedAt: new Date().toISOString(),
      deletedByUserId: store.currentUserId ?? undefined,
    });
    toast.show("Comment deleted", "success");
    pushUndo({
      id: `msg-del:${m.id}`,
      label: "delete comment",
      undo: async () => {
        const r = await restoreComment(key);
        if (r.ok) {
          store.updateConvMessage(m.id, {
            deletedAt: undefined,
            deletedByUserId: undefined,
          });
        } else {
          toast.show(`Couldn't restore — ${r.error ?? "try again"}`, "error");
        }
      },
    });
  };

  /* ── "Remove from my inbox" — per-operator hide (any message[s]) ──────────
     Never touches the business-record row (that's the deleted_at guard's job,
     team comments only). Hides from THIS operator's stream, reversible. Takes
     an array so an album run / bulk selection hides as ONE undoable action.
     Note: the hide row is keyed to THIS panel conversation (conversationUuid),
     so a hide made in a merged view isn't honored if the source thread is later
     opened standalone (and vice versa). That's fail-open + reversible — you only
     ever regain sight of a real business record, never lose one — so it's an
     accepted quirk, not a leak. */
  const handleHideMessages = async (msgs: Message[]) => {
    const operatorId = store.currentUserId;
    if (!operatorId) {
      toast.show("No signed-in operator — can't hide", "warn");
      return;
    }
    const done: string[] = []; // message UUIDs actually hidden
    const localIds: string[] = []; // their UI ids — hide optimistic rows instantly
    for (const m of msgs) {
      const uuid = messageUuidOf(m) ?? (await resolveMessageUuid(m.id));
      if (!uuid) {
        toast.show("This message isn't saved yet — can't hide it", "warn");
        continue;
      }
      const res = await hideMessageForOperator({
        messageUuid: uuid,
        conversationUuid,
        operatorId,
      });
      if (res.ok) {
        done.push(uuid);
        if (m.id !== uuid) localIds.push(m.id);
      } else toast.show(`Couldn't hide — ${res.error}`, "error");
    }
    if (done.length === 0) return;
    setHiddenIds((prev) => {
      const next = new Set(prev);
      for (const id of done) next.add(id);
      return next;
    });
    if (localIds.length > 0)
      setLocalHiddenIds((prev) => {
        const next = new Set(prev);
        for (const id of localIds) next.add(id);
        return next;
      });
    exitSelect();
    toast.show(
      `Deleted ${done.length} message${done.length > 1 ? "s" : ""} for you`,
      "success",
    );
    pushUndo({
      id: `msg-hide:${done.join(",").slice(0, 60)}`,
      label: "delete for me",
      suppressToast: true,
      undo: async () => {
        let restored = 0;
        let failed = 0;
        for (const uuid of done) {
          const r = await unhideMessageForOperator({ messageUuid: uuid, operatorId });
          if (r.ok) {
            restored += 1;
            setHiddenIds((prev) => {
              const next = new Set(prev);
              next.delete(uuid);
              return next;
            });
          } else {
            failed += 1;
          }
        }
        if (localIds.length > 0)
          setLocalHiddenIds((prev) => {
            const next = new Set(prev);
            for (const id of localIds) next.delete(id);
            return next;
          });
        toast.show(
          failed > 0
            ? `Restored ${restored}, but ${failed} stayed hidden — try again`
            : `Restored ${restored} message${restored > 1 ? "s" : ""}`,
          failed > 0 ? "error" : "success",
        );
      },
    });
  };

  /* ── "Delete for everyone on WhatsApp" — queue a real Baileys revoke ──────
     The worker transmits it and stamps messages.revoked_at on success (→ the
     tombstone). Never optimistic about the DELETE itself; we only optimistically
     show the queue row so the "deleting…" chip appears without waiting for
     realtime. A non-live instance refuses honestly (nothing transmitted). */
  const handleRequestRevoke = async (m: Message) => {
    const operatorId = store.currentUserId;
    if (!operatorId) {
      toast.show("No signed-in operator — can't delete", "warn");
      return;
    }
    const uuid = messageUuidOf(m) ?? (await resolveMessageUuid(m.id));
    if (!uuid) {
      toast.show("This message isn't saved yet — can't delete it", "warn");
      return;
    }
    const res = await requestWhatsAppRevoke({
      messageUuid: uuid,
      conversationUuid,
      operatorId,
      targetExternalId: m.externalId ?? null,
    });
    if (!res.ok) {
      toast.show(`Couldn't delete on WhatsApp — ${res.error}`, "error");
      return;
    }
    setRevokeRows((prev) => {
      const next = new Map(prev);
      next.set(uuid, res.row);
      return next;
    });
    toast.show("Deleting for everyone on WhatsApp…", "success");
  };

  /* ── Media-burst albums (render-only) ──────────────────────────────────
     Several photos/videos sent in one go arrive as SEPARATE media-only
     messages (one media per WhatsApp message — inbound from the client, OR
     outbound when the seller fired off a burst). Fold a run of consecutive
     same-sender, media-only, caption-less messages into ONE PhotoAlbumBubble
     (a WhatsApp-style mosaic) so the thread doesn't stack identical chip rows.

     Eligibility is deliberately strict so nothing load-bearing is hidden:
     a caption (body text), a non-media attachment (PDF/voice/STL), an AI spec
     extract, a quoted reply, a Ticket-spawning origin, or an entity-ref link
     all DISQUALIFY a message — it then renders as its normal bubble. For
     OUTBOUND, a message also disqualifies unless it is cleanly delivered: any
     queued / sending / failed / dead send keeps its own bubble so its
     sending…/retry/discard controls survive (never hide a failed send inside a
     "Sent" album). Cohort + 5-min window mirror the ClientBubble streak so
     album boundaries line up with sender streaks; same-direction is part of the
     cohort, so an inbound run and an outbound run never merge.

     `albumByFirstId` maps the run's first message id → the run; rendering
     happens at that first id and the later members are listed in
     `absorbedIds` so the map skips them (no double-render). Purely visual —
     the message list and attachments are never mutated. */
  const { albumByFirstId, absorbedIds } = useMemo(() => {
    const ALBUM_MIN = 2;
    const WINDOW_MS = 5 * 60_000;
    const byFirst = new Map<string, Message[]>();
    const absorbed = new Set<string>();
    /* Precompute the set of message ids that spawned a Ticket/Inquiry ONCE
       (O(inquiries)), so the per-message eligibility check below is O(1)
       instead of re-scanning store.inquiries for every candidate in the loop. */
    const spawnedFromMsgIds = new Set(
      store.inquiries
        .map((d) => d.createdFromMessageId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    );
    /* The conversation's resolved contact — used to tell whether a tagged
       photo can teach a noise pattern (which needs a linked numeric-id
       contact); see the noise check in isMediaBurstMember below. */
    const convNoiseContact = resolveConversationContact(store.contacts, conversation);

    /* Outbound honesty gate: a message id is "not cleanly sent" when it has a
       pending row whose status is anything but `sent` (queued/claimed/failed/
       dead, incl. synthetic local-fail rows). The pending fetch now includes
       `dead`, so a permanently-failed send DOES appear here and is kept out of
       the album. A historical/synced outbound message has no row at all → it is
       treated as delivered, which is correct (it WAS sent). */
    const notCleanlySent = new Set<string>();
    for (const [mid, row] of pendingMap.byMessageId) {
      if (row.status !== "sent") {
        notCleanlySent.add(mid);
        continue;
      }
      /* A `sent` row can still be only STORED, not delivered — livechat
         store-and-forward to a visitor who left the page stamps
         metadata.delivered === false and PendingChip shows "stored", not ✓.
         Keep those out of the "Sent ✓" album so the stored status survives. */
      const meta = row.metadata as { delivered?: unknown } | null | undefined;
      if (meta && meta.delivered === false) notCleanlySent.add(mid);
    }

    const attsOf = (m: Message): Attachment[] => {
      const inline =
        m.attachments && m.attachments.length > 0
          ? m.attachments
          : store.getAttachmentsForMessage(m.id);
      return inline ?? [];
    };
    /* "Plain" media (image/video, no structured cert/stone data) is the shared
       guard — a cert/stone-list image stays a data-bearing chip, never folded.
       See isPlainMedia in MediaMosaic (used by the in-bubble path too). */
    const isMediaBurstMember = (m: Message): boolean => {
      const isOut = m.direction === "out";
      if (isOut) {
        /* Team notes carry release/comment UI — never fold. And only fold a
           cleanly-delivered send, so a pending/failed photo keeps its own
           bubble with its status chip + retry/discard. */
        if (m.visibility !== "client") return false;
        if (notCleanlySent.has(m.id)) return false;
      } else if (!classifyMessage(m).isInboundClient) {
        return false;
      }
      if (typeof m.body === "string" && m.body.trim().length > 0) return false;
      const extract = (m as unknown as { aiExtract?: Record<string, unknown> })
        .aiExtract;
      if (extract && typeof extract === "object" && Object.keys(extract).length > 0)
        return false;
      /* A photo SENT AS A QUOTED REPLY carries a "replying to …" context that
         only the full bubble renders (via quotedMessage) — and two photos that
         reply to DIFFERENT messages must never merge into one album. Keep any
         quoted-reply media as its own bubble — locally-stamped OR the
         worker-captured WhatsApp reply link. */
      if (m.inReplyToMessageId || m.inReplyToExternalId) return false;
      /* Media that BIRTHED a Ticket/Inquiry carries an origin chip (its "birth
         certificate") that only the full bubble renders — never fold it, or that
         navigable link to the spawned record is lost. */
      if (spawnedFromMsgIds.has(m.id)) return false;
      /* Media the AI linked to a stone / inquiry / document / appointment shows a
         navigable entity-ref chip that only the full bubble renders — keep it as
         its own bubble so that link survives. */
      const refs = m.aiTags?.entity_refs;
      if (
        refs &&
        ((refs.stones?.length ?? 0) > 0 ||
          (refs.inquiries?.length ?? 0) > 0 ||
          (refs.documents?.length ?? 0) > 0 ||
          (refs.appointments?.length ?? 0) > 0)
      )
        return false;
      /* A photo that can teach a NOISE pattern — the worker gave it a kind AND
         the sender is a linked contact with a numeric id — keeps its own bubble:
         only the full bubble renders the "mark noise / learned" footer. Noise is
         an INBOUND-only concept, so this guard never applies to outbound. */
      if (!isOut) {
        const noiseKind = m.aiTags?.kind;
        if (noiseKind) {
          const nc =
            convNoiseContact ??
            (m.fromContactId
              ? store.contacts.find(
                  (c) => (c as { id: number }).id === m.fromContactId,
                )
              : null);
          if (nc && typeof (nc as { id?: unknown }).id === "number") return false;
        }
      }
      const atts = attsOf(m);
      if (atts.length === 0) return false;
      return atts.every(isPlainMedia);
    };
    const sameCohort = (a: Message, b: Message): boolean =>
      a.direction === b.direction &&
      a.visibility === b.visibility &&
      a.channel === b.channel &&
      a.fromContactId === b.fromContactId &&
      a.fromUserId === b.fromUserId &&
      /* Outbound rows display the SIGNER — two teammates' drafts released by
         the same operator share fromUserId but not signedByUserId, and their
         photos must not merge into one album under one name. */
      (a.direction !== "out" ||
        (a.signedByUserId ?? a.fromUserId) === (b.signedByUserId ?? b.fromUserId)) &&
      // GROUP threads: two unmatched senders both have null fromContactId, so the
      // equality above can't tell them apart — mirror MessageBubble's streak break
      // and keep each participant's photos in their OWN album (review 2026-07-23).
      /* GROUP threads: `senderHandle` is the GROUP's jid on every message, so
         it can never separate two participants — an unknown participant must
         break the cohort rather than merge two people's photos into one album
         labelled with the first one's name. */
      /* INBOUND group messages only. An outbound row is composed locally and
         carries fromUserId but no participantHandle, so both keys are null and
         the rule would break every outbound cohort — outbound photo bursts
         would stop forming albums. fromUserId (compared above) already tells
         outbound senders apart. */
      (!isGroupConversation(conversation) ||
        a.direction === "out" ||
        (groupParticipantKey(a, a.fromContactId) !== null &&
          groupParticipantKey(a, a.fromContactId) ===
            groupParticipantKey(b, b.fromContactId))) &&
      Math.abs(
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      ) <= WINDOW_MS;

    let i = 0;
    while (i < streamMessages.length) {
      const head = streamMessages[i];
      if (!isMediaBurstMember(head)) {
        i += 1;
        continue;
      }
      const run: Message[] = [head];
      let j = i + 1;
      while (j < streamMessages.length) {
        const next = streamMessages[j];
        if (!isMediaBurstMember(next)) break;
        if (!sameCohort(run[run.length - 1], next)) break;
        run.push(next);
        j += 1;
      }
      if (run.length >= ALBUM_MIN) {
        byFirst.set(head.id, run);
        for (let k = 1; k < run.length; k += 1) absorbed.add(run[k].id);
      }
      i = j;
    }
    return { albumByFirstId: byFirst, absorbedIds: absorbed };
  }, [streamMessages, store, conversation, pendingMap]);

  /* ─── Set-aside folding (2026-07-11 — evolved from the per-message
     "Promo — set aside" chip, which decorated single greetings and ADDED
     noise). A contiguous STRETCH of worker-read-noise chatter in a known
     thread collapses into one quiet line; anything below the fold threshold
     renders completely undecorated. Presentation only (contract INV-3): the
     worker's verdicts, the pile, and the messages themselves are untouched.
     Eligibility (engine: computeSetAsideRuns) mirrors the album's discipline
     above — a row carrying an attachment, reaction, star, entity ref, quoted
     reply or spawned record is load-bearing and never folds; outbound never
     folds (the operator's own words are never hidden). A reaction/star
     landing on a hidden member later makes it load-bearing and splits its
     run — short leftovers then un-fold by threshold; deliberate: a touched
     message is no longer ignorable noise.

     Split into TWO memos so component-internal presentation churn
     (selection toggles, the 2s jump highlight, jump reveals) only re-runs
     the cheap partition, never the per-message scan. NOTE the messages
     prop is a fresh filtered array per PARENT render (same as the album
     memo above), so parent re-renders still re-scan — the split insulates
     against the frequent internal invalidations, not against store-wide
     churn. */
  const standingKnown = conversation?.senderStanding?.value === "known";
  const setAsideRunsResult = useMemo(() => {
    const none = { runs: [] as SetAsideRun[], previewByRunFirstId: new Map<string, string>() };
    if (!standingKnown) return none;
    /* Hoisted once per recompute — not per row (getNoisePatterns allocates). */
    const taughtPatterns = getNoisePatterns(
      resolveConversationContact(store.contacts, conversation),
    );
    const spawnedFromMsgIds = new Set(
      store.inquiries
        .map((d) => d.createdFromMessageId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    );
    /* Bodies retained only for CHEAP-ELIGIBLE rows (possible fold members)
       so the fold line's tooltip preview never allocates a full-stream map. */
    const bodyById = new Map<string, string>();
    const rows: SetAsideFoldRow[] = streamMessages.map((m) => {
      const body = (m.body ?? "").trim();
      const act = m.aiTags?.actionability;
      const workerNoise = act === "noise";
      /* A taught pattern only applies when the worker verdict is ABSENT —
         an explicit "attention" (the real-business guardrail) must never
         be folded away by an old taught kind. */
      const kind = m.aiTags?.kind;
      const taughtNoise = act == null && !!kind && taughtPatterns[kind] === "noise";
      const cheapEligible =
        m.direction === "in" &&
        (workerNoise || taughtNoise) &&
        body.length > 0 &&
        classifyMessage(m).clientVisible;
      /* Expensive lookups (attachment resolve, reactions, refs) only for
         rows that pass the cheap gates — everything else can't fold anyway
         and `false` on exclusion flags never widens eligibility. */
      let hasAttachments = false;
      let hasReactions = false;
      let hasEntityRefs = false;
      if (cheapEligible) {
        bodyById.set(m.id, body);
        const atts =
          m.attachments && m.attachments.length > 0
            ? m.attachments
            : store.getAttachmentsForMessage(m.id);
        hasAttachments = (atts?.length ?? 0) > 0;
        const uuid = messageUuidOf(m);
        hasReactions = uuid ? (reactionRows.get(uuid)?.length ?? 0) > 0 : false;
        hasEntityRefs = hasAnyNavigableEntityRef(m.aiTags?.entity_refs);
      }
      return {
        id: m.id,
        inbound: m.direction === "in",
        clientVisible: cheapEligible ? true : false,
        workerNoise,
        taughtNoise,
        chatterKind: m.aiTags?.kind === "general-chatter",
        bodyChars: cheapEligible ? body.length : 0,
        hasAttachments,
        hasReactions,
        hasSpawnedInquiry: spawnedFromMsgIds.has(m.id),
        hasEntityRefs,
        hasReplyContext: !!m.inReplyToMessageId || !!m.inReplyToExternalId,
        starred: !!m.starredAt,
      };
    });
    const runs = computeSetAsideRuns(rows, standingKnown);
    const previewByRunFirstId = new Map<string, string>();
    for (const run of runs) {
      previewByRunFirstId.set(
        run.firstId,
        run.ids
          .map((id) => bodyById.get(id) ?? "")
          .filter(Boolean)
          .join(" · ")
          .slice(0, 140),
      );
    }
    return { runs, previewByRunFirstId };
  }, [
    streamMessages,
    standingKnown,
    store.contacts,
    store.inquiries,
    store.getAttachmentsForMessage,
    conversation,
    reactionRows,
  ]);

  /* Cheap partition of the runs into the three render states. Recomputes on
     presentation-state changes without re-scanning any message. */
  const setAsideFolds = useMemo(() => {
    const lineByFirstId = new Map<string, { run: SetAsideRun; preview: string }>();
    const hiddenRunById = new Map<string, SetAsideRun>();
    const refoldByLastId = new Map<string, SetAsideRun>();
    const unmuted = conversation?.senderStandingPromoUnmuted ?? {};
    for (const run of setAsideRunsResult.runs) {
      const expandedByMap = run.ids.some((id) => unmuted[id] === true);
      const forcedOpen =
        selecting ||
        (highlightedMsgId !== null && run.ids.includes(highlightedMsgId)) ||
        run.ids.some((id) => jumpRevealedIds.has(id));
      if (expandedByMap || forcedOpen) {
        /* The take-back line renders for map-expanded AND jump-revealed
           runs (both are operator-visible states worth a one-tap fold);
           selection mode suppresses it at render. */
        refoldByLastId.set(run.ids[run.ids.length - 1], run);
      } else {
        lineByFirstId.set(run.firstId, {
          run,
          preview: setAsideRunsResult.previewByRunFirstId.get(run.firstId) ?? "",
        });
        for (const id of run.ids) hiddenRunById.set(id, run);
      }
    }
    return { lineByFirstId, hiddenRunById, refoldByLastId };
  }, [setAsideRunsResult, conversation, selecting, highlightedMsgId, jumpRevealedIds]);

  /* Re-fold a stretch: delete its persisted unmute keys AND drop every
     transient reveal pinning it open (session jump-reveals + a live
     post-jump highlight), else the click reads as a ~2s no-op. */
  const refoldRun = useCallback(
    (run: SetAsideRun) => {
      store.setPromoUnmuted(conversation?.id ?? conversationId, run.ids, false);
      setJumpRevealedIds((prev) => {
        if (!run.ids.some((id) => prev.has(id))) return prev;
        const next = new Set(prev);
        for (const id of run.ids) next.delete(id);
        return next;
      });
      setHighlightedMsgId((prev) =>
        prev !== null && run.ids.includes(prev) ? null : prev,
      );
    },
    [store, conversation, conversationId],
  );

  /* ─── Call folding (2026-07-21) — see computeCallRuns in data/conversations.
     A back-to-back stretch of call logs (≥3, phone AND WhatsApp fold together)
     collapses into one "N calls" pill. Pure presentation, mirroring the album
     + set-aside partitions above: the message list is never mutated, the fold
     is computed from the stream and the operator's session-only expand set. */
  const callRuns = useMemo<CallRun[]>(() => {
    /* callFoldRowFromEvent excludes SIMULATED test rings from fold eligibility
       (isCall:false) so a burst of preview test calls renders as individual
       bubbles — each keeping its "Test" badge — instead of collapsing into a
       pill that would read as real operational history. */
    const rows = streamMessages.map((m) =>
      callFoldRowFromEvent(m.id, m.eventPayload),
    );
    return computeCallRuns(rows);
  }, [streamMessages]);

  /* Cheap partition into render states (collapsed line at the run's first id,
     every member hidden; OR expanded → each renders its own VoiceCallBubble
     and the last carries the re-fold control). A run force-opens while
     selecting, or when a jump / highlight lands inside it, so a deep-link to a
     specific call is never trapped behind the chip — mirrors setAsideFolds. */
  const callFolds = useMemo(() => {
    const lineByFirstId = new Map<string, CallRun>();
    const hiddenById = new Map<string, CallRun>();
    const refoldByLastId = new Map<string, CallRun>();
    for (const run of callRuns) {
      const forcedOpen =
        selecting ||
        (highlightedMsgId !== null && run.ids.includes(highlightedMsgId)) ||
        /* A cross-section deep-link landing on a folded call (InboxV2's
           pendingScrollMsgId → scrollToMessageId) auto-expands the run so the
           target isn't trapped behind the pill on a zero-height anchor. Covers
           any external jump path, not just this component's local reveals. */
        (scrollToMessageId != null && run.ids.includes(scrollToMessageId)) ||
        run.ids.some((id) => jumpRevealedIds.has(id));
      if (expandedCallRunIds.has(run.firstId) || forcedOpen) {
        refoldByLastId.set(run.ids[run.ids.length - 1], run);
      } else {
        lineByFirstId.set(run.firstId, run);
        for (const id of run.ids) hiddenById.set(id, run);
      }
    }
    return { lineByFirstId, hiddenById, refoldByLastId };
  }, [
    callRuns,
    selecting,
    highlightedMsgId,
    scrollToMessageId,
    jumpRevealedIds,
    expandedCallRunIds,
  ]);

  const setCallRunExpanded = useCallback((firstId: string, open: boolean) => {
    setExpandedCallRunIds((prev) => {
      if (open === prev.has(firstId)) return prev;
      const next = new Set(prev);
      if (open) next.add(firstId);
      else next.delete(firstId);
      return next;
    });
  }, []);

  return (
    /* Per-call cost for the voice rows in this thread — display-only, read from
       the immutable phone-charge ledger. Wraps the stream rather than threading a
       prop through MessageBubble, and does nothing at all in a thread with no
       calls. phone-costs-visibility-and-voice-cost-model.md, 2026-07-25. */
    <PhoneCallCostProvider messages={streamMessages}>
    {/* Column: the failed-send banner STACKS ABOVE the stream. It used to sit
        inside the row below, where flex made it a full-height sibling COLUMN —
        it stretched top-to-bottom and squeezed the messages to about one
        character wide the moment a send failed (Ben, 2026-08-07). The row
        itself stays a row: the 16px ConversationEventRail is a real side-by-side
        item and must keep sitting beside the scroll area. */}
    <div className="flex-1 flex flex-col min-h-0">
      <DeadLetterBanner failed={pendingMap.failed} toast={toast} onResendLocal={resendLocal} />
    <div className="flex-1 flex min-h-0 relative">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto pl-5 pr-6 py-3 min-h-0 bg-gray-100"
        /* overflow-anchor off so ONLY the windowing hook's manual anchoring
           moves scrollTop — no browser scroll-anchoring double-compensation. */
        style={{ overflowAnchor: "none" }}
      >
        {/* Calm-column reading lane (briefs/conversation-calm-column.md): the
            thread reads in a centered column like every messenger instead of
            full-bleed across the pane. Caps the LANE, not the bubbles — the
            2026-06-11 "no %-cap on bubbles" lock is untouched (a long message
            still fills the lane edge-to-edge). Header + composer deliberately
            stay full-width (WhatsApp-Web grammar). The scroll surface is a
            soft WALLPAPER tint (every messenger does this) so the lane's side
            margins read as designed padding, not dead white — Ben 2026-07-05:
            bare white flanks "look really stupid". Same round: lane widened
            760→920 AND anchored LEFT (was centered) — an all-left thread that
            floats mid-pane reads as a stranded island on a wide desk pane
            (odd gap between the chat list and the first bubble); Slack /
            Intercom / email clients all left-anchor. The cap keeps line
            length sane; the wallpaper makes the right-side headroom read as
            canvas. */}
        <div ref={streamContentRef} className="w-full max-w-[920px]">
        {/* Older-history loader: sticky + zero-height so it overlays the top
            of the pane without shifting layout (a real row here would move
            every bubble and fight the prepend anchoring). No data-w-key —
            invisible to the windowing measurer. */}
        {!!conversation?.uuid && loadingOlderUuid === conversation.uuid && (
          <div
            className="sticky top-0 z-10 h-0 pointer-events-none text-center text-[10px] text-gray-400"
            role="status"
            aria-live="polite"
          >
            Loading older messages…
          </div>
        )}
        {streamMessages.length === 0 &&
          (() => {
            const loadState = msgs.getConversationMsgLoadState(conversationId);
            if (loadState === "error") {
              /* A network/RLS/server failure, NOT a genuinely empty thread —
                 must read differently from "No messages yet" or the operator
                 has no idea messages exist but failed to load. One-click Retry
                 (flat bordered gray mini-button, house style) forces a fresh
                 load instead of making the operator reopen the thread. */
              return (
                <div className="text-center py-12 text-[11px] text-red-400 space-y-2">
                  <div>Couldn&apos;t load messages.</div>
                  <button
                    type="button"
                    onClick={forceReloadMessages}
                    className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
                  >
                    Retry
                  </button>
                </div>
              );
            }
            if (loadState === "loaded") {
              return (
                <div className="text-center py-12 text-[11px] text-gray-400">
                  No messages yet
                </div>
              );
            }
            /* ** NEEDS_REHOME (Ben): first-load skeleton. Shown while the
               open-time message fetch is in flight so the panel stops flashing
               the "No messages yet" empty state before the thread hydrates
               (only a genuinely-loaded-and-empty thread shows that now).
               Placeholder styling — restyle to the bubble grammar. Uses the
               gray var-flip for dark mode (no dark: variants, per house rule). */
            return (
              <div
                className="py-6 space-y-3"
                aria-label="Loading messages"
                aria-busy="true"
              >
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className={`flex ${i % 2 === 0 ? "justify-start" : "justify-end"}`}
                  >
                    <div
                      className={`h-10 rounded-2xl bg-gray-100 animate-pulse ${
                        i % 2 === 0 ? "w-48" : "w-40"
                      }`}
                    />
                  </div>
                ))}
              </div>
            );
          })()}
        {streamMessages.length > 0 &&
          msgs.getConversationMsgLoadState(conversationId) === "error" && (
            /* A BACKGROUND refresh failed but the thread already holds rows —
               show the smallest honest "couldn't refresh" hint (house style:
               tiny gray, flat bordered Retry) rather than nothing, so the
               operator knows what's on screen may be behind. Never hides the
               rows already loaded. */
            <div className="flex items-center justify-center gap-2 py-1.5 text-[10px] text-gray-400">
              <span>Couldn&apos;t refresh — showing last loaded.</span>
              <button
                type="button"
                onClick={forceReloadMessages}
                className="px-2 py-0.5 rounded border border-gray-200 hover:bg-gray-50 text-gray-500"
              >
                Retry
              </button>
            </div>
          )}
        {win.topPad > 0 && <div aria-hidden="true" style={{ height: win.topPad }} />}
        {streamMessages.slice(win.range.start, win.range.end).map((m, sliceIdx) => {
          const idx = win.range.start + sliceIdx;
          /* Wrap every rendered index in ONE measurable, keyable box. A bare
             block wrapper in normal flow is visually inert — the bubble's own
             streak margin still collapses through it exactly as before. The
             big per-item render below is unchanged; it just becomes the value
             of `content` (an IIFE) so absorbed album members / fold stubs still
             render null|zero-height and measure ~0, keeping offsets exact. */
          const content = (() => {
          /* Previous stream message drives ClientBubble streak grouping
             (same-sender + within 5 min hides the avatar + header). */
          const rawPrev = idx > 0 ? streamMessages[idx - 1] : undefined;
          /* Set-aside fold: a hidden member renders only a zero-height
             anchor stub (external jump paths — deep links, Copilot receipt
             chips — poll for msg-<id> nodes; the stub lands them at the
             fold line, matching the album's per-tile-anchor guarantee).
             The run's FIRST member also renders the stretch's one quiet
             line. */
          if (setAsideFolds.hiddenRunById.has(m.id)) {
            const line = setAsideFolds.lineByFirstId.get(m.id);
            /* Same uuid/legacy dual-anchor as the visible bubbles below, so a
               deep-link carrying the DB uuid still lands on a folded member. */
            const foldMuid = messageUuidOf(m);
            const foldUuidAnchor =
              foldMuid && foldMuid !== m.id ? (
                <span id={`msg-${foldMuid}`} aria-hidden="true" className="block h-0" />
              ) : null;
            if (!line)
              return (
                <Fragment key={m.id}>
                  {foldUuidAnchor}
                  <div id={`msg-${m.id}`} className="h-0" />
                </Fragment>
              );
            const n = line.run.ids.length;
            return (
              <Fragment key={m.id}>
                {foldUuidAnchor}
                <div id={`msg-${m.id}`} className="h-0" />
                <FoldRule title={line.preview}>
                  <span className="text-[10px] text-gray-400">
                    {line.run.label === "small-talk" ? "Small talk" : "Noise"} —{" "}
                    {n === 1 ? "1 message" : `${n} messages`} set aside
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      store.setPromoUnmuted(
                        conversation?.id ?? conversationId,
                        line.run.ids,
                        true,
                      )
                    }
                    className="px-1.5 py-0.5 text-[10px] font-medium rounded border border-gray-200 text-gray-500 hover:bg-gray-50"
                    title="Show these messages — the thread is unaffected"
                  >
                    Show
                  </button>
                </FoldRule>
              </Fragment>
            );
          }
          /* Call fold: a collapsed run of calls renders ONE "N calls" pill at
             the run's first id; every other member (and the first, behind the
             pill) renders only a zero-height anchor so a deep-link / event-rail
             jump to a specific call still resolves. Sits with the set-aside
             fold (both hide rows behind a summary) and before the album +
             normal-bubble paths. */
          if (callFolds.hiddenById.has(m.id)) {
            const run = callFolds.lineByFirstId.get(m.id);
            const callMuid = messageUuidOf(m);
            const callUuidAnchor =
              callMuid && callMuid !== m.id ? (
                <span id={`msg-${callMuid}`} aria-hidden="true" className="block h-0" />
              ) : null;
            if (!run)
              return (
                <Fragment key={m.id}>
                  {callUuidAnchor}
                  <div id={`msg-${m.id}`} className="h-0" />
                </Fragment>
              );
            return (
              <Fragment key={m.id}>
                {callUuidAnchor}
                <div id={`msg-${m.id}`} className="h-0" />
                <CallFoldPill
                  run={run}
                  onExpand={() => setCallRunExpanded(run.firstId, true)}
                />
              </Fragment>
            );
          }
          /* First visible message after a folded stretch OR an expanded
             stretch's take-back divider starts a fresh streak — a
             headerless continuation bubble would look like it continues
             the divider line. */
          const prevMessage =
            rawPrev &&
            (setAsideFolds.hiddenRunById.has(rawPrev.id) ||
              setAsideFolds.refoldByLastId.has(rawPrev.id) ||
              callFolds.hiddenById.has(rawPrev.id) ||
              callFolds.refoldByLastId.has(rawPrev.id))
              ? undefined
              : rawPrev;
          /* Photo-burst album: a member after the first was folded into the
             album rendered at the run's first message — skip it here. */
          if (absorbedIds.has(m.id)) return null;
          /* The run's first message renders the whole album once. Each tile
             keeps its own msg-<id> anchor, so quoted-reply + event-rail
             jumps still resolve to the individual photo. */
          const album = albumByFirstId.get(m.id);
          if (album) {
            const albumRx = reactionsOfRun(album);
            const albumSelected =
              selecting && album.every((r) => selectedIds!.has(r.id));
            return (
              <div
                key={m.id}
                className={`relative transition-all ${
                  selecting ? "cursor-pointer rounded-lg" : ""
                } ${albumSelected ? "bg-gray-50 ring-1 ring-accent-ring" : ""}`}
                {...(selectEntryHandlers(m) ?? {})}
                onClickCapture={
                  selecting
                    ? (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        toggleSelected(m);
                      }
                    : undefined
                }
              >
                {selecting && <SelectDot on={albumSelected} />}
                <PhotoAlbumBubble
                  messages={album}
                  conversation={conversation}
                  prevMessage={prevMessage}
                  highlightedMsgId={highlightedMsgId}
                  onOpenAttachment={onOpenAttachment}
                  onReply={onReply}
                  onCommentInternal={onCommentInternal}
                  /* Route MY reaction ops to the member that already holds my
                     reaction (else the album default) — a replace/remove must
                     never land on a different photo of the burst. */
                  onReact={(m, emoji) => handleReact(albumRx.mineTarget ?? m, emoji)}
                  myReaction={albumRx.mine}
                  reactions={albumRx.badges}
                  onForwardMessage={onForwardMessage}
                  onEnterSelect={enterSelect}
                  onHideMessages={handleHideMessages}
                  onStarToggleRun={handleStarToggleRun}
                  runStarred={album.some((r) => !!r.starredAt)}
                />
              </div>
            );
          }
          /* Resolve the message this bubble is answering (if any) so the
             bubble can render its quoted snippet — the "this answers that"
             cue that keeps an interleaved email + WhatsApp stream legible.
             Two reply links coexist (2026-07-07): the local id, stamped when
             the operator replies in SPRKS, and the WhatsApp-native link
             (inReplyToExternalId, worker-captured contextInfo) for replies
             made on the phone — resolved against loaded externalIds. */
          const quotedMessage = m.inReplyToMessageId
            ? (streamMessages.find((q) => q.id === m.inReplyToMessageId) ?? null)
            : m.inReplyToExternalId
              ? (streamMessages.find(
                  (q) => q.externalId === m.inReplyToExternalId,
                ) ?? null)
              : null;
          const rx = reactionsOf(m);
          /* Last member of an operator-expanded set-aside stretch carries
             the take-back — one quiet line re-folds the whole run. */
          const refoldTarget = setAsideFolds.refoldByLastId.get(m.id);
          /* Same for an expanded CALL run — its last call carries the
             "collapse back to N calls" control. */
          const callRefoldTarget = callFolds.refoldByLastId.get(m.id);
          /* A deep-link jump may carry the DB uuid (offer_ledger.source_message_id,
             stone_sightings.message_id) while this bubble's anchor is keyed on the
             UI id — which is `legacy_id ?? uuid` (or an outbound client id). When
             they differ, also emit a zero-height `msg-<uuid>` anchor so the jump
             lands whichever id form it was given. */
          const muid = messageUuidOf(m);
          return (
            <Fragment key={m.id}>
            {muid && muid !== m.id && (
              <span id={`msg-${muid}`} aria-hidden="true" className="block h-0" />
            )}
            <div
              id={`msg-${m.id}`}
              className={`relative transition-all ${
                highlightedMsgId === m.id
                  ? "ring-2 ring-amber-400 rounded-lg bg-amber-100/60"
                  : ""
              } ${selecting ? "cursor-pointer rounded-lg" : ""} ${
                selecting && selectedIds!.has(m.id)
                  ? "bg-gray-50 ring-1 ring-accent-ring"
                  : ""
              }`}
              {...(selectEntryHandlers(m) ?? {})}
              onClickCapture={
                selecting && isSelectable(m)
                  ? (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      toggleSelected(m);
                    }
                  : undefined
              }
            >
              {selecting && isSelectable(m) && <SelectDot on={selectedIds!.has(m.id)} />}
              <MessageBubble
                message={m}
                conversation={conversation}
                onRelease={onRelease}
                releaseDraftFor={releaseDraftFor}
                onCommentInternal={onCommentInternal}
                onApproveAI={onApproveAI}
                onEditAI={onEditAI}
                onRejectAI={onRejectAI}
                onShowSource={handleShowSource}
                onOpenDeal={onOpenDeal}
                pendingStatus={pendingMap.byMessageId.get(m.id) ?? null}
                prevMessage={prevMessage}
                onEntityClick={onEntityClick}
                onOpenAttachment={onOpenAttachment}
                onReply={onReply}
                quotedMessage={quotedMessage}
                onStarToggle={handleStarToggle}
                onDeleteComment={handleDeleteComment}
                onReact={handleReact}
                myReaction={rx.mine}
                reactions={rx.badges}
                onForwardMessage={onForwardMessage}
                onSendToTeamRoom={onSendToTeamRoom}
                onEnterSelect={enterSelect}
                onHideMessages={handleHideMessages}
                onRequestRevoke={handleRequestRevoke}
                revokeState={revokeStateOf(m)}
              />
            </div>
            {refoldTarget && !selecting && (
              <FoldRule>
                <button
                  type="button"
                  onClick={() => refoldRun(refoldTarget)}
                  className="px-1.5 py-0.5 text-[10px] font-medium rounded border border-gray-200 text-gray-400 hover:bg-gray-50"
                  title="Fold this stretch away again — presentation only"
                >
                  Set aside again
                </button>
              </FoldRule>
            )}
            {callRefoldTarget && !selecting && (
              <FoldRule>
                <button
                  type="button"
                  onClick={() => setCallRunExpanded(callRefoldTarget.firstId, false)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border border-gray-200 text-gray-400 hover:bg-gray-50"
                  title="Fold these calls back into one line — presentation only"
                >
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 10l4-4 4 4" />
                  </svg>
                  Fold {callRefoldTarget.total} calls
                </button>
              </FoldRule>
            )}
            </Fragment>
          );
          })();
          return (
            <div key={m.id} data-w-key={m.id}>
              {content}
            </div>
          );
        })}
        {win.bottomPad > 0 && <div aria-hidden="true" style={{ height: win.bottomPad }} />}
        </div>
      </div>
      {/* ─── Select-mode bulk bar ─── */}
      {selecting && (
        /* whitespace-nowrap throughout: a squeezed pane must never wrap the
           pill's labels onto multiple lines (the three-line "Remove from
           inbox" bar, 2026-07-15). */
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-1.5 shadow-xl whitespace-nowrap">
          <span className="px-1 text-[11px] font-semibold text-gray-700 tabular-nums">
            {selectedIds!.size} selected
          </span>
          <button
            type="button"
            onClick={bulkCopy}
            className="px-2 py-1 rounded-md border border-gray-200 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
          >
            Copy
          </button>
          {onForwardMessage && (
            <button
              type="button"
              onClick={() => {
                if (selectedMessages.length === 0) {
                  toast.show("Nothing selected", "warn");
                  return;
                }
                /* NEVER forward internal rows to a buyer — only real client-channel
                   messages leave the building. `clientVisible` excludes team notes,
                   system events and AI rows by construction, so an internal note in
                   the selection can't be prefilled into the external forward. */
                const forwardable = selectedMessages.filter((m) => classifyMessage(m).clientVisible);
                if (forwardable.length === 0) {
                  toast.show("Only client messages can be forwarded", "warn");
                  return;
                }
                onForwardMessage(forwardable);
                exitSelect();
              }}
              className="px-2 py-1 rounded-md border border-gray-200 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
            >
              Forward…
            </button>
          )}
          <button
            type="button"
            onClick={() => void bulkStar()}
            className="px-2 py-1 rounded-md border border-gray-200 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
          >
            Star
          </button>
          {allSelectedAreComments ? (
            /* Pure team-comment selection → the shared soft-delete (removes the
               internal note for the whole team, as before). */
            <button
              type="button"
              onClick={() => void bulkDelete()}
              className="px-2 py-1 rounded-md border border-red-200 text-[11px] font-medium text-red-600 hover:bg-red-50"
              title="Delete these team comments for everyone"
            >
              Delete
            </button>
          ) : (
            /* Any client message in the mix → WhatsApp's "delete for me"
               (per-operator hide — the business record is never destroyed;
               reversible). ONE word like its siblings: the long label wrapped
               to three lines and broke the pill bar (Ben, 2026-07-15). */
            <button
              type="button"
              onClick={() => void handleHideMessages(selectedMessages)}
              className="px-2 py-1 rounded-md border border-red-200 text-[11px] font-medium text-red-600 hover:bg-red-50 whitespace-nowrap"
              title="Delete for me — removes them from your inbox, reversible; nothing changes on WhatsApp"
            >
              Delete
            </button>
          )}
          <button
            type="button"
            onClick={exitSelect}
            className="px-2 py-1 rounded-md text-[11px] text-gray-500 hover:bg-gray-100"
            title="Exit select mode"
          >
            ✕
          </button>
        </div>
      )}
      {/* Vertical event rail — time-scrubber with AI-curated anchors
          (v1: ticket births only). Lives alongside the native scrollbar
          so scrolling feels normal, but the rail adds "jump to where
          this ticket was born" for long-running threads. */}
      <ConversationEventRail
        scrollRef={scrollRef}
        messages={messages}
        conversationId={conversationId}
        onJump={handleShowSource}
        resolveOffsetTop={resolveEventOffsetTop}
      />
    </div>
    </div>
    </PhoneCallCostProvider>
  );
}
