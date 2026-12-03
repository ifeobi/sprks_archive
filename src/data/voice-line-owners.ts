/* ═══ Voice-line owners — who's responsible for each brand phone line ═══════════
   The editable layer over the static VOICE_LINES config (phone-lines.ts): which
   operator a live incoming call on that line should ring (gated by their working
   hours). Backed by the shared `voice_line_owners` table (voiceLineOwnersRepo) so
   the whole team routes the same way — NOT per-browser.

   An in-memory cache lets the live-call router (src/ui/chrome/callRouting.ts) read
   ownership synchronously the instant a ring broadcast arrives; `useVoiceLineOwners`
   keeps it hydrated + realtime-fresh. A line with no explicit row defaults to
   DEFAULT_OWNER (the sole operator who logs in today) until reassigned in
   Settings → Phone & Voice. */

"use client";

import { useEffect, useState } from "react";
import { VOICE_LINES, type VoiceLine } from "@/data/phone-lines";
import { canOwnVoiceLine, type User } from "@/data/users";
import {
  fetchVoiceLineOwners,
  subscribeVoiceLineOwners,
  upsertVoiceLineOwner,
  deleteVoiceLineOwner,
  type VoiceLineOwner,
} from "@/lib/supabase/voiceLineOwnersRepo";

/** Default responsible operator for a line with no explicit owner yet. Ben is the
    sole operator who logs in today (per the dual-book rollout); every line rings
    him until he reassigns it. */
export const DEFAULT_OWNER = "u-ben";

const EVENT = "sprks:voice-line-owners-changed";

/** Module cache (ext → owner row). null = not hydrated yet → reads fall to the
    default owner, which is the correct conservative behaviour. */
let cache: Record<string, VoiceLineOwner> | null = null;

function dispatch() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

/** Who may be made responsible for a line in the given legal entity — the exact
    list the Settings picker renders. Lives here (not inline in the panel) so the
    offered set is unit-testable against the real roster: the picker must never
    offer someone `decideRing` would then reject as an invalid owner. */
export function eligibleLineOwners<T extends User>(
  users: ReadonlyArray<T>,
  entity: VoiceLine["entity"],
): T[] {
  return users.filter((u) => (u.entityScope?.includes(entity) ?? false) && canOwnVoiceLine(u));
}

/** The responsible operator id for a line, or NULL when nobody is on record —
    no saved row, an unknown extension, or a cache that hasn't hydrated yet.
    ROUTING READER — see the fail-open note under lineAlwaysRing.

    It deliberately does NOT fall back to DEFAULT_OWNER. Answering "Ben owns it"
    for a line nobody was assigned to is how a live call went silently
    undelivered: the router concluded the call belonged to someone else and rang
    no one, on the real operator's own screen. Unknown ownership is now stated as
    unknown, and the router fails OPEN on it. */
export function getLineOwnerId(ext: string): string | null {
  return cache?.[ext]?.ownerUserId ?? null;
}

/** Whether this line rings regardless of working hours.

    An explicitly saved row answers with exactly what was saved. UNKNOWN
    ownership — no row, unknown ext, or an unhydrated cache — answers TRUE: with
    nobody on record there is no owner whose working hours could gate the call,
    so every eligible operator rings. A missed ring is worse than an extra one,
    and the previous answer (false, plus a defaulted owner) meant a call on an
    unassigned line at 20:00 rang nobody at all. */
export function lineAlwaysRing(ext: string): boolean {
  const row = cache?.[ext];
  return row ? row.alwaysRing : true;
}

/** A complete view across all known lines — every VOICE_LINES ext gets an entry.
    Used by the Settings owner picker.

    A line with no saved row comes back as `ownerUserId: ""` — UNASSIGNED, which
    is the truth. It used to come back as DEFAULT_OWNER, so Settings showed "Ben ·
    after hours" for a line nobody had ever configured, while the router (reading
    getLineOwnerId above) treated the same line as unowned and rang everybody at
    any hour. Two screens, two different answers about the same line. The picker
    now says unassigned and explains what unassigned DOES. */
export function getLineOwnerMap(): Record<string, VoiceLineOwner> {
  const out: Record<string, VoiceLineOwner> = {};
  for (const l of VOICE_LINES) {
    out[l.ext] = cache?.[l.ext] ?? { ext: l.ext, ownerUserId: "", alwaysRing: false };
  }
  return out;
}

/** Has this line an explicitly saved owner row? False = unassigned (rings every
 *  eligible operator, any hour). */
export function lineHasSavedOwner(ext: string): boolean {
  return Boolean(cache?.[ext]);
}

/** Assign a line's owner. Optimistically updates the cache + notifies the app,
    then persists; on a server reject (non-admin) returns ok:false so the UI shows
    an honest failure rather than a placebo save. */
export async function setLineOwner(
  ext: string,
  ownerUserId: string,
  alwaysRing: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const res = await upsertVoiceLineOwner(ext, ownerUserId, alwaysRing);
  if (res.ok) {
    cache = { ...(cache ?? {}), [ext]: { ext, ownerUserId, alwaysRing } };
    dispatch();
  }
  return res;
}

/** Clear an explicit owner (revert the line to the default + entity fallback). */
export async function clearLineOwner(ext: string): Promise<{ ok: boolean; error?: string }> {
  const res = await deleteVoiceLineOwner(ext);
  if (res.ok && cache) {
    const next = { ...cache };
    delete next[ext];
    cache = next;
    dispatch();
  }
  return res;
}

/** Hydrate the cache from Supabase + keep it fresh (realtime + cross-tab event).
    Mount once where the data is needed (the live-call ring bridge + the Settings
    panel). Returns the current owner map. */
export function useVoiceLineOwners(): {
  owners: Record<string, VoiceLineOwner>;
  /** True when the last load FAILED (not merely empty) — the Settings UI surfaces
      this so a routing config that couldn't be read isn't mistaken for "everything
      defaults to one owner". */
  loadError: boolean;
} {
  const [, force] = useState(0);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const rows = await fetchVoiceLineOwners();
      if (!alive) return;
      if (rows === null) {
        // Read failed — keep whatever we already had; don't clobber known
        // ownership with an empty map (which would silently re-route everything).
        setLoadError(true);
        return;
      }
      setLoadError(false);
      cache = Object.fromEntries(rows.map((r) => [r.ext, r]));
      force((n) => n + 1);
    };
    void load();
    const onEvt = () => force((n) => n + 1);
    if (typeof window !== "undefined") window.addEventListener(EVENT, onEvt);
    const stop = subscribeVoiceLineOwners(() => void load());
    return () => {
      alive = false;
      if (typeof window !== "undefined") window.removeEventListener(EVENT, onEvt);
      stop();
    };
  }, []);
  return { owners: getLineOwnerMap(), loadError };
}
