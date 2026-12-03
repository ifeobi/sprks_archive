"use client";

/* ═══ TooltipsProvider — personal on/off for native + custom tooltips ═══

   Owns a single boolean — whether browser `title=""` tooltips (and SPRKS's
   own custom hover tooltips, like the one on feedback pin markers) are
   allowed to show. Default: OFF. Persisted per-user to localStorage.

   When OFF:
   - Walks the DOM and moves every `title` attribute to `data-title-bak`,
     stripping the live attribute so the native browser tooltip never fires.
   - A MutationObserver keeps doing this for newly-rendered nodes and for
     any element whose `title` gets (re-)set by React on a prop update.
   - Custom tooltip components consume `useTooltips().enabled` and skip
     rendering their bubble when disabled.

   When ON:
   - Restores `title` from `data-title-bak` on every element that has the
     backup, then tears down the observer.

   Accessibility note: `title` often doubles as an a11y hint. SPRKS buttons
   generally carry `aria-label` or visible text, so stripping `title` is
   a cosmetic loss rather than an a11y loss — but it IS a conscious choice
   the user has to opt into. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { CURRENT_USER_ID } from "@/data/users";

const STORAGE_KEY = (userId: string) => `sprks.tooltips.v1.${userId}`;

type TooltipsContextValue = {
  /** True when tooltips are allowed (both native title="" and custom). */
  enabled: boolean;
  /** Flip it. */
  toggle: () => void;
  /** Set it directly (used by keyboard shortcut if we add one later). */
  setEnabled: (v: boolean) => void;
};

const Ctx = createContext<TooltipsContextValue | null>(null);

/** Strip a single element's title into data-title-bak, if it has one. */
function stripOne(el: Element): void {
  if (!el.hasAttribute("title")) return;
  const v = el.getAttribute("title");
  if (v === null) return;
  el.setAttribute("data-title-bak", v);
  el.removeAttribute("title");
}

/** Strip every title within a subtree (inclusive of the root element). */
function stripSubtree(root: ParentNode): void {
  if (root instanceof Element) stripOne(root);
  const els = root.querySelectorAll("[title]");
  els.forEach((el) => stripOne(el));
}

/** Restore every data-title-bak back to title inside a subtree. */
function restoreAll(): void {
  if (typeof document === "undefined") return;
  const els = document.querySelectorAll("[data-title-bak]");
  els.forEach((el) => {
    const v = el.getAttribute("data-title-bak");
    if (v !== null) {
      el.setAttribute("title", v);
      el.removeAttribute("data-title-bak");
    }
  });
}

export function TooltipsProvider({ children }: { children: ReactNode }) {
  /* Default: OFF. Hydrated from localStorage after mount. */
  const [enabled, setEnabledState] = useState<boolean>(false);
  const [hydrated, setHydrated] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY(CURRENT_USER_ID));
      if (raw === "true") setEnabledState(true);
    } catch {
      /* ignore */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY(CURRENT_USER_ID),
        enabled ? "true" : "false",
      );
    } catch {
      /* quota */
    }
  }, [enabled, hydrated]);

  /* DOM effect — strip / restore titles + maintain the MutationObserver. */
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (enabled) {
      restoreAll();
      return;
    }

    /* Initial sweep. */
    stripSubtree(document.body);

    /* Observe subsequent additions and `title` (re-)assignments. Filtering
       the attribute list to just `title` keeps this cheap — the observer
       only fires for that specific mutation. */
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList") {
          m.addedNodes.forEach((n) => {
            if (n instanceof Element) stripSubtree(n);
          });
        } else if (m.type === "attributes" && m.attributeName === "title") {
          if (m.target instanceof Element) stripOne(m.target);
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["title"],
    });

    return () => observer.disconnect();
  }, [enabled]);

  const toggle = useCallback(() => setEnabledState((p) => !p), []);
  const setEnabled = useCallback((v: boolean) => setEnabledState(v), []);

  return (
    <Ctx.Provider value={{ enabled, toggle, setEnabled }}>
      {children}
    </Ctx.Provider>
  );
}

/** Access tooltip state. Throws outside the provider — that's a bug. */
export function useTooltips(): TooltipsContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error(
      "useTooltips must be called inside <TooltipsProvider>. " +
        "Make sure Chrome.tsx wraps its children in the provider.",
    );
  }
  return ctx;
}
