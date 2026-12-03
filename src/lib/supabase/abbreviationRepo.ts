/* Client-side abbreviation helpers.
   ConversationPanel calls requestAbbreviationBackfill on first-open;
   the server route enqueues unabbreviated messages into ai_pending and
   the worker writes the four abbreviation columns.
   Phase 3 of ai-abbreviated-inbox-and-voice-expansion.md. */

/** Trigger lazy abbreviation backfill for a conversation.
 *  Safe to call on every open — the server deduplicates against
 *  already-queued ai_pending rows so no double-billing occurs.
 *  Returns { queued, total } — callers can show a spinner if queued > 0. */
export async function requestAbbreviationBackfill(
  conversationId: string,
): Promise<{ queued: number; total: number }> {
  try {
    const res = await fetch("/api/abbreviation/backfill", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId }),
    });
    if (!res.ok) return { queued: 0, total: 0 };
    return (await res.json()) as { queued: number; total: number };
  } catch {
    return { queued: 0, total: 0 };
  }
}
