"use client";

/* ═══ useZoomPan — click-to-zoom + drag-to-pan for an image, in place ═══
   Lets an operator zoom into a photo/cert right where it sits (no full-screen
   takeover): click toggles between fit and a magnified view; when zoomed, drag
   pans. `wasDragging()` lets the caller suppress the click that ENDS a pan so a
   pan-release doesn't also toggle zoom off. Pure transform math — no library. */

import { useCallback, useEffect, useRef, useState } from "react";

export function useZoomPan(zoomLevel = 2.5) {
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const movedRef = useRef(false);
  const zoomed = scale > 1.001;

  const reset = useCallback(() => {
    setScale(1);
    setPos({ x: 0, y: 0 });
  }, []);

  /* Escape un-zooms (listens only while zoomed — no idle global handler). */
  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomed, reset]);

  const toggle = useCallback(() => {
    setScale((s) => (s > 1.001 ? 1 : zoomLevel));
    setPos({ x: 0, y: 0 });
  }, [zoomLevel]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      movedRef.current = false;
      if (scale <= 1.001) return; // only pan when zoomed
      try {
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      } catch {
        /* capture unsupported — drag still works via move events */
      }
      drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
    },
    [scale, pos],
  );

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) movedRef.current = true;
    setPos({ x: d.px + (e.clientX - d.x), y: d.py + (e.clientY - d.y) });
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    } catch {
      /* noop */
    }
    drag.current = null;
  }, []);

  /* True if the pointer moved during the just-finished interaction — the caller
     checks this in its click handler to avoid toggling zoom after a pan. */
  const wasDragging = useCallback(() => movedRef.current, []);

  const style: React.CSSProperties = {
    transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})`,
    transition: drag.current ? "none" : "transform 0.15s ease-out",
    cursor: zoomed ? "grab" : "zoom-in",
    willChange: "transform",
    /* Only capture touch gestures while ZOOMED (so drag pans). At fit, leave
       vertical scrolling to the page — else a lone photo filling a phone screen
       becomes a scroll dead-zone. */
    touchAction: zoomed ? "none" : "pan-y",
  };

  return { scale, zoomed, reset, toggle, style, pointerHandlers: { onPointerDown, onPointerMove, onPointerUp }, wasDragging };
}
