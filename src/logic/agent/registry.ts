/* ═══ SPRKS AI — capability registry ═══
   One source of truth for "what the business can do." The human UI, the
   agent loop, and the MCP surface all resolve capabilities from here.
   Brief: src/docs/briefs/sprks-ai-architecture.md. */

import type { AgentContext, Capability } from "./context";

const REGISTRY = new Map<string, Capability>();

/** Anthropic tool names must match this exactly — dots/spaces are
 *  rejected by the Messages API with a 400. Enforced at registration
 *  so an incompatible name can never reach the model. */
const VALID_NAME = /^[a-zA-Z0-9_-]{1,128}$/;

/** Register a capability. Throws on a duplicate name — names are the
 *  contract the model + MCP call against; a silent collision is the
 *  exact drift the ai-monitor tracker guards against. */
export function registerCapability(cap: Capability): void {
  if (!VALID_NAME.test(cap.name)) {
    throw new Error(
      `Invalid capability name "${cap.name}" — must match ${VALID_NAME} (no dots or spaces; Anthropic rejects them).`,
    );
  }
  if (REGISTRY.has(cap.name)) {
    throw new Error(`Duplicate capability registered: ${cap.name}`);
  }
  REGISTRY.set(cap.name, cap);
}

export function getCapability(name: string): Capability | undefined {
  return REGISTRY.get(name);
}

export function allCapabilities(): Capability[] {
  return [...REGISTRY.values()];
}

/** The capabilities visible to a given context.
 *  - external (MCP) callers see read-only + non-red-zone safe writes only
 *  - everyone else sees the full set
 *  Mirrors the old copilot isExternal / blue-only gate (brief §2 #5). */
export function capabilitiesFor(ctx: AgentContext): Capability[] {
  const all = allCapabilities();
  if (ctx.isExternal) {
    return all.filter((c) => c.readOnly || !c.redZone);
  }
  return all;
}

/** Anthropic `tools` array for the Messages API. */
export function toAnthropicTools(
  caps: Capability[],
): Array<{
  name: string;
  description: string;
  input_schema: Capability["inputSchema"];
}> {
  return caps.map((c) => ({
    name: c.name,
    description: c.description,
    input_schema: c.inputSchema,
  }));
}
