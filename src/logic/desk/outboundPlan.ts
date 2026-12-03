/* ═══ planOutbound — the pure outbound send decision ═══
   The conversationMessages persist effect in DeskStore decides what is
   literally transmitted to a client for every outbound message: brand sign-off,
   per-line credential pinning, per-line access gating (fail-closed), per-channel
   target-handle resolution, email In-Reply-To/References/subject threading, and
   which staged attachments ride along — all welded inside one ~380-line React
   effect keyed on array-ref diffs, reachable only by mounting the whole store.

   This module lifts that decision out as a pure function: plain data in, a
   plan out. The effect shrinks to "compute plan → mirror the signed body →
   append unless blocked → execute the send branch". Every branch the effect
   used to hide is now unit-testable with zero React/Supabase.

   Pure: no React, no store, no I/O. Structural input shapes (not DeskStore type
   imports) keep src/logic a leaf below src/ui. Reuses the already-pure
   brandSignoff (src/lib/inbox) + resolveUnlinkedSendHandle (src/logic/desk).

   Two invariants this preserves exactly (the spar caught both):
   • `lineBlocked` (the per-line access gate) drives the APPEND skip and is
     ORTHOGONAL to the send disposition — a blocked send to an unlinked contact
     is still recorded as `unsendable` (no handle), not `blocked`.
   • No-handle WINS over line-blocked: target resolution happens first, so the
     terminal kind is `unsendable` whenever there is no handle, exactly matching
     the original `if (targetHandle) { … } else { recordUnsendable }` ordering.
   Codex review refinement: attachments are returned as resolved descriptors —
   the planner SELECTS (via an attachmentsById lookup passed in), the effect
   AWAITS the upload — so the planner never reaches into store state. */

import type { Attachment } from "@/data/conversations";
import type { IntegrationConnection } from "@/data/integrations";
import { appendBrandSignoff } from "@/lib/inbox/brandSignoff";
import {
  resolveUnlinkedSendHandle,
  type UnlinkedSendConversation,
} from "@/logic/desk/resolveUnlinkedSendHandle";

/** The message fields the outbound decision reads. Structural on purpose. */
export interface OutboundMessage {
  id: string;
  conversationId: string;
  direction?: string;
  visibility?: string;
  channel?: string;
  body?: string;
  attachments?: Attachment[];
  attachmentIds?: string[];
  /** Inbound source id ("email:<msgid>") — used to thread email replies. */
  externalId?: string;
  /** Provider thread reference carried on the inbound email. */
  threadHint?: string;
  raw?: { subject?: string } | Record<string, unknown>;
  sentAt?: string;
  createdAt?: string;
}

/** The conversation fields the decision reads. */
export interface OutboundConversation {
  id: string;
  connectionId?: string;
  contactId?: number | string;
  /** Worker-hydrated reply handle for a thread with no contact card — read by
      the WhatsApp / livechat target fallback (see resolveUnlinkedSendHandle). */
  unlinkedSender?: { handle?: string; channel?: string } | null;
  primaryChannel?: string;
}

/** The resolved counterparty (resolveConversationContact output), narrowed. */
export interface OutboundContact {
  name?: string;
  email?: string;
  whatsapp?: string;
  phone?: string;
}

/** Per-operator line-access scope, mirrored from the effect's refs. */
export interface OperatorLineScope {
  /** Per-line predicate; absent for an unconstrained/admin operator. */
  canUseLine?: (conn: IntegrationConnection) => boolean;
  /** undefined = unconstrained; an array (even empty) = RESTRICTED operator. */
  restrictedLineIds?: readonly string[];
}

export interface PlanOutboundContext {
  connections: readonly IntegrationConnection[];
  contact: OutboundContact | null | undefined;
  /** The conversation's messages (for email last-inbound threading). The
      just-added outbound message may be present; it is filtered out by the
      inbound-email predicate, so inclusion never changes the selection. */
  priorMessages: readonly OutboundMessage[];
  operatorLineScope: OperatorLineScope;
  /** Resolve an id-backed staged attachment (the effect closes over state). */
  attachmentsById: (id: string) => Attachment | undefined;
}

/** What the worker queue should do with this message. */
export type OutboundSend =
  | { kind: "none" }
  | { kind: "unsendable"; reason: string }
  | { kind: "blocked"; reason: string; targetHandle: string; threadingMeta?: Record<string, unknown> }
  | {
      kind: "send";
      targetHandle: string;
      threadingMeta?: Record<string, unknown>;
      attachmentsToUpload: Attachment[];
    };

export interface OutboundPlan {
  /** The body after brand sign-off — drives the in-thread mirror AND the
      persisted copy. Equals the raw body whenever no sign-off applies. */
  signedBody: string;
  /** Pin a branded reply to the line it arrived on (else worker fallback). */
  credentialId?: string;
  /** Per-line access gate. true → never append, never enqueue. Independent of
      `send.kind` (a blocked + no-handle message is `lineBlocked` AND
      `unsendable`). */
  lineBlocked: boolean;
  send: OutboundSend;
}

const REAL_CHANNELS = new Set(["email", "whatsapp", "livechat", "sms", "voice"]);

/** Resolve the per-channel target handle with the same 3-way fallbacks the
    effect used. Empty string ("") means "no handle on file". */
function resolveTargetHandle(
  channel: string,
  contact: OutboundContact | null | undefined,
  conv: OutboundConversation,
): string {
  switch (channel) {
    case "email":
      // Unlinked sender → the From address on the thread is the reply address.
      return (
        contact?.email ??
        resolveUnlinkedSendHandle(conv as unknown as UnlinkedSendConversation, channel) ??
        ""
      );
    case "whatsapp":
      return (
        contact?.whatsapp ??
        contact?.phone ??
        resolveUnlinkedSendHandle(conv as unknown as UnlinkedSendConversation, channel) ??
        ""
      );
    case "sms":
      return contact?.phone ?? "";
    case "livechat":
      // Website chat: reply to the visitor's email if they left one, else the
      // live-chat session handle the worker stored ("livechat:<visitor id>").
      return (
        contact?.email ??
        resolveUnlinkedSendHandle(conv as unknown as UnlinkedSendConversation, channel) ??
        ""
      );
    default:
      return "";
  }
}

/** Derive email In-Reply-To / References / subject from the most recent inbound
    email on this conversation. undefined for non-email or a first-contact send. */
function deriveEmailThreading(
  channel: string,
  conv: OutboundConversation,
  priorMessages: readonly OutboundMessage[],
): Record<string, unknown> | undefined {
  if (channel !== "email") return undefined;
  const lastInbound = priorMessages
    .filter(
      (x) =>
        x.conversationId === conv.id &&
        x.direction === "in" &&
        typeof x.externalId === "string" &&
        x.externalId.startsWith("email:"),
    )
    .sort(
      (a, b) =>
        new Date(b.sentAt ?? b.createdAt ?? 0).getTime() -
        new Date(a.sentAt ?? a.createdAt ?? 0).getTime(),
    )[0];
  if (!lastInbound) return undefined;
  const messageId = (lastInbound.externalId as string).replace(/^email:/, "");
  const priorRefs =
    typeof lastInbound.threadHint === "string" && lastInbound.threadHint
      ? [lastInbound.threadHint]
      : [];
  const rawSubject = (lastInbound.raw as { subject?: string } | undefined)?.subject ?? "";
  const subject = rawSubject
    ? /^re:/i.test(rawSubject)
      ? rawSubject
      : `Re: ${rawSubject}`
    : undefined;
  return {
    in_reply_to: messageId,
    references: [...priorRefs, messageId],
    ...(subject ? { subject } : {}),
  };
}

/** Select the staged attachments to transmit: inline (data-URI) attachments on
    the message plus id-backed ones resolved through the lookup, de-duped by id. */
function selectAttachments(
  msg: OutboundMessage,
  attachmentsById: (id: string) => Attachment | undefined,
): Attachment[] {
  const inlineAtts: Attachment[] = Array.isArray(msg.attachments) ? msg.attachments : [];
  const idAtts: Attachment[] = Array.isArray(msg.attachmentIds)
    ? msg.attachmentIds
        .map((id) => attachmentsById(id))
        .filter((a): a is Attachment => Boolean(a))
    : [];
  const stagedById = new Map<string, Attachment>();
  for (const a of [...inlineAtts, ...idAtts]) {
    if (a?.id) stagedById.set(a.id, a);
  }
  return [...stagedById.values()];
}

/**
 * Decide everything about transmitting one outbound message.
 *
 * The effect calls this once per new message, then: mirrors `signedBody` into
 * the visible row when it changed, appends to Supabase unless `lineBlocked`,
 * and executes `send` (upload+enqueue / local-failure mark / dead-letter).
 */
export function planOutbound(
  msg: OutboundMessage,
  conv: OutboundConversation,
  ctx: PlanOutboundContext,
): OutboundPlan {
  /* `web_chat` is the storefront alias of the worker's `livechat` channel
     (walk-in / storefront threads are created with primaryChannel "web_chat").
     Without this fold a reply on such a thread wasn't a REAL_CHANNELS member,
     so it planned to `none`: the bubble rendered, the row persisted, and
     nothing transmitted — a silent drop with no failure chip. Folding to
     livechat routes it through the same handle resolution (visitor email →
     livechat session handle) and, when neither exists, the honest
     "unsendable" chip instead of nothing. */
  const rawChannel = (msg.channel as string | undefined) ?? "";
  const channel = rawChannel === "web_chat" ? "livechat" : rawChannel;
  const rawBody = (msg.body as string | undefined) ?? "";

  // ── Sign-off + line routing (only for outbound WhatsApp client messages) ──
  const signWaOut =
    msg.direction === "out" && msg.visibility === "client" && channel === "whatsapp";
  const lineConn = signWaOut
    ? conv.connectionId
      ? ctx.connections.find((c) => c.id === conv.connectionId)
      : undefined
    : undefined;
  const connectedLine = lineConn?.status === "connected" ? lineConn : undefined;
  const signedBody = connectedLine ? appendBrandSignoff(rawBody, connectedLine) : rawBody;
  const credentialId = connectedLine ? connectedLine.id : undefined;

  // ── Per-line access gate. Restricted operator fails CLOSED when the line
  //    can't be resolved (or no predicate is available). ──
  const { canUseLine, restrictedLineIds } = ctx.operatorLineScope;
  const lineBlocked = signWaOut
    ? lineConn && canUseLine
      ? !canUseLine(lineConn)
      : restrictedLineIds !== undefined
    : false;

  // ── Transmit disposition. Only outbound, client-visible, real-channel
  //    messages are sent. Brand sign-off / mirror still apply above regardless. ──
  const isSendCandidate =
    msg.direction === "out" && msg.visibility === "client" && REAL_CHANNELS.has(channel);
  if (!isSendCandidate) {
    return { signedBody, credentialId, lineBlocked, send: { kind: "none" } };
  }

  // Resolve the handle FIRST: no handle wins over line-blocked (preserves the
  // original `if (targetHandle) { … } else { recordUnsendable }` precedence).
  const targetHandle = resolveTargetHandle(channel, ctx.contact, conv);
  if (!targetHandle) {
    const who = ctx.contact?.name ?? "this contact";
    const need =
      channel === "email"
        ? "email address"
        : channel === "livechat"
          ? "email or live-chat session"
          : "phone / WhatsApp number";
    return {
      signedBody,
      credentialId,
      lineBlocked,
      send: {
        kind: "unsendable",
        reason: `Not sent — ${who} has no ${need} on file. Add it from the Contact tab, then Retry.`,
      },
    };
  }

  const threadingMeta = deriveEmailThreading(channel, conv, ctx.priorMessages);

  if (lineBlocked) {
    return {
      signedBody,
      credentialId,
      lineBlocked,
      send: {
        kind: "blocked",
        reason:
          "Not sent — you don't have access to this WhatsApp line. Ask an admin for access.",
        targetHandle,
        threadingMeta,
      },
    };
  }

  return {
    signedBody,
    credentialId,
    lineBlocked,
    send: {
      kind: "send",
      targetHandle,
      threadingMeta,
      attachmentsToUpload: selectAttachments(msg, ctx.attachmentsById),
    },
  };
}
