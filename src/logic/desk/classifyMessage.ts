/* ═══ classifyMessage — the one "what KIND of message + is it client-visible?" ═══
   The most-repeated decision in the Desk inbox — what role a message plays and
   whether the client can see it — was hand-written at ~28 sites across 8 files.
   The canonical invariant (a client-visible row is `visibility === "client" &&
   channel not system/ai`, and a client INBOUND row additionally needs
   `direction === "in"`) lived only in messageQueries.ts, whose own docstring
   records the drift bug that already bit: a team-internal inbound-shaped row
   (`direction: "in"`, `visibility: "team"`) leaking into copies that filtered on
   direction alone. This module owns the classification once so the copies can't
   drift apart.

   Pure: no React, no store. Structural input so callers pass a Message without a
   type-import cycle.

   Codex review refinement (honored): `role` alone is lossy — direction,
   visibility, channel, aiHandled and the call/system exceptions are partly
   orthogonal. The returned shape carries them all (clientVisible, isInbound,
   isUnhandledAI, …) so a caller never has to re-read a raw field. */

/** AI agents whose drafts are ACTIONABLE (a pending reply the operator can
 *  approve), vs passive AI rows. Was copy-pasted in MessageBubble + DeskStore. */
const DRAFTER_RE =
  /reply_drafter|quote_composer|payment_notifier|shipping_notifier|mounting_matcher|follow_up_drafter/;

/** Mutually-exclusive render role. Drives MessageBubble's dispatch ladder. */
export type MessageRole =
  | "voice_call" // channel "voice" + eventPayload.kind "call"
  | "inquiry_suggestion" // proposalKind "inquiry_suggestion" + payload
  | "system_event" // channel "system" + eventType + direction "internal"
  | "ai" // channel "ai"
  | "team_note" // visibility "team" (after system/ai peeled off)
  | "client_in" // visibility "client", inbound
  | "client_out"; // visibility "client", outbound/other

/** The message fields classification reads. Structural on purpose. */
export interface ClassifiableMessage {
  direction?: string;
  visibility?: string;
  channel?: string;
  eventType?: string;
  aiHandled?: boolean;
  proposalKind?: string;
  proposalPayload?: unknown;
  eventPayload?: { kind?: string } | null;
  fromAIAgent?: string;
}

export interface MessageClass {
  role: MessageRole;
  /* direction (raw, role-independent) */
  isInbound: boolean;
  isOutbound: boolean;
  isInternal: boolean;
  /* the client-transcript invariant (the drift-bug fix) */
  clientVisible: boolean;
  isInboundClient: boolean;
  isOutboundClient: boolean;
  /* channel-role sub-cases */
  isSystemEvent: boolean;
  isAI: boolean;
  isUnhandledAI: boolean;
  isActionableDraft: boolean;
  isTeamNote: boolean;
  isVoiceCall: boolean;
  isInquirySuggestion: boolean;
  isHandled: boolean;
}

/**
 * The single render-role discriminant.
 *
 * Derivation ORDER is load-bearing and matches MessageBubble's current guard
 * ladder: a voice-call row rides `channel: "voice"` and an inquiry-suggestion
 * rides `channel: "system"`, so both must be peeled off BEFORE the system/ai
 * channel checks or they would misroute.
 */
export function messageRole(m: ClassifiableMessage): MessageRole {
  const channel = m.channel;
  if (channel === "voice" && m.eventPayload?.kind === "call") return "voice_call";
  if (m.proposalKind === "inquiry_suggestion" && m.proposalPayload) return "inquiry_suggestion";
  if (channel === "system" && m.eventType && m.direction === "internal") return "system_event";
  if (channel === "ai") return "ai";
  if (m.visibility === "team") return "team_note";
  return m.direction === "in" ? "client_in" : "client_out";
}

/** Full classification — role + the orthogonal flags callers need. */
export function classifyMessage(m: ClassifiableMessage): MessageClass {
  const role = messageRole(m);
  const channel = m.channel;
  const isInbound = m.direction === "in";
  const isOutbound = m.direction === "out";
  const isAI = channel === "ai";
  const isUnhandledAI = isAI && !m.aiHandled;
  /* The canonical client-visible predicate. A client-visible row is never a
     system/ai channel by construction, so callers that historically tested only
     `visibility === "client"` are byte-equivalent here (and slightly safer). */
  const clientVisible =
    m.visibility === "client" && !!channel && channel !== "system" && channel !== "ai";
  return {
    role,
    isInbound,
    isOutbound,
    isInternal: m.direction === "internal",
    clientVisible,
    isInboundClient: clientVisible && isInbound,
    isOutboundClient: clientVisible && isOutbound,
    isSystemEvent: role === "system_event",
    isAI,
    isUnhandledAI,
    isActionableDraft: isUnhandledAI && DRAFTER_RE.test(m.fromAIAgent || ""),
    isTeamNote: role === "team_note",
    isVoiceCall: role === "voice_call",
    isInquirySuggestion: role === "inquiry_suggestion",
    isHandled: !!m.aiHandled,
  };
}
