/* ═══ channelLineOwnersRepo — default conversation owner per messaging line ═══
   Shared SERVER source of truth for "a conversation born on this WhatsApp line
   belongs to X by default" (migration 20260703120000). The DB stamps
   data.assignedToUserId at conversation INSERT via trg_conversations_line_default_owner;
   this repo only manages the mapping rows the trigger reads. Mirrors
   voice_line_owners (0163): authenticated read, admin (u-ben) write,
   service_role bypass.

   Distinct from IntegrationConnection.ownership (whose DEVICE/account a line
   is — personal vs shared): a shared entity line can still have a default
   conversation owner. Ben's rule 2026-07-03: both BR WhatsApp lines → u-ben;
   a teammate who STARTS a thread from SPRKS owns that thread regardless of
   the line default (the trigger never overwrites an assigned row). */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

export type ChannelLineOwner = {
  /** integration_connections.id — the value on conversations.credential_id. */
  credentialId: string;
  /** Roster user id the line's new conversations default to (e.g. "u-ben"). */
  ownerUserId: string;
  updatedAt?: string;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
function rowToOwner(r: any): ChannelLineOwner {
  return {
    credentialId: String(r.credential_id),
    ownerUserId: String(r.owner_user_id),
    updatedAt: r.updated_at ?? undefined,
  };
}

/** All explicit line-default rows.
    - `[]`   → read succeeded, nothing configured (or Supabase not wired) —
      new conversations on unlisted lines legitimately start unassigned.
    - `null` → the read FAILED (RLS / network). Callers must not render
      "Unassigned" as if it were the truth — show the load failure. */
export async function fetchChannelLineOwners(): Promise<ChannelLineOwner[] | null> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("channel_line_owners")
    .select("credential_id, owner_user_id, updated_at");
  if (error) return null;
  return ((data ?? []) as any[]).map(rowToOwner);
}

/** Set (or change) the default owner for a line. Admin-only at the RLS layer
    (u-ben) — a non-admin write is rejected server-side and surfaces here as
    ok:false so the UI shows an honest failure, never a placebo save. */
export async function upsertChannelLineOwner(
  credentialId: string,
  ownerUserId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!supabaseConfigured()) return { ok: false, error: "Supabase not configured" };
  const { data, error } = await supabase()
    .from("channel_line_owners")
    .upsert(
      { credential_id: credentialId, owner_user_id: ownerUserId, updated_at: new Date().toISOString() },
      { onConflict: "credential_id" },
    )
    .select("credential_id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "not permitted (row-level policy)" };
  }
  return { ok: true };
}

/** Clear a line's default owner → new conversations on it start unassigned
    again. Existing conversations keep whatever assignment they already have.
    RLS filters a non-admin's DELETE to zero rows WITHOUT an error — so verify
    a row actually came back before claiming success, else the UI would toast
    a placebo "cleared" while the mapping still exists (Codex review catch). */
export async function deleteChannelLineOwner(
  credentialId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!supabaseConfigured()) return { ok: false, error: "Supabase not configured" };
  const { data, error } = await supabase()
    .from("channel_line_owners")
    .delete()
    .eq("credential_id", credentialId)
    .select("credential_id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "not permitted (row-level policy) or already cleared" };
  }
  return { ok: true };
}

/** Realtime subscription — re-fetch on any change so every open SPRKS reflects
    a re-assignment without a reload. */
export function subscribeChannelLineOwners(onChange: () => void): () => void {
  if (!supabaseConfigured()) return () => {};
  return subscribeTable("channel_line_owners", onChange);
}
