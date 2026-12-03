/* The model catalog — the single source of truth for which AI models exist, who
 * provides them, and their real API ids. The control room's model dropdown reads
 * this; resolveAgentModel() (modelRouter.server.ts) maps an agent's stored slug →
 * a real { provider, modelId } through it. Pure + dependency-free so the UI and
 * both server paths can import it.
 *
 * A byte-twin lives at sprks-worker/src/ai/modelCatalog.ts — the worker is a
 * separate deploy and can't import this module. Edit BOTH when you change a model.
 * ONE deliberate divergence: ANTHROPIC_PINNED_AGENTS below is FE-only — the
 * worker translates at the wire for every call site and has nothing to pin.
 *
 * Cross-provider note (2026-06-17): OpenAI entries are catalogued but wired:false
 * — the live stack has no OpenAI call path yet (only the legacy sprks_API did).
 * They show in the dropdown as "coming"; resolveAgentModel falls back to the
 * agent's default Claude model if one is somehow selected, so it never breaks. */

export type ModelProvider = "anthropic" | "openai" | "none";

export type ModelSlug =
  | "haiku"
  | "sonnet"
  | "opus"
  | "fable"
  | "gpt-nano"
  | "gpt-mini"
  | "gpt"
  | "gpt-4o"
  | "gpt-4o-mini"
  | "local";

export type ModelEntry = {
  slug: ModelSlug;
  provider: ModelProvider;
  /** The real API id passed to the provider. Empty for the 'none' provider. */
  modelId: string;
  /** Human label for the control-room dropdown. */
  label: string;
  /** Handles images / PDFs (vision). */
  vision: boolean;
  /** The live stack can actually call this today. OpenAI is false until the
   *  adapter lands (Claude-only-first decision, 2026-06-17). */
  wired: boolean;
  /** Rough cost / capability band — drives the allow-list guardrails. */
  tier: "light" | "mid" | "heavy" | "none";
};

export const MODEL_CATALOG: Record<ModelSlug, ModelEntry> = {
  haiku: {
    slug: "haiku",
    provider: "anthropic",
    modelId: "claude-haiku-4-5",
    label: "Claude Haiku 4.5",
    vision: true,
    wired: true,
    tier: "light",
  },
  sonnet: {
    slug: "sonnet",
    provider: "anthropic",
    modelId: "claude-sonnet-5",
    label: "Claude Sonnet 5",
    vision: true,
    wired: true,
    tier: "mid",
  },
  opus: {
    slug: "opus",
    provider: "anthropic",
    modelId: "claude-opus-4-8",
    label: "Claude Opus 4.8",
    vision: true,
    wired: true,
    tier: "heavy",
  },
  fable: {
    slug: "fable",
    provider: "anthropic",
    modelId: "claude-fable-5",
    label: "Claude Fable 5",
    vision: true,
    wired: true,
    tier: "mid",
  },
  /* OpenAI — Codex ChatGPT-OAuth lane ONLY (hard rule 2026-08-07; the api-key
     transport was deleted). wired:true is limited to the two ids a ChatGPT
     account VERIFIABLY accepts (live probe 2026-08-06): gpt-5.4-mini and
     gpt-5.5. nano and the 4o pair stay catalogued for stored-row compat but
     wired:false — the OAuth lane 400s nano outright and nobody verified 4o
     there. Byte-twin: sprks-worker/src/ai/modelCatalog.ts. */
  "gpt-nano": {
    slug: "gpt-nano",
    provider: "openai",
    modelId: "gpt-5.4-nano",
    label: "OpenAI GPT-5.4 nano",
    vision: true,
    wired: false,
    tier: "light",
  },
  "gpt-mini": {
    slug: "gpt-mini",
    provider: "openai",
    modelId: "gpt-5.4-mini",
    label: "OpenAI GPT-5.4 mini",
    vision: true,
    wired: true,
    tier: "mid",
  },
  gpt: {
    slug: "gpt",
    provider: "openai",
    modelId: "gpt-5.5",
    label: "OpenAI GPT-5.5",
    vision: true,
    wired: true,
    tier: "heavy",
  },
  "gpt-4o": {
    slug: "gpt-4o",
    provider: "openai",
    modelId: "gpt-4o",
    label: "OpenAI GPT-4o",
    vision: true,
    wired: false,
    tier: "mid",
  },
  "gpt-4o-mini": {
    slug: "gpt-4o-mini",
    provider: "openai",
    modelId: "gpt-4o-mini",
    label: "OpenAI GPT-4o mini",
    vision: true,
    wired: false,
    tier: "light",
  },
  local: {
    slug: "local",
    provider: "none",
    modelId: "",
    label: "No model (rules only)",
    vision: false,
    wired: true,
    tier: "none",
  },
};

/** Which provider a resolved model id belongs to. Deliberately a prefix test on
 *  the id rather than a catalog lookup: this decides which WALLET a call bills,
 *  so it must not depend on a table a future edit could disagree with.
 *  Byte-twin of sprks-worker/src/ai/openaiTranslate.ts. */
export function isOpenAiModel(modelId: string | null | undefined): boolean {
  const m = (modelId ?? "").toLowerCase();
  return m.startsWith("gpt-") || m.startsWith("o1") || m.startsWith("o3") || m.startsWith("o4");
}

export function isModelSlug(v: unknown): v is ModelSlug {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(MODEL_CATALOG, v);
}

/** Every model the control-room dropdown should list, in display order. Includes
 *  the unwired (coming) ones so the UI can show them greyed. */
export const CATALOG_ORDER: ModelSlug[] = [
  "haiku",
  "sonnet",
  "opus",
  "fable",
  "gpt",
  "gpt-mini",
  "gpt-nano",
  "gpt-4o",
  "gpt-4o-mini",
  // "No model (rules only)" — last. Deterministic agents (voice-learner,
  // movement-card-editor) run on this; it must be listable so the room can show
  // their model. Policy still gates it, so LLM agents see it greyed/disallowed.
  "local",
];

/* ── Per-agent model policy ───────────────────────────────────────────────────
 * The allow-list the control room offers for each agent + the safe default the
 * resolver falls back to. Keeps a cheap, high-volume agent (triage) off Opus so
 * a mis-click can't torch the daily budget. Lives in code (policy, not data) to
 * stay lean. agentId → { default, allowed }. Unlisted agents get DEFAULT_POLICY. */

export type AgentModelPolicy = { default: ModelSlug; allowed: ModelSlug[] };

export const AGENT_MODEL_POLICY: Record<string, AgentModelPolicy> = {
  "inbox-triage": { default: "haiku", allowed: ["haiku", "sonnet", "gpt-4o-mini"] },
  "enquiry-curator": { default: "sonnet", allowed: ["haiku", "sonnet", "opus", "gpt-4o"] },
  // Surgical second pass — confirms the curator's YESes. Disable/pause this agent
  // in the control room to run the curator Sonnet-alone (higher recall, lower
  // precision). Confirm tier defaults to Opus; swappable down to Sonnet.
  "enquiry-curator-escalation": { default: "opus", allowed: ["sonnet", "opus"] },
  "reply-drafter": { default: "sonnet", allowed: ["sonnet", "opus", "fable", "gpt-4o"] },
  "contact-profiler": { default: "haiku", allowed: ["haiku", "sonnet", "gpt-4o-mini"] },
  "conversation-summary": { default: "haiku", allowed: ["haiku", "sonnet", "gpt-4o-mini"] },
  "abbreviation-sweep": { default: "haiku", allowed: ["haiku", "gpt-4o-mini"] },
  "parse-spec": { default: "haiku", allowed: ["haiku", "sonnet"] },
  "offer-draft": { default: "sonnet", allowed: ["sonnet", "opus", "fable"] },
  "voice-learner": { default: "sonnet", allowed: ["haiku", "sonnet"] },
  "relate-judge": { default: "haiku", allowed: ["haiku", "sonnet"] },
  "reconcile-matcher": { default: "haiku", allowed: ["haiku", "sonnet"] },
  "sprks-ai": { default: "sonnet", allowed: ["sonnet", "opus", "fable"] },
  "doc-import": { default: "sonnet", allowed: ["sonnet", "opus", "gpt-4o"] },
  "doc-extract": { default: "sonnet", allowed: ["sonnet", "opus", "fable", "gpt-4o"] },
  "cert-vision": { default: "sonnet", allowed: ["haiku", "sonnet", "opus", "fable", "gpt-4o"] },
  "abbrev-expand": { default: "sonnet", allowed: ["haiku", "sonnet", "opus", "fable"] },
  // Phase 2 Desk agents — registered here so they're switchable from birth.
  "stuck-inquiry": { default: "sonnet", allowed: ["haiku", "sonnet", "opus"] },
  "doc-filer": { default: "haiku", allowed: ["haiku", "sonnet"] },
  "payment-recon": { default: "sonnet", allowed: ["sonnet", "opus"] },
  "kyc-renewal": { default: "sonnet", allowed: ["sonnet", "opus", "fable"] },
  "thread-qa": { default: "haiku", allowed: ["haiku", "sonnet", "opus"] },
  "appointment-analytics": { default: "haiku", allowed: ["haiku", "sonnet"] },
  "contact-crossref": { default: "haiku", allowed: ["haiku", "sonnet"] },
  // Movement agents (2026-06-27). Scanner runs the same elevated extractor as
  // doc-extract (vision, thread-aware) → mirror its allow-list. The card editor
  // is deterministic (DMDX + regex, no model), so it's locked to "local".
  "movement-scanner": { default: "sonnet", allowed: ["sonnet", "opus", "fable", "gpt-4o"] },
  "movement-card-editor": { default: "local", allowed: ["local"] },
  // Propose-combine (2026-07-24): groups outbound drafts by contact identity
  // deterministically (conversation chain / CRM id / pg_trgm) — no model.
  "movement-combiner": { default: "local", allowed: ["local"] },
  // Inbox translator (multilingual-inbox, 2026-07-11) — high-volume per-message
  // translate/back-translate behind the verbatim number/code guard. Haiku-class.
  "translator": { default: "haiku", allowed: ["haiku", "sonnet", "gpt-4o-mini"] },
  // Inbox memory (2026-07-13; worker twin carries the same entries):
  // hot-path record folding + the worker's deep attachment reads + Ask SPRKS's
  // on-demand original-attachment vision read.
  "inbox-index": { default: "haiku", allowed: ["haiku", "sonnet"] },
  "deep-index": { default: "haiku", allowed: ["haiku", "sonnet"] },
  "attachment-view": { default: "sonnet", allowed: ["haiku", "sonnet", "opus"] },
};

const DEFAULT_POLICY: AgentModelPolicy = {
  default: "sonnet",
  allowed: ["haiku", "sonnet", "opus", "fable"],
};

/* ── Provider preference (2026-08-06) ────────────────────────────────────────
 * Mirror of sprks-worker/src/ai/modelCatalog.ts. AGENT_MODEL_POLICY stays
 * written in Claude terms — it is really a TIER map ("this agent needs a
 * light/mid/heavy model"), and rewriting every literal to move providers would
 * throw that away and make moving back a second rewrite. So the policy is
 * derived instead:
 *   · every agent additionally allows the OpenAI model of each tier it already
 *     allows, so any agent is switchable from the control room, and
 *   · AI_PROVIDER=openai swaps each agent's DEFAULT to its tier equivalent —
 *     one env var moves the fleet, clearing it moves the fleet back, no deploy.
 * 'local' agents (deterministic, no model call) are untouched by both.
 *
 * NEXT_PUBLIC_ variant: this module is imported by the control-room UI as well
 * as the server. Without a client-visible copy the dropdown would render Claude
 * defaults while the server actually ran OpenAI — the display lying about the
 * engine is the exact class of bug the AI budget header already has. Set BOTH
 * in Coolify, or accept that only the server half is honest. */
export function providerPreference(): "anthropic" | "openai" {
  const v = (process.env.AI_PROVIDER ?? process.env.NEXT_PUBLIC_AI_PROVIDER ?? "").trim().toLowerCase();
  return v === "openai" ? "openai" : "anthropic";
}

/* The Codex OAuth lane only serves gpt-5.4-mini and gpt-5.5 on a ChatGPT
 * account — light shares the mini with mid (nano is rejected there). */
const OPENAI_BY_TIER: Record<"light" | "mid" | "heavy", ModelSlug> = {
  light: "gpt-mini",
  mid: "gpt-mini",
  heavy: "gpt",
};

/* ── Agents pinned to Anthropic (2026-08-06, landing blocker) ────────────────
 * The provider switch above is broader than the TRANSPORT underneath it. Only
 * callForAgent (modelRouter.server.ts) can actually speak OpenAI: it has a
 * provider branch. Three agents resolve a model through this catalog and then
 * post it themselves, RAW, to api.anthropic.com — so handing them a GPT id does
 * not move them to OpenAI, it sends Anthropic a model it has never heard of and
 * the call 404s. Widening their allow-list would sell a switch that only breaks
 * them, which is worse than not offering it.
 *
 *   · doc-extract     — the vision/PDF extractor. Five call sites post raw:
 *                       /api/ai-extract, /api/stone-list-map,
 *                       receiveToStock.server.ts (the sheet column-mapper), plus
 *                       logoSearchAgent/peopleSearchAgent, which already guard
 *                       with a "is this a Claude id?" regex and would simply go
 *                       DARK (return null, no search) on a GPT id.
 *   · attachment-view — attachmentViewRepo.server.ts posts an Anthropic
 *                       image/document block raw; the block shape is
 *                       Anthropic's, not Responses'.
 *   · sprks-ai        — logic/agent/loop.ts never reads this policy at all: it
 *                       posts a hard-coded Claude model in an Anthropic tool-use
 *                       loop. Advertising GPT for it would be pure fiction — the
 *                       stored slug is not even consulted.
 *
 * Two halves, both required. policyFor() refuses to widen them (and strips any
 * OpenAI slug already sitting in their hand-written allow-list — doc-extract
 * carried gpt-4o from the wired:false era), so isModelAllowed → set_model
 * rejects GPT for them in the control room. applyProviderPreference() skips
 * them, so AI_PROVIDER=openai leaves them on Claude. One without the other still
 * leaks: the first alone still lets the env var rehome them, the second alone
 * still lets an operator pick GPT by hand.
 *
 * UNPINNING REQUIRES A PROVIDER-AWARE TRANSPORT FIRST — route the call site
 * through callForAgent (or give it an openaiFetch-style wire translator like the
 * worker's), then delete the id from this set. Do not delete it because "the
 * model list looks short".
 *
 * FE-ONLY, deliberately — do NOT mirror this into the worker's twin catalog.
 * The worker's openaiBridge translates Anthropic-shaped bodies at the wire for
 * ALL of its call sites, so it has no transport-incapable lane to protect.
 *
 * Audited 2026-08-06 across every resolveAgentModel/resolveEntry caller. Two
 * findings worth carrying forward: receiveToStock.server.ts IS a raw post, but
 * on doc-extract, so this set already covers it; and lib/dmdx/certVision.ts
 * resolves 'cert-vision' and posts raw with NO Claude-id guard — it is retired
 * dead code (its import in certLookup.ts is commented out and a static test
 * keeps it un-imported), so cert-vision stays unpinned and switchable. If that
 * file is ever revived, pin cert-vision here in the same commit.
 *
 * 2026-08-07 — sprks-ai UNPINNED, under the rule above and not around it. The
 * pin existed because the agent loop posted a hard-coded Claude body and read
 * no policy; the Codex switch gave it both halves the rule demands. loop.ts now
 * resolves its model off the sprks-ai registry row like every other agent, and
 * anthropicFetch routes any GPT-id body to codexFetch — a real wire translator
 * carrying the full tool_use / tool_result / vision vocabulary, so all 84
 * capabilities survive the trip. That is precisely the "openaiFetch-style wire
 * translator like the worker's" this comment asked for.
 *
 * doc-extract and attachment-view STAY pinned, and the reason is narrower than
 * transport: both send PDFs as Anthropic `document` blocks, and codexTranslate
 * has no faithful Responses equivalent for them — it throws rather than guess.
 * Vision (images) crosses fine; PDFs do not. Unpin them only in the commit that
 * proves a document block round-trips on the OAuth backend LIVE, not from the
 * public Responses API docs — this lane rejects parameters that API accepts. */
export const ANTHROPIC_PINNED_AGENTS: ReadonlySet<string> = new Set([
  "doc-extract",
  "attachment-view",
]);

/** Apply the fleet's provider preference to an already-resolved model.
 *
 *  WITHOUT THIS THE SWITCH IS A LIE (Codex [P1], 2026-08-06). policyFor only
 *  moves the FALLBACK default, and 40 of 43 rows in ai_agents carry a stored
 *  Claude slug (the registration migrations populate them). Claude slugs stay in
 *  `allowed`, so resolveEntry honoured every one of them and AI_PROVIDER=openai
 *  moved exactly 3 agents while advertising a fleet switch.
 *
 *  The two settings answer different questions, and that is the fix: a stored
 *  slug says WHICH TIER this agent needs, AI_PROVIDER says WHICH PROVIDER the
 *  fleet runs on. So a stored 'haiku' under AI_PROVIDER=openai means "light
 *  model, on OpenAI" — not "ignore the switch".
 *
 *  Deliberate consequence: while the fleet is on OpenAI, one agent CANNOT be
 *  pinned back to Claude from the control room. The reverse still works (fleet
 *  on Claude, one agent on GPT), which is the direction a migration needs. If
 *  per-agent pinning against the fleet is ever wanted, it needs its own column —
 *  not a silently-ignored env var.
 *
 *  agentId is REQUIRED, not optional, and that is the point: the answer depends
 *  on WHO is asking (see ANTHROPIC_PINNED_AGENTS). An optional parameter would
 *  let a future call site forget it and silently rehome a transport-incapable
 *  agent onto a provider it cannot speak — exactly the bug this argument fixes.
 *  The compiler now asks the question at every call site. */
export function applyProviderPreference(agentId: string, entry: ModelEntry): ModelEntry {
  // The transport pin outranks the fleet switch: these agents post to Anthropic
  // themselves and a GPT id would 404, not move them.
  if (ANTHROPIC_PINNED_AGENTS.has(agentId)) return entry;
  if (providerPreference() !== "openai") return entry;
  // 'local' runs no model; an already-OpenAI choice is already where we want it.
  if (entry.provider !== "anthropic" || entry.tier === "none") return entry;
  return MODEL_CATALOG[OPENAI_BY_TIER[entry.tier]];
}

export function policyFor(agentId: string): AgentModelPolicy {
  const base = AGENT_MODEL_POLICY[agentId] ?? DEFAULT_POLICY;

  /* Pinned agent: no widening, default untouched — AND any OpenAI slug already
     in the hand-written list is stripped. doc-extract carried 'gpt-4o' from the
     days when every OpenAI entry was wired:false (harmless then: resolveSlug
     refused it and fell back to the default). Now that they are wired, leaving
     it would let set_model store gpt-4o on the exact lane that posts raw to
     api.anthropic.com. isModelAllowed reads this list, so filtering here IS the
     guardrail — there is no second check downstream. */
  if (ANTHROPIC_PINNED_AGENTS.has(agentId)) {
    return {
      default: base.default,
      allowed: base.allowed.filter((s) => MODEL_CATALOG[s].provider !== "openai"),
    };
  }

  const tiers = new Set(
    base.allowed
      .map((s) => MODEL_CATALOG[s].tier)
      .filter((t): t is "light" | "mid" | "heavy" => t !== "none"),
  );
  // Unwired slugs (nano / the 4o pair on the OAuth-only lane) are dropped:
  // an allow-list should only offer models that are actually callable.
  const allowed = [
    ...new Set<ModelSlug>([...base.allowed, ...[...tiers].map((t) => OPENAI_BY_TIER[t])]),
  ].filter((s) => MODEL_CATALOG[s].wired);

  if (providerPreference() === "anthropic") return { default: base.default, allowed };

  const defTier = MODEL_CATALOG[base.default].tier;
  // A 'local' default means the agent runs no model at all — never rehome it.
  const nextDefault = defTier === "none" ? base.default : OPENAI_BY_TIER[defTier];
  return { default: nextDefault, allowed };
}

/** Is `slug` an allowed model for `agentId`? Used by the setter guardrail. */
export function isModelAllowed(agentId: string, slug: string): boolean {
  // In the agent's allow-list AND actually callable on the live stack — else
  // set_model could store an OpenAI slug (wired:false) and the agent would
  // silently keep running its Claude default (Codex ship P2, 2026-06-17).
  return isModelSlug(slug) && MODEL_CATALOG[slug].wired && policyFor(agentId).allowed.includes(slug);
}

/** Map a stored slug → a usable catalog entry, honoring the live-stack `wired`
 *  flag. Returns null when the slug is unknown OR an unwired provider was chosen
 *  (e.g. OpenAI before the adapter lands) so the caller can fall back to the
 *  agent's default. */
export function resolveSlug(slug: string | null | undefined): ModelEntry | null {
  if (!isModelSlug(slug)) return null;
  const entry = MODEL_CATALOG[slug];
  return entry.wired ? entry : null;
}

/** Stored slug → the entry this agent will ACTUALLY run on right now: policy
 *  fallback, then the fleet's provider preference, then the transport pin.
 *
 *  Lives here, in the pure module, rather than only inside modelRouter.server —
 *  the control room has to SHOW the same answer the router will USE (a stored
 *  'haiku' row executes as GPT under AI_PROVIDER=openai, and a display reading
 *  the raw slug would name the wrong engine). Two implementations of "what runs"
 *  would drift the first time one of them is edited, and the drift would be
 *  invisible: the screen and the wire would just quietly disagree.
 *  modelRouter.resolveEntry delegates here; nothing duplicates this logic. */
export function effectiveEntry(agentId: string, slug: string | null | undefined): ModelEntry {
  const chosen =
    slug && isModelAllowed(agentId, slug)
      ? MODEL_CATALOG[slug as ModelSlug]
      : MODEL_CATALOG[policyFor(agentId).default];
  return applyProviderPreference(agentId, chosen);
}

/** True when this answer is the FRONTEND's only — the transport pin is the sole
 *  reason the agent is not following the fleet's provider preference, and the
 *  worker has no such pin (see the header note on ANTHROPIC_PINNED_AGENTS).
 *
 *  Without this the control room presented one engine as "what runs next" for a
 *  shared agent row that the worker genuinely executes on the other provider —
 *  a confident answer that is wrong for exactly the jobs a background agent
 *  does (Codex [P2], 2026-08-07). A screen that cannot know one answer must say
 *  so rather than pick one. */
export function pinIsFrontendOnly(agentId: string, slug: string | null | undefined): boolean {
  if (!ANTHROPIC_PINNED_AGENTS.has(agentId)) return false;
  if (providerPreference() !== "openai") return false;
  const chosen =
    slug && isModelAllowed(agentId, slug)
      ? MODEL_CATALOG[slug as ModelSlug]
      : MODEL_CATALOG[policyFor(agentId).default];
  return chosen.provider === "anthropic" && chosen.tier !== "none";
}
