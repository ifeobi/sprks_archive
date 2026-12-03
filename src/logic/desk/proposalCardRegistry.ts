/* ═══ proposalCardRegistry — kind → card renderer map (trade spine) ═══
   Brief: src/docs/briefs/trade-spine.md §4 (groundwork only — the Cards
   piece adds the actual new cards; this module is the extension point).

   The copilot rail renders the three original proposal kinds (chase /
   offer / movement) with its built-in inline card — that stays exactly
   as-is. The trading agent's kinds (want / stock_match / sighting_match /
   relay) arrive as ai_trade_proposals rows and each gets its OWN card
   component, registered here as a LAZY loader so a kind's card code only
   loads when a proposal of that kind is actually on screen.

   Contract for the Cards piece:
     registerProposalCard("want", () => import("…/WantCard"))
   and the rail-side consumer resolves via proposalCardEntry(kind):
     - builtin: true  → render the rail's existing inline card (unchanged)
     - loader present → React.lazy(loader) behind the rail's Suspense
     - unknown kind   → null (render nothing; never crash on a feed row
       from a newer worker than this client)

   Pure module — no React import, no side effects; safe for both the rail
   and any non-UI consumer (tests, the worker's type checks). */

import type { ComponentType } from "react";
import type { AiProposalKind } from "@/logic/desk/aiProposals";

/** Props every proposal card receives. `payload` is the ai_trade_proposals
    row's jsonb (shape is per-kind; the card owns its parsing), while the
    identifiers let a card deep-link into the inquiry / conversation. */
export type ProposalCardProps = {
  proposalId: string;
  kind: AiProposalKind;
  conversationId?: string;
  inquiryId?: string;
  ticketId?: string;
  candidateId?: string;
  payload: Record<string, unknown>;
  /** Accept routes through the kind's real flow (all prepare-only — nothing
      sends); dismiss is durable. Wired by the rail when it adopts the
      registry (Cards piece). */
  onAccept?: () => void;
  onDismiss?: () => void;
};

export type ProposalCardLoader = () => Promise<{ default: ComponentType<ProposalCardProps> }>;

export type ProposalCardEntry = {
  kind: AiProposalKind;
  /** True for the rail's original inline-rendered kinds — no component to
      load; the rail keeps rendering them itself. */
  builtin: boolean;
  loader?: ProposalCardLoader;
};

const registry = new Map<AiProposalKind, ProposalCardEntry>([
  /* The three existing kinds — rendered inline by the copilot rail today;
     registered so the registry is the ONE complete kind inventory. */
  ["chase", { kind: "chase", builtin: true }],
  ["offer", { kind: "offer", builtin: true }],
  ["movement", { kind: "movement", builtin: true }],
]);

/** Register (or replace) the card for a proposal kind. The Cards piece calls
    this once per new kind at module scope. */
export function registerProposalCard(kind: AiProposalKind, loader: ProposalCardLoader): void {
  registry.set(kind, { kind, builtin: false, loader });
}

/** Resolve how to render a kind. Null for a kind this client doesn't know —
    callers must render nothing rather than crash (a newer worker may feed
    kinds an older client hasn't shipped cards for). */
export function proposalCardEntry(kind: string): ProposalCardEntry | null {
  return registry.get(kind as AiProposalKind) ?? null;
}

/** Every kind with a registered presentation (builtin or lazy). */
export function registeredProposalKinds(): AiProposalKind[] {
  return [...registry.keys()];
}
