/* ═══ AGENT DESKS registry (Team v3) ═══
 *
 * A desk is a channel that renders ONE agent's real record, made readable. This
 * registry is the single source of truth for a desk's identity + governance
 * wiring — labels only, NEVER raw machine ids in the UI (no-raw-ids law).
 *
 *  · agentId      — the desk's canonical row in `ai_agents` (pause/kill governs
 *                   the desk here). Matches a TEAM_AI_AGENTS id so the reply
 *                   renders with the right glyph.
 *  · workerAliases — the real worker ids whose run state ALSO belongs to this
 *                   desk (the worker marks runs under these). Strip/rail read
 *                   run-state as the best non-null run across {agentId + aliases}
 *                   so the desk lights up honestly when the worker lane deploys.
 *  · allowedTo    — the honest ✓/✗ lines (what the agent can and cannot do). */

export type DeskAllowed = { ok: boolean; text: string };

export type DeskDef = {
  /** the team_channels.name of the desk channel */
  channelName: string;
  /** the adapter key (which real sources feed this desk) */
  adapter: "reconcile" | "curator" | "trading";
  /** UI label (never an id) */
  label: string;
  glyph: string; // ∑ ◎ ⚡
  scope: string; // one-line role
  allowedTo: DeskAllowed[];
  /** canonical governance agent id (ai_agents.id) */
  agentId: string;
  /** worker ids whose run-state also belongs to this desk */
  workerAliases: string[];
  /** the agent_skills this desk's agent can hold a confidence tier on (stage 4) */
  skills: string[];
};

export const TEAM_DESKS: DeskDef[] = [
  {
    // The Reconcile desk GROWS into Accounting (label only; ids unchanged — v3 law).
    // Agent = the worker; desk = its room. Aliases include the new accounting
    // worker lanes so run-state lights up honestly when they deploy.
    channelName: "reconcile-desk",
    adapter: "reconcile",
    label: "Accounting",
    glyph: "∑",
    scope: "the books · matching · memo · EOD close",
    allowedTo: [
      { ok: true, text: "read the books & match" },
      { ok: true, text: "propose bookings" },
      { ok: true, text: "draft chases" },
      { ok: false, text: "send — never" },
      { ok: false, text: "book alone — never" },
    ],
    agentId: "reconcile-agent",
    workerAliases: ["payment-recon", "reconcile-matcher", "memo-clock", "accrual-drafter", "books-checker"],
    skills: ["match-payments", "draft-replies"],
  },
  {
    channelName: "curator-desk",
    adapter: "curator",
    label: "Contact Curator",
    glyph: "◎",
    scope: "senders · dossiers · duplicates",
    allowedTo: [
      { ok: true, text: "read inbox & contacts" },
      { ok: true, text: "draft dossiers & merges" },
      { ok: false, text: "merge or message alone — never" },
    ],
    agentId: "contact-curator",
    workerAliases: ["enquiry-curator", "identity-curator"],
    skills: ["dossier-contacts", "draft-replies"],
  },
  {
    channelName: "trading-desk",
    adapter: "trading",
    label: "Trading Agent",
    glyph: "⚡",
    scope: "market watch · standing orders",
    allowedTo: [
      { ok: true, text: "scan the market & compare" },
      { ok: true, text: "flag candidates to the board" },
      { ok: false, text: "buy, offer or send — never" },
    ],
    agentId: "trading-agent",
    workerAliases: ["trade-matcher", "trade-relay"],
    skills: ["flag-candidates", "draft-replies"],
  },
];

/** A desk by its channel name (rows carry data.desk_agent; the name is stable). */
export function deskByChannelName(name: string | null | undefined): DeskDef | undefined {
  if (!name) return undefined;
  return TEAM_DESKS.find((d) => d.channelName === name);
}

/** A desk by its canonical agent id. */
export function deskByAgentId(agentId: string | null | undefined): DeskDef | undefined {
  if (!agentId) return undefined;
  return TEAM_DESKS.find((d) => d.agentId === agentId);
}

/** All ai_agents ids that govern / light up a desk (canonical + worker aliases). */
export function deskGoverningIds(d: DeskDef): string[] {
  return [d.agentId, ...d.workerAliases];
}
