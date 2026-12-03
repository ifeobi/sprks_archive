/* ═══ Notification Rules — Operations admin source of truth ═══
   Per briefs/work-orders-br.md §5.33 + briefs/settings-operations-wo.md §8. */

export type NotificationSeverity = "Routine" | "Attention" | "Urgent";

export type NotificationChannels = {
  inApp: boolean;
  push: boolean;
  email: boolean;
  whatsapp: boolean;
};

export type NotificationRule = {
  id: string;
  event: string;
  description: string;
  severity: NotificationSeverity;
  channels: NotificationChannels;
  /** Hours before / at event firing for forward-looking events. */
  leadHours?: number;
  /** Re-fire daily after the trigger if true. */
  daily?: boolean;
  active: boolean;
};

const DEFAULTS: NotificationRule[] = [
  {
    id: "evt-1",
    event: "WO SLA approaching",
    description: "24h before due date, fire reminder.",
    severity: "Attention",
    channels: { inApp: true, push: true, email: false, whatsapp: false },
    leadHours: 24,
    active: true,
  },
  {
    id: "evt-2",
    event: "WO overdue",
    description: "Past expected return date; escalates daily.",
    severity: "Attention",
    channels: { inApp: true, push: true, email: false, whatsapp: false },
    daily: true,
    active: true,
  },
  {
    id: "evt-3",
    event: "AI capture proposing state advance",
    description: "Real-time when AI parses a service-contact message.",
    severity: "Attention",
    channels: { inApp: true, push: true, email: false, whatsapp: false },
    active: true,
  },
  {
    id: "evt-4",
    event: "AI capture cert attach",
    description: "Silent capture; logged only in audit trail.",
    severity: "Routine",
    channels: { inApp: true, push: false, email: false, whatsapp: false },
    active: true,
  },
  {
    id: "evt-5",
    event: "Approval request waiting",
    description: "Over-threshold WO paused awaiting approver tap.",
    severity: "Urgent",
    channels: { inApp: true, push: true, email: true, whatsapp: false },
    leadHours: 4,
    active: true,
  },
  {
    id: "evt-6",
    event: "Lost-stone triggered",
    description: "WO marked Lost — insurance claim flow opens.",
    severity: "Urgent",
    channels: { inApp: true, push: true, email: true, whatsapp: true },
    active: true,
  },
  {
    id: "evt-7",
    event: "Drafted WO aging > 7 days",
    description: "Stone reservation may be stale — abandon or dispatch.",
    severity: "Routine",
    channels: { inApp: true, push: false, email: false, whatsapp: false },
    active: true,
  },
  {
    id: "evt-8",
    event: "Service contact message awaiting review",
    description: "AI-captured message proposed an action, awaiting tap.",
    severity: "Attention",
    channels: { inApp: true, push: false, email: false, whatsapp: false },
    active: true,
  },
  {
    id: "evt-9",
    event: "Morning summary",
    description: "Counts strip equivalent at user's working-day start.",
    severity: "Routine",
    channels: { inApp: true, push: false, email: true, whatsapp: false },
    active: false,
  },
  {
    id: "evt-10",
    event: "Cross-entity transfer drafted",
    description: "Another entity drafted an intercompany transfer addressed to you — review and commit the matching purchase-side draft.",
    severity: "Attention",
    channels: { inApp: true, push: true, email: false, whatsapp: false },
    active: true,
  },
  {
    id: "evt-11",
    event: "Stone claim overridden",
    description: "Another seller acted on a stone you were negotiating. Open the stone to see who took it and why — call them before responding to your buyer.",
    severity: "Attention",
    channels: { inApp: true, push: true, email: false, whatsapp: false },
    active: true,
  },
  {
    id: "evt-12",
    event: "Stone claim about to expire",
    description: "A negotiation you started is 12 hours from auto-expiry. Send a follow-up message, mark a buyer reply, or extend the clock to keep it live.",
    severity: "Attention",
    channels: { inApp: true, push: false, email: false, whatsapp: false },
    active: true,
  },
  {
    /* Shared-situation source (server evaluator over public.documents): a
       committed receivable whose open balance (total − amountPaid) is past its
       due date. Resolves automatically when paid to zero or closed/cancelled.
       The bell row jumps to the issuing entity's Documents screen, overdue
       view. Severity here is the baseline the source emits (Attention). */
    id: "evt-13",
    event: "Invoice overdue",
    description: "A committed invoice's open balance is past its due date — chase payment or record the receipt. Clears when paid to zero or the invoice is closed.",
    severity: "Attention",
    channels: { inApp: true, push: true, email: false, whatsapp: false },
    daily: true,
    active: true,
  },
  {
    /* Shared-situation source (server evaluator over public.documents): a
       movement document still in an active transit/holding state past its ETA
       (or, with no ETA, stale beyond the staleness window). Resolves when
       delivered / received / cancelled. The bell row jumps to the entity's
       Movements board. The source escalates to Urgent once well past the ETA;
       this is the baseline (Attention). */
    id: "evt-14",
    event: "Shipment stuck",
    description: "A shipment is past its ETA (or in transit too long with no ETA) and not yet delivered — check the carrier or clear the customs hold. Clears when delivered or received.",
    severity: "Attention",
    channels: { inApp: true, push: true, email: false, whatsapp: false },
    daily: true,
    active: true,
  },
];

const KEY = "br-notification-rules-v1";
const EVENT = "br-notification-rules-changed";

import { createLiveArrayBacking } from "@/lib/supabase/liveArrayBacking";

const live = createLiveArrayBacking<NotificationRule>("notification_rules", EVENT, {
  toScope: () => null,
  isActive: (r) => r.active !== false,
});

export const hydrateNotificationRules = live.hydrate;
export const resetNotificationRulesCache = live.reset;

export function getNotificationRules(): NotificationRule[] {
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

export function saveNotificationRules(rules: NotificationRule[]) {
  if (live.save(rules)) return;
  if (typeof window === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(rules));
  window.dispatchEvent(new Event(EVENT));
}

export function resetNotificationRules() {
  if (live.resetAll()) return;
  if (typeof window === "undefined") return;
  localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(EVENT));
}
