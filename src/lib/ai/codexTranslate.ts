/* Anthropic Messages ⇄ OpenAI Responses translation — FE edition, pure and
 * dependency-free.
 *
 * The FE twin of sprks-worker/src/ai/openaiTranslate.ts, PLUS the one thing
 * the worker deliberately refuses: TOOLS. The Sprks-AI loop (logic/agent/
 * loop.ts) is built on Anthropic's tool_use / tool_result / stop_reason
 * vocabulary across 84 capability definitions; translating at the wire keeps
 * that entire loop — its gates, proposals, idempotency keys and audit — byte
 * identical while the engine underneath is the Codex Responses API.
 *
 * Vocabulary map:
 *   Anthropic                      Responses
 *   tools[{name,description,       tools[{type:"function", name, description,
 *          input_schema}]                 parameters}]
 *   assistant tool_use block   →   {type:"function_call", call_id, name,
 *                                   arguments: JSON string}
 *   user tool_result block     →   {type:"function_call_output", call_id,
 *                                   output}
 *   stop_reason "tool_use"     ←   any function_call item in `output`
 *
 * Round-trip note: the Codex call_id rides inside the synthesized Anthropic
 * tool_use block's `id`, so when the loop echoes history back the pairing
 * survives verbatim. loop.ts treats ids as opaque — nothing there changes.
 */

/* ── Anthropic request shapes (subset the FE actually sends) ─────────────── */

export type AnthTextBlock = { type: "text"; text: string; cache_control?: unknown };
export type AnthImageBlock = {
  type: "image";
  source: { type: "base64"; media_type: string; data: string };
};
export type AnthToolUseBlock = {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
};
export type AnthToolResultBlock = {
  type: "tool_result";
  tool_use_id: string;
  content: string | Array<{ type: string; text?: string }>;
  is_error?: boolean;
};
export type AnthBlock =
  | AnthTextBlock
  | AnthImageBlock
  | AnthToolUseBlock
  | AnthToolResultBlock
  | { type: string; [k: string]: unknown };

export type AnthMessage = { role: "user" | "assistant"; content: string | AnthBlock[] };

export type AnthTool = {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
  cache_control?: unknown;
};

export type AnthRequest = {
  model: string;
  max_tokens?: number;
  system?: string | AnthTextBlock[];
  messages: AnthMessage[];
  temperature?: number;
  tools?: AnthTool[];
};

/** Flatten Anthropic's system into one instructions string. cache_control
 *  markers are DROPPED on purpose — OpenAI caches prefixes automatically. */
function systemToInstructions(system: AnthRequest["system"]): string | undefined {
  if (!system) return undefined;
  if (typeof system === "string") return system;
  const joined = system
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n\n");
  return joined.length ? joined : undefined;
}

function toolResultText(c: AnthToolResultBlock["content"]): string {
  if (typeof c === "string") return c;
  return c
    .filter((b) => b && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("");
}

/** One Anthropic message → an ordered list of Responses input items. Mixed
 *  content splits: text/image runs stay grouped in a `message` item; every
 *  tool_use / tool_result becomes its own top-level item (that is where the
 *  Responses API wants them). */
function messageToItems(m: AnthMessage): Array<Record<string, unknown>> {
  if (typeof m.content === "string") {
    return [
      {
        type: "message",
        role: m.role,
        content: [{ type: m.role === "assistant" ? "output_text" : "input_text", text: m.content }],
      },
    ];
  }
  const items: Array<Record<string, unknown>> = [];
  let run: Array<Record<string, unknown>> = [];
  const flushRun = () => {
    if (!run.length) return;
    items.push({ type: "message", role: m.role, content: run });
    run = [];
  };
  for (const b of m.content) {
    if (b.type === "text") {
      run.push({
        type: m.role === "assistant" ? "output_text" : "input_text",
        text: (b as AnthTextBlock).text,
      });
    } else if (b.type === "image") {
      const src = (b as AnthImageBlock).source;
      run.push({ type: "input_image", image_url: `data:${src.media_type};base64,${src.data}` });
    } else if (b.type === "tool_use") {
      flushRun();
      const t = b as AnthToolUseBlock;
      items.push({
        type: "function_call",
        call_id: t.id,
        name: t.name,
        arguments: JSON.stringify(t.input ?? {}),
      });
    } else if (b.type === "tool_result") {
      flushRun();
      const t = b as AnthToolResultBlock;
      items.push({
        type: "function_call_output",
        call_id: t.tool_use_id,
        output: toolResultText(t.content),
      });
    } else if (b.type === "document") {
      /* PDFs (Codex [P1], 2026-08-07). Images cross this boundary fine; a PDF
         does not, and guessing is worse than refusing. The public Responses API
         takes an input_file part, but this backend is chatgpt.com/backend-api/
         codex, which has already been measured rejecting parameters the public
         API accepts (max_output_tokens, temperature — live probe 08-07). An
         unverified shape here would turn every cert read and document import
         into a silent mis-parse rather than a visible failure.

         So: the agents that actually send PDFs — doc-extract and
         attachment-view — stay in ANTHROPIC_PINNED_AGENTS and never reach this
         translator at all. This branch is the backstop for a NEW call site that
         forgets, and it names the fix rather than emitting a generic
         "unsupported block" that reads like a bug in the caller's data. */
      throw new Error(
        "codex-translate: PDF (document) blocks have no verified equivalent on the Codex OAuth backend — " +
          "keep this agent in ANTHROPIC_PINNED_AGENTS, or land a live-proven input_file translation first",
      );
    } else {
      throw new Error(`codex-translate: unsupported content block type "${b.type}"`);
    }
  }
  flushRun();
  return items;
}

export function toResponsesRequest(body: AnthRequest): Record<string, unknown> {
  const out: Record<string, unknown> = {
    model: body.model,
    input: body.messages.flatMap(messageToItems),
    // Business records — nothing gets retained server-side for a feature we
    // do not use.
    store: false,
  };
  const instructions = systemToInstructions(body.system);
  if (instructions) out.instructions = instructions;
  if (body.tools?.length) {
    out.tools = body.tools.map((t) => ({
      type: "function",
      name: t.name,
      description: t.description ?? "",
      parameters: t.input_schema,
      strict: false,
    }));
  }
  if (typeof body.max_tokens === "number") out.max_output_tokens = body.max_tokens;
  if (typeof body.temperature === "number") out.temperature = body.temperature;
  return out;
}

/* ── Response: Responses → Anthropic Messages ────────────────────────────── */

type OpenAiUsage = {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
};

export type OpenAiResponse = {
  id?: string;
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: Array<{
    type?: string;
    id?: string;
    call_id?: string;
    name?: string;
    arguments?: string;
    /** `refusal` is a first-class content part, NOT a text part — it carries no
     *  `text` field, so any filter written around `text` drops it silently. */
    content?: Array<{ type?: string; text?: string; refusal?: string }>;
  }>;
  usage?: OpenAiUsage;
};

/** Is this 200 actually an answer? Returns a human reason when it is NOT.
 *
 *  AN HTTP 200 IS NOT THE SAME AS "IT ANSWERED" — dev's 2026-08-06 lesson,
 *  carried onto the new transport (merge, 08-07). Two states arrive as a
 *  perfectly healthy 200 and contain no usable answer:
 *
 *    - a REFUSAL: the model declined, and said so in a `refusal` content part.
 *      Nothing here has a `text` field, so the text flattener below returns ""
 *      and the caller gets ok:true with empty content.
 *    - an INCOMPLETE that is not a token stop: `content_filter` is the one that
 *      happens in practice. status:"incomplete" with partial or empty output.
 *
 *  Left alone, both come back as a successful empty answer. Every caller here
 *  parses that as JSON and reports "the model returned malformed JSON", so the
 *  operator hunts a prompt bug that does not exist. codexFetch turns a non-null
 *  return from this function into a real error response instead.
 *
 *  `max_output_tokens` is deliberately NOT a non-answer: it is the legitimate
 *  Anthropic state "max_tokens", the agent loop reads it from stop_reason, and
 *  the partial text is real. The single-shot wrapper, which has no stop_reason
 *  channel, refuses it separately on its own side. */
export function nonAnswerReason(r: OpenAiResponse): string | null {
  for (const item of r.output ?? []) {
    for (const c of item.content ?? []) {
      if (c && c.type === "refusal") {
        const detail = (c.refusal ?? c.text ?? "").trim();
        return `the model declined this request${detail ? `: ${detail.slice(0, 200)}` : "."}`;
      }
    }
  }
  if (r.status === "incomplete" && r.incomplete_details?.reason !== "max_output_tokens") {
    const reason = r.incomplete_details?.reason ?? "";
    return reason === "content_filter"
      ? "the content filter stopped it mid-answer"
      : `it stopped early${reason ? ` (${reason})` : ` (status: ${r.status})`}`;
  }
  return null;
}

/** Anthropic-shaped body so loop.ts's block parsing, stop_reason branch and
 *  usage accounting keep working unchanged.
 *  NOTE input_tokens: OpenAI's number INCLUDES cached tokens, Anthropic's
 *  excludes them — subtract so cost math can't double-bill the cached part. */
export function toAnthropicResponse(r: OpenAiResponse): Record<string, unknown> {
  const content: Array<Record<string, unknown>> = [];
  let sawToolCall = false;
  for (const item of r.output ?? []) {
    if (item.type === "message") {
      const text = (item.content ?? [])
        .filter((c) => c && (c.type === "output_text" || typeof c.text === "string"))
        .map((c) => c.text ?? "")
        .join("");
      if (text) content.push({ type: "text", text });
    } else if (item.type === "function_call") {
      sawToolCall = true;
      let input: Record<string, unknown> = {};
      try {
        input = JSON.parse(item.arguments || "{}") as Record<string, unknown>;
      } catch {
        /* malformed arguments — surface the raw string so the tool can reject it */
        input = { __raw_arguments: item.arguments ?? "" };
      }
      content.push({
        type: "tool_use",
        // call_id is what a function_call_output must reference — it rides in
        // the Anthropic block id and round-trips through the loop untouched.
        id: item.call_id ?? item.id ?? "call_unknown",
        name: item.name ?? "",
        input,
      });
    }
    // reasoning and anything else: no user-visible content — skipped.
  }
  const cached = r.usage?.input_tokens_details?.cached_tokens ?? 0;
  const rawIn = r.usage?.input_tokens ?? 0;
  const stopReason = sawToolCall
    ? "tool_use"
    : r.status === "incomplete" && r.incomplete_details?.reason === "max_output_tokens"
      ? "max_tokens"
      : "end_turn";
  return {
    id: r.id ?? "codex_response",
    type: "message",
    role: "assistant",
    model: r.model ?? "",
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: Math.max(0, rawIn - cached),
      output_tokens: r.usage?.output_tokens ?? 0,
      cache_creation_input_tokens: r.usage?.input_tokens_details?.cache_write_tokens ?? 0,
      cache_read_input_tokens: cached,
    },
  };
}

/** OpenAI's error body → the Anthropic error shape every FE caller parses. */
export function toAnthropicError(status: number, body: string): string {
  let type = "api_error";
  let message = body.slice(0, 500);
  try {
    const j = JSON.parse(body) as { error?: { type?: string; code?: string; message?: string }; detail?: string };
    if (j.error) {
      message = j.error.message ?? message;
      const code = j.error.code ?? j.error.type ?? "";
      if (status === 401 || status === 403) type = "authentication_error";
      else if (status === 429) type = /quota|billing|insufficient/i.test(code) ? "billing_error" : "rate_limit_error";
      else if (status === 400) type = "invalid_request_error";
      else if (status >= 500) type = "api_error";
    } else if (typeof j.detail === "string") {
      message = j.detail;
    }
  } catch {
    /* non-JSON — keep raw text, the status carries the meaning */
  }
  return JSON.stringify({ type: "error", error: { type, message } });
}
