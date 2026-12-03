"use client";

/* ═══ Inbox V2 — 2-column conversation-first inbox ═══

   Column 1 (~32%): AI-bucketed conversation list
     - Needs you
     - Proposed (AI drafts awaiting approval)
     - Follow-up (stale deals)
     - Snoozed
     - Noise (collapsed)

   Column 2 (~68%): ConversationPanel — full-width chat + reply box.
   Contact card opens on demand as a 420px slide-in drawer from the
   conversation header. No permanent right column — messaging apps
   should dedicate their width to the conversation. */

import { useState, useMemo, useEffect, useRef, useContext, useCallback, memo } from "react";
import { pickListStripSlot } from "@/logic/desk/listStripSlot";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatMoney, readLocaleFromStorage, intlTagFor, useFormat } from "@/lib/format";
import { HeaderLeftSlotContext, NavigationContext } from "@/ui/chrome/Chrome";
import { useUndo } from "@/ui/chrome/UndoStore";
import { useLiveEvents } from "@/logic/live/useLiveEvents";
import { decayLineFor, indexDecayByConversation, type DecayLine } from "@/logic/live/liveDecay";
import { contactNumbers, phoneDigits } from "@/logic/desk/phoneMatch";
import { HeaderDivider, HeaderSearch } from "@/ui/chrome/HeaderToolbar";
import { useDeskStore, useDeskDomains } from "@/ui/desk/DeskStore";
import { WindowedRows } from "@/ui/desk/windowingHooks";
import { useMessages } from "@/logic/stores/messagesStore";
import { useInboxList } from "@/logic/desk/useInboxList";
import {
  scheduleInboxHydration,
  beginInboxHydration,
  cancelInboxHydration,
  HYDRATION_PRIORITY,
} from "@/logic/desk/inboxHydrationScheduler";
import { resolveConversationContact } from "@/logic/desk/resolveConversationContact";
import { useResolvedAvatars, type AvatarMap } from "@/logic/desk/useResolvedAvatars";
import { resolveConversationRef } from "@/logic/desk/resolveConversationRef";
import { usableAiSummary } from "@/logic/desk/aiSummarySanity";
import { fetchConversationByRef } from "@/lib/supabase/inboxRepo";
import { useToast } from "@/ui/Toast";
import { InboxEmptyState } from "@/ui/desk/inbox/InboxEmptyState";
import { ReconcilePanel } from "@/ui/desk/inbox/ReconcilePanel";
import SenderTriage from "@/ui/desk/inbox/SenderTriage";
import { formatPhoneDisplay } from "@/lib/inbox/phoneDisplay";
import { channelSelfNames, preferName } from "@/lib/inbox/displayName";
import {
  pickRowAvatar,
  waKeyFromThread,
  normalizeWaKey,
  type RowAvatarKind,
} from "@/logic/desk/rowAvatar";
import { countUnlinked, autolinkCertain } from "@/lib/supabase/reconcileRepo";
/* Relocated Settings → Watch panel — the outbound (failed-send)
   queue now opens beside the sending surface (briefs/settings-ops-drawer-
   architecture.md §3a). Reused unchanged in a PanelOverlay. */
import { PanelOverlay } from "@/ui/shared/PanelOverlay";
import { cleanImportedDisplayName } from "@/ui/shared/appleContactsSync";
import { OutboundQueueTab } from "@/ui/operations/OutboundQueueTab";
import { countMyLineUnassigned, assignMyLineUnassignedToMe } from "@/lib/supabase/inboxRepo";
import { confirmDialog } from "@/ui/confirm";
import { EntityFilter } from "@/ui/Shared";
import {
  entityFilterOptions,
  ENTITY_META,
  clampEntityFilter,
  expandEntityFilter,
  BRAND_COLORS,
  BRAND_BG_CLASS,
  type AllEntityId,
  type Brand,
} from "@/ui/tokens";
import { ChannelIcon, icons } from "@/ui/Icons";
import { useAllConnections, useConnectionsHydrated } from "@/data/integrations";
import {
  buildChannelOptions,
  LIVECHAT_CHANNEL_FILTER_ID,
  type ChannelFilterOption,
  type ChannelFilterKind,
} from "@/ui/desk/inbox/channelFilterOptions";
import { ConversationPanel } from "@/ui/desk/conversation/ConversationPanel";
import { useComposerDrafts } from "@/ui/desk/conversation/ComposerDrafts";
import { NewDialog } from "@/ui/desk/NewDialog";
import type { Conversation, ConversationBucket } from "@/data/conversations";
import { lineGateHidesConversation } from "@/data/line-access";
import type { Entity, UserRole, User } from "@/data/users";
import { usersForLegalEntity } from "@/data/users";
import { useClickAway } from "@/ui/shared/useClickAway";
import { getWorkingCalendars, DEFAULT_REPLY_SLA_HOURS } from "@/data/working-calendars";
import { getCountryCalendar } from "@/data/country-calendars";
import { isAwayToday, type WorkCalendar } from "@/ui/desk/overdue-clock";
import { isReplyOverdue, isLivechatThread } from "@/ui/desk/replyStaleness";
import { useHolAbsSync, getOperatorAbsence } from "@/data/hol-abs";
import { storefrontOrdersData, type StorefrontOrder } from "@/data/storefront-orders";
import { useLeads } from "@/logic/stores/leadStore";
import type { LeadId } from "@/data/leads";
import { TranslatedText } from "@/ui/desk/conversation/TranslatedText";

/* ─── Role-aware defaults ───
   Per brief §4 Phase 4. Each role walks into the Inbox with different
   default filters / bucket visibility that match how they work:

   - owner     (Ben)   — sees everything, noise collapsed by default.
                          Runs triage daily; gets all entities.
   - seller    (Asma,  — `mineOnly` ON by default. Only sees conversations
                Laurent, they primarily own; drafts are the work. Noise and
                Alexandra) snoozed collapsed.
   - atelier   (Dima,  — Mine off (atelier works across all OJ convos).
                Mira)    Noise + snoozed collapsed — they only want drafts
                          and real work, not housekeeping chatter.
   - support   (Jun)   — Mine off. Noise EXPANDED — Jun's whole job is
                          housekeeping (KYC, payments, shipping noise).
                          Follow-up is highest-priority.
   - accounting        — Mine off. Noise collapsed. Snoozed expanded —
                          accounting revisits snoozed payment threads.

   Setting a hint label makes the role scope visible in the filter bar. */
type RoleDefaults = {
  mineOnly: boolean;
  hint: string;
};
function roleDefaults(role: UserRole): RoleDefaults {
  switch (role) {
    case "owner":
      return {
        mineOnly: false,
        hint: "Owner · all entities",
      };
    case "seller":
      return {
        mineOnly: true,
        hint: "Seller · your conversations",
      };
    case "atelier":
      return {
        mineOnly: false,
        hint: "Atelier · team notes + drafts",
      };
    case "support":
      return {
        mineOnly: false,
        hint: "Support · housekeeping",
      };
    case "accounting":
      return {
        mineOnly: false,
        hint: "Accounting · payments focus",
      };
    default:
      /* Custom roles added via Settings → Team fall through here. Safe
         default mirrors the owner profile (see all, collapse noise) so
         new roles get something reasonable until their defaults are
         tuned. UserRole became `string` to support custom roles, so
         this default is also what keeps the function exhaustive for
         TypeScript. */
      return {
        mineOnly: false,
        hint: "Custom role · all entities",
      };
  }
}

type InboxV2Props = {
  active: string;
  onNavigate?: (id: string, filter?: string) => void;
  createIntent?: number;
  /** Live "Needs filing" count (InboxArea owns the single inbound-file read).
      When present, the pile nav bar ends with a muted counter tile that
      navigates to the filing tray — the tray's entry point since the
      Conversations/Needs-filing tab row was dissolved (2026-07-04). */
  filingCount?: number;
};

/* ─── Bucket labels (5 piles — briefs/inbox-classification-model.md).
   The nav-bar section order lives in NAV_ORDER below. ─── */
const BUCKET_LABELS: Record<ConversationBucket, string> = {
  /* "To answer" — they wrote last, we owe the reply. Renamed from
     "Needs action" → "Your turn" (morning) → "To answer" (evening),
     both 2026-07-06, both Ben: action words beat state words, and
     "Your turn" standing alone (the queue header) didn't explain
     itself — "To answer" says the action outright. */
  needs_action: "To answer",
  /* "Parked" — a thread you snoozed to a date; it returns on that date
     (or earlier if they write). Renamed from "Waiting" 2026-07-06:
     "Waiting" read as "waiting on them" (their court), but this pile is
     a manual park — a thread we owe can sit here too. The stored state
     id is still `snoozed`; only the label flipped, so bucket mechanics
     (collapse, count, auto-wake on snoozeUntil) are unchanged. */
  snoozed: "Parked",
  /* "Caught up" — handled / nothing pending. Renamed from "Done"
     2026-06-04: a contact relationship is never truly "done". LOCKED. */
  caught_up: "Caught up",
  /* "Noise" — legit but low-value senders (stock lists, broadcasts).
     LOCKED (Ben confirmed 2026-07-06, kept over "Skim"). */
  noise: "Noise",
  spam: "Spam",
};
/* One-line plain-English caption under each tile — so a pile explains
   itself at a glance (Ben 2026-07-06: "don't get the filters"). The
   caption disambiguates the label: "their move" tells you Caught up =
   ball in their court; "mass mail" tells you Noise isn't spam; "files
   to sort" tells you the filing door holds documents, not chats. */
const BUCKET_CAPTIONS: Record<ConversationBucket, string> = {
  needs_action: "reply owed",
  snoozed: "till a date",
  caught_up: "their move",
  noise: "mass mail",
  spam: "fake senders",
};
const BUCKET_COLORS: Record<ConversationBucket, string> = {
  needs_action: "text-gray-900",
  snoozed: "text-blue-700",
  caught_up: "text-emerald-700",
  noise: "text-gray-400",
  /* Spam went MUTED when its tile became permanent (2026-06-10, Ben's pick
     from the live preview): hundreds of junk threads must not shout red from
     the nav all day — red stays reserved for real alarms. */
  spam: "text-gray-400",
};
/* ─── Pile nav bar (2026-06-07) ───
   The list column leads with a colour-coded nav bar — one section per
   pile — instead of the old stacked accordion. Section order: your live
   work first, the done pile parked mid-right, and Spam dead last. Snoozed
   (Waiting) only appears when it has items, so the usual visible run is
   Needs action · Noise · Caught up · Spam. */
const NAV_ORDER: ConversationBucket[] = [
  "needs_action",
  "snoozed",
  "noise",
  "caught_up",
  "spam",
];
/* Module-level so every WindowedRows below gets the SAME function identity.
   Inline, it was a fresh closure on every Inbox render, which re-keyed the
   windowing hook's offsets memo and rebuilt its measure/recompute callbacks
   each time — free work on a surface that re-renders on every realtime tick. */
const rowKeyOf = (c: Conversation) => c.id;
/* Inactive section tint per pile. globals.css redefines the colour-50 scales
   (gray + blue/emerald/red/amber/violet) inside `.dark`, so every tint here
   flips automatically — NO `dark:` variants (a hardcoded dark: overrides the
   systematic flip with an off-token colour). Spam uses red (the canonical
   "critical" colour, which flips); rose is the one scale globals.css does NOT
   redefine, so it's avoided here. */
const BUCKET_TINT: Record<ConversationBucket, string> = {
  needs_action: "bg-gray-100",
  snoozed: "bg-blue-50",
  caught_up: "bg-emerald-50",
  noise: "bg-gray-50",
  spam: "bg-gray-50",
};
/* Pile-tile geometry — shared by the bucket tiles AND the "Needs filing" door
   so a sizing/wrap fix lands on every tile at once (the two-line label wrap
   was already patched once after "NEEDS A…" truncation; never fork these). */
const PILE_TILE_BTN =
  "flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 px-1 h-[58px]";
const PILE_TILE_COUNT = "text-[14px] font-semibold tabular-nums leading-none";
const PILE_TILE_LABEL =
  "text-[8px] font-bold uppercase tracking-wide whitespace-normal text-center leading-[9px] max-w-full";
/* The plain-English caption line — smaller, lower-case, muted vs the label. */
const PILE_TILE_CAP =
  "text-[7px] font-medium normal-case tracking-normal whitespace-normal text-center leading-[8px] max-w-full";
/* Saturated fill for the active section. */
const BUCKET_SOLID: Record<ConversationBucket, string> = {
  needs_action: "bg-gray-700",
  snoozed: "bg-accent",
  caught_up: "bg-emerald-500",
  noise: "bg-gray-500",
  spam: "bg-gray-400",
};

/* ─── Team-inbox overdue clock (brief inbox-overdue-working-calendar.md,
   locked 2026-06-09) — working-calendar + per-person aware ───
   A needs-action thread where the counterparty spoke last and we still haven't
   replied is "slipping" once the RESPONSIBLE PERSON has had enough AVAILABLE
   working time to answer. "Available" = their open hours in their timezone,
   skipping weekends, public holidays and vacations — so a Friday-evening
   message doesn't read overdue on Saturday, and a teammate on a public holiday
   isn't "late." The reply window (working hours; default 8 ≈ one business day)
   is the conversation's entity SLA, adjustable in Settings → Working Calendars.
   The live "Hol-Abs" Apple-calendar absences layer in later as extra closures. */

/* The working calendar the overdue clock measures against for a conversation:
   the responsible person's country calendar when assigned, else the
   conversation's entity working-calendar (the fallback for unowned threads). */
function resolveWorkCalendar(conv: Conversation, users: User[]): WorkCalendar {
  if (conv.assignedToUserId) {
    const owner = users.find((u) => u.id === conv.assignedToUserId);
    if (owner) {
      const cc = getCountryCalendar(owner.homeCountry);
      /* Live Hol-Abs absences for this person: full-day ones ride in as extra
         holidays, partial-day ones as precise closed-intervals. Both freeze the
         clock + trip "needs cover" for just this owner. */
      const abs = getOperatorAbsence(owner.id);
      return {
        timezone: cc.timezone,
        hours: cc.hours,
        holidays: abs.dates.length
          ? [...cc.holidays, ...abs.dates.map((d) => ({ date: d, label: "Absent (Hol-Abs)" }))]
          : cc.holidays,
        closedIntervals: abs.intervals.length ? abs.intervals : undefined,
      };
    }
  }
  const legal = ENTITY_META[conv.primaryEntity]?.acctEntity ?? "br";
  const cal = getWorkingCalendars().find((c) => c.entity === legal);
  if (cal) {
    return { timezone: cal.timezone, hours: cal.hours, holidays: cal.holidays, vacations: cal.vacations };
  }
  const fallback = getCountryCalendar(undefined);
  return { timezone: fallback.timezone, hours: fallback.hours, holidays: fallback.holidays };
}

/* Reply window for a conversation, in working minutes — the entity's SLA
   (Settings → Working Calendars), default 8 working hours ≈ one business day. */
function resolveReplySlaMinutes(conv: Conversation): number {
  const legal = ENTITY_META[conv.primaryEntity]?.acctEntity ?? "br";
  const cal = getWorkingCalendars().find((c) => c.entity === legal);
  return (cal?.replySlaHours ?? DEFAULT_REPLY_SLA_HOURS) * 60;
}

function isStaleAwaitingReply(
  conv: Conversation,
  bucket: ConversationBucket,
  users: User[],
  /* Timestamp the staleness is measured from. Defaults to the last message
     time (worker-maintained on every write); the row view-model passes the
     same clock it shows so the red flag and the time never contradict. */
  sinceTs?: string,
): boolean {
  if (bucket !== "needs_action") return false;
  /* "Customer spoke last" — the worker's ball-in-court read (`owes`) is the
     maintained source: it flips on every inbound/outbound. The old gate
     compared lastInboundAt/lastOutboundAt, which the worker stamps ONCE at
     thread creation (outbound = epoch), so EVERY worker row read "customer
     waiting" forever — the header flagged 434 of 489 threads overdue. The
     timestamp compare stays as the fallback for local/demo threads. */
  if (conv.owes) {
    if (conv.owes !== "us") return false;
  } else if (!(conv.lastInboundAt > conv.lastOutboundAt)) {
    return false;
  }
  const measuredFrom =
    sinceTs ??
    (conv as { lastMessageAt?: string }).lastMessageAt ??
    conv.lastInboundAt;
  if (!measuredFrom) return false;
  /* Channel-aware from here: a live website chat runs on a five-minute
     wall-clock (the visitor is on the page NOW), every other channel keeps the
     entity's working-hours budget exactly as before. See replyStaleness.ts. */
  return isReplyOverdue({
    primaryChannel: conv.primaryChannel,
    measuredFromMs: new Date(measuredFrom).getTime(),
    nowMs: Date.now(),
    calendar: resolveWorkCalendar(conv, users),
    slaMinutes: resolveReplySlaMinutes(conv),
  });
}

/* Needs an owner / needs cover = in needs_action AND one of:
   • slipping on the reply SLA, OR
   • the owner's calendar is away today (weekend / holiday / vacation) while a
     reply is pending — someone has to COVER so the customer doesn't wait on one
     person's day off. Drives the ⚠ "needs owner" chip + count and the per-row
     red pill. ("Unassigned" alone was dropped 2026-07-02 — see the NOTE.) */
function needsOwner(conv: Conversation, bucket: ConversationBucket, users: User[]): boolean {
  if (bucket !== "needs_action") return false;
  /* Slipping the reply SLA — assigned or not, someone must act NOW. */
  if (isStaleAwaitingReply(conv, bucket, users)) return true;
  /* Customer waiting while the responsible calendar is away today → needs
     COVER. Gated on the maintained ball-in-court read (see
     isStaleAwaitingReply for why the raw timestamp compare lies). */
  const customerWaiting = conv.owes
    ? conv.owes === "us"
    : conv.lastInboundAt > conv.lastOutboundAt;
  if (customerWaiting && isAwayToday(Date.now(), resolveWorkCalendar(conv, users))) {
    return true;
  }
  /* NOTE: "unassigned" alone no longer trips the flag. With assignment barely
     used yet, bare-unassigned made the ⚠ count ≈ the whole pile (434 of 489
     on dev) — a signal that flags everything flags nothing. The chip now
     means: slipping SLA, or uncovered while the owner is away. */
  return false;
}

/* ─── Entity filter options ───
   Pulled from the shared ENTITY_META config (tokens.ts). All six chips
   (All · BR · OJ · AA · AJ · HD · GD) render inline in the top-nav,
   matching the Inquiries kanban toolbar.

   2026-05-15: brand chips (AA / AJ / HD) restored inline to match
   Inquiries — brand tags are first-class per the Entity Map in
   CLAUDE.md (locked 2026-05-14), not channels-under-OJ. Per-brand
   bucket counts may be 0 today until Conversation.primaryEntity is
   widened to allow brand values; that's the honest empty state and
   it's already in scope for the inbox-threading rework.

   Earlier history (kept for the explorations record):
   - 2026-04-20: split into "roots" (All + legal entities BR/OJ/GD)
     inline.
   - 2026-04-22: sub-brand chips removed under the then-current model
     of AA/AJ/HD as channels-under-OJ. That model was superseded by
     the brand-tag-first-class lock on 2026-05-14. */
/* "All" dropped 2026-06-08 (inbox-search-toolbar brief): the inbox is now
   always single-entity, so the operator picks exactly one of BR/OJ/GD/AA/AJ/HD.
   This matches the row redesign (no per-row entity marker because the list is
   single-entity-filtered). The default + persistence live in the component. */
const ENTITIES_INLINE = entityFilterOptions("inbox").filter((o) => o.id !== "all");

/* Date-range picker presets — last N days, plus a free Custom range. Default
   is "all" (All time → no date narrowing beyond the repo's 2-year cutoff). */
type DatePreset = "all" | "7" | "30" | "90" | "custom";
type DateRangeValue = { preset: DatePreset; from?: string; to?: string };
/* Channel MEDIUM filter (single-select). null = "All". */


/* ─── Relative time ─── */
function relTime(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 60000; // minutes
  if (diff < 1) return "now";
  if (diff < 60) return `${Math.floor(diff)}m`;
  if (diff < 1440) return `${Math.floor(diff / 60)}h`;
  const days = Math.floor(diff / 1440);
  if (days < 7) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`; // weeks up to ~8w
  const months = Math.round(days / 30.44);
  if (months < 12) return `${months}mo`; // 2mo … 11mo
  // A year or more: "2y" or "2y 2m" (years + remaining whole months).
  let years = Math.floor(days / 365.25);
  let remMonths = Math.round((days - years * 365.25) / 30.44);
  if (remMonths >= 12) {
    years += 1;
    remMonths = 0;
  }
  return remMonths > 0 ? `${years}y ${remMonths}m` : `${years}y`;
}

/* Dev-tools flag gates dev-only affordances like the storefront order
   simulator (`+ Order ▾`) so they don't show up in production demos for
   Laurent / Dima. Set `NEXT_PUBLIC_SPRKS_DEV_TOOLS=1` in `.env.local` to
   re-enable. Default off. When a runtime Settings → Developer pane
   lands this can flip to a store-backed flag. */
const DEV_TOOLS_ENABLED = process.env.NEXT_PUBLIC_SPRKS_DEV_TOOLS === "1";

/* After a conversation deep-link that names a specific message (e.g. "Open in
   Inbox" from a movement card → land on the source mail), scroll to + briefly
   flash that message. SingleStreamChat renders each message with an anchor
   id="msg-<id>"; the thread loads async after the conversation is selected, so
   retry for a few seconds until the anchor mounts. Pure DOM — the flash uses an
   inline ring so it never depends on a Tailwind class surviving purge. */
function scrollToMessageWhenReady(
  messageId: string,
  onSettled?: () => void,
): () => void {
  let tries = 0;
  let timer = 0;
  let cancelled = false;
  const tick = () => {
    if (cancelled) return;
    const el = document.getElementById(`msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      const prevShadow = el.style.boxShadow;
      const prevRadius = el.style.borderRadius;
      el.style.boxShadow = "0 0 0 2px #3b82f6";
      el.style.borderRadius = "6px";
      window.setTimeout(() => {
        el.style.boxShadow = prevShadow;
        el.style.borderRadius = prevRadius;
      }, 2200);
      onSettled?.(); // landed — release the bottom-scroll suppression
      return;
    }
    /* Budget covers TWO sequential fetches on a cold cross-section jump
       (conversation, then its messages) on the shared dev DB, which can take
       well past the old ~4s — the jump then silently gave up right before
       the anchor mounted. Back off to 250ms ticks after the first 2s so the
       longer window stays cheap. */
    if (tries++ < 60) {
      timer = window.setTimeout(tick, tries < 20 ? 100 : 250); // ~12s total
    } else {
      onSettled?.(); // gave up — never leave auto-scroll suppressed forever
    }
  };
  timer = window.setTimeout(tick, 300); // let the conversation switch + first paint settle
  /* Cancel handle: switching conversations mid-jump (or arming a newer jump)
     calls this so the old poll stops instead of running its full ~12s and later
     firing onSettled against a thread the operator already left. A cancelled
     poll never calls onSettled — whoever cancels owns clearing pendingScrollMsgId. */
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}

/* Queue "To answer" recency bucket for one conversation. "stale" = untouched
   for over a week; unknown age counts as "today" so a real to-do is never
   hidden. Shared by the grouped render AND the keyboard-nav visible-id list, so
   collapsing the Stale shelf can never leave j/k/x acting on a row the operator
   can't see (review find 2026-07-06). */
function queueRecency(
  conv: Conversation,
  now: number,
  startOfDayMs: number,
): "today" | "week" | "stale" {
  const t = new Date(
    (conv as { lastMessageAt?: string }).lastMessageAt ?? conv.lastInboundAt ?? "",
  ).getTime();
  if (Number.isNaN(t) || t >= startOfDayMs) return "today";
  if (now - t <= 7 * 86_400_000) return "week";
  return "stale";
}

/* Auto-link matcher runs ONCE PER ENTITY SCOPE per session, not per inbox mount.
   The cold autolink fans out a per-entity matcher RPC (~13 calls, several
   seconds) — a storm the rig caught firing again on every re-mount. A single
   session-wide boolean over-corrected: switching brand/entity after the first
   mount is a DIFFERENT set of conversations, and it never got auto-linked at all
   (only the manual "Match now" would do it). Stamping per scope keeps the
   anti-storm guard while letting each scope run once. The manual force path
   (ReconcilePanel "Match now" → autolinkCertain(scope,{force:true})) is
   untouched, and the per-mount COUNT still runs so the badge stays fresh. */
const autolinkKickedScopes = new Set<string>();

export function InboxV2({ createIntent, onNavigate, filingCount }: InboxV2Props) {
  /* Top-nav portal target — Movements / Jobs pattern. All screen-level
     controls (title · search · entity chips · Filters dropdown) render
     into the header's left slot so the list pane body only holds rows.
     2026-04-19 header-consolidation brief. */
  const headerLeftEl = useContext(HeaderLeftSlotContext);

  /* Reconcile — first-run nudge to bulk-match imported history to the phonebook.
     unlinkedCount drives the banner; opening the panel is the bulk-match surface.
     The count + panel are scoped to the operator's entities (resolved below). */
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [triageOpen, setTriageOpen] = useState(false);
  const [unlinkedCount, setUnlinkedCount] = useState(0);
  /* Calm "finishing import" strip (reconcile move #3): baseline = the biggest
     pile seen (the countdown's 100%, persisted); dismissedAt = the baseline the
     operator last hid at, so the strip stays gone until NEW items grow the pile.
     Both reset when the pile hits zero → a fresh import starts a fresh countdown. */
  const [reconcileBaseline, setReconcileBaseline] = useState(0);
  const [reconcileDismissedAt, setReconcileDismissedAt] = useState(0);
  /* Guards the reset-at-zero below: on first mount unlinkedCount is the default
     0 BEFORE countUnlinked() resolves, and clearing the persisted dismissal then
     would resurrect a strip the operator already hid. Only touch persisted state
     once the real count has actually loaded. */
  const [reconcileCountLoaded, setReconcileCountLoaded] = useState(false);
  useEffect(() => {
    try {
      setReconcileBaseline(Number(localStorage.getItem("sprks.reconcile.baseline") ?? 0) || 0);
      setReconcileDismissedAt(Number(localStorage.getItem("sprks.reconcile.dismissedAt") ?? 0) || 0);
    } catch {
      /* localStorage blocked (private mode) — strip just behaves as never-dismissed. */
    }
  }, []);
  useEffect(() => {
    if (!reconcileCountLoaded) return;
    if (unlinkedCount <= 0) {
      setReconcileBaseline(0);
      setReconcileDismissedAt(0);
      try {
        localStorage.removeItem("sprks.reconcile.baseline");
        localStorage.removeItem("sprks.reconcile.dismissedAt");
      } catch {
        /* ignore */
      }
      return;
    }
    setReconcileBaseline((b) => {
      const next = Math.max(b, unlinkedCount);
      if (next !== b) {
        try {
          localStorage.setItem("sprks.reconcile.baseline", String(next));
        } catch {
          /* ignore */
        }
      }
      return next;
    });
  }, [unlinkedCount, reconcileCountLoaded]);
  const dismissReconcileStrip = useCallback(() => {
    setReconcileDismissedAt(reconcileBaseline);
    try {
      localStorage.setItem("sprks.reconcile.dismissedAt", String(reconcileBaseline));
    } catch {
      /* ignore */
    }
  }, [reconcileBaseline]);
  /* Relocated Watch panel (§3a) — the outbound (failed/dead send) recovery
     queue, opened from beside the sending surface. */
  const [outboundOpen, setOutboundOpen] = useState(false);

  const store = useDeskStore();
  const msgs = useMessages();
  /* Inbox + its thread panels read conversations, documents (PF/doc chips) and
     inquiries (the deal behind a thread, CopilotRail, filing suggestions). */
  useDeskDomains(["conversations", "documents", "inquiries"]);
  /* Live Hol-Abs absence sync — refreshes the per-person absence cache the
     overdue clock reads; the returned sync timestamp re-derives row state. */
  const holAbsSync = useHolAbsSync(store.users);
  /* Server-side inbox list — one page at a time from the DB, with search +
     filters + bucket counts. Replaces the old client-side slice over a
     fully-drained store.conversations (which made the counts promise rows
     that were never loaded — the empty/dead rows). */
  const inbox = useInboxList();
  const {
    rows: pageRows,
    totals: bucketTotals,
    page,
    loading: listLoading,
    hasLoaded: listHasLoaded,
    error: listError,
    retry: retryList,
    offline: listOffline,
    fromCache: listFromCache,
    hasMore,
    loadMore,
    setSearch: setServerSearch,
    setFilters: setServerFilters,
  } = inbox;

  /* Resolve current user + role-aware defaults. When the user switches
     (via the role switcher in the filter bar), `defaults` recomputes and
     the effect below resets mine/collapsed flags so the new role's
     defaults apply immediately. */
  const currentUser = store.users.find((u) => u.id === store.currentUserId);
  const defaults = useMemo(
    () => roleDefaults(currentUser?.role ?? "owner"),
    [currentUser?.role],
  );

  /* Reconcile is scoped to the operator's entities — never surface or link
     conversations outside their reach (conversations table has no entity RLS,
     so the scope is enforced here + passed into the matcher). */
  const reconcileEntities = useMemo<string[]>(() => {
    const scope = (currentUser?.entityScope ?? ["br", "oj", "gd"]) as string[];
    /* Expand legal scope to the brand tags booking at each (aa/aj/hd/au book at
       oj, sd at br) so brand-tagged unlinked conversations show in Reconcile,
       mirroring the inbox list scope. 2026-06-18 (AU brand). */
    const brands = (Object.keys(ENTITY_META) as AllEntityId[]).filter((id) =>
      scope.includes(ENTITY_META[id].acctEntity),
    );
    return Array.from(new Set([...scope, ...brands]));
  }, [currentUser?.entityScope]);
  useEffect(() => {
    if (reconcileOpen) return;
    let alive = true;
    // Auto-link the certain matches (throttled + coalesced in the repo), THEN count
    // what's left. Sequential on purpose: two independent counts could resolve out of
    // order and leave the badge on a stale pre-autolink number (Codex re-review).
    // DEFERRED off the mount critical path (2026-07-10 mount-storm audit): a cold
    // autolink run fans out a per-entity matcher RPC — ~13 calls, ~5s+ — that was
    // blocking first paint. It's background work and the badge it feeds is not
    // first-render critical, so kick it off once the browser is idle.
    const kickoff = () => {
      if (!alive) return;
      /* Autolink ONCE per entity scope per session (stamp claimed optimistically
         so a failure doesn't re-storm; the manual "Match now" path still forces).
         A later mount on the SAME scope skips straight to the count so the badge
         stays live; a switch to another scope gets its own single run. */
      const scopeKey = [...reconcileEntities].sort().join("|");
      const doAutolink = !autolinkKickedScopes.has(scopeKey);
      autolinkKickedScopes.add(scopeKey);
      const autolink = doAutolink
        ? autolinkCertain(reconcileEntities).catch(() => ({ linked: 0 }))
        : Promise.resolve({ linked: 0 });
      void autolink
        .then(() => countUnlinked(reconcileEntities))
        .then((n) => {
          if (alive) {
            setUnlinkedCount(n);
            setReconcileCountLoaded(true);
          }
        })
        .catch(() => {});
    };
    const supportsIdle =
      typeof window !== "undefined" && "requestIdleCallback" in window;
    const handle = supportsIdle
      ? window.requestIdleCallback(kickoff, { timeout: 4000 })
      : window.setTimeout(kickoff, 1500);
    return () => {
      alive = false;
      if (supportsIdle) window.cancelIdleCallback(handle as number);
      else window.clearTimeout(handle as number);
    };
  }, [reconcileOpen, reconcileEntities]);

  /* Filter persistence — read once from localStorage on mount, write
     on every change. Operator's bucket/entity/channel choices survive
     navigation + browser refresh. Per-browser only (localStorage); fine
     for daily use. */
  const FILTERS_KEY = "sprks.inbox.filters.v1";
  const persistedFilters = (() => {
    if (typeof window === "undefined") return {} as Record<string, unknown>;
    try {
      const raw = window.localStorage.getItem(FILTERS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      return {} as Record<string, unknown>;
    }
  })();
  /* Single-entity inbox (2026-06-08): "All" is gone, so the inbox always
     shows exactly one entity. Default = the operator's last-used entity
     (persisted); on first run (or a legacy stored "all") fall back to their
     primary — the first entity in their scope. entityScope holds legal
     entities (br/oj/gd), a subset of AllEntityId, so it's a valid pill. */
  const primaryEntity = (currentUser?.entityScope[0] as AllEntityId | undefined) ?? "br";
  const [entityFilter, setEntityFilter] = useState<AllEntityId>(() => {
    const stored = persistedFilters.entityFilter as string | undefined;
    /* Accept any real entity/brand id (membership in ENTITY_META) rather than a
       hardcoded list that silently drops new brands — e.g. the storefront-website
       leaves ojs/aas — on reload. Sentinels like "all" aren't in ENTITY_META, so
       they still fall back to the operator's primary entity. */
    return stored && stored in ENTITY_META
      ? (stored as AllEntityId)
      : primaryEntity;
  });
  /* Access clamp: drop a persisted entity this operator can no longer see to
     their first allowed one, so the inbox never sits on a hidden empty scope.
     [] (unresolved operator) is left alone — the inbox's own row gate handles it. */
  useEffect(() => {
    const allowed = store.inboxAllowedEntities;
    if (!allowed || allowed.length === 0) return;
    const safe = clampEntityFilter(entityFilter, allowed, allowed[0] as AllEntityId);
    if (safe !== entityFilter) setEntityFilter(safe);
  }, [store.inboxAllowedEntities, entityFilter]);
  /* Channel filter — multi-select, canonical list read from the
     Cockpit `channels.ts` store. Replaces the previous `subBrandFilter`
     (AA/AJ/HD one-of-three) with a full Entity→Channel hierarchy
     mirroring Cockpit's Breakdown lens. Single source of truth for
     the list lives in `useChannels()` so adding a channel in Cockpit
     settings automatically appears in the Inbox filter. Empty set =
     no channel narrowing. Locked 2026-04-22, brief §11. */
  /* The per-account channel multi-select + the Inbox/+Spam scope switch are
     GONE (2026-06-10 header simplification): per-account source filtering
     lives on the Contact card's Sources section, and spam is a permanent
     last pile tile — one home each. Their persisted keys are simply ignored
     on load from here on. */
  /* Channel MEDIUM filter (single-select): All · WhatsApp · Mail · Chat.
     Moved from the bar into the Filters panel (2026-06-10); when active it
     surfaces as a one-click clear chip on the bar.
     Narrows the server query + counts via data->>primaryChannel. Persisted. */
  /* Connected-channel filter (2026-06-23) — the specific channels picked in the
     Filters panel (a WhatsApp number or an email mailbox). Multi-select; stored
     as integration_connections ids, matched server-side against credential_id.
     Replaces the old single-select channel-medium chips. Persisted. */
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>(() => {
    const v = persistedFilters.selectedChannelIds;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  });
  const allConnections = useAllConnections();
  const connectionsHydrated = useConnectionsHydrated();
  const channelOptions = useMemo<ChannelFilterOption[]>(
    () => buildChannelOptions({ connections: allConnections, entityFilter }),
    [allConnections, entityFilter],
  );
  /* Keep the selection consistent with the visible options: when the entity
     filter narrows away a picked channel, drop it so the bar chip count can't
     outlive the list. Guarded on a loaded connection set so a persisted
     selection isn't wiped before useAllConnections hydrates. */
  useEffect(() => {
    if (allConnections.length === 0) return;
    /* Prune selections whose channel no longer EXISTS (a removed mailbox or
       line would silently keep filtering with no row left to untick). Voice
       lines are valid selections again — they returned to the Channel list as
       real tickable filters (2026-07-02). The old `kind !== "voice"` exclusion
       here was the hidden-rows change's other half; left behind after the
       merge it wiped a persisted phone-line pick on every boot (ship gate
       2026-07-03). */
    const valid = new Set(channelOptions.filter((o) => o.selectable).map((o) => o.id));
    setSelectedChannelIds((prev) =>
      prev.some((id) => !valid.has(id)) ? prev.filter((id) => valid.has(id)) : prev,
    );
  }, [channelOptions, allConnections.length]);
  const toggleChannel = useCallback((id: string) => {
    setSelectedChannelIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }, []);
  /* Date-range filter (presets + custom). Drives both the search results AND
     the pile-tab counts (shared server path). Default All time. Persisted. */
  const [dateRange, setDateRange] = useState<DateRangeValue>(() => {
    const r = persistedFilters.dateRange as Partial<DateRangeValue> | undefined;
    const presets: DatePreset[] = ["all", "7", "30", "90", "custom"];
    if (r && r.preset && presets.includes(r.preset)) {
      return { preset: r.preset, from: r.from, to: r.to };
    }
    return { preset: "all" };
  });
  const [mineOnly, setMineOnly] = useState(
    typeof persistedFilters.mineOnly === "boolean" ? (persistedFilters.mineOnly as boolean) : defaults.mineOnly,
  );
  /* List-pane search (2026-04-19 inbox-refinement #4). Matches contact
     name, company, and conversation id. Case-insensitive. Applied in
     filteredConversations before bucket grouping so empty-query buckets
     collapse naturally. */
  const [searchQuery, setSearchQuery] = useState("");
  /* v3 copilot brief §2 decision 8 — Starred filter chip. Same `mineOnly`
     parity: the chip is a scope toggle, not a filter bucket, so it
     short-circuits all entity filters when active (seller wants to see
     their pinned threads across all brands at once). */
  const [starredOnly, setStarredOnly] = useState(
    typeof persistedFilters.starredOnly === "boolean" ? (persistedFilters.starredOnly as boolean) : false,
  );
  /* Team-inbox v1 — safety net. When on, narrows to needs-action threads
     slipping the reply SLA or uncovered while their owner is away (see
     needsOwner). Scope toggle like Starred/Mine. brief team-inbox.md */
  const [needsOwnerOnly, setNeedsOwnerOnly] = useState(
    typeof persistedFilters.needsOwnerOnly === "boolean" ? (persistedFilters.needsOwnerOnly as boolean) : false,
  );
  /* Per-teammate owner filter (2026-06-08; moved into the top-bar owner
     control 2026-07-02) — narrow to threads assigned to ONE teammate. null =
     anyone. It's the "Teammate ▾" segment beside All / ⚠ / Me; picking one is
     mutually exclusive with those toggles. */
  const [assigneeFilter, setAssigneeFilter] = useState<string | null>(
    typeof persistedFilters.assigneeFilter === "string" ? (persistedFilters.assigneeFilter as string) : null,
  );
  /* Owner-invariant home: any top-bar owner pick (Me / Needs owner) clears the
     per-teammate filter so the owner controls never stack into an empty
     intersection. (The segments themselves don't repeat this clear — this
     effect owns it, and also covers a persisted mineOnly restoring on mount.) */
  useEffect(() => {
    if (mineOnly || needsOwnerOnly) setAssigneeFilter(null);
  }, [mineOnly, needsOwnerOnly]);
  /* An entity switch or a roster change can ORPHAN the per-teammate filter —
     the picked teammate may not work the new entity, or may have been
     DEACTIVATED in Settings → Team. An orphaned pick would keep narrowing the
     list while the Teammate segment no longer shows it (the roster excludes
     inactive users) — an invisible filter — so clear it the moment the owner
     stops being offerable. */
  useEffect(() => {
    if (!assigneeFilter) return;
    const legal = ENTITY_META[entityFilter].acctEntity;
    const owner = store.users.find((u) => u.id === assigneeFilter);
    if (!owner || !owner.active || !(owner.entityScope ?? []).includes(legal))
      setAssigneeFilter(null);
  }, [entityFilter, assigneeFilter, store.users]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  /* A cross-section deep-link may ask to land on a SPECIFIC message. Two pieces
     cooperate: `pendingAroundMsgRef` tells the lazy message-load effect below to
     fetch a window CENTERED on that message (so its `#msg-<id>` anchor exists
     even in a long thread); `pendingScrollMsgId` is handed to the thread so it
     suppresses its auto-scroll-to-bottom until the jump lands — otherwise the
     bottom-scroll (fires on every message-length change) fights the jump and
     yanks the operator away from the target. Cleared by scrollToMessageWhenReady
     via onSettled (landed or gave up). */
  const [pendingScrollMsgId, setPendingScrollMsgId] = useState<string | null>(null);
  const pendingAroundMsgRef = useRef<string | null>(null);
  /* Mirror of selectedConvId, readable synchronously inside the stable
     openConversation callback — lets an open-in-chat deep-link detect that its
     target thread is ALREADY the selected one (where setSelectedConvId is a
     no-op, so the around-load effect below would never re-run) and load the
     around-window imperatively instead. Synced every render, like storeRef. */
  const selectedConvIdRef = useRef<string | null>(null);
  selectedConvIdRef.current = selectedConvId;
  /* Cancel handle for the in-flight scroll-to-message poll, so switching
     conversations (or arming a newer jump) can stop the old ~12s poll instead of
     letting it later clear the wrong thread's bottom-scroll suppression. */
  const scrollPollCancelRef = useRef<null | (() => void)>(null);
  /* Phone (<md) = ONE pane at a time, so auto-selecting a conversation hides
     the whole LIST — the desktop restore-selection effect below must not run
     there, or the Inbox boots straight into a thread, every pile tap opens a
     thread instead of the pile, and streaming page appends keep re-hijacking
     the back bar (review find, 2026-07-03). Lazy init so the very first
     rows-loaded pass already knows it's on a phone; SSR-safe (never rendered,
     only read in effects). */
  const [isPhone, setIsPhone] = useState<boolean>(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  /* Per-tab selection memory (briefs/inbox-list-feel.md ask 2). Each pile
     remembers the last conversation opened while it was the active tab, so
     switching tabs — and reloading — restores that pile's selection instead
     of snapping back to its first row. Persisted per-browser, mirroring the
     filters key above. */
  const SELECTION_KEY = "sprks.inbox.selection.v1";
  const [selectionByBucket, setSelectionByBucket] = useState<
    Partial<Record<ConversationBucket, string>>
  >(() => {
    if (typeof window === "undefined") return {};
    try {
      const raw = window.localStorage.getItem(SELECTION_KEY);
      return raw
        ? (JSON.parse(raw) as Partial<Record<ConversationBucket, string>>)
        : {};
    } catch {
      return {};
    }
  });
  /* The pile whose selection has already been resolved this visit. Guards the
     restore effect below from (a) clobbering an explicit open — openConversation
     claims the tab here — and (b) re-restoring on every background page load. */
  const lastResolvedTabRef = useRef<ConversationBucket | null>(null);
  /* Stable star toggle for the memo'd rows. A ref holds the latest store so
     the callback identity stays constant across renders — otherwise a fresh
     handler each render would defeat React.memo and re-render every row on
     select. Pairs with the row view-models below. */
  const storeRef = useRef(store);
  storeRef.current = store;
  const handleToggleStar = useCallback(
    (id: string) => storeRef.current.toggleConversationStar(id),
    [],
  );
  /* Open a conversation: show it in the panel, switch to its pile when needed,
     and remember it as that pile's selection. EVERY selection path — row click,
     keyboard nav, cross-surface navigation, new / simulated conversations —
     funnels through here so the per-tab memory and the open panel never drift.
     Stable identity (refs + stable setters) so it never re-renders the memo'd
     rows on its own. */
  const openConversation = useCallback((id: string, aroundMessageId?: string) => {
    /* Resolve a conversation UUID to its canonical store id (CV-…) before
       selecting. AI-triage inquiries persist the conversation's raw UUID in
       inboxThreadId, but the inbox keys threads by their legacy CV- id, so a
       Reply deep-link carrying the UUID selected nothing and the thread never
       opened. Mirrors the id-or-uuid match DeskStore uses elsewhere. (2026-06-24) */
    const cid = resolveConversationRef(id, storeRef.current.conversations);
    const bucket = storeRef.current.getConversationBucket(cid);
    lastResolvedTabRef.current = bucket;
    setActiveTab(bucket);
    setSelectionByBucket((prev) =>
      prev[bucket] === cid ? prev : { ...prev, [bucket]: cid },
    );
    /* Open-in-chat to a SPECIFIC message. If that thread is already the selected
       one, setSelectedConvId is a no-op and the around-load effect won't re-run,
       so the window around the target would never load and the jump would stall
       (~12s poll, then give up). Load it imperatively here and leave
       pendingAroundMsgRef clear so a stale target can't misdirect the next open.
       Otherwise hand the target to the selectedConvId-keyed effect, which
       consumes + clears the ref once the newly-selected thread mounts. */
    if (aroundMessageId) {
      if (selectedConvIdRef.current === cid) {
        void storeRef.current.loadConversationMessages(cid, { aroundMessageId });
      } else {
        pendingAroundMsgRef.current = aroundMessageId;
      }
    }
    setSelectedConvId(cid);
  }, []);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  /* Whether the ACTIVE pile still has rows to load — read by the long-lived
     IntersectionObserver callback (which can't close over render state). Synced
     each render below, once bucketedConversations is computed. */
  const activeBucketHasMoreRef = useRef(false);

  /* Cross-surface navigation — JobDrawer fires `{ kind: "inquiry", id }`
     (canonical) or the legacy `{ kind: "lead", id }` alias, which
     Chrome routes here for captured-stage ids. We resolve the id to
     its linked conversation id (via the lead store — captured seeds
     still live there during the rename migration) and auto-select that
     thread so the Inbox opens on the right message. Without this
     handler, pending just sits in Chrome's state and the user lands on
     a generic Inbox view. */
  const navCtx = useContext(NavigationContext);
  const { pushUndo } = useUndo();

  /* ── What the live band left behind (briefs/live-attention-band.md B6) ─────
     A caller nobody reached and a website visitor who gave up both stop being
     "live" the moment they hang up, and the attention has to land somewhere or
     the whole layer is just a light that goes out. It lands HERE: an unresolved
     missed call puts a red "call back" line with a tick-off circle on its
     thread, and an unanswered chat leaves an honest stamp of how long the
     visitor waited. This replaced the red missed-call FILTER chip, which had no
     seen state, no way to finish one, and a count that only knew the loaded
     slice. */
  const live = useLiveEvents();
  const liveCallbacks = live.callbacks;
  const liveChatDecay = live.chatDecay;
  const resolveLiveCallback = live.resolveCallback;
  const unresolveLiveCallback = live.unresolveCallback;
  const leadsStore = useLeads();
  /* Deep-link async-load coordination. A conversation deep-link to a thread
     that isn't loaded yet fetches it before selecting. Two refs — NOT a
     per-run `cancelled` flag — decide whether a late resolve may still apply:
       • mountedRef is true while mounted, flips false on unmount (re-set true on
         remount, so it survives a StrictMode mount→unmount→remount).
       • deepLinkSeqRef advances on every NEW navigation target (any kind), so a
         newer link supersedes a slow earlier conversation resolve — but NEVER on
         the pending-clear re-run.
     clearPending() below mutates navCtx (a dependency of the effect), which
     re-runs the effect and fires any cleanup. A cleanup-based `cancelled` flag
     therefore aborted EVERY in-flight deep-link the moment pending cleared, so a
     link to an older / not-yet-loaded thread silently did nothing. (2026-06-25) */
  const mountedRef = useRef(true);
  const deepLinkSeqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => {
    const k = navCtx.pending?.kind;
    /* Pending cleared (or none): do nothing, and crucially DON'T advance the
       supersede token. clearPending() below re-runs this effect with k empty;
       bumping here would abort the fetch we just started (the original bug). */
    if (!k) return;
    /* A new navigation target — of ANY kind — supersedes an in-flight deep-link
       fetch (newest-wins). Bumped here, never on the clear re-run above. */
    const seq = ++deepLinkSeqRef.current;
    /* Direct conversation deep-link (e.g. a team-note mention notification
       from the bell) — open the thread straight away. */
    if (k === "conversation") {
      const ref = navCtx.pending!.id as string;
      /* Optional source-message to land on (movement card "Open in Inbox").
         Fire-and-retry: it waits for the thread to render its #msg-<id> anchor,
         so it's safe to call before the (possibly async) conversation load. */
      const scrollMsgId = (navCtx.pending as { messageId?: string }).messageId;
      navCtx.clearPending();
      if (scrollMsgId) {
        /* The around-window (so the #msg-<id> anchor exists even far back in a
           long thread) is loaded via openConversation below — which also covers
           the case where the target thread is ALREADY the open one. Cancel any
           poll from an earlier in-flight jump first, so the old poll can't later
           clear THIS jump's suppression. */
        scrollPollCancelRef.current?.();
        setPendingScrollMsgId(scrollMsgId); // suppress bottom-scroll until landed
        scrollPollCancelRef.current = scrollToMessageWhenReady(scrollMsgId, () => {
          scrollPollCancelRef.current = null;
          setPendingScrollMsgId(null);
        });
      }
      /* The ref may be the conversation's raw uuid (AI-triage inquiries store
         that in inboxThreadId) OR its legacy CV- id, and the target thread may
         be OLDER than the inbox pages loaded so far. If it isn't already in the
         store, fetch + hydrate it first — otherwise ConversationPanel can't
         resolve it and shows "No conversation selected". openConversation maps a
         raw uuid to the canonical store id. (2026-06-24) */
      const loaded = storeRef.current.conversations.some(
        (c) => c.id === ref || c.uuid === ref,
      );
      if (loaded) {
        openConversation(ref, scrollMsgId);
        return;
      }
      void (async () => {
        try {
          const conv = await fetchConversationByRef(ref);
          /* Apply only if still mounted AND not superseded by a newer deep-link.
             Deliberately NOT keyed to effect cleanup — clearPending re-runs this
             effect, so a cleanup flag would abort the fetch we just started
             (see the refs above the effect). */
          if (!mountedRef.current || deepLinkSeqRef.current !== seq) return;
          if (conv) {
            storeRef.current.hydrateConversations([conv as unknown as Conversation]);
          }
          openConversation(conv?.id ?? ref, scrollMsgId);
        } catch (e) {
          if (!mountedRef.current || deepLinkSeqRef.current !== seq) return;
          console.warn("[InboxV2] deep-link conversation load failed", ref, e);
          openConversation(ref, scrollMsgId);
        }
      })();
      return;
    }
    if (k !== "inquiry" && k !== "lead") return;
    const lead = leadsStore.getLead(navCtx.pending!.id as LeadId);
    if (lead?.linkedConversationId) {
      openConversation(lead.linkedConversationId);
    }
    navCtx.clearPending();
  }, [navCtx, leadsStore, openConversation]);
  /* (bucketCollapsed is gone — the stacked accordion it served was replaced
     by the pile-tab row 2026-06-07; the persisted record was dead weight.) */
  /* Which pile the nav bar is showing. Persisted like the other filters
     so the operator's last pile survives navigation + refresh. */
  const [activeTab, setActiveTab] = useState<ConversationBucket>(() => {
    const stored = persistedFilters.activeTab;
    return stored === "needs_action" ||
      stored === "snoozed" ||
      stored === "caught_up" ||
      stored === "noise" ||
      stored === "spam"
      ? (stored as ConversationBucket)
      : "needs_action";
  });

  /* Inbox layout is Queue-only (Ben 2026-07-06): the old Piles↔Queue toggle
     was removed and the calm grouped list is the single view. The former
     `layoutMode` state is gone entirely — the piles-only branches were deleted
     (a const pinned to "queue" narrows in TS and broke the piles comparisons). */
  /* Queue mode: old never-answered threads collapse into a "Stale" shelf so
     they stop inflating the To-answer count. Closed by default. */
  const [staleOpen, setStaleOpen] = useState(false);

  /* Persist filter changes to localStorage. Debounce isn't needed —
     these toggle at human speed. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        FILTERS_KEY,
        JSON.stringify({
          entityFilter,
          selectedChannelIds,
          dateRange,
          mineOnly,
          starredOnly,
          needsOwnerOnly,
          assigneeFilter,
          activeTab,
        }),
      );
    } catch {
      /* quota / private mode */
    }
  }, [entityFilter, selectedChannelIds, dateRange, mineOnly, starredOnly, needsOwnerOnly, assigneeFilter, activeTab]);
  /* Persist per-tab selection memory (separate key so it survives even when
     filters are cleared). */
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(SELECTION_KEY, JSON.stringify(selectionByBucket));
    } catch {
      /* quota / private mode */
    }
  }, [selectionByBucket]);
  /* Walk-in dialog open state (phase 6). Kept local to the Inbox — no
     URL/global coupling because a walk-in is always scoped to the
     currently-logged-in seller. */
  const [walkInOpen, setWalkInOpen] = useState(false);
  /* Storefront demo menu open state (phase 7). Dev-only affordance that
     lets QA fire `ingestStorefrontOrder` for the three seed orders
     (HD Shopify, OJ configurator, OJ auction close) from the Inbox
     header. Phase B replaces this with a real webhook endpoint — the
     menu stays as a force-send admin tool for staging replay. */
  const [storefrontMenuOpen, setStorefrontMenuOpen] = useState(false);
  /* Keyboard-shortcut focus handle — wires `/` in the list pane to the
     top-nav search input. useRef + imperative focus because the input
     is rendered via portal and plumbing another prop would cross the
     portal boundary unnecessarily. 2026-04-19 next-inbox #2. */
  const searchInputRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const f = useFormat();

  /* ─── "Assign all chats on my own WhatsApp line to me" ────────────────────
     A one-tap bulk-assign (review-gated, never silent — suggest-first lock).
     ALL ownership resolution is server-side (the count + assign RPCs resolve
     "lines I personally own" from the live connection ownership, in either
     id-space, and act across every matching row — the list is paginated). The
     nudge stays HIDDEN until ≥1 unassigned chat on my line is waiting; today
     credential_id is unstamped, so it shows nothing and lights up on its own
     once the worker stamps the line. Re-counts when the signed-in operator
     changes AND whenever the inbox totals shift (a new thread arrives, a teammate
     assigns one, realtime updates) so the nudge can't go stale while open. */
  const [myLineCount, setMyLineCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const recount = () =>
      countMyLineUnassigned()
        .then((n) => {
          if (alive) setMyLineCount(n);
        })
        .catch(() => {
          if (alive) setMyLineCount(0);
        });
    recount();
    /* The worker stamping credential_id onto existing rows refreshes the list
       WITHOUT changing the total, so the total dep alone can miss it — also
       recount when the tab regains focus (the realistic "stamped while I was
       away" path). Continuous-focus-during-stamp still resolves on the next
       total change. */
    const onFocus = () => recount();
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [store.currentUserId, inbox.totals.total]);
  const assignMyLineToMe = useCallback(() => {
    if (myLineCount === 0) return;
    confirmDialog({
      title: `Assign ${f.number(myLineCount)} chat${myLineCount === 1 ? "" : "s"} on your line to you?`,
      body: "These are unassigned conversations that arrived on your own WhatsApp line. Threads already assigned to someone are left untouched.",
      confirmLabel: "Assign to me",
      onConfirm: async () => {
        try {
          const n = await assignMyLineUnassignedToMe();
          setMyLineCount(0);
          inbox.retry();
          toast.show(
            `${f.number(n)} chat${n === 1 ? "" : "s"} assigned to you.`,
            n > 0 ? "success" : "warn",
          );
        } catch (e) {
          toast.show(`Couldn't assign — ${e instanceof Error ? e.message : "failed"}.`, "warn");
        }
      },
    });
  }, [myLineCount, inbox, toast, f]);

  const handleSimulateOrder = async (order: StorefrontOrder) => {
    try {
      const result = await store.ingestStorefrontOrder(order);
      setStorefrontMenuOpen(false);
      openConversation(result.conversation.id);
      toast.show(
        `${order.brand} ${order.source} order ${order.externalId} ingested · Deal ${result.deal.id}`,
        "success",
      );
    } catch {
      toast.show("Couldn't ingest the order — check your connection and try again", "warn");
    }
  };

  /* Reset filter state when the user role changes — otherwise switching
     roles for QA would leave the previous role's toggles in place. The
     new sub-tag chip filter, search query, storefront dev menu, and
     multi-select selection also reset so the incoming role walks into
     a clean view (2026-04-19 inbox-refinement). */
  const roleResetArmed = useRef(false);
  useEffect(() => {
    /* Skip the FIRST run — on mount the useState initializers have just
       restored the operator's persisted filters, and resetting here made
       the stored pile/flag keys write-only (every visit snapped back to
       Needs action with flags cleared; the permanent Spam tile could never
       be a standing place across visits). The reset belongs to a real ROLE
       CHANGE only (the QA role switcher), which re-fires this effect. */
    if (!roleResetArmed.current) {
      roleResetArmed.current = true;
      return;
    }
    setMineOnly(defaults.mineOnly);
    setActiveTab("needs_action");
    setStarredOnly(false);
    setNeedsOwnerOnly(false);
    setSearchQuery("");
    setStorefrontMenuOpen(false);
    setSelectedConvId(null);
    /* Re-resolve the active pile's selection for the incoming role's data. */
    lastResolvedTabRef.current = null;
  }, [defaults]);

  /* Push the UI's filter state down to the server-side inbox query. The hook
     owns the fetch + resets to page 0 on any change; these effects just feed
     it the inputs. Entity / channel / starred / mine hit the DB query;
     needs-owner + sub-tag stay client-side refinements over the page. */
  /* Resolve the date-range picker into ISO bounds for the server query.
     Presets set a floor (since); a custom range can set both ends. "All time"
     leaves both open (only the repo's 2-year cutoff applies). */
  const { since, until } = useMemo<{ since?: string; until?: string }>(() => {
    if (dateRange.preset === "all") return {};
    if (dateRange.preset === "custom") {
      return {
        since: dateRange.from ? new Date(`${dateRange.from}T00:00:00`).toISOString() : undefined,
        until: dateRange.to ? new Date(`${dateRange.to}T23:59:59.999`).toISOString() : undefined,
      };
    }
    const days = Number(dateRange.preset);
    const floor = new Date();
    floor.setDate(floor.getDate() - days);
    return { since: floor.toISOString() };
  }, [dateRange]);
  useEffect(() => {
    /* "Website chat" is a channel-KIND sentinel, not a connection id — peel it
       off so it filters by channel (primaryChannels) while the real line ids
       still match on credential_id. The two OR-combine server-side. */
    const credentialIds = selectedChannelIds.filter((id) => id !== LIVECHAT_CHANNEL_FILTER_ID);
    const wantsLivechat = selectedChannelIds.includes(LIVECHAT_CHANNEL_FILTER_ID);
    setServerFilters({
      /* Single-entity always — there is no "all" any more. */
      entity: entityFilter,
      credentialIds: credentialIds.length ? credentialIds : undefined,
      primaryChannels: wantsLivechat ? ["livechat"] : undefined,
      since,
      until,
      starred: starredOnly || undefined,
      mineUserId: mineOnly ? store.currentUserId : undefined,
    });
  }, [entityFilter, selectedChannelIds, since, until, starredOnly, mineOnly, store.currentUserId, setServerFilters]);
  useEffect(() => {
    setServerSearch(searchQuery);
  }, [searchQuery, setServerSearch]);

  /* Reset the scroll to the top only when the list resets to its first page
     (a filter / search / scope change). During infinite scroll the page index
     climbs as the user scrolls — we must NOT yank them back to the top then. */
  useEffect(() => {
    if (page === 0) listScrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [page]);

  /* Soft scroll — watch a sentinel and pull the next page WELL before the end
     (~1400px ≈ 1.5 screens early) so the batch lands in the background before
     the operator reaches it — no visible "loading". The big margin self-limits
     to ~one page ahead: each appended page pushes the sentinel out of range
     until the operator scrolls closer again. `loadMore` no-ops while a fetch is
     in flight or nothing remains; its identity flips then, re-running this
     effect so prefetch chains naturally. */
  useEffect(() => {
    const root = listScrollRef.current;
    const target = loadMoreSentinelRef.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(
      (entries) => {
        /* Only chase the next page when the pile the operator is VIEWING is
           itself incomplete (ref, so the long-lived observer reads the current
           value). Gating on the global hasMore let a small active pile drain
           the whole inbox — the giant Noise/Spam piles keep hasMore true. */
        if (entries.some((e) => e.isIntersecting) && activeBucketHasMoreRef.current) loadMore();
      },
      { root, rootMargin: "1400px 0px" },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [loadMore]);

  /* Top-right `+ Walk-in` button wiring. Chrome increments `createIntent`
     every time the header's `+ New` button is clicked; we compare against
     the last-seen value so the modal only opens on new clicks, not on
     initial render or unrelated re-renders. Deals.tsx uses the same
     ref pattern. */
  const prevCreateIntent = useRef(createIntent ?? 0);
  useEffect(() => {
    if (createIntent !== undefined && createIntent > prevCreateIntent.current) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- parent-driven trigger (createIntent counter from Chrome header)
      setWalkInOpen(true);
    }
    prevCreateIntent.current = createIntent ?? 0;
  }, [createIntent]);

  /* The current server page refined by the CLIENT-side scope rules only:
     archived/merged exclusion, the user's entity scope, the line gate. Entity /
     channel / starred / mine / search are all applied server-side by
     useInboxList (see the sync effects above), so they are NOT re-applied
     here. Owner narrows (needs-owner / teammate) apply in the SECOND memo
     below — this scope list is what the toolbar counts read, so a facet's own
     narrowing never corrupts its (or a sibling facet's) displayed count. */
  const scopedConversations = useMemo(() => {
    const me = store.users.find((u) => u.id === store.currentUserId);
    return pageRows.filter((c) => {
      /* Archived rows STAY in the list — they bucket to Caught up (bucketOfRow
         maps archived beside closed), same as a closed thread. The old
         `state === "archived"` exclusion here read the STALE server page row,
         so an archive didn't even hide the row this session — and hiding them
         entirely left no surface at all to ever find an archived thread. */
      /* A thread folded into another (Combine) normally drops out — it lives in
         the host. BUT keep it VISIBLE when a genuine reply lands AFTER the fold
         (lastInboundAt > mergedAt) and it still needs an answer: nothing rolls a
         folded thread's new inbound onto its host, so dropping it unconditionally
         made a customer's reply vanish from the list AND every count until someone
         reopened the host by hand. The mergedAt baseline is what stops a thread
         that merely already needed action WHEN it was folded (its inbound predates
         the fold) from resurfacing — so no double-count. Legacy folds (no mergedAt)
         stay hidden (dead husks). It re-folds once answered (owes flips to "them"). */
      if (c.mergedIntoId) {
        const foldedAt = c.mergedAt;
        /* Freshness reads lastMessageAt — the column the worker bumps on every new
           message. lastInboundAt is stamped ONCE at thread creation and never
           advanced (verified in sprks-worker inboundWriter), so the old
           `lastInboundAt > mergedAt` could never become true and a reply into a
           folded thread stayed invisible. Fall back to lastInboundAt only for
           seed/legacy rows that pre-date the column (mirrors the sort + row logic
           elsewhere in this file). */
        const lastActivity = (c as { lastMessageAt?: string }).lastMessageAt ?? c.lastInboundAt ?? "";
        const freshReplyAfterFold = !!foldedAt && lastActivity > foldedAt;
        /* Gate on the RAW ball-in-court (owes === "us"), NOT the 5-pile bucket.
           getConversationBucket withholds owes on a human-confirmed row (a promoted
           lead) to honour the manual move, so a confirmed row ALWAYS reads
           needs_action — an answered husk would then never re-fold and would linger
           in Needs-action inflating the count. Reading owes directly means the
           worker's post-answer flip to "them" re-folds it (confirmed rows included),
           and an operator's own OUTBOUND (owes → "them", never "us") can't resurface
           a husk. owes is worker-set, so a genuine new inbound resurfaces once
           triaged (owes → "us") — consistent with how every inbox pile is placed. */
        const owesUs = (c as { owes?: "us" | "them" }).owes === "us";
        if (!(freshReplyAfterFold && owesUs)) return false;
      }
      /* Entity scope from the current user — primaryEntity can be a brand tag
         (aa/aj/hd), so map back to the legal entity that books for it. */
      if (me) {
        /* Optional-chain so a bare `.acctEntity` on an unexpected primaryEntity
           (a value not in ENTITY_META) can't throw and crash the whole list.
           FAIL CLOSED, not open: an UNKNOWN entity HIDES the row rather than
           defaulting to "br" — a "br" fallback would LEAK an unknown-entity
           thread to every diamond-scoped operator (this is an authorization
           filter, so absence of a known entity must deny, never grant). */
        const legalEntity = ENTITY_META[c.primaryEntity]?.acctEntity;
        if (!legalEntity || !me.entityScope.includes(legalEntity)) return false;
      }
      /* Per-LINE scope — hide a WhatsApp thread whose line the operator isn't
         granted. Mirrors the server gate (operator_can_see_line + applyInboxFilters):
         ONLY WhatsApp threads are line-gated — a call carries its own conn-voice-<ext>
         line (0176), an email its mailbox, and an unstamped/legacy null-line thread
         passes; all are governed by entity scope, never the WhatsApp grant. An
         undefined set = no narrowing (admins). Belt-and-suspenders behind the server
         filter — stops a cache/realtime row leaking, and keeps bucket rows honest. */
      if (lineGateHidesConversation(store.inboxAllowedLineIds, c, allConnections)) return false;
      return true;
    });
  }, [pageRows, store, allConnections]);

  /* Is a live website chat sitting in needs-action right now? It decides how
     often the wall clock below ticks. Read off the raw scope (NOT the filtered
     rows) so it can never depend on the tick it drives. */
  const liveChatWaiting = useMemo(
    () =>
      scopedConversations.some(
        (c) =>
          isLivechatThread(c.primaryChannel) &&
          store.getConversationBucket(c.id) === "needs_action",
      ),
    [scopedConversations, store],
  );

  /* Coarse wall clock feeding every time-derived read below — the row VMs, the
     needs-owner narrow, and (by re-render) the inline overdue counts.

     The cadence adapts because the two SLAs live on different scales. Email is
     measured in working HOURS, where a minute of lag is invisible. A live chat
     is overdue after FIVE minutes, and a 60s tick can evaluate up to 59s late
     against that — a fifth of the whole budget. So: 15s while a website visitor
     is actually waiting, 60s otherwise. Still exactly ONE timer for the whole
     inbox; per-row timers were never on the table.

     Deliberately a COUNTER, not a minute bucket: at 15s the minute bucket only
     moves on one tick in four, so the faster cadence would set a value that
     usually didn't change and invalidate nothing. */
  const [nowTick, setNowTick] = useState(0);
  const tickMs = liveChatWaiting ? 15_000 : 60_000;
  useEffect(() => {
    /* Keyed on the CADENCE, so a chat arriving mid-minute re-arms the timer
       immediately instead of waiting out the slow interval already in flight. */
    const id = setInterval(() => setNowTick((n) => n + 1), tickMs);
    return () => clearInterval(id);
  }, [tickMs]);

  /* The LIST rows: scope + the owner narrows (needs-owner safety net and the
     per-teammate pick from the bar's owner control). */
  const filteredConversations = useMemo(() => {
    if (!needsOwnerOnly && !assigneeFilter) return scopedConversations;
    return scopedConversations.filter((c) => {
      if (needsOwnerOnly && !needsOwner(c, store.getConversationBucket(c.id), store.users))
        return false;
      /* "Teammate" — narrow to threads assigned to the chosen teammate. */
      if (assigneeFilter && c.assignedToUserId !== assigneeFilter) return false;
      return true;
    });
  }, [
    scopedConversations,
    needsOwnerOnly,
    assigneeFilter,
    store,
    /* needsOwner() reads the WALL CLOCK. Without a time input this memo held its
       result until something else invalidated it, so a livechat thread crossing
       the 5-minute line never ENTERED the needs-owner narrow — the filter that
       exists to catch exactly that. The header's overdue count is computed
       inline and moved on its own, so the two silently disagreed. */
    nowTick,
  ]);

  /* Group by bucket (5 piles — briefs/inbox-classification-model.md) */
  const bucketedConversations = useMemo(() => {
    const groups: Record<ConversationBucket, Conversation[]> = {
      needs_action: [],
      snoozed: [],
      caught_up: [],
      noise: [],
      spam: [],
    };
    for (const c of filteredConversations) {
      const bucket = store.getConversationBucket(c.id);
      groups[bucket].push(c);
    }
    /* Sort each bucket by actual sent date. lastMessageAt is the Supabase column
       set by the worker to the real email sentAt; fall back to lastInboundAt for
       seed/legacy rows that pre-date the column. */
    for (const k of Object.keys(groups) as ConversationBucket[]) {
      groups[k].sort((a, b) => {
        const aT = (a as any).lastMessageAt ?? a.lastInboundAt ?? "";
        const bT = (b as any).lastMessageAt ?? b.lastInboundAt ?? "";
        return bT.localeCompare(aT);
      });
    }
    return groups;
  }, [filteredConversations, store]);

  /* ─── Row view-models (briefs/inbox-list-feel.md ask 1) ───
     One RowVM per loaded conversation, precomputed here at the LIST level,
     keyed on the underlying data (the rows + the store) — crucially NOT on
     selectedConvId. Selecting a conversation never touches these inputs, so
     this map keeps its identity and each memo'd row gets back the SAME `vm`
     reference → React.memo skips it. Only the two rows whose isSelected flips
     re-render. That's the click-latency fix: the heavy contact / message /
     deal lookups now run once per data change instead of once per row on
     every render of the pile. */
  /* Bound number/money formatters for the active Regional-format pick. The
     toolbar counts (scope switch + results) route through f.number so they
     group digits the operator's way (1,234 / 1.234 / 1 234) and honour any
     custom separator mix — never the raw browser default. (Declared above, just
     after the toast hook, so the my-line bulk-assign handler can format too.) */
  /* Date labels in the row VM follow the operator's Regional-format pick (the
     same picker that drives money/number formatting) — not the browser locale
     or a hardcoded en-GB. intlTagFor maps the locale config to a BCP-47 tag for
     Intl/toLocale*. */
  const localeTag = intlTagFor(f.locale);
  /* Known-resolved avatar map (company logos + WhatsApp/confirmed people photos)
     — read once so a row with a real image renders it flash-free. */
  const avatarMap = useResolvedAvatars();
  /* Per-conversation VM cache. A row's VM is a pure function of its own inputs
     (the conv, its bucket, its cached message slice, contacts/users, locale,
     avatars). Before this, ANY message anywhere OR any desk dispatch rebuilt
     EVERY row's VM — and each build re-scanned the whole global message array
     (O(n²)). Now getConversationMessages returns a STABLE per-conversation slice
     (messagesStore cache), so a row rebuilds only when one of ITS inputs changed;
     the rest are handed back their prior VM reference and React.memo skips them.
     A single "change wave" (one thread gains a message) touches one row, not all. */
  const rowVMCacheRef = useRef<Map<string, { refs: unknown[]; vm: RowVM }>>(
    new Map(),
  );
  /* The wall clock the rowVM cache validates against lives further up (it also
     drives the needs-owner narrow, which must see the same instant). The cache
     validates on message/contact/bucket refs, but a row's `overdue` flag +
     relative "Xm ago" label are WALL-CLOCK derived (isStaleAwaitingReply /
     relTime). Without a time input, a quiet awaiting-reply thread whose refs
     never change would keep a cached VM with `overdue` frozen false past its
     SLA — while the header's freshOverdueCount (recomputed inline) flips it
     true, so the row and the header silently disagree. (Codex + Claude
     ship-review, 2026-07-24; cadence made SLA-aware 2026-08-02.) */
  const rowVMs = useMemo(() => {
    const map = new Map<string, RowVM>();
    const cache = rowVMCacheRef.current;
    const seen = new Set<string>();
    for (const conv of filteredConversations) {
      const bucket = store.getConversationBucket(conv.id);
      const liveConv = store.getConversation(conv.id);
      /* Stable identity from the messagesStore cache — changes only when THIS
         conversation's own messages change. */
      const convMsgs = msgs.getConversationMessages(conv.id);
      const prev = cache.get(conv.id);
      if (
        prev &&
        prev.refs[0] === conv &&
        prev.refs[1] === liveConv &&
        prev.refs[2] === bucket &&
        prev.refs[3] === convMsgs &&
        prev.refs[4] === store.contacts &&
        prev.refs[5] === store.users &&
        prev.refs[6] === localeTag &&
        prev.refs[7] === avatarMap &&
        prev.refs[8] === nowTick
      ) {
        map.set(conv.id, prev.vm);
        seen.add(conv.id);
        continue;
      }
      const vm = buildConversationRowVM(
        conv,
        bucket,
        store,
        msgs.getConversationMessages,
        localeTag,
        avatarMap,
      );
      cache.set(conv.id, {
        refs: [
          conv,
          liveConv,
          bucket,
          convMsgs,
          store.contacts,
          store.users,
          localeTag,
          avatarMap,
          nowTick,
        ],
        vm,
      });
      map.set(conv.id, vm);
      seen.add(conv.id);
    }
    /* Drop cache entries for conversations no longer in the filtered set. */
    for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k);
    return map;
    /* store.conversations is an explicit dep so an optimistic star flip (which
       replaces the conversations array but not pageRows) re-validates the VMs and
       the row's live `starred` overlay repaints. Selection state isn't in the
       store, so selecting a row still skips this recompute.
       msgs.conversationMessages: the row preview/unread/gist read messages, and
       messages no longer live in `store` (they moved to messagesStore), so this
       is now what refreshes a row when its thread gains a message (Codex P2). */
  }, [filteredConversations, store, localeTag, holAbsSync, store.conversations, avatarMap, msgs.conversationMessages, nowTick]);

  /* Every number the loaded threads can be reached on, keyed by its trailing
     significant digits, pointing at the thread's DB uuid.

     A CALL event is written the instant the phone rings — before anybody knows
     which thread it belongs to, and often before the thread exists — so its
     conversation_id is null and the call must find its thread by the number it
     came from. Same trailing-digit rule the caller card matches on, so the two
     can never disagree about who called. An unlinked thread carries the caller's
     number itself; a linked one carries it on the contact. */
  const convIdByNumber = useMemo(() => {
    const map = new Map<string, string>();
    const TAIL = 8;
    const put = (raw: string | null | undefined, uuid: string) => {
      const d = phoneDigits(raw);
      if (d.length < TAIL) return;
      const key = d.slice(-TAIL);
      /* First writer wins — the newest missed call should not be re-pointed at
         a different thread by an older duplicate of the same number. */
      if (!map.has(key)) map.set(key, uuid);
    };
    for (const c of filteredConversations) {
      const uuid = c.uuid;
      if (!uuid) continue;
      put(c.unlinkedSender?.handle, uuid);
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const contact = resolveConversationContact(store.contacts, c) as any;
      if (contact) for (const n of contactNumbers(contact)) put(n, uuid);
    }
    return map;
  }, [filteredConversations, store.contacts]);

  /* One line per thread, newest event wins. Keyed by the DB uuid because that is
     what live_events holds — NOT the legacy CV- id the desk store uses. */
  const decayByConvUuid = useMemo(
    () =>
      indexDecayByConversation([...liveCallbacks, ...liveChatDecay], (num) => {
        const d = phoneDigits(num);
        return d.length >= 8 ? convIdByNumber.get(d.slice(-8)) ?? null : null;
      }),
    [liveCallbacks, liveChatDecay, convIdByNumber],
  );

  /* Ticked off in THIS session — the row goes quiet the instant the circle is
     clicked, without waiting for the re-read, and comes straight back if the
     operator undoes it. */
  const [tickedBack, setTickedBack] = useState<ReadonlySet<string>>(() => new Set());

  const decayFor = useCallback(
    (conv: Conversation): { line: DecayLine; eventId: string } | null => {
      const uuid = conv.uuid;
      if (!uuid) return null;
      const event = decayByConvUuid.get(uuid);
      if (!event) return null;
      if (tickedBack.has(event.id)) return null;
      const line = decayLineFor(event);
      return line ? { line, eventId: event.id } : null;
    },
    [decayByConvUuid, tickedBack],
  );

  /* Tick a missed call off as called back — and hand the take-back straight
     back (UNDO_STANDARD: green, a plain reverse of a completed write). The undo
     reports its OWN outcome because un-resolving is a server write that can be
     refused, and a blanket "Undone" the operator trusts while nothing reversed
     is exactly the lie the standard exists to stop. */
  const handleCallBackTick = useCallback(
    (eventId: string) => {
      setTickedBack((prev) => new Set(prev).add(eventId));
      void (async () => {
        const ok = await resolveLiveCallback(eventId);
        if (!ok) {
          setTickedBack((prev) => {
            const next = new Set(prev);
            next.delete(eventId);
            return next;
          });
          toast.show("Couldn't tick that call back off — try again.", "error");
          return;
        }
        toast.show("Called back", "success");
        pushUndo({
          id: `live-callback:${eventId}`,
          label: "tick off the call back",
          suppressToast: true,
          undo: () => {
            void (async () => {
              const back = await unresolveLiveCallback(eventId);
              setTickedBack((prev) => {
                const next = new Set(prev);
                next.delete(eventId);
                return next;
              });
              toast.show(
                back ? "Back on the list — still to call back" : "Couldn't put that back.",
                back ? "success" : "error",
              );
            })();
          },
        });
      })();
    },
    [resolveLiveCallback, unresolveLiveCallback, pushUndo, toast],
  );

  /* ONE list banner at a time (briefs/live-attention-band.md D2) — the same
     arbitration the conversation panel already runs for its own banners
     (`bannerSlot`). Three strips could stack in a 282px column and push the
     first row of the actual inbox off the screen, which is how a calm one-time
     import note ends up outranking "you are offline".

     Priority is by how much it invalidates what is BELOW it:
       offline   — the list may be stale; nothing under it can be trusted
       reconcile — a real backlog, but the rows on screen are still true
       line-nudge— an offer, not news
     The pile bar and the filing door are navigation, not banners, and are
     untouched. */
  const listStripSlot = pickListStripSlot({
    offline: listOffline,
    unlinkedCount,
    reconcileVisible: reconcileBaseline > reconcileDismissedAt,
    myLineCount,
  });

  /* The open thread's own residue, worded once here so the panel stays a
     presenter and there is exactly ONE live-events subscription in the inbox. A
     missed call is deliberately NOT repeated in the header: its tick-off lives
     on the list row, and two copies of one job is how a job gets done twice. */
  const selectedDecayNote = useMemo(() => {
    if (!selectedConvId) return null;
    const conv = store.getConversation(selectedConvId);
    const uuid = conv?.uuid;
    if (!uuid) return null;
    const event = decayByConvUuid.get(uuid);
    if (!event || event.kind !== "chat") return null;
    return decayLineFor(event)?.text ?? null;
  }, [selectedConvId, store, decayByConvUuid]);

  /* Nav-bar sections, in NAV_ORDER (Waiting only when it has items). Spam is
     ALWAYS present, dead last — it replaced the old Inbox/+Spam scope switch
     (2026-06-10), so junk has exactly one home: a permanent muted tile.
     A pile shows when it has loaded rows OR a nonzero SERVER total — the
     totals arm keeps deeper piles reachable when the first fetched page is
     all spam (their tiles render, effectiveTab can sit on them, and the
     sentinel streams their rows in), instead of stranding the operator on
     the only-loaded spam tile. */
  const navBuckets = NAV_ORDER.filter(
    (b) =>
      b === "spam" ||
      /* "To answer" is the queue home — always reachable even at zero, so an
         all-caught-up inbox rests on its "all caught up" state instead of
         falling through to Noise/Spam (queue-only, Ben 2026-07-06). */
      b === "needs_action" ||
      bucketedConversations[b].length > 0 ||
      (bucketTotals[b] ?? 0) > 0,
  );
  /* The pile ACTUALLY shown this frame. activeTab can briefly sit on an
     empty pile before the snap effect below runs; the row list, nav
     highlight, keyboard list, and page-loader all read effectiveTab so
     nothing waits on that deferred state update. */
  const effectiveTab: ConversationBucket = navBuckets.includes(activeTab)
    ? activeTab
    : navBuckets[0] ?? activeTab;

  /* Per-row brand chip is only informative when the current scope can hold
     more than ONE brand (e.g. "All SampleJewelryCo" spans OJ + Antwerp Ateliers +
     Ajediam). Under a single-brand scope — SampleTradingCo, SampleRetailCo, or one brand
     tag — every row would repeat the SAME chip, so it's pure noise: hide it.
     Ben flagged the redundant "SampleTradingCo" on every BR row 2026-07-06. */
  const showBrandChips = useMemo(() => {
    const brands = new Set(
      expandEntityFilter(entityFilter)
        .map((id) => ENTITY_META[id]?.brand)
        .filter(Boolean),
    );
    return brands.size > 1;
  }, [entityFilter]);

  /* Emptiness — keyed off the SERVER bucket totals, NOT the loaded rows
     (loaded-row subtraction misread a first page of pure spam as "empty"
     and dropped the load-more sentinel). bucketTotals are the real DB
     counts — the SAME source the per-pile load-more already trusts (see
     activeBucketHasMore below) — so the empty state and the sentinel agree.
     Spam counts toward the total now that its tile is always reachable. */
  const inScopeTotal = bucketTotals.total;
  const inScopeEmpty = inScopeTotal === 0;

  /* Queue-only home: "To answer" is the fixed landing pile. Keep activeTab
     reconciled to the pile actually shown (effectiveTab). When the stored tab's
     pile empties out (0 loaded rows AND 0 server total) it drops out of
     navBuckets and effectiveTab falls back to the To-answer home — write that
     back so a LATER refill of the emptied pile can't snap effectiveTab (and the
     list, highlight, and detail panel) back and yank the operator out of the
     thread they're reading. needs_action is always in navBuckets, so this only
     ever lands on the home, never auto-jumps into Spam. (Replaces the old
     piles-mode auto-snap, which did the same reconciliation in piles mode.) */
  useEffect(() => {
    if (effectiveTab !== activeTab) setActiveTab(effectiveTab);
  }, [effectiveTab, activeTab]);

  /* Only chase more pages when the pile the operator is actually VIEWING is
     incomplete. Bounded by `hasMore` so it still stops at the true end of the
     stream. Synced to the ref the IntersectionObserver callback reads.
     SEARCH MODE shows hits from every pile at once, so it pages on the global
     hasMore instead — a match on page 2 of another pile must still stream in. */
  const activeBucketHasMore = searchQuery.trim()
    ? hasMore
    : hasMore && bucketedConversations[effectiveTab].length < (bucketTotals[effectiveTab] ?? 0);
  activeBucketHasMoreRef.current = activeBucketHasMore;

  /* Lazy-load messages for the selected conversation. Fires whenever the
     selected conversation changes so the detail panel always has real
     message data without a global 500-cap pre-fetch. */
  useEffect(() => {
    if (!selectedConvId) return;
    /* A cross-section deep-link that wants a specific message stashes it here so
       we fetch a window AROUND it (not just the newest N) — consumed once, then
       cleared so an ordinary later open of the same thread loads normally. */
    const around = pendingAroundMsgRef.current;
    pendingAroundMsgRef.current = null;
    /* No around-request rode along with THIS conversation change → any pending
       scroll-to-message jump belongs to the thread we just left. Cancel its poll
       and drop the suppress flag so the newly-opened thread auto-scrolls to
       newest normally, instead of inheriting the old jump's ~12s bottom-scroll
       mute (and opening stuck at the top). The jump that armed this open carries
       `around`, so it is preserved. */
    if (!around) {
      scrollPollCancelRef.current?.();
      scrollPollCancelRef.current = null;
      setPendingScrollMsgId(null);
    }
    void store.loadConversationMessages(
      selectedConvId,
      around ? { aroundMessageId: around } : undefined,
    );
  }, [selectedConvId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Tell the store which thread is on screen, so a live arrival can tell
     "already reading it" from "hasn't seen it". Cleared on deselect AND on
     unmount — leaving the last thread marked open after navigating away would
     silence its chime on a screen that isn't even showing it.
     "On screen" means VISIBLE, not merely selected. The New dialog, the
     reconcile surface and the two panel overlays all cover the conversation
     panel, so a thread behind one of them is not being read — reporting it as
     open there swallowed the one chime the operator actually needed. */
  const conversationPanelCovered =
    walkInOpen || reconcileOpen || outboundOpen || triageOpen;
  useEffect(() => {
    storeRef.current.setOpenConversation(
      conversationPanelCovered ? null : selectedConvId,
    );
    return () => storeRef.current.setOpenConversation(null);
  }, [selectedConvId, conversationPanelCovered]);

  /* Restore the active pile's selection (briefs/inbox-list-feel.md ask 2).
     The first time a pile becomes active with rows loaded — on a tab switch or
     on mount / reload — open its remembered conversation if it's still in the
     loaded rows, otherwise fall back to the pile's first row (and remember it).
     `lastResolvedTabRef` makes this run once per pile visit, so it never
     clobbers a manual selection or a just-opened conversation, and never yanks
     the panel as deeper background pages stream in. Replaces the old
     auto-select-first effect, folding the first-row fallback into it. */
  useEffect(() => {
    /* Phones are list-first: never auto-open a thread (the panes are exclusive
       under md, so an auto-select would hide the list — see isPhone above).
       Selection still happens on explicit row taps; growing the window back
       past md re-enables the desktop restore below. */
    if (isPhone) return;
    /* Restore keys off effectiveTab — the pile actually ON SCREEN — not the
       stored activeTab. When the stored tab has fallen out of navBuckets (e.g.
       Noise emptied by a filter or row moves), the list + highlight render the
       fallback pile, so the detail panel must resolve against THAT same pile or
       the two desync (Codex review). Everything else here — the row list,
       highlight, keyboard nav, page-loader — already reads effectiveTab. */
    if (lastResolvedTabRef.current === effectiveTab) return;
    /* Queue home with the Stale shelf CLOSED unmounts the >1-week rows, so the
       desktop restore must not auto-open one that isn't in the visible list:
       restrict to the same today+week rows the list shows. */
    let rows = bucketedConversations[effectiveTab];
    if (effectiveTab === "needs_action" && !staleOpen) {
      const now = Date.now();
      const sod = new Date();
      sod.setHours(0, 0, 0, 0);
      const startMs = sod.getTime();
      rows = rows.filter((c) => queueRecency(c, now, startMs) !== "stale");
    }
    if (rows.length === 0) return; // wait until this pile has loaded
    const remembered = selectionByBucket[effectiveTab];
    const rememberedLoaded = !!remembered && rows.some((c) => c.id === remembered);
    /* If we remember a conversation but it's deeper than the pages loaded so
       far AND more are still streaming in, WAIT — don't fall back to the first
       row, because persisting that fallback (below) would permanently erase the
       saved place for a conversation low in a long pile. Resolve once it streams
       in, or once the pile is fully loaded and the conversation is genuinely
       gone (moved bucket / deleted). */
    if (remembered && !rememberedLoaded && activeBucketHasMore) {
      /* The remembered conversation is deeper than the pages loaded so far. Show
         the first row meanwhile so the panel isn't blank, but DON'T persist it
         (that would erase the saved place) and DON'T mark the pile resolved — so
         when the remembered conversation streams in (eager-load on the active
         piles, or a scroll on the lazy ones) we upgrade to it. selectedConvId is
         display-only here; the saved selection in selectionByBucket is untouched. */
      setSelectedConvId((cur) =>
        cur && rows.some((c) => c.id === cur) ? cur : rows[0].id,
      );
      return;
    }
    const target = rememberedLoaded ? remembered! : rows[0].id;
    lastResolvedTabRef.current = effectiveTab;
    setSelectedConvId(target);
    if (selectionByBucket[effectiveTab] !== target) {
      setSelectionByBucket((prev) =>
        prev[effectiveTab] === target ? prev : { ...prev, [effectiveTab]: target },
      );
    }
  }, [effectiveTab, bucketedConversations, selectionByBucket, activeBucketHasMore, isPhone, staleOpen]);

  /* Queue "To answer" recency split — computed once so the tile count, the
     grouped list, the keyboard-nav list, and the "all caught up" footer all
     agree on what's FRESH (today + this week) vs a week-old backlog (stale).
     Computed in queue mode regardless of which pile is OPEN — the To-answer
     tile shows the fresh count even while you're viewing Noise or Spam. */
  const queueGroups = useMemo(() => {
    const g = {
      today: [] as Conversation[],
      week: [] as Conversation[],
      stale: [] as Conversation[],
    };
    const now = Date.now();
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const startMs = startOfDay.getTime();
    for (const c of bucketedConversations.needs_action) {
      g[queueRecency(c, now, startMs)].push(c);
    }
    return g;
  }, [bucketedConversations]);
  /* How many threads genuinely need you NOW = today + this week. Stale
     (>1 week) is a separate backlog, so it does NOT inflate the To-answer
     count (Ben 2026-07-06: the number must match the short list you see,
     not the stale pile tucked in the shelf). */
  const queueFreshCount = queueGroups.today.length + queueGroups.week.length;
  /* Overdue among the FRESH To-answer rows only — the toolbar's red chip
     (locked 2026-07-09). Counted over the SAME today+week slice as the
     To-answer tile so the two numbers can never contradict each other on
     one screen (the old ⚠ counted the stale backlog too, which is how
     "⚠ 427" sat beside "83 To answer"). Stale-overdue stays summarized by
     the Stale shelf's own count. */
  /* Computed inline (NOT memoized) on purpose — needsOwner() reads the
     Hol-Abs absence cache, which refreshes outside React state we could
     list as a dependency; the old needsOwnerCount was inline for the same
     reason. The filter is a few hundred rows at most. */
  const freshOverdueCount = [...queueGroups.today, ...queueGroups.week].filter(
    (c) => needsOwner(c, "needs_action", store.users),
  ).length;


  /* W1.6 — the list is interactive once its first page has resolved. Open the
     hydration gate so all deferred mount work (filing tray, missed-call universe,
     the secondary section stores) starts draining, a few at a time, AFTER first
     paint instead of stampeding the API during boot. A short settle keeps the
     deferred flood clearly after the list is interactive (and out of the boot
     window) rather than racing the first render. Idempotent + backstopped in the
     scheduler, so a never-flip / non-inbox landing is covered too. */
  useEffect(() => {
    if (!inbox.hasLoaded) return;
    const id = window.setTimeout(() => beginInboxHydration(), 300);
    return () => window.clearTimeout(id);
  }, [inbox.hasLoaded]);
  /* Cancel deferred hydration when the inbox surface unmounts (operator leaves
     the section): the still-queued mount work is for a surface that's gone, so
     drop it (in-flight tasks finish on their own). Unmount-only (empty deps). */
  useEffect(() => {
    return () => cancelInboxHydration();
  }, []);

  /* Flat, ordered list of conversation ids visible in the left list right now —
     skipping collapsed buckets. Drives j/k/↓/↑ navigation so the selection
     rotates through exactly what the seller sees. Queue To-answer with the
     Stale shelf closed unmounts the stale rows, so they're excluded here too
     (review find 2026-07-06). */
  const visibleRowIds = useMemo(() => {
    /* While SEARCHING the list shows hits across every pile (grouped, spam
       still gated to its own tile) — the ids must walk the same order or
       j/k selection skips what's on screen. Mirrors the search-mode render
       below (2026-07-07: "1 result" used to show while the active pile drew
       an empty list — the hit sat invisible in another pile). */
    if (searchQuery.trim()) {
      return NAV_ORDER.filter(
        (b) => b !== "spam" || effectiveTab === "spam",
      ).flatMap((b) => bucketedConversations[b].map((c) => c.id));
    }
    if (effectiveTab === "needs_action" && !staleOpen) {
      return [...queueGroups.today, ...queueGroups.week].map((c) => c.id);
    }
    return bucketedConversations[effectiveTab].map((c) => c.id);
  }, [bucketedConversations, effectiveTab, staleOpen, queueGroups, searchQuery]);

  /* Pagination is server-side now (useInboxList): `page`, `totalPages`, and
     `nextPage`/`prevPage` come from the hook, and `bucketTotals` are the real
     DB counts (already scoped to the operator's entities + active filters).
     The fetched rows ARE the current page — no client slice. */

  /* ─── Keyboard shortcuts (2026-04-19 next-inbox #2) ───
     Pro-user shortcuts for the Inbox. Only fires when no input /
     textarea / contenteditable has focus, and when no modifier keys
     (⌘/Ctrl/Alt) are pressed so OS shortcuts pass through.

       j / ↓  — next conversation in the visible list
       k / ↑  — previous conversation
       s      — toggle star on the focused conversation
       e      — snooze focused conversation to tomorrow 09:00
       x      — archive (remove from inbox)
       d      — mark done (close)
       /      — focus the top-nav search input
       Esc    — clear search */
  useEffect(() => {
    const tomorrowAt9 = () => {
      const t = new Date();
      t.setDate(t.getDate() + 1);
      t.setHours(9, 0, 0, 0);
      return t.toISOString();
    };
    const handler = (e: KeyboardEvent) => {
      /* Ignore if modifier held — keep OS shortcuts unblocked. */
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      /* Ignore while typing in any editable element. */
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable
        ) {
          /* Exception: "/" focuses the search even from a non-input
             focus, but we already returned early above. Search input
             has its own Escape handler. */
          return;
        }
      }
      /* Ignore when a dialog is open (NewDialog etc.). */
      if (walkInOpen) return;
      /* "/" focus-search — works even if focus is on <body>. */
      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      /* Navigation */
      if (e.key === "j" || e.key === "ArrowDown") {
        if (visibleRowIds.length === 0) return;
        e.preventDefault();
        const idx = selectedConvId ? visibleRowIds.indexOf(selectedConvId) : -1;
        const next = visibleRowIds[Math.min(idx + 1, visibleRowIds.length - 1)];
        openConversation(next);
        return;
      }
      if (e.key === "k" || e.key === "ArrowUp") {
        if (visibleRowIds.length === 0) return;
        e.preventDefault();
        const idx = selectedConvId ? visibleRowIds.indexOf(selectedConvId) : 0;
        const prev = visibleRowIds[Math.max(idx - 1, 0)];
        openConversation(prev);
        return;
      }
      /* Escape — clear search. */
      if (e.key === "Escape") {
        if (searchQuery) {
          e.preventDefault();
          setSearchQuery("");
          return;
        }
      }
      /* Row actions — need a focused conversation that is VISIBLE in the
         pile on screen. The permanent Spam tile made empty piles reachable,
         where the panel can still hold the previous pile's selection —
         star/snooze/archive/done must never act on a thread the operator
         can't see in the list. */
      if (!selectedConvId || !visibleRowIds.includes(selectedConvId)) return;
      if (e.key === "s") {
        e.preventDefault();
        store.toggleConversationStar(selectedConvId);
        return;
      }
      if (e.key === "e") {
        e.preventDefault();
        store.snoozeConversation(selectedConvId, tomorrowAt9());
        toast.show("Moved to Waiting · chase tomorrow 09:00", "success");
        return;
      }
      /* x / d — archive / caught-up. Both go through the store's lifecycle
         helper: a durable write-through (the bare updateConversation was
         local-only, so these moves REVERTED on reload for every worker-created
         row) + the captured pre-move state so Undo restores exactly. */
      if (e.key === "x") {
        e.preventDefault();
        const id = selectedConvId;
        const prev = store.setConversationLifecycle(id, "archived");
        toast.show("Archived — filed under Caught up", "success");
        pushUndo({
          id: `conv-archive:${id}`,
          label: "archive conversation",
          undo: () =>
            store.setConversationLifecycle(
              id,
              (prev?.prevState as "active" | "closed" | "snoozed" | "archived") ?? "active",
              { owes: prev?.prevOwes ?? null, snoozeUntil: prev?.prevSnoozeUntil ?? null },
            ),
        });
        return;
      }
      if (e.key === "d") {
        e.preventDefault();
        const id = selectedConvId;
        const prev = store.setConversationLifecycle(id, "closed");
        toast.show("Caught up", "success");
        pushUndo({
          id: `conv-caughtup:${id}`,
          label: "caught up",
          undo: () =>
            store.setConversationLifecycle(
              id,
              (prev?.prevState as "active" | "closed" | "snoozed" | "archived") ?? "active",
              { owes: prev?.prevOwes ?? null, snoozeUntil: prev?.prevSnoozeUntil ?? null },
            ),
        });
        return;
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [
    selectedConvId,
    searchQuery,
    visibleRowIds,
    walkInOpen,
    store,
    toast,
    pushUndo,
    openConversation,
  ]);

  /* Queue-mode Noise rescue — the AI mis-sorted a real message into Noise.
     One tap promotes it back to a real lead (→ To answer); undo re-demotes.
     Reuses the existing promote/demote category path — NO new persistence
     (Codex spar 2026-07-06 flagged that "Not spam" has no safe inverse, so
     only the Noise rescue, which does, ships here). Stable identity keeps the
     memoised rows from re-rendering when it's passed as a row prop. */
  const rescueFromNoise = useCallback(
    (id: string) => {
      store.promoteConversationCategory(id);
      toast.show("Moved to To answer", "success");
      pushUndo({
        id: `conv-noise-rescue:${id}`,
        label: "rescue from Noise",
        undo: () => store.demoteConversationCategory(id),
      });
    },
    [store, toast, pushUndo],
  );

  /* (The old scope-wide ⚠ needs-owner count died with the four-segment owner
     switch, 2026-07-09 — the toolbar's red chip now shows freshOverdueCount,
     the overdue slice of the SAME fresh rows the To-answer tile counts, so
     the two numbers always reconcile. needsOwner() itself still powers the
     overdue-only narrow + the per-row red pill.) */

  /* Results count (search-only). bucketTotals reflects every active filter
     (entity, channel, date, search) because the server applies them
     identically to the page fetch and the counts — so this derives with no
     extra query and no list-vs-count drift. The idle grand-total readout
     died with the scope switch (2026-06-10): the pile tiles carry the
     numbers; while searching, the total IS the result count. */
  const countsLoaded = listHasLoaded || listFromCache;
  /* One owner for the pile-bar visibility gate — the slim needs-filing door
     below renders exactly when this is false (and files are waiting), so the
     two must never drift apart. Gate rationale on the bar itself. */
  const pileBarVisible = navBuckets.length > 0 && countsLoaded && !inScopeEmpty;
  const searching = searchQuery.trim().length > 0;
  /* Spam matches stay OUT of the search count (they'd dwarf the real hits —
     a supplier name matching 30 junk newsletters must not read "31 results").
     Junk hits stay discoverable on the Spam tile's own re-scoped count. */
  const resultsCount = Math.max(0, bucketTotals.total - bucketTotals.spam);

  /* ─── Top-nav toolbar (inbox-search-toolbar 2026-06-08) ───
     One line, every control 28px (h-7), left → right: entity pills (no All) ·
     search · scope switch · channel filter · date range · search-only results
     count · Filters ▾. Replaces the old "N need reply · M total" readout (the
     scope switch now carries the count). Wrapped in a horizontally-scrollable
     flex so a narrow viewport scrolls the strip instead of crowding the
     header's right-side actions (New / bell / AI / gear). */
  const headerLeftContent = (
    <>
      {/* 0 · Search — leads the bar, right after the back arrow (Ben,
          2026-07-09: "move the search field between the back button and the
          Everyone button"). Outside the side-scrolling group so it can never
          scroll out of reach. */}
      <HeaderSearch
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Search name, company, message…"
        inputRef={searchInputRef}
        width={196}
      />
      <HeaderDivider />
      {/* 1 · Owner lens — ONE person picker ("Everyone ▾" / Me / a teammate).
          Replaces the four-segment All · ⚠N · Me · Teammate switch (locked
          2026-07-09 from the live preview): "who am I looking at" is a scope
          lens, not a nav, so it collapses to a single pill; urgency moved to
          the red overdue chip beside it. Sits OUTSIDE the side-scrolling
          group (like the Filters dropdown) so its menu isn't clipped. */}
      <OwnerLens
        mineOnly={mineOnly}
        onAll={() => {
          setNeedsOwnerOnly(false);
          setMineOnly(false);
          setAssigneeFilter(null);
        }}
        onMine={() => {
          setMineOnly(true);
          setNeedsOwnerOnly(false);
          setAssigneeFilter(null);
        }}
        users={store.users}
        currentUserId={store.currentUserId}
        entityFilter={entityFilter}
        assigneeFilter={assigneeFilter}
        onAssignee={(id) => {
          setAssigneeFilter(id);
          if (id) {
            setMineOnly(false);
            setNeedsOwnerOnly(false);
          }
        }}
      />
      {/* 2 · Overdue chip — the safety signal the old ⚠ segment carried, in
          plain words with an honest count (fresh To-answer rows whose reply
          window slipped or whose owner is away — the SAME slice the To-answer
          tile counts, so the numbers can't contradict). Hidden at zero; one
          tap narrows to overdue-only; tap again (✕ form) clears. Kept visible
          while active even at count 0 so the narrow can always be cleared. */}
      {(freshOverdueCount > 0 || needsOwnerOnly) && (
        <button
          type="button"
          aria-pressed={needsOwnerOnly}
          onClick={() => {
            setNeedsOwnerOnly(!needsOwnerOnly);
            if (!needsOwnerOnly) setMineOnly(false);
          }}
          title={
            needsOwnerOnly
              ? "Showing only overdue threads — click to show everything again"
              : "Overdue — the reply window slipped, or the owner is away while the customer waits. Click to see only these."
          }
          className={`shrink-0 inline-flex items-center gap-1 h-7 px-2 text-[11px] font-bold tabular-nums rounded-md border whitespace-nowrap transition-colors ${
            needsOwnerOnly
              ? "bg-red-600 border-red-600 text-white hover:bg-red-700"
              : "bg-red-50 border-red-200 text-red-700 hover:bg-red-100"
          }`}
        >
          {f.number(freshOverdueCount)} overdue
          {needsOwnerOnly && <span className="text-red-200 font-medium">✕</span>}
        </button>
      )}
      <HeaderDivider />
      {/* The remaining controls live in a horizontally-scrollable group so a
          narrow viewport scrolls them instead of crowding the header's
          right-side actions. Search + owner lens + Filters dropdown + dev menu
          sit OUTSIDE this group so they stay reachable and their popovers
          aren't clipped by the scroll container's overflow (the date popover,
          which is inside, portals to <body>). */}
      <div
        className="flex items-center gap-2 min-w-0 flex-1 overflow-x-auto"
        style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
      >
      {/* 3 · Entity pills — single-select, no "All" (single-entity inbox). */}
      <EntityFilter
        options={ENTITIES_INLINE}
        value={entityFilter}
        onChange={(v) => setEntityFilter(v as AllEntityId)}
        allowedIds={store.inboxAllowedEntities}
      />
      {/* 4 · Results count — ONLY while searching (idle is redundant with the
          pile tiles' counts). */}
      {searching && (
        <span className="text-[11px] text-gray-600 tabular-nums shrink-0 whitespace-nowrap pl-0.5">
          {countsLoaded
            ? `${f.number(resultsCount)} result${resultsCount === 1 ? "" : "s"}`
            : "…"}
        </span>
      )}
      </div>
      <HeaderDivider />

      {/* 4 · Active-filter chips. Channel + date moved INTO the Filters panel
          (2026-06-10) — rare-use narrows don't earn permanent bar space. But a
          hidden-but-active filter must not exist, so while one is set it
          surfaces as a one-click clear chip HERE — outside the side-scrolling
          group, beside the Filters button — so it can never scroll out of
          sight on a narrow window (the scroll group hides its scrollbar). */}
      {selectedChannelIds.length > 0 && (
        <button
          type="button"
          onClick={() => setSelectedChannelIds([])}
          title="Clear the channel filter"
          className="shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-medium rounded-md border border-gray-300 bg-gray-50 text-gray-800 hover:bg-gray-100 whitespace-nowrap"
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
            <path d="M2 4h12M4 8h8M6 12h4" />
          </svg>
          {selectedChannelIds.length} channel{selectedChannelIds.length === 1 ? "" : "s"}
          <span className="text-gray-400">✕</span>
        </button>
      )}
      {dateRange.preset !== "all" && (
        <button
          type="button"
          onClick={() => setDateRange({ preset: "all" })}
          title="Clear the date filter"
          className="shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-medium rounded-md border border-gray-300 bg-gray-50 text-gray-800 hover:bg-gray-100 whitespace-nowrap"
        >
          <span className="[&>svg]:w-3.5 [&>svg]:h-3.5 text-gray-500 flex items-center">{icons.cal}</span>
          {dateRange.preset === "custom"
            ? `${dateRange.from ?? "…"} → ${dateRange.to ?? "…"}`
            : `Last ${dateRange.preset} days`}
          <span className="text-gray-400">✕</span>
        </button>
      )}

      <InboxFiltersDropdown
        starredOnly={starredOnly}
        channelOptions={channelOptions}
        selectedChannelIds={selectedChannelIds}
        channelsLoading={!connectionsHydrated}
        dateRange={dateRange}
        roleHint={defaults.hint}
        currentUserId={store.currentUserId}
        users={store.users}
        onStarredChange={setStarredOnly}
        onToggleChannel={toggleChannel}
        onClearChannels={() => setSelectedChannelIds([])}
        onDateRangeChange={setDateRange}
        onUserChange={store.setCurrentUserId}
      />

      {/* Outbox — the failed/dead-send recovery queue (relocated from Settings ·
          (old admin screen) → Watch §3a). A direct one-click button now (was a ⋯ menu
          holding this single item — pointless overflow for one entry).
          Admin-only: Retry/Discard run under admin RLS on pending_messages, so
          a non-admin would only get silently-failing controls (it was
          admin-only in the old admin Watch tab too). */}
      {currentUser?.canViewOperations && (
        <button
          type="button"
          onClick={() => setOutboundOpen(true)}
          title="Outbox — scheduled sends, anything sending now, and failed messages."
          className="shrink-0 inline-flex items-center justify-center h-7 px-3 text-[11px] font-medium rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 whitespace-nowrap"
        >
          Outbox
        </button>
      )}

      {/* Unknown senders — the triage desk. Unlike the one-time "finishing
          import" strip, clearing strangers is ongoing work, so this entry is
          permanent. Brief: unknown-senders-cycle.md */}
      <button
        type="button"
        onClick={() => setTriageOpen(true)}
        title="Unknown senders — see who the curator thinks they are, then file them. Nothing sends on its own."
        className="shrink-0 inline-flex items-center justify-center h-7 px-3 text-[11px] font-medium rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 whitespace-nowrap"
      >
        Unknown senders
      </button>

      {/* WhatsApp ZIP import moved to Settings → Channels → each
          WA row. It's a once-per-channel onboarding tool, not daily
          Inbox chrome. Per-contact import is still on the Contact card. */}

      {DEV_TOOLS_ENABLED && (
        <div className="relative shrink-0">
          <button
            onClick={() => setStorefrontMenuOpen((p) => !p)}
            className="shrink-0 inline-flex items-center justify-center h-7 px-3 text-[11px] font-medium rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 whitespace-nowrap"
            title="Simulate a storefront webhook (dev aid)"
          >
            + Order ▾
          </button>
          {storefrontMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-10"
                onClick={() => setStorefrontMenuOpen(false)}
              />
              <div className="absolute right-0 top-full mt-1 z-20 w-[280px] bg-white border border-gray-200 rounded-md shadow-lg py-1">
                <div className="px-3 py-1.5 text-[9px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100">
                  Simulate storefront order
                </div>
                {storefrontOrdersData.map((order) => {
                  const money = formatMoney(
                    order.totalValue,
                    order.currency === "EUR" ? "EUR" : "USD",
                    { decimals: 0, locale: readLocaleFromStorage() },
                  );
                  const sourceLbl =
                    order.source === "shopify"
                      ? "Shopify"
                      : order.source === "custom"
                        ? "Configurator"
                        : "Auction close";
                  return (
                    <button
                      key={order.externalId}
                      onClick={() => handleSimulateOrder(order)}
                      className="w-full text-left px-3 py-1.5 hover:bg-gray-50 flex items-start gap-2"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="text-[11px] font-semibold text-gray-800 truncate">
                          {order.brand} · {sourceLbl} · {money}
                        </div>
                        <div className="text-[10px] text-gray-500 truncate">
                          {order.contact.name} · {order.items[0]?.title}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );

  return (
    <div className="relative flex flex-col flex-1 min-h-0 bg-gray-50">
      {/* Yield the top-nav band to the Reconcile panel while it's open — it
          portals ITS OWN header (Back + title + actions) there, so the inbox's
          conversation chips don't leak above the reconcile view. */}
      {headerLeftEl && !reconcileOpen && createPortal(headerLeftContent, headerLeftEl)}
      {/* Brand filtering lives in the header's Brands dropdown (consolidated
          2026-07-06) — the old full-width brand sub-filter strip was a duplicate
          of it and was removed. */}
      <div className="relative flex flex-1 min-h-0">
      {/* ═══ COLUMN 1 — List (~24%) ═══
          Narrower than the v3 default (32% / 320–420px) so the
          conversation pane keeps room for the AI rail on the right.
          Per Ben 2026-05-27 — same screenshot showed the conversation
          column squeezed once the SPRKS AI rail was open. */}
      <div
        className={`border-r border-gray-200 flex-col min-h-0 bg-white w-full md:w-[24%] md:min-w-[280px] md:max-w-[340px] shrink-0 ${
          /* Phone (<md): ONE pane at a time — the two columns side-by-side
             left both as unusable slivers at 390px (2026-07-02 audit). List
             shows when nothing is open; the open thread replaces it and the
             panel's back bar returns here. Desktop unchanged. */
          selectedConvId ? "hidden md:flex" : "flex"
        }`}
      >
        {/* Engine health used to be a banner in this pane. It moved into the
            app chrome on 2026-08-02 (AiHealthStrip) — in a 282px list column it
            collapsed into a four-line slab, and the outage it warns about hits
            every screen, not just this one. */}
        {/* Reconcile strip (move #3) — a CALM one-time "finishing import" bar,
            not a loud CTA: shows the honest worth-filing count, a progress bar
            that fills as you resolve, dismissable (✕), and gone at zero. */}
        {listStripSlot === "reconcile" && (
          <div className="shrink-0 flex items-center gap-2 border-b border-gray-200 bg-gray-50/70 px-3 py-1.5">
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-3.5 h-3.5 text-gray-400 shrink-0"
              aria-hidden="true"
            >
              <rect x="3" y="2" width="10.5" height="12" rx="1.5" />
              <path d="M3 5.5H1.5M3 8H1.5M3 10.5H1.5" />
              <circle cx="8.2" cy="6.4" r="1.5" />
              <path d="M5.9 11c0-1.3 1-2.1 2.3-2.1s2.3.8 2.3 2.1" />
            </svg>
            <button
              type="button"
              onClick={() => setReconcileOpen(true)}
              className="flex-1 min-w-0 text-left group"
              title="Match your imported chats to the phonebook"
            >
              <span className="flex items-center gap-2">
                <span className="text-[11px] text-gray-600 leading-tight truncate">
                  Finishing import —{" "}
                  <span className="font-semibold tabular-nums text-gray-800">
                    {f.number(unlinkedCount)}
                  </span>{" "}
                  to match to your phonebook
                </span>
                <span className="text-[11px] font-medium text-gray-400 group-hover:text-gray-600 shrink-0 ml-auto">
                  Reconcile →
                </span>
              </span>
              <span className="mt-1 block h-1 rounded-full bg-gray-200 overflow-hidden">
                <span
                  className="block h-full rounded-full bg-emerald-500 transition-all duration-500"
                  style={{
                    width: `${
                      reconcileBaseline > 0
                        ? Math.min(
                            100,
                            Math.round(
                              ((reconcileBaseline - unlinkedCount) / reconcileBaseline) * 100,
                            ),
                          )
                        : 0
                    }%`,
                  }}
                />
              </span>
            </button>
            <button
              type="button"
              onClick={dismissReconcileStrip}
              aria-label="Hide until new chats arrive"
              title="Hide until new chats arrive"
              className="shrink-0 text-gray-400 hover:text-gray-600 text-[12px] leading-none px-0.5"
            >
              ✕
            </button>
          </div>
        )}
        {/* "Assign my line to me" nudge — appears only when unassigned chats on
            the operator's own WhatsApp line are waiting. One tap, review-gated.
            Lowest of the three: an offer, not news. */}
        {listStripSlot === "line-nudge" && (
          <button
            type="button"
            onClick={assignMyLineToMe}
            className="flex items-center justify-between gap-2 px-3 py-2 border-b border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-left shrink-0"
          >
            <span className="text-[11px] text-emerald-800 leading-tight">
              <span className="font-semibold tabular-nums">{f.number(myLineCount)}</span>{" "}
              chat{myLineCount === 1 ? "" : "s"} on your line, unassigned
            </span>
            <span className="text-[11px] font-medium text-emerald-700 shrink-0">
              Assign to me →
            </span>
          </button>
        )}
        {/* Offline strip — mirrors navigator.onLine. The list keeps showing
            whatever it last had; we just flag the connection + auto-recover
            (the hook retries the moment you're back online). */}
        {listStripSlot === "offline" && (
          <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-amber-200 bg-amber-50 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
            <span className="text-[11px] font-medium text-amber-800">You're offline — reconnecting…</span>
          </div>
        )}
        {/* Pile nav bar — colour-coded, one section per pile (Spam last).
            Click a section → that pile fills the list below. Replaces the
            old stacked accordion so every pile is reachable without
            collapsing (2026-06-07). */}
        {/* countsLoaded gate: on a cold first load (no cache, totals not in
            yet) navBuckets is just the permanent Spam tile — without the gate
            a brand-new operator's first paint is one highlighted SPAM tile
            over the skeleton. Hold the whole row until real numbers exist. */}
        {/* !inScopeEmpty: an empty scope (e.g. a brand with no channel yet)
            used to render ONE lone "0 SPAM" tile over the connect-a-channel
            empty state — the row carries nothing there, so it hides. */}
        {pileBarVisible && (
          <div className="flex items-stretch gap-px border-b border-gray-200 bg-gray-200 shrink-0">
            {navBuckets.map((bucket) => {
              const sel = effectiveTab === bucket;
              /* Queue mode: the To-answer tile shows the FRESH count (today +
                 this week) so the number matches the grouped list below it —
                 the >1-week backlog carries its own count in the Stale shelf.
                 Piles mode (and every other tile) keeps the full total. */
              const count =
                bucket === "needs_action"
                  ? queueFreshCount
                  : bucketTotals[bucket] ?? bucketedConversations[bucket].length;
              return (
                <button
                  key={bucket}
                  onClick={() => setActiveTab(bucket)}
                  className={`${PILE_TILE_BTN} ${sel ? BUCKET_SOLID[bucket] : BUCKET_TINT[bucket]}`}
                  title={BUCKET_LABELS[bucket]}
                >
                  <span className={`${PILE_TILE_COUNT} ${sel ? "text-white" : BUCKET_COLORS[bucket]}`}>
                    {count}
                  </span>
                  {/* Wrap to two centred lines instead of truncating — narrow
                      tiles were cutting the labels to "NEEDS A…" / "CAUGHT …". */}
                  <span className={`${PILE_TILE_LABEL} ${sel ? "text-white/90" : BUCKET_COLORS[bucket]}`}>
                    {BUCKET_LABELS[bucket]}
                  </span>
                  <span className={`${PILE_TILE_CAP} ${sel ? "text-white/70" : "text-gray-400"}`}>
                    {BUCKET_CAPTIONS[bucket]}
                  </span>
                </button>
              );
            })}
            {/* "Needs filing" door — the filing tray's entry point since the
                Conversations/Needs-filing tab row was dissolved (2026-07-04).
                A work pile beside the other work piles, but a NAVIGATION, not
                a list filter: it swaps to the tray pane (route-backed, so the
                auto-filer deep links keep working). NEVER hidden at zero —
                the Filed-undo + Filtered-out recovery lists live inside the
                tray, and hiding the only door at 0 would strand a mis-filtered
                photo. Muted at rest; the count warms amber when work waits. */}
            {typeof filingCount === "number" && onNavigate && (
              <button
                onClick={() => onNavigate("needs-filing")}
                className={`${PILE_TILE_BTN} bg-gray-50`}
                title="Inbound files waiting to be filed to a client + piece — opens the filing tray"
              >
                <span className={`${PILE_TILE_COUNT} ${filingCount > 0 ? "text-amber-600" : "text-gray-400"}`}>
                  {filingCount}
                </span>
                <span className={`${PILE_TILE_LABEL} text-gray-400`}>
                  Needs filing
                </span>
                <span className={`${PILE_TILE_CAP} text-gray-400`}>
                  files to sort
                </span>
              </button>
            )}
          </div>
        )}
        {/* (The queue-only big header + bottom quiet strip are GONE — Ben
            2026-07-06: nav split top/bottom read wrong. The tile bar above is
            the ONE navigation in both layouts; queue changes only the list.) */}
        {/* The pile bar hides on a cold load / an empty scope — but files can
            still be WAITING (the count is global, the scope filter isn't). A
            slim door keeps the tray reachable exactly then; at zero it stays
            away (nothing pending, and the skeleton/empty state stays clean —
            deep links + the tray's own recovery views cover the 0 case). */}
        {!pileBarVisible && typeof filingCount === "number" && filingCount > 0 && onNavigate && (
          <button
            onClick={() => onNavigate("needs-filing")}
            className="w-full flex items-center gap-2 px-3 h-9 border-b border-gray-200 bg-gray-50 hover:bg-gray-100 text-[11px] text-gray-600 shrink-0"
            title="Inbound files waiting to be filed to a client + piece — opens the filing tray"
          >
            <span className="tabular-nums font-semibold text-amber-600">{filingCount}</span>
            <span>files waiting to be filed</span>
            <span className="ml-auto text-gray-400">Open →</span>
          </button>
        )}
        <div className="flex-1 overflow-y-auto" ref={listScrollRef}>
          {(() => {
            const rows = bucketedConversations[effectiveTab];
            const renderRow = (c: Conversation) => {
              const vm = rowVMs.get(c.id);
              if (!vm) return null;
              return (
                <ConversationListRow
                  key={c.id}
                  vm={vm}
                  isSelected={selectedConvId === c.id}
                  onSelect={openConversation}
                  onToggleStar={handleToggleStar}
                  showBrand={showBrandChips}
                  decay={decayFor(c)}
                  onCallBack={handleCallBackTick}
                  onRescue={
                    effectiveTab === "noise" ? rescueFromNoise : undefined
                  }
                />
              );
            };
            /* SEARCH MODE — matches surface from EVERY pile, grouped under
               quiet pile headers, so a hit can never hide behind the active
               tile ("1 result" with an empty list, 2026-07-07). Spam hits
               stay gated to the Spam tile, matching the results-count rule
               (junk must not drown a supplier-name search). */
            if (searchQuery.trim()) {
              const searchBuckets = NAV_ORDER.filter(
                (b) => b !== "spam" || effectiveTab === "spam",
              );
              const nonEmpty = searchBuckets.filter(
                (b) => bucketedConversations[b].length > 0,
              );
              if (nonEmpty.length === 0) return null; // empty state below covers it
              return (
                <>
                  {nonEmpty.map((b) => (
                    <div key={b}>
                      <div className="px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                        {BUCKET_LABELS[b]}
                      </div>
                      <WindowedRows
                        items={bucketedConversations[b]}
                        keyOf={rowKeyOf}
                        renderItem={renderRow}
                        scrollRef={listScrollRef}
                        className="divide-y divide-gray-100"
                      />

                    </div>
                  ))}
                </>
              );
            }
            /* Piles, and every queue view except the To-answer home, render a
               flat list. The home splits by recency: Today / This week up front,
               and threads untouched for over a week collapse into a Stale shelf
               so they stop inflating the headline (Option A step 2). */
            if (effectiveTab !== "needs_action") {
              return (
                <WindowedRows
                  items={rows}
                  keyOf={rowKeyOf}
                  renderItem={renderRow}
                  scrollRef={listScrollRef}
                  className="divide-y divide-gray-100"
                />
              );
            }
            /* Same split the headline count + keyboard nav use — one source. */
            const { today, week, stale } = queueGroups;
            const hdrCls =
              "px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wide text-gray-400";
            return (
              <>
                {today.length > 0 && (
                  <>
                    <div className={hdrCls}>Today</div>
                    <WindowedRows
                      items={today}
                      keyOf={rowKeyOf}
                      renderItem={renderRow}
                      scrollRef={listScrollRef}
                      className="divide-y divide-gray-100"
                    />
                  </>
                )}
                {week.length > 0 && (
                  <>
                    <div className={hdrCls}>This week</div>
                    <WindowedRows
                      items={week}
                      keyOf={rowKeyOf}
                      renderItem={renderRow}
                      scrollRef={listScrollRef}
                      className="divide-y divide-gray-100"
                    />
                  </>
                )}
                {stale.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setStaleOpen((o) => !o)}
                      className="w-full flex items-center gap-2 px-3 py-2 mt-1 border-y border-dashed border-gray-200 bg-gray-50 hover:bg-gray-100 text-[11px] text-gray-500 text-left"
                    >
                      <span aria-hidden="true">⏳</span>
                      <span>
                        <b className="text-gray-700">Stale</b> — {stale.length} not
                        answered in over a week
                      </span>
                      <span className="ml-auto text-gray-400">
                        {staleOpen ? "Hide ▲" : "Show ▼"}
                      </span>
                    </button>
                    {staleOpen && (
                      <WindowedRows
                        items={stale}
                        keyOf={rowKeyOf}
                        renderItem={renderRow}
                        scrollRef={listScrollRef}
                        className="divide-y divide-gray-100"
                      />
                    )}
                  </>
                )}
              </>
            );
          })()}
          {/* First-load skeleton vs genuine empty. While the first response is
              still in flight (or a refetch on an already-empty list), show faint
              placeholder rows — NOT the "no conversations match" message, which
              during load wrongly reads as "your filter excludes everything"
              (2026-06-07). The empty/onboarding state only appears once the
              first response is back AND the list is truly empty. */}
          {inScopeEmpty && !listError && (!listHasLoaded || listLoading) && (
            <div
              className="divide-y divide-gray-100"
              aria-busy="true"
              aria-label="Loading conversations"
            >
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex items-center gap-2.5 px-3 py-2 animate-pulse">
                  <div className="h-9 w-9 rounded-md bg-gray-100 shrink-0" />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="h-2.5 w-2/5 rounded bg-gray-100" />
                    <div className="h-2 w-4/5 rounded bg-gray-100" />
                  </div>
                </div>
              ))}
            </div>
          )}
          {/* Load FAILED with nothing to show → honest error + Retry, never the
              empty/onboarding state (which would read as "you have no mail").
              If cached/old rows are on screen, filteredConversations isn't 0, so
              this stays hidden and the offline strip alone flags the trouble. */}
          {inScopeEmpty && listError && (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <div className="text-[13px] font-semibold text-gray-800">Couldn't load your inbox</div>
              <div className="text-[11px] text-gray-500 max-w-[220px] leading-relaxed">
                {listOffline
                  ? "You're offline. It'll load automatically the moment you're back online."
                  : "Something went wrong reaching the server — it keeps retrying on its own."}
              </div>
              <button
                onClick={retryList}
                className="mt-1 inline-flex items-center justify-center h-7 px-3 text-[11px] font-medium rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
              >
                Retry now
              </button>
            </div>
          )}
          {inScopeEmpty && !listError && listHasLoaded && !listLoading && (
            <InboxEmptyState
              onNavigate={onNavigate}
              defaultEntity={ENTITY_META[entityFilter].acctEntity}
              scopeEntity={entityFilter}
              filtered={
                /* If ANY narrowing BEYOND the baseline single-entity is active,
                   blame the filter. Otherwise show the onboarding flow. (Entity
                   is always set now, so it's the baseline — not a narrowing.
                   Spam needs no special case anymore — its tile is always
                   reachable, so a spam-only inbox just shows the Spam tile.) */
                selectedChannelIds.length > 0 ||
                dateRange.preset !== "all" ||
                mineOnly ||
                needsOwnerOnly ||
                assigneeFilter !== null ||
                starredOnly ||
                searchQuery.trim().length > 0
              }
            />
          )}
          {/* Soft-scroll foot. The sentinel (watched above) sits inside the
              scroll area and trips ~1.5 screens early, so the next batch loads
              in the background. The faint skeleton rows only become visible if
              the operator out-scrolls the prefetch (a fast flick to the very
              bottom) — otherwise loads are invisible. Replaced the Page N /
              Prev-Next bar, then the "Loading…" text (2026-06-07). */}
          {!inScopeEmpty && (
            <>
              {activeBucketHasMore && listLoading && (
                <div className="px-3 py-2 space-y-2" aria-hidden="true">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-2.5 animate-pulse">
                      <div className="h-9 w-9 rounded-md bg-gray-100 shrink-0" />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="h-2 w-1/2 rounded bg-gray-100" />
                        <div className="h-2 w-3/4 rounded bg-gray-100" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {/* Sentinel stays mounted (stable node) whenever the scope isn't
                  empty — INCLUDING when the active pile has no rows loaded yet
                  but the totals say more exist (a first page of pure spam). That
                  keeps the IntersectionObserver target alive so the deeper
                  non-spam rows can stream in; the callback gates the actual fetch
                  on the active pile via activeBucketHasMoreRef. */}
              <div ref={loadMoreSentinelRef} className="h-px w-full" />
              {/* "All caught up" is honest only when there's genuinely nothing
                  left. On the queue To-answer home it must NOT show while fresh
                  replies are listed (they're owed, not done) or a Stale backlog
                  waits in the shelf — only when both are empty (Ben 2026-07-06). */}
              {!activeBucketHasMore &&
                !(
                  effectiveTab === "needs_action" &&
                  (queueFreshCount > 0 || queueGroups.stale.length > 0)
                ) && (
                  <div className="px-3 py-3 text-center">
                    <span className="text-[10px] text-gray-300">All caught up</span>
                  </div>
                )}
            </>
          )}
        </div>
        {/* (The queue-only bottom quiet strip is GONE — the tile bar on top is
            the one navigation in both layouts; Reconcile keeps its own banner
            at the very top. Ben 2026-07-06.) */}
      </div>

      {/* ═══ COLUMN 2 — Conversation (full remaining width; on phones it IS
          the screen while a thread is open — see the list column note) ═══ */}
      <div
        className={`flex-1 flex-col min-h-0 min-w-0 relative ${
          selectedConvId ? "flex" : "hidden md:flex"
        }`}
      >
        {selectedConvId ? (
          <>
            {/* Phone-only back bar — returns to the list (clears selection). */}
            <button
              type="button"
              onClick={() => setSelectedConvId(null)}
              className="md:hidden shrink-0 flex items-center gap-1.5 px-3 h-9 border-b border-gray-200 bg-white text-[12px] font-medium text-gray-700 text-left"
            >
              <span aria-hidden="true">←</span> All conversations
            </button>
            <ConversationPanel
              conversationId={selectedConvId}
              onNavigate={onNavigate}
              /* The live layer's residue for THIS thread — an unanswered chat
                 says how long the visitor waited, in the header, where the
                 person about to reply will see it. Read-only here; the tick-off
                 for a missed call lives on the list row. */
              decayNote={selectedDecayNote}
              /* While a deep-link jump is in flight, the chat suppresses its
                 auto-scroll-to-bottom so it doesn't fight the scroll-to-target.
                 Only ever set transiently during a deep-link (cleared when the
                 jump lands or gives up), so a normal open is never muted. */
              scrollToMessageId={pendingScrollMsgId}
              /* Keep the reconcile strip's count live when a sender is resolved
                 from inside the thread (linked / "Not a contact") — drop it
                 immediately instead of waiting for the next lazy refresh. */
              onReconcileResolved={(d) =>
                setUnlinkedCount((n) => Math.max(0, n + d))
              }
            />
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-[12px] text-gray-400">
            Select a conversation
          </div>
        )}
      </div>
      </div>{/* end panes flex-row (brand sub-filter spans above it) */}

      {/* NewDialog — unified [+ New] entry flow (entity-unification brief
          2026-04-19). Replaces the older WalkInDialog; picks Channel
          (Walk-in / Call / Message / Other) and Brand, auto-attaches a
          location chip where relevant. onCreated auto-selects the new
          Conversation so the seller drops straight into the thread. */}
      <NewDialog
        open={walkInOpen}
        onClose={() => setWalkInOpen(false)}
        onCreated={openConversation}
      />

      {/* Reconcile surface — a right-side overlay scoped to the inbox content
          area (this root is `relative`), so the left nav + header stay visible.
          Has its own "← Back" exit; never a full-screen takeover. */}
      <ReconcilePanel
        open={reconcileOpen}
        onClose={() => setReconcileOpen(false)}
        allowedEntities={reconcileEntities}
      />
      {/* Relocated Watch panel (§3a) — outbound failed-send queue, reused. */}
      <PanelOverlay
        open={outboundOpen}
        onClose={() => setOutboundOpen(false)}
        title="Outbound queue"
        subtitle="Everything still due to leave: scheduled sends on top (change or cancel them), then anything sending now, then failures — Retry puts one back in line, Discard gives up on it."
        width={920}
      >
        <OutboundQueueTab />
      </PanelOverlay>

      {/* Unknown senders — triage desk (brief: unknown-senders-cycle.md). The
          curator proposes; every file / park / release happens by a tap here. */}
      <PanelOverlay
        open={triageOpen}
        onClose={() => setTriageOpen(false)}
        title="Unknown senders"
        subtitle="Who wrote in that we can't match yet. The curator reads the chat and proposes — you file them. Nothing is sent, created or hidden without your tap."
        width={1100}
      >
        <SenderTriage entities={reconcileEntities} />
      </PanelOverlay>
    </div>
  );
}

/* ═══ FilterChip — the one toggle-chip recipe this file renders three ways
   (Needs-action sub-tags on the pile bar, Starred, date presets). Keep the
   recipe here so the groups can't drift apart (2026-07-02 review gate). ═══ */
function FilterChip({
  active,
  activeCls = "bg-gray-900 text-white border-gray-900",
  onClick,
  title,
  children,
}: {
  active: boolean;
  /** Active-state classes — chips carry meaning through tone (blue new /
      amber drafts / orange follow-up / amber starred / gray-900 dates). */
  activeCls?: string;
  onClick: () => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`px-2 py-0.5 rounded text-[11px] font-medium border tabular-nums inline-flex items-center gap-1 ${
        active ? activeCls : "border-gray-200 text-gray-500 hover:bg-gray-50"
      }`}
    >
      {children}
    </button>
  );
}

/* ═══ OwnerLens — the inbox's person scope, ONE pill (locked 2026-07-09 from
   the live :3100 preview; replaces the 2026-06-08 four-segment switch).
   "Everyone ▾" / Me / an entity-scoped teammate — who you're looking at is a
   scope lens, not a nav, so it collapses to a single dropdown. The urgency
   signal the old ⚠ segment carried lives in the toolbar's red overdue chip
   (freshOverdueCount), NOT in here — a menu must never hide a safety count. ═══ */
function OwnerLens({
  mineOnly,
  onAll,
  onMine,
  users,
  currentUserId,
  entityFilter,
  assigneeFilter,
  onAssignee,
}: {
  mineOnly: boolean;
  onAll: () => void;
  onMine: () => void;
  /* The per-teammate owner pick lives INSIDE this control — one owner
     filter instead of three (top-bar switch + dropdown chips + header). */
  users: User[];
  currentUserId: string;
  entityFilter: AllEntityId;
  assigneeFilter: string | null;
  onAssignee: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickAway(ref, () => setOpen(false), open);
  /* Entity-scoped roster — the shared rule (usersForLegalEntity) so the
     Assign menu, this filter and the orphan guard can never drift apart.
     Memoized: this control re-renders with every inbox keystroke. */
  const teammates = useMemo(
    () =>
      usersForLegalEntity(users, ENTITY_META[entityFilter].acctEntity, {
        excludeId: currentUserId,
      }),
    [users, entityFilter, currentUserId],
  );
  const pickedMate = teammates.find((u) => u.id === assigneeFilter);
  const label = mineOnly ? "Me" : pickedMate ? pickedMate.name.split(" ")[0] : "Everyone";
  const item = (active: boolean, onClick: () => void, text: string) => (
    <button
      key={text}
      type="button"
      aria-pressed={active}
      onClick={() => {
        setOpen(false);
        onClick();
      }}
      className={`w-full text-left px-3 py-1.5 text-[11px] ${
        active ? "bg-blue-50 text-blue-700 font-medium" : "text-gray-700 hover:bg-gray-50"
      }`}
    >
      {text}
    </button>
  );
  return (
    /* Outer wrapper is position:relative WITHOUT overflow-hidden so the menu
       can escape. The whole control sits OUTSIDE the toolbar's side-scrolling
       group (same rule as the Filters dropdown — a popover inside the scroll
       group gets clipped by it). */
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-pressed={mineOnly || !!pickedMate}
        title="Whose threads you're looking at — everyone's, yours, or one teammate's"
        className={`inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-medium rounded-md border whitespace-nowrap transition-colors ${
          mineOnly || pickedMate
            ? "bg-gray-900 border-gray-900 text-white"
            : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
        }`}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="8" cy="5" r="2.6" />
          <path d="M2.8 13.4c.9-2.3 2.9-3.6 5.2-3.6s4.3 1.3 5.2 3.6" />
        </svg>
        {label}
        <span className="text-[8px]">▾</span>
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-1 z-40 min-w-[150px] bg-white border border-gray-200 rounded-md shadow-lg py-1">
          {/* onAll / onMine already clear the teammate pick at the call site;
              picking a teammate clears Me the same way — one owner axis. */}
          {item(!mineOnly && !pickedMate, onAll, "Everyone")}
          {item(mineOnly, onMine, "Me")}
          {teammates.length > 0 && <div className="my-1 border-t border-gray-100" />}
          {teammates.map((u) =>
            item(
              assigneeFilter === u.id,
              () => onAssignee(assigneeFilter === u.id ? null : u.id),
              u.name,
            ),
          )}
        </div>
      )}
    </div>
  );
}

/* ═══ InboxFiltersDropdown — secondary filters collapsed behind one
   "Filters" button in the top-nav toolbar. Mirrors JobFiltersDropdown's
   shape — same click-away, same active-count badge.

   Sections (2026-07-02 simplification — owner + sub-tag controls left this
   panel; owner filtering now lives in the bar's OwnerLens, and the
   New/Drafts/Overdue sub-tags ride the Needs-action pile bar):
   - Flags — Starred.
   - Channel — the connected channels for this entity scope (voice excluded —
     calls aren't line-tagged yet). Multi-select; active pick shows as a bar chip.
   - Date — presets + custom range. Moved here from the bar, same chip rule.
   - Dev — role switcher, gated behind `localStorage["sprks.devTools"]`. */

/* The connected-channel multi-select list in the Filters panel (2026-06-23).
   One tickable row per WhatsApp number / email mailbox the current entity scope
   has connected, plus the brand's phone lines shown inert (calls can't be
   line-filtered yet). Brand dot + channel icon mirror the empty-state cards.
   Rows are grouped under a per-kind sub-header (2026-07-04) so WhatsApp / Email
   / Phone never read as one mixed pile, and each row shows its full identifier
   (number / address) below the name. */
const CHANNEL_GROUP_ORDER: ChannelFilterKind[] = ["whatsapp", "email", "voice", "livechat"];
const CHANNEL_GROUP_LABEL: Record<ChannelFilterKind, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  voice: "Phone",
  livechat: "Website chat",
};

function ChannelFilterRows({
  options,
  selectedIds,
  loading,
  onToggle,
}: {
  options: ChannelFilterOption[];
  selectedIds: string[];
  loading: boolean;
  onToggle: (id: string) => void;
}) {
  if (options.length === 0) {
    return (
      <div className="px-3 py-1.5 text-[11px] text-gray-400">
        {loading ? "Loading channels…" : "No connected channels for this view."}
      </div>
    );
  }
  const sel = new Set(selectedIds);
  /* Group into WhatsApp / Email / Phone runs. `options` already arrives sorted by
     KIND_ORDER (channelFilterOptions.ts), so this only inserts a header before
     each run — it never reorders. Empty groups drop out (no bare header). */
  const groups = CHANNEL_GROUP_ORDER.map((kind) => ({
    kind,
    items: options.filter((o) => o.kind === kind),
  })).filter((g) => g.items.length > 0);
  return (
    <div className="max-h-52 overflow-y-auto">
      {groups.map((g, gi) => (
        <div key={g.kind} className={gi > 0 ? "mt-0.5 border-t border-gray-100 pt-0.5" : undefined}>
          {/* Per-kind sub-header — lighter than the panel's "Channel" section
              header it nests under; makes each group unmistakable. */}
          <div className="px-3 pt-1 pb-0.5 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
            {CHANNEL_GROUP_LABEL[g.kind]}
          </div>
          {g.items.map((o) => {
            const checked = sel.has(o.id);
            /* Identifier line: the raw detail while selectable; a future inert row
               appends its note. Empty (e.g. a WhatsApp line with no stamped number
               yet) → the line is dropped and the name stands alone. */
            const detailText = o.selectable
              ? o.detail
              : [o.detail, o.note].filter(Boolean).join(" · ");
            return (
              <button
                key={o.id}
                type="button"
                disabled={!o.selectable}
                onClick={() => o.selectable && onToggle(o.id)}
                title={o.selectable ? o.label : `${o.label} — ${o.note}`}
                className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left ${
                  o.selectable ? "hover:bg-gray-50 cursor-pointer" : "cursor-default opacity-60"
                } ${checked ? "bg-gray-50" : ""}`}
              >
                <span
                  className={`shrink-0 w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center ${
                    checked
                      ? "bg-gray-900 border-gray-900 text-white"
                      : `text-transparent ${o.selectable ? "border-gray-300" : "border-gray-200 border-dashed"}`
                  }`}
                >
                  {checked && (
                    <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2.5 6.5l2.5 2.5 4.5-5" />
                    </svg>
                  )}
                </span>
                <span className="shrink-0 flex items-center [&_svg]:w-3.5 [&_svg]:h-3.5">
                  <ChannelIcon channel={o.kind} mode="icon" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    {o.brand && (
                      <span
                        className="shrink-0 w-1.5 h-1.5 rounded-full"
                        style={{ background: BRAND_COLORS[o.brand] }}
                      />
                    )}
                    <span className="truncate text-[11px] font-medium text-gray-700">{o.label}</span>
                  </span>
                  {detailText && (
                    <span className="block truncate text-[10px] text-gray-400 tabular-nums">
                      {detailText}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function InboxFiltersDropdown({
  starredOnly,
  channelOptions,
  selectedChannelIds,
  channelsLoading,
  dateRange,
  roleHint,
  currentUserId,
  users,
  onStarredChange,
  onToggleChannel,
  onClearChannels,
  onDateRangeChange,
  onUserChange,
}: {
  starredOnly: boolean;
  /** Connected channels for the current entity scope (WhatsApp + email rows are
      tickable; phone lines render but are inert). Multi-select. 2026-06-23. */
  channelOptions: ChannelFilterOption[];
  selectedChannelIds: string[];
  /** Connections still hydrating — distinguishes a real empty channel list from
      a not-loaded-yet one (useAllConnections starts empty). */
  channelsLoading: boolean;
  /** Date range — panel-plus-bar-chip arrangement, same as the channel filter. */
  dateRange: DateRangeValue;
  roleHint: string;
  /* Dev role switcher (devTools-gated) is the only remaining consumer of the
     user list in this panel — the owner filters moved to the bar. */
  currentUserId: string;
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  users: any[];
  onStarredChange: (v: boolean) => void;
  onToggleChannel: (id: string) => void;
  onClearChannels: () => void;
  onDateRangeChange: (v: DateRangeValue) => void;
  onUserChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  /* Custom-date inputs — SEEDED from the live value (the retired bar picker
     did the same): an active custom range must show in the inputs, and
     applying an edit to one end must keep the other. Re-seeded every time
     the panel opens so a stale draft never misrepresents the active range. */
  const [customFrom, setCustomFrom] = useState(
    dateRange.preset === "custom" ? dateRange.from ?? "" : "",
  );
  const [customTo, setCustomTo] = useState(
    dateRange.preset === "custom" ? dateRange.to ?? "" : "",
  );
  /* Dev role switcher is hidden unless the dev-tools flag is on.
     Persisted to localStorage so QA can toggle once and forget. */
  const [devTools, setDevTools] = useState(false);
  useEffect(() => {
    try {
      setDevTools(window.localStorage.getItem("sprks.devTools") === "1");
    } catch {
      setDevTools(false);
    }
  }, []);

  useClickAway(ref, () => setOpen(false), open);

  /* Badge count — one unit per active narrow. */
  const dateNarrowed = dateRange.preset !== "all";
  const activeCount =
    (starredOnly ? 1 : 0) +
    (selectedChannelIds.length ? 1 : 0) +
    (dateNarrowed ? 1 : 0);

  const reset = () => {
    onStarredChange(false);
    onClearChannels();
    onDateRangeChange({ preset: "all" });
  };

  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        onClick={() =>
          setOpen((v) => {
            const next = !v;
            if (next) {
              setCustomFrom(dateRange.preset === "custom" ? dateRange.from ?? "" : "");
              setCustomTo(dateRange.preset === "custom" ? dateRange.to ?? "" : "");
            }
            return next;
          })
        }
        className={`shrink-0 inline-flex items-center justify-center gap-1.5 h-7 px-3 text-[11px] font-medium rounded-md border whitespace-nowrap transition-colors ${
          open || activeCount > 0
            ? "border-gray-400 bg-gray-100 text-gray-900"
            : "border-gray-200 text-gray-500 hover:bg-gray-50"
        }`}
        title="Filters"
      >
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
          <path d="M2 4h12M4 8h8M6 12h4" />
        </svg>
        <span>Filters</span>
        {activeCount > 0 && (
          <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-gray-900 text-white text-[9px] font-bold tabular-nums">
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1 z-30 w-[280px] bg-white border border-gray-200 rounded-md shadow-lg py-2">
          {/* Owner filtering (Everyone / Me / per-teammate) lives entirely in
              the top-bar OwnerLens now — one place answers "whose threads am
              I looking at"; the overdue narrow is the bar's red chip. */}

          {/* Flags — Starred lives here (Mine + Needs owner moved to the top bar). */}
          <div className="px-3 pt-2 pb-1 text-[9px] font-bold text-gray-400 uppercase tracking-wider">
            Flags
          </div>
          <div className="px-3 py-1 flex items-center gap-1.5">
            <FilterChip
              active={starredOnly}
              activeCls="bg-amber-50 text-amber-700 border-amber-200"
              onClick={() => onStarredChange(!starredOnly)}
            >
              <span className="text-[11px] leading-none">{starredOnly ? "★" : "☆"}</span>
              Starred
            </FilterChip>
          </div>

          {/* Channel — the specific connected channels for this entity scope, not
              a coarse medium (replaced the 3 medium chips 2026-06-23). WhatsApp +
              email rows are tickable (matched on the line a thread arrived on);
              phone lines render but are inert — calls aren't line-tagged yet.
              Multi-select; the active count surfaces as a clear-chip on the bar. */}
          <div className="px-3 pt-2 pb-1 text-[9px] font-bold text-gray-400 uppercase tracking-wider">
            Channel
          </div>
          {/* Voice lines are REAL filters (a call stamps its line id,
              conn-voice-<ext>, migration 0176 — see channelFilterOptions.ts) so
              they list beside WhatsApp numbers + mailboxes. The 2026-07-02
              simplicity pass briefly dropped them on the stale premise that
              calls weren't line-tagged; the review gate caught it. */}
          <ChannelFilterRows
            options={channelOptions}
            selectedIds={selectedChannelIds}
            loading={channelsLoading}
            onToggle={onToggleChannel}
          />

          {/* Date — presets + custom range (moved in from the bar 2026-06-10). */}
          <div className="px-3 pt-2 pb-1 text-[9px] font-bold text-gray-400 uppercase tracking-wider">
            Date
          </div>
          <div className="px-3 py-1 flex items-center gap-1.5 flex-wrap">
            {(
              [
                ["all", "All time"],
                ["7", "7 days"],
                ["30", "30 days"],
                ["90", "90 days"],
              ] as const
            ).map(([k, lbl]) => (
              <FilterChip
                key={k}
                active={dateRange.preset === k}
                onClick={() => onDateRangeChange({ preset: k })}
              >
                {lbl}
              </FilterChip>
            ))}
          </div>
          <div className="px-3 pt-1 pb-1 flex items-center gap-1.5">
            <input
              type="date"
              value={customFrom}
              max={customTo || undefined}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="flex-1 min-w-0 h-7 px-1.5 text-[11px] text-gray-800 border border-gray-200 rounded focus:outline-none focus:border-gray-400 bg-white"
            />
            <span className="text-gray-400 text-[11px] shrink-0">→</span>
            <input
              type="date"
              value={customTo}
              min={customFrom || undefined}
              onChange={(e) => setCustomTo(e.target.value)}
              className="flex-1 min-w-0 h-7 px-1.5 text-[11px] text-gray-800 border border-gray-200 rounded focus:outline-none focus:border-gray-400 bg-white"
            />
            <button
              type="button"
              disabled={!customFrom && !customTo}
              onClick={() =>
                onDateRangeChange({
                  preset: "custom",
                  from: customFrom || undefined,
                  to: customTo || undefined,
                })
              }
              className="h-7 px-2 text-[11px] font-medium rounded-md bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
            >
              Apply
            </button>
          </div>

          {/* New / Drafts / Overdue sub-tags now ride the Needs-action pile bar
              itself (a sub-state of that pile, not a second filter system). */}

          {/* Dev — role switcher. Gated behind `localStorage.sprks.devTools
              === "1"` so the default user-facing filter panel is clean.
              QA / devs toggle once via the browser console and it
              persists. 2026-04-22, brief §11. */}
          {devTools && (
            <>
              <div className="px-3 pt-2 pb-1 text-[9px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
                <span>Dev</span>
                <span className="text-[9px] text-gray-400 normal-case italic font-normal">
                  · {roleHint}
                </span>
              </div>
              <div className="px-3 py-1">
                <select
                  value={currentUserId}
                  onChange={(e) => onUserChange(e.target.value)}
                  className="w-full text-[11px] border border-gray-200 rounded-md px-2 py-1 text-gray-700 bg-white focus:outline-none focus:border-gray-400"
                  title="Switch user (dev)"
                >
                  {users
                    .filter((u) => u.active)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name.split(" ")[0]} · {u.role}
                      </option>
                    ))}
                </select>
              </div>
            </>
          )}

          {/* Reset */}
          {activeCount > 0 && (
            <>
              <div className="my-2 h-px bg-gray-100" />
              <div className="px-3">
                <button
                  type="button"
                  onClick={reset}
                  className="w-full text-[11px] text-gray-500 hover:text-gray-700 py-1"
                >
                  Clear {activeCount} filter{activeCount === 1 ? "" : "s"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ═══ Row view-model (2026-06-07 — briefs/inbox-list-feel.md ask 1) ═══
   Everything a list row renders, precomputed ONCE per conversation into a
   Map<convId, RowVM> at the list level (keyed on the underlying data, NOT on
   the current selection). The row below became a dumb memo'd presenter that
   reads only its `vm` + `isSelected` flag — it no longer calls useDeskStore
   or runs per-row store lookups. So selecting a conversation flips
   `isSelected` on just two rows and the memo skips every other row, instead
   of re-running every row's contact / message / deal lookups (the ~62ms
   per-click block that this rebuild removes). */
/* ─── Avatar helpers ───
   The row avatar is the CONTACT, never the channel. The precedence rule
   (WhatsApp → the person's face, email → the company logo) and every source
   lookup live in logic/desk/rowAvatar.ts, locked by test. */

/* 1–2 letter initials. Two+ words → first letters of first + last word;
   one word → its first two letters. */
function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/* First non-empty line of a string, trimmed — the last honest fallback for
   the row's gist when no AI summary or subject exists. */
function firstLine(s: string): string {
  return s.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? "";
}

/* De-slop color law (2026-07-07): every conversation-list avatar is ONE neutral
   gray. The old name-hashed rainbow (indigo/teal/amber/rose/…) assigned each
   contact a random color that carried zero meaning — Ben: "no idea why they all
   have different colors." Identity is the initials + name, never a hue. Kept as
   a function so the call site stays untouched. */
function avatarTintFor(_seed: string): string {
  return "bg-gray-100 text-gray-600";
}

type RowVM = {
  id: string;
  /* Avatar — the contact identity, NOT the channel (brief §2). */
  avatarKind: RowAvatarKind;
  logoUrl: string | null; // company favicon; null → initials fallback
  initials: string;
  tintClass: string; // initials bg + text colour
  /* Line 1 — title (bold) + optional faint subtitle. For a person-at-a-
     company the company leads (title) and the person is faint (subtitle). */
  title: string;
  subtitle: string | null;
  /* The brand/entity this thread belongs to (from Conversation.primaryEntity —
     may be a legal entity br/oj/gd or an OJ brand aa/aj/hd/au/rg/ad/vh). Drives
     the per-row brand chip. Part of the conversation-per-brand split — a
     customer under two brands is two threads, each tagged here. */
  primaryEntity: AllEntityId;
  hasUnread: boolean;
  starred: boolean;
  /* Line 2 — the gist (AI summary → subject → first line). */
  gist: string;
  /* Right column — time (red when overdue) over the channel icon. */
  timeLabel: string;
  timeTitle?: string;
  overdue: boolean;
  /** Raw channel code of the latest message — <ChannelIcon> normalizes it. */
  channel: string;
};

/* Pure builder — given a conversation, its bucket, and the store, returns the
   row's view-model. Lives at module scope so it never closes over render
   state; the list-level useMemo calls it once per conversation whenever the
   underlying data changes (never on a plain selection change). Identity-first
   two-line shape — briefs/inbox-row-redesign.md. */
function buildConversationRowVM(
  conversation: Conversation,
  bucket: ConversationBucket,
  store: ReturnType<typeof useDeskStore>,
  getConversationMessages: ReturnType<typeof useMessages>["getConversationMessages"],
  localeTag: string,
  avatarMap: AvatarMap,
): RowVM {
  /* UUID-first contact resolution: a thread linked to a uuid-only contact
     (no numeric contactId) used to resolve to nothing here, so the list row
     fell through to the sender email instead of the contact name. */
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const contact = resolveConversationContact(store.contacts, conversation) as any;

  /* Messages fetched ONCE and reused for preview, unread, and the gist. */
  const msgs = getConversationMessages(conversation.id);
  const lastMsgs = msgs.filter((m) => m.visibility === "client").slice(-3);
  const lastInbound = [...lastMsgs].reverse().find((m) => m.direction === "in");

  /* Latest source = the channel the MOST RECENT client-visible message arrived
     on, not the conversation's frozen primaryChannel (set at thread creation).
     Falls back to primaryChannel when this row's history isn't loaded yet (the
     list lazy-loads messages per conversation) — an honest default, not a guess.
     2026-06-09. */
  const latestChannel =
    lastMsgs.length > 0
      ? lastMsgs[lastMsgs.length - 1].channel
      : conversation.primaryChannel;

  /* Prefer the DB-stamped lastMessagePreview (set by the worker on every
     inbound write) so the list shows real content even before the per-
     conversation message fetch has run. Fall back to the in-memory message
     body, then a neutral dash. */
  const preview =
    ((conversation as any).lastMessagePreview as string | undefined) ||
    lastInbound?.body ||
    "—";
  /* Unread dot — the worker-maintained DB count first (messages are lazy-
     loaded per opened thread, so the message-derived check alone was blind
     for every unopened row: 227 unread in the DB rendered NO dot). The
     message check stays as the fallback for local/demo threads.
     Like `starred` below, unreadCount is read from the LIVE store copy first —
     opening a thread zeroes the STORE row (and the DB), while this page-fetch
     snapshot object is never patched, so reading only the snapshot left the
     dot lit until a realtime refetch that deep pages never get. */
  const liveUnread = (store.getConversation(conversation.id) as { unreadCount?: number } | undefined)
    ?.unreadCount;
  const hasUnread =
    (liveUnread ?? (conversation as { unreadCount?: number }).unreadCount ?? 0) > 0 ||
    !!(lastInbound && !lastInbound.read);

  /* ─── Identity: company vs person vs unknown (brief §2) ───
     A linked contact WITH a company → the company leads (squared logo) with
     the person who wrote as the faint subtitle. A linked contact with no
     company → a known individual (round initials). No linked contact → an
     unknown / unlinked sender (round "?"). */
  /* A weak saved name (single letter / emoji / bare number left by a ZIP
     import) yields to the WhatsApp profile name we captured on the thread —
     so a contact saved as "m" reads "Mischa Kundel", not "m" — and then to
     the contact's STORED channel self-names ("what they call themselves",
     persisted by the worker), which cover threads whose own capture is junk.
     Shared rule + weak-name test: src/lib/inbox/displayName.ts. */
  const bestName = preferName(
    cleanImportedDisplayName(contact?.name),
    cleanImportedDisplayName((conversation as any).unlinkedSender?.name),
    ...channelSelfNames(
      contact as { channelNames?: Record<string, string> } | null,
      (conversation as any).unlinkedSender?.channel,
    ).map(cleanImportedDisplayName),
  );
  /* WhatsApp GROUP conversations (whatsapp-groups-inbox.md) have no real
     subject yet — fetching the live WhatsApp group name is a clean, separate
     follow-up, not built here. Showing the raw jid ("redacted@example.invalid") as the
     row name would be honest but unreadable and indistinguishable at a
     glance between two groups; a short distinguishing label reads far
     better while staying honest about not having the real name. */
  const personName: string = conversation.isGroup
    ? `Group · ${(((conversation as any).unlinkedSender?.handle as string | undefined) ?? "").replace(/\D/g, "").slice(-4) || "?"}`
    : (bestName && (formatPhoneDisplay(bestName) || bestName)) ||
      /* Worker fallbacks can BE the raw phone handle — render phone-pretty;
         formatPhoneDisplay is verbatim for anything that isn't a number. */
      formatPhoneDisplay((conversation as any).unlinkedSender?.handle) ||
      "Unknown";
  const companyName: string | null =
    (contact?.co && String(contact.co).trim()) || null;

  /* Avatar identity keys, shared with the resolver + worker. The THREAD's own
     WhatsApp number leads — it is the number this conversation is actually
     with, and it is present even when the contact card's whatsapp field is
     blank (the common case). Then the card's saved number, then the unlinked
     sender's handle, which must not be an email address (a numeric local part
     would otherwise key a stranger's photo). */
  const waThreadKey = waKeyFromThread(conversation);
  const unlinkedHandle = (conversation as { unlinkedSender?: { handle?: unknown } })
    .unlinkedSender?.handle;
  const waKey =
    waThreadKey ??
    normalizeWaKey((contact as { whatsapp?: unknown } | null)?.whatsapp) ??
    (typeof unlinkedHandle === "string" && !unlinkedHandle.includes("@")
      ? normalizeWaKey(unlinkedHandle)
      : null);
  /* Thread-level channel (not the latest message's) — a mixed thread keeps the
     identity model of the channel it is keyed on. */
  const isWhatsAppThread =
    waThreadKey !== null || conversation.primaryChannel === "whatsapp";
  const contactUuid: string | null =
    (contact as { uuid?: string } | null)?.uuid ??
    (typeof contact?.id === "string" ? (contact.id as string) : null);

  /* The image + shape decision lives in pickRowAvatar (tested); the branches
     below own only the words — title, subtitle, initials, tint. */
  const avatar = pickRowAvatar({
    hasContact: !!contact,
    isWhatsAppThread,
    companyName,
    contactEmail: contact?.email,
    contactUuid,
    waKey,
    avatarMap,
  });
  const avatarKind: RowVM["avatarKind"] = avatar.kind;
  const logoUrl: string | null = avatar.src;
  let title: string;
  let subtitle: string | null;
  let initials: string;
  let tintClass: string;

  if (!contact) {
    /* Unlinked sender — still round (not a known contact). Show initials from
       a PARSED NAME when we have one; only a raw email/phone handle or no name
       at all falls back to "?". Most inbound senders aren't linked contacts
       yet, so a literal "?" everywhere would defeat the identity-first goal —
       "Anjel Vliegen" should read as a person, not a question mark. */
    title = personName;
    subtitle = null;
    const named =
      !!personName &&
      personName !== "Unknown" &&
      !personName.includes("@") &&
      !/^\+?[\d\s()-]+$/.test(personName.trim());
    initials = named ? initialsFromName(personName) : "?";
    tintClass = named ? avatarTintFor(personName) : "bg-gray-100 text-gray-400";
  } else if (companyName) {
    title = companyName;
    /* Faint person — only when it adds info beyond the company name. */
    subtitle =
      personName && personName !== "Unknown" && personName !== companyName
        ? personName
        : null;
    /* Initials follow the CHOSEN avatar, not the branch: when the face wins the
       frame is round, so a company monogram inside it would read as the wrong
       identity — and the initials are what shows while the photo loads and if
       it 404s. */
    const monogramFrom =
      avatarKind === "person" && personName && personName !== "Unknown"
        ? personName
        : companyName;
    initials = initialsFromName(monogramFrom);
    tintClass = avatarTintFor(monogramFrom);
  } else {
    title = personName;
    subtitle = null;
    initials = initialsFromName(personName);
    tintClass = avatarTintFor(personName);
  }

  /* ─── Line 2 gist: LATEST MESSAGE → email subject → AI summary (2026-07-06). ───
     Lead with the real latest message, not the rolling AI summary. The summary
     only refreshes after ≥10 new messages / 30 days / a manual trigger with no
     UI, so it FREEZES — a thread about a 0.64ct stone was captioned "bulk gold
     buyer" for days off one stray forwarded line (Ben: "why is Marco a gold
     dealer?"). The last message is always current and never AI-guessed, so it
     leads; the (refusal-guarded) summary drops to a last-resort fallback for a
     thread whose latest line + subject are both empty. */
  const subjectHint =
    (lastInbound?.aiTags?.subject as string | undefined)?.trim() ||
    ((lastInbound as { raw?: { subject?: string } } | undefined)?.raw?.subject ?? "").trim() ||
    null;
  /* usableAiSummary filters out the summarizer's REFUSAL strings ("Unable to
     generate summary…") so a model excuse never renders as the row's gist. */
  /* Lead from the RAW latest message, NOT the dash-defaulted `preview` above —
     `preview` falls back to "—", and firstLine("—") is truthy, so leading with
     it would let the placeholder win over a real subject/summary. Take the raw
     nullable message first so the "—" only ever appears as the true last resort. */
  const previewText =
    ((conversation as { lastMessagePreview?: string }).lastMessagePreview) || "";
  const rawPreview = previewText || lastInbound?.body || "";
  const gistLine = firstLine(rawPreview);
  /* Honest label (2026-07-06): lastMessagePreview is DB-stamped on EVERY message
     — including our OWN outbound replies — so a thread we just answered would show
     our words as the row's one-liner, reading as if the CUSTOMER said it under
     their name. Mark it "You:" only when the shown line PROVABLY is our own reply.
     Care: the FE bumps lastOutboundAt optimistically on send but does NOT restamp
     lastMessagePreview (only the worker does, on round-trip) — so right after we
     reply the preview still holds the CUSTOMER's text while our outbound message
     is already the last loaded one. A naive "last message is outbound" test would
     then label the customer's words "You:" (the same lie, inverted). So for a
     loaded thread require the shown line to equal our last outbound message's own
     body; only fall back to the send-vs-receive timestamps for un-opened rows with
     no loaded messages (hence no optimistic-bump skew). */
  const lastLoadedMsg = lastMsgs[lastMsgs.length - 1];
  const shownIsOurReply = lastLoadedMsg
    ? lastLoadedMsg.direction === "out" && firstLine(lastLoadedMsg.body) === gistLine
    : (conversation.lastOutboundAt ?? "") > (conversation.lastInboundAt ?? "");
  const gistIsOwnReply = !!gistLine && rawPreview === previewText && shownIsOurReply;
  const gist =
    (gistLine ? (gistIsOwnReply ? `You: ${gistLine}` : gistLine) : null) ||
    subjectHint ||
    usableAiSummary(conversation.aiSummary) ||
    "—";

  /* ─── Channel-origin (right column, brief §2) — raw code; <ChannelIcon>
     owns the normalize + glyph + tint + tag, same as every other surface. ─── */
  const channel = latestChannel ?? "";

  /* ─── Time + overdue (brief §2) ───
     ONE clock: the relative time shown and the red "overdue" flag both read
     the SAME timestamp (the last message). Before, the label showed the last
     activity while overdue was measured off the last INBOUND — so a row could
     read a fresh "34m" yet glow red because the customer's last message was
     weeks back. Now red means the SHOWN time is itself past the stale-reply
     window (and we still owe the reply), so the number and the colour never
     contradict. ─── */
  /* Freshest activity drives the shown time — INCLUDING our own last reply
     (lastOutboundAt). The worker stamps lastMessageAt from the server, but
     when we reply through SPRKS the FE bumps lastOutboundAt instantly while
     lastMessageAt stays the customer's old time until the round-trip — which
     made the row keep showing the stale incoming age (and look overdue) right
     after we'd answered. Taking the newest of the three fixes that without
     breaking the one-clock rule: isStaleAwaitingReply still only flags rows
     where the customer spoke last, so the time and the red can't contradict. */
  const lastMsgTs = [
    (conversation as { lastMessageAt?: string }).lastMessageAt,
    conversation.lastOutboundAt,
    conversation.lastInboundAt,
  ]
    .filter((t): t is string => !!t)
    /* Seed with "" not lastInboundAt: worker-imported threads can have an
       undefined lastInboundAt even though lastMessageAt is set, and seeding
       the max with undefined makes every `b > undefined` false, leaving the
       result undefined → a "NaNy" row label. "" loses to any real timestamp. */
    .reduce((a, b) => (b > a ? b : a), "");
  const overdue = isStaleAwaitingReply(conversation, bucket, store.users, lastMsgTs);
  const timeLabel = relTime(lastMsgTs);
  const timeTitle = overdue
    ? `Reply overdue — no reply since ${new Intl.DateTimeFormat(localeTag, {
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(lastMsgTs))}`
    : undefined;

  return {
    id: conversation.id,
    avatarKind,
    logoUrl,
    initials,
    tintClass,
    title,
    subtitle,
    /* Brand/entity tag for the row chip — the split makes brand first-class. */
    primaryEntity: conversation.primaryEntity,
    hasUnread,
    /* Read `starred` from the LIVE store conversation, not this page-fetch
       snapshot — toggleConversationStar dispatches an optimistic patch into the
       store, so the row repaints the instant the star is clicked instead of
       waiting on a Supabase realtime round-trip. Falls back to the snapshot
       when the row isn't in the store yet (pre-hydration cold paint). */
    starred: !!(store.getConversation(conversation.id)?.starred ?? conversation.starred),
    gist,
    timeLabel,
    timeTitle,
    overdue,
    channel,
  };
}

/* ═══ BrandTag — the per-row brand chip (conversation-per-brand split) ═══
   A small brand-colored pill after the contact name, read from the row's
   primaryEntity. Makes the brand first-class per row so a customer who spans
   two brands reads as two clearly-tagged threads (mockup:
   briefs/conversation-per-brand/split-mockup.html). Canonical SPRKS brand pill
   (BRAND_BG_CLASS bg-100/text-700) — var-flips in dark mode, no `dark:` classes.
   Renders nothing for an unknown id (never a fabricated tag — keying spec I11). */
function BrandTag({ id }: { id: AllEntityId }) {
  const meta = ENTITY_META[id];
  if (!meta) return null;
  return (
    <span
      className={`shrink-0 inline-flex items-center rounded px-1.5 text-[10px] font-semibold leading-[1.45] ${
        BRAND_BG_CLASS[meta.brand]
      }`}
      title={`${meta.label} — books at ${ENTITY_META[meta.acctEntity].short}`}
    >
      {meta.short}
    </span>
  );
}

/* The brand sub-filter STRIP (BrandSubChip + InboxBrandSubfilter) was removed
   2026-07-06 — it duplicated the header's Brands dropdown. Brand filtering is
   now entirely in that one control (EntityFilter → EntityGroupChip). */

/* ═══ ConversationListRow — one row in the Inbox list ═══
   Two-line, identity-first presenter (briefs/inbox-row-redesign.md):
     • avatar = the contact — company logo / person initials / "?", star corner
     • line 1: company (bold) · person (faint) + blue unread dot
     • line 2: the AI gist of the latest message (or an unsent-draft marker)
     • right column: time (red when overdue) over the channel icon
   Dumb memo'd presenter: reads only its precomputed `vm` + selection flag +
   stable callbacks. No useDeskStore, no per-row lookups — see RowVM above. */
const ConversationListRow = memo(function ConversationListRow({
  vm,
  isSelected,
  onSelect,
  onToggleStar,
  showBrand,
  decay,
  onCallBack,
  onRescue,
}: {
  vm: RowVM;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onToggleStar: (id: string) => void;
  /* What the live band left behind on this thread — an unresolved missed call
     to return, or an honest stamp on a chat that went unanswered. Null on a
     thread that owes nobody anything, which is nearly all of them. */
  decay: { line: DecayLine; eventId: string } | null;
  /** Tick a missed call off as called back (ships its own undo). */
  onCallBack: (eventId: string) => void;
  /* Show the per-row brand chip. False under a single-brand scope, where
     the chip would just repeat the active filter on every row (Ben 2026-07-06). */
  showBrand: boolean;
  /* Queue-mode Noise rescue — when set, the row shows a "→ To answer" action
     that promotes a mis-sorted real message out of Noise. Undefined elsewhere. */
  onRescue?: (id: string) => void;
}) {
  /* The company favicon can 404 (domain has no icon); fall back to initials.
     Initials also HOLD the slot until the logo has really loaded — first-hit
     resolution can take seconds, and an empty framed box reads as broken. */
  const [logoFailed, setLogoFailed] = useState(false);
  const [logoLoaded, setLogoLoaded] = useState(false);
  /* The row lives across avatar-source changes — it is keyed by conversation id
     and the resolved-avatar map refreshes on an interval. Without this reset a
     source that 404'd once (a company domain with no icon) leaves `logoFailed`
     latched, so the WhatsApp face that later syncs in NEVER renders: the row
     shows initials until it unmounts. Render-phase reset, React's documented
     "adjusting state when a prop changes" — an effect here would fight the
     repo's no-setState-in-effect rule and paint the stale frame first. */
  const [shownUrl, setShownUrl] = useState(vm.logoUrl);
  if (shownUrl !== vm.logoUrl) {
    setShownUrl(vm.logoUrl);
    setLogoFailed(false);
    setLogoLoaded(false);
  }
  const showLogo = vm.logoUrl !== null && !logoFailed;
  const logoReady = showLogo && logoLoaded;
  const squared = vm.avatarKind === "company";

  /* Unsent-draft marker. getDraftPreview is a cheap in-memory map read; the
     drafts store is ref-based so this adds NO new per-keystroke re-render — the
     marker refreshes on the row's natural re-renders (select/deselect, list
     refresh), which is exactly when the operator is scanning the list. */
  const { getDraftPreview } = useComposerDrafts();
  const draft = getDraftPreview(vm.id);

  return (
    <div
      onClick={() => onSelect(vm.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(vm.id);
        }
      }}
      className={`group w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors cursor-pointer ${
        isSelected ? "bg-gray-50" : "hover:bg-gray-50/60"
      }`}
    >
      {/* ─── Avatar = the contact (brief §2). Squared = company (logo /
          initials), round = person / unknown ("?"). Star pinned top-right. ─── */}
      <div className="relative shrink-0">
        <div
          className={`w-9 h-9 flex items-center justify-center overflow-hidden ${
            squared ? "rounded-md" : "rounded-full"
          } ${logoReady ? "bg-white border border-gray-200" : vm.tintClass}`}
        >
          {showLogo && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={vm.logoUrl!}
              alt=""
              width={36}
              height={36}
              className={logoReady ? "w-full h-full object-contain" : "hidden"}
              onLoad={() => setLogoLoaded(true)}
              onError={() => setLogoFailed(true)}
            />
          )}
          {!logoReady && (
            <span className="text-[12px] font-semibold leading-none">
              {vm.initials}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleStar(vm.id);
          }}
          aria-label={vm.starred ? "Unstar" : "Star this conversation"}
          className={`absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-white flex items-center justify-center transition-opacity z-10 ${
            vm.starred
              ? "opacity-100 text-amber-400"
              : "opacity-0 group-hover:opacity-100 text-gray-300 hover:text-amber-400"
          }`}
        >
          {vm.starred ? icons.starFilledSm : icons.starOutlineSm}
        </button>
      </div>

      {/* ─── Two-line content: company · person, then the gist. ─── */}
      <div className="flex-1 min-w-0">
        {/* Line 1 — title (company, bold) · subtitle (person, faint) + dot. */}
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span
            className={`text-[13px] truncate shrink min-w-0 ${
              vm.hasUnread
                ? "font-semibold text-gray-900"
                : "font-medium text-gray-800"
            }`}
          >
            {vm.title}
          </span>
          {vm.subtitle && (
            <span className="text-[11px] text-gray-400 truncate shrink min-w-0">
              {vm.subtitle}
            </span>
          )}
          {/* Brand chip — the conversation-per-brand split makes brand first-class
              per row (customer × brand = one thread). shrink-0 so it stays whole
              while the name truncates. Hidden under a single-brand scope, where
              it would just repeat the active filter on every row. */}
          {showBrand && <BrandTag id={vm.primaryEntity} />}
          {vm.hasUnread && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-accent shrink-0"
              title="Unread inbound"
            />
          )}
        </div>
        {/* Line 2 — the AI gist, or an unsent-draft marker when one exists. */}
        {draft ? (
          <div className="text-[11px] truncate mt-0.5 flex items-center gap-1">
            <span className="font-semibold text-rose-600 shrink-0">Draft</span>
            {draft.attCount > 0 && (
              <span className="shrink-0 tabular-nums text-gray-400" aria-hidden="true">
                📎{draft.attCount}
              </span>
            )}
            <span className="text-gray-500 truncate">
              {draft.hasText
                ? draft.snippet
                : `${draft.attCount} file${draft.attCount > 1 ? "s" : ""} attached`}
            </span>
          </div>
        ) : (
          <div className="text-[12px] text-gray-500 truncate mt-0.5">
            {/* Preview line in the viewer's language — client words, so
                local detection gates the call (multilingual-inbox §4). */}
            {vm.gist === "—" ? vm.gist : <TranslatedText text={vm.gist} source="client" />}
          </div>
        )}
        {/* What the live layer left behind. A missed call is a JOB — red, with a
            circle to tick when it has been returned — so the row can actually be
            finished instead of merely filtered. An unanswered chat is HISTORY:
            the same red words, no circle, because there is nothing to tick off a
            visitor who already gave up. */}
        {decay && (
          <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
            {decay.line.kind === "callback" && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCallBack(decay.eventId);
                }}
                title="Called them back — tick it off"
                aria-label="Tick off: called back"
                className="shrink-0 w-3.5 h-3.5 rounded-full border border-red-300 text-red-600 flex items-center justify-center hover:bg-red-50"
              >
                <svg
                  width="9"
                  height="9"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2.5 6.3l2.4 2.4 4.6-5" />
                </svg>
              </button>
            )}
            <span className="text-[11px] text-red-600 font-medium truncate min-w-0">
              {decay.line.text}
            </span>
          </div>
        )}
        {/* Noise rescue (queue mode) — the AI put this in Noise; if it's a real
            message, one tap moves it back to To answer. Amber = "correct the
            AI", off the red alarm ladder. */}
        {onRescue && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRescue(vm.id);
            }}
            title="Not noise — move it back to To answer"
            className="mt-1 inline-flex items-center gap-1 h-6 px-2 text-[10px] font-medium rounded-md border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
          >
            Real message? → To answer
          </button>
        )}
      </div>

      {/* ─── Right column — time (red when overdue) over the channel icon. ─── */}
      <div className="shrink-0 flex flex-col items-end gap-1.5">
        <span
          className={`text-[11px] tabular-nums leading-none ${
            vm.overdue ? "text-red-600 font-semibold" : "text-gray-400 font-medium"
          }`}
          suppressHydrationWarning
          title={vm.timeTitle}
        >
          {vm.timeLabel}
        </span>
        <ChannelIcon channel={vm.channel} mode="icon" title="Latest channel" />
      </div>
    </div>
  );
});
