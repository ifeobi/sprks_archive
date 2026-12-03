/* ═══ useResolvedAvatars — the inbox's known-resolved avatar map ═══

   Reads the small set of already-resolved rows from contact_avatars (RLS: any
   signed-in operator may read) and returns a Map keyed `${type}:${key}` -> the
   stored public image URL. The conversation-row builder consults it so a photo
   we KNOW exists renders straight from the CDN-cached bucket URL — no /api/avatar
   round-trip and no empty-box flash for the common "person has no photo yet"
   case (those simply aren't in the map → the row shows initials).

   Company logos that haven't been resolved yet won't be here; the row falls
   back to the lazy /api/avatar?type=company route for those, which resolves +
   caches so they appear in a later refresh. The map refreshes on an interval so
   freshly-resolved logos and newly-synced WhatsApp photos surface without a
   reload. */

import { useEffect, useState } from "react";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";

/* Repoll cadence (W1.6). The initial load is first-paint essential; the repoll
   only catches logos/photos resolved AFTER open, which is a slow trickle, so a
   tight 120s poll was pure background API churn on every inbox tab. 10 minutes
   still surfaces newly-resolved avatars within a reasonable window while cutting
   the poll rate 5×. (A cheaper still option — piggyback the resolver's realtime —
   is a follow-up; this is the zero-risk cadence fix.) */
const AVATAR_REPOLL_MS = 600_000;

export type AvatarMap = Map<string, string>;

export function avatarMapKey(type: "company" | "wa" | "contact", key: string): string {
  return `${type}:${key}`;
}

/* ─── Just-changed avatars, ahead of the next poll ──────────────────────────
   The table is the truth, but it is only re-read every 10 minutes — so an
   operator who sets a contact's photo would watch their own change do nothing
   until the poll came round. These overrides are applied ON TOP of the fetched
   rows: `url` for a photo just stored, `null` for one just removed (which must
   beat the stale fetched row until the next poll confirms it).

   This is what lets a photo live ONLY in the shared store: no copy is written
   onto the contact record to make it paint immediately, so nothing can go stale
   or clobber a concurrent edit to that record. */
const overrides = new Map<string, string | null>();
const listeners = new Set<() => void>();

export function noteResolvedAvatar(key: string, url: string | null): void {
  overrides.set(key, url);
  for (const fn of listeners) fn();
}

function applyOverrides(base: AvatarMap): AvatarMap {
  if (overrides.size === 0) return base;
  const next = new Map(base);
  for (const [k, v] of overrides) {
    if (v) next.set(k, v);
    else next.delete(k);
  }
  return next;
}

export function useResolvedAvatars(): AvatarMap {
  const [map, setMap] = useState<AvatarMap>(() => new Map());
  const [, bump] = useState(0);

  useEffect(() => {
    const onOverride = () => bump((n) => n + 1);
    listeners.add(onOverride);
    return () => {
      listeners.delete(onOverride);
    };
  }, []);

  useEffect(() => {
    let alive = true;

    async function load(): Promise<void> {
      if (!supabaseConfigured()) return;
      try {
        const { data, error } = await supabase()
          .from("contact_avatars")
          .select("subject_type, subject_key, image_url")
          .eq("status", "resolved")
          .not("image_url", "is", null);
        if (error || !data || !alive) return;
        const next: AvatarMap = new Map();
        for (const row of data as { subject_type: string; subject_key: string; image_url: string }[]) {
          if (row.image_url) next.set(`${row.subject_type}:${row.subject_key}`, row.image_url);
        }
        /* A fetched row that now AGREES with an override retires it — after
           that the table is speaking for itself and a stale override could
           otherwise mask a later change made elsewhere. */
        for (const [k, v] of [...overrides]) {
          if (next.get(k) === v || (v === null && !next.has(k))) overrides.delete(k);
        }
        // Only swap when the contents actually changed, so an unchanged refresh
        // doesn't force every row VM to recompute.
        setMap((prev) => (sameMap(prev, next) ? prev : next));
      } catch {
        /* keep the last good map */
      }
    }

    void load();
    const t = setInterval(() => void load(), AVATAR_REPOLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return applyOverrides(map);
}

function sameMap(a: AvatarMap, b: AvatarMap): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}
