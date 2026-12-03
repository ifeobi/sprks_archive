"use client";

/* React glue for the official / blue-mode store. Built on
   useSyncExternalStore — the same primitive useFormat uses — so reads
   are tearing-free and SSR-safe. The snapshot is a boolean (a primitive,
   so its identity is stable and no snapshot cache is needed). */

import { useSyncExternalStore } from "react";
import {
  DEFAULT_OFFICIAL,
  readOfficialMode,
  subscribeOfficialModeChange,
} from "./officialMode";

function getServerSnapshot(): boolean {
  return DEFAULT_OFFICIAL;
}

/** The active official / blue-mode flag for this tab.
    true  = official (blue) — only on-the-books records.
    false = red — everything (the superset).
    Re-renders the consumer when the mode is flipped in this tab. */
export function useOfficialMode(): boolean {
  return useSyncExternalStore(
    subscribeOfficialModeChange,
    readOfficialMode,
    getServerSnapshot,
  );
}
