"use client";

/* ═══ useTeamLanguagePrefs — every operator's language tiers ═══

   The team-read half of the preference (brief language-tiers-onboarding
   decisions 6/9/10): People-page badges, the person drawer block and
   the conversation handoff hint all need the ROSTER's rows, not just
   the viewer's. Reads ride RLS (any signed-in operator); realtime keeps
   badges live when a teammate picks. Local prototype (no Supabase) →
   empty map, loaded=true — surfaces show "not set" honestly.

   MODULE-LEVEL SINGLETON (same shape as prefsStore): several surfaces
   mount this at once (People table, person drawer, every open
   conversation's hint) — one shared fetch + ONE realtime channel,
   refcounted, instead of a table read + channel per consumer. */

import { useEffect, useSyncExternalStore } from "react";
import { supabaseConfigured } from "@/lib/supabase/client";
import {
  fetchAllLanguagePrefs,
  subscribeToLanguagePrefs,
} from "@/lib/supabase/userLanguagePrefsRepo";
import type { UserLanguagesV2 } from "./userLanguages";

export interface TeamLanguagePrefs {
  byUserId: ReadonlyMap<string, UserLanguagesV2>;
  loaded: boolean;
}

const INITIAL: TeamLanguagePrefs = { byUserId: new Map(), loaded: false };

let snap: TeamLanguagePrefs = INITIAL;
let consumers = 0;
let unsubscribeRealtime: (() => void) | null = null;
let fetchSeq = 0;

const listeners = new Set<() => void>();

function emit(next: TeamLanguagePrefs): void {
  snap = next;
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* one bad listener doesn't break the rest */
    }
  });
}

function load(): void {
  const seq = ++fetchSeq;
  void fetchAllLanguagePrefs().then((r) => {
    if (seq !== fetchSeq) return; /* a newer load superseded this one */
    /* A failed fetch still resolves loaded — badges say "not set",
       never spin; the realtime channel / next mount retries. */
    emit({ byUserId: r.ok ? r.byUserId : snap.byUserId, loaded: true });
  });
}

function retain(): () => void {
  consumers += 1;
  if (consumers === 1) {
    if (!supabaseConfigured()) {
      emit({ byUserId: new Map(), loaded: true });
    } else {
      load();
      unsubscribeRealtime = subscribeToLanguagePrefs(load);
    }
  }
  return () => {
    consumers -= 1;
    if (consumers === 0 && unsubscribeRealtime) {
      unsubscribeRealtime();
      unsubscribeRealtime = null;
    }
  };
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

const getSnapshot = () => snap;
const getServerSnapshot = () => INITIAL;

export function useTeamLanguagePrefs(): TeamLanguagePrefs {
  const value = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  useEffect(() => retain(), []);
  return value;
}
