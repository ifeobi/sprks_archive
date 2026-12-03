/* usableAiSummary — filters the worker's rolling-summary field down to text
   that is actually a summary. The summarizer occasionally returns a REFUSAL
   ("Unable to generate summary…", "I don't have enough conversation
   content…", "No sufficient conversation history provided…") and that string
   was stored verbatim, so the inbox list row and the summary cards rendered
   the model's excuse as if it were the conversation's gist (2026-07-02
   audit — three distinct refusal shapes visible in the live list).

   Render-side guard only: the stored field is untouched (the worker refresh
   overwrites it once real messages exist), callers just fall through to
   their next-best line (email subject → last message preview). The pattern
   list is deliberately narrow — match the model talking about its OWN
   inability to summarize, never a real message that happens to contain
   "summary". Worker-side prompt hardening is tracked separately (Ife lane). */

const REFUSAL_PATTERNS: RegExp[] = [
  /^unable to generate .{0,20}summary/i,
  /^i (don'?t|do not) have enough/i,
  /^(there is )?no sufficient conversation/i,
  /^not enough (conversation|message|context)/i,
  /^i (cannot|can'?t) (create|generate|provide) (a |an )?(accurate |meaningful )?summary/i,
  /^(the )?(transcript|conversation) (shows|contains) only/i,
  /^insufficient (conversation|context|information) (history |content )?(provided|available)/i,
  /^please provide (the )?(actual )?conversation/i,
];

export function usableAiSummary(summary: string | undefined | null): string | undefined {
  const s = (summary ?? "").trim();
  if (!s) return undefined;
  if (REFUSAL_PATTERNS.some((re) => re.test(s))) return undefined;
  return s;
}
