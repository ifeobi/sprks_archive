/* ═══ AI AGENTS REGISTRY ═══
   Per brief: src/docs/briefs/inbox-pipeline-rebuild.md §4.4

   v1 = ALL Tier 2 (draft + human approval).
   Tier 1 (silent auto-send) is a graduated capability unlocked per-agent
   via Settings → AI → Agents once the agent proves itself.

   By default in v1: canExecuteWithoutApproval = false for ALL agents. */

export type AIAgentTier = 1 | 2;

export type AIAgent = {
  id: string;
  name: string;
  description: string;

  /** Which tools does this agent call? */
  tools: string[];

  /** Default tier (1 = silent auto, 2 = draft + approve) */
  tier: AIAgentTier;
  /** Per-entity tier override (e.g. Tier 1 allowed for OJ, Tier 2 for BR) */
  tierForEntity: Record<string, AIAgentTier>;

  /** When is this agent allowed to trigger? */
  triggerConditions: {
    channels: string[];
    intents: string[];
    minConfidence: number;
  };

  /** If false, every draft waits for human approval. v1: false for all. */
  canExecuteWithoutApproval: boolean;

  /** Cost controls */
  maxTokensPerRun: number;
  costBudgetPerMonthEur: number;
  currentMonthSpendEur: number;

  /** Audit stats */
  totalRuns: number;
  totalAccepted: number;
  totalRejected: number;
  totalEdited: number;
  lastRunAt?: string;

  /** Active */
  active: boolean;
};

export const aiAgentsData: AIAgent[] = [
  {
    id: "intent_detector",
    name: "Intent Detector",
    description: "Classifies every inbound message by intent (stone inquiry, status check, payment, noise, etc.) and routes to the right downstream agent.",
    tools: ["classify_intent", "parse_spec"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["whatsapp", "email", "web_chat", "instagram"],
      intents: [],
      minConfidence: 0,
    },
    canExecuteWithoutApproval: true, // Intent detection is invisible, safe
    maxTokensPerRun: 1500,
    costBudgetPerMonthEur: 40,
    currentMonthSpendEur: 8.4,
    totalRuns: 2341,
    totalAccepted: 2341,
    totalRejected: 0,
    totalEdited: 0,
    lastRunAt: new Date(Date.now() - 12 * 60000).toISOString(),
    active: true,
  },
  {
    id: "stone_matcher",
    name: "Stone Matcher",
    description: "When a stone inquiry is detected, searches BR Singles + RapNet, ranks by contact profile match and margin, and drafts a reply.",
    tools: ["search_singles", "search_rapnet", "compute_rapaport_discount", "fetch_cert", "draft_reply"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["whatsapp", "email", "web_chat"],
      intents: ["stone_inquiry"],
      minConfidence: 0.7,
    },
    canExecuteWithoutApproval: false, // v1: human approval required
    maxTokensPerRun: 4000,
    costBudgetPerMonthEur: 80,
    currentMonthSpendEur: 22.1,
    totalRuns: 178,
    totalAccepted: 142,
    totalRejected: 18,
    totalEdited: 18,
    lastRunAt: new Date(Date.now() - 0.2 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "mounting_matcher",
    name: "Mounting Matcher",
    description: "When a ring/setting inquiry is detected, searches OJ Mountings + Catalog, matches to budget and spec, drafts a reply with renders and pricing.",
    tools: ["search_mountings", "search_catalog", "compute_total_price", "draft_reply"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["whatsapp", "email", "web_chat"],
      intents: ["mounting_inquiry", "ring_inquiry"],
      minConfidence: 0.7,
    },
    canExecuteWithoutApproval: false,
    maxTokensPerRun: 4000,
    costBudgetPerMonthEur: 60,
    currentMonthSpendEur: 14.8,
    totalRuns: 92,
    totalAccepted: 78,
    totalRejected: 8,
    totalEdited: 6,
    lastRunAt: new Date(Date.now() - 34 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "quote_composer",
    name: "Quote Composer",
    description: "Drafts a Pro Forma Invoice after a stone or mounting is matched, using contact's standard terms, currency, and deposit policy.",
    tools: ["fetch_contact_terms", "compute_margin", "create_pf_draft"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["internal"],
      intents: ["stone_inquiry", "mounting_inquiry", "ring_inquiry", "acceptance"],
      minConfidence: 0.8,
    },
    canExecuteWithoutApproval: false,
    maxTokensPerRun: 2500,
    costBudgetPerMonthEur: 30,
    currentMonthSpendEur: 5.2,
    totalRuns: 54,
    totalAccepted: 48,
    totalRejected: 2,
    totalEdited: 4,
    lastRunAt: new Date(Date.now() - 0.59 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "status_responder",
    name: "Status Responder",
    description: "Answers 'where's my order?' questions from clients by looking up the inquiry stage, production status, and shipping, and drafting a localized reply.",
    tools: ["fetch_deal", "fetch_wo_status", "fetch_shipping", "draft_reply"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["whatsapp", "email"],
      intents: ["status_check"],
      minConfidence: 0.85,
    },
    canExecuteWithoutApproval: false, // Highest candidate for Tier 1 graduation later
    maxTokensPerRun: 2000,
    costBudgetPerMonthEur: 20,
    currentMonthSpendEur: 3.6,
    totalRuns: 112,
    totalAccepted: 104,
    totalRejected: 2,
    totalEdited: 6,
    lastRunAt: new Date(Date.now() - 2 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "payment_notifier",
    name: "Payment Notifier",
    description: "When a bank webhook matches a sent invoice, drafts a 'we received your wire' confirmation in client's language and advances the inquiry stage.",
    tools: ["match_bank_tx", "fetch_invoice", "draft_reply", "advance_deal_stage"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["internal"],
      intents: ["payment_confirm", "payment_question"],
      minConfidence: 0.9,
    },
    canExecuteWithoutApproval: false, // Safety-critical, human must approve
    maxTokensPerRun: 1500,
    costBudgetPerMonthEur: 15,
    currentMonthSpendEur: 1.8,
    totalRuns: 68,
    totalAccepted: 65,
    totalRejected: 1,
    totalEdited: 2,
    lastRunAt: new Date(Date.now() - 20 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "shipping_notifier",
    name: "Shipping Notifier",
    description: "When a carrier webhook updates a shipment, drafts a tracking link message for the client.",
    tools: ["fetch_shipping", "draft_reply"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["internal"],
      intents: ["tracking_request", "shipping_question"],
      minConfidence: 0.9,
    },
    canExecuteWithoutApproval: false,
    maxTokensPerRun: 1200,
    costBudgetPerMonthEur: 12,
    currentMonthSpendEur: 1.2,
    totalRuns: 45,
    totalAccepted: 44,
    totalRejected: 0,
    totalEdited: 1,
    lastRunAt: new Date(Date.now() - 72 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "voice_transcriber",
    name: "Voice Transcriber",
    description: "Transcribes incoming and outgoing WhatsApp voice notes using Whisper, translates to the seller's preferred language, and attaches to the conversation.",
    tools: ["whisper_transcribe", "detect_language", "translate"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["whatsapp"],
      intents: ["voice_note"],
      minConfidence: 0,
    },
    canExecuteWithoutApproval: true, // Just producing data, no outbound
    maxTokensPerRun: 2000,
    costBudgetPerMonthEur: 25,
    currentMonthSpendEur: 6.8,
    totalRuns: 237,
    totalAccepted: 237,
    totalRejected: 0,
    totalEdited: 0,
    lastRunAt: new Date(Date.now() - 1 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "media_describer",
    name: "Media Describer",
    description: "Extracts text from PDFs (certs, invoices), describes images (ring references, cert scans), and structures the data for downstream agents.",
    tools: ["ocr_pdf", "vision_describe", "extract_cert_fields", "extract_rapaport_calc"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["whatsapp", "email", "web_chat"],
      intents: ["cert_upload", "media_upload"],
      minConfidence: 0,
    },
    canExecuteWithoutApproval: true,
    maxTokensPerRun: 3000,
    costBudgetPerMonthEur: 30,
    currentMonthSpendEur: 11.4,
    totalRuns: 186,
    totalAccepted: 186,
    totalRejected: 0,
    totalEdited: 0,
    lastRunAt: new Date(Date.now() - 11 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "translator",
    name: "Translator",
    description: "Translates incoming messages to the seller's preferred language (overlay) and drafts outgoing in the contact's language matching the seller's voice.",
    tools: ["detect_language", "translate", "match_user_voice"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["whatsapp", "email", "web_chat"],
      intents: [],
      minConfidence: 0,
    },
    canExecuteWithoutApproval: true, // Overlay-only, not sending
    maxTokensPerRun: 2500,
    costBudgetPerMonthEur: 35,
    currentMonthSpendEur: 9.2,
    totalRuns: 412,
    totalAccepted: 412,
    totalRejected: 0,
    totalEdited: 0,
    lastRunAt: new Date(Date.now() - 0.2 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "follow_up_drafter",
    name: "Follow-up Drafter",
    description: "Detects stale inquiries past the contact's normal response time and drafts a polite nudge message in their language.",
    tools: ["detect_stale_deal", "fetch_contact_pattern", "draft_nudge"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["internal"],
      intents: ["follow_up"],
      minConfidence: 0.75,
    },
    canExecuteWithoutApproval: false,
    maxTokensPerRun: 1800,
    costBudgetPerMonthEur: 15,
    currentMonthSpendEur: 2.4,
    totalRuns: 38,
    totalAccepted: 29,
    totalRejected: 4,
    totalEdited: 5,
    lastRunAt: new Date(Date.now() - 5 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "reply_drafter",
    name: "Reply Drafter",
    description: "General-purpose reply drafting in the seller's voice, contact's language, using conversation history and context.",
    tools: ["fetch_contact_profile", "fetch_user_style", "draft_reply"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["whatsapp", "email", "web_chat"],
      intents: [],
      minConfidence: 0,
    },
    canExecuteWithoutApproval: false,
    maxTokensPerRun: 3500,
    costBudgetPerMonthEur: 45,
    currentMonthSpendEur: 12.9,
    totalRuns: 284,
    totalAccepted: 228,
    totalRejected: 24,
    totalEdited: 32,
    lastRunAt: new Date(Date.now() - 0.18 * 3600000).toISOString(),
    active: true,
  },
  {
    id: "conversation_summarizer",
    name: "Conversation Summarizer",
    description: "Maintains a rolling AI summary of each conversation, refreshed after every N messages, for injecting as context into other agents.",
    tools: ["fetch_messages", "summarize"],
    tier: 2,
    tierForEntity: { br: 2, oj: 2, gd: 2 },
    triggerConditions: {
      channels: ["internal"],
      intents: [],
      minConfidence: 0,
    },
    canExecuteWithoutApproval: true,
    maxTokensPerRun: 2000,
    costBudgetPerMonthEur: 20,
    currentMonthSpendEur: 4.2,
    totalRuns: 148,
    totalAccepted: 148,
    totalRejected: 0,
    totalEdited: 0,
    lastRunAt: new Date(Date.now() - 3 * 3600000).toISOString(),
    active: true,
  },
];

/* Helper: get an agent by ID */
export function getAIAgent(id: string): AIAgent | undefined {
  return aiAgentsData.find((a) => a.id === id);
}

/* Helper: can this agent auto-execute for a given entity? (v1: always false for outbound) */
export function canAgentAutoExecute(agentId: string, entity: string): boolean {
  const agent = getAIAgent(agentId);
  if (!agent) return false;
  if (!agent.canExecuteWithoutApproval) return false;
  const tier = agent.tierForEntity[entity] ?? agent.tier;
  return tier === 1;
}

/* Helper: total monthly spend across all agents */
export function getTotalMonthlySpend(): number {
  return aiAgentsData.reduce((sum, a) => sum + a.currentMonthSpendEur, 0);
}

/* Helper: total monthly budget across all agents */
export function getTotalMonthlyBudget(): number {
  return aiAgentsData.reduce((sum, a) => sum + a.costBudgetPerMonthEur, 0);
}
