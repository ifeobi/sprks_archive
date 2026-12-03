/* OpenAI single-shot caller — the FE twin of logic/agent/anthropic.callClaude.
 *
 * Same in/out shape as callClaude on purpose, so callForAgent's two provider
 * branches stay symmetric and the ledger/telemetry around them does not have to
 * know which one ran.
 *
 * REWIRED 2026-08-07 (hard rule): the transport is the Codex ChatGPT-OAuth
 * lane via codexFetch.server — api.openai.com and OPENAI_API_KEY are gone from
 * this path entirely. When the subscription window is exhausted the call fails
 * loudly with the reset time; there is NO api-key fallback, by design.
 *
 * Failures land in ai_call_failures through the same logger the Anthropic side
 * uses (inside codexFetch), so a provider outage looks the same in the health
 * strip whichever engine is running — the 2026-07-30 lesson.
 *
 * WHAT SURVIVED THE REWIRE, and what deliberately did not (merge, 2026-08-07).
 * dev's 08-06 hardening put three refusals in this file. Two are still here,
 * one is gone on purpose:
 *   - the daily dollar cap at the door: GONE, correctly. It existed because an
 *     api.openai.com call is always real dollars. The Codex lane is flat-rate
 *     subscription traffic outside the dollar cap — gating it here is exactly
 *     the bug that parked the whole fleet on 08-07 (see the wallet-ladder
 *     handover). The plan window, not the cap, is this lane's ceiling.
 *   - "an HTTP 200 is not the same as it answered": KEPT, moved. Refusals and
 *     non-token-stop incompletes are now caught one layer down, in codexFetch,
 *     where the raw Responses shape still exists; a TRUNCATED answer is caught
 *     here (see the stop_reason gate below).
 *   - cached input priced at the cache-read rate: KEPT. The subtraction happens
 *     in codexTranslate; this wrapper carries the count out to the ledger.
 */

import { codexFetch } from "./codexFetch.server";
import { codexConfigured } from "./codexAuth.server";

export type OpenAiCallResult =
  | {
      ok: true;
      text: string;
      /** input is the UNCACHED remainder — cached input is reported separately
       *  in cachedInput and priced at the cache-read rate. See the usage note at
       *  the bottom of this file for why the subtraction is mandatory. */
      usage: { input: number; output: number; cachedInput: number };
    }
  | { ok: false; error: string };

async function record(f: {
  source: string;
  model: string | null;
  httpStatus: number | null;
  errorType?: string | null;
  errorMessage?: string | null;
  blockedLocally?: boolean;
}): Promise<void> {
  try {
    const m = await import("@/lib/ai/failureLog.server");
    // billing_mode/plan_label are stamped inside logAiFailureServer from the
    // model id — a Codex failure files against the Codex wallet, not Claude's.
    await m.logAiFailureServer(f);
  } catch {
    /* telemetry must never break a call */
  }
}

export function openaiConfigured(): boolean {
  // OAuth-only: an OPENAI_API_KEY alone no longer lights this up.
  return codexConfigured();
}

export async function callOpenAi(opts: {
  system: string;
  user: string;
  model: string;
  maxTokens?: number;
  /** Registry agent id — same vocabulary as ai_spend_log.source. */
  source?: string;
}): Promise<OpenAiCallResult> {
  const source = opts.source ?? "unknown";
  let res: Response;
  try {
    res = await codexFetch(source, {
      model: opts.model,
      max_tokens: opts.maxTokens ?? 4096,
      system: opts.system,
      messages: [{ role: "user", content: opts.user }],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Could not reach the Codex lane: ${message}` };
  }

  const raw = await res.text();
  if (!res.ok) {
    try {
      const j = JSON.parse(raw) as { error?: { message?: string } };
      return { ok: false, error: j.error?.message ?? raw.slice(0, 300) };
    } catch {
      return { ok: false, error: raw.slice(0, 300) };
    }
  }

  try {
    const j = JSON.parse(raw) as {
      stop_reason?: string;
      content?: Array<{ type?: string; text?: string }>;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
      };
    };

    /* ── A truncated answer is not an answer, on THIS path ────────────────────
       codexFetch already turns a refusal and a content-filter stop into a real
       error response, so they never reach here. What still arrives intact is
       the legitimate Anthropic state "max_tokens": the model was mid-sentence
       when the output budget ran out.

       For the agent loop that is a normal, readable state — it has a
       stop_reason channel. This single-shot result type does NOT: the caller
       sees text or an error. Every caller here parses that text as JSON, so a
       truncated body comes back as "the model returned malformed JSON" and the
       operator hunts a prompt bug that does not exist. dev's 08-06 commit
       closed exactly this; keep it closed. */
    if (j.stop_reason === "max_tokens") {
      const message =
        "The model ran out of output budget mid-answer (raise maxTokens for this call).";
      await record({
        source,
        model: opts.model,
        httpStatus: 200,
        errorType: "incomplete_response",
        errorMessage: message,
      });
      return { ok: false, error: message };
    }

    const text = (j.content ?? [])
      .filter((c) => c && c.type === "text" && typeof c.text === "string")
      .map((c) => c.text as string)
      .join("");

    /* ── Cached input, priced the way the worker prices it ───────────────────
       OpenAI reports cached prompt tokens TWICE: inside usage.input_tokens AND
       again in input_tokens_details.cached_tokens. Anthropic's input_tokens
       EXCLUDES its cached counterpart. codexTranslate already did the
       subtraction and reports the cached half as cache_read_input_tokens — but
       the count has to survive THIS boundary too, or the ledger silently prices
       repeated long prompts as if nothing was cached. The cache-read MULTIPLIER
       lives in spendLog.server.ts, mirrored from the worker's cost.ts. */
    return {
      ok: true,
      text,
      usage: {
        input: Math.max(0, j.usage?.input_tokens ?? 0),
        output: j.usage?.output_tokens ?? 0,
        cachedInput: Math.max(0, j.usage?.cache_read_input_tokens ?? 0),
      },
    };
  } catch (err) {
    const message = `Codex returned an unreadable body: ${err instanceof Error ? err.message : String(err)}`;
    return { ok: false, error: message };
  }
}
