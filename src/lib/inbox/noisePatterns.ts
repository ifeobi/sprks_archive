/* Per-contact noise-learning store — the inbox two-axis model, STEP 4.
 *
 * Brief: src/docs/briefs/inbox-classification-model.md §3.5/§4 +
 * inbox-auto-sorter-spec.md §12 (build-order step 4). Locked decision
 * 2026-06-07: the learned patterns live in `contact.data.noisePatterns`
 * (jsonb on the existing contact row — NO new table, no migration), shape
 * `{ [messageKind]: "noise" }`, scoped to the message TYPE per contact
 * (never the whole sender). The worker reads it to pre-classify a repeat;
 * the FE writes it when the operator confirms / corrects a message.
 *
 * STORAGE NOTE — where the patterns physically live vs how the FE sees them.
 * Postgres keeps them at `contacts.data.noisePatterns` (that's what the worker
 * triage reads). contactsRepo.rowToContact spreads the whole `data` blob onto
 * the top level of the rehydrated contact, so on the FE the SAME object reads
 * as `contact.noisePatterns`; contactsRepo.contactToRowPatch round-trips the
 * whole record back into `data`, so a FE write lands at `data.noisePatterns`
 * again. These helpers read/write the FE-shape (`contact.noisePatterns`); the
 * repo handles the data-blob round-trip. No repo change is needed.
 *
 * Pure + side-effect-free so the rules are unit-testable headless (past the
 * inbox sign-wall) — mirrors the worker kernel discipline in
 * sprks-worker/src/ai/actionability.ts. Verified by scripts/verify-noise-patterns.ts. */

import type { MessageActionability } from "@/data/conversations";

/** A contact's learned per-message-TYPE noise patterns. Keys are message
 *  `kind` strings (MessageAiTagKind); the only stored value is "noise".
 *  Absent key = not taught = the type still classifies normally (and the
 *  guardrail still force-surfaces real business — see the worker kernel). */
export type NoisePatterns = Record<string, "noise">;

/* The contact shape is the wide legacy `any` record (src/data/contacts.ts);
   we only touch the optional `noisePatterns` field here. */
type ContactLike = { noisePatterns?: unknown } | null | undefined;

/** Read + sanitize the learned noise patterns off a (rehydrated) contact.
 *  Defensive: a malformed `data` blob (string, array, stray non-"noise"
 *  value) must never crash the feed, so we keep only string→"noise" pairs. */
export function getNoisePatterns(contact: ContactLike): NoisePatterns {
  const np = contact?.noisePatterns;
  if (!np || typeof np !== "object" || Array.isArray(np)) return {};
  const out: NoisePatterns = {};
  for (const [k, v] of Object.entries(np as Record<string, unknown>)) {
    if (k && v === "noise") out[k] = "noise";
  }
  return out;
}

/** Has the operator taught that THIS message TYPE is noise for THIS contact? */
export function isLearnedNoise(
  contact: ContactLike,
  kind: string | undefined | null,
): boolean {
  if (!kind) return false;
  return getNoisePatterns(contact)[kind] === "noise";
}

/** Add a learned noise pattern for a kind. Returns a NEW object (never
 *  mutates) so it slots straight into a store dispatch / setState. */
export function withNoisePattern(
  patterns: NoisePatterns,
  kind: string,
): NoisePatterns {
  return { ...patterns, [kind]: "noise" };
}

/** Remove the learned noise pattern for a kind (the "correct" / un-teach
 *  path). Returns a NEW object; a no-op if the key was never set. */
export function withoutNoisePattern(
  patterns: NoisePatterns,
  kind: string,
): NoisePatterns {
  const next: NoisePatterns = { ...patterns };
  delete next[kind];
  return next;
}

/** The verdict the FE actually displays for an inbound message.
 *
 *  Precedence: the worker's own per-message verdict
 *  (`message.aiTags.actionability`) is the source of truth and WINS — it
 *  already folds in the guardrail (a real-business kind is always
 *  "attention", even from a noisy sender). Absent a worker verdict (older
 *  rows, the cold backlog, or before the worker has re-triaged a freshly
 *  taught contact), a learned noise pattern for the message's kind shows the
 *  message as noise. This is what makes a just-taught pattern visible
 *  immediately + survive reload (the pattern persists on the contact),
 *  without the FE ever owning the verdict the worker owns.
 *
 *  Returns undefined = "no verdict to show" (render nothing). */
export function effectiveActionability(
  workerActionability: MessageActionability | undefined | null,
  contact: ContactLike,
  kind: string | undefined | null,
): MessageActionability | undefined {
  if (workerActionability) return workerActionability;
  if (isLearnedNoise(contact, kind)) return "noise";
  return undefined;
}
