"use client";

/* ═══ FeedbackOverlay — pin mode capture layer ═══

   Renders only when pin mode is active. Three jobs:

   1. Global click capture (capture phase, before any other handler)
      → preventDefault + stopPropagation
      → extract element selector + rect + scroll + click coords
      → call startPinDraft() to open the popover

   2. Hover outline — track mousemove and draw a 2px dashed amber
      rectangle around whatever element is currently under the cursor.

   3. Esc handler + top banner — visual + keyboard exit affordance.

   Anything carrying `data-feedback-ui` is exempt from capture (so the
   header buttons and the popover itself can still be clicked normally
   even while pin mode is on).

   Dark mode: Tailwind v4 CSS variable inversion handles gray/white
   automatically — no `dark:` variants needed for those. Amber tints
   are inverted to low-opacity overlays in dark mode (see globals.css). */

import { useEffect, useRef, useState } from "react";
import { useFeedback } from "./FeedbackProvider";
import { getDomPath } from "./utils";

/* The body cursor needs to be crosshair in pin mode. Inject a global style
   tag rather than modifying body.style directly so it tears down cleanly
   when the component unmounts. */
const PIN_MODE_CURSOR_STYLE = `
.sprks-pin-mode, .sprks-pin-mode *, .sprks-pin-mode *::before, .sprks-pin-mode *::after {
  cursor: crosshair !important;
}
.sprks-pin-mode [data-feedback-ui], .sprks-pin-mode [data-feedback-ui] * {
  cursor: pointer !important;
}
`;

/** Closest helper that walks up the DOM looking for a feedback-ui marker.
    Returns true if the element (or any ancestor) is part of the feedback UI
    and should be exempt from pin capture. */
function isFeedbackUi(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest("[data-feedback-ui]") !== null;
}

export function FeedbackOverlay() {
  const {
    isPinMode,
    startPinDraft,
    exitPinMode,
    reAnchoringPinId,
    applyReAnchor,
    cancelReAnchor,
  } = useFeedback();
  const [hoveredRect, setHoveredRect] = useState<DOMRect | null>(null);
  const [hoveredTag, setHoveredTag] = useState<string>("");

  /* Refs to keep handler identity stable across re-renders. */
  const startPinDraftRef = useRef(startPinDraft);
  const exitPinModeRef = useRef(exitPinMode);
  const reAnchoringPinIdRef = useRef(reAnchoringPinId);
  const applyReAnchorRef = useRef(applyReAnchor);
  const cancelReAnchorRef = useRef(cancelReAnchor);
  useEffect(() => {
    startPinDraftRef.current = startPinDraft;
    exitPinModeRef.current = exitPinMode;
    reAnchoringPinIdRef.current = reAnchoringPinId;
    applyReAnchorRef.current = applyReAnchor;
    cancelReAnchorRef.current = cancelReAnchor;
  }, [startPinDraft, exitPinMode, reAnchoringPinId, applyReAnchor, cancelReAnchor]);

  /* Toggle the body class that drives the crosshair style. Done as an
     effect (not a render output) so it persists outside of React's tree. */
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (isPinMode) {
      document.body.classList.add("sprks-pin-mode");
    } else {
      document.body.classList.remove("sprks-pin-mode");
      setHoveredRect(null);
      setHoveredTag("");
    }
    return () => {
      document.body.classList.remove("sprks-pin-mode");
    };
  }, [isPinMode]);

  /* Install global capture-phase listeners while pin mode is on. */
  useEffect(() => {
    if (!isPinMode || typeof document === "undefined") return;

    const onClick = (e: MouseEvent) => {
      /* Skip clicks on feedback UI itself (buttons, popover, drawer). */
      if (isFeedbackUi(e.target)) return;

      /* Intercept the click on capture phase so React handlers downstream
         never see it. Critical: gather everything synchronously before
         the click can mutate the DOM. */
      e.preventDefault();
      e.stopPropagation();

      const target = e.target as Element;
      const rect = target.getBoundingClientRect();
      const selector = getDomPath(target);
      /* Text signature — first 80 chars, normalised whitespace. Lets the
         renderer reject selector matches where the resolved element looks
         nothing like the one the user clicked (cross-tab leak guard). */
      const elementText = (target.textContent ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);

      const captured = {
        elementSelector: selector,
        elementText,
        elementRect: {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        },
        scrollY: window.scrollY,
        clickX: e.clientX,
        clickY: e.clientY,
      };

      /* v3 — when a re-anchor is in flight, this click MOVES an existing
         pin instead of opening a fresh draft. The provider mutates the
         pin in place, reopens the drawer focused on it, and clears the
         remembered id. */
      if (reAnchoringPinIdRef.current) {
        applyReAnchorRef.current(reAnchoringPinIdRef.current, captured);
        return;
      }

      startPinDraftRef.current(captured);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (isFeedbackUi(e.target)) {
        setHoveredRect(null);
        setHoveredTag("");
        return;
      }
      const target = e.target as Element;
      if (!target || target === document.body || target === document.documentElement) {
        setHoveredRect(null);
        setHoveredTag("");
        return;
      }
      setHoveredRect(target.getBoundingClientRect());
      setHoveredTag(target.tagName.toLowerCase());
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        /* v3 — Esc during a re-anchor cancels the move without losing
           the pin; the drawer stays put because cancelReAnchor doesn't
           reopen it. */
        if (reAnchoringPinIdRef.current) {
          cancelReAnchorRef.current();
        } else {
          exitPinModeRef.current();
        }
      }
    };

    /* Capture phase = true to run before bubbling listeners and React. */
    document.addEventListener("click", onClick, { capture: true });
    document.addEventListener("mousemove", onMouseMove, { capture: true });
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      document.removeEventListener("mousemove", onMouseMove, { capture: true });
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isPinMode]);

  if (!isPinMode) return null;

  return (
    <>
      <style>{PIN_MODE_CURSOR_STYLE}</style>

      {/* Hover outline — only when an element is hovered */}
      {hoveredRect && hoveredRect.width > 0 && hoveredRect.height > 0 && (
        <div
          data-feedback-ui="hover-outline"
          aria-hidden="true"
          className="fixed pointer-events-none border-2 border-dashed border-amber-400"
          style={{
            left: hoveredRect.left - 2,
            top: hoveredRect.top - 2,
            width: hoveredRect.width + 4,
            height: hoveredRect.height + 4,
            zIndex: 9000,
            borderRadius: 4,
          }}
        >
          {/* Small tag label in the top-left corner of the outline */}
          {hoveredTag && (
            <div
              className="absolute -top-[18px] left-0 px-1.5 py-0.5 text-[9px] font-mono font-semibold rounded-t leading-none"
              style={{
                pointerEvents: "none",
                backgroundColor: "#f59e0b",
                color: "#451a03",
              }}
            >
              {hoveredTag}
            </div>
          )}
        </div>
      )}

      {/* Pin mode banner — BOTTOM center, info + Esc reminder.
          v4: amber surfaces now use Tailwind amber-* classes so SPRKS'
          CSS variable inversion picks them up in dark mode (the v3
          inline hex was washed out against the dark canvas).
          Anchored at the bottom of the viewport so it never collides
          with the 48px global header, the per-screen toolbar portaled
          into the header's left slot (Incoming / Outgoing /
          Consolidation tabs on Movements, per-screen + New buttons),
          OR a body-level sub-header (e.g. the conversation person row
          on Inbox). The earlier top-2 / top-14 positions both fought
          one of those bands; bottom-4 dodges all of them.
          pointer-events: none keeps it from intercepting clicks. */}
      <div
        data-feedback-ui="banner"
        className={
          "fixed bottom-4 left-1/2 -translate-x-1/2 text-[11px] font-medium px-3 py-1.5 rounded-full shadow-md flex items-center gap-2 border " +
          (reAnchoringPinId
            ? "bg-orange-200 border-orange-500 text-orange-900"
            : "bg-amber-100 border-amber-400 text-amber-900")
        }
        style={{ zIndex: 9001, pointerEvents: "none" }}
      >
        <span>
          {reAnchoringPinId ? "🎯 Re-anchor mode" : "📍 Pin mode"}
        </span>
        <span className="opacity-60">·</span>
        <span>
          {reAnchoringPinId
            ? "Click the new target for this pin"
            : "Click any element to leave a comment"}
        </span>
        <span className="opacity-60">·</span>
        <span>
          <kbd
            className={
              "px-1 py-0.5 rounded text-[9px] " +
              (reAnchoringPinId
                ? "bg-orange-300 text-orange-900"
                : "bg-amber-200 text-amber-900")
            }
          >
            Esc
          </kbd>{" "}
          {reAnchoringPinId ? "to cancel" : "to exit"}
        </span>
      </div>
    </>
  );
}
