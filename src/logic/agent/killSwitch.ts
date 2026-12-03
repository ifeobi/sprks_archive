/* ═══ SPRKS AI — kill switch ═══
   Global + per-capability emergency stop. When engaged, the agent loop
   refuses to EXECUTE a capability — it can still read, answer and
   propose, but no write runs. Always one call to engage / release
   (brief §4: kill switch always live, one click).

   Phase 1: enforced server-runtime state. Durable cross-restart backing
   lands with the trust tables (brief §7 Phase 5). The enforcement in the
   loop is real now — this is not a placebo: runAgentLoop() consults
   isKilled() before every write. */

let globalKill = false;
const capabilityKill = new Set<string>();

export function engageGlobalKill(): void {
  globalKill = true;
}

export function releaseGlobalKill(): void {
  globalKill = false;
}

export function engageCapabilityKill(name: string): void {
  capabilityKill.add(name);
}

export function releaseCapabilityKill(name: string): void {
  capabilityKill.delete(name);
}

/** True when execution of `name` (or everything, if global) is blocked. */
export function isKilled(name?: string): boolean {
  if (globalKill) return true;
  if (name && capabilityKill.has(name)) return true;
  return false;
}

export function killState(): { global: boolean; capabilities: string[] } {
  return { global: globalKill, capabilities: [...capabilityKill] };
}
