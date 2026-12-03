"use client";

/* ═══ FeedbackButton — header entry point for the pin tool ═══

   Two flat-bordered mini-buttons in the header, sitting just before "+ New":
     1. 📍 button — toggles pin mode. Amber + pulsing while pin mode is on.
     2. [N] count — only visible when there are OPEN pins. Click → opens
        the drawer. Shows open count only, not total history.

   Gated by `canUsePins` (per User) AND `pinsVisible` (per-user personal
   toggle from the avatar popup / ⌘P). If either is off, the entire
   cluster renders nothing — SPRKS looks like it has no pin feature at all.

   Both buttons carry the `data-feedback-ui` attribute so the Overlay's
   click capture treats them as exempt.

   Dark mode: Tailwind v4 CSS variable inversion handles gray + white
   automatically — no `dark:` variants needed for those. */

import { useFeedback } from "./FeedbackProvider";

export function FeedbackButton() {
  const {
    canUsePins,
    pinsVisible,
    isPinMode,
    togglePinMode,
    pins,
    isDrawerOpen,
    toggleDrawer,
    anchorLostIds,
  } = useFeedback();

  if (!canUsePins || !pinsVisible) return null;

  /* Header badge counts both genuinely-open pins and ones awaiting Ben's
     review (Claude shipped a fix, status === needs_review). Both are
     still "in your queue" from the user's POV — drilling between them
     happens via the drawer's status chips. */
  const openCount = pins.filter(
    (p) => p.status === "open" || p.status === "needs_review",
  ).length;
  const needsReviewCount = pins.filter((p) => p.status === "needs_review").length;
  /* v3 — anchor-lost dot. When at least one pin on the current screen
     can't anchor, the badge sprouts a muted grey dot next to the count
     so the chrome itself signals the mismatch (drawer doesn't have to
     be open). Auto-hides when every eligible pin anchors cleanly. */
  const anchorLostCount = anchorLostIds.size;

  return (
    <div
      className={
        "shrink-0 inline-flex items-stretch rounded border overflow-hidden transition-colors " +
        (isPinMode
          ? "border-amber-400 animate-pulse"
          : "border-gray-200")
      }
      data-feedback-ui="root"
    >
      {/* 📍 Pin mode toggle — LEFT half of the segmented button. */}
      <button
        type="button"
        onClick={togglePinMode}
        title={
          isPinMode
            ? "Exit pin mode (Esc)"
            : "Start a feedback pin — click any element on screen"
        }
        data-feedback-ui="toggle"
        className={
          "px-2 py-1 text-[10px] transition-colors font-medium leading-none " +
          (isPinMode
            ? "bg-amber-100 text-amber-800"
            : "hover:bg-gray-50 text-gray-600")
        }
      >
        {isPinMode ? "📍 Pin · Esc" : "📍"}
      </button>

      {/* Open-pins count — RIGHT half of the segmented button. Only
          renders when there ARE open pins, so the button shrinks to
          just [📍] when the queue is empty. Click opens the drawer.
          A 1px separator divides the halves inside the single shared
          border so the cluster reads as one expanded button, not two
          chips. needs_review tints this half amber so the "Claude
          shipped, please verify" cue still reaches the header. */}
      {openCount > 0 && (
        <>
          <span
            className={
              "w-px " +
              (isPinMode ? "bg-amber-300" : "bg-gray-200")
            }
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={toggleDrawer}
            title={
              needsReviewCount > 0
                ? `${openCount} pin${openCount === 1 ? "" : "s"} in queue — ${needsReviewCount} awaiting your review${
                    anchorLostCount > 0
                      ? ` · ${anchorLostCount} anchor${anchorLostCount === 1 ? "" : "s"} lost on this screen`
                      : ""
                  }`
                : anchorLostCount > 0
                ? `${openCount} open pin${openCount === 1 ? "" : "s"} · ${anchorLostCount} anchor${anchorLostCount === 1 ? "" : "s"} lost on this screen`
                : `${openCount} open feedback pin${openCount === 1 ? "" : "s"} — click to review`
            }
            data-feedback-ui="drawer-toggle"
            className={
              "px-2 py-1 text-[10px] tabular-nums font-semibold leading-none transition-colors " +
              (isDrawerOpen
                ? "bg-gray-900 text-white"
                : needsReviewCount > 0
                ? "bg-amber-50 text-amber-800 hover:bg-amber-100"
                : "hover:bg-gray-50 text-gray-700")
            }
          >
            {openCount > 999 ? "999+" : openCount}
          </button>
        </>
      )}
    </div>
  );
}
