"use client";

/* ═══ draftTriggers — persisted Inbox AI trigger state ═══
   Per brief: src/docs/briefs/inbox-v3-copilot.md §2 decision 11 + §3.7.

   `DeskDrafts.tsx` settings page has six triggers. Before this module
   they only toasted on toggle — the On/Off buttons didn't persist or
   influence any agent. This module fixes that:

   - Trigger state persists in localStorage under `sprks.deskDrafts.<id>`.
     (Not in DeskStore because it's a per-user preference, not
     conversation state — same rationale as starredIds + dark mode in
     Chrome.tsx.)
   - `getActiveTriggers()` reads the current enabled set. Copilot rail
     reads this to show "3 triggers armed" in the header.
   - `simulateTrigger(triggerId, conversationId)` fires a demo draft on
     a Conversation, identical in shape to how status_responder's demo
     simulator works today. The Conversation ends up with a fresh
     internal-track message carrying `fromAIAgent: "draft_trigger"`
     + the trigger id so the copilot rail's drafts-queue can group them.

   Real production path: the inbound pipeline consults `getActiveTriggers()`
   on every incoming message and fires the matching trigger. v3 doesn't
   build that pipeline (no live webhooks yet) — the kebab / copilot-rail
   simulator is the equivalent demo seam used by phase 11 translator +
   phase 12 status_responder. */

export type TriggerId =
  | "repeat_client"
  | "simple_price"
  | "stock_availability"
  | "appointment_request"
  | "after_hours"
  | "vip_never_autosend";

export type TriggerDefinition = {
  id: TriggerId;
  label: string;
  description: string;
  /** Default enabled state when the user has never toggled the trigger. */
  defaultActive: boolean;
  /** Free-form body the simulator drops into the demo internal-track
      message. Same wording convention as the existing translator /
      status_responder stubs — client names and draft text are plausible
      but intentionally stock, not per-contact-generated, because a real
      LLM would do that step. */
  sampleDraft: string;
};

export const TRIGGER_DEFS: TriggerDefinition[] = [
  {
    id: "repeat_client",
    label: "Repeat client (> 3 orders)",
    description: "Auto-draft for contacts with established purchase history",
    defaultActive: true,
    sampleDraft:
      'Hi, good to hear from you again — I\'ll come back with options this afternoon. Your usual spec (oval D VVS2, GIA, Malca-Amit) still right? — Ben',
  },
  {
    id: "simple_price",
    label: "Simple price question",
    description:
      'Pattern: "price for" / "how much" / "quote" + single product reference',
    defaultActive: true,
    sampleDraft:
      "Thanks for the ping. I'll get you a number within the hour — let me pull the last comps on that spec. — Ben",
  },
  {
    id: "stock_availability",
    label: "Stock availability",
    description: 'Pattern: "still available" / "do you have" + SKU or attributes',
    defaultActive: true,
    sampleDraft:
      "Checking stock now — will confirm availability in the next 30 min. If the exact spec isn't on hand I'll share 2 close alternatives. — Ben",
  },
  {
    id: "appointment_request",
    label: "Appointment request",
    description: 'Pattern: "can we meet" / "available on" → draft + suggest slot',
    defaultActive: true,
    sampleDraft:
      "Happy to meet — Thursday 11:00 or Friday 15:00 at the Antwerp office both work on my side. Preference? — Ben",
  },
  {
    id: "after_hours",
    label: "After-hours auto-reply",
    description:
      "Outside working hours → polite acknowledge + promise response next day",
    defaultActive: true,
    sampleDraft:
      "Thanks for the message — we're outside working hours (Antwerp time). I'll come back first thing tomorrow morning. — Ben",
  },
  {
    id: "vip_never_autosend",
    label: "VIP contacts",
    description: "Never auto-send for VIP tier. Draft only, human review required",
    defaultActive: false,
    sampleDraft:
      "[VIP guardrail active — draft held for your review.]\n\nHi, I've seen your message and will reply personally today. — Ben",
  },
];

const STORAGE_PREFIX = "sprks.deskDrafts.";

function storageKey(id: TriggerId): string {
  return `${STORAGE_PREFIX}${id}`;
}

function isSsr(): boolean {
  return typeof window === "undefined";
}

/** Is this trigger currently armed? Falls back to `defaultActive` when
    the user has never touched the toggle. */
export function isTriggerActive(id: TriggerId): boolean {
  const def = TRIGGER_DEFS.find((t) => t.id === id);
  if (!def) return false;
  if (isSsr()) return def.defaultActive;
  const stored = window.localStorage.getItem(storageKey(id));
  if (stored === null) return def.defaultActive;
  return stored === "1";
}

/** Write the toggle. Pass `null` to clear back to default. */
export function setTriggerActive(id: TriggerId, active: boolean | null): void {
  if (isSsr()) return;
  if (active === null) {
    window.localStorage.removeItem(storageKey(id));
    return;
  }
  window.localStorage.setItem(storageKey(id), active ? "1" : "0");
}

/** All triggers currently armed — used by the copilot-rail header
    ("3 of 6 armed") and by the hypothetical real inbound pipeline. */
export function getActiveTriggers(): TriggerId[] {
  return TRIGGER_DEFS.filter((t) => isTriggerActive(t.id)).map((t) => t.id);
}

/** Demo-only trigger firing for the copilot rail's "Try a trigger"
    section. Returns the pieces of an internal-track draft message —
    caller wires them into `store.createConvMessage` because this module
    is store-agnostic.

    Convention: the draft lands as an internal (team-visible) message
    with `fromAIAgent: "draft_trigger"` + a body containing the trigger
    id and sample draft, so the copilot rail's drafts-queue selector
    picks it up and groups by trigger. Real backend would instead set
    `proposalKind: "status_update"` or a new `draft_reply` kind with
    a structured payload; the demo stub keeps it flat. */
export function buildSimulatedTriggerDraft(
  triggerId: TriggerId,
): {
  /** Body for the seed internal-track message. */
  body: string;
  /** Marker the drafts-queue selector groups on. */
  fromAIAgent: string;
  /** Trigger label surfaced on the draft card. */
  triggerLabel: string;
  /** The actual client-facing draft the seller would approve. */
  draft: string;
} | null {
  const def = TRIGGER_DEFS.find((t) => t.id === triggerId);
  if (!def) return null;
  return {
    body: `Trigger armed: ${def.label}. Drafted a reply below for review.`,
    fromAIAgent: `draft_trigger:${triggerId}`,
    triggerLabel: def.label,
    draft: def.sampleDraft,
  };
}
