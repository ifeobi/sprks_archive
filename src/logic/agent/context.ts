/* ═══ SPRKS AI — capability contract + agent context ═══
   The spine. Every business action an operator can take is a Capability:
   one server-side function the human UI, the in-app agent loop, and the
   external MCP surface all invoke the same way.
   Brief: src/docs/briefs/sprks-ai-architecture.md (locked 2026-05-18). */

import type { EntityId } from "@/logic/ai/chatTypes";

/** Per-task trust ladder (April agent brief; brief §2 #6).
 *  - copilot     — every action human-approved (default for new capabilities)
 *  - supervised  — routine steps self-run; human handles judgment + guardrails
 *  - autonomous  — full cycle within guardrails; kill switch always live
 *  A capability never graduates a stage without proven reliability. */
export type AutonomyStage = "copilot" | "supervised" | "autonomous";

/** Who/what is invoking, and as whom. The AI always acts AS a specific
 *  operator — never anonymously (brief §2 #4). */
export type ActorKind = "human" | "agent";

/** Where the invocation entered the spine from. */
export type AgentSource = "ui" | "chat" | "worker" | "mcp" | "team";

export type AgentContext = {
  /** The operator this call acts AS — permissions, audit attribution and
   *  reply style all key off this. Never empty. */
  actingOperatorId: string;
  /** human = a person clicked it; agent = the loop decided it. */
  actingAs: ActorKind;
  /** Surface the call came from. */
  source: AgentSource;
  /** Entity in scope, when the action is entity-bound. */
  entity?: EntityId | null;
  /** Book selected in the invoking UI at the start of the request. Writes must
   *  stamp this snapshot instead of silently defaulting every AI action blue. */
  isBlue?: boolean;
  /** Inquiry this action belongs to — the shared "deal object"
   *  (brief §2 #3: the deal object IS the Inquiry, no twin entity). */
  inquiryId?: string | null;
  /** Trust stage the runtime enforces for this call. */
  autonomyStage: AutonomyStage;
  /** True when the call comes from the external MCP surface
   *  (Claude Desktop / phone). Restricts to the safe subset. */
  isExternal?: boolean;
  /** Stable per-call key for retry-safe writes: the loop stamps the
   *  Anthropic tool_use id; the approval route stamps the proposal's key.
   *  A capability that MINTS records derives its record id from this so a
   *  double-click / replay / worker redelivery upserts the SAME row
   *  instead of minting a duplicate (movement-dedup precedent). Optional —
   *  absent on legacy callers, where handlers fall back to random ids. */
  idempotencyKey?: string;
};

export type CapabilityResult =
  | {
      ok: true;
      summary: string;
      data?: unknown;
      /** Tokens this capability's own LLM call consumed, if any — so
       *  the spend meter counts it. Omitted for non-LLM capabilities. */
      usage?: { input: number; output: number; model: string };
    }
  | { ok: false; error: string };

/** Why a capability stopped at proposal instead of executing. */
export type ProposalReason = "red-zone" | "copilot-stage" | "kill-switch";

/** A capability proposed but NOT executed — returned when the trust
 *  stage or the red zone requires a human to approve first. The chat
 *  canvas renders this as a Proposal card; the UI as an approval gate. */
export type ProposedAction = {
  capability: string;
  label: string;
  input: Record<string, unknown>;
  reason: ProposalReason;
  redZone: boolean;
};

/** JSON-schema object the model sees (Anthropic tool input_schema). */
export type CapabilityInputSchema = {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
};

export type Capability = {
  /** Stable id, snake_case, namespaced by domain — e.g. "desk.draft_reply".
   *  This is the contract the model + MCP call against; never rename
   *  silently (the ai-monitor tracker exists for exactly this). */
  name: string;
  /** Human label for the trust-ladder admin + audit log. */
  label: string;
  /** What it does — also the model-facing tool description. */
  description: string;
  /** Anthropic tool input schema. */
  inputSchema: CapabilityInputSchema;
  /** Permanent human red zone (brief §2 #8): pricing/margin, big money,
   *  key relationships, hard negotiation, KYC, capital risk. A red-zone
   *  capability ALWAYS requires human approval — even at autonomous. */
  redZone: boolean;
  /** Stage a capability starts at. New capabilities default "copilot". */
  defaultStage: AutonomyStage;
  /** True = the capability only reads. Reads are safe for the MCP subset
   *  and are never gated by the trust ladder or kill switch. */
  readOnly: boolean;
  /** The actual work. Receives the model's input + the acting context. */
  handler: (
    input: Record<string, unknown>,
    ctx: AgentContext,
  ) => Promise<CapabilityResult>;
};
