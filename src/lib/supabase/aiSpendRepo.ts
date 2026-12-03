"use client";

/* Client-side reader for the COMPLETE worker AI ledger (ai_spend_log) —
   powers the "Background AI" section on Settings → AI Budget.

   Why this exists (2026-07-10): the worker runs ~12 Anthropic call sites but
   only the inbox pipelines wrote any cost anywhere — file vision-reading,
   the escalation confirm, movement doc-extraction, voice translate and
   voicemail summaries billed with NO record. Real bill ≈ $40/day while the
   app showed ≈ $5/day. The worker now writes EVERY call into ai_spend_log
   (USD cents, cache-aware, per call, tagged by job); this reads it back.

   Read-only; writes happen in the worker via the service role. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { round2 } from "@/lib/money/round2";

export type WorkerSpendBySource = {
  source: string;
  todayUsd: number;
  mtdUsd: number;
  calls: number;
};

export type WorkerSpendSummary = {
  /** Real USD today (UTC day), summed over every worker AI call. */
  todayUsd: number;
  /** Real USD this calendar month. */
  mtdUsd: number;
  /** Calls today (UTC day) — the subscription header leads with these. */
  todayCalls: number;
  /** Total tokens today (input + output + cache write + cache read). */
  todayTokens: number;
  /** Total tokens this calendar month. */
  mtdTokens: number;
  /** Per-job breakdown, biggest month-to-date spender first. */
  bySource: WorkerSpendBySource[];
  /** ISO start of the month window. */
  sinceIso: string;
  /** False when Supabase isn't configured OR the ledger isn't readable —
   *  UI shows an honest note rather than a fake zero. */
  available: boolean;
  /** False when the RPC predates the token rollup (20260714) — token figures
   *  read "—", never a fabricated 0. */
  tokensAvailable: boolean;
};

function monthStartIso(): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

/* ── Bucketed range series (control room) ─────────────────────────────────
   Reads the ai_spend_series RPC (20260711130000): arbitrary [from, to) range
   at hour/day granularity, grouped source × model server-side. Powers the
   room's date navigation + compare. */

export type SpendBucketRow = {
  bucketIso: string;
  source: string;
  model: string;
  usd: number;
  calls: number;
  /** Total tokens in the bucket (input + output + cache write + cache read).
   *  0 when the RPC predates the token rollup — check tokensAvailable. */
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheCreateTokens: number;
  cacheReadTokens: number;
};

export type SpendSeries = {
  rows: SpendBucketRow[];
  /** False when Supabase isn't configured OR the RPC isn't deployed yet —
   *  UI shows an honest note rather than a fake flat-zero chart. */
  available: boolean;
  /** False when the RPC predates the token rollup (20260714) — the token unit
   *  reads "unavailable", never a fabricated 0. */
  tokensAvailable: boolean;
};

export async function fetchSpendSeries(
  fromIso: string,
  toIso: string,
  bucket: "hour" | "day",
  tz: string,
): Promise<SpendSeries> {
  if (!supabaseConfigured()) return { rows: [], available: false, tokensAvailable: false };
  try {
    const { data, error } = await supabase().rpc("ai_spend_series", {
      p_from: fromIso,
      p_to: toIso,
      p_bucket: bucket,
      p_tz: tz,
    });
    if (error) return { rows: [], available: false, tokensAvailable: false };
    const raw = (data ?? []) as Array<{
      bucket: string;
      source: string;
      model: string;
      cost_cents: number | string;
      calls: number | string;
      input_tokens?: number | string;
      output_tokens?: number | string;
      cache_create_tokens?: number | string;
      cache_read_tokens?: number | string;
    }>;
    // Honest token support detection: an RPC that predates the 20260714 token
    // rollup returns rows WITHOUT the token keys — flag it, never fake a 0.
    const tokensAvailable = raw.length === 0 || "input_tokens" in raw[0];
    const rows = raw.map((r) => {
      const it = Number(r.input_tokens ?? 0);
      const ot = Number(r.output_tokens ?? 0);
      const cc = Number(r.cache_create_tokens ?? 0);
      const cr = Number(r.cache_read_tokens ?? 0);
      return {
        bucketIso: r.bucket,
        source: r.source,
        model: r.model ?? "",
        usd: Number(r.cost_cents ?? 0) / 100,
        calls: Number(r.calls ?? 0),
        tokens: it + ot + cc + cr,
        inputTokens: it,
        outputTokens: ot,
        cacheCreateTokens: cc,
        cacheReadTokens: cr,
      };
    });
    return { rows, available: true, tokensAvailable };
  } catch {
    return { rows: [], available: false, tokensAvailable: false };
  }
}

export async function fetchWorkerSpend(): Promise<WorkerSpendSummary> {
  const since = monthStartIso();
  const empty: WorkerSpendSummary = {
    todayUsd: 0,
    mtdUsd: 0,
    todayCalls: 0,
    todayTokens: 0,
    mtdTokens: 0,
    bySource: [],
    sinceIso: since,
    available: false,
    tokensAvailable: false,
  };
  if (!supabaseConfigured()) return empty;
  try {
    // Server-side aggregate (ai_spend_month_summary) — a client-side sum of
    // raw rows silently truncates at the PostgREST response cap (~1000) on a
    // busy month and would present an under-count as the complete ledger.
    const { data, error } = await supabase().rpc("ai_spend_month_summary");
    if (error) return empty;
    const rows = (data ?? []) as Array<{
      source: string;
      today_cents: number | string;
      mtd_cents: number | string;
      calls: number | string;
      today_calls?: number | string;
      today_tokens?: number | string;
      mtd_tokens?: number | string;
    }>;
    // Same honesty rule as the series: token/today-call columns only exist once
    // the 20260714 rollup is applied — flag their absence, never fake a 0.
    const tokensAvailable = rows.length === 0 || "mtd_tokens" in rows[0];
    let todayCents = 0;
    let mtdCents = 0;
    let todayCalls = 0;
    let todayTokens = 0;
    let mtdTokens = 0;
    const bySource: WorkerSpendBySource[] = rows.map((r) => {
      const today = Number(r.today_cents ?? 0);
      const mtd = Number(r.mtd_cents ?? 0);
      todayCents += today;
      mtdCents += mtd;
      todayCalls += Number(r.today_calls ?? 0);
      todayTokens += Number(r.today_tokens ?? 0);
      mtdTokens += Number(r.mtd_tokens ?? 0);
      return {
        source: r.source,
        todayUsd: round2(today / 100),
        mtdUsd: round2(mtd / 100),
        calls: Number(r.calls ?? 0),
      };
    });
    return {
      todayUsd: round2(todayCents / 100),
      mtdUsd: round2(mtdCents / 100),
      todayCalls,
      todayTokens,
      mtdTokens,
      bySource, // RPC orders biggest month spender first
      sinceIso: since,
      available: true,
      tokensAvailable,
    };
  } catch {
    return empty;
  }
}
