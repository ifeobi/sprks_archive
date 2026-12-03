/* ═══ SPRKS AI — shared single-shot Anthropic call ═══
   For capability handlers that need their own one-shot Claude call
   (spec extraction, reply/offer drafting). Raw fetch, mirrors
   /api/ai-extract. Honest-engine lock: no key → explicit error,
   never a fabricated answer. The multi-turn agentic loop has its own
   call path in loop.ts — this is only for single-shot handlers. */

import { anthropicFetch, anthropicConfigured } from "./anthropicAuth";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

export type ClaudeCallResult =
  | { ok: true; text: string; usage: { input: number; output: number } }
  | { ok: false; error: string };

export async function callClaude(opts: {
  system: string;
  user: string;
  model?: string;
  maxTokens?: number;
  /** Ledger tag for this caller — lands in ai_call_failures.source so a failing
   *  handler is identifiable. Defaults to a shared bucket when unset. */
  source?: string;
}): Promise<ClaudeCallResult> {
  if (!anthropicConfigured()) {
    return {
      ok: false,
      error: "Sprks AI engine not wired on this server yet (no API key).",
    };
  }
  try {
    const resp = await anthropicFetch(opts.source ?? "agent-single-shot", ANTHROPIC_URL, {
      method: "POST",
      body: JSON.stringify({
        model: opts.model ?? "claude-haiku-4-5-20251001",
        max_tokens: opts.maxTokens ?? 512,
        system: opts.system,
        messages: [{ role: "user", content: opts.user }],
      }),
    });
    if (!resp.ok) {
      const detail = (await resp.text()).slice(0, 200);
      return { ok: false, error: `Anthropic ${resp.status}: ${detail}` };
    }
    const data = (await resp.json()) as {
      content?: Array<{ type: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = data.content?.find((c) => c.type === "text")?.text ?? "";
    return {
      ok: true,
      text: text.trim(),
      usage: {
        input: data.usage?.input_tokens ?? 0,
        output: data.usage?.output_tokens ?? 0,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Strip markdown fences + isolate the JSON object the model returned. */
export function extractJson(raw: string): unknown {
  const fenced = raw
    .replace(/^```(?:json)?\s*\n?/i, "")
    .replace(/\n?```\s*$/i, "")
    .trim();
  const match = fenced.match(/\{[\s\S]*\}/);
  return JSON.parse(match ? match[0] : fenced);
}
