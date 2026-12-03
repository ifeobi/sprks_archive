/* Rule consumers — bridges the three Settings "config without
 * consumer" tabs (AI Capture Rules · Notification Rules · Approval
 * Thresholds) to actual decision points across the app.
 *
 * Before this file, those tabs persisted configuration but nothing
 * read it — every notification, every AI capture decision, every WO
 * transition used hardcoded defaults. This module reads the live
 * rules and exposes synchronous helpers any UI / store can call:
 *
 *   getAiCaptureRule(eventKind) → AiCaptureRule | undefined
 *     Inbox AI parsers + Leads/Orders watchers consult this before
 *     deciding silent / suggest-first / off behaviour. Hardcoded
 *     defaults (suggest-first across the board) survive when no rule
 *     matches.
 *
 *   publishNotification(eventId, severityHint?, payload?) → void
 *     Any call site that wants to notify the operator routes here.
 *     Looks up the matching rule, gates by `active`, dispatches via
 *     the configured channels. v1 only supports the in-app channel
 *     (browser toast + localStorage queue); push / email / whatsapp
 *     log "would dispatch" without firing — wires up when channel
 *     credentials land.
 *
 *   evaluateApprovalRules(input) → ApprovalRule | null
 *     WO transition handlers consult this before status changes that
 *     should gate behind approval (value-over-threshold, first-time
 *     contact, subtype). Returns the first matching active rule, or
 *     null when nothing fires.
 *
 * All three helpers are sync — they read from the existing localStorage
 * stores in src/data/{ai-capture-rules,notification-rules,approval-
 * thresholds}.ts. When those stores swap to Supabase live data the
 * helpers don't need to change.
 *
 * Pattern intentionally mirrors policy-overrides.ts: callers stay
 * sync, change events fan out via custom events, and a Supabase swap
 * is a backing-only change.
 */

import {
  getAiCaptureRules,
  type AiCaptureRule,
} from "@/data/ai-capture-rules";
import {
  getNotificationRules,
  type NotificationRule,
  type NotificationSeverity,
} from "@/data/notification-rules";
import {
  getApprovalRules,
  type ApprovalRule,
} from "@/data/approval-thresholds";
import { upsertByDedupeKey, reconcileByKeys, trimQueue } from "@/lib/notification-queue";

/* ── AI Capture rule lookup ────────────────────────────────────────── */

/** Find the active rule for an inbox AI event kind. Returns undefined
 *  if no rule matches OR the matching rule is inactive. Caller falls
 *  back to its own default (typically `suggest-first`). */
export function getAiCaptureRule(eventKind: string): AiCaptureRule | undefined {
  const rules = getAiCaptureRules();
  return rules.find((r) => r.event === eventKind && r.active !== false);
}

/** Convenience: directly resolve the trust level for an event kind.
 *  Returns `suggest-first` as the global default when no rule applies
 *  — matches the existing hardcoded behaviour everywhere this shim
 *  hasn't been wired yet. */
export function resolveCaptureTrust(eventKind: string): "silent" | "suggest-first" | "off" {
  const rule = getAiCaptureRule(eventKind);
  return rule?.trust ?? "suggest-first";
}

/* ── Notification publisher ────────────────────────────────────────── */

/** Append-only queue of past notifications stored for the "notification
 *  centre" surface (not yet built — the queue exists so when it lands
 *  the history is already accumulating). Capped at 200 entries. */
const NOTIFICATION_QUEUE_KEY = "sprks.notification-queue.v1";
const QUEUE_MAX = 200;
const NOTIFICATION_EVENT = "sprks-notification-dispatched";

export type NotificationPayload = {
  /** Free-form context the call site provides — rendered into the
   *  toast / push body. Caller decides shape. */
  body?: string;
  /** Optional deep-link target (route id or URL). */
  jumpTo?: string;
  /** Optional explicit severity override (rules drive default). */
  severity?: NotificationSeverity;
  /** Stable per-situation key. When set, re-publishing the same key
   *  updates the existing notification in place instead of appending a
   *  duplicate, and the situation can later be auto-resolved via
   *  `reconcileSituations`. Omit for one-off events (lost-stone flag,
   *  mention) that should always append. */
  dedupeKey?: string;
};

export type DispatchedNotification = {
  /** Stable id from Date.now + random suffix. */
  id: string;
  /** The rule's event string (e.g. "WO SLA approaching"). */
  event: string;
  severity: NotificationSeverity;
  body: string;
  /** Channels the rule asked to fire on (informational; only in-app
   *  is actually dispatched in v1). */
  channels: { inApp: boolean; push: boolean; email: boolean; whatsapp: boolean };
  dispatchedAt: number;
  jumpTo?: string;
  /** Stable per-situation key (see NotificationPayload.dedupeKey).
   *  Present on rule-fired ongoing situations; absent on one-off events. */
  dedupeKey?: string;
};

/** Severity ordering — used to decide when a re-published situation has
 *  ESCALATED (e.g. Routine → Attention) and should re-alert. */
export const SEVERITY_RANK: Record<NotificationSeverity, number> = {
  Routine: 0,
  Attention: 1,
  Urgent: 2,
};

function readQueue(): DispatchedNotification[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(NOTIFICATION_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(next: DispatchedNotification[]) {
  if (typeof window === "undefined") return;
  try {
    /* Cap the append-only event log, but never trim a keyed situation
       row — evicting one would make the next scan re-append it with a
       fresh timestamp and re-alert the situation we just deduped. */
    const trimmed = trimQueue(next, QUEUE_MAX);
    const serialized = JSON.stringify(trimmed);
    /* No-op guard: the WO scanner re-runs on every work-order mutation,
       and most passes leave the queue identical — skip the write + the
       re-render event when nothing actually changed. */
    if (serialized === window.localStorage.getItem(NOTIFICATION_QUEUE_KEY)) {
      return;
    }
    window.localStorage.setItem(NOTIFICATION_QUEUE_KEY, serialized);
    window.dispatchEvent(new Event(NOTIFICATION_EVENT));
  } catch {
    /* swallow quota / private-mode errors */
  }
}

/** Read the dispatched-notification log. The (future) notification
 *  centre reads this; consumers shouldn't need to. */
export function getDispatchedNotifications(): DispatchedNotification[] {
  return readQueue();
}

/** Find the matching rule for an event id, or null. */
export function getNotificationRule(eventId: string): NotificationRule | undefined {
  return getNotificationRules().find(
    (r) => (r.event === eventId || r.id === eventId) && r.active !== false,
  );
}

/** Publish a notification. The rule's channels gate which transports
 *  actually fire; in-app is always real, the others log a "would
 *  dispatch" intent today.
 *
 *  Returns `true` when something was dispatched (or queued in audit),
 *  `false` when the rule disabled all channels or no rule matched. */
export function publishNotification(
  eventId: string,
  payload: NotificationPayload = {},
): boolean {
  const rule = getNotificationRule(eventId);
  if (!rule) {
    /* No rule for this event id. Fall through silently — call sites
       can decide whether absence is a bug worth toasting. */
    return false;
  }

  const dispatched: DispatchedNotification = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    event: rule.event,
    severity: payload.severity ?? rule.severity,
    body: payload.body ?? rule.description,
    channels: rule.channels,
    dispatchedAt: Date.now(),
    jumpTo: payload.jumpTo,
    dedupeKey: payload.dedupeKey,
  };

  /* A situation has materially escalated when its event changed (e.g.
     "due soon" → "overdue") or its severity rose. That's the single
     definition of "worth re-alerting", shared by the in-app upsert and
     the channel gate below. */
  const escalated = (
    prev: DispatchedNotification,
    next: DispatchedNotification,
  ) =>
    prev.event !== next.event ||
    SEVERITY_RANK[next.severity] > SEVERITY_RANK[prev.severity];

  /* Track the situation in the queue whenever it carries a dedupeKey OR
     the in-app channel is on. Keyed situations are tracked even for a
     push-only rule (inApp off) so their dedup/escalation state persists
     — otherwise the other channels below would re-fire every scan with no
     in-app row to dedup against. The bell only DISPLAYS rows whose in-app
     channel is on, so a push-only situation tracks here without showing.
     `isNewOrEscalated` is read from the queue state BEFORE the upsert; a
     one-off event with no dedupeKey always counts as new. */
  let isNewOrEscalated = true;
  if (rule.channels.inApp || dispatched.dedupeKey) {
    const queue = readQueue();
    if (dispatched.dedupeKey) {
      const existing = queue.find((q) => q.dedupeKey === dispatched.dedupeKey);
      isNewOrEscalated = !existing || escalated(existing, dispatched);
    }
    writeQueue(upsertByDedupeKey(queue, dispatched, { escalate: escalated }));
  }

  /* Other channels — log only today (the transports are stubbed until
     WhatsApp pairing + email mature). Crucially they fire ONLY on a new
     or escalated situation, never on a silent re-fire: the WO scanner
     re-publishes every active situation on each pass, so without this
     gate a real push would go out every 10 minutes for the same overdue
     WO once these branches become live. */
  if (isNewOrEscalated) {
    if (rule.channels.push) {
      console.info("[notify] would push:", dispatched.event, dispatched.body);
    }
    if (rule.channels.email) {
      console.info("[notify] would email:", dispatched.event, dispatched.body);
    }
    if (rule.channels.whatsapp) {
      console.info("[notify] would whatsapp:", dispatched.event, dispatched.body);
    }
  }

  return true;
}

/** Auto-resolve resolved situations. The caller passes the set of
 *  per-situation keys it KNOWS are no longer true (e.g. work orders it can
 *  currently see that are no longer overdue). Any queued notification with
 *  one of those keys is dropped, so the bell self-clears when the operator
 *  handles the underlying situation.
 *
 *  The caller must list only keys it is authoritative about — never the
 *  whole prefix — so a stale snapshot in one browser tab can't wipe a
 *  still-valid alert raised from another tab's fresher data. Writes (and
 *  fires the live-update event) only when something actually resolved. */
export function reconcileSituations(resolvedKeys: Set<string>): void {
  if (resolvedKeys.size === 0) return;
  const queue = readQueue();
  const next = reconcileByKeys(queue, resolvedKeys);
  if (next !== queue) writeQueue(next);
}

/** Subscribe to dispatched-notification events for live UI updates. */
export function subscribeToNotifications(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(NOTIFICATION_EVENT, cb);
  return () => window.removeEventListener(NOTIFICATION_EVENT, cb);
}

/* ── Approval threshold evaluation ─────────────────────────────────── */

export type ApprovalEvalInput = {
  /** WO type the rule should match (e.g. "lab", "polisher", "*"). */
  woType: string;
  /** Total value of the WO in USD — used for `value` triggers. */
  valueUsd?: number;
  /** True if the partner has no prior WO history with this entity. */
  isFirstTimeContact?: boolean;
  /** Sub-type tag (e.g. "hpht-colour") — used for `subtype` triggers. */
  subtype?: string;
};

/** Evaluate a WO transition against the active approval rules.
 *  Returns the first rule that matches the input, or null when no
 *  gate fires. Order: any rule with a matching woType (exact or "*")
 *  whose trigger condition is satisfied. */
export function evaluateApprovalRules(
  input: ApprovalEvalInput,
): ApprovalRule | null {
  const rules = getApprovalRules();
  for (const rule of rules) {
    if (rule.active === false) continue;
    /* woType filter — "*" matches anything. */
    if (rule.woType !== "*" && rule.woType !== input.woType) continue;
    /* Trigger-specific match. */
    if (rule.trigger === "value") {
      if (
        typeof rule.valueUsd === "number" &&
        typeof input.valueUsd === "number" &&
        input.valueUsd >= rule.valueUsd
      ) {
        return rule;
      }
    } else if (rule.trigger === "first-time-contact") {
      if (input.isFirstTimeContact) return rule;
    } else if (rule.trigger === "subtype") {
      if (rule.subtype && input.subtype === rule.subtype) return rule;
    } else if (rule.trigger === "value-adjustment") {
      /* Adjustment trigger fires when valueUsd jumped — caller decides
         what "jumped" means + passes the deltaUsd via valueUsd. The
         rule simply gates on presence of a value-adjustment context. */
      if (typeof input.valueUsd === "number") return rule;
    }
  }
  return null;
}

/** Convenience guard: returns true when a WO transition should be
 *  blocked pending approval. Call sites typically pair this with
 *  `evaluateApprovalRules` to also surface the approver name. */
export function isApprovalRequired(input: ApprovalEvalInput): boolean {
  return evaluateApprovalRules(input) !== null;
}
