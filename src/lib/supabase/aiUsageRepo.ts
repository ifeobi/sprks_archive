"use client";

/* Client-side reader for the ai_usage ledger — powers the real
   month-to-date figure on Settings → AI Budget. Read-only;
   writes happen server-side in /api/agent via aiUsageRepo.server.ts. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";

export type AiUsageSummary = {
  /** Real EUR spent so far this calendar month (estimated, list-price). */
  totalEur: number;
  /** Number of metered Sprks AI calls this month. */
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** ISO start of the window the figures cover. */
  sinceIso: string;
  /** False when Supabase isn't configured — UI shows an honest note
   *  rather than a fake zero. */
  available: boolean;
};

function monthStartIso(): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

export async function fetchAiUsageMonthToDate(): Promise<AiUsageSummary> {
  const since = monthStartIso();
  const empty: AiUsageSummary = {
    totalEur: 0,
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    sinceIso: since,
    available: false,
  };
  if (!supabaseConfigured()) return empty;
  try {
    const { data, error } = await supabase()
      .from("ai_usage")
      .select("input_tokens, output_tokens, cost_eur")
      .gte("ts", since);
    if (error) return empty;
    const rows = (data ?? []) as Array<{
      input_tokens: number;
      output_tokens: number;
      cost_eur: number;
    }>;
    return {
      totalEur: rows.reduce((s, r) => s + Number(r.cost_eur ?? 0), 0),
      calls: rows.length,
      inputTokens: rows.reduce((s, r) => s + (r.input_tokens ?? 0), 0),
      outputTokens: rows.reduce((s, r) => s + (r.output_tokens ?? 0), 0),
      sinceIso: since,
      available: true,
    };
  } catch {
    return empty;
  }
}
