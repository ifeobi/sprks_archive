/* Server-side writer for the ai_spend_log ledger — the FE twin of the worker's
   spend logging (sprks-worker writes every one of ITS Anthropic calls; this
   covers the calls made from THIS app: callForAgent single-shots and the
   Sprks-AI chat loop). Same table, same USD-cents cache-aware math as the
   worker's cost.ts, so the control room reads ONE complete ledger.

   Fire-and-forget by design: a logging failure must never break an AI call.
   Service-role only — the ledger has no authenticated insert policy (the
   client cannot write or tamper); without the key we skip silently rather
   than throw. No row is written unless a real call returned usage. */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { uiBillingStamp } from "@/logic/agent/anthropicAuth";
import { isOpenAiModel } from "./modelCatalog";

let _client: SupabaseClient | null = null;

function getServerClient(): SupabaseClient | null {
  if (_client) return _client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  _client = createClient(url, key, { auth: { persistSession: false } });
  return _client;
}

/* USD per 1M tokens — Anthropic list, aligned with sprks-worker/src/ai/cost.ts
   and src/logic/agent/cost.ts (which converts to EUR for the ai_usage meter;
   this ledger stays in the invoice currency). Fable billed as mid-tier
   pending its published rate. Unknown ids estimate at Sonnet so the ledger
   never under-reports. */
/* ⚠ OpenAI rates are UNVERIFIED (2026-08-06) — the gpt-4o pair is published
   pricing, the gpt-5.x numbers are NOT confirmed and sit deliberately HIGH.
   These feed cost_cents → the readers → the daily cap, and on a money path an
   unknown price must round UP: overestimating shows up as an early cap (you see
   it immediately), underestimating shows up on the invoice.

   OVERRIDE WITHOUT A DEPLOY, exactly as the worker does (Codex [P2],
   2026-08-07): OPENAI_RATE_<SLUG>_IN / _OUT in USD per 1M tokens, e.g.
   OPENAI_RATE_GPT_5_5_IN=1.25. This path used to ignore those variables, so
   configuring a verified rate moved the worker's rows and left every
   frontend-originated row priced at the placeholder — two ledgers disagreeing
   about the same call. Byte-twin of sprks-worker/src/ai/cost.ts. */
const OPENAI_RATES_USD: Record<string, { inUsd: number; outUsd: number }> = {
  "gpt-5.5": { inUsd: 15, outUsd: 75 },
  "gpt-5.4-mini": { inUsd: 3, outUsd: 15 },
  "gpt-5.4-nano": { inUsd: 1, outUsd: 5 },
  "gpt-4o": { inUsd: 2.5, outUsd: 10 },
  "gpt-4o-mini": { inUsd: 0.15, outUsd: 0.6 },
};

/* Anthropic's 5-minute ephemeral cache reads at 0.10x the input rate. OpenAI
   discounts cached input too, but NOT by 90% — the exact figure is unverified,
   so this sits deliberately high under the same round-up rule as the rates
   above. Byte-twin of sprks-worker/src/ai/cost.ts OPENAI_CACHE_READ_MULT,
   including the env override, so the two ledgers price the identical call
   identically. */
const ANTHROPIC_CACHE_READ_MULT = 0.1;
const OPENAI_CACHE_READ_MULT = (() => {
  const n = Number(process.env.OPENAI_CACHE_READ_MULT);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.5;
})();

type Rate = { inUsd: number; outUsd: number; cacheReadMult: number };

/** Per-model env override, same variable names the worker reads. */
function envRate(modelId: string): { inUsd?: number; outUsd?: number } {
  const key = modelId.toUpperCase().replace(/[.-]/g, "_");
  const inUsd = Number(process.env[`OPENAI_RATE_${key}_IN`]);
  const outUsd = Number(process.env[`OPENAI_RATE_${key}_OUT`]);
  return {
    ...(Number.isFinite(inUsd) && inUsd >= 0 ? { inUsd } : {}),
    ...(Number.isFinite(outUsd) && outUsd >= 0 ? { outUsd } : {}),
  };
}

/** True when a GPT price is still the unverified placeholder — no env override
 *  set for it. The money screens use this to say "estimate", never "list
 *  price", so an unconfirmed number is never dressed as a published one. */
export function isEstimatedRate(modelId: string): boolean {
  const m = (modelId || "").toLowerCase();
  if (!isOpenAiModel(m)) return false;
  const over = envRate(m);
  return over.inUsd === undefined || over.outUsd === undefined;
}

function ratesUsd(modelId: string): Rate {
  const m = (modelId || "").toLowerCase();
  // Most expensive known rate for an unlisted GPT id — a newly-selected model
  // must never bill as if it were free. Env overrides win over both.
  if (isOpenAiModel(m)) {
    return {
      ...(OPENAI_RATES_USD[m] ?? { inUsd: 15, outUsd: 75 }),
      cacheReadMult: OPENAI_CACHE_READ_MULT,
      ...envRate(m),
    };
  }
  const mult = ANTHROPIC_CACHE_READ_MULT;
  if (m.includes("haiku")) return { inUsd: 1, outUsd: 5, cacheReadMult: mult };
  if (m.includes("opus")) return { inUsd: 15, outUsd: 75, cacheReadMult: mult };
  return { inUsd: 3, outUsd: 15, cacheReadMult: mult }; // sonnet, fable (mid-tier approx.), unknown
}

export type SpendEvent = {
  /** Registry agent id ("reply-drafter", "sprks-ai", …) — the ledger's source tag. */
  source: string;
  /** Resolved model id actually called (e.g. claude-sonnet-4-6). */
  model: string;
  /** UNCACHED input only — tokens billed at the full input rate. The OpenAI
   *  caller subtracts cached_tokens before it gets here (its `input_tokens`
   *  includes them, Anthropic's does not); pass the cached remainder as
   *  cacheReadTokens or the same tokens get billed twice. */
  inputTokens: number;
  outputTokens: number;
  cacheCreateTokens?: number;
  /** Tokens served from the provider's prompt cache — Anthropic's
   *  cache_read_input_tokens, OpenAI's input_tokens_details.cached_tokens.
   *  Priced at the provider's own cache-read multiplier (see ratesUsd). */
  cacheReadTokens?: number;
};

/** Insert one spend row. Never throws; awaiting is optional (callers `void` it). */
export async function logAgentSpendServer(event: SpendEvent): Promise<void> {
  const c = getServerClient();
  if (!c) return;
  const r = ratesUsd(event.model);
  const input = Math.max(0, Math.round(event.inputTokens));
  const output = Math.max(0, Math.round(event.outputTokens));
  const cacheCreate = Math.max(0, Math.round(event.cacheCreateTokens ?? 0));
  const cacheRead = Math.max(0, Math.round(event.cacheReadTokens ?? 0));
  const usd =
    (input * r.inUsd +
      output * r.outUsd +
      cacheCreate * r.inUsd * 1.25 +
      cacheRead * r.inUsd * r.cacheReadMult) /
    1_000_000;
  // Which wallet ran this call — cost_cents stays the list-price VALUE either
  // way; billed dollars are derived (api rows only) by the readers.
  //
  // An OpenAI model runs the Codex ChatGPT-subscription OAuth lane ONLY
  // (hard rule 2026-08-07) — flat-rate, no api-key fallback in code. It stamps
  // `codex` (schema vocabulary 20260803170000), which the dollar-cap readers
  // skip by design; cost_cents stays the counterfactual list price, same as
  // Claude-subscription rows. Worker twin: sprks-worker/src/ai/spend.ts.
  const stamp = isOpenAiModel(event.model)
    ? { billing_mode: "codex" as const, plan_label: "codex" }
    : uiBillingStamp();
  try {
    const { error } = await c.from("ai_spend_log").insert({
      source: event.source,
      model: event.model,
      input_tokens: input,
      output_tokens: output,
      cache_create_tokens: cacheCreate,
      cache_read_tokens: cacheRead,
      cost_cents: usd * 100,
      billing_mode: stamp.billing_mode,
      plan_label: stamp.plan_label,
    });
    if (error) console.error("[spendLog.server] insert failed:", error.message);
  } catch (err) {
    console.error("[spendLog.server] insert threw:", err instanceof Error ? err.message : String(err));
  }
}
