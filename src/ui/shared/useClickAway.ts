"use client";

/* useClickAway — the house click-outside-to-close hook (2026-07-02).
   Extracted from the N-th hand copy of the same mousedown boilerplate
   (InboxV2's dropdowns alone had two). One place to grow touch/Escape
   support later; every popover should use this instead of re-wiring
   document listeners. `active` gates the listener so closed popovers
   cost nothing. */

import { useEffect, type RefObject } from "react";

export function useClickAway(
  ref: RefObject<HTMLElement | null>,
  onAway: () => void,
  active: boolean = true,
) {
  useEffect(() => {
    if (!active) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onAway();
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [active, ref, onAway]);
}
