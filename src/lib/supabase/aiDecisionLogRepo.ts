"use client";

/* Client reader for the AI decision log — powers the "AI activity"
   view in Settings → AI Budget. Read-only; writes happen
   server-side in /api/agent via aiDecisionLogRepo.server.ts. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";

export type DecisionRow = {
  id: string;
  ts: string;
  operatorId: string;
  actingAs: string;
  source: string;
  capability: string | null;
  action: string;
  summary: string | null;
  ok: boolean | null;
  entity: string | null;
};

export type DecisionFeed = {
  rows: DecisionRow[];
  available: boolean;
};

export async function fetchRecentDecisions(limit = 30): Promise<DecisionFeed> {
  if (!supabaseConfigured()) return { rows: [], available: false };
  try {
    const { data, error } = await supabase()
      .from("ai_decision_log")
      .select(
        "id, ts, operator_id, acting_as, source, capability, action, summary, ok, entity",
      )
      .order("ts", { ascending: false })
      .limit(Math.min(Math.max(1, limit), 100));
    if (error) return { rows: [], available: false };
    const rows = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      ts: String(r.ts),
      operatorId: String(r.operator_id ?? ""),
      actingAs: String(r.acting_as ?? ""),
      source: String(r.source ?? ""),
      capability: (r.capability as string | null) ?? null,
      action: String(r.action ?? ""),
      summary: (r.summary as string | null) ?? null,
      ok: (r.ok as boolean | null) ?? null,
      entity: (r.entity as string | null) ?? null,
    }));
    return { rows, available: true };
  } catch {
    return { rows: [], available: false };
  }
}
