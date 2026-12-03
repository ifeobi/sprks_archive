"use client";

/* ═══ SidebarVisibilityProvider — per-user show/hide for sidebar sections ═══

   Owns one state: the Set of section IDs the user has hidden from their
   sidebar. Persisted per-user to localStorage.

   What "hidden" means here (intentional, narrow):
   - The sidebar row renders greyed-out, not clickable. Identical visual
     and interaction treatment to the `disabled` placeholder state — the
     row is silent (no badge, no tooltip).
   - The route stays accessible. Spotlight (⌘K), deep-links, and
     in-app navigation (e.g. Inbox → Inquiry) still work. Hiding from
     the sidebar is a clutter-control preference, not an access gate.
   - If the user is currently ON a hidden section, they stay there.
     The greyed sidebar row indicates where they are; navigating away
     means they have to re-enable to come back via the sidebar.

   Default: nothing hidden. User opts in from Account → Sidebar visibility. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { CURRENT_USER_ID } from "@/data/users";

const STORAGE_KEY = (userId: string) => `sprks.sidebar.hidden.v1.${userId}`;

type SidebarVisibilityContextValue = {
  /** Set of nav IDs the user has hidden. */
  hiddenIds: ReadonlySet<string>;
  /** Convenience predicate. */
  isHidden: (id: string) => boolean;
  /** Flip the visibility of one section. */
  toggle: (id: string) => void;
  /** Set explicitly. */
  setHidden: (id: string, hidden: boolean) => void;
  /** Reveal everything. Used by the "Reset" action in Account. */
  reset: () => void;
};

const Ctx = createContext<SidebarVisibilityContextValue | null>(null);

export function SidebarVisibilityProvider({ children }: { children: ReactNode }) {
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [hydrated, setHydrated] = useState<boolean>(false);

  /* Hydrate from localStorage post-mount to avoid SSR mismatch. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY(CURRENT_USER_ID));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setHiddenIds(new Set(parsed.filter((x): x is string => typeof x === "string")));
        }
      }
    } catch {
      /* corrupt — start clean */
    }
    setHydrated(true);
  }, []);

  /* Persist on change, but only after hydration. */
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY(CURRENT_USER_ID),
        JSON.stringify(Array.from(hiddenIds)),
      );
    } catch {
      /* quota */
    }
  }, [hiddenIds, hydrated]);

  const isHidden = useCallback((id: string) => hiddenIds.has(id), [hiddenIds]);

  const toggle = useCallback((id: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const setHidden = useCallback((id: string, hidden: boolean) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (hidden) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const reset = useCallback(() => setHiddenIds(new Set()), []);

  const value = useMemo<SidebarVisibilityContextValue>(
    () => ({ hiddenIds, isHidden, toggle, setHidden, reset }),
    [hiddenIds, isHidden, toggle, setHidden, reset],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSidebarVisibility(): SidebarVisibilityContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error(
      "useSidebarVisibility must be called inside <SidebarVisibilityProvider>. " +
        "Make sure Chrome.tsx wraps its children in the provider.",
    );
  }
  return ctx;
}
