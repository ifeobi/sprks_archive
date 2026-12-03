"use client";

/* ═══ React glue for the format library ═══

   Built on `useSyncExternalStore` — React's official primitive for
   subscribing to an external store. The store is `localStorage` +
   the `subscribeLocaleChange` notifier. Every consumer reads from
   the same store on every render, so there is ONE source of truth:
   whatever is in storage right now.

   This replaces the prior "Context + mirrored useState" design that
   had a subtle race (setUserPick wrote storage AND set state, the
   listener also set state, the two updates raced under Strict Mode
   + auto-batching and the in-tab consumer could end up holding the
   pre-write reference). `useSyncExternalStore` eliminates that race
   by making the snapshot a pure read — there is no mirrored state. */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  type LocaleConfig,
  type OrgLocaleDefaults,
  DEFAULT_LOCALE,
  DEFAULT_ORG_DEFAULTS,
  readLocaleFromStorage,
  writeLocaleToStorage,
  readOrgDefaultsFromStorage,
  writeOrgDefaultsToStorage,
  effectiveLocale,
  subscribeLocaleChange,
} from "./locale";
import { makeBoundFormatters, type BoundFormatters } from "./format";

interface LocaleContextValue {
  /** What the user picked (may be ignored if org policy locks it). */
  userPick: LocaleConfig;
  /** What's actually applied after org policy is folded in. */
  effective: LocaleConfig;
  /** Org-wide defaults + policy. */
  org: OrgLocaleDefaults;
  setUserPick: (c: LocaleConfig) => void;
  setOrg: (o: OrgLocaleDefaults) => void;
}

const Ctx = createContext<LocaleContextValue | null>(null);

/* ─── External-store snapshot ───────────────────────────────────────
   Cached snapshot keyed by the serialized config JSON so identical-
   shape objects return the SAME reference on every call. Without
   the cache, `useSyncExternalStore` would call `getSnapshot()` and
   see a new object reference every render, throwing the "getSnapshot
   should be cached" warning + over-rendering. */

interface Snapshot {
  userPick: LocaleConfig;
  org: OrgLocaleDefaults;
}

let cachedSnapshot: Snapshot | null = null;
let cachedKey = "";

function getSnapshot(): Snapshot {
  if (typeof window === "undefined") {
    /* SSR: stable default snapshot so server render and first client
       render match. The actual user/org values land on first commit
       via the subscribe listener firing immediately on mount. */
    return SERVER_SNAPSHOT;
  }
  const userPick = readLocaleFromStorage();
  const org = readOrgDefaultsFromStorage();
  const key = JSON.stringify({ userPick, org });
  if (key !== cachedKey || !cachedSnapshot) {
    cachedSnapshot = { userPick, org };
    cachedKey = key;
  }
  return cachedSnapshot;
}

/* Frozen SSR snapshot — same reference every server-side call so
   React's getServerSnapshot identity check passes. */
const SERVER_SNAPSHOT: Snapshot = {
  userPick: DEFAULT_LOCALE,
  org: DEFAULT_ORG_DEFAULTS,
};

function getServerSnapshot(): Snapshot {
  return SERVER_SNAPSHOT;
}

function subscribe(onChange: () => void): () => void {
  /* Bridge two notification sources:
     - subscribeLocaleChange: fires when ANY caller writes via
       writeLocaleToStorage / writeOrgDefaultsToStorage (this tab).
     - storage event: fires when ANOTHER tab writes to localStorage.
     Both invalidate the cache + notify React to re-read. */
  const unsubInternal = subscribeLocaleChange(() => {
    cachedSnapshot = null;
    cachedKey = "";
    onChange();
  });
  const storageHandler = (e: StorageEvent) => {
    if (!e.key) return;
    if (e.key.startsWith("sprks.locale.v1.") || e.key === "sprks.locale.org.v1") {
      cachedSnapshot = null;
      cachedKey = "";
      onChange();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", storageHandler);
  }
  return () => {
    unsubInternal();
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", storageHandler);
    }
  };
}

/* ─── Provider ──────────────────────────────────────────────────── */

export function LocaleProvider({ children }: { children: ReactNode }) {
  /* useSyncExternalStore is the React 18 primitive for external stores.
     It guarantees tearing-free reads, handles SSR correctly via the
     server snapshot, and re-renders every consumer when the subscriber
     fires. No mirrored state, no race. */
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setUserPick = useCallback((c: LocaleConfig) => {
    /* Single source of truth: write to storage. The write fires
       notifyChange which fires our subscribe listener which
       invalidates the cache, and useSyncExternalStore schedules a
       re-read + re-render. No setState mirror needed. */
    writeLocaleToStorage(c);
  }, []);

  const setOrg = useCallback((o: OrgLocaleDefaults) => {
    writeOrgDefaultsToStorage(o);
  }, []);

  const effective = useMemo(
    () => effectiveLocale(snapshot.userPick, snapshot.org),
    [snapshot],
  );

  const value = useMemo<LocaleContextValue>(
    () => ({
      userPick: snapshot.userPick,
      effective,
      org: snapshot.org,
      setUserPick,
      setOrg,
    }),
    [snapshot, effective, setUserPick, setOrg],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Return the active formatters. Re-renders when the effective locale
    changes (either the user flips, the org policy changes, or another
    tab writes new prefs). */
export function useFormat(): BoundFormatters {
  const ctx = useContext(Ctx);
  /* Outside the provider — fall back to subscribing to the store
     directly. Means a stray useFormat() consumer always sees fresh
     data even if it's accidentally mounted above LocaleProvider. */
  const standalone = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const effective = ctx?.effective ?? effectiveLocale(standalone.userPick, standalone.org);
  return useMemo(() => makeBoundFormatters(effective), [effective]);
}

/** Lower-level access for the picker UI + admin tab. */
export function useLocaleConfig(): LocaleContextValue {
  const ctx = useContext(Ctx);
  /* Same fallback story: subscribe directly so even out-of-provider
     callers always see fresh data. */
  const standalone = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const fallbackEffective = useMemo(
    () => effectiveLocale(standalone.userPick, standalone.org),
    [standalone],
  );
  if (!ctx) {
    return {
      userPick: standalone.userPick,
      effective: fallbackEffective,
      org: standalone.org,
      setUserPick: writeLocaleToStorage,
      setOrg: writeOrgDefaultsToStorage,
    };
  }
  return ctx;
}
