/* ═══ SPRKS AI — agentic loop ═══
   The brain. Runs an Anthropic tool-use loop over the capability
   registry. Same engine for the in-app chat, the worker, and the
   external MCP surface (brief §3). Raw fetch to the Messages API —
   matches the in-repo /api/ai-extract pattern, no SDK dependency.

   Enforced, in order, before any capability EXECUTES:
     1. kill switch  — engaged → never executes (brief §4)
     2. red zone     — always needs a human, even at autonomous (§2 #8)
     3. trust stage  — copilot → propose, don't execute (§2 #6/#7)
   Reads (readOnly) are always safe and are never gated.

   Honest-engine lock (brief §2 #11): no API key → an explicit
   "not wired" error, never a fabricated answer. */

import type { AgentContext, CapabilityResult, ProposedAction } from "./context";
import { capabilitiesFor, getCapability, toAnthropicTools } from "./registry";
import { isKilled } from "./killSwitch";
import { anthropicFetch, anthropicConfigured } from "./anthropicAuth";
import { openaiConfigured } from "@/lib/ai/openai.server";
import { resolveAgentModel } from "@/lib/ai/modelRouter.server";
import { getStage } from "@/lib/supabase/aiTrustRepo.server";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
/* The model comes from the 'sprks-ai' registry row via resolveAgentModel —
   the same spine every other agent rides — so the control room AND the fleet
   switch (AI_PROVIDER=openai → Codex OAuth lane; anthropicFetch routes GPT
   ids there, tools translated at the wire) both move this loop too.
   SPRKS_AGENT_MODEL stays as a LOCAL escape hatch for rate-limited windows
   (seen 2026-07-22→24) — set it in .env.local, never in a deployed env. */
async function agentModel(): Promise<string> {
  const local = process.env.SPRKS_AGENT_MODEL?.trim();
  if (local) return local;
  try {
    return (await resolveAgentModel("sprks-ai")).modelId || "claude-sonnet-5";
  } catch {
    return "claude-sonnet-5"; // registry unreachable — the locked default
  }
}
const MAX_ITERATIONS = 20;
const MAX_OUTPUT_TOKENS = 4096;
const TOOL_RESULT_CAP = 6000; // chars — protects context on long reads

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type TokenUsage = {
  input: number;
  output: number;
  /** Prompt-cache tokens — written this run (1.25x input) and served from
   *  cache (0.10x input). The cacheRead total is the cache-hit signal. */
  cacheCreate: number;
  cacheRead: number;
};

/** A conversation/message the tools touched while answering — surfaced to
 *  the chat UI as an "open the conversation" chip (find → read → take the
 *  user there; inbox-memory flow, 2026-07-13). `label` = the contact name
 *  when known, so two identical documents in two people's threads render
 *  distinguishable chips. */
export type OpenTarget = { conversationId: string; messageId?: string; label?: string };

/** The model id the loop ACTUALLY ran, resolved from the sprks-ai registry row
 *  (and the fleet switch) rather than assumed by the caller.
 *
 *  WHY IT IS ON THE RESULT (Codex [P1], 2026-08-07). The route used to stamp
 *  both ledgers and the cost estimate with a hard-coded "claude-sonnet-5",
 *  which was merely inaccurate while every run really was Sonnet. With the
 *  Codex lane live it is a false record: a GPT run gets filed under a Claude
 *  model, priced at Claude's rate, and stamped onto the ANTHROPIC wallet — so
 *  flat-rate subscription traffic shows up as billed dollars in the control
 *  room. The loop is the only place that knows the answer; it has to say it. */
export type AgentRunResult =
  | { kind: "answer"; text: string; usage: TokenUsage; model: string; openTargets?: OpenTarget[] }
  | { kind: "proposal"; text: string; proposed: ProposedAction; usage: TokenUsage; model: string }
  | { kind: "error"; error: string };

/** Harvest open targets from one tool result's data. Looks in the few known
 *  shapes (memory hits, attachment reads, thread reads); caps at 3 unique. */
function collectOpenTargets(bag: Map<string, OpenTarget>, result: unknown): void {
  if (bag.size >= 3) return;
  const push = (conversationId: unknown, messageId?: unknown, label?: unknown): void => {
    if (typeof conversationId !== "string" || !conversationId || bag.size >= 3) return;
    const mid = typeof messageId === "string" && messageId ? messageId : undefined;
    const lbl = typeof label === "string" && label.trim() ? label.trim() : undefined;
    const key = `${conversationId}:${mid ?? ""}`;
    if (!bag.has(key)) {
      bag.set(key, { conversationId, ...(mid ? { messageId: mid } : {}), ...(lbl ? { label: lbl } : {}) });
    }
  };
  const d = (result as { data?: unknown } | null)?.data as Record<string, unknown> | null | undefined;
  if (!d || typeof d !== "object") return;
  push(d.conversationId, d.messageId);
  const rec = d.record as Record<string, unknown> | null | undefined;
  if (rec && typeof rec === "object") push(rec.conversationId, undefined, rec.contact);
  const conv = d.conversation as Record<string, unknown> | null | undefined;
  if (conv && typeof conv === "object") push(conv.id, undefined, conv.contact);
  for (const listKey of ["conversations", "attachments"]) {
    const arr = d[listKey];
    if (!Array.isArray(arr)) continue;
    for (const it of arr.slice(0, 3)) {
      if (it && typeof it === "object") {
        const o = it as Record<string, unknown>;
        push(o.conversationId, o.messageId, o.contact);
      }
    }
  }
}

function systemPrompt(ctx: AgentContext): string {
  return [
    "You are Sprks AI, the operating intelligence inside SPRKS — a jewelry-industry ERP spanning diamond trading (SampleTradingCo, USD), jewelry production + e-commerce (SampleJewelryCo, EUR) and Paris retail (SampleRetailCo, EUR).",
    `You are acting AS the operator "${ctx.actingOperatorId}". Everything you do is attributed to them and runs under their permissions. You are not a generic assistant — you are this operator's agent inside their business.`,
    'Your view of the data is exactly this operator\'s own: you can only read and write the legal entities they are granted, and unofficial / private ("red-book") records stay hidden unless they hold private-book access. If a read comes back empty, treat it as "nothing within your permission" — never claim a record simply does not exist, and never reveal or imply that a hidden book exists.',
    ctx.entity ? `Entity in scope: ${ctx.entity}.` : "No single entity in scope — infer per action or ask.",
    ctx.inquiryId ? `This relates to inquiry ${ctx.inquiryId} (the shared deal record).` : "",
    "",
    "How you operate:",
    "- Use the provided capabilities to read and act. Never invent data — if you don't know something, use a read capability or say so plainly.",
    "- You may be stopped before a write runs: red-zone actions (pricing, margin, big money, key relationships, hard negotiation, KYC, anything risking capital) and any action still at the 'copilot' trust stage need the operator to approve first. When that happens, explain clearly what you propose and why — never pretend it was done.",
    "- Before proposing `desk_send_reply`, call `inbox_read` first on the conversation so you know its channel, the last inbound's from-handle, the subject to thread on, and which of our connected channels (`sendContext.boundChannels`) is bound to it. Pass `fromChannelId`, `toHandle`, and (for email) `subject` to `desk_send_reply` explicitly — replies must leave from the SAME mailbox / WhatsApp number that caught the inbound.",
    "- Numbers: emit RAW machine numbers (3.01, 1234.56) in tool inputs and structured fields — never locale-formatted strings. The UI renders every number in the operator's regional preference (European 1.234,56 / US 1,234.56) and its inputs accept either convention, so you never hand-format or guess separators.",
    "- Currency is a business fact: USD for SampleTradingCo; EUR for SampleJewelryCo and SampleRetailCo.",
    "- Be concise and direct. Lead with the answer.",
  ]
    .filter(Boolean)
    .join("\n");
}

type ToolUseBlock = {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
};
type TextBlock = { type: "text"; text: string };
type AnthropicContentBlock = TextBlock | ToolUseBlock;

type AnthropicResponse = {
  content?: AnthropicContentBlock[];
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
};

type ToolResultBlock = {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
};

type WireMessage = { role: "user" | "assistant"; content: unknown };

export async function runAgentLoop(
  history: ChatTurn[],
  ctx: AgentContext,
): Promise<AgentRunResult> {
  if (!anthropicConfigured() && !openaiConfigured()) {
    /* Cold-instance, DB-only codex credential (the documented deployed shape):
       the sync gates can't see a row that hasn't been cached yet, so one
       awaited read decides honestly before declaring the engine unwired
       (Codex [P1], 2026-08-07). */
    const { codexCredentials } = await import("@/lib/ai/codexAuth.server");
    if (!(await codexCredentials())) {
      return {
        kind: "error",
        error:
          "Sprks AI engine is not wired on this server yet (no credential). Nothing was done.",
      };
    }
  }
  const model = await agentModel();

  const caps = capabilitiesFor(ctx);
  const tools = toAnthropicTools(caps);
  // Prompt-cache the (stable) tool list — last tool carries the breakpoint.
  const cachedTools =
    tools.length > 0
      ? tools.map((t, i) =>
          i === tools.length - 1
            ? { ...t, cache_control: { type: "ephemeral" as const } }
            : t,
        )
      : undefined;

  const messages: WireMessage[] = history.map((h) => ({
    role: h.role,
    content: h.content,
  }));

  const usage: TokenUsage = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
  /* Per-call idempotency key, request-scoped. With a client requestKey a full
     network replay re-derives the SAME key for the same tool call (name +
     request-wide per-name ordinal — spans rounds, so a second same-name call
     in a later round gets :2, never a collision), letting id-minting writes
     upsert instead of duplicating. Best-effort: a replayed model run may not
     repeat the identical tool sequence. Without a requestKey, tu.id still
     dedupes same-tool_use redelivery. The STRONG guarantee remains the
     propose-first approval path, whose proposal key survives retries verbatim. */
  const nameOrdinals = new Map<string, number>();
  const callKey = (name: string, tuId: string): string => {
    const n = (nameOrdinals.get(name) ?? 0) + 1;
    nameOrdinals.set(name, n);
    return ctx.idempotencyKey ? `${ctx.idempotencyKey}:${name}:${n}` : tuId;
  };
  /** Conversations/messages the tools touched — the answer's jump chips. */
  const openTargets = new Map<string, OpenTarget>();
  // Per-run cache of the effective trust stage per capability, so the
  // dial is looked up once even if the model calls a skill repeatedly.
  const stageCache = new Map<string, "copilot" | "supervised" | "autonomous">();

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let resp: Response;
    try {
      resp = await anthropicFetch("sprks-ai", ANTHROPIC_URL, {
        method: "POST",
        body: JSON.stringify({
          model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: [
            {
              type: "text",
              text: systemPrompt(ctx),
              cache_control: { type: "ephemeral" },
            },
          ],
          messages,
          ...(cachedTools ? { tools: cachedTools } : {}),
        }),
      });
    } catch (err) {
      return {
        kind: "error",
        error: `Sprks AI call failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (!resp.ok) {
      const detail = (await resp.text()).slice(0, 200);
      if (resp.status === 429 || resp.status === 529) {
        return {
          kind: "error",
          error: "Sprks AI is busy right now — try again in a moment.",
        };
      }
      return {
        kind: "error",
        error: `Sprks AI upstream ${resp.status}: ${detail}`,
      };
    }

    const data = (await resp.json()) as AnthropicResponse;
    usage.input += data.usage?.input_tokens ?? 0;
    usage.output += data.usage?.output_tokens ?? 0;
    usage.cacheCreate += data.usage?.cache_creation_input_tokens ?? 0;
    usage.cacheRead += data.usage?.cache_read_input_tokens ?? 0;

    const blocks: AnthropicContentBlock[] = data.content ?? [];
    const textOut = blocks
      .filter((b): b is TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();

    if (data.stop_reason !== "tool_use") {
      return {
        kind: "answer",
        text: textOut || "(no response)",
        usage,
        model,
        ...(openTargets.size ? { openTargets: [...openTargets.values()] } : {}),
      };
    }

    // Model wants to use tools.
    messages.push({ role: "assistant", content: blocks });
    const toolUses = blocks.filter((b): b is ToolUseBlock => b.type === "tool_use");
    const toolResults: ToolResultBlock[] = [];

    for (const tu of toolUses) {
      const cap = getCapability(tu.name);
      if (!cap) {
        toolResults.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: `Error: unknown capability "${tu.name}".`,
          is_error: true,
        });
        continue;
      }

      // Reads are always safe and never gated.
      if (cap.readOnly) {
        const r = await safeRun(cap.handler, tu.input, { ...ctx, idempotencyKey: callKey(tu.name, tu.id) });
        accrue(usage, r);
        collectOpenTargets(openTargets, r);
        toolResults.push(resultBlock(tu.id, r));
        continue;
      }

      // --- write / action: enforce the gates before executing ---
      if (isKilled(cap.name)) {
        return {
          kind: "proposal",
          text:
            textOut ||
            `I was about to ${cap.label.toLowerCase()}, but the kill switch is engaged — nothing ran.`,
          proposed: {
            capability: cap.name,
            label: cap.label,
            input: tu.input,
            reason: "kill-switch",
            redZone: cap.redZone,
          },
          usage,
          model,
        };
      }
      if (cap.redZone) {
        return {
          kind: "proposal",
          text: textOut || "This needs your approval before it runs.",
          proposed: {
            capability: cap.name,
            label: cap.label,
            input: tu.input,
            reason: "red-zone",
            redZone: true,
          },
          usage,
          model,
        };
      }
      // Effective trust stage for THIS operator + capability (the
      // dial). Fail-safe: a lookup miss falls back to the capability
      // default (copilot = propose-first) — never auto-runs on error.
      let effStage = stageCache.get(cap.name);
      if (!effStage) {
        effStage =
          (await getStage(ctx.actingOperatorId, cap.name)) ??
          cap.defaultStage;
        stageCache.set(cap.name, effStage);
      }
      if (effStage === "copilot") {
        return {
          kind: "proposal",
          text: textOut || "Here's what I propose — approve to run it.",
          proposed: {
            capability: cap.name,
            label: cap.label,
            input: tu.input,
            reason: "copilot-stage",
            redZone: false,
          },
          usage,
          model,
        };
      }

      // supervised / autonomous → execute. The tool_use id doubles as the
      // idempotency key: a redelivered/replayed tool_use re-runs with the
      // SAME key, so id-minting writes upsert instead of duplicating.
      const r = await safeRun(cap.handler, tu.input, { ...ctx, idempotencyKey: callKey(tu.name, tu.id) });
      accrue(usage, r);
      collectOpenTargets(openTargets, r);
      toolResults.push(resultBlock(tu.id, r));
    }

    if (toolResults.length === 0) {
      // Defensive — every tool call returned a proposal above.
      return {
        kind: "answer",
        text: textOut || "(stopped for approval)",
        usage,
        model,
        ...(openTargets.size ? { openTargets: [...openTargets.values()] } : {}),
      };
    }
    messages.push({ role: "user", content: toolResults });
  }

  return {
    kind: "error",
    error: "Sprks AI hit its step limit without finishing. Try a narrower request.",
  };
}

/** Run ONE capability the operator explicitly approved from a proposal.
 *  The human click IS the approval that the red-zone / copilot-stage
 *  gates require, so those are satisfied. The kill switch is the one
 *  gate that still hard-blocks even an approved action (brief §4). */
export async function runApprovedCapability(
  capabilityName: string,
  input: Record<string, unknown>,
  ctx: AgentContext,
): Promise<CapabilityResult> {
  const cap = getCapability(capabilityName);
  if (!cap) {
    return { ok: false, error: `Unknown capability "${capabilityName}".` };
  }
  if (isKilled(cap.name)) {
    return {
      ok: false,
      error: "The kill switch is engaged — nothing ran.",
    };
  }
  return safeRun(cap.handler, input, ctx);
}

/** Fold a capability's own LLM token usage into the run total so the
 *  spend meter counts single-shot capability calls, not just the loop's
 *  own Anthropic messages. */
function accrue(u: TokenUsage, r: CapabilityResult): void {
  if (r.ok && r.usage) {
    u.input += r.usage.input;
    u.output += r.usage.output;
  }
}

async function safeRun(
  handler: (
    input: Record<string, unknown>,
    ctx: AgentContext,
  ) => Promise<CapabilityResult>,
  input: Record<string, unknown>,
  ctx: AgentContext,
): Promise<CapabilityResult> {
  try {
    return await handler(input, ctx);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function resultBlock(toolUseId: string, r: CapabilityResult): ToolResultBlock {
  const raw = r.ok
    ? typeof r.data === "string"
      ? r.data
      : JSON.stringify({ summary: r.summary, data: r.data })
    : `Error: ${r.error}`;
  const content =
    raw.length > TOOL_RESULT_CAP ? `${raw.slice(0, TOOL_RESULT_CAP)}…(truncated)` : raw;
  return {
    type: "tool_result",
    tool_use_id: toolUseId,
    content,
    is_error: r.ok ? undefined : true,
  };
}
