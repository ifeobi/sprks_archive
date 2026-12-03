/**
 * Derive the text to send / load from an AI draft message, in priority order:
 *   1. a structured proposal draft (`proposalPayload.draft`, when present),
 *   2. else the first quoted segment in the body (`"…"`),
 *   3. else the first paragraph of the body.
 *
 * Pure and input-shape-tolerant: it needs only `body` plus an opaque
 * `proposalPayload` (the conversation panel passes a full `Message`; the
 * copilot rail passes a narrowed draft-card shape). This is the single source
 * of truth for "what does Approve / Edit actually put in the composer", so the
 * rail's preview and the panel's send can never drift apart.
 */
export function extractDraftBody(message: {
  body: string;
  proposalPayload?: unknown;
}): string {
  const payload = message.proposalPayload;
  const structuredDraft =
    payload &&
    typeof payload === "object" &&
    "draft" in payload &&
    typeof (payload as { draft?: unknown }).draft === "string"
      ? (payload as { draft: string }).draft
      : null;
  const quoted = message.body.match(/"([^"]+)"/);
  return structuredDraft ?? (quoted ? quoted[1] : message.body.split("\n\n")[0]);
}
