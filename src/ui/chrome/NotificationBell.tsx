"use client";

/* Chrome NotificationBell — small bell button in the header that surfaces
 * the notifications the `publishNotification` helper (src/lib/rule-
 * consumers.ts) writes to its queue. Until this surface existed, the
 * publisher was firing but operators never saw the output unless they
 * inspected localStorage.
 *
 * UI:
 *   - bell icon button matching the AI / settings button shape (w-7 h-7)
 *   - severity-coloured dot when there are unread notifications (last 24h)
 *   - count badge when >0 unread
 *   - click → popover anchored to the button with the latest 20 items
 *   - each row: severity pill · event name · body · relative time · jump
 *   - "Clear alerts" footer: two-tap confirm in place (click again to clear), no modal
 *
 * Live: subscribes to `subscribeToNotifications` so new dispatches
 * fan in within the same tab without a poll.
 *
 * Three sources, merged + ranked by severity then recency:
 *   1. Ops queue — browser-local `sprks.notification-queue.v1` (the WO
 *      rule-fired alerts; read-only here, writes via publishNotification /
 *      this surface's clear). Local-only, this device.
 *   2. Mentions — per-recipient `user_notifications` (Supabase, live), the
 *      "X mentioned you in a team note" pings.
 *   3. Situations — SHARED `situation_notifications` (Supabase, live): the
 *      company-wide "something needs me" conditions (overdue invoice, stuck
 *      shipment, inquiry awaiting reply) the always-on evaluator raises, each
 *      auto-RESOLVING when handled (resolved_at set → it drops live). Scoped
 *      to the operator's entity scope so an OJ alert never pings a BR desk.
 *
 * The bell stays mounted regardless of the current screen — operations
 * notifications are global. Permission gating happens at the publish
 * side, not here. */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  getDispatchedNotifications,
  subscribeToNotifications,
  SEVERITY_RANK,
  type DispatchedNotification,
} from "@/lib/rule-consumers";
import { useUserNotifications } from "@/ui/chrome/useUserNotifications";
import { useSituationNotifications } from "@/ui/chrome/useSituationNotifications";
import type { SituationSource } from "@/lib/supabase/situationsRepo";

type Severity = DispatchedNotification["severity"];

/* Unified bell row — merges the browser-local ops-alert queue (rule-fired)
   with the per-user Supabase notifications (mentions). Both render the same
   way; only the click target + read-source differ. */
type BellRow = {
  key: string;
  severity: Severity;
  title: string;
  body: string;
  at: number;
  unread: boolean;
  /** Small source tag (e.g. "Payment", "Shipment") — set for situation rows
   *  so the operator can tell sources apart; absent for ops/mention rows. */
  tag?: string;
  jumpLabel?: string;
  jumpHint?: string;
  onJump?: () => void;
};

const QUEUE_STORAGE_KEY = "sprks.notification-queue.v1";
const READ_AT_STORAGE_KEY = "sprks.notification-queue.read-at.v1";

function readLastReadAt(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(READ_AT_STORAGE_KEY);
    return raw ? parseInt(raw, 10) : 0;
  } catch {
    return 0;
  }
}

function writeLastReadAt(ts: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(READ_AT_STORAGE_KEY, String(ts));
  } catch {
    /* swallow */
  }
}

function fmtAgo(ts: number): string {
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return "just now";
  const min = Math.floor(diffMs / 60_000);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  return `${d}d ago`;
}

function severityTone(severity: DispatchedNotification["severity"]) {
  if (severity === "Urgent") {
    return { pill: "bg-red-50 text-red-700 border-red-200", dot: "bg-red-500" };
  }
  if (severity === "Attention") {
    return { pill: "bg-amber-50 text-amber-700 border-amber-200", dot: "bg-amber-500" };
  }
  return { pill: "bg-gray-100 text-gray-700 border-gray-200", dot: "bg-gray-400" };
}

/* Human label for a situation's source — shown as a small tag on the row so
   the operator can tell an overdue invoice from a stuck shipment at a glance. */
const SOURCE_LABEL: Record<SituationSource, string> = {
  wo: "Work order",
  inquiry: "Inquiry",
  payment: "Payment",
  movement: "Shipment",
  approval: "Approval",
};

/* ── "Clear alerts" two-tap confirm ──────────────────────────────────────
   Replaces the old confirmDialog modal. The footer button arms in place on
   click 1 ("Click again to clear" + a 4s gray countdown border) and clears
   on click 2. Mirrors the canonical DangerActionButton arm/flash timings
   (src/ui/shared/DangerActionButton.tsx) but keeps the small text-only
   footer button. The "Cleared" flash is gated on the clear actually
   succeeding — never a placebo success. */
const CLEAR_COOLDOWN_MS = 4000; // arm window — no 2nd click in 4s → reset, nothing happens
const CLEAR_DONE_FLASH_MS = 650; // "Cleared" closure flash, only after a real clear

const ClearedCheck = (
  <svg
    width="12"
    height="12"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    viewBox="0 0 16 16"
    aria-hidden
  >
    <path d="M3.5 8.5l3 3 6-6.5" />
  </svg>
);

/* Countdown border — same technique as DangerActionButton.CountdownBorder:
   an SVG rect tracing the button perimeter whose stroke depletes over the
   arm window, so the 4s confirm window visibly drains. */
function ClearCountdownBorder() {
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 w-full h-full"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      <rect
        x="1"
        y="1"
        width="98"
        height="98"
        rx="3.5"
        ry="3.5"
        fill="none"
        stroke="#4b5563"
        strokeWidth={2}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        pathLength={100}
        strokeDasharray={100}
        strokeDashoffset={0}
        style={{ animation: `clear-countdown ${CLEAR_COOLDOWN_MS}ms linear forwards` }}
      />
      <style>{`@keyframes clear-countdown { from { stroke-dashoffset: 0; } to { stroke-dashoffset: 100; } }`}</style>
    </svg>
  );
}

/* The footer "Clear alerts" button. `onClear` runs the real clear and returns
   true ONLY if it actually mutated storage + state; the "Cleared" flash shows
   only on true, so a swallowed storage failure can never paint a false
   success — the alerts simply stay visible instead. Unmounts when the popover
   closes, so the armed state resets naturally between opens. */
function ClearAlertsButton({
  disabled,
  onClear,
}: {
  disabled: boolean;
  onClear: () => boolean;
}) {
  const [armed, setArmed] = useState(false);
  const [firing, setFiring] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const reset = () => {
    setArmed(false);
    setFiring(false);
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };

  const handleClick = () => {
    if (firing || disabled) return;
    if (!armed) {
      // Click 1 — arm + start the auto-reset cooldown.
      setArmed(true);
      timer.current = window.setTimeout(reset, CLEAR_COOLDOWN_MS);
      return;
    }
    // Click 2 — clear FIRST; flash "Cleared" only if the clear truly happened.
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const ok = onClear();
    if (!ok) {
      reset(); // storage failed — no placebo success, alerts remain
      return;
    }
    setArmed(false);
    setFiring(true);
    timer.current = window.setTimeout(reset, CLEAR_DONE_FLASH_MS);
  };

  const label = firing
    ? "Cleared"
    : armed
      ? "Click again to clear"
      : "Clear alerts";
  const stateCls = firing
    ? "text-white border-gray-700 bg-gray-700 scale-[1.03]"
    : armed
      ? "text-gray-700 border-gray-300 bg-gray-100 scale-[1.03]"
      : "text-gray-500 border-gray-200 hover:text-gray-700 hover:bg-gray-50 hover:border-gray-300";

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled && !firing}
      title="Clears the local work-order alerts. Shared situations clear themselves once handled."
      className={
        "relative inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded border leading-none transition-all duration-150 disabled:opacity-40 disabled:hover:bg-white disabled:hover:border-gray-200 disabled:hover:text-gray-500 " +
        stateCls
      }
    >
      {firing && ClearedCheck}
      <span>{label}</span>
      {armed && !firing && <ClearCountdownBorder />}
    </button>
  );
}

export function NotificationBell({
  onNavigate,
  onOpenConversation,
}: {
  /** Hook into the chrome's navigate handler so notification rows are
   *  click-to-jump. Optional — when absent the popover renders rows
   *  read-only. */
  onNavigate?: (id: string, filter?: string) => void;
  /** Open a specific conversation (by legacy id) — used by team-note
   *  mention notifications to deep-link the inbox onto the thread. */
  onOpenConversation?: (conversationLegacyId: string) => void;
} = {}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<DispatchedNotification[]>([]);
  const [lastReadAt, setLastReadAt] = useState<number>(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  /* Per-user notifications (mentions) — Supabase-backed, live. */
  const {
    items: userItems,
    unreadCount: userUnread,
    markAllRead: markUserRead,
  } = useUserNotifications();

  /* Shared situations — Supabase-backed, live, auto-resolving. Already
     filtered to this operator's entity scope by the hook. */
  const { items: situationItems, openCount: situationOpen } =
    useSituationNotifications();

  /* NOTE on cross-source de-dup during the transition (client WO scanner +
     server evaluator both live): the duplicate is hidden in RENDER only (the
     opsItems filter below), NOT erased from the local queue. We deliberately do
     NOT delete the matching local queue entry, because the client scanner uses
     that keyed entry as its OWN dedupe/escalation state — erasing it would make
     the scanner treat the WO as brand-new on its next pass and re-fire the
     push/email/WhatsApp channels every cycle. The client scanner already
     self-resolves its local entry when the WO settles (its reconcileSituations
     on settled/delta), so the keyed state is correctly owned by the scanner
     until it is RETIRED (the brief's later piece) — at which point this whole
     dual-run dedup disappears. Hiding-not-erasing is the correct seam. */

  /* Initial load + live subscription. */
  useEffect(() => {
    setItems(getDispatchedNotifications());
    setLastReadAt(readLastReadAt());
    const unsub = subscribeToNotifications(() => {
      setItems(getDispatchedNotifications());
    });
    /* Also listen to cross-tab storage events for the queue itself. */
    const onStorage = (e: StorageEvent) => {
      if (e.key === QUEUE_STORAGE_KEY) {
        setItems(getDispatchedNotifications());
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }
    return () => {
      unsub();
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }, []);

  /* Click-away to close. */
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!popoverRef.current || !buttonRef.current) return;
      const t = e.target as Node;
      if (popoverRef.current.contains(t) || buttonRef.current.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  /* Mark read on open — ops queue (local timestamp) + user notifications
     (Supabase is_read). */
  useEffect(() => {
    if (open) {
      const now = Date.now();
      setLastReadAt(now);
      writeLastReadAt(now);
      markUserRead();
    }
  }, [open, markUserRead]);

  /* Only ops rows whose in-app channel is on are shown. A situation can be
     tracked in the queue for dedup with the in-app channel off (e.g. a
     push-only rule); those persist their state but never surface here.

     Cross-source de-dup: while the server-side evaluator is being rolled out
     the browser's client WO scanner still publishes the SAME conditions into
     the local ops queue (both key the same SITUATION on "wo-alert:<id>").
     Without de-dup the bell would show + count the same overdue WO twice —
     once from the local queue, once from the shared situation row. The shared
     situation row is the durable, company-wide source of truth, so it WINS:
     drop an ops row only when its dedupeKey matches a situation's dedupeKey.

     De-dup on dedupeKey (NOT jumpTo): a keyless one-off ops event — an
     approval-waiting, QC-fail, or lost-stone alert — links to the same
     "wo:<entity>:<id>" jump but is a DISTINCT notification, not a duplicate of
     the time-based "wo-alert:<id>" situation. Matching on jumpTo would wrongly
     hide those; matching on dedupeKey only collapses the genuinely-same
     situation. RENDER-only (we don't erase the local queue entry — see the note
     above: that's the client scanner's own dedupe state). No-op once the client
     WO scanner is retired. */
  const opsItems = useMemo(() => {
    const inApp = items.filter((n) => n.channels?.inApp !== false);
    const situationKeys = new Set(
      situationItems.map((s) => s.dedupeKey).filter((k): k is string => !!k),
    );
    return inApp.filter((n) => !(n.dedupeKey && situationKeys.has(n.dedupeKey)));
  }, [items, situationItems]);

  /* Merge ops-alerts + per-user mentions + shared situations into one list,
     ranked by severity (Urgent first) then recency. */
  const rows = useMemo<BellRow[]>(() => {
    const opsRows: BellRow[] = opsItems.map((n) => {
      const target = resolveJumpTarget(n.jumpTo);
      return {
        key: `ops:${n.id}`,
        severity: n.severity,
        title: n.event,
        body: n.body,
        at: n.dispatchedAt,
        unread: n.dispatchedAt > lastReadAt,
        jumpLabel: target?.label,
        jumpHint: !target && n.jumpTo ? n.jumpTo : undefined,
        onJump:
          target && onNavigate
            ? () => onNavigate(target.routeId, target.filter)
            : undefined,
      };
    });
    const userRows: BellRow[] = userItems.map((n) => {
      /* A per-user notification is clickable when it names a thread. Prefer the
         legacy CV- id and fall back to the conversation uuid: the inbox resolves
         either (openConversation → resolveConversationRef), and rows written
         server-side — the live-chat arrival trigger — carry a uuid always and a
         legacy id only when the thread has one. Without the fallback those rows
         would render as a dead entry with nowhere to go. */
      const convRef = n.conversationLegacyId ?? n.conversationId;
      const isChat = n.kind === "livechat_arrival";
      return {
        key: `user:${n.id}`,
        severity: "Attention" as Severity,
        title: n.title,
        body: n.body ?? "",
        at: new Date(n.createdAt).getTime(),
        unread: !n.isRead,
        /* Tagged so a waiting website visitor is distinguishable at a glance
           from a teammate's mention — they need very different reactions. */
        tag: isChat ? "Website chat" : undefined,
        jumpLabel: convRef ? (isChat ? "Open the chat" : "Open conversation") : undefined,
        onJump:
          convRef && onOpenConversation ? () => onOpenConversation(convRef) : undefined,
      };
    });
    /* Situation rows — an OPEN situation is always "unread" in the dot sense:
       it's a live condition needing attention, not a message you silence by
       reading. It clears only when the evaluator resolves it (resolved_at →
       the hook drops it). Jump via the same resolveJumpTarget pattern. */
    const situationRows: BellRow[] = situationItems.map((s) => {
      const target = resolveJumpTarget(s.jumpTo);
      return {
        key: `sit:${s.id}`,
        severity: s.severity,
        title: s.title,
        body: s.body ?? "",
        at: new Date(s.createdAt).getTime(),
        unread: true,
        tag: SOURCE_LABEL[s.source],
        jumpLabel: target?.label,
        jumpHint: !target && s.jumpTo ? s.jumpTo : undefined,
        onJump:
          target && onNavigate
            ? () => onNavigate(target.routeId, target.filter)
            : undefined,
      };
    });
    return [...opsRows, ...userRows, ...situationRows]
      /* Urgent floats to the top (highest SEVERITY_RANK first), then newest. */
      .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || b.at - a.at)
      .slice(0, 20);
  }, [
    opsItems,
    userItems,
    situationItems,
    lastReadAt,
    onNavigate,
    onOpenConversation,
  ]);

  const totalCount = opsItems.length + userItems.length + situationItems.length;
  /* Badge = unread mentions + new ops alerts + every OPEN situation. Situations
     stay counted while open (they don't clear on bell-open — only on resolve),
     so the badge reflects real open items, per the shared-bell design. */
  const unreadCount =
    opsItems.reduce((c, n) => c + (n.dispatchedAt > lastReadAt ? 1 : 0), 0) +
    userUnread +
    situationOpen;
  const topSeverity: Severity | null = useMemo(() => {
    const unread = rows.filter((r) => r.unread);
    if (unread.length === 0) return null;
    if (unread.some((r) => r.severity === "Urgent")) return "Urgent";
    if (unread.some((r) => r.severity === "Attention")) return "Attention";
    return "Routine";
  }, [rows]);

  /* Clear only the VISIBLE ops rows. Returns true only after the storage
     mutation + dispatch + state update all complete, so the button's
     "Cleared" flash can be gated on a real clear (never a placebo). */
  const clearOpsNotifications = (): boolean => {
    if (opsItems.length === 0) return false;
    if (typeof window === "undefined") return false;
    try {
      /* Keep two kinds of hidden rows whose removal would corrupt dedupe
         state + re-fire channels:
           1. in-app-off rows — push/email-only situations, never shown here
              but tracked in the queue for dedup.
           2. rows whose dedupeKey a SERVER situation currently covers — hidden
              by the cross-source dedup filter (not visible), and they ARE the
              client scanner's own dedupe/escalation state; wiping them makes
              the next scan treat the WO as new and re-fire push/email. */
      const serverHeldKeys = new Set(
        situationItems.map((s) => s.dedupeKey).filter((k): k is string => !!k),
      );
      const kept = getDispatchedNotifications().filter(
        (n) =>
          n.channels?.inApp === false ||
          (!!n.dedupeKey && serverHeldKeys.has(n.dedupeKey)),
      );
      if (kept.length > 0) {
        window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(kept));
      } else {
        window.localStorage.removeItem(QUEUE_STORAGE_KEY);
      }
      window.dispatchEvent(new Event("sprks-notification-dispatched"));
      setItems(kept);
      return true;
    } catch {
      return false; // storage blocked/quota — leave queue + UI intact, no fake "Cleared"
    }
  };

  const dotClass = topSeverity ? severityTone(topSeverity).dot : "";

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative w-7 h-7 rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-700 flex items-center justify-center shrink-0 transition-colors"
        aria-label={
          unreadCount > 0
            ? `${unreadCount} notification${unreadCount === 1 ? "" : "s"}`
            : "Notifications"
        }
        title={
          unreadCount > 0
            ? `${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}`
            : "Notifications"
        }
      >
        <svg
          width={14}
          height={14}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span
            className={
              "absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full text-white text-[9px] font-bold flex items-center justify-center tabular-nums shadow-sm " +
              dotClass
            }
            aria-hidden="true"
          >
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 top-9 w-[380px] max-h-[480px] bg-white border border-gray-200 rounded-lg shadow-2xl flex flex-col"
          style={{ zIndex: 9050 }}
        >
          <div className="px-3 py-2 border-b border-gray-100 flex items-center justify-between shrink-0">
            <div className="text-[12px] font-semibold text-gray-800">
              Notifications
              {totalCount > 0 && (
                <span className="ml-1.5 text-[10px] font-normal text-gray-500 tabular-nums">
                  ({totalCount})
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-gray-400 hover:text-gray-700 text-[16px] leading-none w-5 h-5 flex items-center justify-center rounded hover:bg-gray-50"
              aria-label="Close"
            >
              ×
            </button>
          </div>

          <div className="flex-1 overflow-y-auto">
            {rows.length === 0 ? (
              <EmptyState />
            ) : (
              <ul className="divide-y divide-gray-100">
                {rows.map((r) => {
                  const tone = severityTone(r.severity);
                  const clickable = !!r.onJump;
                  const handleClick = () => {
                    if (!r.onJump) return;
                    setOpen(false);
                    r.onJump();
                  };
                  return (
                    <li
                      key={r.key}
                      onClick={clickable ? handleClick : undefined}
                      className={
                        "px-3 py-2.5 transition-colors " +
                        (clickable
                          ? "hover:bg-gray-50 cursor-pointer"
                          : "hover:bg-gray-50/60") +
                        (r.unread ? " bg-blue-50/30" : "")
                      }
                    >
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={
                              "text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 " +
                              tone.pill
                            }
                          >
                            {r.severity}
                          </span>
                          {r.tag && (
                            <span className="text-[9px] font-medium uppercase tracking-wider text-gray-400 truncate">
                              {r.tag}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                          {fmtAgo(r.at)}
                        </span>
                      </div>
                      <div className="text-[12px] font-medium text-gray-800 leading-snug">
                        {r.title}
                      </div>
                      <div className="text-[11px] text-gray-600 leading-snug mt-0.5">
                        {r.body}
                      </div>
                      {r.jumpLabel && (
                        <div className="text-[10px] text-gray-500 font-medium mt-1 truncate">
                          → {r.jumpLabel}
                        </div>
                      )}
                      {r.jumpHint && (
                        <div className="text-[10px] text-gray-400 font-mono mt-1 truncate">
                          → {r.jumpHint}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="px-3 py-2 border-t border-gray-100 flex items-center justify-between shrink-0">
            <div className="text-[10px] text-gray-400 leading-tight">
              {situationItems.length > 0
                ? `${situationItems.length} open · clears when handled`
                : `Showing ${rows.length} of ${totalCount}`}
            </div>
            <ClearAlertsButton
              disabled={opsItems.length === 0}
              onClear={clearOpsNotifications}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* Resolve a payload.jumpTo string into a SPRKS route id the chrome
 * navigate handler understands, plus a human label for the row. Known
 * forms today:
 *   - "wo:<entity>:<id>"      → that entity's Work Orders surface
 *                               (br-wo / oj-wo / gd-wo), filtered to the WO.
 *                               BR opens the WO drawer directly.
 *   - "wo:<id>"               → legacy form (no entity) → BR Work Orders.
 *                               Kept so notifications queued before the
 *                               entity-aware payload still resolve.
 *   - "inquiry:<entity>:<id>" → the Inquiries pipeline (sf-pipe), filtered
 *                               to the inquiry. Entity is carried for parity +
 *                               future per-entity inquiry views; the pipeline
 *                               is currently a single Desk surface, and the
 *                               filter token targets the card.
 *   - "doc:<entity>:<docNo>"  → that entity's Movements surface
 *                               (br/oj/gd-movements). A movement (shipment /
 *                               transfer) lives on the Movements board, so a
 *                               stuck-shipment situation lands the operator
 *                               there. (The board has no per-card deep-focus;
 *                               the docNo is carried for parity + future use.)
 *   - "invoice:<entity>:<docNo>" → that entity's Documents surface
 *                               (br/oj/gd-docs) with the "overdue" view armed.
 *                               A receivable that isn't a movement lives on the
 *                               Documents screen (NOT the Movements board), and
 *                               Documents' navFilter understands the "overdue"
 *                               token (groupForFilter → consignments/sales,
 *                               status === "Overdue"). Used by the overdue-
 *                               invoice situation source.
 *   - "<route-id>"            → bare nav id, used directly
 *
 * Unknown forms fall back to the raw mono-font hint (caller renders
 * the row as non-clickable). Add new cases as deep-link contracts ship. */
function resolveJumpTarget(jumpTo: string | undefined): { routeId: string; filter?: string; label: string } | null {
  if (!jumpTo) return null;
  if (jumpTo.startsWith("wo:")) {
    const rest = jumpTo.slice("wo:".length);
    const sep = rest.indexOf(":");
    if (sep > 0) {
      const entity = rest.slice(0, sep);
      const id = rest.slice(sep + 1);
      if (entity === "br" || entity === "oj" || entity === "gd") {
        return { routeId: `${entity}-wo`, filter: id, label: `Open WO ${id}` };
      }
    }
    /* Legacy "wo:<id>" (no entity) — default to BR, prior behaviour. */
    return { routeId: "br-wo", filter: rest, label: `Open WO ${rest}` };
  }
  if (jumpTo.startsWith("inquiry:")) {
    const rest = jumpTo.slice("inquiry:".length);
    const sep = rest.indexOf(":");
    /* Inquiries is one Desk pipeline (sf-pipe), not per-entity, so the entity
       prefix is parsed but the route is shared; the filter targets the card.
       Accept both "inquiry:<entity>:<id>" and bare "inquiry:<id>". */
    const id = sep > 0 ? rest.slice(sep + 1) : rest;
    if (id) return { routeId: "sf-pipe", filter: id, label: `Open inquiry ${id}` };
    return null;
  }
  if (jumpTo.startsWith("doc:")) {
    const rest = jumpTo.slice("doc:".length);
    const sep = rest.indexOf(":");
    if (sep > 0) {
      const entity = rest.slice(0, sep);
      const docNo = rest.slice(sep + 1);
      if ((entity === "br" || entity === "oj" || entity === "gd") && docNo) {
        return {
          routeId: `${entity}-movements`,
          filter: docNo,
          label: `Open ${docNo}`,
        };
      }
    }
    return null;
  }
  if (jumpTo.startsWith("invoice:")) {
    /* An overdue receivable lives on the Documents screen, not the Movements
       board. Route to the entity's Documents surface with NO nav filter: the
       Documents "overdue" token filters to status === "Overdue" exactly (and
       opens the consignments tab), but the evaluator flags ANY committed
       receivable whose open balance is past due — including ones whose UI
       status is "Sent" or "Final" — so the "overdue" filter would HIDE the
       very invoice the row names. Landing on the unfiltered entity Documents
       list always shows it; the row label names the doc number. */
    const rest = jumpTo.slice("invoice:".length);
    const sep = rest.indexOf(":");
    if (sep > 0) {
      const entity = rest.slice(0, sep);
      const docNo = rest.slice(sep + 1);
      if ((entity === "br" || entity === "oj" || entity === "gd") && docNo) {
        // Label "in Documents" (not "Open <docNo>") — the Documents screen has
        // no per-doc deep-focus through this nav path, so the row lands the
        // operator on that entity's Documents list (where the named invoice is
        // visible) rather than selecting the doc. Honest about what the click does.
        return { routeId: `${entity}-docs`, label: `Open ${docNo} in Documents` };
      }
    }
    return null;
  }
  if (/^[a-z][a-z0-9-]*$/.test(jumpTo)) {
    return { routeId: jumpTo, label: `Open ${jumpTo}` };
  }
  return null;
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center py-10 px-6 text-center">
      <div className="text-[24px] mb-2 opacity-40">🔔</div>
      <div className="text-[12px] font-medium text-gray-500 mb-1">
        Nothing needs you right now
      </div>
      <div className="text-[11px] text-gray-400 leading-relaxed max-w-[260px]">
        This is your one place for anything needing attention — overdue
        invoices, stuck shipments, inquiries awaiting a reply, team mentions.
        Items appear here and clear themselves once handled.
      </div>
    </div>
  );
}
