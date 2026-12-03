/* The model router — one door for every single-shot AI call so a model swap in
 * the control room takes effect everywhere without touching call sites.
 *
 *   callForAgent("reply-drafter", { system, user })
 *
 * replaces the old
 *
 *   callClaude({ system, user, model: MODEL })
 *
 * pattern. It reads the agent's chosen model from the ai_agents registry, maps
 * it through the catalog, and routes to the right provider. Fail-safe: any read
 * error / unknown slug / unwired provider falls back to the agent's policy
 * default (always a wired Claude model), so a control-room mistake or a DB blip
 * can never brick an AI agent. Mirror of the worker's resolveAgentModel
 * (sprks-worker/src/agentControl.ts) — keep behaviour in sync. */

import { createClient } from "@supabase/supabase-js";
import { callClaude } from "@/logic/agent/anthropic";
import { callOpenAi } from "./openai.server";
import { logAgentSpendServer } from "./spendLog.server";
import { effectiveEntry, type ModelEntry, type ModelProvider } from "./modelCatalog";

/** Best-effort read of an agent's chosen model slug from the registry. Returns
 *  null on any failure so the caller falls back to the policy default. */
async function readAgentSlug(agentId: string): Promise<string | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try {
    const c = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await c
      .from("ai_agents")
      .select("model")
      .eq("id", agentId)
      .maybeSingle();
    if (error) return null;
    return (data?.model as string | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Pure: slug (already read) → the entry to use, with the safe fallback applied.
 *  Exposed for callers/tests that already hold the slug. */
export function resolveEntry(agentId: string, slug: string | null): ModelEntry {
  // Enforce the agent's policy on READ too (not just on set): a stored slug is
  // honored only if it's allowed for this agent (isModelAllowed also requires a
  // wired model). Anything else — 'local' (empty modelId), an unwired/disallowed
  // value, a stale seed — falls back to the safe default (Codex worker ship P2).
  // The stored slug (or the policy default) picks the TIER; the fleet's provider
  // preference then decides WHICH PROVIDER serves that tier. Without the second
  // step AI_PROVIDER=openai moved only the 3 agents with no stored model.
  //
  // The rule itself lives in the pure catalog (effectiveEntry) because the
  // control room has to DISPLAY the same verdict this function EXECUTES — see
  // its comment. This stays the router's door; it just stopped owning a second
  // copy of the logic. It also inherits the transport pin: a pinned agent
  // (doc-extract / attachment-view / sprks-ai) stays on Claude even under
  // AI_PROVIDER=openai, because it posts to Anthropic itself.
  return effectiveEntry(agentId, slug);
}

/** Resolve an agent id → the model entry it should run on right now. */
export async function resolveAgentModel(agentId: string): Promise<ModelEntry> {
  return resolveEntry(agentId, await readAgentSlug(agentId));
}

export type AgentCallOpts = { system: string; user: string; maxTokens?: number };

export type AgentCallResult =
  | {
      ok: true;
      text: string;
      /** input EXCLUDES cached input tokens on both providers (Anthropic reports
       *  them separately; the OpenAI caller subtracts them) — so `input` always
       *  means "tokens billed at the full input rate", and cachedInput is the
       *  cheap remainder. Undefined when the provider reported no cache hit. */
      usage: { input: number; output: number; cachedInput?: number };
      modelId: string;
      provider: ModelProvider;
    }
  | { ok: false; error: string };

/** Resolve agentId → model → call the right provider. Same success shape as
 *  callClaude, plus the modelId/provider actually used (for usage logging).
 *  OpenAI is a clean, honest stub until the adapter lands. */
export async function callForAgent(
  agentId: string,
  opts: AgentCallOpts,
): Promise<AgentCallResult> {
  const entry = await resolveAgentModel(agentId);
  if (entry.provider === "anthropic") {
    const r = await callClaude({
      system: opts.system,
      user: opts.user,
      model: entry.modelId,
      maxTokens: opts.maxTokens,
    });
    if (!r.ok) return r;
    // Complete-ledger stamp (control room Phase 1): every FE agent call lands
    // in ai_spend_log like the worker's do. Fire-and-forget — never blocks or
    // fails the call.
    void logAgentSpendServer({
      source: agentId,
      model: entry.modelId,
      inputTokens: r.usage.input,
      outputTokens: r.usage.output,
    });
    return {
      ok: true,
      text: r.text,
      usage: r.usage,
      modelId: entry.modelId,
      provider: "anthropic",
    };
  }
  if (entry.provider === "openai") {
    // Wired 2026-08-06. Symmetric with the Anthropic branch above, including the
    // fire-and-forget ledger stamp — an agent must cost the same to observe
    // whichever engine answered it.
    const r = await callOpenAi({
      system: opts.system,
      user: opts.user,
      model: entry.modelId,
      maxTokens: opts.maxTokens,
      source: agentId,
    });
    if (!r.ok) return r;
    // cacheReadTokens carries OpenAI's cached-input hit. It MUST travel: the
    // caller already subtracted it from `input`, so dropping it here would bill
    // a cached call as if the cached half had never been sent — the FE ledger
    // would then disagree with the worker ledger for the identical call, on the
    // same table the daily cap sums.
    void logAgentSpendServer({
      source: agentId,
      model: entry.modelId,
      inputTokens: r.usage.input,
      outputTokens: r.usage.output,
      cacheReadTokens: r.usage.cachedInput,
    });
    return {
      ok: true,
      text: r.text,
      usage: r.usage,
      modelId: entry.modelId,
      provider: "openai",
    };
  }
  return { ok: false, error: "This agent has no language model configured." };
}
