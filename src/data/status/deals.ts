/* ═══ Deals (Pipeline) status → tone ═══════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Desk → Pipeline.

   5-tone mapping:
     red     → blocked (any blocker: cert mismatch, payment hold, etc.)
     amber   → stuck (no activity > threshold days)
     gray    → lost / dormant / shipped (terminal states)
     emerald → active, moving through stages */

import type { StatusTone } from "@/ui/tokens";

export type DealLike = {
  stage: string;
  block?: unknown;
  stuck?: boolean;
};

export function dealToTone(d: DealLike): StatusTone {
  if (d.block) return "red";
  if (d.stage === "ship") return "gray";
  if (d.stage === "lost" || d.stage === "dormant") return "gray";
  if (d.stuck) return "amber";
  return "emerald";
}

export const DEAL_TONE_HINT: Partial<Record<StatusTone, string>> = {
  red: "Blocked",
  amber: "Stuck — no recent activity",
  emerald: "Active",
  gray: "Closed",
};
