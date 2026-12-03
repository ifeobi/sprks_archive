/* ═══ AI Capture Rules — per-action trust defaults ═══
   Per briefs/work-orders-br.md §5.21 + briefs/settings-operations-wo.md §9. */

export type CaptureTrust = "silent" | "suggest-first" | "off";

export type AiCaptureRule = {
  id: string;
  /** Optional inbox event-kind this rule matches. Unset on every seed
      rule today — callers fall back to suggest-first when undefined. */
  event?: string;
  action: string;
  description: string;
  trust: CaptureTrust;
  /** True when the action shows an "undo" badge for N seconds after silent application. */
  undoBadge: boolean;
  /** True when the action posts an audit log entry even on silent application. */
  auditLog: boolean;
  active: boolean;
};

const DEFAULTS: AiCaptureRule[] = [
  {
    id: "cap-1",
    action: "Cert attach",
    description: "Lab cert PDF received → attach to the matching stone.",
    trust: "silent",
    undoBadge: false,
    auditLog: true,
    active: true,
  },
  {
    id: "cap-2",
    action: "Message-as-note",
    description: "Service-contact message logged as a note on the WO.",
    trust: "silent",
    undoBadge: false,
    auditLog: true,
    active: true,
  },
  {
    id: "cap-3",
    action: "State advance",
    description: 'AI parses "done", "started", etc. and proposes a state change.',
    trust: "suggest-first",
    undoBadge: false,
    auditLog: true,
    active: true,
  },
  {
    id: "cap-4",
    action: "Weight capture",
    description: "AI parses final weight from polisher message.",
    trust: "suggest-first",
    undoBadge: false,
    auditLog: true,
    active: true,
  },
  {
    id: "cap-5",
    action: "Image attach",
    description: "Service-contact sends a photo → attach to the WO timeline.",
    trust: "silent",
    undoBadge: false,
    auditLog: true,
    active: true,
  },
  {
    id: "cap-6",
    action: "Delay note + date push",
    description: "AI detects a delay and pushes the expected return date.",
    trust: "silent",
    undoBadge: true,
    auditLog: true,
    active: true,
  },
  {
    id: "cap-7",
    action: "Submission ID capture",
    description: "Lab confirmation email contains submission ID → capture.",
    trust: "silent",
    undoBadge: false,
    auditLog: true,
    active: true,
  },
];

const KEY = "br-ai-capture-rules-v1";
const EVENT = "br-ai-capture-rules-changed";

import { createLiveArrayBacking } from "@/lib/supabase/liveArrayBacking";

const live = createLiveArrayBacking<AiCaptureRule>("ai_capture_rules", EVENT, {
  toScope: () => null,
  isActive: () => true,
});

export const hydrateAiCaptureRules = live.hydrate;
export const resetAiCaptureRulesCache = live.reset;

export function getAiCaptureRules(): AiCaptureRule[] {
  const cached = live.current();
  if (cached) return cached.length > 0 ? cached : DEFAULTS;
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function saveAiCaptureRules(rules: AiCaptureRule[]) {
  if (live.save(rules)) return;
  if (typeof window === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(rules));
  window.dispatchEvent(new Event(EVENT));
}

export function resetAiCaptureRules() {
  if (live.resetAll()) return;
  if (typeof window === "undefined") return;
  localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(EVENT));
}
