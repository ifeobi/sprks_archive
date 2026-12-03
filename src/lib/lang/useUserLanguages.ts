"use client";

/* React glue for the per-operator language preference (v2 tiers).
   useSyncExternalStore against prefsStore — the module-level authority
   that resolves identity → server row → cache/pending/legacy once for
   the whole app (WelcomeLanguages.tsx hosts the boot). The server
   snapshot is the frozen "resolving" state, so SSR + first client
   paint agree (hydration-safe); consumers render originals with zero
   translation calls until status flips to "ready". */

import { useCallback, useSyncExternalStore } from "react";
import type { UserLanguagesV2 } from "./userLanguages";
import {
  getPrefsServerSnapshot,
  getPrefsSnapshot,
  savePrefs,
  subscribePrefs,
  type PrefsSnapshot,
  type SaveContext,
} from "./prefsStore";

export interface UseUserLanguages extends PrefsSnapshot {
  /** Persist a choice. Resolves true only on real (server/local) confirm. */
  save: (next: UserLanguagesV2, context: SaveContext) => Promise<boolean>;
}

export function useUserLanguages(): UseUserLanguages {
  const prefs = useSyncExternalStore(
    subscribePrefs,
    getPrefsSnapshot,
    getPrefsServerSnapshot,
  );
  const save = useCallback(
    (next: UserLanguagesV2, context: SaveContext) => savePrefs(next, context),
    [],
  );
  return { ...prefs, save };
}
