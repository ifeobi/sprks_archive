/* ═══ resolveAutoDraft — the proactive auto-draft freshness gate ═══
   When a conversation opens and the worker has written a voice-clone draft to
   Conversation.data.aiDraft for the latest inbound, the panel pins it above the
   composer as a suggested reply. Whether to surface it — stale-if-counterparty-
   not-last, tagged-inbound-no-longer-latest, persona-voice-mismatch (team-inbox
   wrong-voice guard), already-consumed — was a ~75-line decision welded inside a
   React effect, reachable only by mounting the panel. This is the suggest-first
   gate on AI text shown to operators, so it must be testable at the boundary.

   Pure: no React, no store, no I/O. Structural inputs.

   Codex review refinements (honored):
   • Returns a UI-NEUTRAL `chipId` (NOT chipEmoji/chipLabel, which come from
     CANONICAL_CHIPS in src/ui) — callers map chipId → chip at the boundary, so
     src/logic never imports UI.
   • Returns `consumedKey` — the EXACT key a caller must mark consumed (and key
     freshness against) — so the consumed-set key has a single source and a
     dismissed draft can't re-pin under a divergent key.
   • Takes the already-resolved `latestClient` message rather than importing
     latestClientVisible (which lives in src/ui) — no layer inversion.

   Scope note (from the refuters): this is ONLY the panel's aiDraft slot. The
   CopilotRail reads a DIFFERENT slot (ai-channel messages); there is no shared
   freshness contract between them, so this gate stands alone. */

import { AUTO_DRAFT_KIND_TO_CHIP } from "./smartReplyDraft";

/** The worker-written draft on a conversation (Conversation.data.aiDraft). */
export interface AutoDraftSource {
  text: string;
  /** Inbound message this draft answers — the freshness anchor. */
  messageId?: string;
  /** Persona the voice was cloned for ("ben" | "asma" | …). */
  operatorPersonaId?: string;
  /** ai_tags.kind of the triggering inbound — maps to the reply chip. */
  triggerKind?: string;
  /** Worker model id; a mock/demo/template model marks the draft as demo. */
  model?: string;
}

export interface AutoDraftConversation {
  id: string;
  aiDraft?: AutoDraftSource | null;
}

/** The latest client-visible message (resolved by the caller via
 *  latestClientVisible) — only its direction + id gate freshness. */
export interface AutoDraftLatestClient {
  direction?: string;
  id: string;
}

export interface ResolveAutoDraftInput {
  conversation: AutoDraftConversation | null | undefined;
  latestClient: AutoDraftLatestClient | null | undefined;
  /** Operator's display first name (e.g. "Ben"); voice match is case-insensitive. */
  operatorName: string;
  /** Auto-drafts the operator already acted on (keyed by `consumedKey`). */
  consumed: ReadonlySet<string>;
}

export interface AutoDraft {
  body: string;
  /** Plain-English provenance line shown under the draft. */
  why: string;
  /** A mock/demo/template model produced this — surfaced honestly. */
  isDemo: boolean;
  /** UI-neutral reply-chip id; the caller maps it to emoji/label. */
  chipId: string;
  /** The exact key to mark this draft consumed (and that freshness keyed on). */
  consumedKey: string;
}

/**
 * Decide whether to surface the worker's auto-draft, or null when there is
 * none / it is stale / it was already consumed.
 */
/* djb2 over the draft text — keys a KEYLESS draft to its content, so
   dismissing one keyless suggestion can't permanently suppress every
   future keyless draft on the same conversation (the consume sites now
   persist consumedKey; a bare aidraft-<convId> would collide forever —
   review finding 2026-07-06). Same text re-pinning stays blocked. */
function textKey(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function resolveAutoDraft(input: ResolveAutoDraftInput): AutoDraft | null {
  const { conversation, latestClient, operatorName, consumed } = input;
  if (!conversation || !latestClient) return null;

  const draft = conversation.aiDraft;
  if (!draft || !draft.text.trim()) return null;

  const consumedKey =
    draft.messageId || `aidraft-${conversation.id}:${textKey(draft.text)}`;
  /* Back-compat: before the djb2-hashed key, a keyless draft was consumed
     under the bare `aidraft-<convId>`. Honour that on READ so a draft the
     operator already dismissed pre-deploy doesn't re-pin once after reload;
     new dismissals still write the collision-safe hashed key above. */
  const legacyKeylessKey = draft.messageId ? null : `aidraft-${conversation.id}`;
  const currentPersonaId = operatorName.toLowerCase();

  // Stale when: the counterparty didn't speak last, OR this draft's anchored
  // inbound is no longer the latest client message, OR it was cloned for a
  // different operator (team inbox switched users — never offer the wrong voice).
  const stale =
    latestClient.direction !== "in" ||
    (!!draft.messageId && draft.messageId !== latestClient.id) ||
    (!!draft.operatorPersonaId && draft.operatorPersonaId !== currentPersonaId);
  if (stale || consumed.has(consumedKey) || (legacyKeylessKey !== null && consumed.has(legacyKeylessKey))) return null;

  const chipId = AUTO_DRAFT_KIND_TO_CHIP[draft.triggerKind ?? ""] ?? "ok";
  const model = draft.model ?? "";
  const isDemo = !model || /mock|demo|template/i.test(model);
  const kindLabel = (draft.triggerKind ?? "message").replace(/-/g, " ");
  const why = `SPRKS AI drafted this from a high-confidence ${kindLabel}, matched to ${operatorName}'s writing style. Review and edit before sending.`;

  return { body: draft.text, why, isDemo, chipId, consumedKey };
}
