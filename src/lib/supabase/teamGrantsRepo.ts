/* Release-grants repository — the server-authoritative approval authority that
   replaced v1's baked ['u-ben'] allowlist. Reads the operator_release_grants
   table (RLS: authenticated may read); grant/revoke go through the SECURITY
   DEFINER RPCs grant_release / revoke_release, which re-check that the CALLER
   holds 'manage-grants' and write an ai_decision_log audit row. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

export type ReleaseGrantKind = "approve-messages" | "book-payments" | "manage-grants";

export type ReleaseGrant = {
  operatorId: string;
  grantKind: ReleaseGrantKind;
  grantedBy?: string | null;
  grantedAt?: string | null;
};

/** All ACTIVE grants (revoked_at IS NULL), RLS-scoped (authenticated read). */
export async function fetchActiveGrants(): Promise<ReleaseGrant[]> {
  const { data, error } = await supabase()
    .from("operator_release_grants")
    .select("operator_id, grant_kind, granted_by, granted_at")
    .is("revoked_at", null);
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    operatorId: r.operator_id as string,
    grantKind: r.grant_kind as ReleaseGrantKind,
    grantedBy: (r.granted_by as string) ?? null,
    grantedAt: (r.granted_at as string) ?? null,
  }));
}

export type GrantResult = { status: string };

export async function grantRelease(operatorId: string, kind: ReleaseGrantKind): Promise<GrantResult> {
  const { data, error } = await supabase().rpc("grant_release", { p_operator: operatorId, p_kind: kind });
  if (error) return { status: `error:${error.message}` };
  return (data as GrantResult) ?? { status: "error:no-result" };
}

export async function revokeRelease(operatorId: string, kind: ReleaseGrantKind): Promise<GrantResult> {
  const { data, error } = await supabase().rpc("revoke_release", { p_operator: operatorId, p_kind: kind });
  if (error) return { status: `error:${error.message}` };
  return (data as GrantResult) ?? { status: "error:no-result" };
}

export function subscribeToGrants(onChange: () => void): () => void {
  return subscribeTable("operator_release_grants", onChange);
}

/** Friendly copy for a non-ok grant/revoke outcome. */
export function grantStatusMessage(status: string): string {
  switch (status) {
    case "forbidden":
      return "Only a grants manager can change release authority.";
    case "invalid":
      return "That grant couldn't be applied.";
    default:
      return status.startsWith("error:") ? "Something went wrong — nothing changed." : status;
  }
}
