/* ═══ voiceLineOwnersRepo — the responsible operator per voice line ═══════════
   Shared SERVER source of truth for "who's responsible for line 7200" (migration
   0163). NOT per-browser localStorage — every operator routes against the same
   ownership, so a live incoming-call card pops for the right person across the
   whole team. Mirrors operator_line_access: authenticated read, admin (u-ben)
   write, service_role bypass.

   The FE module src/data/voice-line-owners.ts wraps this with an in-memory cache
   + a hook so the live-call router can read ownership synchronously when a ring
   broadcast arrives. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

export type VoiceLineOwner = {
  /** 4-digit line key — matches src/data/phone-lines.ts `ext`. */
  ext: string;
  /** Roster user id responsible for the line (e.g. "u-ben"). */
  ownerUserId: string;
  /** Ring the owner regardless of their working hours (for an always-on owner). */
  alwaysRing: boolean;
  updatedAt?: string;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
function rowToOwner(r: any): VoiceLineOwner {
  return {
    ext: String(r.ext),
    ownerUserId: String(r.owner_user_id),
    alwaysRing: !!r.always_ring,
    updatedAt: r.updated_at ?? undefined,
  };
}

/** All explicit line-owner rows.
    - `[]`   → read succeeded, no rows set yet (or Supabase not wired) → the caller
      legitimately falls back to the default owner.
    - `null` → the read FAILED (RLS / network). The caller must NOT treat this as
      "no owners" and clobber known ownership — a failure to load shared routing is
      different from an empty map, and silently defaulting everything to one owner
      would ring the wrong person. */
export async function fetchVoiceLineOwners(): Promise<VoiceLineOwner[] | null> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("voice_line_owners")
    .select("ext, owner_user_id, always_ring, updated_at");
  if (error) return null;
  return ((data ?? []) as any[]).map(rowToOwner);
}

/** Assign (or re-assign) the responsible operator for a line. Admin-only at the
    RLS layer (u-ben) — a non-admin write is rejected server-side and surfaces
    here as ok:false so the UI can show an honest failure, never a placebo save. */
export async function upsertVoiceLineOwner(
  ext: string,
  ownerUserId: string,
  alwaysRing: boolean,
): Promise<{ ok: boolean; error?: string }> {
  if (!supabaseConfigured()) return { ok: false, error: "Supabase not configured" };
  const { error } = await supabase()
    .from("voice_line_owners")
    .upsert(
      { ext, owner_user_id: ownerUserId, always_ring: alwaysRing, updated_at: new Date().toISOString() },
      { onConflict: "ext" },
    );
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Clear a line's explicit owner → it falls back to the default owner / the
    line entity's eligible operators. */
export async function deleteVoiceLineOwner(ext: string): Promise<{ ok: boolean; error?: string }> {
  if (!supabaseConfigured()) return { ok: false, error: "Supabase not configured" };
  const { error } = await supabase().from("voice_line_owners").delete().eq("ext", ext);
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Realtime subscription — re-fetch on any change so every open SPRKS reflects a
    re-assignment without a reload (self-hosted-Realtime-drop resilient). */
export function subscribeVoiceLineOwners(onChange: () => void): () => void {
  if (!supabaseConfigured()) return () => {};
  return subscribeTable("voice_line_owners", onChange);
}
