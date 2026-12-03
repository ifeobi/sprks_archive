/* ═══ outstandingAsks — what the client asked that we haven't answered ═══
   Per brief inbox-ai-deal-memory (later slices) + CONTRACT INV-1..3.

   Derives the OUTSTANDING asks of a conversation: the worker-extracted
   ask sentences (Message.aiExtract.asks) carried by client-visible
   INBOUND messages. An ask stays outstanding until a LATER
   client-visible outbound plausibly covered it — judged by the SAME
   conservative askCoverage the draft ticks use — or until it ages out
   relative to the thread's own latest activity. Replying about
   something ELSE does not wipe the slate: the memory holds each
   question until it was actually answered. (Until 2026-07-07 any reply
   retired every earlier ask; a two-question email answered halfway
   silently forgot the other half.) Whether a covering reply REALLY
   answered it is still the operator's call — coverage is a
   conservative HINT, never a claim.

   aiExtract is worker-written, untrusted JSON: every field access is
   guarded so a malformed shape yields an empty result, never a throw
   (INV-3 / EDGE-1).

   Pure: no React, no store, no I/O. Structural inputs, same pattern as
   resolveAutoDraft.ts. */

/** Minimal structural view of a conversation message. */
export interface AskSourceMessage {
  id: string;
  direction?: string;
  visibility?: string;
  /** Body text — outbound bodies retire the asks they cover. Absent
      body = that outbound can retire nothing (false-open bias). */
  body?: string;
  /** ISO timestamp — drives the thread-relative age-out. Unparseable
      or absent keeps the ask (false-open bias). */
  createdAt?: string;
  /** Worker-written extract blob — untrusted, any shape. */
  aiExtract?: unknown;
}

export type AskTopic = "price" | "shipping" | "availability" | "meeting";

export interface OutstandingAsk {
  /** Stable identity: `<messageId>:<index-in-that-message>`. */
  key: string;
  messageId: string;
  /** The ask sentence VERBATIM (vocabulary lock: shown under "They
      asked" — never abbreviated, never paraphrased). */
  text: string;
  /** Detected topic class, or null when the ask matches none. */
  topic: AskTopic | null;
}

/* Topic detection — the four classes the coverage contract names
   (EDGE-3). Deliberately conservative word lists: a missed topic only
   downgrades coverage to token-overlap; a WRONG topic could mark an
   ask covered by an unrelated draft. */
const TOPIC_SIGNALS: Record<AskTopic, RegExp> = {
  price:
    /\b(price|prices|pricing|cost|costs|how much|quote|quotation|rate|rates|budget|discount|best price)\b/i,
  shipping:
    /\b(ship|ships|shipped|shipping|deliver|delivery|deliveries|send (?:it|this|them|to)|courier|fedex|dhl|ups\b|malca|brinks|ferrari|customs|export|import|tracking)\b/i,
  availability:
    /\b(available|availability|in stock|stock|still have|still got|in hand|on hand|on memo|free to sell)\b/i,
  meeting:
    /\b(meet|meeting|appointment|schedule|call me|a call|visit|zoom|teams|come by|stop by|see you|available (?:on|this|next)?\s*(?:mon|tues?|wednes|thurs?|fri|satur|sun)day|available (?:tomorrow|today|tonight|next week|this week))\b/i,
};

/* Draft-side price signal: a bare currency amount answers a price ask. */
const PRICE_ANSWER_EXTRA = /[$€£]|\b\d[\d,.]*\s*(?:usd|eur|gbp|chf)\b/i;

/** Classify one ask sentence into a topic class (first match wins in a
    fixed order so classification is deterministic). Meeting is tested
    BEFORE availability: "Are you available on Tuesday for a call?" is a
    scheduling question — classing it stock-availability let an "in
    stock" draft tick a meeting ask (review). Price stays first: "how
    much is shipping" is safer classed price (the cost is the crux — a
    courier-name draft must not tick it). */
export function classifyAskTopic(text: string): AskTopic | null {
  const order: AskTopic[] = ["price", "shipping", "meeting", "availability"];
  for (const t of order) if (TOPIC_SIGNALS[t].test(text)) return t;
  return null;
}

/* Guarded read of aiExtract.asks — untrusted JSON (INV-3). */
function safeAsks(aiExtract: unknown): string[] {
  if (!aiExtract || typeof aiExtract !== "object") return [];
  const asks = (aiExtract as { asks?: unknown }).asks;
  if (!Array.isArray(asks)) return [];
  return asks.filter(
    (a): a is string => typeof a === "string" && a.trim().length > 0,
  );
}

function isClientVisible(m: AskSourceMessage): boolean {
  return m.visibility === "client";
}

/** Thread-relative age-out: an ask older than this vs the thread's own
    latest activity retires silently — a revived thread shouldn't dredge
    up last quarter's questions, while a dormant thread keeps its live
    one. */
export const ASK_MAX_AGE_DAYS = 30;
const ASK_MAX_AGE_MS = ASK_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

function parseTime(iso: string | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/**
 * The asks still waiting on an answer: guarded aiExtract.asks of every
 * client-visible INBOUND that no LATER client-visible outbound covered
 * (askCoverage — same conservative test the draft ticks use).
 *
 * - Messages are expected ascending-chronological (as the panel holds
 *   them); "later" is positional, so two rows with equal timestamps
 *   resolve deterministically by array order (EDGE-2).
 * - Duplicate ask sentences (case/space-insensitive) collapse onto the
 *   LATEST message that asked (EDGE-1) — re-asking after we answered
 *   makes the question outstanding again.
 * - Thread-relative age-out (ASK_MAX_AGE_DAYS vs the newest parseable
 *   message timestamp); missing/unparseable timestamps keep the ask.
 * - Result is chronological by asking message.
 */
export function deriveOutstandingAsks(
  messages: readonly AskSourceMessage[],
): OutstandingAsk[] {
  /* Candidate asks (dedup: LATEST asking wins) + covering outbounds. */
  const byNorm = new Map<string, { index: number; ask: OutstandingAsk }>();
  const outbounds: { index: number; body: string }[] = [];
  let newestTime: number | null = null;

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!isClientVisible(m)) continue;
    const t = parseTime(m.createdAt);
    if (t !== null && (newestTime === null || t > newestTime)) newestTime = t;
    if (m.direction === "out") {
      const body = (m.body ?? "").trim();
      if (body) outbounds.push({ index: i, body });
      continue;
    }
    if (m.direction !== "in") continue;
    const asks = safeAsks(m.aiExtract);
    for (let j = 0; j < asks.length; j++) {
      const text = asks[j];
      const norm = text.trim().replace(/\s+/g, " ").toLowerCase();
      byNorm.set(norm, {
        index: i,
        ask: {
          key: `${m.id}:${j}`,
          messageId: m.id,
          text,
          topic: classifyAskTopic(text),
        },
      });
    }
  }

  const candidates = [...byNorm.values()].sort((a, b) => a.index - b.index);
  const out: OutstandingAsk[] = [];
  for (const c of candidates) {
    /* Age-out vs the thread's own clock (never the wall clock — keeps
       the derivation pure and hydration-stable). */
    const askTime = parseTime(messages[c.index]?.createdAt);
    if (
      askTime !== null &&
      newestTime !== null &&
      newestTime - askTime > ASK_MAX_AGE_MS
    )
      continue;
    /* Retired once any LATER sent reply plausibly covered it. */
    let covered = false;
    for (const o of outbounds) {
      if (o.index <= c.index) continue;
      if (askCoverage(o.body, c.ask)) {
        covered = true;
        break;
      }
    }
    if (!covered) out.push(c.ask);
  }
  return out;
}

/* ─── Coverage — conservative covered/open hint (INV-2 / EDGE-3) ───
   "Covered" means: the draft PLAUSIBLY touches this ask. It is a UI
   hint only — rendered as a tick, worded as a hint, and it never
   gates or blocks send. False-open is fine; false-covered is the
   failure mode, so every rule below leans strict. */

/* Stopwords dropped before token overlap — glue words that would
   otherwise create phantom overlap ("do you have the…" ↔ "you can
   have it…"). */
const STOPWORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "am",
  "do", "does", "did", "can", "could", "would", "should", "will",
  "you", "your", "yours", "we", "our", "ours", "i", "my", "me", "mine",
  "it", "its", "this", "that", "these", "those", "there",
  "what", "when", "where", "which", "who", "how", "why",
  "and", "or", "but", "if", "then", "than", "so",
  "for", "of", "to", "in", "on", "at", "by", "with", "from", "about",
  "please", "pls", "kindly", "thanks", "thank",
  "still", "just", "also", "any", "some", "have", "has", "had",
  "us", "let", "know", "get", "got", "one",
]);

/* Crude suffix stemmer — enough to align "shipping"/"ship",
   "prices"/"price", "resized"/"resize" without a dependency. */
function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 3 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("es")) w = w.slice(0, -2);
  else if (w.length > 2 && w.endsWith("s")) w = w.slice(0, -1);
  return w;
}

/** Exported for reuse by the provenance back-fill scorer — one
    tokenizer, one stopword list, no drift. */
export function significantStems(text: string): Set<string> {
  const out = new Set<string>();
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  for (const w of words) {
    if (STOPWORDS.has(w)) continue;
    if (w.length < 3 && !/^\d+$/.test(w)) continue;
    out.add(stem(w));
  }
  return out;
}

/**
 * Conservative per-ask coverage: does the CURRENT draft plausibly
 * address this ask?
 *
 * - Topic-classed asks (price / shipping / availability / meeting):
 *   covered only when the draft carries a signal of the SAME topic
 *   (EDGE-3 — a shipping draft can never cover a price ask).
 * - Unclassed asks: stemmed-token overlap with the draft — at least
 *   two shared significant stems and half the ask's stems (single-stem
 *   asks need their one stem).
 * - Empty draft, or an ask with no significant tokens → open. Open is
 *   the honest default; this function never throws.
 */
export function askCoverage(draftText: string, ask: OutstandingAsk): boolean {
  const draft = draftText.trim();
  if (!draft) return false;

  /* Topic-classed asks need the topic signal in the draft AND at least
     one shared significant stem with the ask — a bare signal word let
     "We STILL HAVE not received your payment" tick "Do you still have
     the 2ct oval?" (review: probe-confirmed false-covered). An ask with
     no significant stems of its own ("Do you still have it?") keeps the
     signal-only rule — there is nothing to anchor on. */
  if (ask.topic) {
    /* A price ask is most often ANSWERED with a bare amount ("$9,400
       net") — accept currency signals on the DRAFT side only. The ASK
       side stays keyword-classified (an availability ask that mentions
       an amount must not re-class as price). */
    const signalHit =
      TOPIC_SIGNALS[ask.topic].test(draft) ||
      (ask.topic === "price" && PRICE_ANSWER_EXTRA.test(draft));
    if (!signalHit) return false;
    const askStems = significantStems(ask.text);
    if (askStems.size === 0) return true;
    const draftStems = significantStems(draft);
    for (const s of askStems) if (draftStems.has(s)) return true;
    return false;
  }

  const askStems = significantStems(ask.text);
  if (askStems.size === 0) return false;
  const draftStems = significantStems(draft);
  let shared = 0;
  for (const s of askStems) if (draftStems.has(s)) shared++;
  const needed = Math.max(
    askStems.size === 1 ? 1 : 2,
    Math.ceil(askStems.size / 2),
  );
  return shared >= needed;
}
