"use client";

/* Client reader/writer for the trust dial — powers the "Trust ladder"
   section in Settings → AI Budget. Read + setStage (operator
   config). Writes are also visible in the AI black box. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";

export type TrustStage = "copilot" | "supervised" | "autonomous";

export type TrustRow = {
  capability: string;
  stage: TrustStage;
  provenRuns: number;
};

export type TrustFeed = {
  rows: TrustRow[];
  available: boolean;
};

export async function fetchTrustForOperator(
  operatorId: string,
): Promise<TrustFeed> {
  if (!supabaseConfigured()) return { rows: [], available: false };
  try {
    const { data, error } = await supabase()
      .from("operator_capability_trust")
      .select("capability, stage, proven_runs")
      .eq("operator_id", operatorId);
    if (error) return { rows: [], available: false };
    const rows = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      capability: String(r.capability ?? ""),
      stage: (["copilot", "supervised", "autonomous"].includes(
        String(r.stage),
      )
        ? String(r.stage)
        : "copilot") as TrustStage,
      provenRuns: Number(r.proven_runs ?? 0),
    }));
    return { rows, available: true };
  } catch {
    return { rows: [], available: false };
  }
}

export async function setStage(
  operatorId: string,
  capability: string,
  stage: TrustStage,
): Promise<boolean> {
  if (!supabaseConfigured()) return false;
  try {
    const { error } = await supabase()
      .from("operator_capability_trust")
      .upsert(
        {
          operator_id: operatorId,
          capability,
          stage,
          last_promoted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "operator_id,capability" },
      );
    return !error;
  } catch {
    return false;
  }
}
