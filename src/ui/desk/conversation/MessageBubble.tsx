"use client";

/* ═══ MessageBubble — unified rendering for Conversation messages ═══
   Handles all message types: inbound client, outbound client, internal
   team chat, AI agent drafts, system events.

   Per brief: src/docs/briefs/inbox-pipeline-rebuild.md §5.3 */

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useDeskSelector, shallowEqualDesk } from "@/ui/desk/DeskStore";
import { useMessages } from "@/logic/stores/messagesStore";
import { useUserLanguages } from "@/lib/lang/useUserLanguages";
import {
  asWrittenSetOf,
  needsArrivalRendering,
  readsAsWritten,
  showsBothFor,
  langLabel as sharedLangName,
} from "@/lib/lang/userLanguages";
import { DimmedOriginal } from "@/ui/desk/conversation/DimmedOriginal";
import { LangTag } from "@/ui/shared/LangTag";
import { useAutoTranslateMessage } from "@/logic/lang/useAutoTranslate";
import { TranslatedText } from "@/ui/desk/conversation/TranslatedText";
import { detectMessageLanguage } from "@/logic/lang/clientLanguage";
import { getConnectionIdentity } from "@/data/integrations";
import { useToast } from "@/ui/Toast";
import { ChannelIcon } from "@/ui/Icons";
import { CallBackButton } from "@/ui/chrome/softphone/CallBackButton";
import { resolveCallbackLine } from "@/logic/desk/callbackTarget";
import { useCurrentOperatorIdOrDefault } from "@/lib/auth/useCurrentOperatorId";
import { MessageAttachments } from "@/ui/desk/conversation/AttachmentChips";
import { attKind, attName, attDownloadHref, formatDuration } from "@/ui/desk/conversation/AttachmentCard";
import {
  MediaMosaic,
  MOSAIC_MAX_VISIBLE,
  MOSAIC_W,
  SINGLE_MAX_W,
  isPlainMedia,
  type MosaicItem,
} from "@/ui/desk/conversation/MediaMosaic";
import { useThreadSignedAttachments } from "@/ui/desk/conversation/useSignedAttachments";
import { ProposalCard } from "@/ui/desk/inbox/ProposalCard";
import { TierChip } from "@/ui/Shared";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import type {
  Conversation,
  Message,
  Attachment,
  MessageAiTags,
} from "@/data/conversations";
import { cleanEmailBody } from "@/logic/desk/cleanEmailBody";
import { classifyMessage } from "@/logic/desk/classifyMessage";
import { segmentBody } from "@/logic/desk/segmentBody";
import {
  selectConversationDisplayName,
  selectConversationDisplayHandle,
} from "@/logic/desk/selectConversationDisplayName";
import { resolveConversationContact } from "@/logic/desk/resolveConversationContact";
import {
  groupMessageSenderHandle,
  groupMessageSenderName,
  groupParticipantKey,
  isGroupConversation,
} from "@/lib/inbox/groupName";
import {
  useAbbreviationPreview,
  resolveAbbreviation,
} from "@/ui/desk/conversation/AbbreviatedBubble";
import { isLearnedNoise } from "@/lib/inbox/noisePatterns";
import {
  HoverActionCluster,
  ReactionBadges,
  canReactToMessage,
  canRevokeOnWhatsApp,
  type MessageMenuItem,
  type ReactionBadge,
} from "@/ui/desk/conversation/MessageActions";

/* ─── Operator abbreviation corrections (localStorage) ───
   Same key the abbreviated-row used (`sprks.inbox.abbrev-edit.v1.<id>`)
   so any correction an operator already made survives this change.
   Until Ife's worker ships the `abbreviation_corrections` table, the
   edited summary lives here per message id. */
const ABBREV_EDIT_KEY = (messageId: string) =>
  `sprks.inbox.abbrev-edit.v1.${messageId}`;
/* Raw model failures that must never reach the UI as a headline verbatim —
   see `showsAbbrevHeadline` in ClientBubble. Module scope: same 3 strings
   for every message, no reason to allocate a Set per render. */
const FAILED_ABBREV_TOKENS = new Set(["unclear", "n/a", "unknown"]);
function readCorrectedAbbreviation(messageId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ABBREV_EDIT_KEY(messageId));
  } catch {
    return null;
  }
}
function writeCorrectedAbbreviation(messageId: string, text: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ABBREV_EDIT_KEY(messageId), text);
  } catch {
    /* localStorage quota / disabled — silently degrade */
  }
}

const AI_ICON = (
  <svg width="11" height="11" fill="currentColor" viewBox="0 0 16 16">
    <path d="M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z" />
  </svg>
);

const SYSTEM_ICON = (
  <svg width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 16 16">
    <circle cx="8" cy="8" r="6" />
    <path d="M8 5v3.5l2 1.5" />
  </svg>
);

const RELEASED_ICON = (
  <svg width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 16 16">
    <path d="M3 8l4 4 7-9" />
  </svg>
);

const DEAL_ORIGIN_ICON = (
  <svg width="9" height="9" viewBox="0 0 16 16" fill="currentColor">
    <path d="M8 1l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />
  </svg>
);

/* Format a deal's createdAt compactly for the origin chip. Includes the
   year once the message is older than ~6 months so that a year-long
   WhatsApp thread still disambiguates "15 Jan 2024" from "15 Jan 2026". */
function formatOriginDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const ageMs = now.getTime() - d.getTime();
  const older = ageMs > 180 * 86_400_000;
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    ...(sameYear && !older ? {} : { year: "numeric" }),
  });
}

import type { PendingMessageRow } from "@/lib/supabase/pendingMessagesRepo";
import { usePhoneCallCost } from "@/ui/desk/conversation/PhoneCallCostContext";
import { NumberCallHistoryDrawer } from "@/ui/desk/conversation/NumberCallHistoryDrawer";

type MessageBubbleProps = {
  message: Message;
  /** Parent conversation — passed down so inbound bubbles can fall
      back to `conversation.unlinkedSender` when `message.fromContactId`
      doesn't resolve to a linked Contact. Optional so legacy callers
      compile; bubble degrades to "Unknown" if not provided. */
  conversation?: Conversation;
  /** If this message is followed by a big time gap in the stream AND
      it's a system event, the gap renders inline on the event chip
      instead of as its own band. 2026-04-20 next-inbox. */
  trailingGap?: { fromISO: string; toISO: string };
  /** Release a team note to the client. `finalText` carries the edited,
      client-ready text from the two-click guard's confirm step; absent =
      open the full ReleaseDialog (the "More options" affordance). */
  onRelease?: (messageId: string, finalText?: string) => void;
  /** Cleaned, client-ready version of a team note — shown editable on the
      first click of the release guard so nothing internal leaks verbatim. */
  releaseDraftFor?: (messageId: string) => string;
  /** Show the "Approve / Edit / Reject" buttons on AI proposal messages */
  onApproveAI?: (messageId: string) => void;
  onEditAI?: (messageId: string) => void;
  onRejectAI?: (messageId: string) => void;
  /** For released messages, show a link back to the internal source */
  onShowSource?: (sourceId: string) => void;
  /** Open the ticket/deal that was spawned from this message. Used by
      the inline deal-origin chip so years-long conversations still
      reveal which message birthed each ticket when scrolled to. */
  onOpenDeal?: (dealId: string) => void;
  /** Live pending_messages row for this message (if outbound + queued
      or freshly sent). Drives the "sending…/sent ✓/stalled/failed" chip
      shown next to the timestamp. Provided by SingleStreamChat via the
      usePendingStatusMap hook. */
  pendingStatus?: PendingMessageRow | null;
  /** Previous message in the stream — used by AbbreviatedBubble for
      streak grouping (consecutive same-sender bubbles within 5 min
      share an avatar and hide their per-bubble sender header). */
  prevMessage?: Message;
  /** Click an entity chip on an abbreviated bubble to jump to the
      linked stone / inquiry / document / appointment. Bubbles to
      ConversationPanel which routes onNavigate to the right section. */
  onEntityClick?: (
    kind: "stone" | "inquiry" | "document" | "appointment",
    id: string,
  ) => void;
  /** Open an attachment in the in-app viewer (docked panel, paged across
      the whole thread) instead of a new browser tab. Threaded down to the
      AttachmentChips on each bubble. */
  onOpenAttachment?: (att: Attachment) => void;
  /** Quote-reply — start a reply that targets THIS specific message.
      Hovering any client bubble reveals a "↩ Reply" affordance; clicking
      it bubbles the message up so the composer can pin the answer to it
      (sets `inReplyToMessageId`). The per-person Conversation stays one
      stream; this is how the operator says "I'm answering THIS one." */
  onReply?: (message: Message) => void;
  /** "Comment on this" — start an internal team note anchored to this
      client message (composer flips to team mode). Distinct from onReply,
      which answers the client. Revealed on the same hover affordance. */
  onCommentInternal?: (message: Message) => void;
  /** The message THIS bubble is replying to, already resolved by the
      stream (looked up via `message.inReplyToMessageId`). When present the
      bubble renders a compact quoted snippet above its body so the answer
      is self-evidently pinned to its question — even an email answered
      before a later WhatsApp arrived. */
  quotedMessage?: Message | null;
  /* ─── v3 hover-cluster actions (conversation-reply-actions, 2026-07-06) ─── */
  /** Send / replace / remove ("" emoji) the operator's WhatsApp reaction. */
  onReact?: (message: Message, emoji: string) => void;
  /** The operator's own live reaction emoji on this message, if any. */
  myReaction?: string | null;
  /** Grouped live reactions on this message (client + team, honest states). */
  reactions?: ReactionBadge[];
  /** Toggle the team-visible star. */
  onStarToggle?: (message: Message) => void;
  /** Soft-delete an internal team comment (never client rows). */
  onDeleteComment?: (message: Message) => void;
  /** Forward one message (or an album run) to a buyer. */
  onForwardMessage?: (messages: Message[]) => void;
  /** Send one message into a Team room (internal channel). */
  onSendToTeamRoom?: (message: Message) => void;
  /** Enter multi-select mode, pre-selecting this message. */
  onEnterSelect?: (message: Message) => void;
  /** "Remove from my inbox" — per-operator hide (any message[s], reversible).
      Takes an array so an album run hides as one undoable action. Distinct
      from onDeleteComment (shared delete, team comments only) and from
      onRequestRevoke (real WhatsApp delete-for-everyone). */
  onHideMessages?: (messages: Message[]) => void;
  /** "Delete for everyone on WhatsApp" — queue a real Baileys revoke. Only
      wired when canRevokeOnWhatsApp(message) holds (own recent WA send). */
  onRequestRevoke?: (message: Message) => void;
  /** Live revoke-queue state for this message — drives the honest
      "deleting…" / "couldn't delete" chip before the tombstone lands. */
  revokeState?: { pending: boolean; failed: boolean; done: boolean; error?: string | null; mine: boolean } | null;
};

/* AI-extract chip — renders on inbound client messages where the
   AI triage pipeline detected structured spec (stones, jewels,
   services) or flagged urgency. Without this, the operator has no
   way to know the AI parsed something useful out of the inbound.
   2026-05-17: also surfaces the triage CLASSIFICATION (real_lead /
   industry_outreach / bs_lookalike / real_spam) as a primary verdict
   badge so the operator can audit AI accuracy. The worker writes the
   verdict into ai_extract under _classification / _confidence /
   _reason. */
type AiClassification =
  | "real_lead"
  | "industry_outreach"
  | "bs_lookalike"
  | "real_spam"
  | "auto_reply"
  | "bounce";
interface AiExtract {
  stones?: Array<{ shape?: string; carat?: number | string; color?: string; clarity?: string; cut?: string }>;
  jewels?: Array<{ kind?: string }>;
  services?: Array<{ kind?: string }>;
  asks?: string[];
  urgency?: "high" | "medium" | "low";
  confidence?: number;
  /* Triage verdict — same JSON blob, prefixed with _ so it doesn't
     collide with future extract fields. */
  _classification?: AiClassification | string;
  _confidence?: number | null;
  _reason?: string | null;
}

const CLASSIFICATION_META: Record<
  string,
  { label: string; tone: string; weight: number }
> = {
  real_lead: {
    label: "Inquiry",
    tone: "border-emerald-300 bg-emerald-50 text-emerald-800",
    weight: 4, // most operator-relevant
  },
  industry_outreach: {
    label: "Outreach",
    tone: "border-amber-200 bg-amber-50 text-amber-700",
    weight: 2,
  },
  bs_lookalike: {
    label: "Lookalike",
    tone: "border-gray-300 bg-gray-50 text-gray-600",
    weight: 1,
  },
  real_spam: {
    label: "Spam",
    tone: "border-gray-200 bg-gray-50 text-gray-500",
    weight: 0,
  },
  /* Automated mail — the worker tags these and skips AI triage so they
     don't burn budget or create draft inquiries. Shown muted but
     readable (text-gray-500 = 4.8:1 contrast on gray-50, vs gray-400
     which fails WCAG AA at 9px). Operator scans inbound; passive
     doesn't mean invisible. */
  auto_reply: {
    label: "Auto-reply",
    tone: "border-gray-200 bg-gray-50 text-gray-500",
    weight: 0,
  },
  bounce: {
    label: "Bounce",
    tone: "border-gray-200 bg-gray-50 text-gray-500",
    weight: 0,
  },
};

/* ─── Per-message AI substance (inbox-ai-deal-memory, 2026-07-06) ───
   The always-on extract COUNT pill ("AI 1 ask") is dissolved: a count of
   questions the operator's eyes already see is meta-noise, and its
   urgency-by-color coding (violet/amber/red) was unlabeled and read as
   random. Since 2026-07-07 NO always-on AI mark survives on a bubble —
   the red "Urgent" chip went too (an AI vibe-grade on one message, in
   the wrong place to steer triage; the "To answer" pile owns that job).
   Everything the AI read out of the message — the ask
   sentences verbatim, compact spotted specs, the triage verdict, noise
   teaching — lives one tap away behind the "✦ AI" footer toggle.
   aiExtract is worker-written JSON and must be treated as untrusted:
   every field is guarded so a partial/malformed shape renders nothing
   rather than crashing the thread. */
export function aiExtractSubstance(extract: AiExtract): {
  asks: string[];
  spotted: string[];
} {
  const asks = Array.isArray(extract.asks)
    ? extract.asks.filter(
        (a): a is string => typeof a === "string" && a.trim().length > 0,
      )
    : [];
  const spotted: string[] = [];
  if (Array.isArray(extract.stones)) {
    for (const s of extract.stones) {
      if (!s || typeof s !== "object") continue;
      /* Carat 0 / "0" means "unknown", not a zero-carat stone — drop it
         rather than print a nonsense "0ct" spec (review finding). */
      const carat =
        (typeof s.carat === "number" && s.carat > 0) ||
        (typeof s.carat === "string" && s.carat.trim() && s.carat.trim() !== "0")
          ? `${s.carat}ct`
          : null;
      const bits = [carat, s.shape, s.color, s.clarity, s.cut]
        .filter((b): b is string => typeof b === "string" && b.length > 0);
      if (bits.length > 0) spotted.push(bits.join(" "));
    }
  }
  if (Array.isArray(extract.jewels)) {
    for (const j of extract.jewels) {
      if (j && typeof j === "object" && typeof j.kind === "string" && j.kind)
        spotted.push(j.kind);
    }
  }
  if (Array.isArray(extract.services)) {
    for (const s of extract.services) {
      if (s && typeof s === "object" && typeof s.kind === "string" && s.kind)
        spotted.push(s.kind);
    }
  }
  return { asks, spotted };
}

/* Outbound delivery chip — renders next to the timestamp on outbound
   messages with a live pending_messages row. States:
     queued + <30s old → "sending…" (gray, pulsing)
     queued + ≥30s old → "stalled" (amber — worker likely down)
     claimed           → "sending…"
     sent              → "✓" (gray check; preserves the existing
                         delivered_at flip from the worker once wired)
     failed / dead     → "!" (red — banner above the chat has the
                         retry/discard affordance) */
export function PendingChip({
  status,
  light = false,
}: {
  status: PendingMessageRow;
  /** Light variant for the solid fixed-hex violet bubble — the default
      gray/amber/red status colors are near-invisible on #7c3aed (worst on
      "failed", the state that matters most). Literal rgba/hex values on
      purpose: white + accent utilities var-flip in dark mode, and this chip
      sits on a mode-independent background. */
  light?: boolean;
}) {
  const ageSeconds = (() => {
    const next = new Date(status.next_attempt_at).getTime();
    return Math.max(0, Math.floor((Date.now() - next) / 1000));
  })();
  const isStalled =
    (status.status === "queued" || status.status === "claimed") && ageSeconds > 30;
  const muted = light ? "text-[rgba(255,255,255,0.8)]" : "text-gray-400";

  if (status.status === "sent") {
    /* Honest delivery: the worker stamps metadata.delivered=false when an
       outbound was only STORED, not delivered live — a website-chat reply to a
       visitor who has already left the page (it replays into their chat when
       they return). Show a distinct neutral "stored" marker instead of a green
       "delivered" tick. Email / WhatsApp report delivered=true (a successful
       send IS delivery), so this only ever fires for a genuine store-and-forward
       deferral — gated on the delivery state, not the channel. */
    if (status.metadata?.delivered === false) {
      return (
        <span
          className={`text-[10px] ${muted}`}
          title="Stored — the visitor left the page, so they'll see this when they return"
        >
          stored
        </span>
      );
    }
    return (
      <span className={`text-[10px] ${muted}`} title="Delivered">✓</span>
    );
  }
  if (status.status === "failed" || status.status === "dead") {
    return (
      <span
        className={`text-[10px] font-semibold ${
          light ? "text-[#fecaca]" : "text-red-600"
        }`}
        title={status.last_error ?? "send failed — see banner above"}
      >
        ! send failed
      </span>
    );
  }
  if (isStalled) {
    return (
      <span
        className={`text-[10px] ${light ? "text-[#fde68a]" : "text-amber-600"}`}
        title="Worker hasn't picked this up in 30+ seconds. May be offline."
      >
        stalled · {ageSeconds}s
      </span>
    );
  }
  return (
    <span className={`text-[10px] animate-pulse ${muted}`} title="Queued for delivery">
      sending…
    </span>
  );
}

/* ─── Format the per-message stamp ───
   Always shows the exact send time. The day is added once the message is
   no longer from today; the year only when it's from a past year (the
   in-flow date dividers that used to carry day/year are gone — 2026-06-08).
   Today "14:32" · older-this-year "08 May, 14:32" · past-year
   "08 May 2024, 14:32". */
function formatTime(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const startThat = new Date(d);
  startThat.setHours(0, 0, 0, 0);
  if (startThat.getTime() === startToday.getTime()) return time;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const date = d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `${date}, ${time}`;
}

/* ─── Channel ribbon ─── the icon + tinted uppercase tag next to the sender
   name. This treatment was the reference look the app-wide unification
   adopted; the local copy folded into the shared <ChannelIcon> (badge mode)
   on 2026-06-10 — see briefs/captures/2026-06-10-unify-channel-icons.md. */

/* ─── Language flag + name rendering ───
   Shared roster module (multilingual-inbox 2026-07-11) — one source for
   flags/names across bubbles, settings and the rail. Same fallbacks the
   old local maps had (upper-cased code / "another language"). */
const langName = sharedLangName;

/* ─── System event bubble (thin horizontal divider) ───
   Clickable when the event references a deal — opens the deal pipe so
   the seller can see what the event is about without hunting. When
   there's no dealId, falls back to a non-interactive chip (the chip
   already looks clickable, so we suppress the pointer cursor in that
   case to avoid dead-click confusion). 2026-04-20 next-inbox. */
function SystemEventBubble({
  message,
  trailingGap,
  onOpenDeal,
}: {
  message: Message;
  trailingGap?: { fromISO: string; toISO: string };
  onOpenDeal?: (dealId: string) => void;
}) {
  /* Prefer the structured dealId; fall back to a regex on the body so
     legacy seed messages that encode the deal reference in text
     ("Deal D-1878 closed · …") still link out until the data layer
     backfills the field. Matches `D-`, `D-NNNN`, `SFD-NNN` prefixes. */
  const bodyDealMatch = message.body?.match(/\b([A-Z]{1,4}-\d{2,6})\b/);
  const dealId = message.dealId ?? bodyDealMatch?.[1] ?? null;
  const clickable = !!dealId && !!onOpenDeal;
  /* Gap suffix — short "+ 730d hidden" pill tacked onto the end of the
     event chip when there's a big time gap to the next message. Same
     click behaviour as the standalone GapBand: today it's a
     placeholder, under the brief it becomes a fetch trigger when
     archived pagination ships. 2026-04-20. */
  const [gapLoaded, setGapLoaded] = useState(false);
  const gapDays = trailingGap
    ? Math.round(
        (new Date(trailingGap.toISO).getTime() -
          new Date(trailingGap.fromISO).getTime()) /
          86_400_000,
      )
    : 0;
  /* Dark mode is handled by CSS-variable flip in globals.css (`.dark {
     --color-gray-500: #9ca3af; … }`), so gray-N values invert
     automatically. Adding `dark:` variants fights that system and
     re-dims already-dim elements — the previous `dark:bg-gray-800/50`
     override was doing exactly that. Chip now uses `bg-gray-100` which
     lifts cleanly off the page bg in both modes (light: #f3f4f6 on
     white; dark: #1f2937 on #0a0f1a). Hover uses `bg-gray-50` which is
     a full step up in both modes. 2026-04-22 dark-mode fix. */
  const chipClass = `flex items-center gap-1.5 text-[10px] text-gray-600 px-2 py-1 bg-gray-100 rounded-full border border-transparent ${
    clickable
      ? "cursor-pointer hover:border-gray-300 hover:text-gray-800 hover:bg-gray-50 transition-colors"
      : ""
  }`;
  const content = (
    <>
      {SYSTEM_ICON}
      <span>{message.body}</span>
      {clickable && (
        <span className="text-gray-500" aria-hidden="true">
          →
        </span>
      )}
      <span className="text-gray-400" suppressHydrationWarning>
        · {formatTime(message.createdAt)}
      </span>
    </>
  );
  const gapSuffix = trailingGap ? (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setGapLoaded(true);
      }}
      disabled={gapLoaded}
      className={`text-[9px] px-1.5 py-[1px] rounded-full border tabular-nums leading-none ${
        gapLoaded
          ? "border-gray-200 bg-gray-50 text-gray-400 cursor-default"
          : "border-gray-300 bg-gray-100 text-gray-600 hover:bg-gray-50 hover:border-gray-400"
      }`}
      title={
        gapLoaded
          ? "No archived messages found"
          : `Load ${gapDays}-day archived stretch`
      }
    >
      {gapLoaded ? `no archive` : `+ ${gapDays}d hidden`}
    </button>
  ) : null;
  return (
    <div className="flex items-center gap-2 my-1.5">
      <div className="h-px flex-1 bg-gray-200" />
      {clickable ? (
        <button
          type="button"
          onClick={() => onOpenDeal?.(dealId!)}
          className={chipClass}
          title={`Open ${dealId}`}
        >
          {content}
        </button>
      ) : (
        <div className={chipClass}>{content}</div>
      )}
      {gapSuffix}
      <div className="h-px flex-1 bg-gray-200" />
    </div>
  );
}

/* ─── AI agent bubble — for internal-track AI drafts and notes ─── */
function AIAgentBubble({
  message,
  attachments,
  onApproveAI,
  onEditAI,
  onRejectAI,
  onOpenAttachment,
}: {
  message: Message;
  attachments: Attachment[];
  onApproveAI?: (id: string) => void;
  onEditAI?: (id: string) => void;
  onRejectAI?: (id: string) => void;
  onOpenAttachment?: (att: Attachment) => void;
}) {
  const isActionableDraft = /reply_drafter|quote_composer|payment_notifier|shipping_notifier|mounting_matcher|follow_up_drafter/.test(
    message.fromAIAgent || "",
  );
  /* Structured AI proposal — take over the bubble body with ProposalCard.
     The violet AI avatar + agent label stay so the timeline still reads
     as an AI turn, but the content block is the variant-specific card. */
  const hasProposal = !!message.proposalKind && !!message.proposalPayload;
  return (
    /* v3 single-stream — narrow 2px violet gutter signals AI turn
       without washing the whole bubble. Identity comes from the violet
       ✦ avatar + violet header label; the card content stays clean so
       long threads with many AI turns don't read as wallpaper. */
    <div className="flex gap-2 my-2 pl-2 border-l-[2px] border-gray-300 py-1 pr-1">
      <div className="w-6 h-6 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center shrink-0 mt-0.5">
        {AI_ICON}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 mb-0.5">
          <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
            {message.fromAIAgent?.replace(/_/g, " ") ?? "AI"}
          </span>
          <span className="text-[10px] text-gray-400" suppressHydrationWarning>· {formatTime(message.createdAt)}</span>
        </div>
        {hasProposal ? (
          <>
            {/* One-line intro body above the card — optional, keeps the AI's
                natural-language lead so the timeline stays readable. */}
            {message.body && (
              <div className="text-[11px] text-gray-500 mb-1.5 leading-relaxed break-words [overflow-wrap:anywhere]">
                {message.body}
              </div>
            )}
            <ProposalCard
              payload={message.proposalPayload!}
              onApprove={() => onApproveAI?.(message.id)}
              onEdit={() => onEditAI?.(message.id)}
              onReject={() => onRejectAI?.(message.id)}
            />
            {attachments.length > 0 && (
              <div className="mt-2">
                <MessageAttachments attachments={attachments} senderName={message.fromAIAgent?.replace(/_/g, " ") ?? "AI"} channel={message.channel} createdAt={message.createdAt} onOpen={onOpenAttachment} />
              </div>
            )}
          </>
        ) : (
          <div className="bg-white border border-gray-200 rounded-lg p-2.5">
            <div className="text-[12px] text-gray-700 whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">
              {message.body}
            </div>
            {attachments.length > 0 && (
              <div className="mt-2">
                <MessageAttachments attachments={attachments} senderName={message.fromAIAgent?.replace(/_/g, " ") ?? "AI"} channel={message.channel} createdAt={message.createdAt} onOpen={onOpenAttachment} />
              </div>
            )}
            {isActionableDraft && (
              <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-gray-200">
                <button
                  onClick={() => onApproveAI?.(message.id)}
                  className="px-2.5 py-1 rounded-md bg-[#0A84FF] text-white text-[10px] font-medium hover:bg-[#0071E3]"
                >
                  ✓ Approve
                </button>
                <button
                  onClick={() => onEditAI?.(message.id)}
                  className="px-2.5 py-1 rounded-md border border-gray-200 text-[10px] text-gray-600 hover:bg-gray-50"
                >
                  ✎ Edit
                </button>
                <button
                  onClick={() => onRejectAI?.(message.id)}
                  className="px-2.5 py-1 rounded-md text-[10px] text-gray-400 hover:text-red-500"
                >
                  Reject
                </button>
                {/* Tier chip — these drafters (stock_match, quote
                    composer, follow-up drafter, etc.) are all Tier-2 by
                    definition: they always require human approval. */}
                <TierChip tier="2" extraClass="ml-auto" />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── Internal team member bubble (atelier/support comments) ─── */
function InternalTeamBubble({
  message,
  attachments,
  onRelease,
  releaseDraftFor,
  onOpenAttachment,
  onCommentInternal,
  onStarToggle,
  onDeleteComment,
  onEnterSelect,
}: {
  message: Message;
  attachments: Attachment[];
  onRelease?: (id: string, finalText?: string) => void;
  releaseDraftFor?: (id: string) => string;
  onOpenAttachment?: (att: Attachment) => void;
  /** Reply-internally — anchors a NEW team note to this comment. Internal
      stays internal: the primary action on a comment never targets the
      client (the CLIENT-lane force belongs to client bubbles only). */
  onCommentInternal?: (message: Message) => void;
  onStarToggle?: (message: Message) => void;
  /** Soft-delete this comment (team comments only — never client rows). */
  onDeleteComment?: (message: Message) => void;
  onEnterSelect?: (message: Message) => void;
}) {
  const store = useDeskSelector((c) => ({ users: c.users }), shallowEqualDesk);
  const msgs = useMessages();
  const toast = useToast();
  const user = message.fromUserId ? store.users.find((u) => u.id === message.fromUserId) : undefined;
  const name = user?.name ?? "Team";
  const initials = user?.initials ?? "??";
  const bg = user?.avatarColor ?? "#94a3b8";
  /* Teammate this note is addressed to ("→ Name" chip). Mention/notify
     only — does not reassign the conversation. */
  const addressedTo = message.addressedToUserId
    ? store.users.find((u) => u.id === message.addressedToUserId)
    : undefined;
  /* Client line this note comments on ("re:" anchor). Resolved from the
     stream so the note self-evidently points at what it reacts to. */
  const anchored = message.inReplyToMessageId
    ? msgs.conversationMessages.find((m) => m.id === message.inReplyToMessageId)
    : undefined;
  const anchorSnippet = anchored
    ? (anchored.aiAbbreviation || anchored.body || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 70)
    : "";
  /* Team notes follow the same viewer-tier rules as client messages
     (language-tiers-onboarding): mothers+fluent read as written; a
     getting-by language shows the translation WITH the dimmed original;
     everything else translates with the original one tap away. Never
     evaluates before the identity + server preference resolve — until
     then the note renders as written, zero calls. */
  const { languages: noteViewerLangs, status: notePrefsStatus } =
    useUserLanguages();
  const notePrefsReady = notePrefsStatus === "ready";
  const noteUuid = (message as { uuid?: string }).uuid ?? null;
  const noteLang =
    message.bodyLanguage ??
    detectMessageLanguage({ body: message.body }, 12) ??
    undefined;
  const noteUndetected =
    !noteLang && ((message.body ?? "").match(/\p{L}/gu)?.length ?? 0) >= 4;
  const noteNeedsTranslation =
    notePrefsReady &&
    ((!!noteLang && !readsAsWritten(noteLang, noteViewerLangs)) ||
      noteUndetected);
  const cachedNoteTranslation = noteNeedsTranslation
    ? message.bodyTranslations?.[noteViewerLangs.arrival]
    : undefined;
  const liveNote = useAutoTranslateMessage({
    enabled: noteNeedsTranslation && !cachedNoteTranslation && !!noteUuid,
    messageUuid: noteUuid,
    kind: "body",
    targetLang: noteViewerLangs.arrival,
    sourceLangHint: noteLang ?? null,
    skipIfLangIn: noteUndetected ? asWrittenSetOf(noteViewerLangs) : undefined,
  });
  const translatedNote = noteNeedsTranslation
    ? (cachedNoteTranslation ??
      (liveNote.status === "done" && !liveNote.skipped
        ? liveNote.text
        : undefined))
    : undefined;
  const shownNoteLang =
    noteLang ??
    (liveNote.status === "done" ? (liveNote.sourceLang ?? undefined) : undefined);
  const noteIsTranslated = !!translatedNote;
  /* Getting-by tier → the original stays VISIBLE under the translation
     (dimmed, clamped) instead of behind the tap. */
  const noteShowsBoth =
    noteIsTranslated &&
    !!shownNoteLang &&
    showsBothFor(shownNoteLang, noteViewerLangs);
  const [noteOriginalOpen, setNoteOriginalOpen] = useState(false);
  /* Render mentions (@Name) as highlighted */
  const parts = (translatedNote ?? message.body ?? "").split(/(@\w+)/g);
  const hasAttachments = attachments.length > 0;
  const hasReleasable = hasAttachments || (message.body ?? "").trim().length > 0;
  const alreadyReleased = !!message.releasedAt;

  /* Two-click release guard. First click arms + reveals the cleaned,
     editable client text; second click ("Send to client") releases that
     text. Like a delete confirm, but the confirm step shows exactly what
     reaches the client so internal shorthand never leaks verbatim. */
  const [releaseArmed, setReleaseArmed] = useState(false);
  const [releaseDraft, setReleaseDraft] = useState("");
  const armRelease = () => {
    setReleaseDraft(releaseDraftFor?.(message.id) || (message.body ?? ""));
    setReleaseArmed(true);
  };

  return (
    /* v3 single-stream — amber left gutter so team notes stay visually
       distinct from client bubbles now that both tracks interleave
       in one stream. 3px bar, amber-400 rail, tiny "TEAM" chip. */
    <div className="group/note flex gap-2 my-2 pl-2 border-l-[3px] border-amber-400/60 bg-amber-50/30 rounded-r-md py-1 pr-1">
      <div className="mt-0.5">
        <UserAvatar
          id={user?.id}
          initials={initials}
          color={bg}
          name={name}
          size="sm"
        />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 mb-0.5">
          <span className="text-[11px] font-semibold text-gray-700">{name}</span>
          <span className="text-[8px] px-1 py-0 rounded bg-amber-100 text-amber-700 font-bold tracking-wide">
            TEAM
          </span>
          {user?.role === "atelier" && (
            <span className="text-[8px] px-1 py-0 rounded bg-gray-50 text-gray-600 font-bold">
              ATELIER
            </span>
          )}
          {user?.role === "support" && (
            <span className="text-[8px] px-1 py-0 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold">
              SUPPORT
            </span>
          )}
          {addressedTo && (
            <span
              className="text-[8px] px-1 py-0 rounded bg-amber-50 text-amber-700 font-bold flex items-center gap-0.5"
              title={`Addressed to ${addressedTo.name}`}
            >
              <span aria-hidden="true">→</span> {addressedTo.name}
            </span>
          )}
          <span className="text-[10px] text-gray-400" suppressHydrationWarning>· {formatTime(message.createdAt)}</span>
          {message.starredAt && (
            <span
              className="text-[10px] text-amber-500"
              title="Starred for the team"
              aria-label="Starred"
            >
              ★
            </span>
          )}
          {alreadyReleased && (
            <span className="text-[9px] text-emerald-600 flex items-center gap-0.5 ml-auto">
              {RELEASED_ICON} Released
            </span>
          )}
        </div>
        <div className="relative bg-white border border-gray-200 rounded-lg p-2.5">
          {/* v3 hover cluster on comments: Reply = a NEW team note anchored to
              this one (internal stays internal); menu carries Star / Copy /
              Select / Delete — Delete exists ONLY here, never on client rows. */}
          <HoverActionCluster
            revealClass="group-hover/note:opacity-100 group-hover/note:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto"
            onReply={onCommentInternal ? () => onCommentInternal(message) : undefined}
            replyTitle="Reply internally — stays team-only"
            menuItems={[
              ...(onStarToggle
                ? [
                    {
                      key: "star",
                      label: message.starredAt ? "Unstar" : "Star",
                      icon: (message.starredAt ? "starFilled" : "star") as "star" | "starFilled",
                      onPick: () => onStarToggle(message),
                    },
                  ]
                : []),
              ...((message.body ?? "").trim()
                ? [
                    {
                      key: "copy",
                      label: "Copy text",
                      icon: "copy" as const,
                      onPick: () => {
                        void navigator.clipboard
                          .writeText((message.body ?? "").trim())
                          .then(() => toast.show("Text copied", "success"))
                          .catch(() =>
                            toast.show("Couldn't copy — clipboard blocked", "warn"),
                          );
                      },
                    },
                  ]
                : []),
              ...(onEnterSelect
                ? [
                    {
                      key: "select",
                      label: "Select messages",
                      icon: "select" as const,
                      onPick: () => onEnterSelect(message),
                    },
                  ]
                : []),
              ...(onDeleteComment
                ? [
                    {
                      key: "delete",
                      label: "Delete comment",
                      icon: "trash" as const,
                      tone: "red" as const,
                      onPick: () => onDeleteComment(message),
                    },
                  ]
                : []),
            ]}
          />
          {anchored && (
            <div className="mb-1.5 flex items-start gap-1 border-l-2 border-gray-200 pl-1.5 text-[10px] text-gray-400">
              <span aria-hidden="true">↳</span>
              <span className="truncate">re: {anchorSnippet || "a message"}</span>
            </div>
          )}
          {noteIsTranslated && (
            <div className="mb-0.5 inline-flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wide text-sky-600">
              <span aria-hidden>🌐</span>
              {noteShowsBoth
                ? `${langName(shownNoteLang)} original · translated for you`
                : `Auto-translated from ${langName(shownNoteLang)}`}
            </div>
          )}
          <div className="text-[12px] text-gray-700 whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">
            {parts.map((p, i) =>
              p.startsWith("@") ? (
                <span
                  key={i}
                  className="text-accent-ink font-medium bg-blue-50 px-1 rounded"
                >
                  {p}
                </span>
              ) : (
                <span key={i}>{p}</span>
              ),
            )}
          </div>
          {noteShowsBoth && (message.body ?? "").trim() !== "" ? (
            <DimmedOriginal original={message.body ?? ""} />
          ) : (
            noteIsTranslated &&
            (message.body ?? "").trim() !== "" && (
              <ShowOriginal
                open={noteOriginalOpen}
                onToggle={() => setNoteOriginalOpen((v) => !v)}
                langLabel={(shownNoteLang ?? "").toUpperCase()}
                original={message.body ?? ""}
              />
            )
          )}
          {hasAttachments && (
            <div className="mt-2">
              <MessageAttachments attachments={attachments} senderName={name} channel={message.channel} createdAt={message.createdAt} onOpen={onOpenAttachment} />
            </div>
          )}
          {hasReleasable && onRelease && !alreadyReleased && (
            <div className="mt-2 pt-2 border-t border-gray-100">
              {!releaseArmed ? (
                <button
                  onClick={armRelease}
                  className="px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[10px] font-medium hover:bg-emerald-700"
                >
                  ↗ Release to client
                </button>
              ) : (
                <div className="rounded-md border border-emerald-200 bg-emerald-50/60 p-2">
                  <div className="flex items-center gap-1 mb-1 text-[9px] font-medium text-emerald-700">
                    <span aria-hidden>✦</span>
                    <span>Will send to client — cleaned up, edit before sending</span>
                  </div>
                  <textarea
                    value={releaseDraft}
                    onChange={(e) => setReleaseDraft(e.target.value)}
                    autoFocus
                    rows={2}
                    className="w-full px-2 py-1.5 text-[12px] text-gray-800 bg-white border border-emerald-200 rounded-md outline-none focus:border-emerald-400 resize-none leading-relaxed"
                  />
                  <div className="flex items-center gap-1.5 mt-1.5">
                    <button
                      onClick={() => {
                        onRelease(message.id, releaseDraft);
                        setReleaseArmed(false);
                      }}
                      className="px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[10px] font-medium hover:bg-emerald-700"
                    >
                      ↗ Send to client
                    </button>
                    <button
                      onClick={() => setReleaseArmed(false)}
                      className="px-2 py-1 rounded-md text-[10px] text-gray-500 hover:bg-gray-100"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        setReleaseArmed(false);
                        onRelease(message.id);
                      }}
                      className="ml-auto text-[9px] text-gray-400 hover:text-gray-600"
                    >
                      More options →
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Soft-card avatar circle ───
   Sits in the LEFT gutter for BOTH inbound and outbound — the hard
   constraint is that nothing jumps left/right (rejected 3×, re-confirmed
   by Ben's calm-column pick 2026-07-05). Outbound is signalled by the
   SOLID violet bubble + violet sender name, never by side; the avatar
   keeps its soft violet tint. Inbound takes the channel tint (WhatsApp
   emerald, email blue) so the channel reads at a glance. */
/* De-slop color law (2026-07-07): the per-message avatar circle is GONE from
   the stream. Ben on the mix: "dont think we need those initals at all." The
   sender name + channel badge on the streak header already carry identity, and
   the colored circles (emerald/blue/pink/violet per channel/direction) were the
   last of the meaningless rainbow inside the thread. Kept as a null-returning
   component so both call sites (text bubble + album burst) and their fixed-width
   gutter stay in place — the stream keeps its calm left margin without the dot. */
function AvatarCircle(_props: {
  initials: string;
  outbound: boolean;
  channel: Message["channel"];
}) {
  return null;
}

/* ─── Read tick (outbound only) ───
   A grey double-check = "sent". We don't have real read receipts, so we
   never colour it blue/"read" — that would be a fabricated signal. Live
   send status (queued / stalled / failed) is carried by PendingChip;
   this static tick is the resting state for delivered/historical
   outbound messages that have no live pending row. */
function ReadTick({ className = "text-gray-400" }: { className?: string }) {
  return (
    <svg
      width="14"
      height="11"
      viewBox="0 0 16 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-label="Sent"
    >
      <path d="M1 6.5 4 9.5 9 3.5" />
      <path d="M6.5 9 11.5 3" />
    </svg>
  );
}

/* ─── Outbound open/click status (the resting tick) ───
   For OUTBOUND EMAIL we now carry a real, HONEST signal (worker-stamped via the
   tracking pixel + link redirect, migration 0177):
     • clicked → strongest: the recipient followed a link — a real human action
     • opened  → the email was opened (a mail-scanner / Apple-Mail-Privacy proxy
                 prefetch is suppressed upstream, so this is a confident open)
     • neither → the plain grey "Sent" tick — we never fabricate a "read" colour
   Non-email outbound (WhatsApp etc.) keeps the plain ReadTick (no open tracking
   there yet). Emerald = SPRKS positive/confirmed. */
export function OutboundTick({
  message,
  tickClassName,
}: {
  message: Message;
  /** Light tick variant for the solid-violet outbound bubble. */
  tickClassName?: string;
}) {
  const isEmail = message.channel === "email";
  const clickedAt = isEmail ? message.clickedAt : undefined;
  const openedAt = isEmail ? message.openedAt : undefined;
  if (!clickedAt && !openedAt) {
    /* Not-yet-opened email: same grey ✓✓, with an honest hover story. */
    return (
      <span
        title={isEmail ? `Sent ${formatTime(message.createdAt)} — not opened yet` : undefined}
      >
        <ReadTick className={tickClassName} />
      </span>
    );
  }

  /* ── WhatsApp tick grammar for email (Ben's pick A, 2026-07-16) ──
     Blue ✓✓ = a CONFIDENT human open (pixel; proxies/scanners filtered
     upstream — we under-claim by design). A tiny link glyph joins the ticks
     when the recipient clicked a link inside (the surest signal). The words
     moved into the hover so the meta line stays as calm as WhatsApp's. */
  const opens = message.openedCount ?? 0;
  const title = clickedAt
    ? `Opened — and clicked a link inside (${formatTime(clickedAt)}). A click is a sure human signal.`
    : `Opened ${formatTime(openedAt as string)}${opens > 1 ? ` · ${opens}×` : ""}. Blue only shows on a confident human open — robot peeks never count.`;

  return (
    <span
      className="inline-flex items-center gap-0.5 text-[#0A84FF]"
      title={title}
      aria-label={clickedAt ? "Opened, link clicked" : "Opened"}
    >
      <svg
        width="14"
        height="11"
        viewBox="0 0 16 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M1 6.5 4 9.5 9 3.5" />
        <path d="M6.5 9 11.5 3" />
      </svg>
      {clickedAt && (
        <svg
          width="11"
          height="11"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6.5 9.5 9.5 6.5" />
          <path d="M7.5 4.5 9 3a2.5 2.5 0 0 1 3.5 3.5L11 8" />
          <path d="M8.5 11.5 7 13a2.5 2.5 0 0 1-3.5-3.5L5 8" />
        </svg>
      )}
    </span>
  );
}

/* ─── "↳ Show original" ───
   The feed shows the clean operator-facing version by default; this
   quiet toggle reveals the EXACT original — inbound: their words in
   their own language (uncleaned); outbound: exactly what we sent.
   Per src/docs/briefs/inbox-chat-redesign.md. Violet accent on the
   toggle, gray body text on the revealed block (readable in both
   themes — a pale-violet body was illegible on white). */
function ShowOriginal({
  open,
  onToggle,
  langLabel,
  original,
  light = false,
}: {
  open: boolean;
  onToggle: () => void;
  langLabel?: string | null;
  original: string;
  /** Light-on-dark variant for the solid-violet outbound bubble. */
  light?: boolean;
}) {
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={onToggle}
        className={`text-[10px] font-medium inline-flex items-center gap-0.5 ${
          light
            ? "text-[rgba(255,255,255,0.9)] hover:text-[#ffffff]"
            : "text-blue-600 hover:text-blue-700"
        }`}
      >
        <span>↳ {open ? "Hide original" : "Show original"}</span>
        {langLabel ? (
          <span className={`font-normal ${light ? "text-[rgba(255,255,255,0.65)]" : "text-gray-400"}`}>· {langLabel}</span>
        ) : null}
        <span className={light ? "text-[rgba(255,255,255,0.65)]" : "text-gray-400"} aria-hidden="true">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open && (
        <div
          className={`mt-1 border-l-2 pl-2.5 text-[11.5px] italic leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
            light ? "border-[rgba(255,255,255,0.3)] text-[rgba(255,255,255,0.85)]" : "border-gray-200 text-gray-500"
          }`}
        >
          {original}
        </div>
      )}
    </div>
  );
}


/* ─── Client-side bubble (inbound from client OR outbound from seller) ─── */
/* ─── Quoted snippet — the "you're answering THIS" cue ───
   Renders above a bubble's body when the message replies to a specific
   earlier message. Compact: a violet left-rail + the quoted sender +
   the original channel + a one-line snippet of what's being answered.
   Mirrors WhatsApp / iMessage reply-quote — the universally-known
   "this answers that" affordance. Clicking re-targets the reply. */
function QuotedSnippet({
  quoted,
  fallbackText,
  conversation,
  onClick,
  light = false,
}: {
  /** The resolved quoted message — null when it isn't in the loaded window
      (an old thread page). Then `fallbackText` renders instead. */
  quoted: Message | null;
  /** Worker-captured snapshot of the quoted text (message.quotedBodyFallback)
      — the quote still shows for replies to unloaded messages. */
  fallbackText?: string;
  conversation?: Conversation;
  onClick?: () => void;
  /** Light-on-dark variant for the solid-violet outbound bubble (WhatsApp's
      translucent quote block). */
  light?: boolean;
}) {
  const store = useDeskSelector(
    (c) => ({ contacts: c.contacts, users: c.users }),
    shallowEqualDesk,
  );
  const isOut = quoted?.direction === "out";
  const contact = quoted?.fromContactId
    ? store.contacts.find(
        (c) => (c as { id: number }).id === quoted.fromContactId,
      )
    : resolveConversationContact(store.contacts, conversation);
  /* In a GROUP the conversation-level contact is NOT the author. A row linked
     before the group guard existed still carries a contact_id, and group
     messages usually have no fromContactId — so the fallback above would put
     that one person's name on EVERY participant's message. Only a
     message-level contact may name an author. */
  const authorContact = quoted?.fromContactId ? contact : null;
  const fromUser = quoted?.fromUserId
    ? store.users.find((u) => u.id === quoted.fromUserId)
    : null;
  /* In a GROUP the quoted message's sender is per-message identity — the
     conversation selector would answer with the GROUP's name, which is not
     who wrote the quoted line (whatsapp-group-names.md). A matched
     participant still leads with their contact name. */
  const quotedGroupSender =
    isGroupConversation(conversation) && quoted && !isOut
      ? groupMessageSenderName(quoted, authorContact as { name?: string } | null)
      : null;
  const senderName = !quoted
    ? "earlier message"
    : isOut
      ? (fromUser?.name ?? "You")
      : (quotedGroupSender ??
        selectConversationDisplayName(
          conversation,
          contact as { name?: string } | null,
        ));
  const snippet = ((quoted ? (cleanEmailBody(quoted.body) ?? quoted.body) : fallbackText) ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  return (
    <div
      {...(onClick
        ? {
            role: "button",
            tabIndex: 0,
            onClick,
            onKeyDown: (e: { key: string; preventDefault: () => void }) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            },
          }
        : {})}
      className={`mb-1.5 flex items-stretch gap-1.5 rounded-md border overflow-hidden max-w-[420px] ${
        light ? "border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.12)]" : "border-blue-100 bg-blue-50/60"
      } ${
        onClick
          ? light
            ? "cursor-pointer hover:bg-[rgba(255,255,255,0.18)] transition-colors"
            : "cursor-pointer hover:bg-blue-50 hover:border-blue-200 transition-colors"
          : ""
      }`}
    >
      <span className={`w-[3px] shrink-0 ${light ? "bg-[rgba(255,255,255,0.65)]" : "bg-blue-400"}`} aria-hidden="true" />
      <span className="min-w-0 py-1 pr-2">
        <span className={`flex items-center gap-1 text-[10px] font-semibold ${light ? "text-[rgba(255,255,255,0.92)]" : "text-blue-700"}`}>
          <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7 4L3 8l4 4" />
            <path d="M3 8h7a4 4 0 0 1 4 4v1" />
          </svg>
          <span className="truncate max-w-[160px]">Replying to {senderName}</span>
          {quoted && quoted.channel !== "system" && quoted.channel !== "ai" && (
            <ChannelIcon channel={quoted.channel} mode="badge" />
          )}
        </span>
        <span className={`block text-[11px] truncate ${light ? "text-[rgba(255,255,255,0.75)]" : "text-gray-500"}`}>
          {snippet || "(no text)"}
        </span>
      </span>
    </div>
  );
}

/* The hover action cluster (one chip: Reply | React | ⌄) lives in
   MessageActions.tsx — see that file for the v3 grammar + eligibility. */

function ClientBubble({
  message,
  conversation,
  attachments,
  onShowSource,
  onOpenDeal,
  pendingStatus,
  abbreviation,
  prevMessage,
  onEntityClick,
  onOpenAttachment,
  onReply,
  onCommentInternal,
  quotedMessage,
  onReact,
  myReaction,
  reactions,
  onStarToggle,
  onForwardMessage,
  onSendToTeamRoom,
  onEnterSelect,
  onHideMessages,
  onRequestRevoke,
  revokeState,
}: {
  message: Message;
  conversation?: Conversation;
  attachments: Attachment[];
  pendingStatus?: PendingMessageRow | null;
  onShowSource?: (sourceId: string) => void;
  onOpenDeal?: (dealId: string) => void;
  /** Resolved AI abbreviation (real worker value or preview synth). When
      present, the card shows this clean Smart-Chat summary as the default
      body and "↳ Show original" reveals the full message. */
  abbreviation?: { aiAbbreviation: string; aiTags?: MessageAiTags } | null;
  /** Previous stream message — drives same-sender streak grouping (hide
      the avatar + name on consecutive cards from the same sender within
      5 min). */
  prevMessage?: Message;
  /** Click an entity-ref chip (stone / inquiry / document / appointment)
      to jump to that surface. */
  onEntityClick?: (
    kind: "stone" | "inquiry" | "document" | "appointment",
    id: string,
  ) => void;
  onOpenAttachment?: (att: Attachment) => void;
  onReply?: (message: Message) => void;
  onCommentInternal?: (message: Message) => void;
  quotedMessage?: Message | null;
  onReact?: (message: Message, emoji: string) => void;
  /** The operator's own live reaction emoji on this message (if any). */
  myReaction?: string | null;
  reactions?: ReactionBadge[];
  onStarToggle?: (message: Message) => void;
  /** Forward one message — or a whole photo-album run — to a buyer. */
  onForwardMessage?: (messages: Message[]) => void;
  onSendToTeamRoom?: (message: Message) => void;
  onEnterSelect?: (message: Message) => void;
  onHideMessages?: (messages: Message[]) => void;
  onRequestRevoke?: (message: Message) => void;
  revokeState?: { pending: boolean; failed: boolean; done: boolean; error?: string | null; mine: boolean } | null;
}) {
  const store = useDeskSelector(
    (c) => ({
      deals: c.deals,
      contacts: c.contacts,
      connections: c.connections,
      users: c.users,
      currentUserId: c.currentUserId,
      updateConvMessage: c.updateConvMessage,
      teachContactNoise: c.teachContactNoise,
      clearContactNoise: c.clearContactNoise,
    }),
    shallowEqualDesk,
  );
  const toast = useToast();
  const [showOriginal, setShowOriginal] = useState(false);
  /* Inline edit of the AI summary (✎). Mirrors the abbreviated-row
     behaviour: correction persists to localStorage under the same key
     so existing edits survive. */
  const [editingAbbrev, setEditingAbbrev] = useState(false);
  const [abbrevDraft, setAbbrevDraft] = useState("");

  /* Deals spawned from this exact message. A single inbound may birth
     more than one ticket (fan-out pattern in the tickets brief), so we
     collect all matches and render one chip per deal. The chip is the
     "birth certificate" visible inline: even a year later, scrolling
     past this message shows which tickets were born here. */
  const spawnedDeals = store.deals
    .filter((d) => d.createdFromMessageId === message.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const isOutbound = message.direction === "out";
  /* The message's own sender (numeric fromContactId), falling back to the
     conversation's UUID-first contact — so an inbound message from a
     uuid-only contact (no numeric id) still shows the real contact name +
     handle on the bubble instead of dead-ending at the raw email. */
  const contact =
    (message.fromContactId
      ? store.contacts.find(
          (c) => (c as { id: number }).id === message.fromContactId,
        )
      : null) ?? resolveConversationContact(store.contacts, conversation);
  /* See QuotedSnippet: in a group, only a message-level contact names an author. */
  const authorContact = message.fromContactId ? contact : null;
  const signedByUser = message.signedByUserId
    ? store.users.find((u) => u.id === message.signedByUserId)
    : null;
  const fromUser = message.fromUserId
    ? store.users.find((u) => u.id === message.fromUserId)
    : null;
  /* Line chip — resolved from the live connection (not the retired
     sellerLines): the message's own delivery line when explicitly stamped
     (e.g. a release on a chosen line), else the thread's line for outbound
     bubbles. Inbound bubbles carry no line chip. */
  const lineConnId =
    message.connectionId ?? (isOutbound ? conversation?.connectionId : undefined);
  const lineConn = lineConnId
    ? store.connections.find((c) => c.id === lineConnId)
    : undefined;

  /* GROUP exception (whatsapp-groups-inbox.md): a group conversation has no
     single identity to fall back to — contactId/contactUuid stay permanently
     unset for a group, so the conversation-level selectors below would show
     the GROUP's own identity on every bubble regardless of who actually sent
     THIS message. A matched participant already renders correctly (the
     `contact` resolution above already prefers message.fromContactId); this
     only covers the unmatched case, using the one identity that IS per-
     message in a multi-sender thread. */
  /* ANY inbound bubble in a group resolves its sender per-message, matched or
     not: the conversation selector now answers with the GROUP's own name
     (whatsapp-group-names.md), which is the thread's name and never the name
     of whoever wrote this line. A matched participant leads with their contact
     name, exactly as before. */
  const isGroupInboundSender = !isOutbound && isGroupConversation(conversation);
  /* Inbound display name: resolve via the conversation selector so
     unlinked senders show their parsed-from-header name (or raw handle)
     instead of dead-ending at "Client" / "?". Outbound stays as the
     signing seller's name. 2026-05-26. */
  const inboundDisplayName = !isOutbound
    ? isGroupInboundSender
      ? groupMessageSenderName(message, authorContact as { name?: string } | null)
      : selectConversationDisplayName(conversation, contact as { name?: string } | null)
    : "";
  /* And the handle (email/phone) we render alongside the name on
     inbound bubbles so the operator sees the actual address, not just
     the friendly name. Null when name already IS the handle. */
  const inboundDisplayHandle = !isOutbound
    ? isGroupInboundSender
      ? groupMessageSenderHandle(message, authorContact as { name?: string } | null)
      : selectConversationDisplayHandle(conversation, contact as {
          email?: string | null;
          phone?: string | null;
          whatsapp?: string | null;
        } | null)
    : null;
  const name = isOutbound
    ? signedByUser?.name ?? fromUser?.name ?? "You"
    : inboundDisplayName;
  /* No initials computed here — the bubble's avatar gutter was removed, so
     the old chain (and the group-safe variant briefly added in its place)
     was dead per-render work. Group-safe initials live where avatars render:
     the inbox row, the header, the album — all via groupInitials. */

  const translations = message.bodyTranslations;
  /* Language of the stored body: server-stamped detection when present,
     else the local length-gated heuristic — so a foreign message that
     predates detection still translates on view. */
  const displayLang = useMemo(
    () =>
      message.bodyLanguage ??
      detectMessageLanguage(
        { body: message.body, bodyLanguage: message.bodyLanguage },
        12,
      ) ??
      undefined,
    [message.bodyLanguage, message.body],
  );
  /* The viewer's language TIERS (language-tiers-onboarding): a message
     in mothers ∪ fluent shows as written (zero calls, any code); a
     getting-by language translates into ARRIVAL with the dimmed
     original visible beneath; anything else translates into arrival —
     server-cached translation first, live fetch once per (message,
     language) otherwise. Failure = original (FORB-2). Nothing
     preference-dependent evaluates before the identity + server row
     resolve — until then every body renders as written, zero calls. */
  const { languages: viewerLangs, status: viewerPrefsStatus } =
    useUserLanguages();
  const viewerPrefsReady = viewerPrefsStatus === "ready";

  /* Phase 11 — auto-translate recall window. If the outbound message
     has `recallableUntil` still in the future AND a stored original
     under `bodyTranslations`, we show a 10s undo affordance. The
     window is checked against a wall clock tick (refreshed every
     second) so the banner disappears in-place when it expires. */
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!message.recallableUntil) return;
    const deadline = new Date(message.recallableUntil).getTime();
    if (deadline <= Date.now()) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [message.recallableUntil]);

  const recallSecondsLeft = (() => {
    if (!message.recallableUntil) return 0;
    const ms = new Date(message.recallableUntil).getTime() - nowTick;
    return ms > 0 ? Math.ceil(ms / 1000) : 0;
  })();
  const isRecallable =
    isOutbound &&
    recallSecondsLeft > 0 &&
    translations &&
    Object.keys(translations).length > 0;

  const handleRecall = () => {
    if (!translations) return;
    const originalLang = Object.keys(translations)[0];
    const originalBody = translations[originalLang];
    if (!originalBody) return;
    store.updateConvMessage(message.id, {
      body: originalBody,
      bodyLanguage: originalLang,
      bodyTranslations: undefined,
      recallableUntil: undefined,
      fromAIAgent: undefined,
    });
    toast.show("Recall: original text restored", "success");
  };

  /* Abbreviation (the clean Smart-Chat summary). Operator corrections
     take precedence over the AI value so an edit shows immediately +
     survives reload. A raw model FAILURE ("unclear", "n/a", "unknown") is
     never treated as a usable abbreviation — showing that literal word as
     a message headline reads as a broken app, not an honest "couldn't
     describe this one." Only the AI value is guarded this way; an operator
     who genuinely typed one of these words as a correction is left alone.
     (inbox-caption-whatsapp-parity, 2026-07-23) */
  const correctedAbbrev = readCorrectedAbbreviation(message.id);
  const rawAiAbbrev = abbreviation?.aiAbbreviation ?? "";
  const aiAbbrevFailed = FAILED_ABBREV_TOKENS.has(rawAiAbbrev.trim().toLowerCase());
  const abbrevText = correctedAbbrev ?? (aiAbbrevFailed ? "" : rawAiAbbrev);
  const hasAbbrev = abbrevText.trim().length > 0;
  /* True when the shown summary is a rule-based PREVIEW synth (the message
     has no real worker abbreviation, but preview mode produced one from the
     first sentence). Marked visibly so a synthesized line is never mistaken
     for a real AI summary. An operator correction makes it author-owned, so
     it no longer reads as a preview. */
  const isPreviewSynth = !message.aiAbbreviation && !correctedAbbrev && hasAbbrev;

  /* Operator-facing default body shown in the card. Priority:
       1) the customer's OWN typed text (translated if needed), whenever
          there is any — their real words must never be silently swapped
          for the AI's paraphrase of them.
       2) the AI abbreviation (clean Smart-Chat summary), ONLY when there is
          no real text to show (a bare media attachment) — see
          `showsAbbrevHeadline` below.
       3) the cleaned body itself (inbound strips quoted history +
          signature; outbound shows the sent text) is the fallback value.
     (inbox-caption-whatsapp-parity, 2026-07-23 — previously the abbreviation
     always won whenever one existed, which hid real captions on photos
     behind a barely-visible "Show original" toggle.) */
  const cleanedBody =
    (isOutbound ? message.body : cleanEmailBody(message.body)) ?? "";
  const hasRealBody = cleanedBody.trim().length > 0;
  /* The abbreviation may stand in as the headline ONLY when the customer
     left no real words of their own. Every other place below that used to
     read raw `hasAbbrev` to mean "the summary is what's shown" must key off
     THIS instead — otherwise a real caption sitting next to a generated
     summary silently disables its own translation, or offers to "edit" a
     summary that isn't even on screen. */
  const showsAbbrevHeadline = hasAbbrev && !hasRealBody;
  /* Codex review-gate 2026-07-23 caught two honesty regressions in the first
     pass of this fix, both from reusing `isPreviewSynth` / `showsAbbrevHeadline`
     raw where a narrower "is THIS actually what's on screen" check was needed:
     1) `isPreviewSynth` alone is true whenever abbrevText is a synth preview —
        even for a message that has a real body and is showing THAT instead.
        Using raw isPreviewSynth to label/style the headline mislabels the
        customer's own real words as "✦ preview". Gate on the synth text
        actually BEING the headline.
     2) `showsAbbrevHeadline` alone doesn't distinguish a genuine AI value from
        an operator's own correction (`correctedAbbrev`) standing in for it —
        labelling an operator's edited summary "✦ AI summary" misattributes
        their own words to the machine. */
  const previewSynthIsHeadline = isPreviewSynth && !hasRealBody;
  const showsGenuineAiSummary = showsAbbrevHeadline && !correctedAbbrev;
  const messageUuid = (message as { uuid?: string }).uuid ?? null;
  const viewerArrival = viewerLangs.arrival;
  /* Inbound body the viewer does NOT read as written → show it in the
     viewer's ARRIVAL language. Cached translation (bodyTranslations)
     first; else ONE live fetch, server-cached for the whole team.

     UNDETECTED language ("WAN wieder Zuruk?" beats the local wordlists):
     probe the engine once — the route detects with model quality, skips
     + returns the original when the language is one the viewer reads AS
     WRITTEN (passed as skipIfLangIn — deliberately NOT the getting-by
     tier: those we DO want translated), and STAMPS the detection on the
     row either way, so the whole inbox self-heals to durable stamps. */
  const undetectedCandidate =
    !isOutbound &&
    viewerPrefsReady &&
    !displayLang &&
    ((message.body ?? "").match(/\p{L}/gu)?.length ?? 0) >= 4;
  const needsTranslation =
    !isOutbound &&
    viewerPrefsReady &&
    ((!!displayLang && !readsAsWritten(displayLang, viewerLangs)) ||
      undetectedCandidate);
  const cachedBodyTranslation = needsTranslation
    ? translations?.[viewerArrival]
    : undefined;
  const liveBody = useAutoTranslateMessage({
    enabled:
      needsTranslation &&
      !cachedBodyTranslation &&
      !showsAbbrevHeadline &&
      !!messageUuid,
    messageUuid,
    kind: "body",
    targetLang: viewerArrival,
    sourceLangHint: displayLang ?? null,
    skipIfLangIn: undetectedCandidate ? asWrittenSetOf(viewerLangs) : undefined,
  });
  const translatedBody =
    cachedBodyTranslation ??
    (liveBody.status === "done" && !liveBody.skipped
      ? liveBody.text
      : undefined);
  /* The language we can NAME for the flag + honesty label — local
     detection first, else what the engine just reported. */
  const shownLang =
    displayLang ??
    (liveBody.status === "done" ? (liveBody.sourceLang ?? undefined) : undefined);
  /* Getting-by tier (language-tiers-onboarding decision 4): the
     translation reads FIRST and the original stays visible beneath —
     dimmed, clamped — instead of behind the tap. Keyed on the language
     we can actually name (detection or engine report). */
  const showBothBody =
    needsTranslation && !!shownLang && showsBothFor(shownLang, viewerLangs);
  /* The summary is machine-written and the worker stamps the language it
     wrote it in (`aiAbbreviationLang` — English today, hence the fallback).
     It follows the SAME tier rule as every other text on screen: shown as
     written when its language is one the viewer reads (mothers ∪ fluent),
     re-rendered into arrival otherwise — one shared decision so changing a
     preference moves the summary with everything else. An operator-
     corrected summary is the operator's own words — never machine-
     translated over. While loading, the original shows (honest, readable)
     and the translation swaps in. */
  /* The stamp is a DECLARATION, not a detection — and it lies. Every
     worker write site sets "en" unconditionally, including the paths that
     copy a short message through VERBATIM (triage's short-inbound and
     short-outbound lanes, and the backfill sweep's): the sender's own
     Hebrew or French becomes the "summary" and is still stamped English.
     Trusting it would leave that text unreadable and un-translated for a
     viewer who reads English. So detect on the prose itself and keep the
     stamp only as the fallback for text too short to detect. */
  const abbrevLang =
    detectMessageLanguage({ body: abbrevText }, 8) ??
    message.aiAbbreviationLang ??
    "en";
  const wantsAbbrevTranslation =
    showsAbbrevHeadline &&
    !correctedAbbrev &&
    !isPreviewSynth &&
    viewerPrefsReady &&
    needsArrivalRendering(abbrevLang, viewerLangs);
  const cachedAbbrevTranslation = wantsAbbrevTranslation
    ? translations?.[`abbrev:${viewerArrival}`]
    : undefined;
  const liveAbbrev = useAutoTranslateMessage({
    enabled: wantsAbbrevTranslation && !cachedAbbrevTranslation && !!messageUuid,
    messageUuid,
    kind: "abbrev",
    targetLang: viewerArrival,
    sourceLangHint: abbrevLang,
    /* The stamp can be wrong (a summary written in the counterparty's
       language, an un-stamped legacy row defaulting to "en"). The engine
       detects for real and hands the original back untouched when it turns
       out to be a language this viewer reads as written. */
    skipIfLangIn: asWrittenSetOf(viewerLangs),
  });
  const displayedAbbrev = wantsAbbrevTranslation
    ? (cachedAbbrevTranslation ??
      (liveAbbrev.status === "done" ? liveAbbrev.text : undefined) ??
      abbrevText)
    : abbrevText;
  const displayedText = showsAbbrevHeadline
    ? (displayedAbbrev ?? abbrevText)
    : needsTranslation && translatedBody
      ? translatedBody
      : cleanedBody;
  /* The displayed body IS a machine translation (not the AI summary, not the
     person's own words) — frame + label it so it never reads as their exact
     words. The original is kept here, so "Show original" below really works.
     ai-honesty-labels Option C, 2026-06-22. Getting-by messages use the
     DUAL frame instead (original already visible — no tap needed). */
  const isDualBody = showBothBody && !!translatedBody && !showsAbbrevHeadline;
  const isAutoTranslatedBody =
    needsTranslation && !!translatedBody && !showsAbbrevHeadline && !isDualBody;
  /* Original shows while the first translation is in flight — a quiet
     "Translating…" line keeps it honest without blanking the body. */
  const isTranslatingBody =
    needsTranslation &&
    !translatedBody &&
    !showsAbbrevHeadline &&
    liveBody.status === "loading";
  /* The exact original revealed by "↳ Show original". Inbound: their
     raw words (uncleaned, original language). Outbound: exactly what we
     sent (the stored pre-translation original when auto-translated,
     else the sent body). */
  const originalText =
    (isOutbound
      ? (() => {
          if (translations) {
            const first = Object.keys(translations)[0];
            if (first && translations[first]) return translations[first];
          }
          return message.body;
        })()
      : message.body) ?? ""; // media-only messages have a null body — never .trim() null
  const originalLangLabel = isAutoTranslatedBody
    ? (shownLang ?? "").toUpperCase()
    : isOutbound
      ? "as sent"
      : showsAbbrevHeadline
        ? "full message"
        : null;
  /* A body-level "show original" only makes sense when there's a shown body
     to compare against AND an actual original to reveal. A media-only message
     (voice note) has an empty body, so the toggle would reveal nothing — the
     transcript keeps its OWN "Show original" in the player. The displayedText
     check alone missed the abbreviated-media case (an AI headline over an
     empty body — e.g. a voice note's transcript-derived summary) where the
     toggle rendered and opened a zero-height empty block (Ben 2026-07-07:
     "if I click show original there is nothing"). Requiring a non-empty
     ORIGINAL kills every dead reveal. */
  const canShowOriginal =
    !isDualBody &&
    displayedText.trim() !== "" &&
    originalText.trim() !== "" &&
    originalText.trim() !== displayedText.trim();
  /* Outbound label — "You" for the current operator's own messages,
     otherwise the teammate who sent it (multi-user inbox: Ben must see
     it was Laurent, not a generic "You"). */
  const isMe =
    isOutbound &&
    !!store.currentUserId &&
    (signedByUser?.id === store.currentUserId ||
      fromUser?.id === store.currentUserId);
  const headerName = isOutbound ? (isMe ? "You" : name) : name;

  /* Same-sender streak grouping — when the previous message is from the
     same sender on the same channel within 5 min, hide this card's
     avatar + name so a run of messages reads as one group. A channel
     switch always breaks the streak. */
  const isFirstInStreak = (() => {
    if (!prevMessage) return true;
    if (prevMessage.direction !== message.direction) return true;
    if (prevMessage.visibility !== message.visibility) return true;
    if (prevMessage.channel !== message.channel) return true;
    if (prevMessage.fromContactId !== message.fromContactId) return true;
    if (prevMessage.fromUserId !== message.fromUserId) return true;
    /* Outbound rows display the SIGNER, not the releaser — one operator
       releasing two teammates' drafts stamps the same fromUserId with
       different signedByUserId, and hiding the second header would put
       teammate B's words under teammate A's name. */
    if (
      message.direction === "out" &&
      (prevMessage.signedByUserId ?? prevMessage.fromUserId) !==
        (message.signedByUserId ?? message.fromUserId)
    )
      return true;
    /* GROUP conversations: fromContactId/fromUserId both undefined means
       "an unmatched sender" for EITHER of potentially many different people
       in a group — unlike a 1:1 thread, where "unmatched" can only ever
       mean the one counterparty. Without this, a second person's message
       right after the first would silently read as sent by the first
       (independent review, 2026-07-23 — defeats the brief's own success
       criterion "the message shows which participant actually sent it").
       Only reached when NEITHER message resolved to a matched contact — a
       matched participant already breaks the streak via fromContactId above. */
    if (isGroupConversation(conversation) && message.direction !== "out") {
      /* Per-participant streaks, INBOUND only — an outbound row is composed
         locally and has no participantHandle, so applying this to outbound
         would break every streak (fromUserId, compared above, already
         separates outbound senders).
         `senderHandle` is NOT a fallback here — on a group message it is the
         GROUP's own jid, identical for every author, so using it made two
         different people look like one continuous streak. An unknown
         participant breaks the streak: showing a header we might not need is
         harmless, hiding a real author's name is not. */
      const a = groupParticipantKey(prevMessage, prevMessage.fromContactId);
      const b = groupParticipantKey(message, message.fromContactId);
      if (a === null || b === null || a !== b) return true;
    }
    const gapMs =
      new Date(message.createdAt).getTime() -
      new Date(prevMessage.createdAt).getTime();
    return gapMs > 5 * 60_000;
  })();

  /* Entity-ref chips (doc / stone / inquiry / appointment) from the AI
     tags — always visible because they're the click-target to the
     linked record. */
  const entityRefBadges: Array<{
    label: string;
    kind: "stone" | "inquiry" | "document" | "appointment";
  }> = [];
  // Source refs from the message's own aiTags FIRST, not only the resolved
  // abbreviation — the AI headline is now hidden on short messages, but a
  // short message can still carry a linked stone/cert/inquiry whose chip is
  // the click-target and must stay visible. Message-first (mirrors noiseKind
  // below) so a preview synth's empty entity_refs can't mask a real linked ref.
  const refs = (message.aiTags ?? abbreviation?.aiTags)?.entity_refs;
  if (refs) {
    refs.stones?.forEach((id) => entityRefBadges.push({ label: id, kind: "stone" }));
    refs.inquiries?.forEach((id) =>
      entityRefBadges.push({ label: id, kind: "inquiry" }),
    );
    refs.documents?.forEach((id) =>
      entityRefBadges.push({ label: id, kind: "document" }),
    );
    refs.appointments?.forEach((id) =>
      entityRefBadges.push({ label: id, kind: "appointment" }),
    );
  }

  const saveAbbrevEdit = () => {
    const next = abbrevDraft.trim();
    if (next.length > 0 && next !== abbrevText) {
      writeCorrectedAbbreviation(message.id, next);
    }
    setEditingAbbrev(false);
  };

  /* ─── STEP 4 — per-message noise / correct affordance ───────────────────
     Noise is per-MESSAGE (briefs/inbox-classification-model.md §3.5/§4); the
     durable thing the operator controls is a per-contact + per-message-TYPE
     (kind) LEARNED PATTERN, persisted on the contact (contact.noisePatterns →
     contacts.data.noisePatterns jsonb the worker reads next triage). Resolve
     the conversation's contact (the relationship the pattern keys on) and the
     message's kind. The affordance only appears on INBOUND messages with a
     known kind AND a resolvable contact: you can't teach a type you can't
     name, nor write a pattern to an unlinked sender with no contact row. */
  const noiseContact =
    resolveConversationContact(store.contacts, conversation) ?? contact;
  const noiseKind = (message.aiTags ?? abbreviation?.aiTags)?.kind;
  const noiseContactId =
    noiseContact && typeof (noiseContact as { id?: unknown }).id === "number"
      ? (noiseContact as { id: number }).id
      : null;
  const canClassifyNoise = !isOutbound && !!noiseKind && noiseContactId != null;

  /* The footer reflects the LEARNED PATTERN (taught / not taught) — NOT a local
     copy of this message's verdict. The worker OWNS the per-message verdict
     (messages.ai_tags.actionability) and re-derives it every triage, folding in
     the load-bearing guardrail: a genuinely transactional message ALWAYS reads
     attention, even from a marked contact, so a real deal is never buried. The
     FE must never override that verdict locally — a fake per-message flip would
     just revert on the next load (the worker re-stamps the row) and would imply
     a durable change that didn't happen. Instead we teach/un-teach the contact
     pattern, which IS persisted (survives reload) and is exactly what the worker
     consumes to pre-sort future repeats. Reading the taught state straight off
     the reactive, Supabase-mirrored contact gives instant feedback AND
     reload-stability with zero per-message writes. */
  const taughtNoise = canClassifyNoise && isLearnedNoise(noiseContact, noiseKind);
  /* Set-aside moved UP a level (2026-07-11): stretches of worker-read-noise
     chatter now fold as a SECTION in SingleStreamChat (computeSetAsideRuns)
     instead of chipping every bubble — a lone greeting renders undecorated.
     The bubble no longer knows about set-aside at all. */
  /* ─── Calm column: AI verdict + noise-teaching live behind a quiet ✦ ───
     The triage verdict ("Lookalike 95%") and "mark noise" used to print on
     every message and shouted over the words. They now collapse into one
     tiny ✦ footer toggle (a real button — tap works on touch, no hover
     needed). Collapsed: bare ✦, or "✦ noise learned" once taught (the
     persisted taught-state stays visible — honesty). Expanded: verdict chip
     + confidence + reason + mark-noise / undo. Worker verdict ownership and
     the real-business guardrail are untouched — this only moves pixels. */
  const [showAiDetails, setShowAiDetails] = useState(false);
  const aiExtractRaw = (message as unknown as { aiExtract?: AiExtract }).aiExtract;
  const aiVerdictMeta =
    !isOutbound && aiExtractRaw?._classification
      ? CLASSIFICATION_META[aiExtractRaw._classification] ?? null
      : null;
  const aiVerdictConfidence =
    typeof aiExtractRaw?._confidence === "number"
      ? aiExtractRaw._confidence
      : undefined;
  const aiVerdictReason =
    typeof aiExtractRaw?._reason === "string" && aiExtractRaw._reason
      ? aiExtractRaw._reason
      : null;
  /* Substance the worker extracted (ask sentences + spotted specs). With
     the count pill dissolved, the footer toggle is the ONLY door to this
     content — so its gate must open for ANY real AI payload, not just
     verdict/noise. Otherwise extract-only messages would silently lose
     what the pill used to surface. */
  const aiSubstance =
    !isOutbound && aiExtractRaw
      ? aiExtractSubstance(aiExtractRaw)
      : { asks: [], spotted: [] };
  /* A verdict is worth a door only when it's NON-obvious: anything the
     AI filed as not-plain-business (outreach / lookalike / spam /
     auto-reply / bounce — the teachable, auditable kinds), or a
     real-business call the AI itself wasn't sure about (<0.6 → the
     "Maybe …?" pill). A confident "this is business" grade on a normal
     message tells the operator nothing the message doesn't — Ben
     2026-07-06: "not every message needs attention or is something
     worth bothering the user". */
  const verdictWorthShowing =
    aiVerdictMeta != null &&
    ((aiExtractRaw?._classification ?? "") !== "real_lead" ||
      (typeof aiVerdictConfidence === "number" && aiVerdictConfidence < 0.6));
  const hasAiFooter =
    /* Honesty lock: a taught pattern stays visible collapsed, always. */
    taughtNoise ||
    verdictWorthShowing ||
    aiSubstance.asks.length > 0 ||
    aiSubstance.spotted.length > 0;
  const handleMarkNoise = () => {
    if (!noiseKind || noiseContactId == null) return;
    store.teachContactNoise(noiseContactId, noiseKind);
    toast.show(
      "Learned: this type from this contact is noise. Real business always still surfaces.",
      "success",
    );
  };
  const handleCorrectNoise = () => {
    if (!noiseKind || noiseContactId == null) return;
    store.clearContactNoise(noiseContactId, noiseKind);
    toast.show("Cleared — this type is no longer marked noise.", "success");
  };

  /* ─── v3 cluster menu — items appear only when POSSIBLE for this message
     (Ben's "if this is possible for this message"): Copy needs text, Star /
     Forward / Select need their handlers wired, Comment needs the team-note
     path. No dead items, ever. */
  const rawBodyText = (message.body ?? "").trim();
  const clusterMenu: MessageMenuItem[] = [];
  /* ✦ AI details — FIRST item, and only when the AI has something worth
     showing (the earns-its-place gate). Ben's pick 2026-07-06 (option B
     of the placement preview): no rest-state mark on the message; the
     door lives in the per-message menu and the detail expands INSIDE
     the bubble. */
  if (hasAiFooter)
    clusterMenu.push({
      key: "ai",
      label: showAiDetails ? "Hide AI details" : "AI details",
      icon: "sparkle",
      onPick: () => setShowAiDetails((v) => !v),
    });
  if (onCommentInternal)
    clusterMenu.push({
      key: "comment",
      label: "Comment",
      icon: "comment",
      tone: "amber",
      onPick: () => onCommentInternal(message),
    });
  if (onStarToggle)
    clusterMenu.push({
      key: "star",
      label: message.starredAt ? "Unstar" : "Star",
      icon: message.starredAt ? "starFilled" : "star",
      onPick: () => onStarToggle(message),
    });
  /* Copy text — the plain body first; an HTML-only email strips its markup at
     click time; a voice note copies its transcript (the message you read).
     Previously gated on the plain body alone, so HTML-only emails and voice
     notes had nothing to copy (matrix-check gap, 2026-07-16). */
  const voiceTranscript =
    attachments
      .map((a) => (attKind(a) === "audio" ? ((a as { ai?: { extractedText?: string } }).ai?.extractedText?.trim() ?? "") : ""))
      .find(Boolean) ?? "";
  /* bodyHtml rides the row untyped (same cast the thread's email renderer uses). */
  const rawBodyHtml = ((message as { bodyHtml?: string | null }).bodyHtml ?? "").trim();
  const hasCopyable = !!rawBodyText || !!rawBodyHtml || !!voiceTranscript;
  if (hasCopyable)
    clusterMenu.push({
      key: "copy",
      label: voiceTranscript && !rawBodyText ? "Copy transcript" : "Copy text",
      icon: "copy",
      onPick: () => {
        const text =
          rawBodyText ||
          (rawBodyHtml
            ? new DOMParser().parseFromString(rawBodyHtml, "text/html").body.innerText.trim()
            : "") ||
          voiceTranscript;
        if (!text) {
          toast.show("Nothing to copy", "warn");
          return;
        }
        void navigator.clipboard
          .writeText(text)
          .then(() => toast.show("Text copied", "success"))
          .catch(() => toast.show("Couldn't copy — clipboard blocked", "warn"));
      },
    });
  /* Download — the voice-note "Open / download" text line moved OFF the card
     into the ⌄ menu (WhatsApp grammar; auto-saved elsewhere). Any downloadable
     attachment qualifies; several get a named sub-item each so it's never
     ambiguous which file downloads. */
  const downloadable = attachments.filter((a) => !!attDownloadHref(a));
  if (downloadable.length === 1) {
    const only = downloadable[0];
    const href = attDownloadHref(only);
    clusterMenu.push({
      key: "download",
      label: "Download",
      icon: "download",
      onPick: () => {
        if (href) window.open(href, "_blank", "noopener,noreferrer");
      },
    });
  } else if (downloadable.length > 1) {
    clusterMenu.push({
      key: "download",
      label: "Download",
      icon: "download",
      onPick: () => {},
      submenu: downloadable.map((a, i) => {
        const href = attDownloadHref(a);
        return {
          key: `download-${a.id ?? i}`,
          label: attName(a),
          icon: "download" as const,
          onPick: () => {
            if (href) window.open(href, "_blank", "noopener,noreferrer");
          },
        };
      }),
    });
  }
  if (onForwardMessage)
    clusterMenu.push({
      key: "forward",
      label: "Forward…",
      icon: "forward",
      onPick: () => onForwardMessage([message]),
    });
  if (onSendToTeamRoom)
    clusterMenu.push({
      key: "team-room",
      label: "Send to Team room…",
      icon: "forward",
      onPick: () => onSendToTeamRoom(message),
    });
  if (onEnterSelect)
    clusterMenu.push({
      key: "select",
      label: "Select messages",
      icon: "select",
      onPick: () => onEnterSelect(message),
    });
  /* Delete — LAST, red, WhatsApp's exact grammar (Ben 2026-07-15): EVERY
     message gets "Delete…" which opens the sheet — "Delete for me" always
     (per-operator hide behind it, reversible), "Delete for everyone" only on
     your own recent WhatsApp sends (the real revoke). Never the team-comment
     shared soft-delete: client messages are the business record. */
  if (onHideMessages) {
    /* "Delete for everyone" is the real WhatsApp revoke — restrict it to the
       operator who ACTUALLY sent the message (isMe). On a shared line any
       teammate can see an outbound send, but only its author may revoke it off
       the buyer's phone; canRevokeOnWhatsApp alone checks channel/window, not
       authorship. */
    const canRevoke = !!onRequestRevoke && isMe && canRevokeOnWhatsApp(message);
    clusterMenu.push({
      key: "delete",
      label: "Delete…",
      icon: "trash",
      tone: "red",
      onPick: () => {},
      submenu: [
        {
          key: "for-me",
          label: "Delete for me",
          subtitle: "Removes it from your inbox. Undo for a few seconds.",
          icon: "eyeOff",
          onPick: () => onHideMessages([message]),
        },
        ...(canRevoke
          ? [
              {
                key: "for-everyone",
                label: "Delete for everyone",
                subtitle: "Also deletes it off the buyer's phone.",
                icon: "trash" as const,
                tone: "red" as const,
                onPick: () => onRequestRevoke?.(message),
              },
            ]
          : []),
      ],
    });
  }

  /* ─── Option D — corner-stamp hugging bubbles (Ben's pick 2026-07-04) ───
     Chat-style channels shrink the card to its words and tuck the
     per-message time + status inside the bubble's corner, WhatsApp-style;
     the sender header renders once per streak ABOVE the first bubble.
     EMAIL keeps the full-width card + header-line meta (long-form bodies,
     quoted history and the opened/clicked labels need the width).
     Hard product rule either way: every message keeps its OWN visible
     time + sent/pending/failed status — only chrome collapses, never meta.
     See HANDOFF-inbox-short-message-density-2026-07-04.md (round 2). */
  const isChatChannel = message.channel !== "email";
  /* Calm Column (briefs/conversation-calm-column.md, Ben's pick 2026-07-05):
     outbound CHAT bubbles are SOLID violet with light text — "unmistakable by
     strong colour, not by side" (all-left no-jump lock re-confirmed). Outbound
     EMAIL keeps the tinted letter card. */
  /* Voice note (audio attachment, empty text body) → render as a calm
     NEUTRAL card in BOTH directions, not the solid-violet outbound bubble:
     the auto-translated transcript + player were unreadable drowned in the
     violet. Same card in or out; the footer tick stays the "sent" cue.
     Locked with Ben 2026-07-06 (voice-note-card). */
  const isVoiceCard =
    isChatChannel &&
    !displayedText.trim() &&
    attachments.some((a) => attKind(a) === "audio");
  const isSolid = isChatChannel && isOutbound && !isVoiceCard;
  /* Voice length rides the bottom stamp line (bottom-left), time+tick at the
     right — WhatsApp grammar; the on-player clock was removed. */
  const voiceAtt = attachments.find((a) => attKind(a) === "audio");
  const voiceLenLabel = voiceAtt ? formatDuration(voiceAtt.durationSec) : "";
  /* BLOCK furniture (chips, attachments, edit form, the auto-translated
     caution frame) sits under the body text — a floated corner stamp would
     read detached above those blocks, so such bubbles carry the stamp as a
     right-aligned footer line at the card bottom instead. The slim
     "↳ Show original" toggle does NOT demote the stamp: the stamp stays on
     the body line and the toggle sits under it — one row shorter (Ben
     2026-07-05: the stamp-on-its-own-line spacing read "wired and
     unefficiant"). */
  const hasBlockFurniture =
    entityRefBadges.length > 0 ||
    attachments.length > 0 ||
    editingAbbrev;
  const metaInline =
    isChatChannel &&
    !hasBlockFurniture &&
    !isAutoTranslatedBody &&
    !isDualBody &&
    displayedText.trim().length > 0;
  /* Bare media message → hairline frame (WhatsApp / folded-album grammar), not
     the thick text-bubble padding: a chat photo/album with NOTHING but the
     picture(s) + stamp — no caption, quote, entity refs, AI footer, preview-
     synth chip or voice. The strict guard mirrors the album detector (Codex
     spar 2026-07-09) so a photo carrying real furniture keeps its padded bubble
     and its chips never get crammed into a 2px rim. */
  const isMediaOnly =
    isChatChannel &&
    !isVoiceCard &&
    !editingAbbrev &&
    displayedText.trim() === "" &&
    !quotedMessage &&
    !message.quotedBodyFallback &&
    !isPreviewSynth &&
    !hasAiFooter &&
    entityRefBadges.length === 0 &&
    attachments.length > 0 &&
    attachments.every((a) => isPlainMedia(a));
  /* THIN frame for every photo/video message, not only the bare ones (Ben
     2026-07-27: "everywhere in the conversations we use thin frames for all
     type of messages" — most real photos carry an AI footer / caption / quote
     and were still getting the thick text-bubble padding, so the feed showed a
     random mix of thin and fat frames). Same media guard as isMediaOnly but
     WITHOUT the furniture conditions: caption, quote, AI footer, entity chips
     and the synth marker now render in a small inset UNDER the edge-to-edge
     picture (WhatsApp's own grammar) instead of fattening the frame. Voice
     cards and the abbrev edit form still need the padded bubble; a message
     whose attachments include any non-plain chip (cert, PDF, audio bundle)
     keeps the padded bubble too — chips never sit on the 2px rim. */
  const isThinMedia =
    isChatChannel &&
    !isVoiceCard &&
    !editingAbbrev &&
    attachments.length > 0 &&
    attachments.every((a) => isPlainMedia(a));
  /* Inset for the non-media furniture inside a thin bubble (mx-1.5 = 6px each
     side + the 2px rim ≈ WhatsApp's caption inset). */
  const thinInset = isThinMedia ? " mx-1.5" : "";
  const thinInsetTop = isThinMedia ? " mx-1.5 mt-1" : "";
  /* Does media belong BEFORE the caption (WhatsApp's own order), or should it
     stay in its original spot after the body (Codex review-gate 2026-07-23)?
     Only true when chat AND every attachment is either the caption-bearing
     media itself or a voice note — a message that also carries a genuine
     non-plain chip (a certificate, a PDF) sends that chip as a FOLLOW-ON
     file, not part of the photo's caption; moving the whole attachments
     block would sandwich it between the photo and the words that describe
     it. Email never reorders — a letter's prose leads, attachments trail. */
  const plainMediaCount = attachments.filter(
    (a) => attKind(a) !== "audio" && isPlainMedia(a),
  ).length;
  const mediaLeadsCaption =
    isChatChannel &&
    attachments.length > 0 &&
    attachments.every((a) => attKind(a) === "audio" || isPlainMedia(a));
  /* Caption width cap (inbox-caption-whatsapp-parity, 2026-07-23; measurement
     added after Codex review-gate round 2, 2026-07-23) — mirrors
     MessageAttachments' OWN single-vs-mosaic split so the fallback ceiling
     can never drift from what renders below. Without this the caption text
     has no width of its own, wraps at the whole row's width, and the card
     ends up visibly wider than the photo underneath it — WhatsApp always
     sizes the bubble to the picture, caption included. A non-plain
     attachment (cert/stone-list chip, PDF) doesn't have this problem —
     chips are already narrow — so the cap only applies when there's a plain
     photo/video to match. Chat-only: an EMAIL carrying one ordinary inline
     image is not a WhatsApp caption — capping it squeezed real letter prose
     (incl. common signature images) into a 280px column.

     `SINGLE_MAX_W`/`MOSAIC_W` are a CEILING, not the actual rendered width —
     a small source image, or the fixed 200px "didn't download" / "preview
     unavailable" placeholder, render narrower than that ceiling, and a long
     caption still capped to the ceiling would once again end up wider than
     the photo. Measure the real thing: `mediaMeasureRef` sits on the
     pre-caption media wrapper (only mounted when mediaLeadsCaption), a
     ResizeObserver keeps `measuredMediaW` in sync with its actual rendered
     width (image load, decode, or a mixed voice+photo bundle resizing all
     update it), and that measurement wins whenever it's available — the
     static ceiling is only the pre-measurement / non-leading-media
     fallback. */
  const mediaMeasureRef = useRef<HTMLDivElement | null>(null);
  const [measuredMediaW, setMeasuredMediaW] = useState<number | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!mediaLeadsCaption) {
      setMeasuredMediaW(undefined);
      return;
    }
    const el = mediaMeasureRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setMeasuredMediaW(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mediaLeadsCaption, message.id]);
  const staticCaptionCapPx = !isChatChannel
    ? undefined
    : plainMediaCount >= 2
      ? MOSAIC_W
      : plainMediaCount === 1
        ? SINGLE_MAX_W
        : undefined;
  const rawCaptionCapPx =
    mediaLeadsCaption && measuredMediaW !== undefined
      ? measuredMediaW
      : staticCaptionCapPx;
  /* Thin-frame bubbles inset their caption/furniture by mx-1.5 (12px total) —
     shave the same off the width cap so text + margins can never out-width the
     photo and re-open a side gap around the edge-to-edge picture. Clamped at 0:
     a transient sub-12px measurement must never emit a negative maxWidth
     (invalid CSS — the cap would silently vanish for that frame). */
  const captionMediaCapPx =
    rawCaptionCapPx !== undefined
      ? Math.max(0, rawCaptionCapPx - (isThinMedia ? 12 : 0))
      : undefined;
  const metaCluster = (
    <>
      {/* Honesty lock: a taught noise pattern stays visible at rest even
          with the AI door folded into the ⌄ menu — a tiny muted ✦ beside
          the time (rare; only taught messages carry it). */}
      {taughtNoise && (
        <span
          title="Noise learned — repeats from this contact auto-sort. Open ⌄ → AI details to undo."
          aria-label="Noise learned"
        >
          ✦
        </span>
      )}
      {message.starredAt && (
        <span
          className={isSolid ? "text-[#fbbf24]" : "text-amber-500"}
          title="Starred for the team"
          aria-label="Starred"
        >
          ★
        </span>
      )}
      <span suppressHydrationWarning>{formatTime(message.createdAt)}</span>
      {isOutbound && pendingStatus ? (
        <PendingChip status={pendingStatus} light={isSolid} />
      ) : isOutbound ? (
        <OutboundTick
          message={message}
          tickClassName={isSolid ? "text-[rgba(255,255,255,0.75)]" : undefined}
        />
      ) : null}
    </>
  );
  /* Shared sender cluster — rendered above the first bubble of a chat
     streak AND inside the email card header. One source so the two spots
     can never drift apart. */
  const senderCluster = (
    <>
      <span
        className={`text-[11px] font-semibold ${
          isOutbound ? "text-blue-700" : "text-gray-800"
        }`}
      >
        {headerName}
      </span>
      {!isOutbound && inboundDisplayHandle && (
        <span
          className="text-[10px] text-gray-400 truncate max-w-[180px]"
          title={inboundDisplayHandle}
        >
          {inboundDisplayHandle}
        </span>
      )}
      {isOutbound &&
        signedByUser &&
        fromUser &&
        signedByUser.id !== fromUser.id && (
          <span className="text-[9px] text-gray-400">
            via {fromUser.name}
          </span>
        )}
      {message.channel !== "system" && message.channel !== "ai" && (
        <ChannelIcon channel={message.channel} mode="badge" />
      )}
      {lineConn && (
        <span className="text-[9px] text-gray-400 truncate max-w-[120px]">
          {getConnectionIdentity(lineConn).displayName}
        </span>
      )}
      {shownLang && <LangTag lang={shownLang} light={isSolid} />}
      {/* Only true when the correction is what's actually shown — a message
          with a real body always shows that instead (showsAbbrevHeadline
          false), and the "edited" claim would be false for text nobody
          edited. (Codex review-gate round 2, 2026-07-23) */}
      {correctedAbbrev && showsAbbrevHeadline && (
        <span
          className="text-[9px] text-emerald-600 border border-emerald-200 bg-emerald-50 rounded px-1 leading-none py-[1px]"
          title="You edited this summary"
        >
          edited
        </span>
      )}
    </>
  );
  /* Per-message honesty marker (ship-gate P2, 2026-06-02) — one source for
     the chat and email placements. */
  const previewChip = (
    <span
      className="text-[9px] text-amber-700 border border-amber-200 bg-amber-50 rounded px-1 leading-none py-[1px]"
      title="Preview only — a rule-based summary, not a real AI abbreviation. Open the original for the full message."
    >
      ✦ preview
    </span>
  );
  /* Persistent AI-summary marker — whenever the headline text is genuinely
     `showsAbbrevHeadline` (a real worker/AI abbreviation standing in because
     the customer left no words of their own), say so at rest, not just on a
     hover-only pencil. Covers both a bare photo's caption and a voice note's
     summary line with one source. (inbox-caption-whatsapp-parity, 2026-07-23) */
  const aiSummaryChip = (
    <span
      className="text-[9px] text-blue-700 border border-blue-200 bg-blue-50 rounded px-1 leading-none py-[1px]"
      title="AI-written summary — not the sender's exact words."
    >
      ✦ AI summary
    </span>
  );

  /* ─── Delete-for-everyone tombstone (2026-07-15) ───
     Once the worker CONFIRMS the WhatsApp revoke (messages.revoked_at set —
     never optimistic-on-click), the content is gone on both sides; show
     WhatsApp's own "You deleted this message" in its place. The row stays as
     the business record; only the body is replaced (no reactions / menu). */
  if (message.revokedAt || revokeState?.done) {
    return (
      <div
        className={`flex items-start ${
          isFirstInStreak ? "py-0.5 mt-1" : isChatChannel ? "py-[1px]" : "py-0.5"
        }`}
      >
        <div className="flex-1 min-w-0">
          {isChatChannel && isFirstInStreak && (
            <div className="flex items-center gap-1.5 mb-0.5">{senderCluster}</div>
          )}
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-gray-300 bg-gray-50 px-2.5 py-1.5 text-[12px] italic text-gray-400">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" className="shrink-0">
              <circle cx="8" cy="8" r="6.2" />
              <path d="M3.8 3.8l8.4 8.4" />
            </svg>
            You deleted this message
            <span className="not-italic text-[10px] text-gray-400 ml-0.5" suppressHydrationWarning>
              · {formatTime(message.createdAt)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    /* HARD CONSTRAINT (rejected 3×): nothing jumps left/right. The
       avatar gutter + card are ALWAYS left-aligned. Outbound is
       distinguished only by the violet card tint + name + read tick. */
    <div
      className={`flex items-start ${
        isFirstInStreak
          ? "py-0.5 mt-1"
          : isChatChannel
            ? "py-[1px]"
            : "py-0.5"
      }`}
    >
      {/* Avatar gutter removed 2026-07-16 (Ben: "use the space better") —
          AvatarCircle has rendered null since the avatar dissolution, so the
          w-7 column was 38px of dead indent on every row. Left-alignment
          constraint unchanged: everything still hangs off one left edge. */}
      {/* Card width (Option D 2026-07-04 + the 600px ceiling of 2026-08-02 —
          see HANDOFF-message-width-audit-2026-08-02.md): email cards still
          fill the whole chat surface; chat bubbles shrink-wrap their words
          but now stop at a FIXED 600px ceiling (~⅔ of the 920px lane)
          instead of snapping to the full row. Why the cap came back: with
          no ceiling, CSS shrink-to-fit has no in-between state — the moment
          a message needs a second line the bubble jumps straight to the
          whole lane, so a four-word overflow and a twenty-line message
          render at the exact same ~130-character measure (comfortable is
          45-75). The 2026-06-11 "do NOT re-add a %-cap" lock is NOT
          reversed: it bans a PERCENTAGE cap, whose dead white right gutter
          was the real complaint, and that premise died on 2026-07-05 when
          the calm-column build put a gray wallpaper behind the scroll
          surface precisely so side margins read as designed padding. This
          is a fixed px cap, matching the existing 420/920 vocabulary, and
          `min(...,100%)` keeps the old full-width guard on narrow panes.
          A one-word reply still shrink-wraps; the corner time stamp now
          sits right after the words again. */}
      <div className="group/bubble relative flex-1 min-w-0">
        {isChatChannel && isFirstInStreak && (
          <div className="flex items-center gap-1.5 mb-0.5">{senderCluster}</div>
        )}
        <div
          className={`rounded-xl border ${
            isChatChannel
              ? `relative inline-block max-w-[min(600px,100%)] ${isThinMedia ? "p-0.5" : "px-2.5 py-1.5"} ${
                  editingAbbrev ? "w-full" : ""
                }`
              : /* Email letter card — full lane width + a channel accent rail
                   (blue inbound / violet outbound) so a letter reads as a
                   letter inside the mixed thread. */
                `relative px-3 py-2 border-l-2 ${
                  isOutbound ? "border-l-blue-400" : "border-l-blue-300"
                }`
          } ${
            isVoiceCard
              ? /* Neutral card, same in + out — the calm surface a translated
                   voice transcript can be read on (var-flips for dark). */
                "bg-white border-gray-200"
              : isSolid
                ? /* De-slop color law (2026-07-07): outbound chat bubble is
                     Apple-iMessage blue (#0A84FF), replacing the old fixed
                     violet #7c3aed. ONE blue family app-wide — the operator's
                     own words read as "sent by us" the way every phone shows
                     it, and purple is gone. Literal hex on purpose: this solid
                     bg is mode-independent (white/accent utilities var-flip). */
                  "bg-[#0A84FF] border-[#0A84FF]"
                : isOutbound
                  ? "bg-blue-50 border-blue-100"
                  : "bg-white border-gray-200"
          } ${reactions && reactions.length > 0 ? "mb-3" : ""}`}
        >
          {/* v3 hover cluster (Ben 2026-07-06, supersedes v1 make-room + v2
              reflow): ONE chip `Reply | React | ⌄` overlaid on the bubble's
              top-right corner, right-aligned with the border. Nothing moves,
              no space opens, no text fades — the chip covers only its own
              footprint. Reply → client quote-reply (forces CLIENT lane);
              menu carries Comment / Copy / Star / Forward / Select; React
              only where a real WhatsApp reaction can land. */}
          <HoverActionCluster
            revealClass="group-hover/bubble:opacity-100 group-hover/bubble:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto"
            anchorClass={isThinMedia ? "top-1 right-9" : "top-1 right-1"}
            onReply={onReply ? () => onReply(message) : undefined}
            canReact={!!onReact && canReactToMessage(message)}
            onPickReaction={onReact ? (emoji) => onReact(message, emoji) : undefined}
            currentReaction={myReaction}
            menuItems={clusterMenu}
          />
          {/* Honest revoke state — while a WhatsApp delete-for-everyone is
              in flight (queued) or after it failed. The success case never
              shows here: it lands as the tombstone (message.revokedAt) which
              replaces the whole bubble above. Never optimistic. */}
          {revokeState && (revokeState.pending || revokeState.failed) && (
            <div
              className={`mb-1${thinInsetTop} inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                revokeState.failed
                  ? "bg-red-50 text-red-600 border border-red-200"
                  : isSolid
                    ? "bg-white/20 text-white/90"
                    : "bg-gray-100 text-gray-500"
              }`}
              title={revokeState.error ?? undefined}
            >
              {revokeState.failed ? (
                <>
                  <span aria-hidden>⚠</span> Couldn&apos;t delete on WhatsApp
                  {/* Only the operator who requested the revoke can re-queue it
                      (RLS binds the retry to requested_by); a teammate's Retry
                      would always fail, so it only shows for the requester. */}
                  {onRequestRevoke && revokeState.mine && (
                    <button
                      type="button"
                      onClick={() => onRequestRevoke(message)}
                      className="ml-1 underline underline-offset-2 hover:no-underline"
                    >
                      Retry
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span className="animate-pulse" aria-hidden>⏳</span> Deleting for everyone…
                </>
              )}
            </div>
          )}
          {/* Quoted snippet — when this bubble answers a specific earlier
              message, show a compact quote above the body so the answer is
              self-evidently pinned to its question (even an email answered
              before a later WhatsApp arrived). A reply whose target isn't in
              the loaded window still shows the worker-captured text snapshot
              (quotedBodyFallback) — the quote never silently vanishes. */}
          {(quotedMessage || message.quotedBodyFallback) && (
            /* Thin bubble: the quote sits in the same small inset as the
               caption, capped to the photo's width so a wide quote can never
               push the bubble past the edge-to-edge picture. */
            <div
              className={isThinMedia ? "mx-1.5 mt-1" : undefined}
              style={
                isThinMedia && captionMediaCapPx !== undefined
                  ? { maxWidth: captionMediaCapPx }
                  : undefined
              }
            >
              <QuotedSnippet
                quoted={quotedMessage ?? null}
                fallbackText={message.quotedBodyFallback}
                conversation={conversation}
                onClick={
                  onReply && quotedMessage
                    ? () => onReply(quotedMessage)
                    : undefined
                }
                light={isSolid}
              />
            </div>
          )}
          {/* Chat bubbles: the preview-synth / AI-summary marker must stay
              per-message (never hidden inside a streak — Codex ship-gate P2,
              2026-06-02), so with the header gone it renders as a tiny chip
              above the body. Time + tick live in the bubble corner / footer
              instead. previewSynthIsHeadline wins when both are true — it's
              the more specific truth ("not even a real AI summary"). Gated on
              the synth/summary actually BEING the headline (Codex review-gate
              2026-07-23) — a real caption sitting next to unused abbreviation
              data must never borrow either label. */}
          {isChatChannel && (previewSynthIsHeadline || showsGenuineAiSummary) && (
            <div className={`mb-0.5${thinInsetTop}`}>
              {previewSynthIsHeadline ? previewChip : aiSummaryChip}
            </div>
          )}
          {/* Card header (EMAIL only since Option D) — name · handle ·
              channel · time · tick. Always left-to-right; never reversed.
              On grouped (streak) cards the name cluster is hidden; only
              the time + tick remain. */}
          {!isChatChannel && (
          <div className="flex items-center gap-1.5 mb-1">
            {isFirstInStreak && senderCluster}
            {/* Preview / AI-summary marker shows on EVERY such bubble, grouped
                or not — OUTSIDE the isFirstInStreak gate so it never silently
                reads as the sender's own words buried in a streak. (Codex
                ship-gate P2, 2026-06-02; extended + honesty-gated inbox-
                caption-whatsapp-parity, 2026-07-23.) */}
            {previewSynthIsHeadline ? previewChip : showsGenuineAiSummary ? aiSummaryChip : null}
            {/* Meta no longer fades on hover — the Reply/Comment pills moved
                BESIDE the card, so nothing overlaps this header cluster. */}
            <span className="ml-auto flex items-center gap-1 text-[10px] text-gray-400 shrink-0">
              {metaCluster}
            </span>
          </div>
          )}
          {/* Email subject — a letter leads with its subject line (calm
              column letter-card grammar). Chat channels never carry one. */}
          {!isChatChannel && message.subject && (
            <div className="text-[12.5px] font-semibold text-gray-800 mb-0.5 break-words">
              {message.subject}
            </div>
          )}
          {/* Forwarded provenance — the WhatsApp-native quiet marker on a
              message that was passed on from another thread (the forward
              dialog stamps eventPayload.forwardedFrom). Operator-side only;
              the recipient never sees this. Tinted for the solid bubble. */}
          {Boolean((message.eventPayload as Record<string, unknown> | undefined)?.forwardedFrom) && (
            <div
              className={`mb-0.5${thinInsetTop} inline-flex items-center gap-1 text-[10px] italic ${
                isSolid ? "text-white/70" : "text-gray-400"
              }`}
            >
              <span aria-hidden="true">↗</span> Forwarded
            </div>
          )}
          {/* No per-message "Urgent" chip. It was an AI vibe-grade stamped
              on a single message INSIDE the opened thread — never in the
              inbox list — so it could not tell the operator what to open
              first, never cleared when we replied, and fired on one-word
              acks / emoji. "To answer" (reply-owed) is the real triage
              signal; a genuine time-pressure marker, if wanted, belongs on
              the conversation ROW, not here. Removed 2026-07-07 (Ben). */}
          {isRecallable && (
            <div className={`flex items-center gap-2 mb-1${thinInsetTop} px-2 py-1 rounded-md text-[10px] border border-amber-200 bg-amber-50 text-amber-700`}>
              <span className="font-semibold">✦ Auto-translated</span>
              <span className="text-amber-500" suppressHydrationWarning>
                · recall window {recallSecondsLeft}s
              </span>
              <button
                onClick={handleRecall}
                className="ml-auto px-1.5 py-0.5 rounded border border-amber-400 bg-white text-amber-700 font-medium hover:bg-amber-100"
              >
                ↶ Undo
              </button>
            </div>
          )}
          {/* Voice-note label — a quiet title so the card reads as a voice
              note (never a blank / "empty message"); the player + transcript
              follow. Direction stays legible via the footer sent-tick. */}
          {isVoiceCard && (
            <div className="mb-1 inline-flex items-center gap-1 text-[10px] text-gray-400">
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" className="shrink-0">
                <path d="M8 1.75a1.75 1.75 0 0 0-1.75 1.75v4a1.75 1.75 0 0 0 3.5 0v-4A1.75 1.75 0 0 0 8 1.75Z" />
                <path d="M4 7.25v.25a4 4 0 0 0 8 0v-.25M8 11.5v2.75" />
              </svg>
              Voice note
            </div>
          )}
          {/* Media BEFORE the caption (inbox-caption-whatsapp-parity,
              2026-07-23) — WhatsApp always shows the picture first and any
              caption below it; this used to render the other way round.
              mb-2 opens a gap before a real caption follows; a bare/AI-only
              headline (isMediaOnly) needs none — the footer sits right
              under the image either way. Only when `mediaLeadsCaption` — a
              mixed bundle (photo + a certificate/PDF) or an email instead
              keeps attachments in their ORIGINAL spot after the body, below
              (Codex review-gate 2026-07-23). */}
          {mediaLeadsCaption && (
            <div
              ref={mediaMeasureRef}
              className={isMediaOnly ? "" : isThinMedia ? "mb-1" : "mb-2"}
            >
              <MessageAttachments attachments={attachments} senderName={headerName} channel={message.channel} createdAt={message.createdAt} onOpen={onOpenAttachment} summaryShownAbove={showsAbbrevHeadline} onSolidBubble={isSolid} />
            </div>
          )}
          {/* Body — gray text on light cards; pinned literal white on the
              solid violet outbound bubble (white utilities var-flip to
              near-black in dark mode, so the fixed-hex bubble pins its
              foregrounds too). When an AI summary is shown, a hover ✎
              lets the operator correct it inline. */}
          {isTranslatingBody && (
            <div className={`mb-0.5${thinInset} inline-flex items-center gap-1 text-[9px] font-medium text-gray-400`}>
              <span aria-hidden>🌐</span> Translating into your language…
            </div>
          )}
          {isDualBody ? (
            /* Getting-by dual frame (language-tiers decision 4): the
               translation reads first, the ORIGINAL stays visible beneath
               a thin rule — dimmed + clamped — for tone. No "Show
               original" tap here; nothing is hidden. */
            <div
              className={`rounded-md border-l-2 border-sky-300 bg-sky-50/40 pl-2 pr-1.5 py-1.5${thinInset}`}
              style={
                captionMediaCapPx !== undefined
                  ? { maxWidth: captionMediaCapPx }
                  : undefined
              }
            >
              <div className="text-[9px] font-semibold uppercase tracking-wide text-sky-600 mb-0.5 flex items-center gap-1">
                <span aria-hidden>🌐</span> {langName(shownLang)} original ·
                translated for you
              </div>
              <div className="text-[13px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-gray-800">
                {segmentBody(displayedText).map((seg, i) =>
                  seg.type === "text" ? (
                    <span key={i}>{seg.value}</span>
                  ) : (
                    <a
                      key={i}
                      href={seg.href}
                      target={seg.type === "link" ? "_blank" : undefined}
                      rel={seg.type === "link" ? "noopener noreferrer" : undefined}
                      className="underline break-all text-blue-600 hover:text-blue-700"
                      title={seg.href}
                    >
                      {seg.label}
                    </a>
                  ),
                )}
              </div>
              <DimmedOriginal original={originalText} />
            </div>
          ) : isAutoTranslatedBody ? (
            /* Caution frame for an auto-translated inbound body — Option C.
               isAutoTranslatedBody implies no AI summary, so the inline ✎
               edit affordance never applies here; render the body directly. */
            <div
              className={`rounded-md border-l-2 border-sky-300 bg-sky-50/40 pl-2 pr-1.5 py-1.5${thinInset}`}
              style={
                captionMediaCapPx !== undefined
                  ? { maxWidth: captionMediaCapPx }
                  : undefined
              }
            >
              <div className="text-[9px] font-semibold uppercase tracking-wide text-sky-600 mb-0.5 flex items-center gap-1">
                <span aria-hidden>🌐</span> Auto-translated from {langName(shownLang)}
              </div>
              <div className="text-[13px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-gray-800">
                {segmentBody(displayedText).map((seg, i) =>
                  seg.type === "text" ? (
                    <span key={i}>{seg.value}</span>
                  ) : (
                    <a
                      key={i}
                      href={seg.href}
                      target={seg.type === "link" ? "_blank" : undefined}
                      rel={seg.type === "link" ? "noopener noreferrer" : undefined}
                      className="underline break-all text-blue-600 hover:text-blue-700"
                      title={seg.href}
                    >
                      {seg.label}
                    </a>
                  ),
                )}
              </div>
            </div>
          ) : editingAbbrev ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveAbbrevEdit();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={abbrevDraft}
                onChange={(e) => setAbbrevDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEditingAbbrev(false);
                }}
                autoFocus
                className="flex-1 min-w-[160px] text-[13px] px-2 py-1 border border-gray-300 rounded bg-white text-gray-900 focus:outline-none focus:border-[#0A84FF] focus:ring-1 focus:ring-[#B8D6F5]"
                placeholder="Type your corrected summary"
              />
              <button
                type="submit"
                className="text-[10px] px-2 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 leading-none"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingAbbrev(false)}
                className="text-[10px] px-2 py-1 rounded border border-gray-300 bg-gray-50 text-gray-600 hover:bg-gray-100 leading-none"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div
              className={`group relative${thinInset}`}
              style={
                captionMediaCapPx !== undefined
                  ? { maxWidth: captionMediaCapPx }
                  : undefined
              }
            >
              <div
                dir="auto"
                className={`text-[13px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
                  isSolid
                    ? previewSynthIsHeadline
                      ? "italic text-[rgba(255,255,255,0.75)]"
                      : "text-[#ffffff]"
                    : previewSynthIsHeadline
                      ? "italic text-gray-500"
                      : "text-gray-800"
                }`}
              >
                {segmentBody(displayedText).map((seg, i) =>
                  seg.type === "text" ? (
                    <span key={i}>{seg.value}</span>
                  ) : (
                    <a
                      key={i}
                      href={seg.href}
                      target={seg.type === "link" ? "_blank" : undefined}
                      rel={seg.type === "link" ? "noopener noreferrer" : undefined}
                      className={`underline break-all ${
                        isSolid
                          ? "text-[rgba(255,255,255,0.92)] hover:text-[#ffffff]"
                          : "text-blue-600 hover:text-blue-700"
                      }`}
                      title={seg.href}
                    >
                      {seg.label}
                    </a>
                  ),
                )}
                {/* Corner stamp — floats at the end of the last text line
                    (short line: shares it; full line: drops to its own
                    trailing line). Logical float-end + dir="auto" on the
                    body: an RTL (Arabic) message mirrors the stamp to the
                    line's END like WhatsApp, never its reading start. The
                    float participates in the inline-block card's
                    shrink-to-fit width, so a one-word reply reads as one
                    compact pill. select-none keeps the stamp out of
                    drag-select/copy of the message text. */}
                {metaInline && (
                  <span
                    className={`float-end ms-2 mt-[7px] inline-flex items-center gap-1 text-[10px] leading-none whitespace-nowrap select-none ${
                      isSolid ? "text-[rgba(255,255,255,0.75)]" : "text-gray-400"
                    }`}
                  >
                    {metaCluster}
                  </span>
                )}
              </div>
              {showsAbbrevHeadline && (
                <button
                  type="button"
                  onClick={() => {
                    setAbbrevDraft(abbrevText);
                    setEditingAbbrev(true);
                  }}
                  className={`absolute -top-2 right-0 opacity-0 group-hover:opacity-100 transition-opacity h-5 w-5 inline-flex items-center justify-center rounded text-[11px] ${
                    isSolid
                      ? "text-[rgba(255,255,255,0.85)] hover:text-[#ffffff] bg-[rgba(255,255,255,0.2)]"
                      : "text-gray-400 hover:text-gray-700 bg-white/80"
                  }`}
                  title="Edit summary"
                  aria-label="Edit summary"
                >
                  ✎
                </button>
              )}
            </div>
          )}
          {entityRefBadges.length > 0 && (
            <div
              className={`mt-1${thinInset} flex flex-wrap items-center gap-1`}
              style={
                isThinMedia && captionMediaCapPx !== undefined
                  ? { maxWidth: captionMediaCapPx }
                  : undefined
              }
            >
              {entityRefBadges.slice(0, 6).map((b, i) =>
                onEntityClick ? (
                  <button
                    key={`${b.kind}-${b.label}-${i}`}
                    type="button"
                    onClick={() => onEntityClick(b.kind, b.label)}
                    className="text-[9px] text-blue-700 border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded px-1.5 py-[1px] leading-none transition-colors"
                    title={`Open ${b.kind} ${b.label}`}
                  >
                    {b.label}
                  </button>
                ) : (
                  <span
                    key={`${b.kind}-${b.label}-${i}`}
                    className="text-[9px] text-blue-700 border border-blue-200 bg-blue-50 rounded px-1.5 py-[1px] leading-none"
                    title={`Linked ${b.kind}`}
                  >
                    {b.label}
                  </span>
                ),
              )}
              {entityRefBadges.length > 6 && (
                <span className="text-[9px] text-gray-400">
                  +{entityRefBadges.length - 6}
                </span>
              )}
            </div>
          )}
          {canShowOriginal && (
            /* Same media-width cap as the caption above (Codex review-gate
               round 2, 2026-07-23) — a long revealed original must not
               re-widen the bubble past the photo once it's open. */
            <div
              className={isThinMedia ? "mx-1.5" : undefined}
              style={
                captionMediaCapPx !== undefined
                  ? { maxWidth: captionMediaCapPx }
                  : undefined
              }
            >
              <ShowOriginal
                open={showOriginal}
                onToggle={() => setShowOriginal((p) => !p)}
                langLabel={originalLangLabel}
                original={originalText}
                light={isSolid}
              />
            </div>
          )}
          {/* Attachments' ORIGINAL position — email (a letter's prose leads,
              attachments trail) and a mixed chat bundle (the follow-on
              certificate/PDF renders after the words that describe the
              photo, never sandwiched between the photo and its caption).
              See `mediaLeadsCaption` above. (Codex review-gate 2026-07-23) */}
          {!mediaLeadsCaption && attachments.length > 0 && (
            <div className={isMediaOnly ? "" : "mt-2"}>
              <MessageAttachments attachments={attachments} senderName={headerName} channel={message.channel} createdAt={message.createdAt} onOpen={onOpenAttachment} summaryShownAbove={showsAbbrevHeadline} onSolidBubble={isSolid} />
            </div>
          )}
          {/* Footer stamp — chat bubbles whose body can't host the corner
              float (trailing chips / toggles / attachments / edit form /
              translated frame, or an empty body) still stamp every message:
              time + status on a quiet right-aligned line at the bottom. */}
          {isChatChannel && !metaInline && (
            <div
              className={`clear-both mt-1 flex items-center gap-1 text-[10px] leading-none select-none ${
                voiceLenLabel ? "justify-between" : "justify-end"
              } ${
                /* Media-only keeps the historical near-flush stamp; a thin
                   bubble WITH furniture aligns the stamp to the same 6px
                   inset the caption/chips use (2px misalign otherwise). */
                isMediaOnly ? "px-1 pb-0.5" : isThinMedia ? "px-1.5 pb-0.5" : ""
              } ${isSolid ? "text-[rgba(255,255,255,0.75)]" : "text-gray-400"}`}
            >
              {voiceLenLabel && <span className="tabular-nums">{voiceLenLabel}</span>}
              <span className="flex items-center gap-1">{metaCluster}</span>
            </div>
          )}
          {/* ✦ AI detail — expands INSIDE the bubble (Ben's pick 2026-07-06,
              placement preview option B): no rest-state mark on the message;
              the door is the "AI details" item in the per-message ⌄ menu,
              and opening it grows the card with what the AI read — ask
              sentences verbatim, spotted specs, verdict + noise teaching.
              Only rendered when the earns-its-place gate passes. */}
          {hasAiFooter && showAiDetails && (
            <div
              style={
                /* Same photo-width cap as the caption — a long ask/reason in
                   the AI expansion must not out-width the picture and re-open
                   the fat side gap (Codex review-gate 2026-07-27). */
                isThinMedia && captionMediaCapPx !== undefined
                  ? { maxWidth: captionMediaCapPx }
                  : undefined
              }
              className={`clear-both mt-1.5${isThinMedia ? " mx-1.5 mb-1" : ""} pt-1.5 border-t ${
                isSolid ? "border-[rgba(255,255,255,0.25)]" : "border-gray-100"
              } flex flex-wrap items-center gap-1.5 text-[9px] text-gray-400`}
            >
                {/* Substance first — what they asked and what the AI
                    spotted (verbatim sentences, compact specs — never
                    counts). This is the content the dissolved pill used
                    to gesture at from a tooltip. */}
                {aiSubstance.asks.length > 0 && (
                  <div className="w-full">
                    <div className="text-[9px] font-semibold text-gray-500 mb-0.5">
                      They asked:
                    </div>
                    <ul className="space-y-0.5">
                      {aiSubstance.asks.map((a, i) => (
                        <li
                          key={i}
                          className="text-[10px] text-gray-600 leading-snug flex gap-1"
                        >
                          <span className="text-gray-300 shrink-0">·</span>
                          <span className="italic">“{a}”</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {aiSubstance.spotted.length > 0 && (
                  <div className="w-full text-[9px] text-gray-500">
                    <span className="font-semibold">Spotted:</span>{" "}
                    {aiSubstance.spotted.join(" · ")}
                    {/* Extract-level confidence — the dissolved pill showed
                        it; a shaky extraction must not read with the same
                        authority as a certain one (review finding). */}
                    {typeof aiExtractRaw?.confidence === "number" && (
                      <span className="text-gray-400 font-normal">
                        {" "}· {Math.round(aiExtractRaw.confidence * 100)}% sure
                      </span>
                    )}
                  </div>
                )}
                {/* Low confidence (<0.6) keeps the locked honesty softening
                    (ai-honesty-labels Option C, 2026-06-22): a guess renders
                    as a dashed amber "Maybe …?" pill with the false-precision
                    % relegated to the tooltip — same treatment the always-on
                    chip used before it moved behind ✦. */}
                {aiVerdictMeta &&
                  (typeof aiVerdictConfidence === "number" &&
                  aiVerdictConfidence < 0.6 ? (
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full border border-dashed border-amber-300 bg-amber-50/50 text-amber-700 leading-none font-medium"
                      title={[
                        `Confidence ${Math.round(aiVerdictConfidence * 100)}%`,
                        aiVerdictReason ?? "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    >
                      AI: Maybe {aiVerdictMeta.label}?
                    </span>
                  ) : (
                    <span
                      className={`inline-flex items-center gap-1 border rounded-full px-1.5 py-[1px] leading-none font-medium ${aiVerdictMeta.tone}`}
                      title={aiVerdictReason ?? undefined}
                    >
                      AI: {aiVerdictMeta.label}
                      {aiVerdictConfidence !== undefined && (
                        <span className="font-normal opacity-70">
                          · {Math.round(aiVerdictConfidence * 100)}%
                        </span>
                      )}
                    </span>
                  ))}
                {aiVerdictReason && (
                  <span className="text-gray-400 max-w-[360px] truncate" title={aiVerdictReason}>
                    {aiVerdictReason}
                  </span>
                )}
                {canClassifyNoise &&
                  (taughtNoise ? (
                    <span className="inline-flex items-center gap-1">
                      <span title="You taught this message type from this contact as noise — repeats auto-sort. Real business always still surfaces.">
                        noise learned
                      </span>
                      <span className="text-gray-300">·</span>
                      <button
                        type="button"
                        onClick={handleCorrectNoise}
                        className="hover:text-emerald-600 transition-colors"
                        title="Stop treating this message type from this contact as noise"
                      >
                        undo
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={handleMarkNoise}
                      className="text-gray-400 hover:text-gray-600 transition-colors underline decoration-dotted underline-offset-2"
                      title="Teach that this message type from this contact is noise — repeats auto-sort. Real business always still surfaces."
                    >
                      mark noise
                    </button>
                  ))}
            </div>
          )}
          {/* Reactions — WhatsApp-style pill overlapping the bubble's bottom
              edge. Honest states: a queued one pulses ("sending"), a failed
              one shows a red ring + error; tapping your own removes it. */}
          {reactions && reactions.length > 0 && (
            <ReactionBadges
              badges={reactions}
              onRemoveMine={onReact ? () => onReact(message, "") : undefined}
            />
          )}
        </div>
        {spawnedDeals.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1">
            {spawnedDeals.map((d) => (
              <button
                key={d.id}
                onClick={() => onOpenDeal?.(d.id)}
                title={`${d.title} · born from this message`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border border-blue-200 bg-blue-50 text-[9px] font-semibold text-blue-700 hover:bg-blue-100 hover:border-blue-300 transition-colors"
              >
                <span className="text-blue-500">{DEAL_ORIGIN_ICON}</span>
                <span className="font-mono tabular-nums">{d.id}</span>
                <span className="text-blue-400">·</span>
                <span
                  className="text-blue-600 tabular-nums"
                  suppressHydrationWarning
                >
                  {formatOriginDate(d.createdAt)}
                </span>
                <span className="text-blue-400">·</span>
                <span className="text-blue-700 font-normal truncate max-w-[160px]">
                  {d.title}
                </span>
              </button>
            ))}
          </div>
        )}
        {message.releasedFromMessageId && onShowSource && (
          <button
            onClick={() => onShowSource(message.releasedFromMessageId!)}
            className="text-[9px] mt-0.5 text-gray-400 hover:text-emerald-600 flex items-center gap-0.5"
          >
            {RELEASED_ICON} Released from internal
          </button>
        )}
      </div>
    </div>
  );
}

/* ─── PhotoAlbumBubble — a burst of inbound photos as ONE bubble ───
   When a client sends several photos in one go they arrive as SEPARATE
   image-only messages (one attachment each — WhatsApp/Baileys delivers one
   media per message). Rendered individually they bury the thread under a
   stack of identical "JPG image" chip rows. SingleStreamChat detects a run
   of consecutive same-sender, image-only, caption-less INBOUND messages
   (≥2, within the 5-min streak window) and renders this single album
   instead: a tap-to-open thumbnail grid.

   Render-only by design — the underlying messages/attachments are never
   mutated, so the header "Files N" count, the AI extraction pipeline and
   attach-to-inquiry all still see every individual photo. Each tile keeps
   its own `id="msg-<messageId>"` anchor so a quoted-reply scroll or the
   event-rail "jump to message" still resolves to the exact photo. Images
   resolve their signed URL through useThreadSignedAttachments — the thread's
   ONE batched signed map inside a panel, else a per-set sign — and attImageSrc
   resolves the <img src>. */
export function PhotoAlbumBubble({
  messages,
  conversation,
  prevMessage,
  highlightedMsgId,
  onOpenAttachment,
  onReply,
  onCommentInternal,
  onReact,
  myReaction,
  reactions,
  onForwardMessage,
  onEnterSelect,
  onHideMessages,
  onStarToggleRun,
  runStarred,
}: {
  messages: Message[];
  conversation?: Conversation;
  prevMessage?: Message;
  highlightedMsgId?: string | null;
  onOpenAttachment?: (att: Attachment) => void;
  onReply?: (message: Message) => void;
  onCommentInternal?: (message: Message) => void;
  onReact?: (message: Message, emoji: string) => void;
  myReaction?: string | null;
  reactions?: ReactionBadge[];
  onForwardMessage?: (messages: Message[]) => void;
  onEnterSelect?: (message: Message) => void;
  onHideMessages?: (messages: Message[]) => void;
  /** Star/unstar the WHOLE run (albums star as one thing; matrix-check gap
      2026-07-16 — the run could only be starred via Select, invisibly). */
  onStarToggleRun?: (messages: Message[]) => void;
  /** Any member of the run is starred → the album wears the ★ marker. */
  runStarred?: boolean;
}) {
  const store = useDeskSelector(
    (c) => ({
      contacts: c.contacts,
      users: c.users,
      currentUserId: c.currentUserId,
      getAttachmentsForMessage: c.getAttachmentsForMessage,
    }),
    shallowEqualDesk,
  );
  const first = messages[0];
  const last = messages[messages.length - 1];

  /* Outbound bursts (the seller sent several photos at once) read as "You"
     with the violet outbound avatar; inbound bursts resolve the client identity
     the same way ClientBubble does so the album header matches a normal bubble. */
  const isOutbound = first.direction === "out";
  const contact =
    (first.fromContactId
      ? store.contacts.find(
          (c) => (c as { id: number }).id === first.fromContactId,
        )
      : null) ?? resolveConversationContact(store.contacts, conversation);
  /* See QuotedSnippet: in a group, only a message-level contact names an author. */
  const authorContact = first.fromContactId ? contact : null;
  /* Resolve the outbound sender exactly like a normal outbound bubble: the
     signing/sending operator's name + initials, and "You" ONLY when it's the
     current viewer — so a teammate's (or historical) burst is never
     misattributed to whoever is reading the thread. */
  const signedByUser = first.signedByUserId
    ? store.users.find((u) => u.id === first.signedByUserId)
    : null;
  const fromUser = first.fromUserId
    ? store.users.find((u) => u.id === first.fromUserId)
    : null;
  const isMe =
    !!store.currentUserId &&
    (signedByUser?.id === store.currentUserId ||
      fromUser?.id === store.currentUserId);
  const outName = signedByUser?.name ?? fromUser?.name ?? "You";
  /* Same group rule as a single bubble: an album's inbound header names the
     PARTICIPANT who sent the burst, never the group (whatsapp-group-names.md). */
  const displayName = isOutbound
    ? isMe
      ? "You"
      : outName
    : isGroupConversation(conversation)
      ? groupMessageSenderName(first, authorContact as { name?: string } | null)
      : selectConversationDisplayName(
          conversation,
          contact as { name?: string } | null,
        );
  const handle = isOutbound
    ? null
    : isGroupConversation(conversation)
      ? groupMessageSenderHandle(first, authorContact as { name?: string } | null)
      : selectConversationDisplayHandle(
          conversation,
          contact as {
            email?: string | null;
            phone?: string | null;
            whatsapp?: string | null;
          } | null,
        );
  /* No initials computed here either — the album header renders no avatar
     circle; see the note at the single bubble's former initials site. */

  /* Same-sender streak grouping — hide the avatar + name when the album
     merely continues a run from the same sender (mirror isFirstInStreak). */
  const isFirstInStreak = (() => {
    if (!prevMessage) return true;
    if (prevMessage.direction !== first.direction) return true;
    if (prevMessage.visibility !== first.visibility) return true;
    if (prevMessage.channel !== first.channel) return true;
    if (prevMessage.fromContactId !== first.fromContactId) return true;
    if (prevMessage.fromUserId !== first.fromUserId) return true;
    /* Outbound albums display the SIGNER — same rule as the single bubble:
       a signer change is a new author even when the releaser is the same. */
    if (
      first.direction === "out" &&
      (prevMessage.signedByUserId ?? prevMessage.fromUserId) !==
        (first.signedByUserId ?? first.fromUserId)
    )
      return true;
    /* In a GROUP the checks above cannot tell two unmatched participants
       apart — both carry null ids — so B's photo burst right after A's message
       looked like a continuation of A's streak and lost its own name header.
       Same participant rule as an ordinary group bubble. */
    if (isGroupConversation(conversation) && first.direction !== "out") {
      const a = groupParticipantKey(prevMessage, prevMessage.fromContactId);
      const b = groupParticipantKey(first, first.fromContactId);
      if (a === null || b === null || a !== b) return true;
    }
    const gapMs =
      new Date(first.createdAt).getTime() -
      new Date(prevMessage.createdAt).getTime();
    return gapMs > 5 * 60_000;
  })();

  /* Pool every photo across the run, remembering which message each came
     from (its DOM anchor). Resolve attachments the same way MessageBubble
     does: prefer the inline embed, fall back to the id-keyed store lookup. */
  const rawTiles = messages.flatMap((m) => {
    const atts =
      m.attachments && m.attachments.length > 0
        ? m.attachments
        : store.getAttachmentsForMessage(m.id);
    return (atts ?? [])
      .filter((a) => attKind(a) === "image" || attKind(a) === "video")
      .map((att) => ({ att, messageId: m.id }));
  });

  /* Signed URLs for private-bucket photos so they actually render. Reads the
     thread's ONE batched signed map when inside a ConversationPanel (no
     per-album signing RPC); falls back to signing its own set standalone. Order
     is preserved, and the hook calls a fixed set of internal hooks regardless
     of array length. */
  const signed = useThreadSignedAttachments(rawTiles.map((t) => t.att));
  const tiles = rawTiles.map((t, i) => ({
    att: signed[i] ?? t.att,
    messageId: t.messageId,
  }));

  const total = tiles.length;
  if (total === 0) return null;
  const videoCount = tiles.filter((t) => attKind(t.att) === "video").length;
  const photoCount = total - videoCount;

  /* Build the mosaic items. The jump anchor (msg-<id>) lands on the FIRST tile
     of each source message; MediaMosaic renders only the first
     MOSAIC_MAX_VISIBLE tiles, so any message whose first tile falls beyond that
     gets a hidden anchor below — a quoted-reply / event-rail jump still
     resolves to the album. */
  const seenMsg = new Set<string>();
  const anchoredVisible = new Set<string>();
  const items: MosaicItem[] = tiles.map((t, idx) => {
    let anchorId: string | undefined;
    if (!seenMsg.has(t.messageId)) {
      seenMsg.add(t.messageId);
      anchorId = `msg-${t.messageId}`;
      if (idx < MOSAIC_MAX_VISIBLE) anchoredVisible.add(t.messageId);
    }
    return { att: t.att, anchorId, key: t.att.id ?? `${t.messageId}-${idx}` };
  });
  const unanchoredRunIds = messages
    .map((m) => m.id)
    .filter((id) => !anchoredVisible.has(id));

  /* Ring the whole album when a jump targets any message in this run — the
     mosaic folds them, so a per-tile ring isn't always reachable. */
  const albumRing =
    highlightedMsgId != null && messages.some((m) => m.id === highlightedMsgId);

  /* Footer count — "8 photos", "7 photos · 1 video", "2 videos". */
  const countLabel = [
    photoCount > 0 ? `${photoCount} photo${photoCount > 1 ? "s" : ""}` : "",
    videoCount > 0 ? `${videoCount} video${videoCount > 1 ? "s" : ""}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className={`flex items-start ${
        isFirstInStreak ? "py-0.5 mt-1" : "py-[1px]"
      }`}
    >
      <div className="flex-1 min-w-0">
        {isFirstInStreak && (
          <div className="flex items-center gap-1.5 mb-0.5">
            {/* Same sender-name grammar as ClientBubble's streak header —
                outbound reads blue (the one blue family) so an album streak
                matches its text-bubble siblings. */}
            <span
              className={`text-[11px] font-semibold ${
                isOutbound ? "text-blue-700" : "text-gray-800"
              }`}
            >
              {displayName}
            </span>
            {handle && (
              <span
                className="text-[10px] text-gray-400 truncate max-w-[180px]"
                title={handle}
              >
                {handle}
              </span>
            )}
            {first.channel !== "system" && first.channel !== "ai" && (
              <ChannelIcon channel={first.channel} mode="badge" />
            )}
          </div>
        )}
        <div
          className={`group/album relative inline-block rounded-xl border p-0.5 ${
            /* Calm column: outbound albums wear the same Apple-blue as
               outbound text bubbles — one outbound colour everywhere. */
            isOutbound ? "border-[#0A84FF] bg-[#0A84FF]" : "border-gray-200 bg-white"
          } ${albumRing ? "border-amber-300 ring-2 ring-amber-400" : ""} ${
            reactions && reactions.length > 0 ? "mb-3" : ""
          }`}
        >
          {/* Hover cluster — same v3 chip as ClientBubble, at album
              granularity: Reply / React anchor to the most recent photo of
              the run; Forward offers the WHOLE run's photos. */}
          <HoverActionCluster
            revealClass="group-hover/album:opacity-100 group-hover/album:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto"
            anchorClass="top-1 right-9"
            onReply={onReply ? () => onReply(last) : undefined}
            replyTitle="Reply to these photos"
            canReact={!!onReact && canReactToMessage(last)}
            onPickReaction={onReact ? (emoji) => onReact(last, emoji) : undefined}
            currentReaction={myReaction}
            menuItems={[
              ...(onCommentInternal
                ? [
                    {
                      key: "comment",
                      label: "Comment",
                      icon: "comment" as const,
                      tone: "amber" as const,
                      onPick: () => onCommentInternal(last),
                    },
                  ]
                : []),
              ...(onStarToggleRun
                ? [
                    {
                      key: "star",
                      label: runStarred ? "Unstar" : "Star",
                      icon: (runStarred ? "starFilled" : "star") as "star" | "starFilled",
                      onPick: () => onStarToggleRun(messages),
                    },
                  ]
                : []),
              ...(onForwardMessage
                ? [
                    {
                      key: "forward",
                      label: "Forward…",
                      icon: "forward" as const,
                      onPick: () => onForwardMessage(messages),
                    },
                  ]
                : []),
              ...(onEnterSelect
                ? [
                    {
                      key: "select",
                      label: "Select messages",
                      icon: "select" as const,
                      /* MUST be the run HEAD: enterSelect resolves the whole
                         run by its FIRST member's id — passing `last` selected
                         one invisible member (matrix-check bug, 2026-07-15). */
                      onPick: () => onEnterSelect(messages[0]),
                    },
                  ]
                : []),
              ...(onHideMessages
                ? [
                    {
                      key: "delete",
                      label: "Delete…",
                      icon: "trash" as const,
                      tone: "red" as const,
                      onPick: () => {},
                      /* Albums: v1 offers "for me" only (a revoke stays a
                         single-message act — WhatsApp revokes per message). */
                      submenu: [
                        {
                          key: "for-me",
                          label: "Delete for me",
                          subtitle: "Removes these photos from your inbox. Undo for a few seconds.",
                          icon: "eyeOff" as const,
                          onPick: () => onHideMessages(messages),
                        },
                      ],
                    },
                  ]
                : []),
            ]}
          />
          {/* ★ marker — the run is starred (any member). Same amber ★ the
              text bubbles wear; without it a starred album looked unstarred
              (matrix-check gap, 2026-07-16). */}
          {runStarred && (
            <span
              className="absolute top-1.5 left-1.5 z-20 inline-flex h-5 w-5 items-center justify-center rounded-full bg-white/90 text-[11px] text-amber-500 shadow-sm"
              title="Starred for the team"
              aria-label="Starred"
            >
              ★
            </span>
          )}
          <MediaMosaic items={items} onOpen={onOpenAttachment} />
          {reactions && reactions.length > 0 && (
            <ReactionBadges
              badges={reactions}
              onRemoveMine={onReact ? () => onReact(last, "") : undefined}
            />
          )}
          {unanchoredRunIds.map((id) => (
            <span
              key={`anchor-${id}`}
              id={`msg-${id}`}
              aria-hidden="true"
              className="block h-0 w-0 overflow-hidden"
            />
          ))}
          <div
            className={`flex items-center gap-1 px-1 pt-1 text-[10px] ${
              isOutbound ? "text-[rgba(255,255,255,0.75)]" : "text-gray-400"
            }`}
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="M21 15l-5-5L5 21" />
            </svg>
            {countLabel}
            {/* Stamp grammar matches every other bubble: time first, tick
                after ("21:51 ✓✓") — the album used to invert it ("✓✓ Sent ·
                21:51"), the only bubble with its own order (2026-07-07). */}
            <span className="ml-auto inline-flex items-center gap-1" suppressHydrationWarning>
              {formatTime(last.createdAt)}
              {isOutbound && (
                <ReadTick className="text-[rgba(255,255,255,0.75)]" />
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Main MessageBubble dispatcher ─── */
/* ─── Call log (voice channel Stage 1 + WhatsApp calls) ───
   A call logged on the timeline. Compact centered card: direction, line,
   status, duration. TWO sources render through here, split on message.channel:
   • voice — a DIDWW phone call (DeskStore.logInboundCall). answered/missed/
     voicemail; for voicemails the worker attaches the recording (audio player),
     AI summary, key points + transcript; an honest "no recording" line
     otherwise — never fake media.
   • whatsapp — a worker-captured WhatsApp call. Always inbound, only missed or
     received, and NEVER any media (E2E-encrypted — a hard wall): the icon turns
     green, the label reads "WhatsApp call", and the recording/duration/summary
     surface is suppressed entirely. */
export function VoiceCallBubble({ message }: { message: Message }) {
  const [showTranscript, setShowTranscript] = useState(false);
  /* The number whose full call history is open, or null. */
  const [numberDrawer, setNumberDrawer] = useState<string | null>(null);
  const operatorId = useCurrentOperatorIdOrDefault();
  /* Who is dialling — the SAME three fields the other two call-back entry points
     (the thread header and the contact panel) pass. Without name + handle the
     attempt row lands with a nameless sender, so the call log reads "someone
     called" for a dial made from this bubble but names the operator for the exact
     same dial made from the header. Prefer the auth-derived operator, fall back to
     the desk store's current user for the single-user / dev path. */
  const callerStore = useDeskSelector(
    (c) => ({ users: c.users, currentUserId: c.currentUserId }),
    shallowEqualDesk,
  );
  const meUser =
    callerStore.users.find((u) => u.id === operatorId) ??
    callerStore.users.find((u) => u.id === callerStore.currentUserId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = (message.eventPayload ?? {}) as Record<string, any>;
  // "answered" (green) is reserved for a call a human picked up IN SPRKS (in-app
  // answer / softphone). A worker-ingested call only proves it CONNECTED — it may
  // have gone to voicemail — so it logs as "received" and reads neutral, never a
  // false green "Answered". "missed" = never connected; "voicemail" = confirmed by
  // the recording. Unknown status defaults to the honest neutral.
  const status: string = typeof p.status === "string" ? p.status : "received";
  const keyPoints: string[] = Array.isArray(p.keyPoints) ? p.keyPoints : [];
  const inbound = p.direction !== "outbound";
  /* WhatsApp calls: SPRKS only ever sees a "missed" or "received" event. The
     call media is end-to-end encrypted (Baileys-class client), so there is
     NEVER audio, a duration, a recording, a transcript or an AI summary — a
     hard technical wall, not a v1 gap. "answered"/"voicemail" are phone-line
     tones that can't apply, so any non-missed WhatsApp status reads "Received";
     and SPRKS cannot PLACE a WhatsApp call, so the row is always inbound. */
  const isWhatsApp = message.channel === "whatsapp";
  const effectiveStatus = isWhatsApp && status !== "missed" ? "received" : status;
  const tone = ((): { dot: string; text: string; label: string } => {
    if (!inbound) {
      // Outbound call-back statuses (Lane B): attempted/connecting are the
      // live/transient states (the pill shows them live; the bubble reads them
      // on reload mid-call); answered/no_answer/failed are the durable outcomes.
      switch (effectiveStatus) {
        case "attempted":
          return { dot: "bg-gray-400", text: "text-gray-600", label: "Calling…" };
        case "connecting":
          // Neutral gray (not blue) per the de-slop one-accent law. NOT "Ringing…":
          // "connecting" is promoted the moment the INVITE goes out, and our sip.js
          // wrapper never surfaces 180-Ringing, so we have no evidence their phone
          // rang. Say only what we know — the call is on its way out.
          return { dot: "bg-gray-500", text: "text-gray-700", label: "Connecting…" };
        case "answered":
          return { dot: "bg-emerald-500", text: "text-emerald-700", label: "Answered" };
        case "no_answer":
          return { dot: "bg-gray-400", text: "text-gray-600", label: "No answer" };
        case "failed":
          return { dot: "bg-red-500", text: "text-red-600", label: "Failed" };
        default:
          return { dot: "bg-gray-400", text: "text-gray-600", label: "Outbound" };
      }
    }
    return effectiveStatus === "missed"
      ? { dot: "bg-red-500", text: "text-red-600", label: "Missed" }
      : effectiveStatus === "voicemail"
        ? { dot: "bg-amber-500", text: "text-amber-700", label: "Voicemail" }
        : effectiveStatus === "answered"
          ? { dot: "bg-emerald-500", text: "text-emerald-700", label: "Answered" }
          : { dot: "bg-gray-400", text: "text-gray-600", label: "Received" };
  })();
  const dur =
    !isWhatsApp && typeof p.durationSec === "number" && p.durationSec > 0
      ? `${Math.floor(p.durationSec / 60)}m ${p.durationSec % 60}s`
      : null;
  /* What this call cost, straight off the immutable phone-charge ledger — the
     provider's own per-call "Total (USD)". Display-only, and null (renders
     nothing) whenever there is no charge to show: a WhatsApp call, a call not yet
     ingested, or an operator without cost access. Never a fabricated $0.00.
     phone-costs-visibility-and-voice-cost-model.md, 2026-07-25. */
  const callCost = usePhoneCallCost(message.id);
  // The other party's number: the caller for inbound, the callee for outbound.
  const otherNumber = inbound ? p.fromNumber : (p.toNumber ?? p.fromNumber);
  const subline = [p.contactName, otherNumber].filter(Boolean).join(" · ");
  // Call-back affordance (Lane B) — on a VOICE (never WhatsApp) INBOUND call that
  // wasn't answered in SPRKS. Dials the caller back from the line their call came
  // in on (the payload's own attribution); gating/disabled-reason handled by the
  // shared control. conversationUuid comes off the hydrated message row.
  const showCallBack = inbound && !isWhatsApp && effectiveStatus !== "answered";
  const callBackTarget = showCallBack
    ? {
        toNumber: typeof p.fromNumber === "string" ? p.fromNumber : null,
        conversationUuid:
          (message as { conversationUuid?: string }).conversationUuid ?? null,
        line: resolveCallbackLine(p),
        contactName: typeof p.contactName === "string" ? p.contactName : undefined,
        sender: {
          id: operatorId,
          name: meUser?.name ?? null,
          handle: (meUser?.email as string | undefined) ?? null,
        },
      }
    : null;
  // Voicemail recording (signed URL the worker attaches once the recording
  // lands + is transcribed). Played on demand; preload="none" so the signed
  // URL is only fetched when the operator hits play. Read both keys: the
  // store's attachCallSummary writes the URL under `recording`, while the
  // worker may use `recordingUrl` — without the fallback the audio (the
  // source of truth behind the AI summary) never renders for store-attached
  // calls. ai-honesty-labels, 2026-06-22.
  const recordingUrl: string | null = isWhatsApp
    ? null
    : ((typeof p.recordingUrl === "string" && p.recordingUrl ? p.recordingUrl : null) ??
      (typeof p.recording === "string" && p.recording ? p.recording : null));
  return (
    /* Calm-column call pill — a call is part of the conversation's story:
       centered summary card with its OWN visible time (meta never collapses),
       AI summary one glance away inside the honest amber caution frame. */
    <div className="flex justify-center my-2">
      <div className="flex flex-col gap-1 w-full max-w-[560px] px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl">
        <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
          {isWhatsApp ? (
            /* WhatsApp's own green bubble — honest to the channel. The amber
               phone glyph stays reserved for the DIDWW voice line. */
            <ChannelIcon channel="whatsapp" mode="icon" />
          ) : (
            <span className="text-amber-600">
              <ChannelIcon channel="voice" mode="icon" />
            </span>
          )}
          <span className="font-medium text-gray-700">
            {isWhatsApp ? "WhatsApp call" : inbound ? "Inbound call" : "Outbound call"}
          </span>
          {p.lineLabel && (
            <>
              <span className="text-gray-300">·</span>
              <span className="text-gray-500">{p.lineLabel}</span>
            </>
          )}
          <span className="inline-flex items-center gap-1 ml-1">
            <span className={`w-1.5 h-1.5 rounded-full ${tone.dot}`} />
            <span className={`${tone.text} font-medium`}>{tone.label}</span>
          </span>
          {dur && (
            <>
              <span className="text-gray-300">·</span>
              <span className="text-gray-500 tabular-nums">{dur}</span>
            </>
          )}
          {callCost && (
            <>
              <span className="text-gray-300">·</span>
              {/* Lighter than the duration beside it — cost is provenance, not
                  the headline. USD because DIDWW bills USD. */}
              <span className="text-gray-400 tabular-nums" title="What this call cost (DIDWW, USD)">
                {callCost}
              </span>
            </>
          )}
          {p.simulated && (
            <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[9px] font-semibold uppercase tracking-wide">
              Test
            </span>
          )}
          {/* The call's own clock time — every timeline entry keeps visible
              meta (the hard rule from the Option D round); calls were the
              one bubble missing theirs. */}
          <span
            className="ml-auto text-[10px] text-gray-400 tabular-nums select-none"
            suppressHydrationWarning
          >
            {formatTime(message.createdAt)}
          </span>
        </div>
        {subline && (
          <div className="text-[10.5px] text-gray-400 tabular-nums pl-5">
            {/* The NUMBER is the way in to its whole history — every call it ever
                made or took, gathered across brand-line threads and regardless of
                whether it's linked to a contact. Only offered when there IS a
                number to open (an anonymous caller has nothing to gather). */}
            {p.contactName ? `${p.contactName}` : ""}
            {/* The separator belongs to the PAIR — a known caller with no number
                (the drawer link is then not offered) must not trail a lone " · ". */}
            {p.contactName && otherNumber ? " · " : ""}
            {otherNumber ? (
              <button
                type="button"
                onClick={() => setNumberDrawer(String(otherNumber))}
                className="underline decoration-dotted underline-offset-2 hover:text-gray-600"
                title="See every call for this number"
              >
                {otherNumber}
              </button>
            ) : null}
          </div>
        )}
        {numberDrawer && (
          <NumberCallHistoryDrawer
            number={numberDrawer}
            contactName={typeof p.contactName === "string" ? p.contactName : null}
            onClose={() => setNumberDrawer(null)}
          />
        )}
        {/* Call back this caller (Lane B) — small affordance on an unanswered
            inbound voice call. Disabled with the exact reason until the softphone
            is online + outbound-enabled; hidden entirely when there's nothing to
            dial (no number / no thread uuid). */}
        {callBackTarget && callBackTarget.toNumber && callBackTarget.conversationUuid && (
          <div className="pl-5 pt-0.5">
            <CallBackButton target={callBackTarget} compact />
          </div>
        )}
        {/* No recording / summary / transcript surface for a WhatsApp call —
            its media never reaches SPRKS (E2E encrypted), so even the honest
            "no recording attached" line would wrongly imply one could exist. */}
        {isWhatsApp ? null : p.summary || p.transcript || recordingUrl ? (
          <div className="pl-5 mt-1 flex flex-col gap-1.5">
            {/* The recording is the source of truth — it sits ABOVE the AI
                caution frame, never inside it. */}
            {recordingUrl && (
              <audio
                controls
                preload="none"
                src={recordingUrl}
                className="h-8 w-full max-w-[260px]"
              />
            )}
            {(p.summary || keyPoints.length > 0 || p.transcript) && (
              /* Caution frame — everything the AI produced from the recording
                 is walled off in an amber rail so a machine summary never
                 reads like verified fact. ai-honesty-labels Option C, 2026-06-22. */
              <div className="rounded-md border-l-2 border-amber-300 bg-amber-50/50 pl-2 pr-2 py-1.5 flex flex-col gap-1.5">
                <div className="flex items-start gap-1 text-[9.5px] font-medium text-amber-700 leading-snug">
                  <span aria-hidden>✦</span>
                  <span>
                    AI-generated from the recording — may be inaccurate.
                    {recordingUrl ? " Listen to confirm." : ""}
                  </span>
                </div>
                {p.summary && (
                  <div>
                    <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-500 mb-0.5">
                      ✦ AI summary
                    </div>
                    <div className="text-[11px] text-gray-700 leading-snug">
                      <TranslatedText text={p.summary} />
                    </div>
                  </div>
                )}
                {keyPoints.length > 0 && (
                  <ul className="flex flex-col gap-0.5 mt-0.5">
                    {keyPoints.slice(0, 4).map((kp, i) => (
                      <li key={i} className="text-[10.5px] text-gray-500 flex gap-1.5">
                        <span className="text-gray-300">•</span>
                        <span>
                          <TranslatedText text={kp} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {p.transcript && (
                  <div>
                    <button
                      onClick={() => setShowTranscript((v) => !v)}
                      className="text-[10px] text-gray-400 hover:text-gray-600 transition-colors"
                    >
                      {showTranscript ? "Hide transcript" : "Show transcript"}
                    </button>
                    {showTranscript && (
                      <div className="mt-1 text-[10.5px] text-gray-500 leading-relaxed whitespace-pre-line border-l-2 border-gray-200 pl-2">
                        {p.transcript}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="text-[10px] text-gray-400 pl-5 italic">
            No recording attached to this call.
          </div>
        )}
      </div>
    </div>
  );
}

function MessageBubbleInner({
  message,
  conversation,
  trailingGap,
  onRelease,
  releaseDraftFor,
  onApproveAI,
  onEditAI,
  onRejectAI,
  onShowSource,
  onOpenDeal,
  pendingStatus,
  prevMessage,
  onEntityClick,
  onOpenAttachment,
  onReply,
  onCommentInternal,
  quotedMessage,
  onReact,
  myReaction,
  reactions,
  onStarToggle,
  onDeleteComment,
  onForwardMessage,
  onSendToTeamRoom,
  onEnterSelect,
  onHideMessages,
  onRequestRevoke,
  revokeState,
}: MessageBubbleProps) {
  const store = useDeskSelector(
    (c) => ({ getAttachmentsForMessage: c.getAttachmentsForMessage }),
    shallowEqualDesk,
  );
  /* Prefer attachments embedded directly on the message (compose-time
     uploads — they ride the message Supabase mirror and survive
     reload). Fall back to the id-based store lookup for seed / legacy
     and released-source attachments. */
  const rawAttachments =
    message.attachments && message.attachments.length > 0
      ? message.attachments
      : store.getAttachmentsForMessage(message.id);
  /* Signed URLs for any private-bucket (worker-ingested) attachments so inbound
     email/WhatsApp photos, PDFs and voice notes actually render — they arrive as
     a storagePath only (migration 0048), which AttachmentCard can't reach.
     Already-viewable attachments (data-URI / http / seed) pass through untouched
     and cost no network call. Inside a ConversationPanel this reads the thread's
     ONE batched signed map instead of firing this bubble's own signing RPC;
     standalone (preview / Combine transcript) it signs its own set. */
  const attachments = useThreadSignedAttachments(rawAttachments);

  /* Abbreviated-inbox compact-row render. When the worker has written
     an `aiAbbreviation` to this message (Phase 1) OR the operator has
     enabled the abbreviation preview via localStorage flag (`sprks.
     inbox.ai-preview.v1`), the conversation feed shows the compact
     prose+tags row instead of the full body bubble. Click ⊕ on the row
     to expand the original body inline. Applies to client-visibility
     messages only (system, AI, internal-team rows keep their existing
     compact-by-design rendering).
     Brief: ai-abbreviated-inbox-and-voice-expansion §4.1. */
  const previewActive = useAbbreviationPreview();
  const isClientMessage = classifyMessage(message).clientVisible;
  const resolved = isClientMessage
    ? resolveAbbreviation(message, previewActive, rawAttachments)
    : null;

  /* Call log — render as a call card regardless of direction/visibility (the
     log is team-visible, so this MUST come before the team-bubble guard below).
     Keyed off the structured call payload's kind, NOT the channel: a phone-line
     call (channel "voice", logInboundCall) AND a WhatsApp call (channel
     "whatsapp", worker-written eventPayload.kind "call") both render through
     VoiceCallBubble, which reads message.channel to stay honest to each. Any
     other channel with a call payload would too — the payload kind is the
     contract, the channel only styles the icon/label. */
  if (
    (message.channel === "voice" || message.channel === "whatsapp") &&
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (message.eventPayload as any)?.kind === "call"
  ) {
    return <VoiceCallBubble message={message} />;
  }

  /* Suggest-first inquiry from a call (voice channel Stage 3) — renders INLINE
     in the timeline, co-located with the call (NOT in the Copilot rail). Approve
     creates the Inquiry via handleApproveAI's inquiry_suggestion branch; once
     actioned (approved or dismissed → aiHandled) the card retires. MUST come
     before the system-event guard since the message rides the system channel. */
  if (message.proposalKind === "inquiry_suggestion" && message.proposalPayload) {
    if (message.aiHandled) return null;
    return (
      <div className="flex justify-center my-2">
        <div className="w-full max-w-[360px]">
          <ProposalCard
            payload={message.proposalPayload}
            onApprove={() => onApproveAI?.(message.id)}
            onReject={() => onRejectAI?.(message.id)}
          />
        </div>
      </div>
    );
  }

  /* System events render as thin horizontal dividers. If the event
     references a deal, the chip becomes a button that opens it. A
     `trailingGap` prop piggybacks the "hidden archive" affordance
     onto the chip when there's a big time gap before the next visible
     message — keeps the gap on one line with the event. */
  if (message.channel === "system" && message.eventType && message.direction === "internal") {
    return (
      <SystemEventBubble
        message={message}
        trailingGap={trailingGap}
        onOpenDeal={onOpenDeal}
      />
    );
  }

  /* AI agent internal messages */
  if (message.channel === "ai") {
    return (
      <AIAgentBubble
        message={message}
        attachments={attachments}
        onApproveAI={onApproveAI}
        onEditAI={onEditAI}
        onRejectAI={onRejectAI}
        onOpenAttachment={onOpenAttachment}
      />
    );
  }

  /* Team-visibility internal chat (non-AI) */
  if (message.visibility === "team") {
    return (
      <InternalTeamBubble
        message={message}
        attachments={attachments}
        onRelease={onRelease}
        releaseDraftFor={releaseDraftFor}
        onOpenAttachment={onOpenAttachment}
        onCommentInternal={onCommentInternal}
        onStarToggle={onStarToggle}
        onDeleteComment={onDeleteComment}
        onEnterSelect={onEnterSelect}
      />
    );
  }

  /* Client-visibility bubbles (in or out) — the soft card. When an AI
     abbreviation resolves (real worker value or preview synth), the card
     shows it as the clean default body and "↳ Show original" reveals the
     full message; otherwise the cleaned body shows directly. The card is
     always left-aligned — outbound never jumps. */
  return (
    <ClientBubble
      message={message}
      conversation={conversation}
      attachments={attachments}
      onShowSource={onShowSource}
      onOpenDeal={onOpenDeal}
      pendingStatus={pendingStatus}
      abbreviation={resolved}
      prevMessage={prevMessage}
      onEntityClick={onEntityClick}
      onOpenAttachment={onOpenAttachment}
      onReply={onReply}
      onCommentInternal={onCommentInternal}
      quotedMessage={quotedMessage}
      onReact={onReact}
      myReaction={myReaction}
      reactions={reactions}
      onStarToggle={onStarToggle}
      onForwardMessage={onForwardMessage}
      onSendToTeamRoom={onSendToTeamRoom}
      onEnterSelect={onEnterSelect}
      onHideMessages={onHideMessages}
      onRequestRevoke={onRequestRevoke}
      revokeState={revokeState}
    />
  );
}

/* ── Memo boundary ──
   The wrapper is memoized so a desk dispatch (mail sync, background hydrate) or
   a sibling bubble's live update no longer re-renders EVERY visible bubble —
   only the ones whose own data changed. CRITICAL: every real per-message update
   must still flow through. Message mutations run through
   messagesStore.updateMessage ({...m, patch} → a NEW message reference), so a
   changed `message` re-renders that bubble — this covers read ticks, revokes/
   deletes (deletedAt), translation swaps, AI-summary edits and edited-badge
   gating. Reactions, pending status and revoke state arrive as separate props
   and are VALUE-compared so their changes repaint too. Handler props are
   argument-parameterized (they receive the target message/id at call time), so
   an older closure is behaviourally identical; they're excluded from the
   compare on purpose, so unstable inline arrows from the panel can't defeat the
   memo. */
function shallowFieldsEq(
  a: Record<string, unknown> | null | undefined,
  b: Record<string, unknown> | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) if (!Object.is(a[k], b[k])) return false;
  return true;
}
function reactionsArrEq(a?: ReactionBadge[], b?: ReactionBadge[]): boolean {
  if (a === b) return true;
  const aa = a ?? [];
  const bb = b ?? [];
  if (aa.length !== bb.length) return false;
  for (let i = 0; i < aa.length; i++) {
    if (
      !shallowFieldsEq(
        aa[i] as unknown as Record<string, unknown>,
        bb[i] as unknown as Record<string, unknown>,
      )
    )
      return false;
  }
  return true;
}
function messageBubblePropsEqual(
  prev: MessageBubbleProps,
  next: MessageBubbleProps,
): boolean {
  return (
    prev.message === next.message &&
    prev.conversation === next.conversation &&
    prev.trailingGap === next.trailingGap &&
    prev.prevMessage === next.prevMessage &&
    prev.quotedMessage === next.quotedMessage &&
    prev.myReaction === next.myReaction &&
    shallowFieldsEq(
      prev.pendingStatus as unknown as Record<string, unknown> | null,
      next.pendingStatus as unknown as Record<string, unknown> | null,
    ) &&
    reactionsArrEq(prev.reactions, next.reactions) &&
    shallowFieldsEq(
      prev.revokeState as unknown as Record<string, unknown> | null,
      next.revokeState as unknown as Record<string, unknown> | null,
    )
  );
}

/** Memoized wrapper — see the note above for why the comparator is shaped this
    way (live per-message updates must not be frozen). */
export const MessageBubble = memo(MessageBubbleInner, messageBubblePropsEqual);
