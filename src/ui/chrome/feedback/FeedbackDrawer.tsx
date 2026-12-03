"use client";

/* ═══ FeedbackDrawer — saved pins queue + triage inbox (v4) ═══

   v4 is a clarity pass on the v3 drawer:
   - Status chips collapse to Open / Resolved (Open = open + needs_review;
     Resolved = resolved + dismissed). Internal statuses unchanged — the
     per-row pill still distinguishes "Needs review" / "Resolved" /
     "Dismissed". The filter just buckets them.
   - Author filter retired (only Ben uses pins today).
   - Kind filter retired (Frontend / Backend classification removed from UI).
   - Per-row KindToggle retired.
   - Close-note composer retired — Resolve / Dismiss are one-click.
   - "Copy N for Claude" footer button retired — `/pins` reads the live API
     now. */

import { useEffect, useMemo, useRef, useState } from "react";
import { useFeedback } from "./FeedbackProvider";
import { formatRelative, findElementByAnchorText } from "./utils";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import { getUser } from "@/data/users";
import type { Pin, PinStatus, PinStatusFilter } from "./types";

/** Spawn a transient flash outline around a target element. Removes itself
    after the animation completes. Used by the Jump button. */
function flashElement(el: Element) {
  const rect = el.getBoundingClientRect();
  const flash = document.createElement("div");
  flash.setAttribute("data-feedback-ui", "flash");
  flash.style.cssText = [
    "position:fixed",
    `left:${rect.left - 4}px`,
    `top:${rect.top - 4}px`,
    `width:${rect.width + 8}px`,
    `height:${rect.height + 8}px`,
    "border:3px solid #f59e0b",
    "border-radius:6px",
    "pointer-events:none",
    "z-index:9999",
    "box-shadow:0 0 0 2px rgba(245,158,11,0.2),0 0 16px rgba(245,158,11,0.4)",
    "animation:feedbackFlash 2s ease-out forwards",
  ].join(";");
  document.body.appendChild(flash);
  window.setTimeout(() => {
    flash.remove();
  }, 2100);
}

/** Status filter chip key — v4 buckets {open, needs_review} as "open"
    and {resolved, dismissed} as "resolved". */
type StatusBucket = "open" | "resolved";

function statusMatchesBucket(s: PinStatus, bucket: StatusBucket): boolean {
  if (bucket === "open") return s === "open" || s === "needs_review";
  return s === "resolved" || s === "dismissed";
}

export function FeedbackDrawer() {
  const {
    pins,
    isDrawerOpen,
    closeDrawer,
    deletePin,
    clearAll,
    clearClosed,
    setPinStatus,
    statusFilter,
    screenFilter,
    setStatusFilter,
    setScreenFilter,
    focusedPinId,
    anchorLostIds,
    anchorsRenderedCount,
    reAnchor,
    activeScreen,
    navigateToScreen,
  } = useFeedback();
  const toast = useToast();

  const listRef = useRef<HTMLUListElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  /* Merge picker — when set, the drawer body is replaced with a list of
     other live pins the user can pick to merge `mergePickerFor` into.
     Replaces the v1 window.prompt() seq-typing flow. */
  const [mergePickerFor, setMergePickerFor] = useState<Pin | null>(null);

  /* Map the legacy 4-state PinStatusFilter onto the v4 2-bucket model.
     `open` and `needs_review` from before become the "open" bucket;
     `resolved` and `dismissed` become "resolved"; `all` defaults to
     "open" (the safer choice — show the queue). */
  const currentBucket: StatusBucket =
    statusFilter === "resolved" || statusFilter === "dismissed"
      ? "resolved"
      : "open";

  /* When the drawer opens with a focusedPinId, scroll that row into view
     and apply a brief highlight ring so the user sees where they landed. */
  useEffect(() => {
    if (!isDrawerOpen || !focusedPinId) return;
    const row = rowRefs.current.get(focusedPinId);
    if (!row) return;
    row.scrollIntoView({ behavior: "smooth", block: "center" });
    row.classList.add("feedback-pin-focus-flash");
    const t = window.setTimeout(() => {
      row.classList.remove("feedback-pin-focus-flash");
    }, 1500);
    return () => window.clearTimeout(t);
  }, [isDrawerOpen, focusedPinId]);

  /* Apply filters. Sort: live (open + needs_review) by newest first,
     then closed (resolved + dismissed) by most-recently-closed. */
  const filtered = useMemo(() => {
    const list = pins.filter((p) => {
      if (!statusMatchesBucket(p.status, currentBucket)) return false;
      if (screenFilter !== "all" && p.screenId !== screenFilter) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      const aLive = a.status === "open" || a.status === "needs_review" ? 1 : 0;
      const bLive = b.status === "open" || b.status === "needs_review" ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      const aTs = aLive ? a.createdAt : (a.closedAt ?? a.createdAt);
      const bTs = bLive ? b.createdAt : (b.closedAt ?? b.createdAt);
      return bTs - aTs;
    });
  }, [pins, currentBucket, screenFilter]);

  /* Split into anchor-lost (live pins whose stored selector + signature
     don't resolve on the current screen) and the rest. */
  const { lostPins, restPins } = useMemo(() => {
    const lost: Pin[] = [];
    const rest: Pin[] = [];
    for (const p of filtered) {
      if (anchorLostIds.has(p.id)) lost.push(p);
      else rest.push(p);
    }
    return { lostPins: lost, restPins: rest };
  }, [filtered, anchorLostIds]);

  const screenOptions = useMemo(() => {
    const ids = new Set<string>();
    pins.forEach((p) => ids.add(p.screenId));
    return Array.from(ids);
  }, [pins]);

  /* The Open chip count matches the header [N] badge: both count
     open + needs_review (the "live" bucket). */
  const openCount = pins.filter(
    (p) => p.status === "open" || p.status === "needs_review",
  ).length;
  const resolvedCount = pins.filter(
    (p) => p.status === "resolved" || p.status === "dismissed",
  ).length;

  if (!isDrawerOpen) return null;

  const handleClear = () => {
    if (pins.length === 0) return;
    confirmDialog({
      title: `Clear all ${pins.length} pin${pins.length === 1 ? "" : "s"}?`,
      body: "This cannot be undone.",
      tone: "red",
      confirmLabel: "Clear all",
      onConfirm: () => {
        clearAll();
        toast.show("All pins cleared", "info");
      },
    });
  };

  const handleClearClosed = () => {
    if (resolvedCount === 0) return;
    confirmDialog({
      title: `Remove ${resolvedCount} closed pin${resolvedCount === 1 ? "" : "s"} (resolved + dismissed)?`,
      body: "Active pins stay put. This cannot be undone.",
      tone: "red",
      confirmLabel: "Remove",
      onConfirm: () => {
        clearClosed();
        toast.show(
          `Cleared ${resolvedCount} closed pin${resolvedCount === 1 ? "" : "s"}`,
          "success",
        );
      },
    });
  };

  const handleJump = (pin: Pin) => {
    const tryFindAndScroll = () => {
      let el: Element | null = null;
      try {
        el = document.querySelector(pin.elementSelector);
      } catch {
        el = null;
      }
      /* Text-content fallback — try to recover the anchor when the
         stored CSS selector misses but the user-visible text is still
         on the page. Same logic the markers use to suppress false-
         positive anchor-lost flags. */
      if (!el && pin.elementText) {
        el = findElementByAnchorText(pin.elementText);
      }
      if (!el) {
        const hint = pin.elementText
          ? `Anchor lost on ${pin.screenLabel ?? pin.screenId} — pinned "${pin.elementText.slice(0, 60)}". Use Re-anchor to point it at the current element.`
          : `Anchor lost on ${pin.screenLabel ?? pin.screenId}. Use Re-anchor to point it at the current element.`;
        toast.show(hint, "warn");
        return;
      }
      window.requestAnimationFrame(() => {
        el!.scrollIntoView({ behavior: "smooth", block: "center" });
        window.setTimeout(() => flashElement(el!), 250);
      });
    };

    closeDrawer();

    if (pin.screenId && pin.screenId !== activeScreen && navigateToScreen) {
      navigateToScreen(pin.screenId);
      window.setTimeout(tryFindAndScroll, 350);
      return;
    }

    window.requestAnimationFrame(tryFindAndScroll);
  };

  const handleResolve = (pin: Pin) => {
    setPinStatus(pin.id, "resolved");
    toast.show(`Pin #${pin.seq} resolved`, "success");
  };

  const handleDismiss = (pin: Pin) => {
    setPinStatus(pin.id, "dismissed");
    toast.show(`Pin #${pin.seq} dismissed`, "info");
  };

  const handleReopen = (pin: Pin) => {
    setPinStatus(pin.id, "open");
    toast.show(`Pin #${pin.seq} reopened`, "info");
  };

  const handleReAnchor = (pin: Pin) => {
    reAnchor(pin.id);
    toast.show(
      `Re-anchor #${pin.seq} — click the new target on screen, Esc to cancel`,
      "info",
    );
  };

  const handleMarkDuplicate = (pin: Pin) => {
    /* Open the styled picker. The picker itself enforces "no merging
       into yourself" / "no live targets" via the candidate filter. */
    const candidates = pins.filter(
      (p) =>
        p.id !== pin.id &&
        (p.status === "open" || p.status === "needs_review"),
    );
    if (candidates.length === 0) {
      toast.show("No other live pins to merge into.", "warn");
      return;
    }
    setMergePickerFor(pin);
  };

  const confirmMerge = (source: Pin, target: Pin) => {
    setPinStatus(
      source.id,
      "dismissed",
      `Duplicate of #${target.seq} — ${target.transcript.slice(0, 60)}${target.transcript.length > 60 ? "…" : ""}`,
    );
    toast.show(`Pin #${source.seq} merged into #${target.seq}`, "success");
    setMergePickerFor(null);
  };

  const setBucket = (b: StatusBucket) => {
    /* Persist as the canonical "open" / "resolved" — internal model is
       unchanged but the persisted filter is the bucket key. */
    setStatusFilter(b as PinStatusFilter);
  };

  return (
    <>
      <style>{`
@keyframes feedbackFlash {
  0%   { opacity: 1; transform: scale(1); }
  40%  { opacity: 0.85; transform: scale(1.04); }
  100% { opacity: 0; transform: scale(1.01); }
}
@keyframes feedbackDrawerIn {
  from { transform: translateX(20px); opacity: 0; }
  to   { transform: translateX(0); opacity: 1; }
}
.feedback-pin-clamp {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.feedback-pin-focus-flash {
  box-shadow: inset 3px 0 0 #f59e0b;
  background-color: rgba(254, 243, 199, 0.5);
  transition: box-shadow 1.2s ease-out, background-color 1.2s ease-out;
}
      `}</style>

      {/* Backdrop */}
      <div
        data-feedback-ui="drawer-backdrop"
        className="fixed inset-0"
        style={{ zIndex: 9200, backgroundColor: "rgba(0, 0, 0, 0.35)" }}
        onClick={closeDrawer}
        aria-hidden="true"
      />

      {/* Drawer panel */}
      <aside
        data-feedback-ui="drawer"
        role="dialog"
        aria-label="Feedback pins queue"
        className="fixed top-0 right-0 h-full w-[420px] bg-white shadow-2xl border-l border-gray-200 flex flex-col"
        style={{ zIndex: 9201, animation: "feedbackDrawerIn .2s ease-out" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex items-center gap-2">
            <span>📍 Feedback Pins</span>
            <span className="text-[11px] font-normal text-gray-500 tabular-nums">
              ({openCount} open · {pins.length} total)
            </span>
          </div>
          <button
            type="button"
            onClick={closeDrawer}
            aria-label="Close drawer"
            data-feedback-ui="drawer-close"
            className="w-6 h-6 flex items-center justify-center text-gray-400 hover:text-gray-700 text-[18px] leading-none rounded hover:bg-gray-50"
          >
            ×
          </button>
        </div>

        {/* Filter bar — v4: 2 status chips + screen dropdown only */}
        <div className="px-4 py-2.5 border-b border-gray-200 flex items-center gap-2 shrink-0 bg-gray-50/60">
          <StatusBucketChips
            bucket={currentBucket}
            openCount={openCount}
            resolvedCount={resolvedCount}
            onChange={setBucket}
          />
          <ScreenFilter
            value={screenFilter}
            onChange={setScreenFilter}
            optionIds={screenOptions}
          />
        </div>

        {/* "No markers on this screen" banner — fires only when there
            ARE live pins for this screen but NONE of them rendered as
            on-canvas markers. */}
        {anchorsRenderedCount === 0 && anchorLostIds.size > 0 && (
          <div
            data-feedback-ui="anchor-lost-banner"
            className="px-4 py-2 border-b border-amber-200 bg-yellow-100 flex items-center gap-2 shrink-0"
          >
            <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-900">
              Anchors moved
            </span>
            <span className="text-[11px] text-amber-900 leading-tight flex-1">
              {anchorLostIds.size} pin{anchorLostIds.size === 1 ? "" : "s"} on
              this screen need re-anchoring.
            </span>
            <button
              type="button"
              onClick={() => {
                const el = document.querySelector(
                  '[data-feedback-ui="anchor-lost-pile"]',
                );
                el?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              className="shrink-0 px-2 py-1 text-[10px] rounded border border-amber-400 bg-white hover:bg-amber-50 text-amber-900 font-medium leading-none"
            >
              Show
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {mergePickerFor ? (
            <MergePicker
              source={mergePickerFor}
              candidates={pins.filter(
                (p) =>
                  p.id !== mergePickerFor.id &&
                  (p.status === "open" || p.status === "needs_review"),
              )}
              onPick={(target) => confirmMerge(mergePickerFor, target)}
              onCancel={() => setMergePickerFor(null)}
            />
          ) : filtered.length === 0 ? (
            <EmptyState hasAny={pins.length > 0} bucket={currentBucket} />
          ) : (
            <>
              {/* Anchor-lost pile — live pins whose stored anchor doesn't
                  resolve on the current screen. */}
              {lostPins.length > 0 && (
                <div
                  className="border-b border-amber-200 bg-amber-50"
                  data-feedback-ui="anchor-lost-pile"
                >
                  <div className="px-4 py-2 flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider rounded px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300">
                      ⚠ Anchor lost · {lostPins.length}
                    </span>
                    <span className="text-[10px] text-amber-800 leading-tight">
                      Click Re-anchor on each row, then pick the new target.
                    </span>
                  </div>
                  <ul className="divide-y divide-amber-100">
                    {lostPins.map((pin) => (
                      <PinRow
                        key={pin.id}
                        pin={pin}
                        rowRef={(el) => {
                          if (el) rowRefs.current.set(pin.id, el);
                          else rowRefs.current.delete(pin.id);
                        }}
                        onJump={() => handleJump(pin)}
                        onResolve={() => handleResolve(pin)}
                        onDismiss={() => handleDismiss(pin)}
                        onReopen={() => handleReopen(pin)}
                        onDelete={() => deletePin(pin.id)}
                        onMarkDuplicate={() => handleMarkDuplicate(pin)}
                        anchorLost
                        onReAnchor={() => handleReAnchor(pin)}
                      />
                    ))}
                  </ul>
                </div>
              )}

              {/* Normal pin list — anchors resolved cleanly. */}
              {restPins.length > 0 ? (
                <ul ref={listRef} className="divide-y divide-gray-100">
                  {restPins.map((pin) => (
                    <PinRow
                      key={pin.id}
                      pin={pin}
                      rowRef={(el) => {
                        if (el) rowRefs.current.set(pin.id, el);
                        else rowRefs.current.delete(pin.id);
                      }}
                      onJump={() => handleJump(pin)}
                      onResolve={() => handleResolve(pin)}
                      onDismiss={() => handleDismiss(pin)}
                      onReopen={() => handleReopen(pin)}
                      onDelete={() => deletePin(pin.id)}
                      onMarkDuplicate={() => handleMarkDuplicate(pin)}
                    />
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>

        {/* Footer — primary safe action "Clear closed (N)" + secondary
            "Clear all" for the rare nuke-everything case. Both confirm. */}
        <div className="px-4 py-3 border-t border-gray-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={handleClearClosed}
            disabled={resolvedCount === 0}
            data-feedback-ui="drawer-clear-closed"
            title={
              resolvedCount === 0
                ? "No closed pins to clear"
                : `Remove ${resolvedCount} resolved + dismissed pin${resolvedCount === 1 ? "" : "s"}. Active pins stay.`
            }
            className="px-3 py-1.5 text-[11px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-700 disabled:text-gray-300 disabled:hover:bg-transparent leading-none font-medium"
          >
            Clear closed {resolvedCount > 0 ? `(${resolvedCount})` : ""}
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={pins.length === 0}
            data-feedback-ui="drawer-clear"
            title="Wipe every pin — including active ones. Use with caution."
            className="px-3 py-1.5 text-[11px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-500 disabled:text-gray-300 leading-none"
          >
            Clear all
          </button>
        </div>
      </aside>
    </>
  );
}

/* ─── Merge picker — pick which open pin this one is a duplicate of ─── */

function MergePicker({
  source,
  candidates,
  onPick,
  onCancel,
}: {
  source: Pin;
  candidates: Pin[];
  onPick: (target: Pin) => void;
  onCancel: () => void;
}) {
  /* Esc closes the picker — matches the rest of the drawer's a11y. */
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onCancel]);

  const sourcePreview =
    source.transcript.length > 90
      ? source.transcript.slice(0, 87) + "…"
      : source.transcript;

  return (
    <div
      data-feedback-ui="merge-picker"
      className="flex flex-col h-full bg-white"
    >
      {/* Header — context for what's being merged */}
      <div className="px-4 py-3 border-b border-gray-200 bg-gray-50 shrink-0">
        <div className="flex items-center gap-2 mb-1.5">
          <span className="inline-flex items-center justify-center text-[10px] font-semibold rounded-full w-5 h-5 bg-gray-200 text-gray-700">
            {source.seq}
          </span>
          <span className="text-[11px] font-semibold text-gray-700 uppercase tracking-wider">
            Mark as duplicate of…
          </span>
          <button
            type="button"
            onClick={onCancel}
            data-feedback-ui="merge-picker-cancel"
            className="ml-auto text-[11px] text-gray-500 hover:text-gray-700 leading-none px-1.5 py-0.5 rounded hover:bg-gray-100"
            title="Cancel (Esc)"
          >
            Cancel
          </button>
        </div>
        <div className="text-[11px] text-gray-600 italic leading-snug pl-7">
          "{sourcePreview}"
        </div>
      </div>

      {/* Candidate list */}
      <ul className="flex-1 overflow-y-auto divide-y divide-gray-100">
        {candidates.map((pin) => {
          const preview =
            pin.transcript.length > 110
              ? pin.transcript.slice(0, 107) + "…"
              : pin.transcript;
          return (
            <li key={pin.id}>
              <button
                type="button"
                onClick={() => onPick(pin)}
                data-feedback-ui="merge-picker-row"
                className="w-full text-left px-4 py-3 hover:bg-emerald-50/60 focus:bg-emerald-50 focus:outline-none transition-colors group"
              >
                <div className="flex items-start gap-2">
                  <span className="inline-flex items-center justify-center text-[10px] font-semibold rounded-full w-5 h-5 bg-gray-100 group-hover:bg-emerald-200 text-gray-700 shrink-0 mt-0.5">
                    {pin.seq}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="text-[10px] font-medium text-gray-600 truncate">
                        {pin.screenLabel ?? pin.screenId}
                      </span>
                      {pin.status === "needs_review" && (
                        <span className="text-[9px] uppercase tracking-wider text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded font-semibold">
                          Needs review
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-gray-700 leading-snug">
                      {preview}
                    </div>
                  </div>
                  <span className="text-[10px] text-gray-400 group-hover:text-emerald-700 font-medium shrink-0 mt-0.5">
                    Merge →
                  </span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ─── Status bucket chips (Open / Resolved) ─── */

function StatusBucketChips({
  bucket,
  openCount,
  resolvedCount,
  onChange,
}: {
  bucket: StatusBucket;
  openCount: number;
  resolvedCount: number;
  onChange: (b: StatusBucket) => void;
}) {
  const chips: Array<{ key: StatusBucket; label: string; count: number }> = [
    { key: "open", label: "Open", count: openCount },
    { key: "resolved", label: "Resolved", count: resolvedCount },
  ];
  return (
    <div className="flex items-center gap-1.5">
      {chips.map((c) => {
        const active = bucket === c.key;
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => onChange(c.key)}
            className={
              "px-2 py-1 text-[10px] rounded-md border font-medium leading-none transition-colors tabular-nums " +
              (active
                ? "border-gray-900 bg-gray-900 text-white"
                : "border-gray-200 hover:bg-gray-50 text-gray-600")
            }
          >
            {c.label} <span className="opacity-70">{c.count}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ─── Screen filter dropdown ─── */

function ScreenFilter({
  value,
  onChange,
  optionIds,
}: {
  value: string;
  onChange: (v: string) => void;
  optionIds: string[];
}) {
  return (
    <label
      className="flex-1 text-[10px] font-medium text-gray-500 flex items-center gap-1.5 min-w-0"
      title="Filter by screen"
    >
      <span className="shrink-0 uppercase tracking-wider">Screen</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="flex-1 min-w-0 px-1.5 py-1 text-[11px] rounded-md border border-gray-200 bg-white text-gray-700 focus:outline-none focus:border-gray-400"
      >
        <option value="all">All</option>
        {optionIds.sort().map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
    </label>
  );
}

/* ─── Pin row ─── */

type PinRowProps = {
  pin: Pin;
  rowRef: (el: HTMLLIElement | null) => void;
  onJump: () => void;
  onResolve: () => void;
  onDismiss: () => void;
  onReopen: () => void;
  onDelete: () => void;
  onMarkDuplicate: () => void;
  /** Anchor-lost variant — Jump is replaced with "Re-anchor here". */
  anchorLost?: boolean;
  onReAnchor?: () => void;
};

function PinRow({
  pin,
  rowRef,
  onJump,
  onResolve,
  onDismiss,
  onReopen,
  onDelete,
  onMarkDuplicate,
  anchorLost = false,
  onReAnchor,
}: PinRowProps) {
  const author = getUser(pin.authorId);
  const authorColor = author?.avatarColor ?? "#6b7280";
  const authorName = author?.name ?? "Unknown";
  const authorInitials = author?.initials ?? "??";
  const isOpen = pin.status === "open";
  const isNeedsReview = pin.status === "needs_review";
  const isLive = isOpen || isNeedsReview;

  return (
    <li
      ref={rowRef}
      data-pin-id={pin.id}
      className={
        "px-4 py-3 hover:bg-gray-50 transition-colors " +
        (isLive ? "" : "bg-gray-50/40")
      }
    >
      {/* Row header */}
      <div className="flex items-center justify-between mb-1.5 gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="inline-flex items-center justify-center rounded-full font-semibold tabular-nums shrink-0"
            style={{
              width: 22,
              height: 22,
              fontSize: 10,
              backgroundColor: authorColor,
              color: "#ffffff",
            }}
            title={authorName}
          >
            {pin.seq}
          </span>
          <span className="text-[11px] font-semibold text-gray-700 truncate">
            {pin.screenLabel}
          </span>
          <span
            className="text-[9px] font-semibold font-mono shrink-0 px-1 py-0.5 rounded"
            style={{
              backgroundColor: authorColor + "22",
              color: authorColor,
            }}
            title={authorName}
          >
            {authorInitials}
          </span>
          {!isOpen && <StatusPill status={pin.status} />}
        </div>
        <div className="text-[10px] text-gray-400 tabular-nums shrink-0">
          {formatRelative(pin.createdAt)}
        </div>
      </div>

      {/* Selector preview */}
      <div
        className="text-[9px] font-mono text-gray-400 truncate mb-1.5"
        title={pin.elementSelector}
      >
        {pin.elementSelector}
      </div>

      {/* Transcript */}
      <div
        className={
          "text-[12px] mb-2 leading-snug feedback-pin-clamp " +
          (isLive ? "text-gray-700" : "text-gray-500 line-through")
        }
      >
        {pin.transcript}
      </div>

      {/* Claude's proposed-fix note for needs_review rows */}
      {isNeedsReview && pin.claudeNote && (
        <div className="text-[11px] text-emerald-800 mb-2 leading-snug pl-2 border-l-2 border-emerald-300 bg-emerald-50/40 py-1 pr-2 rounded-r">
          <span className="text-[9px] font-semibold text-emerald-600 uppercase tracking-wider mr-1">
            Claude shipped
          </span>
          {pin.claudeNote}
        </div>
      )}

      {/* Legacy close note (pre-v4 rows that had one written). */}
      {(pin.status === "resolved" || pin.status === "dismissed") && pin.closeNote && (
        <div className="text-[11px] text-gray-600 mb-2 leading-snug pl-2 border-l-2 border-gray-200">
          <span className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mr-1">
            Note
          </span>
          {pin.closeNote}
        </div>
      )}

      {/* Actions */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {anchorLost ? (
          <button
            type="button"
            onClick={onReAnchor}
            data-feedback-ui="drawer-reanchor"
            className="px-2 py-1 text-[10px] rounded border border-amber-400 bg-amber-100 hover:bg-amber-200 text-amber-900 font-medium leading-none"
          >
            🎯 Re-anchor here
          </button>
        ) : (
          <button
            type="button"
            onClick={onJump}
            data-feedback-ui="drawer-jump"
            className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 leading-none"
          >
            Jump
          </button>
        )}
        {isNeedsReview ? (
          /* Claude shipped a fix — Ben confirms (→ resolved) or kicks
             back to open. Resolve is the primary action. */
          <>
            <button
              type="button"
              onClick={onResolve}
              className="px-2 py-1 text-[10px] rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-medium leading-none"
            >
              Looks good — close
            </button>
            <button
              type="button"
              onClick={onReopen}
              className="px-2 py-1 text-[10px] rounded border border-amber-300 hover:bg-amber-50 text-amber-700 leading-none"
            >
              Reopen
            </button>
          </>
        ) : isOpen ? (
          <>
            <button
              type="button"
              onClick={onResolve}
              className="px-2 py-1 text-[10px] rounded border border-emerald-300 hover:bg-emerald-50 text-emerald-700 leading-none"
            >
              Resolve
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500 leading-none"
            >
              Dismiss
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onReopen}
            className="px-2 py-1 text-[10px] rounded border border-amber-300 hover:bg-amber-50 text-amber-700 leading-none"
          >
            Reopen
          </button>
        )}
        {isLive && (
          <button
            type="button"
            onClick={onMarkDuplicate}
            data-feedback-ui="drawer-mark-duplicate"
            title="Mark this pin as a duplicate of another open pin — dismisses this one with a note pointing at the original."
            className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500 leading-none"
          >
            Dup of…
          </button>
        )}
        <button
          type="button"
          onClick={onDelete}
          data-feedback-ui="drawer-delete"
          className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-red-50 hover:border-red-300 hover:text-red-700 text-gray-600 leading-none ml-auto"
        >
          Delete
        </button>
      </div>
    </li>
  );
}

/* ─── Status pill (Needs review / Resolved / Dismissed) ─── */

function StatusPill({ status }: { status: PinStatus }) {
  if (status === "open") return null;
  const palette =
    status === "needs_review"
      ? { bg: "#fef3c7", fg: "#92400e", label: "Needs review" }
      : status === "resolved"
      ? { bg: "#d1fae5", fg: "#065f46", label: "Resolved" }
      : { bg: "#e5e7eb", fg: "#374151", label: "Dismissed" };
  return (
    <span
      className="text-[9px] font-semibold px-1.5 py-0.5 rounded uppercase tracking-wider shrink-0"
      style={{ backgroundColor: palette.bg, color: palette.fg }}
    >
      {palette.label}
    </span>
  );
}

/* ─── Empty state ─── */

function EmptyState({
  hasAny,
  bucket,
}: {
  hasAny: boolean;
  bucket: StatusBucket;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
      <div className="text-[28px] mb-2 opacity-40">📍</div>
      <div className="text-[12px] font-medium text-gray-500 mb-1">
        {hasAny
          ? bucket === "open"
            ? "No open pins"
            : "No resolved pins yet"
          : "No feedback pins yet"}
      </div>
      <div className="text-[11px] text-gray-400 leading-relaxed max-w-[280px]">
        {hasAny ? (
          <>
            Try the{" "}
            <span className="font-semibold">
              {bucket === "open" ? "Resolved" : "Open"}
            </span>{" "}
            chip above, or clear the Screen filter.
          </>
        ) : (
          <>
            Click <span className="font-mono">📍</span> in the header, then
            click any element on screen to leave a voice or text comment.
          </>
        )}
      </div>
    </div>
  );
}
