"use client";

/* The live band's entry / exit glide — one imperative writer, no layout animation.
 *
 * THE TRICK (approved motion spec, briefs/live-attention-band.md B4). Animating a
 * row's height re-lays-out the entire app sixty times a second and makes every
 * fixed drawer jump. So nothing here animates size. Instead the app ROOT is made
 * 44px taller than the viewport and pushed 44px UP in the same frame the band row
 * enters the DOM — a net visual change of exactly zero — and then the root is
 * transformed back to 0. The band and the whole app glide down together on the
 * GPU as one composited layer.
 *
 * When the glide finishes the override is REMOVED in a single frame: the band is
 * from then on a plain layout row, the app body sits at exactly the pixels it
 * would have had if the band had always been there, and nothing is left
 * transformed. Accepted, documented transients (they are in the locked brief):
 *   • the bottom 44px of the app is clipped for the 520ms / 400ms of the glide;
 *   • a drawer that was ALREADY open when the call arrived snaps 44px at the
 *     settle boundary — a fixed element cannot be part of a transformed root and
 *     a layout row at the same time. Rare (drawer open at the ring instant), and
 *     the band overpaints its top edge at z-250, which IS the "above every
 *     drawer" contract this phase exists to prove.
 *
 * ONE WRITER. The hook mutates `rootRef.current.style` directly and is the only
 * thing that ever does. Driving it through React state would re-render the whole
 * chrome twice per frame for a purely visual effect, and would race the double-
 * rAF the transition needs to start at all. Every inline property it sets is
 * captured on the way in and restored exactly on the way out — including on
 * unmount, so a hot reload or a torn-down Chrome can never leave the app pinned
 * 44px off-screen.
 *
 * prefers-reduced-motion: no glide at all. The band appears and disappears as a
 * plain layout row, the root is never touched, and the phase machine collapses
 * to open/closed. */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** The band's height. The root's overshoot and the exit distance are both this. */
export const LIVE_BAND_HEIGHT_PX = 44;

const ENTER_MS = 520;
const ENTER_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const EXIT_MS = 400;
const EXIT_EASE = "cubic-bezier(0.55, 0, 0.55, 0.2)";
/** Fallbacks for the transitionend that never arrives — a backgrounded tab, a
 *  compositor drop, a transform interrupted by a second event. Slightly longer
 *  than the transition so the event wins the race in the normal case. */
const ENTER_FALLBACK_MS = ENTER_MS + 40;
const EXIT_FALLBACK_MS = EXIT_MS + 40;

export type LiveBandPhase = "closed" | "priming" | "entering" | "open" | "leaving";

export type LiveBandMotion = {
  phase: LiveBandPhase;
  /** Is the band row in the DOM? True for every phase except `closed`. */
  mounted: boolean;
  /** Class suffixes for the band element — `entered` flips the background
   *  settle + the content stagger, `leaving` fades the content out. */
  bandClass: string;
};

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function useReducedMotion(): boolean {
  /* False on the server AND on the first client render so the two agree; the
     effect corrects it before the first event can ever arrive. */
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    let mq: MediaQueryList;
    try {
      mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    } catch {
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mount-time read of a media query the server cannot know
    setReduced(mq.matches);
    const onChange = () => setReduced(prefersReducedMotion());
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, []);
  return reduced;
}

/** Drive the band's entry / exit.
 *
 *  @param active  should the band be on screen right now?
 *  @param rootRef the `.sprks-root` element — the thing that glides. */
export function useLiveBandMotion(
  active: boolean,
  rootRef: RefObject<HTMLDivElement | null>,
): LiveBandMotion {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<LiveBandPhase>("closed");

  /* The root's own inline styles as they were before we touched them, captured
     once per glide and restored byte-for-byte. `.sprks-root` carries an inline
     font style already, so blanket-clearing cssText would eat it. */
  const savedRef = useRef<{ height: string; transform: string; willChange: string; transition: string } | null>(null);

  const applyOffset = useCallback(
    (root: HTMLDivElement, offsetPx: number) => {
      if (!savedRef.current) {
        savedRef.current = {
          height: root.style.height,
          transform: root.style.transform,
          willChange: root.style.willChange,
          transition: root.style.transition,
        };
      }
      root.style.transition = "none";
      /* html + body are height:100% (globals.css), so the percentage resolves
         against a definite box — this is the same height h-screen gives it,
         plus the band. */
      root.style.height = `calc(100% + ${LIVE_BAND_HEIGHT_PX}px)`;
      root.style.willChange = "transform";
      root.style.transform = offsetPx === 0 ? "translateY(0)" : `translateY(${offsetPx}px)`;
    },
    [],
  );

  const restore = useCallback((root: HTMLDivElement | null) => {
    const saved = savedRef.current;
    savedRef.current = null;
    if (!root || !saved) return;
    root.style.height = saved.height;
    root.style.transform = saved.transform;
    root.style.willChange = saved.willChange;
    root.style.transition = saved.transition;
  }, []);

  /* ── the phase machine ──────────────────────────────────────────────────
     A layout effect, not a plain one: when the first event lands, `active`
     flips during a commit and this must run BEFORE paint so the band row and
     the root's −44px offset land in the same frame. If they landed in
     different frames the operator would see the app jump 44px and then glide,
     which is the exact ugliness the whole mechanic avoids. */
  useLayoutEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- this IS the state
       machine: `active` flips during a commit and the next phase must be
       decided before paint, so the band row and the root's offset land in the
       SAME frame. A render-phase derivation cannot do it (the phase depends on
       the previous phase, not only on props). */
    if (reduced) {
      const next: LiveBandPhase = active ? "open" : "closed";
      if (phase !== next) setPhase(next);
      return;
    }
    if (active) {
      if (phase === "closed" || phase === "leaving") setPhase("priming");
      return;
    }
    if (phase === "priming" || phase === "entering" || phase === "open") setPhase("leaving");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [active, phase, reduced]);

  /* ── the imperative side ────────────────────────────────────────────────
     Each phase owns exactly one piece of root mutation and one way out. */
  useLayoutEffect(() => {
    const root = rootRef.current;

    if (reduced) {
      /* No glide: the band is a plain layout row from the first frame. Anything
         a previous non-reduced run left behind is restored here. */
      restore(root);
      return;
    }

    if (!root) {
      /* No root to move (SSR, or Chrome mid-teardown) — degrade to no glide
         rather than stalling the phase machine and never showing the band. */
      /* eslint-disable react-hooks/set-state-in-effect -- terminal step of the
         same machine; without it the band would never appear at all on a
         root-less render. */
      if (phase === "priming" || phase === "entering") setPhase("open");
      if (phase === "leaving") setPhase("closed");
      /* eslint-enable react-hooks/set-state-in-effect */
      return;
    }

    if (phase === "priming") {
      applyOffset(root, -LIVE_BAND_HEIGHT_PX);
      /* Double rAF: the first lands after this frame's style flush, the second
         guarantees the browser has painted the −44px state, so the transform
         set in `entering` actually TRANSITIONS instead of being coalesced into
         one no-op style recalculation. */
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setPhase("entering"));
      });
      return () => {
        cancelAnimationFrame(outer);
        if (inner) cancelAnimationFrame(inner);
      };
    }

    if (phase === "entering") {
      root.style.transition = `transform ${ENTER_MS}ms ${ENTER_EASE}`;
      root.style.transform = "translateY(0)";
      const done = (e: TransitionEvent) => {
        if (e.target !== root || e.propertyName !== "transform") return;
        setPhase("open");
      };
      root.addEventListener("transitionend", done);
      const timer = setTimeout(() => setPhase("open"), ENTER_FALLBACK_MS);
      return () => {
        root.removeEventListener("transitionend", done);
        clearTimeout(timer);
      };
    }

    if (phase === "open") {
      /* The settle. One frame, one reflow: the override goes and the band is a
         normal row from here on. */
      restore(root);
      return;
    }

    if (phase === "leaving") {
      /* Priming-out — re-establish the transformed state at rest (translateY(0)
         with the taller root) so there is something to animate FROM. Visually
         identical to the settled layout. */
      applyOffset(root, 0);
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => {
          root.style.transition = `transform ${EXIT_MS}ms ${EXIT_EASE}`;
          root.style.transform = `translateY(-${LIVE_BAND_HEIGHT_PX}px)`;
        });
      });
      const done = (e: TransitionEvent) => {
        if (e.target !== root || e.propertyName !== "transform") return;
        setPhase("closed");
      };
      root.addEventListener("transitionend", done);
      const timer = setTimeout(() => setPhase("closed"), EXIT_FALLBACK_MS);
      return () => {
        cancelAnimationFrame(outer);
        if (inner) cancelAnimationFrame(inner);
        root.removeEventListener("transitionend", done);
        clearTimeout(timer);
      };
    }

    /* closed */
    restore(root);
    return;
  }, [phase, reduced, rootRef, applyOffset, restore]);

  /* Unmount safety net: whatever phase we died in, the app root goes back to
     exactly the styles it had. A chrome left at translateY(-44px) would look
     like a broken app, not a missed animation. */
  useEffect(() => {
    /* Read the node NOW: by cleanup time React may already have detached it,
       and a root left at translateY(-44px) would look like a broken app. */
    const root = rootRef.current;
    return () => restore(root);
  }, [restore, rootRef]);

  const entered = phase === "entering" || phase === "open";
  return {
    phase,
    mounted: phase !== "closed",
    bandClass: `${entered ? " entered" : ""}${phase === "leaving" ? " leaving" : ""}`,
  };
}
