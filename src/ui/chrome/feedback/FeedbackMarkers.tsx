"use client";

/* ═══ FeedbackMarkers — on-screen numbered dots for saved pins ═══

   Renders a small author-colored numbered dot next to every OPEN pin whose
   screenId matches the current screen. Authors are resolved via
   data/users.ts for color + initials on hover.

   Visibility is gated by:
     - canUsePins (user has the feature flag)
     - pinsVisible (avatar-popup toggle / ⌘P — hides the whole tool)
     - Pin mode OFF (markers hide during pin mode so they don't compete
       with the amber hover outline)

   Position tracking:
     - On mount, route change (activeScreen), window resize, and scroll,
       we re-query each pin's selector and reposition. Markers whose
       selector no longer resolves are skipped — they still live in the
       drawer, they're just not pinnable on this screen right now.

   Click a marker → opens the drawer focused on that pin (via focusPin).
   Hover a marker → small tooltip with the transcript preview.

   Dark mode: SVG uses currentColor + explicit hex for the author dot.
   The tooltip uses inline-style backgrounds that don't invert. */

import { useEffect, useMemo, useState } from "react";
import { useFeedback } from "./FeedbackProvider";
import { useTooltips } from "@/ui/chrome/TooltipsProvider";
import { getUser } from "@/data/users";
import { findElementByAnchorText, normalizeAnchorText } from "./utils";
import type { Pin } from "./types";

type Position = {
  /** viewport-fixed x */
  x: number;
  /** viewport-fixed y */
  y: number;
  /** Whether the element was actually found for this pin */
  found: boolean;
};

type MarkerProps = {
  pin: Pin;
  position: Position;
  onClick: () => void;
};

export function FeedbackMarkers({ activeScreen }: { activeScreen: string }) {
  const {
    canUsePins,
    pinsVisible,
    isPinMode,
    pins,
    focusPin,
    statusFilter,
    setAnchorLostIds,
    setAnchorsRenderedCount,
  } = useFeedback();

  /* Build the list of pins to render on-screen.
     - Current screen only.
     - v4 buckets: "open" filter pulls open + needs_review; "resolved"
       pulls resolved + dismissed. The legacy 4-state filter values
       still type-check (PinStatusFilter wasn't narrowed for back-compat)
       but the drawer only ever sets one of the two buckets.
     - Sort by seq so stacking order matches numbering. */
  const visiblePins = useMemo(() => {
    return pins
      .filter((p) => p.screenId === activeScreen)
      .filter((p) => {
        const showResolvedBucket =
          statusFilter === "resolved" || statusFilter === "dismissed";
        if (showResolvedBucket) {
          return p.status === "resolved" || p.status === "dismissed";
        }
        /* Default + explicit "open" bucket — includes needs_review so a
           pin Claude flipped doesn't disappear before Ben verifies. */
        return p.status === "open" || p.status === "needs_review";
      })
      .sort((a, b) => a.seq - b.seq);
  }, [pins, activeScreen, statusFilter]);

  /* v3 — eligiblePins is the broader set used for anchor-lost detection.
     Independent of drawer filters: ANY live pin on this screen is a
     candidate for the "Anchor lost" pile if its selector + signature
     can't resolve. Closed (resolved/dismissed) pins are out — they're
     history and don't need re-anchoring. */
  const eligiblePins = useMemo(() => {
    return pins.filter(
      (p) =>
        p.screenId === activeScreen &&
        (p.status === "open" || p.status === "needs_review"),
    );
  }, [pins, activeScreen]);

  const [positions, setPositions] = useState<Record<string, Position>>({});

  /* Recompute positions whenever:
     - The visible pin set changes
     - The viewport scrolls or resizes
     - The user navigates (activeScreen change flushes the set)
     Uses requestAnimationFrame to batch bursts (wheel scroll can fire
     dozens of events per frame).
     v3 — also resolves anchors for the wider eligiblePins set so the
     drawer + header dot can show an "anchor lost" cue independent of
     the user's current drawer filters. */
  useEffect(() => {
    if (!canUsePins || !pinsVisible || isPinMode) return;
    if (typeof document === "undefined") return;
    if (visiblePins.length === 0 && eligiblePins.length === 0) {
      setPositions({});
      setAnchorLostIds(new Set<string>());
      setAnchorsRenderedCount(0);
      return;
    }

    /* Shared resolver — given a pin, returns a Position with found set
       based on selector + signature checks. Called once per pin across
       both visiblePins (for rendering) and eligiblePins (for the lost
       set + rendered count). */
    const MARKER_SIZE = 22;
    const resolveOne = (pin: Pin): Position => {
      let el: Element | null = null;
      try {
        el = document.querySelector(pin.elementSelector);
      } catch {
        el = null;
      }
      /* Cross-tab leak guard — the resolved element's text must match the
         one captured at click time. Structural selectors like
         `div > section:nth-of-type(2) > h3` happily resolve to a similarly-
         positioned heading on a different sub-tab; without this check, a
         pin placed on Dash → "Supplier reliability" would render on
         Profile → "Linked company" because the selector path is the same. */
      if (el && pin.elementText) {
        const currentText = normalizeAnchorText(el.textContent);
        if (currentText !== pin.elementText) el = null;
      }
      /* Text-content fallback — selectors are brittle to DOM reshuffles.
         If the stored CSS path misses (or hits a wrong-text element),
         hunt the page for an element whose textContent EQUALS the
         stored snapshot. Cuts the false-positive "anchor lost" rate
         after every layout refactor. Returns null when ambiguous, so
         we never auto-anchor onto the wrong element silently. */
      if (!el && pin.elementText) {
        el = findElementByAnchorText(pin.elementText);
      }
      if (!el) return { x: 0, y: 0, found: false };
      const rect = el.getBoundingClientRect();
      /* Anchor the marker so it sits clear of the element and clear of
         any neighbour to its left. Previous offset (-8, -8) caused the
         marker to clip into adjacent buttons in dense toolbars (the
         "Delete 5" overlap on the conversation header). The marker is
         22px wide; offsetting by the full marker width keeps it fully
         outside the anchor's left edge. */
      return {
        x: rect.left - MARKER_SIZE - 2,
        y: rect.top - 4,
        found: true,
      };
    };

    let raf = 0;
    const compute = () => {
      /* Resolve every eligible pin once; reuse for the visible set so
         we don't double-query. eligiblePins is a superset of the live
         pins inside visiblePins, plus those filtered out by author. */
      const eligibleById = new Map<string, Position>();
      for (const pin of eligiblePins) {
        eligibleById.set(pin.id, resolveOne(pin));
      }

      const next: Record<string, Position> = {};
      for (const pin of visiblePins) {
        /* Live pins (open + needs_review) hit the eligibleById cache.
           Closed pins shown via statusFilter="all" or ="resolved" /
           ="dismissed" aren't in eligibleById, so resolve them here. */
        const cached = eligibleById.get(pin.id);
        next[pin.id] = cached ?? resolveOne(pin);
      }
      setPositions(next);

      /* Publish anchor-lost set + rendered count to the provider. Only
         eligiblePins (live, current-screen) count toward both numbers
         — closed pins that lost their anchor are intentional history,
         not triage. */
      const lost = new Set<string>();
      let rendered = 0;
      for (const [id, pos] of eligibleById) {
        if (pos.found) rendered += 1;
        else lost.add(id);
      }
      setAnchorLostIds(lost);
      setAnchorsRenderedCount(rendered);
    };

    const schedule = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        compute();
      });
    };

    compute();
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    /* Observe DOM mutations so markers track when sections lazy-render. */
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style"],
    });

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      observer.disconnect();
    };
  }, [
    canUsePins,
    pinsVisible,
    isPinMode,
    visiblePins,
    eligiblePins,
    setAnchorLostIds,
    setAnchorsRenderedCount,
  ]);

  /* When the markers layer is off (canUsePins/pinsVisible/isPinMode) or
     no pins are eligible, flush the anchor-lost state so the drawer's
     pile + header dot don't show stale lost ids from a previous screen. */
  useEffect(() => {
    if (!canUsePins || !pinsVisible || isPinMode || eligiblePins.length === 0) {
      setAnchorLostIds(new Set<string>());
      setAnchorsRenderedCount(0);
    }
  }, [
    canUsePins,
    pinsVisible,
    isPinMode,
    eligiblePins.length,
    setAnchorLostIds,
    setAnchorsRenderedCount,
  ]);

  if (!canUsePins || !pinsVisible || isPinMode) return null;
  if (visiblePins.length === 0) return null;

  return (
    <div
      data-feedback-ui="markers-layer"
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none"
      style={{ zIndex: 8800 }}
    >
      {visiblePins.map((pin) => {
        const pos = positions[pin.id];
        if (!pos || !pos.found) return null;
        return (
          <Marker
            key={pin.id}
            pin={pin}
            position={pos}
            onClick={() => focusPin(pin.id)}
          />
        );
      })}
    </div>
  );
}

function Marker({ pin, position, onClick }: MarkerProps) {
  const author = getUser(pin.authorId);
  const color = author?.avatarColor ?? "#6b7280";
  const name = author?.name ?? "Unknown";
  const initials = author?.initials ?? "??";
  const [hovered, setHovered] = useState(false);
  const { enabled: tooltipsEnabled } = useTooltips();

  /* "Live" pins (open + needs_review) render at full strength. Closed
     pins (resolved + dismissed) mute to 45% so the live ones dominate. */
  const isClosed = pin.status === "resolved" || pin.status === "dismissed";
  const isAwaiting = pin.status === "needs_review";
  const markerOpacity = isClosed ? 0.45 : 1;

  return (
    <div
      className="absolute pointer-events-auto"
      style={{ left: position.x, top: position.y }}
      data-feedback-ui="marker"
      data-pin-id={pin.id}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={`Feedback pin #${pin.seq} by ${name}${pin.kind ? ` (${pin.kind})` : ""}: ${pin.transcript.slice(0, 60)}`}
        className="relative flex items-center justify-center rounded-full font-semibold leading-none tabular-nums shadow-md transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-offset-1"
        style={{
          width: 22,
          height: 22,
          fontSize: 10,
          backgroundColor: color,
          color: "#ffffff",
          border: "2px solid #ffffff",
          opacity: markerOpacity,
        }}
      >
        {pin.seq}
        {isClosed && (
          <span
            className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full"
            style={{
              backgroundColor: pin.status === "resolved" ? "#10b981" : "#9ca3af",
              border: "1.5px solid #ffffff",
            }}
            aria-hidden="true"
          />
        )}
        {/* Needs-review marker — amber check glyph signals "Claude
            shipped a fix, awaiting Ben's verify". Sits at bottom-right
            like the resolved/dismissed dot but with a checkmark to
            distinguish at a glance. */}
        {isAwaiting && (
          <span
            className="absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full"
            style={{
              width: 12,
              height: 12,
              fontSize: 8,
              fontWeight: 700,
              backgroundColor: "#f59e0b",
              color: "#ffffff",
              border: "1.5px solid #ffffff",
              lineHeight: 1,
            }}
            aria-hidden="true"
            title="Needs review — Claude shipped a fix"
          >
            ✓
          </span>
        )}
        {/* Kind glyph — backend pins get a "B" badge so Ife (or anyone)
            spots them at a glance. Frontend pins stay clean (the dot's
            author colour is the only signal) since they're the majority. */}
        {pin.kind === "backend" && !isClosed && (
          <span
            className="absolute -top-1 -right-1 flex items-center justify-center rounded-full"
            style={{
              width: 12,
              height: 12,
              fontSize: 8,
              fontWeight: 700,
              backgroundColor: "#0A84FF",
              color: "#ffffff",
              border: "1.5px solid #ffffff",
              lineHeight: 1,
            }}
            aria-hidden="true"
            title="Backend — for Ife"
          >
            B
          </span>
        )}
      </button>

      {hovered && tooltipsEnabled && (
        <div
          className="absolute left-full ml-2 top-0 rounded-md shadow-lg pointer-events-none"
          style={{
            backgroundColor: "#111827",
            color: "#f9fafb",
            padding: "6px 8px",
            fontSize: 11,
            lineHeight: 1.3,
            maxWidth: 240,
            zIndex: 8801,
          }}
        >
          <div className="flex items-center gap-1.5 mb-1 font-semibold">
            <span
              className="inline-block rounded-sm px-1 text-[9px]"
              style={{ backgroundColor: color, color: "#ffffff" }}
            >
              {initials}
            </span>
            <span>#{pin.seq}</span>
            {pin.kind && (
              <span
                className="text-[9px] uppercase tracking-wider rounded-sm px-1"
                style={{
                  backgroundColor:
                    pin.kind === "frontend" ? "#065f46" : "#5b21b6",
                  color: "#ffffff",
                }}
              >
                {pin.kind === "frontend" ? "Front" : "Back"}
              </span>
            )}
            {(isClosed || isAwaiting) && (
              <span
                className="text-[9px] uppercase tracking-wider"
                style={{
                  color: isAwaiting
                    ? "#fbbf24"
                    : pin.status === "resolved"
                    ? "#34d399"
                    : "#9ca3af",
                }}
              >
                {pin.status === "needs_review" ? "needs review" : pin.status}
              </span>
            )}
          </div>
          <div
            style={{
              display: "-webkit-box",
              WebkitLineClamp: 3,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {pin.transcript}
          </div>
        </div>
      )}
    </div>
  );
}
