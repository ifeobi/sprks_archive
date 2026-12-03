"use client";

/* Client-side reader for the AI billing-mode state — powers the "Billing mode"
   block on Settings → AI Budget.

   Three reads, all RLS-guarded (authenticated, buyers denied):
   - ai_billing_settings  — the in-app toggle (null = follow server env)
   - ai_billing_status    — the subscription plan's live 5h/7d ceiling meter,
                            upserted by the worker from Anthropic's own
                            rate-limit headers on every subscription call
   - ai_spend_month_billing() RPC — month totals split by wallet, so the UI
     can show "value of AI work" vs "actually billed" (api-mode rows only).

   Mode CHANGES go through /api/ai-billing (admin-gated, service-role write) —
   never a direct client write; the tables have no authenticated write policy. */

import { useEffect, useState } from "react";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { round2 } from "@/lib/money/round2";
import { asWindowSlope, type WindowBucket, type WindowSlope } from "@/logic/ai/aiWindowProjection";

/** What the OPERATOR can force. Deliberately still two-way: `codex` is not a
 *  wallet anyone picks — it is what the lane resolves to when the model is a
 *  GPT one, so offering it as a button would promise a control that does not
 *  exist. What DOES need the third value is the REPORTED mode; see
 *  BillingEffectiveMode. */
export type BillingModeOverride = "api" | "subscription" | null;

/** What the system REPORTS as actually running. Three-way since 2026-08-07 —
 *  collapsing `codex` into `api` here is what made the card announce
 *  "Pay-per-use API" over flat-rate ChatGPT traffic (Codex [P2]). */
export type BillingEffectiveMode = "api" | "subscription" | "codex" | null;

export type PlanCeiling = {
  planLabel: string;
  unifiedStatus: string | null;
  h5Utilization: number | null;
  h5ResetIso: string | null;
  d7Utilization: number | null;
  d7ResetIso: string | null;
  overageStatus: string | null;
  updatedAtIso: string | null;
  /** Worker-computed 7-day burn (2026-08-02). Null on an old worker or while
   *  the reading has not moved — every consumer must render nothing rather
   *  than assume a rate. */
  d7Slope: WindowSlope;
};

export type BillingMonthSplit = {
  /** Three wallets, and `codex` is NOT a flavour of `api` (Codex [P1],
   *  2026-08-07). It used to be collapsed into it one line down, which meant
   *  flat-rate ChatGPT-subscription traffic was reported as money spent on the
   *  pay-per-use key and its tokens fell out of the plan-covered totals — the
   *  exact opposite of what the OAuth switch was built to show. `api` is the
   *  only mode that costs a marginal dollar; the other two are plan-covered. */
  billingMode: "api" | "subscription" | "codex";
  planLabel: string;
  todayUsd: number;
  mtdUsd: number;
  calls: number;
  /** Total tokens this month on this wallet (in + out + cache write + cache
   *  read). 0 when the RPC predates the token rollup — check tokensAvailable. */
  mtdTokens: number;
};

export type AiBillingState = {
  override: BillingModeOverride;
  ceilings: PlanCeiling[];
  months: BillingMonthSplit[];
  /** The read as a whole answered (settings / plan-ceiling half). Says NOTHING
   *  about the month rollup — see monthsAvailable. */
  available: boolean;
  /** False when the ai_spend_month_billing RPC itself failed.
   *
   *  Without this, an RPC error was indistinguishable from a genuinely empty
   *  month: both produced months:[] while `available` stayed true, because
   *  `available` only reports on the OTHER two reads. Every consumer sums
   *  months to a number, so an unreadable rollup rendered as a confident
   *  "0,00 $ spent today" — the money screen stating, in the same styling it
   *  uses for real figures, that nothing had been spent. A zero you cannot
   *  distinguish from a failure is worse than a dash. */
  monthsAvailable: boolean;
  /** False when ai_spend_month_billing predates the 20260714 token rollup —
   *  token figures read "—", never a fabricated 0. */
  tokensAvailable: boolean;
};

const STATUS_COLS =
  "plan_label, unified_status, h5_utilization, h5_reset, d7_utilization, d7_reset, overage_status, updated_at";

/** The plan-ceiling read, tolerant of a database that predates the burn-slope
 *  column (migration 20260802140000). Postgres fails the WHOLE select on an
 *  unknown column, so asking for d7_slope on an unmigrated environment would
 *  blank the entire billing card — the slope is an extra, the meter is not.
 *  HARD invariant: missing column → the meter still renders, projections just
 *  stay silent. */
async function readCeilingRows(): Promise<{ data: unknown[] | null; error: unknown }> {
  const withSlope = await supabase()
    .from("ai_billing_status")
    .select(`${STATUS_COLS}, d7_slope`)
    .order("updated_at", { ascending: false });
  if (!withSlope.error) return { data: withSlope.data as unknown[] | null, error: null };
  const legacy = await supabase()
    .from("ai_billing_status")
    .select(STATUS_COLS)
    .order("updated_at", { ascending: false });
  return { data: legacy.data as unknown[] | null, error: legacy.error };
}

export async function fetchAiBillingState(): Promise<AiBillingState> {
  const empty: AiBillingState = {
    override: null,
    ceilings: [],
    months: [],
    available: false,
    monthsAvailable: false,
    tokensAvailable: false,
  };
  if (!supabaseConfigured()) return empty;
  try {
    const [settingsRes, statusRes, monthRes] = await Promise.all([
      supabase().from("ai_billing_settings").select("mode_override").eq("id", 1).maybeSingle(),
      readCeilingRows(),
      supabase().rpc("ai_spend_month_billing"),
    ]);

    if (settingsRes.error && statusRes.error) return empty;

    const v = (settingsRes.data as { mode_override: string | null } | null)?.mode_override ?? null;
    const override: BillingModeOverride = v === "api" || v === "subscription" ? v : null;

    const ceilings: PlanCeiling[] = ((statusRes.data ?? []) as Array<{
      plan_label: string;
      unified_status: string | null;
      h5_utilization: number | string | null;
      h5_reset: string | null;
      d7_utilization: number | string | null;
      d7_reset: string | null;
      overage_status: string | null;
      updated_at: string | null;
      d7_slope?: unknown;
    }>).map((r) => ({
      planLabel: r.plan_label,
      unifiedStatus: r.unified_status,
      h5Utilization: r.h5_utilization === null ? null : Number(r.h5_utilization),
      h5ResetIso: r.h5_reset,
      d7Utilization: r.d7_utilization === null ? null : Number(r.d7_utilization),
      d7ResetIso: r.d7_reset,
      overageStatus: r.overage_status,
      updatedAtIso: r.updated_at,
      d7Slope: asWindowSlope(r.d7_slope),
    }));

    // The rollup answers on its own. An error here empties `months` — flag it so
    // consumers render "—" instead of adding up an empty array into a fake 0.
    const monthsAvailable = !monthRes.error;
    const rawMonths = monthRes.error
      ? []
      : ((monthRes.data ?? []) as Array<{
          billing_mode: string;
          plan_label: string;
          today_cents: number | string;
          mtd_cents: number | string;
          calls: number | string;
          mtd_tokens?: number | string;
        }>);
    // mtd_tokens only exists once the 20260714 token rollup is applied — flag
    // its absence honestly rather than showing a fake 0-token month.
    const tokensAvailable = rawMonths.length === 0 || "mtd_tokens" in rawMonths[0];
    const months: BillingMonthSplit[] = rawMonths.map((r) => ({
      billingMode:
        r.billing_mode === "subscription"
          ? "subscription"
          : r.billing_mode === "codex"
            ? "codex"
            : "api",
      planLabel: r.plan_label,
      todayUsd: round2(Number(r.today_cents ?? 0) / 100),
      mtdUsd: round2(Number(r.mtd_cents ?? 0) / 100),
      calls: Number(r.calls ?? 0),
      mtdTokens: Number(r.mtd_tokens ?? 0),
    }));

    return { override, ceilings, months, available: true, monthsAvailable, tokensAvailable };
  } catch {
    return empty;
  }
}

/* ── The 7-day windows, on their own ───────────────────────────────────────
 * The incident strip and the Cockpit alert need ONLY the plan windows, and
 * they need them on every screen. fetchAiBillingState also runs the month
 * rollup RPC and the settings read, which is the right shape for the AI money
 * home and far too much to carry app-wide, so this is the same table read
 * narrowed to what a warning needs. No new endpoint, no new table. */

export type AiWindowBucketsState = {
  buckets: WindowBucket[];
  /** False = we could not read at all. Consumers must stay SILENT on false —
   *  an unreadable meter is not a reason to raise or to clear an alarm. */
  available: boolean;
};

export async function fetchAiWindowBuckets(): Promise<AiWindowBucketsState> {
  if (!supabaseConfigured()) return { buckets: [], available: false };
  try {
    const { data, error } = await readCeilingRows();
    if (error || !data) return { buckets: [], available: false };
    const buckets = (data as Array<{
      plan_label: string;
      d7_utilization: number | string | null;
      d7_reset: string | null;
      updated_at: string | null;
      d7_slope?: unknown;
    }>).map((r) => ({
      planLabel: r.plan_label,
      d7Utilization: r.d7_utilization === null ? null : Number(r.d7_utilization),
      d7ResetIso: r.d7_reset,
      updatedAtIso: r.updated_at,
      d7Slope: asWindowSlope(r.d7_slope),
    }));
    return { buckets, available: true };
  } catch {
    return { buckets: [], available: false };
  }
}

/** Poll the plan windows. Same cadence as the AI money home's own refresh —
 *  the worker only moves these numbers every ~30s while it is working. */
export function useAiWindowBuckets(pollMs = 60_000): AiWindowBucketsState {
  const [state, setState] = useState<AiWindowBucketsState>({ buckets: [], available: false });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const next = await fetchAiWindowBuckets();
      if (!alive) return;
      /* A FAILED READ NEVER CLEARS A LIVE WARNING (gate fix 2026-08-02). This
         used to setState unconditionally, so ONE unreadable poll replaced a
         live 96%-window reading with empty buckets — and every consumer reads
         the alarm off `buckets`, so the "Sprks AI is running out" strip and the
         Cockpit alert silently vanished until a later poll happened to succeed.
         An unreadable meter is not evidence the window recovered. Keep the last
         reading we actually got (each bucket carries its own updatedAtIso, so
         staleness stays visible) and only ever replace it with a fresh
         SUCCESSFUL read. Before the first success there is nothing to keep, so
         the unavailable shape still lands and consumers stay silent. */
      if (!next.available) {
        setState((prev) => (prev.available ? prev : next));
        return;
      }
      setState(next);
    };
    void load();
    const t = setInterval(() => void load(), pollMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pollMs]);
  return state;
}
