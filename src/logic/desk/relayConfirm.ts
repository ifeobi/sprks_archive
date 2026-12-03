/* ═══ relayConfirm — the send-confirmation side of the Trading Relay ═══
 *
 * The relay's state machine only advances on PROOF of a real send, never on a
 * card tap (a prefigured dialog can be cancelled — approval is not "asked").
 * This module is the browser side of that contract:
 *
 *   bindRelayCandidate   — after the operator accepts an ask card and the
 *                          candidate exists, pin it onto the proposal row.
 *                          One-time, server-validated; from then on the server
 *                          derives everything from the stored row.
 *   confirmRelaySent     — the ForwardToBuyerDialog's onSendComplete target.
 *                          Calls the atomic `trade_relay_confirm_sent` RPC:
 *                          transition + receipt + proposal-accept in ONE
 *                          transaction, idempotent on the exact
 *                          (proposal, sent message) pair.
 *
 * If confirmation fails after a REAL send (network blip, stale tab), the send
 * itself is untouched — the caller shows the honest "sent — tracking not
 * recorded" note and may retry; replays are safe by design. NOTHING in this
 * module sends, queues, or mints conversations (2026-07-17 rule).
 */

import { supabase } from "@/lib/supabase/client";

export type RelayStage = "ask" | "nudge" | "return";

export interface RelayConfirmResult {
  /** The RPC committed (or was an exact replay). */
  tracked: boolean;
  /** True when this exact (proposal, message) pair was already confirmed. */
  replay: boolean;
  /** Candidate status after the call, when tracked. */
  status: string | null;
  /** Human-readable reason when tracked=false. */
  reason: string | null;
}

const RETRIES = 3;
const BACKOFF_MS = 600;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pin the accepted candidate onto an ask proposal. Idempotent for the same
 *  candidate; a different candidate on a bound proposal is a server conflict. */
export async function bindRelayCandidate(args: {
  proposalId: string;
  candidateId: string;
}): Promise<{ ok: boolean; reason: string | null }> {
  const { data, error } = await supabase().rpc("trade_relay_bind_candidate", {
    p_proposal_id: args.proposalId,
    p_candidate_id: args.candidateId,
  });
  if (error) return { ok: false, reason: error.message };
  const row = (data ?? {}) as { ok?: boolean };
  return { ok: row.ok === true, reason: row.ok === true ? null : "bind refused" };
}

/** Clear a prepared-but-unsent ask proposal's linkage (the undo of approve).
 *  MUST run before the created inquiry/ticket/candidate rows are deleted:
 *  all three proposal FKs cascade on delete, so deleting while bound silently
 *  destroys the suggestion itself (live-proven 2026-07-19). Idempotent. */
export async function unbindRelayCandidate(args: {
  proposalId: string;
}): Promise<{ ok: boolean; reason: string | null }> {
  const { data, error } = await supabase().rpc("trade_relay_unbind_candidate", {
    p_proposal_id: args.proposalId,
  });
  if (error) return { ok: false, reason: error.message };
  const row = (data ?? {}) as { ok?: boolean };
  return { ok: row.ok === true, reason: row.ok === true ? null : "unbind refused" };
}

/** Record a confirmed operator send for a relay stage. Retries transient
 *  failures; the RPC is idempotent so a duplicate attempt can never
 *  double-move the candidate or double-write the receipt. */
export async function confirmRelaySent(args: {
  proposalId: string;
  stage: RelayStage;
  /** The persisted message row id the dialog created (its client message id). */
  sentMessageId: string;
  /** The conversation the dialog actually sent in (uuid or display id). */
  conversationId: string;
}): Promise<RelayConfirmResult> {
  let lastError: string | null = null;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const { data, error } = await supabase().rpc("trade_relay_confirm_sent", {
      p_proposal_id: args.proposalId,
      p_stage: args.stage,
      p_sent_message_id: args.sentMessageId,
      p_conversation_id: args.conversationId,
    });
    if (!error) {
      const row = (data ?? {}) as { ok?: boolean; replay?: boolean; status?: string };
      return {
        tracked: row.ok === true,
        replay: row.replay === true,
        status: typeof row.status === "string" ? row.status : null,
        reason: row.ok === true ? null : "confirm refused",
      };
    }
    lastError = error.message;
    /* Conflicts and not-found are FINAL — retrying cannot change them and
       would just hammer the wall. Only transient failures earn a retry. */
    const final = /P0001|P0002|42501|conflict|not found|not authorized/i.test(error.message);
    if (final) break;
    await sleep(BACKOFF_MS * (attempt + 1));
  }
  return { tracked: false, replay: false, status: null, reason: lastError };
}

/** The honest copy for a send whose tracking could not be recorded. The send
 *  HAPPENED — never phrase this as a send failure. */
export const RELAY_TRACKING_FAILED_NOTE =
  "Sent — but the relay tracker couldn't record it. The candidate may not advance on its own; it can be moved by hand.";
