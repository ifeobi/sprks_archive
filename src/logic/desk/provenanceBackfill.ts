/* ═══ provenanceBackfill — "this inquiry likely started here" ═══
   Per brief inbox-ai-deal-memory §9.3 (later slices) + CONTRACT INV-9/10,
   FORB-3, PERS-5/6, EDGE-8, AC-11.

   Old inquiries carry NO birth data (provenance stamps only started
   with slice 1) — and the honest-UI lock forbids inventing it. This
   module PROPOSES the most likely birth message for a contact-matched
   inquiry with no provenance, confidence-labeled, and the OPERATOR
   confirms or rejects:

   - Confirm → Deal.sourceMessageIds = [messageId] (NEVER
     createdFromMessageId — that field means "created from this flow",
     and back-fill isn't that; INV-10 / EDGE-8), with an undo.
   - "Not this" → a durable dismissal under the proposal's stable key.
   - No candidate scores above the floor → NO proposal (silence, not a
     guess).

   Scoring is deliberately transparent (time proximity + word overlap)
   so the reason line can say exactly why in plain words.

   Pure: no React, no store, no I/O. */

import { significantStems } from "@/logic/desk/outstandingAsks";

export interface BirthBackfillProposal {
  /** Stable action key — dismissals/confirms persist under it. */
  key: string;
  inquiryId: string;
  inquiryTitle?: string;
  messageId: string;
  /** First ~90 chars of the proposed birth message, for the card. */
  messagePreview: string;
  confidence: "likely" | "possible";
  /** Honest plain-words derivation, e.g. "same day · 3 matching words". */
  reason: string;
}

interface BackfillDeal {
  id: string;
  title?: string;
  createdAt?: string;
  createdFromMessageId?: string;
  sourceMessageIds?: string[];
}

interface BackfillMessage {
  id: string;
  direction?: string;
  visibility?: string;
  createdAt?: string;
  body?: string;
  aiExtract?: unknown;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** A birth message precedes creation; allow a small clock-skew grace. */
const AFTER_GRACE_MS = 5 * 60_000;
/** Candidates further than this from creation are never proposed. */
const MAX_GAP_MS = 3 * DAY_MS;

/* Guarded extract text — asks + spotted spec words feed the overlap. */
function extractText(aiExtract: unknown): string {
  if (!aiExtract || typeof aiExtract !== "object") return "";
  const e = aiExtract as { asks?: unknown; stones?: unknown };
  const parts: string[] = [];
  if (Array.isArray(e.asks))
    for (const a of e.asks) if (typeof a === "string") parts.push(a);
  if (Array.isArray(e.stones))
    for (const s of e.stones) {
      if (!s || typeof s !== "object") continue;
      const st = s as { shape?: unknown; carat?: unknown; color?: unknown; clarity?: unknown };
      for (const v of [st.shape, st.color, st.clarity])
        if (typeof v === "string") parts.push(v);
      if (typeof st.carat === "number" || typeof st.carat === "string")
        parts.push(String(st.carat));
    }
  return parts.join(" ");
}

/**
 * Propose birth messages for contact-matched inquiries with NO
 * provenance (neither createdFromMessageId nor sourceMessageIds).
 * Returns at most one proposal per inquiry, best-first; the caller
 * typically renders only the top one (calm rail).
 *
 * `actedKeys` (dismissed/confirmed) filters durably-handled proposals.
 */
export function deriveBirthBackfills(input: {
  deals: readonly BackfillDeal[];
  messages: readonly BackfillMessage[];
  actedKeys?: ReadonlySet<string>;
}): BirthBackfillProposal[] {
  const { deals, messages, actedKeys } = input;
  const out: Array<BirthBackfillProposal & { score: number }> = [];

  const candidates = messages.filter(
    (m) =>
      m.direction === "in" &&
      m.visibility === "client" &&
      typeof m.createdAt === "string" &&
      m.createdAt.length > 0,
  );
  if (candidates.length === 0) return [];

  /* Stems are per-MESSAGE facts — computed once here, not deals×messages
     times inside the loop (full email bodies; review perf finding). */
  const stemsByMessage = new Map<string, Set<string>>();
  const msgStemsOf = (m: BackfillMessage): Set<string> => {
    let s = stemsByMessage.get(m.id);
    if (!s) {
      s = significantStems(`${m.body ?? ""} ${extractText(m.aiExtract)}`);
      stemsByMessage.set(m.id, s);
    }
    return s;
  };

  for (const deal of deals) {
    if (deal.createdFromMessageId) continue;
    if (Array.isArray(deal.sourceMessageIds) && deal.sourceMessageIds.length > 0)
      continue;
    if (!deal.createdAt) continue;
    /* Legacy inquiry-wide key — early builds recorded "Not this" under
       it; honoring it mutes the whole inquiry as those operators chose. */
    if (actedKeys?.has(`backfill:${deal.id}`)) continue;

    const createdMs = new Date(deal.createdAt).getTime();
    if (!Number.isFinite(createdMs)) continue;
    const titleStems = significantStems(deal.title ?? "");

    let best: {
      m: BackfillMessage;
      score: number;
      gapMs: number;
      overlap: number;
      afterCreation: boolean;
    } | null = null;
    for (const m of candidates) {
      /* "Not this" is per CANDIDATE ("this" = this message): rejecting
         one proposed birth must not silence a better future candidate
         for the same inquiry (review). */
      if (actedKeys?.has(`backfill:${deal.id}:${m.id}`)) continue;
      const msgMs = new Date(m.createdAt as string).getTime();
      if (!Number.isFinite(msgMs)) continue;
      const after = msgMs - createdMs;
      if (after > AFTER_GRACE_MS) continue; // born after creation — impossible
      const gapMs = Math.abs(createdMs - msgMs);
      if (gapMs > MAX_GAP_MS) continue;

      /* Time proximity: same hour 3 · same day 2 · within 3 days 1. */
      const timeScore = gapMs <= HOUR_MS ? 3 : gapMs <= DAY_MS ? 2 : 1;

      /* Substance overlap: inquiry title words found in the message
         body or its extract. */
      let overlap = 0;
      if (titleStems.size > 0) {
        const msgStems = msgStemsOf(m);
        for (const s of titleStems) if (msgStems.has(s)) overlap++;
      }
      const overlapScore = overlap >= 2 ? 2 : overlap === 1 ? 1 : 0;

      const score = timeScore + overlapScore;
      if (!best || score > best.score || (score === best.score && gapMs < best.gapMs))
        best = { m, score, gapMs, overlap, afterCreation: after > 0 };
    }

    if (!best) continue;
    /* Floor: proximity alone (score 3 = same hour) or day-proximity
       with word overlap. Anything weaker stays silent. */
    if (best.score < 3) continue;

    const confidence: "likely" | "possible" =
      best.score >= 4 && best.gapMs <= DAY_MS ? "likely" : "possible";
    const words =
      best.overlap >= 2
        ? ` · ${best.overlap} matching words`
        : best.overlap === 1
          ? " · 1 matching word"
          : "";
    /* Honest timing line: a message inside the clock-skew grace landed
       AFTER creation — saying "before the inquiry" there would be
       false (honest-UI lock; review). */
    const timing = best.afterCreation
      ? "right as the inquiry was created"
      : best.gapMs <= HOUR_MS
        ? "within the hour before the inquiry"
        : best.gapMs <= DAY_MS
          ? "the same day, before the inquiry"
          : "within 3 days before the inquiry";
    const bodyText = (best.m.body ?? "").replace(/\s+/g, " ").trim();

    out.push({
      key: `backfill:${deal.id}:${best.m.id}`,
      inquiryId: deal.id,
      inquiryTitle: deal.title,
      messageId: best.m.id,
      /* A text-less birth message (a photo / cert image) previews as EMPTY —
         the card's quote block is guarded on a non-empty preview and simply
         doesn't render, so we never quote words the client never wrote. A
         descriptive placeholder here (e.g. "a photo or file — no text") would
         defeat that guard and render INSIDE quote marks as if it were the
         client's own message (2026-07-08 screenshot bug; FORB-4). */
      messagePreview: bodyText
        ? bodyText.slice(0, 90) + (bodyText.length > 90 ? "…" : "")
        : "",
      confidence,
      reason: `Message arrived ${timing}${words}.`,
      score: best.score,
    });
  }

  return out
    .sort((a, b) => b.score - a.score)
    .map(({ score: _score, ...p }) => p);
}
