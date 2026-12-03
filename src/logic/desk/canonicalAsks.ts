/* ═══ canonicalAsks — one clean ask set: dedupe + meta split ═══
   Per brief inbox-copilot-briefing decisions 4/5 + CONTRACT INV-3,
   EDGE-3.

   The worker's aiExtract.asks mixes three things: the client's real
   questions, near-duplicate paraphrases of the SAME question ("Is the
   stone available?" / "Check if a stone (unspecified) is available"),
   and the worker's OWN uncertainty phrased as questions ("Which stone
   are they referring to?"). Rendering all of it as "They asked" both
   inflates the list and lies about who is asking.

   This module POST-processes deriveOutstandingAsks' output — the
   answered-question memory (outbound coverage + age-out) runs FIRST
   and is untouched (spar 2026-07-08); this pass only splits + merges
   what is still genuinely outstanding:

   - META SPLIT: an ask is WORKER-VOICE only when it reads as the
     extractor questioning the conversation itself — "they" as the
     subject of a conversation-verb ("which stone are they referring
     to?"), an explicit counterparty noun ("the client/sender…"), or
     the ours-vs-theirs routing pair. A client's own they/them/their
     usually points at GOODS ("are they still available?") and STAYS a
     client ask (review P2, 2026-07-08 — the old any-third-person rule
     hid real questions). Conservative by design: when in doubt it
     stays a client ask — a hidden real question is worse than a noisy
     one.
   - DEDUPE: two same-topic client asks whose significant stems overlap
     ≥80% of the smaller set are the same question asked twice; the
     LATER one wins (matches deriveOutstandingAsks' latest-asking-wins
     recency rule), so its key keeps coverage ticks + facts anchored.

   Pure: no React, no store, no I/O. */

import type { OutstandingAsk } from "@/logic/desk/outstandingAsks";
import { significantStems } from "@/logic/desk/outstandingAsks";

export interface CanonicalAsks {
  /** The client's real outstanding questions — deduped, meta removed.
      Same OutstandingAsk shape + keys, so coverage ticks, fact chips
      and proposals keep working unchanged. */
  clientAsks: OutstandingAsk[];
  /** The worker's own uncertainty questions — never rendered under
      "They asked"; the rail's Needs-you slot owns them. */
  metaQuestions: OutstandingAsk[];
}

/* Worker-voice tells — the extractor asking the OPERATOR a question
   ABOUT the conversation, not the client's own words.

   A bare they/them/their test is TOO GREEDY (review P2, 2026-07-08):
   a client's third-person pronouns almost always point at GOODS — "are
   they still available?", "can you send them to Dubai?", "do they come
   with certs?" — and yanking those out of "They asked" hides real
   questions. Goods don't ASK, REFER or MEAN; people do. So "they" only
   counts as worker voice next to a conversation-verb ("which stone are
   they referring to?", "…or are they asking us to source one?").

   The explicit counterparty NOUNS stay a signal on their own ("the
   client", "the sender" — a client never calls themselves that), as
   does the ours-vs-theirs routing pair ("Ours or theirs to source?").
   "us"/"we" alone is NOT a signal (a client's "can you ship to us" is
   first-person-plural client voice). When in doubt the ask stays a
   client ask — a hidden real question is worse than a noisy one
   (brief §10).

   Verb-list notes from the live corpus (4,896 asks, re-checked
   2026-07-09): active "they want/need X" is the extractor asking about
   the CLIENT's intent ("Confirm if they want pricing…") — worker
   voice. The PASSIVE "are they needed / when are they needed" is a
   client asking about GOODS — deliberately NOT matched (no -ed form). */
const CLIENT_NOUN_RE =
  /\bthe\s+(?:client|customer|sender|contact|buyer|counterpart(?:y)?)\b/i;
const THEY_CONVERSATION_VERB_RE =
  /\bthey\b[^.?!]*\b(?:ask(?:ing|ed|s)?|refer(?:ring|red|s)?|mean(?:ing|t|s)?|inquir(?:ing|e|es|ed|y)?|request(?:ing|ed|s)?|wants?|needs?|look(?:ing)?\s+for)\b/i;
const OURS_THEIRS_RE =
  /\b(?:ours|theirs)\s*(?:,\s*)?or\s+(?:ours|theirs)\b|\b(?:our|their)\s+\w+\s*(?:,\s*)?or\s+(?:ours|theirs)\b/i;

/** True when the ask reads as the worker's own question ABOUT the
    conversation rather than the client's words to us. */
export function isMetaQuestion(text: string): boolean {
  return (
    CLIENT_NOUN_RE.test(text) ||
    THEY_CONVERSATION_VERB_RE.test(text) ||
    OURS_THEIRS_RE.test(text)
  );
}

/* Merge threshold: shared stems must cover ≥80% of the SMALLER stem
   set. Both asks already survived outstanding-ness, so a merge only
   collapses presentation — but a wrong merge hides a real question,
   hence the same-topic guard + the high bar. */
function sameQuestion(a: OutstandingAsk, b: OutstandingAsk): boolean {
  if (a.topic !== b.topic) return false;
  const sa = significantStems(a.text);
  const sb = significantStems(b.text);
  if (sa.size === 0 || sb.size === 0) return false;
  const [small, large] = sa.size <= sb.size ? [sa, sb] : [sb, sa];
  let shared = 0;
  for (const s of small) if (large.has(s)) shared++;
  /* One shared generic stem is too weak to call two asks the SAME question:
     "is it available?" about two different stones both reduce to {available},
     so 80%-of-1 = 1 would merge them and silently drop one real, unanswered
     question. When the smaller stem set is a single stem, require the asks to
     be textually identical (a genuine repeat) instead — erring toward NOT
     merging keeps a distinct question visible rather than hidden. */
  if (small.size < 2) {
    /* Trailing punctuation ignored — "Available?" re-asked as
       "Available??" or "Available." is the same literal repeat (swarm
       review, 2026-07-09); interior wording differences still block. */
    const norm = (t: string) =>
      t.trim().replace(/[?!.…\s]+$/g, "").replace(/\s+/g, " ").toLowerCase();
    return norm(a.text) === norm(b.text);
  }
  return shared >= Math.ceil(small.size * 0.8);
}

/**
 * Split + dedupe an already-outstanding ask list.
 *
 * Input order is chronological by asking message (deriveOutstandingAsks'
 * contract); dedupe keeps the LATER duplicate so recency + its key win.
 * Output preserves chronological order within each lane.
 */
export function canonicalizeAsks(
  asks: readonly OutstandingAsk[],
): CanonicalAsks {
  const clientAsks: OutstandingAsk[] = [];
  const metaQuestions: OutstandingAsk[] = [];

  for (const ask of asks) {
    if (isMetaQuestion(ask.text)) {
      metaQuestions.push(ask);
      continue;
    }
    /* The LATER duplicate survives AND sits at its own chronological
       position. Replacing in the earlier slot (the first cut of this)
       broke the order contract — the briefing reads the LAST element
       as the live question, so a re-asked old question would land in
       slot 0 and the wrong ask led the card (review P2, 2026-07-08). */
    const dupIdx = clientAsks.findIndex((kept) => sameQuestion(kept, ask));
    if (dupIdx >= 0) clientAsks.splice(dupIdx, 1);
    clientAsks.push(ask);
  }

  return { clientAsks, metaQuestions };
}

/* The reserved key namespace for Needs-you answers/skips inside the
   per-conversation aiProposalActions map. ONE home for the prefix —
   the briefing's readers and the rail's tally must agree on it or a
   rename silently breaks persistence/counting (swarm review,
   2026-07-09). */
export const NEEDSYOU_PREFIX = "needsyou:";

/** True when an actions-map key belongs to the Needs-you namespace. */
export function isNeedsYouActionKey(key: string): boolean {
  return key.startsWith(NEEDSYOU_PREFIX);
}

/* djb2 → base36 — stable content key for a Needs-you question, so the
   operator's answer/skip persists under the same key across renders and
   reloads (same recipe as resolveAutoDraft's textKey; duplicated on
   purpose: that one is module-private and the two must be free to
   diverge). */
export function needsYouKey(text: string): string {
  const norm = text.trim().replace(/\s+/g, " ").toLowerCase();
  let h = 5381;
  for (let i = 0; i < norm.length; i++)
    h = ((h << 5) + h + norm.charCodeAt(i)) | 0;
  return `${NEEDSYOU_PREFIX}${(h >>> 0).toString(36)}`;
}
