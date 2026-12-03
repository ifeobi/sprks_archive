/* Server-side trust-dial store. The agent loop calls getStage() to
   decide whether a write capability proposes (copilot) or runs
   (supervised/autonomous) for THIS operator. Fail-safe: any error or
   no-config returns null → caller falls back to the capability's
   default (copilot = propose-first). It can never fail OPEN into
   auto-execution. Mirrors aiUsageRepo.server.ts. */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let _client: SupabaseClient | null = null;

function getServerClient(): SupabaseClient {
  if (_client) return _client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("aiTrustRepo.server: missing Supabase env.");
  _client = createClient(url, key, { auth: { persistSession: false } });
  return _client;
}

function configured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      (process.env.SUPABASE_SERVICE_ROLE_KEY ??
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  );
}

export type TrustStage = "copilot" | "supervised" | "autonomous";

/** Effective stage for (operator, capability), or null to use the
 *  capability default. Never throws — a lookup failure must not let a
 *  gated action slip through, so callers treat null as copilot-safe. */
export async function getStage(
  operatorId: string,
  capability: string,
): Promise<TrustStage | null> {
  if (!configured()) return null;
  try {
    const { data, error } = await getServerClient()
      .from("operator_capability_trust")
      .select("stage")
      .eq("operator_id", operatorId)
      .eq("capability", capability)
      .maybeSingle();
    if (error || !data) return null;
    const s = (data as { stage?: string }).stage;
    return s === "supervised" || s === "autonomous" || s === "copilot"
      ? s
      : null;
  } catch {
    return null;
  }
}

/** Count one clean approved execution. Upsert: create the row at
 *  copilot/1 if absent, else increment. Never throws. */
export async function bumpProvenRun(
  operatorId: string,
  capability: string,
): Promise<void> {
  if (!configured()) return;
  try {
    const c = getServerClient();
    const { data } = await c
      .from("operator_capability_trust")
      .select("id, proven_runs")
      .eq("operator_id", operatorId)
      .eq("capability", capability)
      .maybeSingle();
    if (data && (data as { id?: string }).id) {
      await c
        .from("operator_capability_trust")
        .update({
          proven_runs: ((data as { proven_runs?: number }).proven_runs ?? 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", (data as { id: string }).id);
    } else {
      await c.from("operator_capability_trust").insert({
        operator_id: operatorId,
        capability,
        stage: "copilot",
        proven_runs: 1,
      });
    }
  } catch (err) {
    console.error(
      "[aiTrustRepo.server] bumpProvenRun:",
      err instanceof Error ? err.message : String(err),
    );
  }
}
