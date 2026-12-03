/* ═══ forwardPrefill — a programmatic way into the existing forward engine ═══
 *
 * The Trading Relay agent proposes a forward ("Royal Rays sent the video — send it
 * to the buyer?"). When the operator taps Accept, the card must open the REAL
 * ForwardToBuyerDialog already filled in: the right recipient, the right files, the
 * right note, going out the right line. This module is that entry point.
 *
 * ── WHAT IT IS AND IS NOT ───────────────────────────────────────────────────────
 * It is a PURE RESOLVER. Given a source thread, a chosen recipient, the files to
 * forward and a note, it works out exactly what the dialog would work out —
 * channel, sending line, destination handle, neutralised filenames — and returns
 * either a ready prefill or an honest, specific reason it can't be done.
 *
 * It does NOT send. It does not queue, does not mint a conversation, does not touch
 * pending_messages, does not call an adapter. Sending stays exactly where it is
 * today: behind the operator's tap on the dialog's Forward button. (2026-07-17
 * incident rule — an agent proposes, a human sends.)
 *
 * ── WHY A RESOLVER AND NOT A SHORTCUT AROUND THE DIALOG ─────────────────────────
 * The forward engine already enforces three things that matter and were expensive
 * to get right:
 *   1. ENTITY GATE — a BR-sourced item may only leave on a BR line, never a GD/OJ
 *      one.
 *   2. CREDENTIAL GATE — enqueue is never called without a real, permitted
 *      connectionId the operator is allowed to use.
 *   3. FILENAME NEUTRALISATION — a supplier's "ACME-cost.pdf" never reaches a
 *      buyer.
 * Bypassing the dialog would mean reimplementing all three, and a reimplementation
 * is exactly where one of them quietly goes missing. So this module REUSES
 * buildForwardBundle for (3) and reproduces (1) and (2) as *preconditions*, then
 * hands the dialog its own props to do the real work. The dialog remains the single
 * place a forward is actually performed.
 *
 * Pure: no React, no store, no I/O — unit-testable in isolation. */

import { buildForwardBundle, type ForwardBundle } from "@/logic/desk/forwardBundle";

/** The channels a forward can go out on — mirrors ForwardToBuyerDialog. */
export type ForwardChannel = "whatsapp" | "email";

/** Minimal view of a connected line. Structural, so callers can pass their real
 *  IntegrationConnection without a cast. */
export interface PrefillLine {
  id: string;
  catalogId: string;
  status: string;
  /** The line's legal entity. */
  entityId?: string | null;
  label?: string | null;
}

/** Minimal view of the contact the media is going to. */
export interface PrefillRecipient {
  id?: string | number;
  uuid?: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
}

/** One file to forward, as it exists in the source thread. */
export interface PrefillAttachment {
  storagePath: string;
  mimeType: string;
  sizeBytes?: number;
}

export interface ForwardPrefillInput {
  /** The thread the media came FROM (its legal entity gates the sending line). */
  source: {
    conversationId: string;
    /** The conversation's entity/brand — folded to a legal entity internally. */
    primaryEntity?: string | null;
    /** The line this thread runs on, preferred as the default sender. */
    connectionId?: string | null;
    /** Channel of the source message — the default for the forward. */
    channel?: ForwardChannel | null;
    /** Subject of the source email, when forwarding mail. */
    subject?: string | null;
  };
  recipient: PrefillRecipient;
  /** Files to pre-tick. May be empty when forwarding a note alone. */
  attachments: PrefillAttachment[];
  /** The note the recipient sees (the caption on the first photo/video). */
  note: string;
  /** Every connected line the operator may use. Already permission-filtered by the
   *  caller (the store's canUseLine) — this module additionally enforces the
   *  entity + connected-status gates. */
  availableLines: PrefillLine[];
  /** Folds an entity/brand to its legal entity. Inject the app's `legalEntityOf`
   *  so this module never duplicates the entity map. */
  legalEntityOf: (entity: string | null | undefined) => string;
}

/** Why a prefill could not be built. Each maps to a specific, honest operator
 *  message — never a generic "something went wrong". */
export type ForwardPrefillBlockReason =
  | "no_recipient"
  | "no_handle_for_channel"
  | "no_line_for_entity"
  | "nothing_to_send";

export interface ForwardPrefillBlocked {
  ok: false;
  reason: ForwardPrefillBlockReason;
  /** Ready to show the operator as-is. */
  message: string;
}

export interface ForwardPrefillReady {
  ok: true;
  /** The channel the forward will go out on. */
  channel: ForwardChannel;
  /** The recipient's handle on that channel (a number or an address). */
  targetHandle: string;
  /** The line it leaves from — same legal entity as the source, always set. */
  connectionId: string;
  /** The source thread, for the dialog's `conversation` prop. */
  sourceConversationId: string;
  /** Storage paths to pre-tick — the dialog's `preselectPaths`. */
  preselectPaths: string[];
  /** The note — the dialog's `initialNote`. */
  note: string;
  /** "Fwd: …" subject for email forwards, undefined on WhatsApp. */
  subject?: string;
  /** The neutralised bundle, so a card can PREVIEW exactly the filenames the
   *  recipient will see before anyone taps send. */
  bundle: ForwardBundle;
  /** Props to spread onto ForwardToBuyerDialog. Keeping this mapping here means a
   *  caller never hand-assembles dialog props and drifts from them. */
  dialogProps: {
    initialNote: string;
    preselectPaths: string[];
    sourceChannel: ForwardChannel;
    sourceSubject?: string;
  };
}

export type ForwardPrefill = ForwardPrefillReady | ForwardPrefillBlocked;

const blocked = (
  reason: ForwardPrefillBlockReason,
  message: string,
): ForwardPrefillBlocked => ({ ok: false, reason, message });

/** Lines of the right channel, connected, and on the SOURCE thread's legal entity.
 *  This is the entity gate, reproduced exactly as the dialog applies it. */
function linesFor(
  channel: ForwardChannel,
  lines: PrefillLine[],
  legalEntity: string,
): PrefillLine[] {
  const catalogId = channel === "email" ? "email" : "whatsapp";
  return lines.filter(
    (c) =>
      c.catalogId === catalogId &&
      c.status === "connected" &&
      (c.entityId ?? "") === legalEntity,
  );
}

/** "Fwd: …" without double-prefixing an existing forward — mirrors the dialog. */
function forwardSubject(sourceSubject: string | null | undefined): string {
  const raw = (sourceSubject ?? "").trim() || "Forwarded message";
  return /^fwd:/i.test(raw) ? raw : `Fwd: ${raw}`;
}

/**
 * Resolve everything needed to open the forward dialog prefilled.
 *
 * Channel choice mirrors the dialog: prefer the source message's channel when the
 * recipient can be reached that way and a line exists for it, otherwise whichever
 * channel is actually usable. Returns a blocked verdict rather than a half-filled
 * prefill — a card that can't complete should say why, not open a broken dialog.
 */
export function buildForwardPrefill(input: ForwardPrefillInput): ForwardPrefill {
  const { source, recipient, attachments, note, availableLines, legalEntityOf } = input;

  if (!recipient || (!recipient.uuid && recipient.id === undefined)) {
    return blocked("no_recipient", "Pick who to forward to first.");
  }

  const files = (attachments ?? []).filter(
    (a) => typeof a?.storagePath === "string" && a.storagePath.trim() !== "",
  );
  if (files.length === 0 && (note ?? "").trim() === "") {
    return blocked("nothing_to_send", "Nothing to forward — pick a file or write a note.");
  }

  const legalEntity = legalEntityOf(source.primaryEntity);
  const waLines = linesFor("whatsapp", availableLines, legalEntity);
  const emailLines = linesFor("email", availableLines, legalEntity);

  const destPhone = (recipient.whatsapp || recipient.phone || "").trim();
  const destEmail = (recipient.email || "").trim();
  const waOk = Boolean(destPhone) && waLines.length > 0;
  const emailOk = Boolean(destEmail) && emailLines.length > 0;

  /* Same precedence as the dialog's onPickBuyer. */
  const preferred: ForwardChannel | null =
    source.channel === "email" && emailOk
      ? "email"
      : source.channel === "whatsapp" && waOk
        ? "whatsapp"
        : waOk
          ? "whatsapp"
          : emailOk
            ? "email"
            : null;

  if (!preferred) {
    /* Distinguish "we can't reach them" from "you have no line for this entity" —
       they need different fixes, so they get different messages. */
    const name = recipient.name || "This contact";
    if (!destPhone && !destEmail) {
      return blocked(
        "no_handle_for_channel",
        `${name} has no WhatsApp/phone or email on file — add one on their Contact tab.`,
      );
    }
    return blocked(
      "no_line_for_entity",
      `No connected line you can use for this entity — ask an admin for access.`,
    );
  }

  const lines = preferred === "email" ? emailLines : waLines;
  /* Prefer the source thread's own line when it qualifies, exactly as the dialog's
     defaultLineFor does; otherwise the first eligible line. */
  const connectionId =
    source.connectionId && lines.some((c) => c.id === source.connectionId)
      ? source.connectionId
      : (lines[0]?.id ?? "");

  /* Defensive: `preferred` already implies a non-empty list, but never return a
     "ready" prefill without a real credential — that is the credential gate. */
  if (!connectionId) {
    return blocked(
      "no_line_for_entity",
      "No connected line you can use for this entity — ask an admin for access.",
    );
  }

  const targetHandle = preferred === "email" ? destEmail : destPhone;

  /* Filename neutralisation — the SAME function the dialog uses, so a previewed
     name can never disagree with the sent one. */
  const bundle = buildForwardBundle(files, note ?? "");

  const subject = preferred === "email" ? forwardSubject(source.subject) : undefined;

  return {
    ok: true,
    channel: preferred,
    targetHandle,
    connectionId,
    sourceConversationId: source.conversationId,
    preselectPaths: files.map((f) => f.storagePath.trim()),
    note: (note ?? "").trim(),
    ...(subject ? { subject } : {}),
    bundle,
    dialogProps: {
      initialNote: (note ?? "").trim(),
      preselectPaths: files.map((f) => f.storagePath.trim()),
      sourceChannel: preferred,
      ...(subject ? { sourceSubject: source.subject ?? undefined } : {}),
    },
  };
}

/**
 * Adapt a Trading Relay `return`-stage proposal payload into prefill input.
 *
 * The agent's payload deliberately carries only storage references and a drafted
 * note — never a recipient handle or a line. Those are resolved HERE, from live
 * app state, so a stale or malicious payload cannot redirect a forward: the
 * recipient comes from the caller's own contact lookup and the line from the
 * operator's own permitted connections.
 */
export function relayReturnToPrefillInput(args: {
  payload: {
    media?: Array<{ storagePath?: string; mimeType?: string; sizeBytes?: number }>;
    draft?: { text?: string };
  };
  recipient: PrefillRecipient;
  source: ForwardPrefillInput["source"];
  availableLines: PrefillLine[];
  legalEntityOf: (entity: string | null | undefined) => string;
}): ForwardPrefillInput {
  const media = Array.isArray(args.payload?.media) ? args.payload.media : [];
  return {
    source: args.source,
    recipient: args.recipient,
    attachments: media
      .filter((m) => typeof m?.storagePath === "string" && m.storagePath.trim() !== "")
      .map((m) => ({
        storagePath: String(m.storagePath),
        mimeType: m.mimeType || "application/octet-stream",
        sizeBytes: m.sizeBytes ?? 0,
      })),
    note: args.payload?.draft?.text ?? "",
    availableLines: args.availableLines,
    legalEntityOf: args.legalEntityOf,
  };
}
