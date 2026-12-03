/* ═══ Suggested owner — learned-routing v1 (FE, no worker needed) ═══
   Brief: src/docs/briefs/ai-assignment-routing.md

   Answers the third inbox question — WHICH teammate should own this
   conversation — by reading WHO HAS BEEN ANSWERING it. Every reply we
   sent already carries authorship clues; this turns them into a
   suggested owner the operator confirms with one tap (suggest-first,
   never silent — locked 2026-06-09).

   Signal ladder (confidence-ranked), per outbound / internal message:
     1. signed   — `signedByUserId` (a number-less teammate's post that
                    rode a shared line; the explicit signed author).
     2. authored — `fromUserId` (the in-app author of the reply).
     3. line     — `sellerLineId` → the roster owner of that WhatsApp
                    line (Ben's number ≈ Ben 99.5%).
     4. signoff  — a name parsed from the reply's sign-off ("Regards,
                    Asma" / "— Laurent"). Soft: raises a suggestion,
                    never outweighs a structured author on its own.

   Pure + dependency-free so it unit-tests past the inbox sign-wall.
   The detected author is, by definition, someone who already handled
   the thread — so an author-based suggestion is inherently eligible
   (you can't have answered a track you can't see); we only require the
   user to be active. */

import type { Message } from "@/data/conversations";
import type { User } from "@/data/users";

export type OwnerSuggestionSignal = "signed" | "authored" | "line" | "signoff";

export type OwnerSuggestion = {
  /** The teammate to suggest as owner. */
  userId: string;
  /** Plain-English why — shown on the chip's hover. */
  reason: string;
  confidence: "high" | "medium" | "low";
  /** Strongest signal behind the pick. */
  signal: OwnerSuggestionSignal;
  /** How many considered replies pointed at this person. */
  votes: number;
  /** How many replies carried any detectable author. */
  considered: number;
};

/* A structured author beats a parsed sign-off. */
const WEIGHT: Record<OwnerSuggestionSignal, number> = {
  signed: 3,
  authored: 3,
  line: 2,
  signoff: 1,
};

/* Only the most recent replies vote, so a long-dead history can't
   outweigh who's handling the thread now. */
const RECENT_WINDOW = 12;

/* Sign-off lead words — the line that introduces a signature. */
const SIGNOFF_LEAD =
  /(?:kind regards|warm regards|best regards|best wishes|regards|sincerely|cheers|thank you|thanks|thx|yours(?: truly| sincerely)?|talk soon|speak soon|all the best|best|br)\b/i;

/* Resolve a teammate's first name (for sign-off matching + reasons). */
function firstNameOf(u: User): string {
  return u.name.split(" ")[0] ?? u.name;
}

/* Parse a signing teammate from the tail of a reply body. Looks only at
   the last few lines (a signature lives at the end) and only accepts a
   name that sits on a sign-off-shaped line — so a greeting ("Hi Asma")
   at the top is never mistaken for the author. */
export function parseSignoffAuthor(
  body: string | undefined,
  users: User[],
): string | null {
  if (!body) return null;
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return null;

  const firstNames = users
    .filter((u) => u.active)
    .map((u) => ({ id: u.id, first: firstNameOf(u) }))
    .filter((x) => x.first.length >= 2);
  if (!firstNames.length) return null;

  const tail = lines.slice(-4);
  for (let i = tail.length - 1; i >= 0; i--) {
    const line = tail[i];
    /* A bare trailing line counts as a sign-off ONLY when it's short
       and name-shaped (≤3 words, ≤40 chars) — otherwise trailing quoted
       text / forwarded headers ending in a name get misread as the
       author. An explicit lead word ("Regards") or a leading dash always
       qualifies regardless of length. */
    const wordCount = line.split(/\s+/).filter(Boolean).length;
    const looksLikeSignoff =
      SIGNOFF_LEAD.test(line) ||
      /^[—–\-]{1,2}\s*\S/.test(line) ||
      (i === tail.length - 1 && wordCount <= 3 && line.length <= 40);
    if (!looksLikeSignoff) continue;

    const cleaned = line
      .replace(/^[—–\-]{1,2}\s*/, "") // leading dash
      .replace(SIGNOFF_LEAD, "")
      .replace(/^[\s,:.;–—-]+/, "")
      .trim();
    if (!cleaned) continue;
    const token = cleaned.split(/[\s,.!]+/)[0];
    if (!token) continue;

    const match = firstNames.find(
      (x) => x.first.toLowerCase() === token.toLowerCase(),
    );
    if (match) return match.id;
  }
  return null;
}

/* Detect the human author of one of OUR messages, strongest signal first. */
function detectAuthor(
  m: Message,
  activeById: Map<string, User>,
  ownerByLine: Map<string, User>,
  users: User[],
): { userId: string; signal: OwnerSuggestionSignal } | null {
  if (m.signedByUserId && activeById.has(m.signedByUserId))
    return { userId: m.signedByUserId, signal: "signed" };
  if (m.fromUserId && activeById.has(m.fromUserId))
    return { userId: m.fromUserId, signal: "authored" };
  if (m.sellerLineId) {
    const owner = ownerByLine.get(m.sellerLineId);
    if (owner) return { userId: owner.id, signal: "line" };
  }
  const signoff = parseSignoffAuthor(m.body, users);
  if (signoff && activeById.has(signoff))
    return { userId: signoff, signal: "signoff" };
  return null;
}

type Tally = { score: number; votes: number; best: OwnerSuggestionSignal };

function toConfidence(top: Tally, considered: number): OwnerSuggestion["confidence"] {
  const share = considered ? top.votes / considered : 0;
  const hard = top.best === "signed" || top.best === "authored";
  /* Only a confirmed author (signed/in-app) can reach "high". A line is
     just number-ownership — someone may post on a line they don't own —
     so it caps at "medium" even on a clean majority. */
  if (hard && share >= 0.6) return "high";
  if (hard || top.best === "line") return "medium";
  return "low";
}

function buildReason(user: User, top: Tally, considered: number): string {
  const first = firstNameOf(user);
  /* Kept deliberately qualitative — votes can mix signals (e.g. one
     in-app author + a sign-off), and "considered" counts only replies
     with a detectable author, so a precise "N of the last M" count
     would overstate the evidence. "recent replies here" is honest. */
  switch (top.best) {
    case "signed":
    case "authored":
      return considered > 1
        ? `${first} has handled recent replies here`
        : `${first} handled a recent reply here`;
    case "line":
      return `Replies here go out on ${first}'s line`;
    case "signoff":
      return `${first} signed a recent reply here`;
  }
}

/**
 * Suggest who should own a conversation, read from who has been
 * answering it. Returns null when no reply carries a detectable author
 * (honest empty → the thread stays "Needs owner"). Callers should only
 * surface this when the conversation is currently unassigned.
 */
export function suggestConversationOwner(
  messages: Message[],
  users: User[],
): OwnerSuggestion | null {
  if (!messages?.length || !users?.length) return null;

  const activeById = new Map<string, User>();
  const ownerByLine = new Map<string, User>();
  for (const u of users) {
    if (!u.active) continue;
    activeById.set(u.id, u);
    if (u.ownSellerLineId) ownerByLine.set(u.ownSellerLineId, u);
  }
  if (!activeById.size) return null;

  /* Our side only — outbound + internal team posts. Inbound is the
     client; it never votes for an owner. Newest window. */
  const ours = messages.filter(
    (m) => m.direction === "out" || m.direction === "internal",
  );
  if (!ours.length) return null;
  const recent = ours.slice(-RECENT_WINDOW);

  const tally = new Map<string, Tally>();
  let considered = 0;
  for (const m of recent) {
    const hit = detectAuthor(m, activeById, ownerByLine, users);
    if (!hit) continue;
    considered++;
    const cur = tally.get(hit.userId) ?? {
      score: 0,
      votes: 0,
      best: hit.signal,
    };
    cur.score += WEIGHT[hit.signal];
    cur.votes += 1;
    if (WEIGHT[hit.signal] > WEIGHT[cur.best]) cur.best = hit.signal;
    tally.set(hit.userId, cur);
  }
  if (!tally.size) return null;

  let topId: string | null = null;
  let top: Tally | null = null;
  for (const [id, t] of tally) {
    if (
      !top ||
      t.score > top.score ||
      (t.score === top.score && t.votes > top.votes)
    ) {
      top = t;
      topId = id;
    }
  }
  if (!topId || !top) return null;
  const user = activeById.get(topId);
  if (!user) return null;

  return {
    userId: topId,
    reason: buildReason(user, top, considered),
    confidence: toConfidence(top, considered),
    signal: top.best,
    votes: top.votes,
    considered,
  };
}
