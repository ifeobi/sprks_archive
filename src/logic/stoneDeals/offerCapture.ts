/* ═══ The shared AI offer-capture contract ═══

   ONE gate set for the two AI writers that put prices into offer_ledger:
     · sprks-ui  src/app/api/stone-deals/extract-offers/route.ts  (backfill pass)
     · sprks-worker src/jobs/offerAnalystDrain.ts                 (live drain)

   This module is PURE — no Supabase, no Next, no fetch — so both writers can
   run the identical decisions and the worker can carry a byte-faithful port
   (sprks-worker/src/ai/offerCapture.ts). Anything that needs the database
   (the fingerprint pre-check, the failure ledger) stays in the writers.

   The gates, in the order a writer must run them:
     0. ANCHOR    — a thread with no stone of its own joins the CONTACT's
                    single active negotiation (§7), or the desk is asked which
                    one. Nothing is copied between threads.
     1. GROUND    — the amount must literally appear in the cited message and
                    the quote must be a real substring of it.
     2. ATTRIBUTE — the cert must be the model's own (matched) or the sole
                    stone of a conversation that actually sighted it near the
                    quoted message. A cert the model named that we never saw is
                    a DROP, never a fallback.
     3. RESOLVE   — direction / entity / currency / carat-sanity, each from
                    evidence, each with a named reason when it can't be had.
   Every gate that drops or downgrades an event returns a REASON string; the
   writer records it in trade_capture_log so a silent drop becomes visible.

   Nothing here writes to the official book: AI captures are is_blue=false
   staging rows until a human confirms them. */

/** Where in the pipeline a capture decision was made — the trade_capture_log
    `stage` column. `anchor` and `eligibility` both fire once per CONVERSATION,
    before a single token is spent, so a thread nobody ever read is countable. */
export type CaptureStage =
  | "anchor"
  | "eligibility"
  | "ground"
  | "attribute"
  | "resolve"
  | "dedupe"
  | "write";

/** Named gate outcomes — the trade_capture_log `reason` column. One token per
    real cause so a query can count exactly which gate is eating events. */
export const CAPTURE_REASON = {
  // ground
  noSourceMessage: "no_source_message",
  noQuote: "no_quote",
  amountNotInMessage: "amount_not_in_message",
  /** The number is in the message, but written as a discount off a list
      ("-48" off Rapaport) or as the far end of a range ("280-320/ct") —
      neither of which is money. */
  amountIsADiscount: "amount_is_a_discount",
  /** The quoted line prices WORK — casting, setting, a finished ring — not a
      stone, so it may not land on a stone's certificate. */
  serviceNotAStone: "service_not_a_stone",
  quoteNotInMessage: "quote_not_in_message",
  // attribute
  certMismatch: "cert_mismatch",
  certAbsentNotSole: "cert_absent_not_sole",
  certAbsentNoSightingWindow: "cert_absent_no_sighting_window",
  legacySightingNoTime: "legacy_sighting_no_time",
  // resolve
  entityUnderivable: "entity_underivable",
  currencyDefaulted: "currency_defaulted",
  caratMismatch: "carat_mismatch",
  caratConflictText: "carat_conflict_text",
  invalidConfidence: "invalid_confidence",
  machineReadEvidence: "machine_read_evidence",
  wordNumberAmbiguous: "word_number_ambiguous",
  // eligibility
  eligible: "eligible",
  notPriceable: "not_priceable",
  certlessAwaitingIdentity: "certless_awaiting_identity",
  /* certless identity — a stone nobody certified, named by its own spec. */
  /** A spec fingerprint became this thread's stone. */
  certlessIdentityMinted: "certless_identity_minted",
  /** Priced, certless, and the words carry no spec worth an identity: a bare
      weight is not a stone ("7 ct" is thousands of stones). Countable, so the
      gap between "certless" and "unidentifiable" stays visible. */
  certlessSpecUnusable: "certless_spec_unusable",
  /** The anchor's stone and the thread's own words describe DIFFERENT stones —
      a contradicted weight, cut or colour. The lend is refused: joining the
      wrong stone is worse than joining none, and the description takes it. */
  anchorSpecConflict: "anchor_spec_conflict",
  /** The message describes SEVERAL stones and nothing says which one the price
      is for. Composing one spec out of fields scattered across them would mint
      a stone that never existed. */
  certlessSpecAmbiguous: "certless_spec_ambiguous",
  /** Two described identities of one contact sit in the same weight band — a
      likely SPLIT of one stone ("7 ct" one day, "7.01 ct" the next). Suggested
      for review, never merged on its own. */
  certlessIdentityCluster: "certless_identity_cluster",
  /** A read the trade lane depends on failed because the column is not there
      yet — the migration has not been applied. Loud, never an empty result
      dressed up as "nothing found". */
  schemaColumnMissing: "schema_column_missing",
  /** A certificate arrived for a stone that has been living as a spec. The
      merge is PROPOSED, never performed: a person confirms it. */
  certlessMergeProposed: "certless_merge_proposed",
  /** A person confirmed the merge; the spec identity is now an alias of the
      cert's, and its ledger rows and answers moved with it. */
  certlessMergeConfirmed: "certless_merge_confirmed",
  /* anchor — a thread with no stone of its own joining the contact's
     negotiation. One reason per verdict so the population is countable:
       select reason, count(*) from trade_capture_log
       where stage = 'anchor' group by 1; */
  /** Exactly one compatible active negotiation: the thread joined it. */
  anchoredViaContact: "anchored_via_contact",
  /** A human said which stone this thread is about. Beats the window. */
  anchoredByOperator: "anchored_by_operator",
  /** Several compatible negotiations. Never guessed — the operator picks. */
  anchorAmbiguous: "anchor_ambiguous",
  /** Nothing to join: no negotiation in this book, or none of them live. */
  noAnchor: "no_anchor",
  /** This row's stone was named by the anchor, not by the thread's own
      sighting — a weaker claim, so the row waits for a human. */
  anchoredEvidence: "anchored_evidence",
  /** The thread NAMED a cert the message itself does not contain, so it may
      not settle anything: a hallucinated digit is exactly how the 7.02 and
      7.01 twins would be split. */
  anchorCertUngrounded: "anchor_cert_ungrounded",
  /** A stone this contact is negotiating that NO human has vouched for. It
      cannot anchor a thread (an AI row must not license more AI rows on
      itself), and it is counted so the near-miss is visible. */
  anchorCandidateUnvouched: "anchor_candidate_unvouched",
  /** The contact has more offers or sightings than the anchor read carries, so
      a negotiation it could have joined may never have been shown. Not the
      same fact as "no negotiation", and a silent cap files it as one. */
  anchorCandidatesTruncated: "anchor_candidates_truncated",
  /** A thread that HELD an anchor no longer does. The read window rolls, so a
      negotiation can fall out of view — that is a different event from a
      thread that never had one, and it must not read as a fresh no_anchor. */
  anchorLapsed: "anchor_lapsed",
  // dedupe
  alreadyCaptured: "already_captured",
  confirmedTwin: "confirmed_twin",
  voidedTwin: "voided_twin",
  // write
  captured: "captured",
  insertFailed: "insert_failed",
  // outcome events — the answer to a price already on the books
  outcomeNeedsReview: "outcome_needs_review",
  outcomeCaptured: "outcome_captured",
  outcomeAlreadyRecorded: "outcome_already_recorded",
  outcomeInsertFailed: "outcome_insert_failed",
  /** A human threw this answer away. Voiding is a soft delete, so the row is
      invisible to both the live pre-check and the partial unique index — the
      same hole that used to resurrect a voided PRICE on every drain. */
  voidedOutcomeTwin: "voided_outcome_twin",
  /** Candidate offers were dropped for belonging to another book or entity. */
  outcomeCrossEntity: "outcome_cross_entity",
  /** This contact has more prior offers than the candidate read carries, so
      the ladder may not have seen the offer this answer is about. */
  outcomeCandidatesTruncated: "outcome_candidates_truncated",
  /** A ledger row with no usable cert can never be matched to an answer. */
  outcomeCertlessOffer: "outcome_certless_offer",
} as const;

export type CaptureReason = (typeof CAPTURE_REASON)[keyof typeof CAPTURE_REASON];

/** How far from a cited message a sighting of the sole cert still counts as
    evidence that THIS conversation was about THAT stone. */
export const CERT_SIGHTING_WINDOW_DAYS = 7;

/** A quoted carat this far off the stone's known carat is a different stone —
    or a misread. Either way a human looks before it reaches the book. */
export const CARAT_TOLERANCE_CT = 0.05;

/* ─────────────────────────── cert identity ─────────────────────────── */

/** Cert comparison key — "does the cert the model named mean this stone".
    Mirrors the app's cert identity (normalizeCertNumber, src/logic/intake/
    cert-parse.ts): a leading lab name is stripped, so a model answering
    "GIA 7906-71925" still matches the sighting stored as "790671925".
    offerCapture.test.ts asserts that equality, and the worker carries the same
    function, so the three can't drift. */
export function normalizeCertKey(raw?: string | null): string {
  if (!raw) return "";
  return String(raw)
    .trim()
    .toUpperCase()
    .replace(/^(GIA|IGI|HRD|GCAL)[-\s:#]*/i, "")
    .replace(/[^0-9A-Z]/g, "");
}

/* ───────────────────────── 1. grounding gate ───────────────────────── */

/** Every reading of a number that literally appears in the text, with
    grouping separators resolved ("$6,800" -> 6800). The grounding gate tests
    the model's amounts against this set, so nothing invented lands in the
    financial ledger.

    A "run" of digits can legitimately cover SEVERAL amounts — "165, 160",
    "6800 5950" — because whitespace and commas are also grouping characters.
    The old single-token reading glued those into 165160 / 68005950 and BOTH
    real prices then failed grounding, silently dropping the whole event. So a
    run is read twice: once per whitespace-separated segment, and once as a
    single space-grouped number when the run has textbook grouping
    ("1 234 567", "6 800,50"). Both readings are literal digit sequences of the
    message — the gate stays a containment test, it never invents a number. */
export function moneyTokensIn(text: string): Set<number> {
  const out = new Set<number>();
  for (const run of text.match(/\d[\d.,\s'’ ]*\d|\d/g) ?? []) {
    /* A textbook-grouped run is ONE number, so it contributes ONLY its full
       value. Reading its pieces as well used to put 1, 234 and 567 into the
       set for "1 234 567", and a model claiming a price of 1 then "grounded"
       against a fragment of a completely different figure. */
    if (isSpaceGrouped(run)) {
      addNumberReadings(run.replace(/[\s '’]/g, ""), out);
      continue;
    }
    for (const seg of run.split(/[\s ]+/).filter(Boolean)) addNumberReadings(seg, out);
  }
  return out;
}

/** Textbook space/apostrophe grouping: 1-3 leading digits then 3-digit groups,
    with at most a 1-2 digit decimal tail ("1 234 567", "6 800,50", "1'250"). */
function isSpaceGrouped(run: string): boolean {
  return /^\d{1,3}(?:[\s '’]\d{3})+(?:[.,]\d{1,2})?$/.test(run);
}

/** Every EXACT value a segment can legitimately be read as, under both the
    US ("6,800.50") and European ("6.800,50") separator conventions.

    Exact is the whole point. The set used to hold rounded integers and the
    gate asked `tokens.has(Math.round(v))`, so a model returning 6800.4 for a
    message that says "6,800" passed the gate and then stored 6800.4 — an
    invented number, to the cent, in a financial ledger. */
function addNumberReadings(segment: string, out: Set<number>): void {
  const cleaned = segment.replace(/['’]/g, "");
  if (!/\d/.test(cleaned)) return;
  const add = (n: number) => {
    if (Number.isFinite(n)) out.add(n);
  };
  // Plain integer — "350", "6800".
  if (/^\d+$/.test(cleaned)) {
    add(parseInt(cleaned, 10));
    return;
  }
  // Grouped integer — "6,800", "6.800", "1'250". Exactly-3-digit groups only.
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
    add(parseInt(cleaned.replace(/[.,]/g, ""), 10));
    return;
  }
  // Grouped WITH a decimal tail — "6,800.50" / "6.800,50". The LAST separator
  // is the decimal point; every earlier one is grouping.
  const mixed = cleaned.match(/^(\d{1,3}(?:[.,]\d{3})+)([.,])(\d{1,2})$/);
  if (mixed) {
    add(parseFloat(`${mixed[1]!.replace(/[.,]/g, "")}.${mixed[3]!}`));
    return;
  }
  // Simple decimal — "8.05", "1250.75", "350,5".
  const dec = cleaned.match(/^(\d+)[.,](\d{1,2})$/);
  if (dec) {
    add(parseFloat(`${dec[1]!}.${dec[2]!}`));
    return;
  }
  // Anything else keeps its digits-only reading rather than vanishing.
  const digits = cleaned.replace(/[^\d]/g, "");
  if (digits) add(parseInt(digits, 10));
}

/** How close a model's figure must be to a number the message literally
    contains. Half a cent — enough to absorb float representation, far too
    tight to let a different price through. */
export const GROUNDING_EPSILON = 0.005;

/** The amount to store, or null when the model's number is not a real positive
    figure the message literally contains. Each amount is judged on its OWN: a
    grounded per-carat price does NOT license storing a total the model computed
    but nobody wrote. Matching is EXACT — a near miss is a different number. */
export function groundedAmount(value: unknown, tokens: Set<number>): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  for (const token of tokens) {
    if (Math.abs(token - value) <= GROUNDING_EPSILON) return value;
  }
  return null;
}

/** Currency, as it is actually written beside a number. */
const CURRENCY_TOKEN_SRC = "[$€£]|usd|eur|gbp";
const CURRENCY_TOKEN_RE = new RegExp(`^(?:${CURRENCY_TOKEN_SRC})$`, "i");

/** THE TRADE'S OTHER WAY OF SAYING "THIS IS MONEY". Half this desk's prices
    carry no symbol at all — the unit does the work: "4200/ct", "160 per carat",
    "150 p/c". Those suffixes are exactly as much proof of a price as a dollar
    sign is, and without them an ordinary quote
    ("7.02ct D VVS1 GIA 2205425504 - 4200/ct") reads as a Rapaport discount.
    `pc` is bounded so a count of stones ("10 pcs") is never read as a price. */
const PRICE_UNIT_SRC =
  "\\/\\s*cts?\\b|\\/\\s*carats?\\b|per\\s*carats?\\b|p\\s*\\/\\s*c\\b|pc\\b";

/** A number written with a LEADING MINUS and nothing beside it that makes it
    money.

    This trade quotes half its business as a discount off the Rapaport list —
    "Sold 1.36ct - 48", "Cost me -50", "Put it on Rapnet -28" — and those are
    PERCENTAGES OFF A LIST, not dollars. Grounding cannot tell them apart on
    its own: the digits really are in the message, so "-48" grounded happily
    and landed on the board as forty-eight dollars a carat. It also catches the
    upper bound of a stated range ("280-320/ct"), which is not a price either.

    A real price is never written with a minus in front of it, and a discount is
    never written with a CURRENCY or a PRICE UNIT against it — so that pair of
    conditions is the whole test. Found by the phase-E blind re-derivation,
    which read the same messages with no ledger in front of it and called them
    Rapaport percentages immediately. */
export function looksLikeDiscount(quote: string | null | undefined, value: number): boolean {
  const text = (quote ?? "").trim();
  if (!text || !Number.isFinite(value)) return false;
  /* The digits as they could appear: 48, 48.5, 48,5 — anchored so 148 never
     matches a search for 48. */
  const digits = String(value).replace(".", "[.,]");
  /* The digits must start immediately after the minus, so "-148" never answers
     a search for 48, and a trailing decimal only disqualifies when a digit
     follows it (so a sentence's full stop does not hide a discount).

     `lead` is the character a RANGE writes and a price does not: a digit hard
     against the minus ("280-320/ct"). It is captured rather than refused
     outright because the unit suffix below has to be read differently on each
     side of that distinction. */
  const re = new RegExp(
    `(?<lead>\\d)?[-\u2010-\u2015]\\s*${digits}(?![\\d])(?![.,]\\d)\\s*%?\\s*(?<unit>${CURRENCY_TOKEN_SRC}|${PRICE_UNIT_SRC})?`,
    "i",
  );
  const m = re.exec(text);
  if (!m) return false;
  const escape = m.groups?.unit ?? "";
  /* A minus in front AND nothing behind it that makes the number money.
     "2,6g- 455\u20ac" keeps its euro. */
  if (!escape) return true;
  /* A per-carat UNIT prices the number \u2014 unless the number is the far end of a
     TIGHT range, where the unit prices the range and not this figure: nobody
     offered 320 in "280-320/ct". A currency symbol keeps its old unconditional
     force, so nothing that used to read as money stops doing so.

     HONEST CEILING: a range written with spaces round its dash ("280 - 320/ct")
     now reads as a price. That form is rare next to the tight one, and the
     alternative \u2014 refusing every "- 4200/ct" in the book \u2014 is the failure this
     escape exists to end. A row that slips through is still grounded, still
     needs its stone, and still waits for a human. */
  if (m.groups?.lead && !CURRENCY_TOKEN_RE.test(escape)) return true;
  return false;
}

/** groundedAmount as a plain yes/no. */
export function amountGrounded(value: unknown, tokens: Set<number>): boolean {
  return groundedAmount(value, tokens) !== null;
}

/** The quote must be a real substring of the message (whitespace-normalized). */
export function quoteGrounded(body: string, quote: string | undefined | null): boolean {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const q = norm(quote ?? "");
  return q.length > 0 && norm(body).includes(q);
}

/** Does this cert LITERALLY appear in the text the model was reading?

    The kernel's oldest doctrine is that a cert the model named but we never
    saw is a DROP, never a fallback — it is what mis-filed "8.05 CT 350$/ct"
    onto a 7.02ct stone. A cert allowed to settle a cross-thread ambiguity has
    to clear the same bar, or a single hallucinated digit picks between the
    7.02 and the 7.01: two stones of one contact, one certified and one not.

    Compared under the app's own cert identity (normalizeCertKey), so a message
    writing "GIA 7906-71925" grounds the stored "790671925". Short keys are
    refused outright — a four-digit "cert" would match half the numbers in a
    price list.

    HONEST CEILING: this is containment over the separator-stripped text, so
    two adjacent unrelated numbers could in principle concatenate into a match.
    That is the same trade-off moneyTokensIn makes, and it is the strict
    direction here: the alternative was accepting a cert with no textual
    support at all. */
export const MIN_GROUNDABLE_CERT_CHARS = 6;

export function certAppearsIn(text: string | null | undefined, cert: string): boolean {
  const key = normalizeCertKey(cert);
  if (key.length < MIN_GROUNDABLE_CERT_CHARS) return false;
  return normalizeCertKey(text).includes(key);
}

/* ───────────────────────── 2. attribution gate ─────────────────────── */

/** One place a stone was seen in this conversation (a stone_sightings row). */
export type CertSighting = {
  cert: string;
  /** When the sighted MESSAGE was sent. NULL = unknown, never "now". */
  at: string | null;
  /** The indexed carat, whatever tier produced it — see `source`. */
  carat: number | null;
  /** stone_sightings.source: 'vision' | 'manual' | 'text' | 'filename'.
      Only the first two are measured; the others are scraped out of message
      text and disagree constantly on a messy thread. */
  source?: string | null;
};

/** WHICH EVIDENCE NAMED THE STONE. Recorded on every capture, because the
    four paths are not equally strong and only the log can say so afterwards:

      · matched       — the thread named a cert THIS conversation sighted.
      · sole_sighting — the thread named none and this conversation has
                        exactly one stone, sighted near the message.
      · anchor_named  — the thread named a cert this conversation never
                        sighted, and it is the stone of the contact's own
                        active negotiation in another thread.
      · anchor_sole   — the thread named nothing and sighted nothing, and the
                        contact has exactly ONE active negotiation to join.

    The two anchor paths cross a conversation boundary, so a row resting on
    either always waits for a human (see captureNeedsConfirm). */
export type CertVia = "matched" | "sole_sighting" | "anchor_named" | "anchor_sole";

export type CertResolution = {
  cert: string | null;
  /** Null whenever no stone was named. */
  via: CertVia | null;
  reason:
    | typeof CAPTURE_REASON.certMismatch
    | typeof CAPTURE_REASON.certAbsentNotSole
    | typeof CAPTURE_REASON.certAbsentNoSightingWindow
    | typeof CAPTURE_REASON.legacySightingNoTime
    | typeof CAPTURE_REASON.certlessAwaitingIdentity
    | typeof CAPTURE_REASON.anchorAmbiguous
    | typeof CAPTURE_REASON.anchorCertUngrounded
    | null;
};

/** The stone of a negotiation the joining thread may reach, gated on the SAME
    ±CERT_SIGHTING_WINDOW_DAYS proximity rule as a local sole-cert fallback —
    measured against the REAL sightings, in whichever conversation actually saw
    the stone. Nothing is copied: the sightings are read where they are.

    A miss here is NOT "no sighting" and NOT a mismatch. The stone exists, the
    contact is live on it, and what is missing is this THREAD's own stone
    identity — which is precisely the certless-identity backlog, so it is
    reported as `certless_awaiting_identity` with the anchor in the log and
    stays countable and replayable for the piece that unlocks it. */
function anchoredCert(
  negotiation: ContactNegotiation,
  messageSentAt: string,
): CertResolution {
  /* A CERTLESS negotiation has no cert to lend and no sightings to date — it
     was never seen, it was described. There is nothing wrong here, so it is
     not a legacy-row miss: the identity gate (§5b) joins it by its registry
     key. */
  if (!normalizeCertKey(negotiation.cert)) {
    return { cert: null, via: null, reason: CAPTURE_REASON.certlessAwaitingIdentity };
  }
  const timed = negotiation.sightings.filter((s) => Number.isFinite(Date.parse(s.at ?? "")));
  if (!timed.length) {
    return { cert: null, via: null, reason: CAPTURE_REASON.legacySightingNoTime };
  }
  const msgAt = Date.parse(messageSentAt);
  const windowMs = CERT_SIGHTING_WINDOW_DAYS * 24 * 3_600_000;
  const near =
    Number.isFinite(msgAt) &&
    timed.some((s) => Math.abs(Date.parse(s.at ?? "") - msgAt) <= windowMs);
  return near
    ? { cert: negotiation.cert, via: "anchor_sole", reason: null }
    : { cert: null, via: null, reason: CAPTURE_REASON.certlessAwaitingIdentity };
}

/** Which stone this price belongs to.

    The model's own cert wins whenever it matches a stone this conversation
    actually sighted. A cert it named that we never saw is a DROP — not a
    fallback — because the sole-cert fallback is exactly what mis-filed
    "8.05 CT 350$/ct" onto a 7.02ct stone's cert.

    The fallback survives only for its honest case: the model said "no cert"
    AND the conversation has exactly ONE stone AND that stone was sighted
    within ±CERT_SIGHTING_WINDOW_DAYS of the quoted message. No proximity =
    no evidence these are the same subject, so the event is dropped.

    THE ANCHOR (see §7) adds one path and only one: a thread that sighted
    NOTHING may reach the stone of the contact's single active negotiation.
    It never widens the local fallback — a conversation carrying two stones of
    its own is ambiguous on its own terms and the anchor may not break that tie
    — and it never merges the other thread's sightings into this one's. */
export function resolveCert(input: {
  modelCert: string | null | undefined;
  sightings: CertSighting[];
  messageSentAt: string;
  /** The message's own evidence text — body plus transcript plus attachment
      text, exactly what the model read. A cert may only settle a cross-thread
      question when this text actually contains it. */
  messageText?: string | null;
  /** What this conversation joined when it has no stone of its own (§7).
      Lends the NEGOTIATION's stone; never its sighting rows. */
  anchor?: ThreadAnchor | null;
}): CertResolution {
  const anchor = input.anchor ?? null;
  const wanted = normalizeCertKey(input.modelCert);
  if (wanted) {
    const hit = input.sightings.find((s) => normalizeCertKey(s.cert) === wanted);
    if (hit) return { cert: hit.cert, via: "matched", reason: null };
    /* THE THREAD NAMED A STONE THIS CONVERSATION NEVER SIGHTED. That was
       always a drop and still is — unless the contact is actively negotiating
       exactly that stone somewhere else AND the message itself contains the
       number. Then two independent sources agree: the thread's own words, and
       the contact's own open deal.

       The grounding half is not optional. `matched` rests on a SIGHTING — a
       stone somebody indexed in this conversation; there is no sighting here,
       so the only evidence left is the text, and a cert that is not in the
       text is a cert the model invented. Letting an invented one through would
       hand it the power to split the 7.02 from the 7.01 on a wrong digit,
       which is the entire failure this kernel exists to refuse. */
    const named = (anchor?.compatible ?? []).find(
      (n) => normalizeCertKey(n.cert) === wanted,
    );
    if (named) {
      if (certAppearsIn(input.messageText, named.cert)) {
        return { cert: named.cert, via: "anchor_named", reason: null };
      }
      /* Ungrounded. It settles nothing — a tie stays a tie, and a thread
         carrying stones of its OWN is still a mismatch (the model named
         something none of them are, which is the original doctrine).

         The one fall-through: a thread that sighted nothing at all, with a
         single negotiation to join. There is no tie to break there, so the
         invented cert is simply ignored and the sole path below decides on its
         own ±7-day evidence — exactly what would have happened had the model
         named nothing. Ignoring a claim is not acting on it. */
      const sightedAnything = input.sightings.some((x) => normalizeCertKey(x.cert));
      if (anchor?.status === "ambiguous" || sightedAnything || !anchor?.negotiation) {
        return { cert: null, via: null, reason: CAPTURE_REASON.anchorCertUngrounded };
      }
    } else {
      return { cert: null, via: null, reason: CAPTURE_REASON.certMismatch };
    }
  }
  const distinct = new Map<string, CertSighting[]>();
  for (const s of input.sightings) {
    const key = normalizeCertKey(s.cert);
    if (!key) continue;
    const bucket = distinct.get(key);
    if (bucket) bucket.push(s);
    else distinct.set(key, [s]);
  }
  if (distinct.size === 0) {
    /* NO STONE OF ITS OWN — the joining case. One live negotiation is a stone
       to reach; several is a tie the thread said nothing to break, and
       guessing between them is the whole failure this piece exists to refuse. */
    if (anchor?.negotiation) return anchoredCert(anchor.negotiation, input.messageSentAt);
    if (anchor?.status === "ambiguous") {
      return { cert: null, via: null, reason: CAPTURE_REASON.anchorAmbiguous };
    }
    return { cert: null, via: null, reason: CAPTURE_REASON.certAbsentNotSole };
  }
  if (distinct.size !== 1) {
    return { cert: null, via: null, reason: CAPTURE_REASON.certAbsentNotSole };
  }
  const only = Array.from(distinct.values())[0]!;
  const msgAt = Date.parse(input.messageSentAt);
  const windowMs = CERT_SIGHTING_WINDOW_DAYS * 24 * 3_600_000;
  /* A sighting whose time we could NOT resolve is unknown — never "now". The
     indexer's own write time used to stand in here, so a stone first seen
     months ago but indexed last night looked freshly sighted, and the
     proximity gate waved through the exact misattribution it exists to stop.
     No resolvable time = FAIL CLOSED, with its own reason so the ledger shows
     how much is being lost to legacy rows rather than to real distance. */
  const timed = only.filter((s) => Number.isFinite(Date.parse(s.at ?? "")));
  if (!timed.length) return { cert: null, via: null, reason: CAPTURE_REASON.legacySightingNoTime };
  const near =
    Number.isFinite(msgAt) &&
    timed.some((s) => Math.abs(Date.parse(s.at ?? "") - msgAt) <= windowMs);
  return near
    ? { cert: only[0]!.cert, via: "sole_sighting", reason: null }
    : { cert: null, via: null, reason: CAPTURE_REASON.certAbsentNoSightingWindow };
}

/** Stable per-event discriminator for trade_capture_log.event_key.

    ONE message can carry SEVERAL price events (two certs quoted in the same
    line, an offer and a counter in one paragraph), and each is its own
    decision. Keyed only by message/writer/stage/reason, the second one
    silently collapsed onto the first and the ledger under-reported. This is
    built from the model's OWN claim, so a re-drain of the same message
    reproduces the same string — a re-reported drop stays one row, while two
    genuinely different events stay two. */
export function captureEventKey(input: {
  cert?: string | null;
  priceTotal?: number | null;
  pricePerCt?: number | null;
  kind?: string | null;
  /** Who ORIGINATED the price. Two events identical except for the
      counterparty side are two deals, not one, so it belongs in the key. */
  offeredBy?: string | null;
  /** The SPEC identity, when the stone has no certificate. Two certless stones
      priced in one message used to key alike ("nocert") and the second decision
      collapsed onto the first — the same under-reporting the per-event key
      exists to stop, moved one level down. */
  specFingerprint?: string | null;
}): string {
  const cert =
    normalizeCertKey(input.cert) ||
    ((input.specFingerprint ?? "").trim() ? `spec:${(input.specFingerprint ?? "").trim()}` : "") ||
    "nocert";
  const total = input.priceTotal == null ? "" : String(input.priceTotal);
  const perCt = input.pricePerCt == null ? "" : String(input.pricePerCt);
  const kind = (input.kind ?? "").trim().toLowerCase() || "none";
  const by = (input.offeredBy ?? "").trim().toLowerCase() || "none";
  return `${cert}|${total}|${perCt}|${kind}|${by}`;
}

/* ───────────────────────── 3. resolution gates ─────────────────────── */

/** Offer direction from OUR books' POV: 'in' = a counterparty priced the stone
    TO us (inbound market intel, we'd be buying), 'out' = WE priced it to them
    (a real outbound deal, we'd be selling). */
export function resolveDirection(
  kind: string | undefined,
  offeredBy: string | undefined,
  msgDirection: string,
): "in" | "out" | null {
  // offered_in / offered_out — the side is explicit in the kind itself.
  if (kind === "offered_in") return "in";
  if (kind === "offered_out") return "out";
  // accepted / rejected are speech acts ABOUT a PRIOR offer, so their direction
  // is who ORIGINATED that offer (offeredBy) — NEVER the cited message's own
  // direction. When the accepting party restates the price ("yes, $6,800
  // works"), the grounding gate cites THAT message, whose direction is the
  // ACCEPTER's side — the exact opposite of the true deal side.
  if (kind === "accepted" || kind === "rejected") {
    if (offeredBy === "them") return "in";
    if (offeredBy === "us") return "out";
    return msgDirection === "in" || msgDirection === "out" ? msgDirection : null;
  }
  // counter — itself a FRESH offer by the message sender, priced in that same
  // message, so the cited message's direction IS the counter's own side.
  return msgDirection === "in" || msgDirection === "out" ? msgDirection : null;
}

/** The three legal books an offer can belong to. */
export type BookEntity = "br" | "oj" | "gd";

/** Any conversation/brand entity id → the book it belongs to. Mirrors
    ENTITY_META.acctEntity (src/ui/tokens.ts): BR books at BR, GD at GD, and
    every OJ brand or storefront (aa/aj/hd/au/rg/ad/vh/ojs/aas/ojd) at OJ.
    An id we don't know is NULL — never guessed onto a book. */
export function rollUpEntity(raw?: string | null): BookEntity | null {
  const e = (raw ?? "").trim().toLowerCase();
  if (e === "br" || e === "oj" || e === "gd") return e;
  if (["aa", "aj", "hd", "au", "rg", "ad", "vh", "ojs", "aas", "ojd"].includes(e)) return "oj";
  return null;
}

/** Brand segment of a conversation brand_key (`<channel>:<brand>:<handle>`).
    Legacy two-segment thread keys carry no brand → null. */
export function brandFromBrandKey(brandKey?: string | null): string | null {
  const parts = (brandKey ?? "").split(":");
  return parts.length >= 3 && parts[1] ? parts[1] : null;
}

/** Which book this offer lands in: the conversation's own entity first, then
    the brand of the line the conversation arrived on. NULL only when neither
    is derivable — and the writer logs that, so a book-less row is visible
    rather than silently unattributed. */
export function resolveEntity(input: {
  convEntity?: string | null;
  brandKey?: string | null;
}): { entity: BookEntity | null; source: "conversation" | "brand_key" | null } {
  const fromConv = rollUpEntity(input.convEntity);
  if (fromConv) return { entity: fromConv, source: "conversation" };
  const fromBrand = rollUpEntity(brandFromBrandKey(input.brandKey));
  if (fromBrand) return { entity: fromBrand, source: "brand_key" };
  return { entity: null, source: null };
}

/** Currencies an AI capture may store. */
export const CAPTURE_CURRENCIES = ["USD", "EUR", "GBP"] as const;
export type CaptureCurrency = (typeof CAPTURE_CURRENCIES)[number];

/** House currency per book — BR trades in USD, OJ and GD in EUR. */
export const ENTITY_DEFAULT_CURRENCY: Record<BookEntity, CaptureCurrency> = {
  br: "USD",
  oj: "EUR",
  gd: "EUR",
};

/** Currency by evidence, strongest first: exactly one symbol/code in the
    message body → the model's pick when it is one we accept → the book's house
    currency. A blind "USD" is the last resort and is reported as such
    (source "fallback") so the writer can log it — an unattributed EUR offer
    stored as USD is a wrong number on the board, not a cosmetic default. */
export function resolveCurrency(input: {
  /** The GROUNDED QUOTE — the price line itself, never the whole message.
      Scanning the full body let an unrelated "$99" in a signature or a
      shipping footer outrank both the model's EUR and the book's own
      currency, silently storing a euro offer as dollars. */
  quote: string;
  modelPick?: string | null;
  entity: BookEntity | null;
}): { currency: CaptureCurrency; source: "quote" | "model" | "entity" | "fallback" } {
  const found: CaptureCurrency[] = [];
  if (/€|\bEUR\b/i.test(input.quote)) found.push("EUR");
  if (/£|\bGBP\b/i.test(input.quote)) found.push("GBP");
  if (/\$|\bUSD\b/i.test(input.quote)) found.push("USD");
  if (found.length === 1) return { currency: found[0]!, source: "quote" };
  const pick = (input.modelPick ?? "").toUpperCase();
  if ((CAPTURE_CURRENCIES as readonly string[]).includes(pick)) {
    return { currency: pick as CaptureCurrency, source: "model" };
  }
  if (input.entity) return { currency: ENTITY_DEFAULT_CURRENCY[input.entity], source: "entity" };
  return { currency: "USD", source: "fallback" };
}

/** The carat stated inside a quoted price line ("8.05 CT 350$/ct" -> 8.05).
    Only a number directly attached to a carat unit counts — "350$/ct" and
    "165/ct" name a per-carat PRICE, not a weight, and must not be read here. */
export function caratInQuote(quote: string | undefined | null): number | null {
  /* The `\]?` matches the spoken-number annotation: "eight point oh five
     [8.05] ct" puts a closing bracket between the digits and the unit, and
     without it the 8.05-priced-onto-a-7.02-stone guard was blind to every
     weight that was SAID rather than typed. */
  const m = (quote ?? "").match(/(\d+(?:[.,]\d{1,3})?)\]?\s*(?:cts?|carats?)\b/i);
  if (!m) return null;
  const n = parseFloat(m[1]!.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The stone's known carat from the sighting index. Only a single agreed value
    counts: sightings that disagree mean we don't actually know the weight, and
    guarding against a guess would flag good captures. */
/** Carat tiers that were MEASURED rather than read out of message prose. */
const MEASURED_CARAT_SOURCES = ["vision", "manual", "dmdx", "ocr"];

/** True for a sighting whose carat came from a measurement, not from text. */
export function isMeasuredCaratSource(source?: string | null): boolean {
  return MEASURED_CARAT_SOURCES.includes((source ?? "").trim().toLowerCase());
}

export type CaratEvidence = {
  carat: number | null;
  /** Set when TEXT-tier mentions disagree. The guard is blind for this stone,
      and that has to be visible — a messy thread quoting three weights is
      exactly where a mis-attributed price hides, and "no known carat" looked
      identical to "no carat indexed". */
  reason: typeof CAPTURE_REASON.caratConflictText | null;
};

/** The stone's known carat, by evidence tier.

    Measured sightings (vision/DMDX/manual) win outright: a text mention that
    disagrees with the scan is the text being wrong. Text-tier weights are used
    only when they are unanimous — and when they are NOT, the disagreement is
    reported rather than silently collapsing to "unknown". */
export function knownCaratFor(cert: string, sightings: CertSighting[]): CaratEvidence {
  const key = normalizeCertKey(cert);
  const measured = new Set<number>();
  const scraped = new Set<number>();
  for (const s of sightings) {
    if (normalizeCertKey(s.cert) !== key) continue;
    if (typeof s.carat !== "number" || !Number.isFinite(s.carat) || s.carat <= 0) continue;
    const rounded = Math.round(s.carat * 100) / 100;
    (isMeasuredCaratSource(s.source) ? measured : scraped).add(rounded);
  }
  if (measured.size === 1) return { carat: Array.from(measured)[0]!, reason: null };
  if (measured.size > 1) return { carat: null, reason: null };
  if (scraped.size === 1) return { carat: Array.from(scraped)[0]!, reason: null };
  if (scraped.size > 1) return { carat: null, reason: CAPTURE_REASON.caratConflictText };
  return { carat: null, reason: null };
}

/** True when a quoted weight contradicts the stone's known weight by more than
    the tolerance — the "8.05 CT" priced onto a 7.02ct cert case. Not a drop:
    the row still lands, flagged needs_confirm, with the reason logged. */
export function caratConflict(quoteCarat: number | null, knownCarat: number | null): boolean {
  if (quoteCarat == null || knownCarat == null) return false;
  return Math.abs(quoteCarat - knownCarat) > CARAT_TOLERANCE_CT;
}

/** Above this the confirm queue may RANK a capture as high-confidence. It
    does NOT clear needs_confirm — nothing AI-side does (captureNeedsConfirm,
    amended lock 2026-07-25). Mirrors offerLedgerRepo.AI_CONFIRM_THRESHOLD
    (a browser-only module). */
export const AI_CONFIRM_THRESHOLD = 0.75;

/** The model's confidence, or null when it did not give us a real one.

    `Number("high")` is NaN, so a model answering "high" (or omitting the
    field) used to read as any-number-you-like downstream. The stored value
    ranks the confirm queue and feeds review, so it must be honest: anything
    that is not a finite number in [0,1] reads as UNKNOWN and stores NULL. */
export function parseConfidence(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return raw >= 0 && raw <= 1 ? raw : null;
}

/** offer_ledger.channel accepts the AI-captured MEDIUMS only; provenance
    travels on seller_id/origin, not here. */
export function captureChannel(messageChannel: string | null | undefined): string {
  return messageChannel === "whatsapp" || messageChannel === "email" ? messageChannel : "chat";
}


/* ───────────────────── 4. the evidence stream ──────────────────────── */

/** Where one piece of a message's readable text came from.

    Capture used to read `messages.body` and nothing else, so the trade's most
    common way of naming a price — a voice note — was simply not read: the
    transcript sits on the attachment (and its flat mirror
    `messages.attachment_text`) and no writer ever looked. The same blindness
    hid every price printed on a photographed stock list or dealer card.

    There is deliberately no "caption" member. A WhatsApp image / video /
    document caption is folded INTO the body at parse time (the worker's
    channels/whatsapp/parser.ts extractBody reads imageMessage.caption et al),
    so a caption arrives as body text and has no separate source to read. */
export type EvidenceModality = "body" | "transcript" | "translation" | "ocr";

/** Stable report order, so the same event logs the same modality list twice. */
const MODALITY_ORDER: readonly EvidenceModality[] = ["body", "transcript", "translation", "ocr"];

/** Modalities a MACHINE produced by reading, hearing or rewriting someone's
    words — everything except text a human actually typed into the thread.

    Speech recognition mishears digits ("sixty" and "seventy" differ by one
    phoneme, and the spoken shorthand this trade uses gives it no separator to
    get right), translation can renumber outright, and OCR of a photographed
    stock list misreads a column just as easily — "2.05 F VVS2 GIA 5950/ct" off
    a phone snapshot is a guess about pixels, not something anyone said to us.
    An amount resting on any of these waits for a human, whatever confidence
    the model claimed.

    This is about AMOUNTS only. Cert IDENTITY still comes from the sighting
    index (resolveCert), which is unaffected: OCR is trusted to say WHICH stone
    is being discussed, never trusted on its own for what it costs. */
export const MACHINE_READ_MODALITIES: readonly EvidenceModality[] = [
  "transcript",
  "translation",
  "ocr",
];

export function isMachineRead(modality: EvidenceModality): boolean {
  return MACHINE_READ_MODALITIES.includes(modality);
}

/** One tagged piece of a message's readable text. */
export type EvidenceSegment = { modality: EvidenceModality; text: string };

/** What the media readers leave on messages.attachments[].ai — voice ASR
    (transcribed), call recordings, and cert/document vision (visioned). */
export type EvidenceAttachment = {
  ai?: {
    extractedText?: string | null;
    /** The ASR's own source-language transcript, before any translate pass. */
    originalText?: string | null;
    transcribed?: boolean | null;
    visioned?: boolean | null;
  } | null;
} | null;

/** Which modality an attachment's extracted text is.

    A transcript that was ALSO translated reports as "translation": it carries
    both risks, and the more alarming of two honest labels is the right one.

    An attachment that claims NEITHER flag is called a transcript, not OCR.
    Both are machine-read so nothing about staging changes, but "we do not know
    how this text was produced" should read as the least trustworthy tier, not
    the most — the old default quietly labelled unknown readers as scans. */
export function attachmentModality(att: EvidenceAttachment): EvidenceModality {
  const ai = att?.ai ?? null;
  if (!ai) return "transcript";
  const original = (ai.originalText ?? "").trim();
  const extracted = (ai.extractedText ?? "").trim();
  if (original && original !== extracted) return "translation";
  if (ai.transcribed === true) return "transcript";
  return ai.visioned === true ? "ocr" : "transcript";
}

/* ── spoken numbers ── */

/** 0-19, the values a single word can name outright. */
const WORD_UNITS: Record<string, number> = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19,
};
const WORD_TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
};
const WORD_SCALES: Record<string, number> = { hundred: 100, thousand: 1_000, million: 1_000_000 };

/** Words that may sit INSIDE a spoken number without being one. */
const WORD_GLUE = ["and", "point"];

const NUMBER_WORDS = [
  ...Object.keys(WORD_UNITS),
  ...Object.keys(WORD_TENS),
  ...Object.keys(WORD_SCALES),
];

/** A maximal run of number words, joined by spaces or hyphens. Longest
    alternatives first so "seventeen" is never matched as "seven". */
const WORD_RUN_RE = (() => {
  const alt = [...NUMBER_WORDS, ...WORD_GLUE].sort((a, b) => b.length - a.length).join("|");
  return new RegExp(`\\b(?:${alt})(?:[\\s-]+(?:${alt}))*\\b`, "gi");
})();

function isNumeral(word: string): boolean {
  return word in WORD_UNITS || word in WORD_TENS || word in WORD_SCALES;
}

/** A cursor into the words of one run. */
type WordCursor = { at: number };

/** "sixty five" -> 65, "seventeen" -> 17, "nine" -> 9. Consumes only what it
    can legitimately read; never sums two units. */
function takeTensUnit(words: readonly string[], cur: WordCursor): number | null {
  const head = words[cur.at];
  if (head === undefined) return null;
  const tens = WORD_TENS[head];
  if (tens !== undefined) {
    cur.at++;
    const next = words[cur.at];
    const unit = next === undefined ? undefined : WORD_UNITS[next];
    if (unit !== undefined && unit >= 1 && unit <= 9) {
      cur.at++;
      return tens + unit;
    }
    return tens;
  }
  const unit = WORD_UNITS[head];
  if (unit === undefined) return null;
  cur.at++;
  return unit;
}

/** A group below the next scale word: "eight hundred", "sixty five hundred",
    "one hundred and sixty", "twenty three". */
function takeGroup(words: readonly string[], cur: WordCursor): number | null {
  const head = takeTensUnit(words, cur);
  if (head === null) return null;
  if (words[cur.at] !== "hundred") return head;
  cur.at++;
  let value = head * 100;
  if (words[cur.at] === "and") cur.at++;
  const tail = takeTensUnit(words, cur);
  if (tail !== null) value += tail;
  return value;
}

/** The number a run spells under ordinary English grammar, or null when the
    words are not a grammatical number at all.

    STRICT is the entire point. The previous reading accumulated whatever
    number words it saw, so "six seven" became 13, "seven eight zero six"
    became 21, "two three carat stones" became 5 and "ten ten" became 20 — four
    invented figures written straight into the text the grounding gate then
    trusted. A sequence that is not a number spells NOTHING. */
function parseGrammatical(words: readonly string[]): number | null {
  const cur: WordCursor = { at: 0 };
  let total = 0;
  let group = takeGroup(words, cur);
  if (group === null) return null;
  if (words[cur.at] === "million") {
    cur.at++;
    total += group * WORD_SCALES.million!;
    group = takeGroup(words, cur) ?? 0;
  }
  if (words[cur.at] === "thousand") {
    cur.at++;
    total += group * WORD_SCALES.thousand!;
    group = takeGroup(words, cur) ?? 0;
  }
  total += group;
  // Anything left over means the run was never one number.
  return cur.at === words.length ? total : null;
}

/** The trade's spoken shorthand, and ONLY it: a leading single digit acting as
    the hundreds place before a tens word — "one sixty" 160, "one sixty five"
    165, "two forty" 240. Not grammatical English, which is exactly why it is
    unambiguous: nobody says "one sixty" meaning 61.

    Deliberately refuses anything longer or with a scale word in it. "one sixty
    five thousand" means 165,000 on a trading floor and 66,000 to a grammar
    parser; a number that reads two ways is reported as ambiguous and written
    down as neither. */
function parseTradeShorthand(words: readonly string[]): number | null {
  if (words.length !== 2 && words.length !== 3) return null;
  const lead = WORD_UNITS[words[0]!];
  const tens = WORD_TENS[words[1]!];
  if (lead === undefined || lead < 1 || lead > 9 || tens === undefined) return null;
  if (words.length === 2) return lead * 100 + tens;
  const last = WORD_UNITS[words[2]!];
  return last !== undefined && last >= 1 && last <= 9 ? lead * 100 + tens + last : null;
}

/** The digits after "point" — "oh one" -> "01". Single digits only, so
    "point five hundred" spells nothing rather than something invented. */
function parseDecimalWords(words: readonly string[]): string | null {
  let out = "";
  for (const w of words) {
    const d = WORD_UNITS[w];
    if (d === undefined || d > 9) return null;
    out += String(d);
  }
  return out || null;
}

/** What a matched word run means: a number, nothing, or a genuine ambiguity.

    A run must carry at least TWO numerals to be read at all — a lone "one" or
    "ten" is ordinary prose, and annotating it would put a groundable 1 into
    every message that says "one stone". */
function readWordRun(run: string): { value: number | null; ambiguous: boolean } {
  const words = run.toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (words.filter(isNumeral).length < 2) return { value: null, ambiguous: false };
  const point = words.indexOf("point");
  const wholeWords = (point === -1 ? words : words.slice(0, point)).filter((w) => w !== "and");
  const whole = parseGrammatical(wholeWords) ?? parseTradeShorthand(wholeWords);
  if (whole == null) return { value: null, ambiguous: true };
  if (point === -1) return { value: whole, ambiguous: false };
  const frac = parseDecimalWords(words.slice(point + 1));
  if (frac == null) return { value: null, ambiguous: true };
  const v = Number(`${whole}.${frac}`);
  return Number.isFinite(v) ? { value: v, ambiguous: false } : { value: null, ambiguous: true };
}

export type SpokenNumbers = {
  /** The text with every unambiguous spoken number annotated. */
  text: string;
  /** Runs that read two ways and were therefore written down as NEITHER. */
  ambiguous: string[];
};

/** Write the digits an unambiguous spoken number spells ALONGSIDE the words.

    "one sixty per carat" -> "one sixty [160] per carat". Annotating rather
    than replacing is the point: the ledger stores the model's verbatim quote,
    and rewriting a counterparty's words would put a number in their mouth that
    they never said in that form. The digits ride next to the words so the
    model and the grounding gate can both see them while the original wording
    survives into the quote a human reviews.

    A run that reads two ways gets NO digits and is reported instead — see
    parseTradeShorthand for the "one sixty five thousand" case. */
export function readSpokenNumbers(text: string): SpokenNumbers {
  if (!text) return { text, ambiguous: [] };
  const ambiguous: string[] = [];
  WORD_RUN_RE.lastIndex = 0;
  const out = text.replace(WORD_RUN_RE, (run, offset: number, whole: string) => {
    // Already annotated (a second pass over the same text) — leave it alone.
    if (whole.slice(offset + run.length).startsWith(" [")) return run;
    const read = readWordRun(run);
    if (read.ambiguous && !ambiguous.includes(run)) ambiguous.push(run);
    return read.value == null ? run : `${run} [${read.value}]`;
  });
  return { text: out, ambiguous };
}

/** readSpokenNumbers, for callers that only want the text. */
export function normalizeWordNumbers(text: string): string {
  return readSpokenNumbers(text).text;
}

/* ── the combined, modality-tagged read ── */

/** How much of ONE message's text may reach the prompt.

    Long messages are read WHOLE — that was the point of lifting the old
    500-character cut. But a single deep-OCR'd attachment can run to tens of
    thousands of characters, and one of those would otherwise evict an entire
    thread from the prompt budget. This ceiling is far above any real message
    or voice note and only ever bites a machine-generated wall of text. */
export const EVIDENCE_CHARS_PER_MESSAGE = 20_000;

/** Cut one message's evidence down to the per-message ceiling, keeping the
    START (where a price line normally is) and saying so in the text. */
export function clipEvidence(text: string): { text: string; clipped: boolean } {
  if (text.length <= EVIDENCE_CHARS_PER_MESSAGE) return { text, clipped: false };
  return { text: `${text.slice(0, EVIDENCE_CHARS_PER_MESSAGE)} …[clipped]`, clipped: true };
}

export type MessageEvidenceInput = {
  body?: string | null;
  /** messages.attachments — each reader's own output, which is the only place
      that can say whether a text was HEARD or SEEN. */
  attachments?: ReadonlyArray<EvidenceAttachment> | null;
  /** messages.attachment_text — the flat mirror of the same texts. Read only
      when the attachments array is missing: it cannot say which reader
      produced what, so all of it counts as a transcript (fail safe — the worst
      case is a row that waits for a human it did not have to). */
  attachmentText?: string | null;
  /** Spoken text a channel left somewhere other than an attachment (a voice
      channel's own voicemail transcript). Machine-heard, like any ASR. */
  spokenText?: string | null;
};

export type MessageEvidence = {
  segments: EvidenceSegment[];
  /** The ONE text a model reads for this message: every segment, tagged. */
  text: string;
  /** Grounding tokens from EVERY segment, spoken numbers included. */
  tokens: Set<number>;
  modalities: EvidenceModality[];
  /** Spoken runs that read two ways — written down as no number at all. */
  ambiguousNumbers: string[];
};

/** How each segment announces itself inside the combined text. Body carries
    no tag — it is the message as typed. */
const MODALITY_TAG: Record<EvidenceModality, string> = {
  body: "",
  transcript: "[voice transcript] ",
  translation: "[translated voice transcript] ",
  ocr: "[attachment text] ",
};

/** Everything readable about ONE message, as one modality-tagged text.

    Both the model and the grounding gate work from this, so a price that only
    exists in a voice note is capturable and still has to be literally present
    to be stored. Spoken numbers are annotated per segment, so the tokens and
    the text the model quotes from can never disagree. */
export function buildMessageEvidence(input: MessageEvidenceInput): MessageEvidence {
  const segments: EvidenceSegment[] = [];
  const ambiguousNumbers: string[] = [];
  const push = (modality: EvidenceModality, raw: string | null | undefined) => {
    const flat = (raw ?? "").replace(/\s+/g, " ").trim();
    if (!flat) return;
    const spoken = readSpokenNumbers(clipEvidence(flat).text);
    for (const a of spoken.ambiguous) if (!ambiguousNumbers.includes(a)) ambiguousNumbers.push(a);
    if (spoken.text) segments.push({ modality, text: spoken.text });
  };
  push("body", input.body);
  const atts = Array.isArray(input.attachments) ? input.attachments : null;
  if (atts) {
    for (const att of atts) push(attachmentModality(att), att?.ai?.extractedText);
  } else {
    push("transcript", input.attachmentText);
  }
  push("transcript", input.spokenText);
  const text = segments.map((s) => `${MODALITY_TAG[s.modality]}${s.text}`).join("\n");
  const tokens = new Set<number>();
  for (const s of segments) for (const t of moneyTokensIn(s.text)) tokens.add(t);
  const present = new Set(segments.map((s) => s.modality));
  return {
    segments,
    text,
    tokens,
    modalities: MODALITY_ORDER.filter((m) => present.has(m)),
    ambiguousNumbers,
  };
}

/** Segments that literally contain this amount. */
export function amountSegments(
  value: unknown,
  segments: readonly EvidenceSegment[],
): EvidenceSegment[] {
  return segments.filter((s) => groundedAmount(value, moneyTokensIn(s.text)) != null);
}

/** Segments that literally contain this quote.

    WITHIN one segment, always. Checking the joined text let a quote span the
    boundary — "final price" from the body plus "6800 per carat" from a voice
    note grounded as one frankenstring that nobody ever said or wrote, and the
    currency symbol of one segment then priced another segment's number. A
    quote that is not inside a single segment is not a quote. */
export function quoteSegments(
  quote: string | null | undefined,
  segments: readonly EvidenceSegment[],
): EvidenceSegment[] {
  return segments.filter((s) => quoteGrounded(s.text, quote));
}

/** Does this quote live inside one real segment of the message? */
export function quoteGroundedInSegment(
  quote: string | null | undefined,
  segments: readonly EvidenceSegment[],
): boolean {
  return quoteSegments(quote, segments).length > 0;
}

/** Which segments a set of segments reports as, in stable order. */
function modalitiesOf(segments: readonly EvidenceSegment[]): EvidenceModality[] {
  const present = new Set(segments.map((s) => s.modality));
  return MODALITY_ORDER.filter((m) => present.has(m));
}

/** Where a captured event's evidence actually came from.

    The claim has LEGS: the quote, and each amount that will be stored. A leg
    is machine-read unless a human-typed segment is the only thing supporting
    it — so a price found in the body AND in a transcript counts as
    machine-read, because nothing here can tell which one the model was
    actually reading. That strictness is not pedantry: a body saying "sending
    160 photos" next to a voice note saying "one sixty per carat" produced a
    quote of "160" that looked typed and settled an unreviewed spoken price.
    A leg nothing supports is machine-read too — absence is not a typed source.

    `machineRead` is true when ANY leg is machine-read, which is what forces
    needs_confirm. Nothing is dropped: the price is probably real, and staging
    it is what honest looks like. */
export function evidenceProvenance(input: {
  segments: readonly EvidenceSegment[];
  /** The amounts that will be STORED. Nulls are not evidence. */
  amounts: ReadonlyArray<number | null>;
  quote: string | null | undefined;
}): { modalities: EvidenceModality[]; machineRead: boolean } {
  const legs: EvidenceSegment[][] = [quoteSegments(input.quote, input.segments)];
  for (const amount of input.amounts) {
    if (amount == null) continue;
    legs.push(amountSegments(amount, input.segments));
  }
  const supporting = new Set<EvidenceSegment>();
  for (const leg of legs) for (const s of leg) supporting.add(s);
  const machineRead = legs.some(
    (leg) => leg.length === 0 || leg.some((s) => isMachineRead(s.modality)),
  );
  return { modalities: modalitiesOf(Array.from(supporting)), machineRead };
}

/** Must this capture wait for a human before it counts as settled?

    ALWAYS. Since the amended dual-book lock (2026-07-25,
    .claude/sprks/locked-decisions.md) AI rows land in the official book
    (is_blue=true), which leaves needs_confirm as THE staging signal — surfaces
    treat !needsConfirm as the trusted, human-vouched set, and a human confirm
    is the only thing that may clear it. A confidence number cannot: however
    sure the model is, an AI capture is still an AI capture, and presenting one
    as settled is exactly what the lock forbids.

    Confidence, provenance (typed vs machine-read), carat conflicts, anchoring
    and spec identities all still ride the row and the capture log — the
    confirm queue ranks by them. They just no longer clear the flag.

    One expression, shared by both writers, because it is stored on the row AND
    described in the capture log and the two drifted apart once already. */
export function captureNeedsConfirm(): true {
  return true;
}

/* ────────────────────────── 5. eligibility ─────────────────────────── */

/** May capture scan a conversation that has NO cert sighting at all?

    ON. It was off for one honest reason — every event had to resolve to a
    certificate, so scanning such a thread spent a model call to drop
    everything it found — and §5b removes that reason: a priced thread with no
    certificate now resolves to a SPEC identity instead, a real registry stone
    with its own key, its own card and its own history.

    While it was off, every priced certless thread was skipped with a
    capture-log row (CAPTURE_REASON.certlessAwaitingIdentity) rather than
    silently ignored, so the backlog is a query, not an archaeology project:

      select distinct conversation_id from trade_capture_log
      where reason = 'certless_awaiting_identity';

    That set is what the writers re-scan first now that identity can mint. */
export const CERTLESS_CAPTURE_ENABLED = true;

/** A currency beside a number, or a per-carat rate.

    The optional `\]` is not decoration: readSpokenNumbers writes a spoken
    number's digits in brackets next to the words, so "one sixty per carat"
    reads "one sixty [160] per carat" and the closing bracket lands between the
    digits and the unit. Without it every price that was SAID rather than typed
    failed this test — precisely the half this reads for. */
const PRICE_SHAPE_RE =
  /[$€£]\s?\d|\b(?:usd|eur|gbp)\s?\d|\d\]?\s?(?:usd|eur|gbp)\b|\d\]?\s?[$€£]|\d\]?\s*(?:\/|per\s+)\s*(?:ct|cts|carats?)\b/i;

/** Unmistakable stone evidence: a weight, a lab, or the word itself. */
const STONE_STRONG_RE =
  /\d\]?\s*(?:ct|cts|carats?)\b|\b(?:gia|igi|hrd|gcal|diamond|diamant)\b/i;

/** The vocabulary of WORK — casting, setting, repair, a finished piece. */
const SERVICE_WORD_RE =
  /\b(?:casting|cast|printing|print|setting|sett|polish(?:ing)?|clean(?:ing)?|engraving|stamp|mounting|mount|repair|resiz\w*|work|labou?r|making|bracelet|collier|necklace|chain|pendant|earring|ring|shipping|invoice|salary|freight)\b/i;

/** …and the vocabulary that means a loose STONE is what is being priced. */
const STONE_WORD_RE =
  /\b(?:ct|cts|carats?|stone|stones|diamond|diamant|gem|cert|certificate|gia|igi|hrd|gcal|grs|rap|rapnet|vvs\d?|vs\d|si\d|fancy|vivid|polished|rough|melee)\b/i;

/** IS THIS QUOTE ABOUT WORK RATHER THAN A STONE?

    The single largest residual error the phase-E blind re-derivation found, on
    real rows: "Print casting 1300€", "work ring RAD 18Y … 535.00", "ring cost
    1250€", "1620+565 bracelet =2185€" — every one a genuine number, genuinely
    in its message, filed onto whatever certificate the thread happened to have
    sighted. They ground perfectly and they are not stone offers at all, so no
    amount of grounding could ever have caught them; two independent readers
    with no ledger in front of them called them workshop charges immediately.

    Judged on the QUOTED LINE, never the message: a thread can quote a stone
    and a mounting in consecutive sentences. Work vocabulary with NO stone
    vocabulary beside it is workshop money. "lover then 38000$ for the stone
    with ring" says stone, so it stands; "with the ring all together its 7650€"
    does not, so it is refused and recorded rather than shown as the stone's
    own price. */
export function quoteIsServiceMoney(quote: string | null | undefined): boolean {
  const text = (quote ?? "").trim();
  if (!text) return false;
  if (STONE_WORD_RE.test(text)) return false;
  return SERVICE_WORD_RE.test(text);
}

/** A price stated PER CARAT. Narrower than PRICE_SHAPE_RE on purpose: this is
    the unit alone ("150/ct", "$/CT", "per carat"), with or without a currency,
    and it is a diamond-trade idiom nothing else uses. */
const PER_CARAT_RE = /\d\]?\s*(?:\/|per\s+)\s*(?:ct|cts|carats?)\b|[$€£]\s*\/\s*(?:ct|cts|carats?)\b/i;

/** Cut shapes. On their OWN these are ordinary nouns — "$50 for the cushion
    cover" is not a stone deal — so they only count beside gem context. */
const STONE_SHAPE_RE = /\b(?:radiant|cushion|marquise|briolette|asscher|baguette)\b/i;

/** The vocabulary that makes a shape word a STONE's shape. */
const GEM_CONTEXT_RE =
  /\b(?:ct|cts|carats?|stone|stones|diamond|diamant|cert|certificate|gia|igi|hrd|gcal|colou?r|clarity|vvs\d?|vs\d|si\d|fancy|polished|rough)\b/i;

/** Is anyone pricing a stone in here?

    The scan gate used to be the triage verdict "real_lead", which means a
    BUYER approached us — so the entire supplier side, where a counterparty
    offers us stones, was structurally invisible to capture: roughly half the
    business, filed as industry_outreach and never read. This replaces the
    verdict test for conversations the sighting index has not indexed.

    Both a price and a stone are required, and a bare cut-shape word does not
    count as a stone without gem vocabulary near it. */
export function hasPricedStoneTalk(text: string): boolean {
  if (!text) return false;
  /* Asked FIRST, because the per-carat unit is both halves of the question at
     once: it is a price shape and it is stone evidence. It also carries the
     unit-before-number form the trade actually writes ("$/CT 1,804" off a
     RapNet screen), which the general price shape does not see. */
  if (PER_CARAT_RE.test(text) && /\d/.test(text)) return true;
  if (!PRICE_SHAPE_RE.test(text)) return false;
  if (STONE_STRONG_RE.test(text)) return true;
  /* A PRICE PER CARAT IS ITSELF THE STONE. Nothing outside this trade is sold
     by the carat — gold goes by the gram, a setting by the piece — so the unit
     alone is unmistakable evidence, and demanding a second stone word next to
     it hid whole threads.

     Found by the phase-E blind re-derivation, on the ground case: "pls offer
     150/ct thanks" and its refusal "But it's final from him" ran in a third
     thread with the same supplier that names no carat, no shape, no colour and
     no certificate anywhere. A real bid and a real refusal on the deal that
     closed, and eligibility could not see the thread at all — so they were not
     dropped with a reason, they were never read. Everything downstream is
     unchanged: this only opens the thread; the stone still has to be resolved
     and every price still has to ground. */
  return STONE_SHAPE_RE.test(text) && GEM_CONTEXT_RE.test(text);
}

/* ─────────────── 5b. the stone nobody certified — spec identity ───────── */

/* A cert number is a name somebody else assigned. Most of this trade runs
   without one: a photo, a video, "7 ct radiant red", a price. Until now such a
   stone had no identity at all, so every price spoken about it was dropped —
   and the one deal we can prove closed is exactly that shape.

   The identity it gets is its SPEC: the weight, the cut and the colour it was
   described by, held together by the ONE counterparty negotiating it. That
   pairing is the whole design:

     · a bare spec CLUSTERS but never identifies — thousands of 7ct radiants
       exist and the registry has said so since 2026-07-09 (confidence < 0.7,
       is_certless, a deliberately non-unique alias);
     · a spec plus the person offering it is a deterministic handle for THIS
       desk — "the 7.01 red radiant Mitul is selling us" is one stone, and the
       same words from him next week are the same stone, not a second one.

   So the identity is minted on (spec × contact), it stays heuristic (every
   row it carries waits for a human, for ever), and it dissolves the moment a
   certificate turns up: the spec key becomes an ALIAS of the cert's key and
   its history moves across intact. No new object anywhere — the registry's
   dormant certless columns and the alias table were built for this. */

/** The spec of a stone, as a person described it. Mirrors stone_registry's
    own fingerprint fields (shape · carat · colour · clarity · cut). */
export type StoneSpec = {
  shape?: string | null;
  carat?: number | string | null;
  color?: string | null;
  clarity?: string | null;
  cut?: string | null;
};

/* Shape abbreviations/variants → one canonical token, so "RBC" / "Round
   Brilliant" / "rd" all cluster with "round". An unknown shape falls through
   as its normalized raw form — never guessed into a neighbour. */
const SHAPE_ALIASES: Record<string, string> = {
  rbc: "round",
  rb: "round",
  rd: "round",
  brilliant: "round",
  "round brilliant": "round",
  "round brilliant cut": "round",
  ps: "pear",
  "pear shape": "pear",
  ov: "oval",
  cu: "cushion",
  "cushion modified": "cushion",
  "cushion brilliant": "cushion",
  em: "emerald",
  ec: "emerald",
  pr: "princess",
  mq: "marquise",
  as: "asscher",
  rad: "radiant",
  ht: "heart",
};

export function normalizeShape(raw?: string | null): string {
  if (!raw) return "";
  const s = String(raw).toLowerCase().trim().replace(/\s+/g, " ");
  return SHAPE_ALIASES[s] ?? s;
}

function normColor(raw?: string | null): string {
  if (!raw) return "";
  return String(raw).toUpperCase().trim().replace(/\s+/g, " ");
}

function normClarity(raw?: string | null): string {
  if (!raw) return "";
  return String(raw).toUpperCase().trim().replace(/\s+/g, "");
}

function normCut(raw?: string | null): string {
  if (!raw) return "";
  return String(raw).toUpperCase().trim().replace(/\s+/g, "");
}

/** Band a carat weight to 0.01ct so float noise (1.009 vs 1.010) doesn't split
    one stone into many fingerprints. Accepts comma decimals ("1,01"). Empty
    for absent/zero/non-numeric. */
export function bandCarat(raw?: number | string | null): string {
  if (raw === null || raw === undefined || raw === "") return "";
  const n = typeof raw === "number" ? raw : parseFloat(String(raw).replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return "";
  return n.toFixed(2);
}

export type Fingerprint = {
  /** Canonical cluster key, e.g. "sh:round|ct:1.01|co:D|cl:VS1". Empty when no
      usable spec field is present. */
  key: string;
  /** How many CORE fields (shape, carat, colour, clarity) are present — drives
      certless confidence. Cut is in the key but is not counted. */
  strength: number;
};

export function specFingerprint(spec: StoneSpec): Fingerprint {
  const parts: string[] = [];
  let strength = 0;
  const sh = normalizeShape(spec.shape);
  const ct = bandCarat(spec.carat);
  const co = normColor(spec.color);
  const cl = normClarity(spec.clarity);
  const cu = normCut(spec.cut);
  if (sh) {
    parts.push("sh:" + sh);
    strength++;
  }
  if (ct) {
    parts.push("ct:" + ct);
    strength++;
  }
  if (co) {
    parts.push("co:" + co);
    strength++;
  }
  if (cl) {
    parts.push("cl:" + cl);
    strength++;
  }
  if (cu) parts.push("cu:" + cu); // in key for tie-break, not a core field
  return { key: parts.join("|"), strength };
}

/** Certless confidence — ALWAYS < 0.7 (heuristic, locked 2026-07-09). Scales
    with how much of the core spec the fingerprint carries. */
export function certlessConfidence(strength: number): number {
  if (strength >= 4) return 0.6;
  if (strength === 3) return 0.5;
  if (strength === 2) return 0.35;
  return 0.2;
}

/** Read a stored fingerprint key back into the spec it was built from, so a
    stone already living in the registry can be compared against a certificate
    that has just arrived without re-reading the conversation it came from. */
export function parseFingerprintKey(key: string | null | undefined): StoneSpec {
  const out: StoneSpec = {};
  for (const part of String(key ?? "").split("|")) {
    const at = part.indexOf(":");
    if (at < 1) continue;
    const tag = part.slice(0, at);
    const value = part.slice(at + 1);
    if (!value) continue;
    if (tag === "sh") out.shape = value;
    else if (tag === "ct") out.carat = Number(value);
    else if (tag === "co") out.color = value;
    else if (tag === "cl") out.clarity = value;
    else if (tag === "cu") out.cut = value;
  }
  return out;
}

/** Fancy colours a stone is actually SOLD by. Letter grades are handled
    separately: a bare "D" in a sentence is a letter, not a colour. */
const COLOR_WORD_RE =
  /\b(?:red|pink|blue|green|yellow|orange|purple|violet|brown|black|grey|gray|champagne|cognac|canary|fancy)\b/i;

/** A letter grade, and only where the text SAYS it is a colour: "color D",
    "colour: F", "D color". */
const COLOR_GRADE_RE =
  /\b(?:colou?r\s*[:=]?\s*([D-N])|([D-N])\s*colou?r)\b/i;

const CLARITY_RE = /\b(?:fl|if|vvs[12]?|vs[12]?|si[123]?|i[123])\b/i;

/** Every shape the fingerprint knows, longest first so "round brilliant" wins
    over "round". Built from the alias table plus the canonical names, so one
    list can never drift from the other. */
const SHAPE_TOKENS: readonly string[] = Array.from(
  new Set([
    ...Object.keys(SHAPE_ALIASES).filter((k) => k.length > 2),
    ...Object.values(SHAPE_ALIASES),
    "princess",
    "emerald",
    "oval",
    "pear",
    "marquise",
    "asscher",
    "radiant",
    "cushion",
    "heart",
    "baguette",
    "trilliant",
    "briolette",
  ]),
).sort((a, b) => b.length - a.length);

const SHAPE_TEXT_RE = new RegExp(
  `\\b(${SHAPE_TOKENS.map((s) => s.replace(/\s+/g, "\\s+")).join("|")})\\b`,
  "i",
);

/** SPOKEN PRECISION. The band two descriptions must agree within before either
    may act on the other — an identity decision, not a reconcile.

    Deliberately NOT CARAT_TOLERANCE_CT (0.05). That one reconciles a weight
    somebody typed against a weight a lab measured, and it has to absorb honest
    rounding. Using it here made the guard written for the 7.02 / 7.01 twins
    incapable of ever firing: a hundredth of a carat apart is INSIDE it, so the
    two stones the whole design exists to keep apart read as the same one.
    Identity compares what was SAID against what was SAID, and both are already
    banded to 0.01 — so anything beyond half a band is a different stone. */
export const SPEC_MATCH_CARAT_BAND = 0.005;

/** Characters either side of a weight that still belong to the SAME stone.
    A WhatsApp line is short; a stocklist message is not. Wide enough to catch
    "7,01 ct radiant red — 160/ct", tight enough that the next stone's colour
    two lines down is not swept into this one's spec. */
const MENTION_WINDOW_CHARS = 60;

const CARAT_MENTION_RE = /(\d+(?:[.,]\d{1,3})?)\]?\s*(?:cts?|carats?)\b/gi;

/** READ THE STONES OUT OF WHAT SOMEBODY SAID — one spec per MENTION.

    Fields used to be collected independently from anywhere in the text, so
    "7.01 radiant … 3.02 oval blue" composed a 7.01 oval blue: a stone that
    never existed, minted as an identity, priced. A spec now comes from ONE
    coherent mention — the weight, plus the words within MENTION_WINDOW_CHARS
    of it — because a description is a phrase, not a bag of adjectives.

    Deliberately conservative everywhere else too: only what is written counts,
    nothing is inferred from context, and a field it cannot read stays null so
    the fingerprint's strength tells the truth about how much is known. */
export function parseStoneMentions(text: string | null | undefined): StoneSpec[] {
  const src = String(text ?? "");
  if (!src) return [];
  const weights: { at: number; end: number; carat: number }[] = [];
  CARAT_MENTION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CARAT_MENTION_RE.exec(src)) !== null && weights.length < 20) {
    const carat = Number.parseFloat(m[1]!.replace(",", "."));
    if (!Number.isFinite(carat) || carat <= 0) continue;
    weights.push({ at: m.index, end: m.index + m[0].length, carat });
  }
  if (!weights.length) return [];

  /* EVERY DESCRIBING WORD BELONGS TO THE WEIGHT NEAREST IT, and to that one
     only. A shared window could not do this: in "7.01 ct radiant, and the 3.02
     ct oval blue" the second stone's window still contains the first's cut, so
     the second mention read as a radiant. Nearest-weight assignment reads both
     orders correctly — "radiant 7,01 ct" and "7,01 ct radiant" — and refuses
     to lend one stone's adjective to its neighbour. */
  const claim = (re: RegExp, forIndex: number): string | null => {
    const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    global.lastIndex = 0;
    let best: { text: string; distance: number } | null = null;
    let hit: RegExpExecArray | null;
    while ((hit = global.exec(src)) !== null) {
      const at = hit.index;
      let nearest = 0;
      let nearestDist = Infinity;
      for (let i = 0; i < weights.length; i++) {
        const w = weights[i]!;
        const d = at < w.at ? w.at - (at + hit[0].length) : at - w.end;
        const dist = Math.max(0, d);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearest = i;
        }
      }
      if (nearest !== forIndex || nearestDist > MENTION_WINDOW_CHARS) continue;
      /* A line break between the word and its weight ends the phrase: two
         stocklist lines are two stones however close they sit. */
      const between = src.slice(Math.min(at, weights[forIndex]!.at), Math.max(at, weights[forIndex]!.end));
      if (between.includes("\n")) continue;
      const value = (hit[1] ?? hit[2] ?? hit[0]) as string;
      if (!best || nearestDist < best.distance) best = { text: value, distance: nearestDist };
    }
    return best?.text ?? null;
  };

  return weights.map((w, i) => {
    const shape = claim(SHAPE_TEXT_RE, i);
    const grade = claim(COLOR_GRADE_RE, i);
    const word = claim(COLOR_WORD_RE, i);
    const clarity = claim(CLARITY_RE, i);
    return {
      carat: w.carat,
      shape: shape ? normalizeShape(shape) : null,
      /* A named colour beats a letter grade: "fancy red" is what the stone is
         sold as, and a stray "D" beside it is the letter that follows. */
      color: word ?? grade ?? null,
      clarity,
    };
  });
}

/** THE stone a piece of text is about — when it is about exactly one.

    Several described stones in one message is a tie nothing here may break:
    the price belongs to one of them and the words do not say which. Callers
    record `certless_spec_ambiguous` rather than guessing. Two mentions that
    FINGERPRINT the same ("7,01 ct radiant" twice) are one stone, not a tie. */
export function parseStoneSpec(text: string | null | undefined): StoneSpec {
  const mentions = parseStoneMentions(text).filter(specIdentifiesStone);
  if (mentions.length === 0) {
    /* Nothing identifiable — but a bare weight is still worth returning, so
       `specIdentifiesStone` can say WHY it is not a stone rather than the
       caller seeing an empty object and assuming the text had no numbers. */
    const bare = parseStoneMentions(text)[0];
    return bare ?? {};
  }
  const byKey = new Map<string, StoneSpec>();
  for (const spec of mentions) byKey.set(specFingerprint(spec).key, spec);
  if (byKey.size !== 1) return {};
  return Array.from(byKey.values())[0]!;
}

/** THE THREAD'S OWN STONE, when it has exactly one.

    A description and a price often arrive in different messages — "7 ct
    radiant" at 08:20, "We can confirm around 160$/CT" at 09:05 — and the
    priced line alone describes nothing. So the thread may name the stone the
    price belongs to, under the SAME doctrine as the sole-cert fallback and for
    the same reason: exactly one, or nothing at all. Two different stones
    described in one window is a tie no rule here may break, and guessing
    between them would put a real price on the wrong stone.

    Compared on the FINGERPRINT, so "7 ct radiant" and "radiant, 7ct" are one
    stone rather than two. */
export function soleThreadSpec(texts: readonly string[]): StoneSpec | null {
  const byKey = new Map<string, StoneSpec>();
  for (const t of texts) {
    for (const spec of parseStoneMentions(t)) {
      if (!specIdentifiesStone(spec)) continue;
      const key = specFingerprint(spec).key;
      if (!byKey.has(key)) byKey.set(key, spec);
    }
  }
  if (byKey.size !== 1) return null;
  return Array.from(byKey.values())[0] ?? null;
}

/** THE BAR AN IDENTITY HAS TO CLEAR. A weight ALONE is not a stone — "7 ct"
    describes thousands of them, and minting an identity from it would fold
    every 7-carat stone a contact ever mentioned into one card. A weight plus
    one describing feature (its cut or its colour) is a stone somebody could
    recognise, and that is the floor. */
export function specIdentifiesStone(spec: StoneSpec): boolean {
  if (!bandCarat(spec.carat)) return false;
  return !!(normalizeShape(spec.shape) || normColor(spec.color));
}

/** DO THESE TWO DESCRIPTIONS AGREE ENOUGH TO BE ONE STONE?

    Used wherever an identity DECISION rests on two descriptions agreeing: the
    anchor lending its stone to a thread, and a certificate being proposed for
    a described one. Three rules, and the last two are the ones that were
    missing when a "7,01 radiant red" anchor could stamp itself onto a thread
    pricing a "3,02 oval blue":

      · the weights must be within SPOKEN precision (never the reconcile
        tolerance — see SPEC_MATCH_CARAT_BAND);
      · a cut BOTH state and disagree on rules it out;
      · a colour BOTH state and disagree on rules it out.

    Silence never contradicts: a description that omits the colour is not in
    conflict with one that names it. It just does not help. */
export function specsCompatible(a: StoneSpec, b: StoneSpec): boolean {
  const ca = a.carat == null ? null : Number(a.carat);
  const cb = b.carat == null ? null : Number(b.carat);
  if (ca == null || cb == null || !Number.isFinite(ca) || !Number.isFinite(cb)) return false;
  if (Math.abs(ca - cb) > SPEC_MATCH_CARAT_BAND) return false;
  const sa = normalizeShape(a.shape);
  const sb = normalizeShape(b.shape);
  if (sa && sb && sa !== sb) return false;
  const la = normColor(a.color);
  const lb = normColor(b.color);
  if (la && lb && la !== lb) return false;
  return true;
}

/** The weight band two described identities of ONE contact have to share
    before they are worth a person's attention as a possible split ("7 ct" on
    Monday, "7,01 ct" on Tuesday). Wider than the identity match on purpose —
    it suggests, it never merges. */
export const IDENTITY_CLUSTER_BAND_CT = 0.05;

export function caratWithinClusterBand(a: number | null, b: number | null): boolean {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= IDENTITY_CLUSTER_BAND_CT;
}

/** How a described stone READS to a person: "7,01 ct radiant red".

    Carats carry a comma decimal (the app's own convention) and the weight is
    approximate by nature — it is what somebody said, never what a lab
    measured — so every surface showing one shows the ≈ with it. */
export function specLabel(spec: StoneSpec): string {
  const parts: string[] = [];
  const ct = bandCarat(spec.carat);
  if (ct) parts.push(`≈${ct.replace(".", ",")} ct`);
  const shape = normalizeShape(spec.shape);
  if (shape) parts.push(shape);
  const color = normColor(spec.color);
  if (color) parts.push(color.toLowerCase());
  const clarity = normClarity(spec.clarity);
  if (clarity) parts.push(clarity);
  return parts.join(" ");
}

/** The same label, read straight off a stored fingerprint key. */
export function fingerprintLabel(key: string | null | undefined): string {
  return specLabel(parseFingerprintKey(key));
}

/** The registry alias value for a certless identity: the spec, held by the ONE
    counterparty negotiating it.

    Contact-scoped ON PURPOSE, and this is the line the 2026-07-09 lock draws.
    A bare spec fingerprint stays what it has always been — a soft cluster that
    never asserts identity, still written to stone_registry.spec_fingerprint so
    "probably the same stone" reviews keep working across contacts. THIS value
    is a different claim and a narrower one: the same person describing the
    same stone twice means the same stone. It is deterministic, so it is
    unique — and the row it points at is still is_certless with confidence
    < 0.7, so nothing it carries is ever presented as settled.

    CONTACT FIRST, deliberately: every lookup is "this contact's described
    stones", so the contact has to be the PREFIX or the query is a leading
    wildcard the index cannot serve. */
export function certlessAliasValue(contactKey: string, fingerprintKey: string): string {
  const c = (contactKey || "").trim().toLowerCase();
  const f = (fingerprintKey || "").trim();
  if (!c || !f) return "";
  return `${c}@${f}`;
}

/** The prefix every one of a contact's described stones shares — the indexed
    form of "show me this contact's identities". */
export function certlessAliasPrefix(contactKey: string): string {
  const c = (contactKey || "").trim().toLowerCase();
  return c ? `${c}@` : "";
}

/** IS THIS READ FAILING BECAUSE THE MIGRATION HAS NOT BEEN APPLIED?

    A missing column comes back as an ordinary error, and every one of these
    reads already had a fail-soft path that returned an empty result — so an
    unapplied migration looked exactly like "this contact has no negotiations".
    A whole lane can be dead and every number on the desk still reads as a
    calm zero. Callers use this to say so out loud instead. */
export function isMissingColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  // 42703 = undefined_column (Postgres); PGRST204 = unknown column (PostgREST).
  if (err.code === "42703" || err.code === "PGRST204") return true;
  return /column .* does not exist|could not find the '.*' column/i.test(err.message ?? "");
}

/** The fingerprint inside a stored alias value. */
export function fingerprintFromAliasValue(value: string | null | undefined): string {
  const raw = String(value ?? "");
  const at = raw.indexOf("@");
  return at < 0 ? "" : raw.slice(at + 1);
}

/** WHICH STONE — a cert, or a spec. The two identities a price can land on.

    `stoneKey` is stone_registry.stone_key: minted for a spec identity, and the
    thing every later reference uses, so an identity that gains a certificate
    keeps its own history under one key. */
export type StoneRef =
  | { kind: "cert"; cert: string }
  | { kind: "spec"; stoneKey: string };

/** The identity segment of every key built from a stone (the fingerprint's
    first segment, the negotiation key's first segment).

    A CERT reads exactly as it always did — same normalization, byte-identical
    output — so no stored fingerprint, no live dedupe and no negotiation key
    changes meaning. A spec reads as its registry key, which is `|`-free and
    could never collide with a cert's digits. */
export function stoneRefKey(ref: StoneRef | string | null | undefined): string {
  if (ref && typeof ref === "object") {
    if (ref.kind === "spec") return `stone:${(ref.stoneKey || "").trim().toLowerCase()}`;
    return normalizeCertKey(ref.cert);
  }
  return normalizeCertKey(ref);
}

/** What the identity gate decided, and why. `spec` is set only when the stone
    has to be minted from its description — the writer turns it into a registry
    key, because that is the one part of this that touches a database. */
export type StoneIdentityResolution = {
  cert: string | null;
  via: CertVia | null;
  spec: { spec: StoneSpec; fingerprint: string; strength: number } | null;
  /** A certless negotiation this thread joined (already has a registry key). */
  stoneKey: string | null;
  reason: CaptureReason | null;
};

/** WHICH STONE IS THIS PRICE ABOUT — the cert gate first, always.

    resolveCert is untouched and still decides everything it decided before. A
    spec identity is only ever reached where the cert gate found NO stone AND
    could not have found one: a thread that sighted nothing, naming nothing,
    with no negotiation to join. Every other refusal stays a refusal —

      · cert_mismatch: the thread named a certificate. Minting a spec stone for
        it would create a second identity for a stone that already has a name.
      · cert_absent_no_sighting_window / legacy_sighting_no_time: this
        conversation HAS a stone; the price simply could not be tied to it.
        A spec identity here would fork the same stone in two.
      · anchor_ambiguous: candidates exist and a person is being asked which.

    THE ORDER MATTERS AND IT IS THIS: the thread's OWN description is read
    first, and the anchor may only lend its stone to a thread whose words do
    not contradict it. The reverse order let a vouched "7,01 radiant red"
    negotiation stamp its identity onto a thread pricing a "3,02 oval blue" —
    the anchor lent blind, and the description that would have caught it was
    never consulted because a stone had already been found. A contradiction is
    now a REFUSAL (`anchor_spec_conflict`), and the description takes the price
    instead: a stone we can describe and cannot name beats the wrong stone. */
export function resolveStoneIdentity(input: {
  modelCert: string | null | undefined;
  sightings: CertSighting[];
  messageSentAt: string;
  messageText?: string | null;
  anchor?: ThreadAnchor | null;
  /** The text the spec is read from — the same combined evidence the grounding
      gate uses. Falls back to the message text. */
  specText?: string | null;
  /** The ONE stone this whole thread describes, when it describes exactly one
      (soleThreadSpec). Last resort, after the quote and the cited message: the
      description and the price are routinely in different messages. */
  threadSpec?: StoneSpec | null;
  /** The model's own quote, read FIRST for the spec: the words that carry the
      price are the words about this stone. */
  quote?: string | null;
  /** CERTLESS_CAPTURE_ENABLED, threaded in so a test can prove both states. */
  enabled?: boolean;
}): StoneIdentityResolution {
  const enabled = input.enabled ?? CERTLESS_CAPTURE_ENABLED;

  /* ── 1. WHAT DO THE THREAD'S OWN WORDS SAY THIS STONE IS? ─────────────
     Before anything is attributed, because it is the only evidence that can
     contradict a stone lent from somewhere else. */
  const spokenTexts = [input.quote, input.specText ?? input.messageText];
  let ambiguous = false;
  let spec: StoneSpec = {};
  for (const t of spokenTexts) {
    /* Every mention, not only the ones that amount to an identity: a stated
       WEIGHT contradicts a lent stone whether or not the rest of the sentence
       says enough to name a stone of its own. "8.05 CT 350$/ct" identifies
       nothing and still proves this price is not about a 7.02. */
    const mentions = parseStoneMentions(t);
    const keys = new Set(mentions.map((m) => specFingerprint(m).key));
    if (keys.size === 1) {
      spec = mentions[0]!;
      break;
    }
    if (keys.size > 1) ambiguous = true;
  }
  if (!specIdentifiesStone(spec) && !ambiguous && input.threadSpec) {
    spec = input.threadSpec;
  }
  const described = specIdentifiesStone(spec);

  const certRes = resolveCert({
    modelCert: input.modelCert,
    sightings: input.sightings,
    messageSentAt: input.messageSentAt,
    messageText: input.messageText,
    anchor: input.anchor,
  });

  const mintable = (reason: CaptureReason | null): boolean =>
    reason === CAPTURE_REASON.certAbsentNotSole ||
    reason === CAPTURE_REASON.certlessAwaitingIdentity;

  const mint = (reason: CaptureReason): StoneIdentityResolution => {
    if (!enabled) return { cert: null, via: null, spec: null, stoneKey: null, reason };
    if (ambiguous && !described) {
      return { cert: null, via: null, spec: null, stoneKey: null, reason: CAPTURE_REASON.certlessSpecAmbiguous };
    }
    if (!described) {
      return {
        cert: null,
        via: null,
        spec: null,
        stoneKey: null,
        reason: reason === CAPTURE_REASON.anchorSpecConflict ? reason : CAPTURE_REASON.certlessSpecUnusable,
      };
    }
    const fp = specFingerprint(spec);
    return {
      cert: null,
      via: null,
      spec: { spec, fingerprint: fp.key, strength: fp.strength },
      stoneKey: null,
      reason,
    };
  };

  if (certRes.cert) {
    /* ── 2. A LENT STONE HAS TO SURVIVE THE THREAD'S OWN WORDS. ──────────
       An anchored cert is the contact's OTHER thread's stone. When this thread
       describes a stone and the two descriptions contradict — a weight beyond
       spoken precision, a different cut, a different colour — the lend is
       wrong, whatever else agrees. Only a MEASURED weight may speak for the
       certified side; a weight scraped out of message text disagrees for no
       reason. */
    const anchored = certRes.via === "anchor_named" || certRes.via === "anchor_sole";
    const statedCarat = spec.carat == null ? null : Number(spec.carat);
    if (anchored && (described || statedCarat != null)) {
      const known = knownCaratFor(certRes.cert, input.anchor?.negotiation?.sightings ?? []);
      const anchorSpec: StoneSpec = {
        carat: known.carat,
        shape: input.anchor?.negotiation?.specFingerprint
          ? parseFingerprintKey(input.anchor.negotiation.specFingerprint).shape
          : null,
        color: input.anchor?.negotiation?.specFingerprint
          ? parseFingerprintKey(input.anchor.negotiation.specFingerprint).color
          : null,
      };
      /* A stone whose weight nobody measured cannot be contradicted on weight —
         but it can still be contradicted on cut or colour when the negotiation
         carries a description of its own. */
      const conflict =
        known.carat != null
          ? !specsCompatible(spec, anchorSpec)
          : !!(anchorSpec.shape || anchorSpec.color) &&
            !specsCompatible({ ...spec, carat: spec.carat }, { ...anchorSpec, carat: spec.carat });
      if (conflict) return mint(CAPTURE_REASON.anchorSpecConflict);
    }
    return { cert: certRes.cert, via: certRes.via, spec: null, stoneKey: null, reason: null };
  }

  /* ── 3. A CERTLESS NEGOTIATION IS STILL A NEGOTIATION — and it lends under
     the SAME rule. Once a described identity exists and a person has vouched
     for something on it, a later thread of the same contact joins it exactly
     as it would join a certed one, provided the thread's own words agree.
     Gated on the SAME refusal ladder as minting: a thread whose own cert
     resolution REFUSED (the model named a certificate nobody ever sighted,
     say) must not sidestep that refusal by landing its price on the
     contact's described stone — the drop exists precisely because the words
     point at a stone we cannot identify. */
  const joined = input.anchor?.negotiation ?? null;
  if (enabled && joined && !normalizeCertKey(joined.cert) && joined.stoneKey && mintable(certRes.reason)) {
    const joinedSpec = parseFingerprintKey(joined.specFingerprint);
    if (!described || specsCompatible(spec, joinedSpec)) {
      return { cert: null, via: "anchor_sole", spec: null, stoneKey: joined.stoneKey, reason: null };
    }
    return mint(CAPTURE_REASON.anchorSpecConflict);
  }

  if (!enabled || !mintable(certRes.reason)) {
    return { cert: null, via: null, spec: null, stoneKey: null, reason: certRes.reason };
  }
  return mint(CAPTURE_REASON.certlessIdentityMinted);
}

/** COULD THIS CERTIFICATE BE THAT SPEC STONE?

    The proposal side of the merge, and only the proposal — but a proposal a
    human confirms is still a decision, so it runs the SAME compatibility rule
    an anchor lend does: spoken precision on the weight, and no contradicted
    cut or colour. It used to run on the reconcile tolerance with the colour
    never compared at all, which offered the 7.01 red radiant and the 7.02
    certified stone as one pair — the two stones this whole design exists to
    keep apart, one confirmation away from being folded together.

    Never a merge. The caller records it; a person confirms it. */
export function certMatchesSpec(input: {
  spec: StoneSpec;
  certCarat: number | null;
  certShape?: string | null;
  certColor?: string | null;
}): boolean {
  return specsCompatible(input.spec, {
    carat: input.certCarat,
    shape: input.certShape ?? null,
    color: input.certColor ?? null,
  });
}

/* ──────────── 6. outcome events — the answer to a prior offer ───────── */

/* A negotiation is not a list of prices. It is prices AND the answers to them,
   and until now capture only had somewhere to put the prices.

   Every gate above is built for money: an event must carry an amount that is
   literally in the message, or it is dropped. That is exactly right for a
   price and exactly wrong for "Oke take that one …thanks Ben" — the moment a
   real deal closed, carrying no number at all, dropped at the grounding gate
   with the reason `amount_not_in_message`. And when an acceptance DID restate
   the price ("Ok, 160"), it minted a SECOND ledger row for money that was
   already on the books, which the fingerprint then reported as a duplicate.

   So an answer is not a price. It is an EVENT against the offer it answers:
     · priceless by design — the number, when there is one, already lives on
       the offer being answered;
     · never a new offer_ledger row, so the anti-fabrication money gate above
       is untouched and stays the only path to a stored amount;
     · pointed at ONE prior offer by the ladder below, or at nothing at all. */

/** offer_outcome_events.kind for each analyst kind that ANSWERS a prior offer.
    `response` is the plain reply that agrees to nothing and refuses nothing —
    it settles no money and it is still the thing that stops a waiting clock. */
export const OUTCOME_EVENT_KIND = {
  accepted: "accepted",
  rejected: "rejected",
  counter: "countered",
  response: "responded",
} as const;

export type AnalystOutcomeKind = keyof typeof OUTCOME_EVENT_KIND;
export type OutcomeEventKind = (typeof OUTCOME_EVENT_KIND)[AnalystOutcomeKind];

/** THE IDENTITY OF AN ANSWER, BEFORE ANYTHING IS RESOLVED.

    A message plus what kind of answer it is — deliberately WITHOUT the offer
    it lands on, and that omission is the whole point.

    The offer is the ladder's OUTPUT, and the ladder's third rung is "the sole
    OPEN offer". Answering an offer closes it, so the second drain of the same
    thread no longer sees the offer the first drain chose: it either reports
    review noise for an answer already correctly filed, or — worse — resolves
    the identical words onto a DIFFERENT offer, which a key containing the
    offer id cannot recognise as the same answer. The rung invalidates its own
    premise, so identity has to be decided before it runs.

    Hence: a message is asked "has this answer already been dealt with" BEFORE
    the ladder is consulted, and the verdict is read from a snapshot taken
    before this pass writes anything — so one message that genuinely accepts
    two stones still records both, while a re-drain of either records neither
    a second time. */
export function outcomeMessageKey(
  sourceMessageId: string | null | undefined,
  kind: string,
): string {
  const msg = (sourceMessageId ?? "").trim() || "nomsg";
  return `${msg}|${kind.trim().toLowerCase() || "none"}`;
}

export function isAnalystOutcomeKind(
  kind: string | null | undefined,
): kind is AnalystOutcomeKind {
  return (
    kind === "accepted" || kind === "rejected" || kind === "counter" || kind === "response"
  );
}

/** Does this analyst kind still mint a PRICED offer_ledger row?

    offered_in / offered_out / counter each name a NEW price, so they go
    through every money gate above exactly as before. accepted / rejected /
    response name no new money — they answer money already recorded — and a
    row for one of those double-counted the same offer. */
export function mintsLedgerRow(kind: string | null | undefined): boolean {
  return kind === "offered_in" || kind === "offered_out" || kind === "counter";
}

/** Must this analyst kind carry a grounded amount to be usable at all?

    Only the priced lane. The old schema demanded a price on every event, so a
    bare "Ok" or "pls buy" could not be represented — which is why the closed
    7.01 deal was invisible while its two offers sat on the board. */
export function requiresGroundedAmount(kind: string | null | undefined): boolean {
  return mintsLedgerRow(kind);
}

/** Which SIDE of the book the offer being answered was made on.

    · accepted / rejected — the ORIGINATING offer's side, which resolveDirection
      already derives from offeredBy. The accepting message's OWN direction is
      the opposite of the deal's side (when they accept our price, the message
      comes IN and the deal is OUT), so reading it here is the same bug A3
      locked out of resolveDirection.
    · counter / response — an answer is sent to the other party, so the offer
      it answers sits opposite the answering message.

    NULL means no side filter, not a guessed one: the ladder then needs a sole
    candidate on its own, which refuses rather than picks. */
export function referencedOfferSide(
  kind: string | undefined,
  offeredBy: string | undefined,
  msgDirection: string,
): "in" | "out" | null {
  if (kind === "accepted" || kind === "rejected") {
    return resolveDirection(kind, offeredBy, msgDirection);
  }
  if (msgDirection === "in") return "out";
  if (msgDirection === "out") return "in";
  return null;
}

/** One offer an outcome could be answering — a live offer_ledger row for the
    same stone and counterparty, as either writer reads it. */
export type CandidateOffer = {
  id: string;
  /** The message the offer was captured FROM — what a quoted reply points at. */
  sourceMessageId: string | null;
  direction: "in" | "out" | null;
  priceTotal: number | null;
  pricePerCt: number | null;
  /** The offer's own currency. A restated number only identifies an offer
      together with the unit it was named in — 6,800 dollars and 6,800 euros
      are two different offers, and matching on the digits alone filed an
      answer against whichever happened to be listed first. */
  currency: string | null;
  offeredAt: string;
  /** The book this offer belongs to. */
  entity: string | null;
  /** Official book (blue) or internal (red). */
  isBlue: boolean;
  /** A confirmed outcome already stands against this offer. */
  answered: boolean;
};

/** Which rung of the ladder found the offer — recorded, never inferred later. */
export type OutcomeVia = "quoted_reply" | "explicit_reference" | "sole_open";

export type OutcomeResolution = {
  offerId: string | null;
  via: OutcomeVia | null;
  /** Set only when nothing resolved — the capture-log reason for the gap. */
  reason: CaptureReason | null;
  /** How many prior offers the ladder was choosing between. An unresolved
      outcome is worth nothing without this: "no offers at all" and "four
      equally plausible offers" are different failures. */
  considered: number;
  /** Candidates refused for belonging to another book or entity — logged, so
      an answer that crosses a book boundary reads as a boundary rather than
      as an ordinary miss. */
  crossBookDropped: number;
  /** The resolved offer's own book. The writer stamps the event with THIS,
      never with the conversation's — an answer filed in a different book from
      the offer it answers is how a red row grows a blue shadow. */
  entity: string | null;
  isBlue: boolean | null;
};

/** Is a candidate's stored amount the amount the answer restated? EXACT, like
    every other amount comparison in this module. */
function sameAmount(stored: number | null, named: number): boolean {
  return stored != null && Math.abs(stored - named) <= GROUNDING_EPSILON;
}

/** Do two currency labels name the same money? An unknown unit on either side
    is not a match — a number whose currency we cannot state identifies
    nothing, and guessing it here would pick an offer by its digits. */
function sameCurrency(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").trim().toUpperCase();
  const y = (b ?? "").trim().toUpperCase();
  return x !== "" && x === y;
}

/** WHICH OFFER DOES THIS ANSWER ANSWER — the resolution ladder.

    Candidates are first scoped to the answer's OWN BOOK: same entity, same
    is_blue. That is not a preference the rungs may outvote — an answer filed
    against another entity's offer moves a deal between two companies' books,
    and a blue answer on a red offer gives a hidden row a visible shadow. A
    quoted reply pointing across that boundary is refused like any other.

    Then, in descending order of what the counterparty actually told us:

      1. QUOTED REPLY — they hit reply on the offer itself. Nothing to infer;
         they named the message.
      2. EXPLICIT REFERENCE — the answer restates the price ("ok, 160 works"),
         and exactly one prior offer carries that number IN THAT CURRENCY.
      3. SOLE OPEN OFFER — one unanswered offer on this stone, this
         counterparty and this side. One, or none.
      4. NEEDS REVIEW — anything else.

    Rung 4 is the point of the whole function. The tempting fallbacks — the
    newest offer, the closest price, the only offer ignoring side — each turn a
    real ambiguity into a confident wrong deal on the board, and a wrong deal
    is worse than a visible gap. So an unresolved answer resolves to NOTHING
    and says so in trade_capture_log, where it is countable and replayable.

    NOTE ON RUNG 3's SELF-INVALIDATION: answering an offer closes it, so a
    second reading of the same words no longer sees the offer the first
    reading chose. This function must therefore never be the thing that
    decides whether an answer is new — the writer settles that on
    outcomeMessageKey BEFORE calling here. */
export function resolveReferencedOffer(input: {
  /** Message ids this message quotes — the local reply link and/or the
      external quote resolved back to a row. */
  quotedMessageIds?: ReadonlyArray<string>;
  /** GROUNDED numbers the answer names: its own amounts plus any earlier price
      it restates. Ungrounded numbers must never reach here. */
  referencedAmounts?: ReadonlyArray<number>;
  /** The currency those numbers are in, when it is KNOWN. Null or a blindly
      defaulted currency disables the restated-price rung rather than matching
      on the digits alone. */
  referencedCurrency?: string | null;
  side: "in" | "out" | null;
  /** The answering message's own time. */
  at: string;
  /** The book the answering conversation belongs to. Null scopes to nothing —
      an answer we cannot place in a book cannot be placed on an offer. */
  entity: string | null;
  /** Which book (official/internal) the answer is being read into. */
  isBlue: boolean;
  candidates: ReadonlyArray<CandidateOffer>;
}): OutcomeResolution {
  /* BOOK SCOPE FIRST — see the header. Counted rather than silently dropped so
     the writer can log that the boundary, not the evidence, is what stopped
     this answer. */
  const entity = (input.entity ?? "").trim().toLowerCase();
  const inBook = entity
    ? input.candidates.filter(
        (c) => (c.entity ?? "").trim().toLowerCase() === entity && c.isBlue === input.isBlue,
      )
    : [];
  const crossBookDropped = input.candidates.length - inBook.length;

  /* An offer made AFTER the answer cannot be the offer it answers. This is not
     hypothetical: capture reads a whole thread at once, so later offers on the
     same stone are in hand while resolving an earlier acceptance. */
  const prior = inBook.filter((c) => c.offeredAt <= input.at);
  const found = (c: CandidateOffer, via: OutcomeVia): OutcomeResolution => ({
    offerId: c.id,
    via,
    reason: null,
    considered: prior.length,
    crossBookDropped,
    entity: c.entity,
    isBlue: c.isBlue,
  });

  // 1. QUOTED REPLY. Overrides side and open-ness — they pointed at it.
  const quoted = new Set(input.quotedMessageIds ?? []);
  if (quoted.size > 0) {
    const hit = prior.filter((c) => c.sourceMessageId && quoted.has(c.sourceMessageId));
    // TWO offers captured from one quoted message is still ambiguous — fall
    // through and let a restated price or the open set separate them.
    if (hit.length === 1) return found(hit[0]!, "quoted_reply");
  }

  // 2. EXPLICIT REFERENCE. Unfiltered by side on purpose: a restated number is
  //    strong evidence, and when the same number sits on both sides of the
  //    book two candidates match and this rung declines by itself. The
  //    CURRENCY must agree — 6,800 dollars is not 6,800 euros, and an unknown
  //    unit disables the rung rather than matching on digits.
  const named = input.referencedAmounts ?? [];
  if (named.length > 0 && (input.referencedCurrency ?? "").trim() !== "") {
    const hit = prior.filter(
      (c) =>
        sameCurrency(c.currency, input.referencedCurrency) &&
        named.some((a) => sameAmount(c.priceTotal, a) || sameAmount(c.pricePerCt, a)),
    );
    if (hit.length === 1) return found(hit[0]!, "explicit_reference");
  }

  // 3. SOLE OPEN OFFER on this stone + counterparty + side.
  const open = prior.filter(
    (c) => !c.answered && (input.side == null || c.direction === input.side),
  );
  if (open.length === 1) return found(open[0]!, "sole_open");

  // 4. NEEDS REVIEW — never guessed.
  return {
    offerId: null,
    via: null,
    reason: CAPTURE_REASON.outcomeNeedsReview,
    considered: prior.length,
    crossBookDropped,
    entity: null,
    isBlue: null,
  };
}

/** Stable identity of ONE outcome event: the message it was read from, what
    kind of answer it is, and the offer it answers.

    A re-drain of the same message reproduces this exactly, which is what makes
    re-reading a thread a no-op instead of a second acceptance. It mirrors the
    table's own unique index (source_message_id, kind, offer_id, is_blue) — the
    book segment lives in the index rather than here because a red and a blue
    reading of one message are two records by the same rule that keeps the
    ledger's fingerprint per-book. */
export function outcomeEventKey(input: {
  sourceMessageId: string | null | undefined;
  kind: string;
  offerId: string | null | undefined;
}): string {
  const msg = (input.sourceMessageId ?? "").trim() || "nomsg";
  const kind = input.kind.trim().toLowerCase() || "none";
  const offer = (input.offerId ?? "").trim() || "unresolved";
  return `${msg}|${kind}|${offer}`;
}

/* ─────── 7. same-contact cross-thread anchoring — joining a negotiation ────

   A CONTACT is a person. A CONVERSATION is one of their phone numbers or
   mailboxes. The trade does not respect that boundary and never has: a stone
   is photographed on one number and bought on the other, and the thread where
   the deal actually closes may carry no cert at all.

   Mitul Shah's 7-carat pair is the case this exists for. Cert 790671925 was
   sighted only in thread 1; the entire endgame — "This we can get 165$/ct" →
   "we can confirm around 160$/CT" → "pls buy" → "Ok" — ran in thread 2, a
   second number whose thread was even miskeyed as email. Capture saw none of
   it, because eligibility asks one conversation at a time whether IT has ever
   seen a stone, and thread 2 never had.

   So a thread with priced stone talk and NO stone of its own JOINS the
   contact's negotiation — when there is exactly ONE to join.

   WHAT A NEGOTIATION IS: a stone, in one book, with real activity on the
   EXISTING spine — offer_ledger rows and offer_outcome_events. Not a new Deal
   Object; that is a locked no, and nothing here stores anything. It is a
   projection the writers build per pass and throw away.

   WHAT THE ANCHOR LENDS: the negotiation's STONE and its ledger, so the
   resolution ladder has candidates and resolveCert has a path. It never lends
   sighting ROWS — nothing is copied into the joining thread's own evidence,
   and the ±7-day proximity gate is measured against the real sightings where
   they actually are (anchoredCert). Blanket-copying certs between threads is
   the same mistake as the certs.length===1 fallback that put "8.05 CT
   350$/ct" onto a 7.02ct stone, one conversation further out.

   AND IT NEVER GUESSES. Two live negotiations is a tie the thread said nothing
   to break, so the pass records the candidates and a person picks. */

/** How far apart a thread and a negotiation may be and still be the same live
    deal.

    MEASURED, not chosen (dev, 2026-07-26). 188 conversations across 40
    contacts have no cert sighting of their own while a sibling conversation of
    the same contact does — the population this rule addresses. For the 94 of
    them whose times resolve, the gap between the two threads' activity is:
    median 5.2d, p75 15.8d, p90 52.9d; 54 fall within 7 days, 69 within 14, 83
    within 30, and 85 within 60 OR 90. The curve has its knee at 30 days —
    doubling to 60 buys two more conversations and then nothing — so 30 is
    where the evidence stops improving. The ground case's own gap (cert sighted
    15–16.06, endgame 23.06) is 7–8 days, comfortably inside it.

    Deliberately WIDER than CERT_SIGHTING_WINDOW_DAYS, and they answer
    different questions: 7 days is how fresh a SIGHTING must be to attribute a
    price to that stone (evidence about one message), 30 is how recently a
    NEGOTIATION must have moved to still be running (context about a deal). The
    tighter gate still applies on top — joining a negotiation does not lower
    the bar for attributing money to its stone. */
export const ANCHOR_WINDOW_DAYS = 30;

/** One live negotiation a contact has going: a stone, in one book, with real
    ledger / answer activity. A projection of the existing spine — never a
    stored object (no new Deal Object, locked). */
export type ContactNegotiation = {
  /** The stone, as first written on the ledger. EMPTY for a spec identity —
      a stone nobody certified is still a negotiation, and `stoneKey` names it. */
  cert: string;
  /** stone_registry.stone_key. The only handle a certless negotiation has, and
      set on certed ones too once the registry has resolved them. */
  stoneKey: string | null;
  /** The spec that identifies a certless stone ("sh:radiant|ct:7.01|co:red") —
      what the desk shows where a cert number would go. */
  specFingerprint: string | null;
  /** The book those offers belong to (offer_ledger.entity). */
  entity: string | null;
  /** Official book (blue) or internal (red). */
  isBlue: boolean;
  /** First and last real activity — an offer's offered_at, or an answer's
      `at`. The SPAN, not just the last touch: two threads are one negotiation
      when they were live at the same time, and a deal that ran for six weeks
      is joinable from the middle of it, not only from its final day. */
  firstActivityAt: string;
  lastActivityAt: string;
  /** Live offers standing on it, and how many nobody has answered. */
  offerCount: number;
  openOfferCount: number;
  /** HAS A PERSON VOUCHED FOR ANY OF THIS? A confirmed ledger row, a vouched
      answer, or an operator's own pick.

      An unvouched-only stone is not a negotiation yet, and letting one anchor
      a thread closes a loop on itself: an AI row makes a stone look live, the
      thread it anchors mints more AI rows on that same stone, and those keep
      it looking live for ever — a machine reading licensing more machine
      readings, with no human anywhere in it. */
  vouched: boolean;
  /** The stone's REAL sightings, read where they are (whichever conversation
      saw it). Lent as evidence for the ±7-day gate — never copied into the
      joining thread's own sighting set. */
  sightings: CertSighting[];
  /** Conversations that sighted it. Log line only; it never widens scope. */
  sightedIn: string[];
};

/** What a thread's anchor resolved to.
      · anchored  — exactly one compatible negotiation; the thread joined it.
      · operator  — a person said which one, and that beats the window.
      · ambiguous — several; nothing is guessed and the desk asks.
      · none      — nothing to join. */
export type AnchorStatus = "anchored" | "operator" | "ambiguous" | "none";

export type ThreadAnchor = {
  status: AnchorStatus;
  /** The ONE negotiation this thread joined — set only for anchored/operator.
      The sole-cert path may reach this stone; nothing else may. */
  negotiation: ContactNegotiation | null;
  /** Every compatible negotiation, stable order. Under `ambiguous` these are
      the candidates the operator picks between, and the only stones a cert the
      THREAD ITSELF names may match — the thread naming one settles the tie
      that the anchor alone must not. */
  compatible: ContactNegotiation[];
  /** Refused for belonging to another entity or the other book — counted, so
      a miss reads as a boundary rather than as an absence. */
  outOfBook: number;
  /** Refused for being outside ANCHOR_WINDOW_DAYS — a finished deal is not
      something a new thread joins. */
  outOfWindow: number;
  /** Refused for resting on nothing but unvouched AI rows. The NEAR-MISS: it
      would have anchored if a person had confirmed one line of it, and the
      desk should be able to see that rather than reading a bare no_anchor. */
  unvouched: number;
  reason: CaptureReason;
};

/** THE identity of a negotiation: a stone, in one entity, in one book.

    Exported because the writers' activity reads must key on exactly this. They
    used to key answer times on the CERT alone, so an answer in the red book
    moved a blue negotiation's clock — reviving a dead deal from a row the
    joining thread cannot even see. */
export function negotiationKey(
  stone: StoneRef | string | null | undefined,
  entity: string | null | undefined,
  isBlue: boolean,
): string {
  return `${stoneRefKey(stone)}|${(entity ?? "").trim().toLowerCase()}|${isBlue ? "b" : "r"}`;
}

/** The stone a negotiation is about — its cert, or its registry key when it
    has no certificate. One place, so every caller keys it the same way. */
export function negotiationRef(n: {
  cert: string;
  stoneKey?: string | null;
}): StoneRef {
  return normalizeCertKey(n.cert)
    ? { kind: "cert", cert: n.cert }
    : { kind: "spec", stoneKey: (n.stoneKey ?? "").trim() };
}

/** Days between two closed intervals — 0 when they overlap. Both a thread and
    a negotiation are spans, and asking "how far apart are their last touches"
    would call two deals that ran side by side for a month strangers because
    one of them ended first. */
function intervalGapDays(
  a: { from: string; to: string },
  b: { from: string; to: string },
): number | null {
  const aFrom = Date.parse(a.from);
  const aTo = Date.parse(a.to);
  const bFrom = Date.parse(b.from);
  const bTo = Date.parse(b.to);
  if (![aFrom, aTo, bFrom, bTo].every((n) => Number.isFinite(n))) return null;
  if (aFrom <= bTo && bFrom <= aTo) return 0;
  const gapMs = aFrom > bTo ? aFrom - bTo : bFrom - aTo;
  return gapMs / 86_400_000;
}

/** WHICH NEGOTIATION DOES THIS THREAD BELONG TO — or none, or ask.

    Scoped first to the thread's own BOOK (same entity, same is_blue), for the
    same reason the answer ladder is: joining a negotiation across an entity
    would move a deal between two companies' records. Then to the window above.
    Then:

      1. AN OPERATOR'S PICK wins outright. A person looking at both threads
         knows something no rule here can derive, and their answer is not
         subject to the window — only to the book, which is not a heuristic.
      2. EXACTLY ONE compatible negotiation → the thread joins it.
      3. SEVERAL → `anchor_ambiguous`. The candidates are recorded and a person
         picks. The tempting tie-breaks — the newest, the biggest, the one on
         the same channel — each turn a real ambiguity into a confident wrong
         deal, and a wrong deal is worse than a visible gap.
      4. NONE → `no_anchor`, and the thread falls back to whatever piece B
         already did with it (certless_awaiting_identity when it is priced).

    A thread that sighted a stone ITSELF never anchors: it has its own subject,
    and lending it another one could only overwrite the truth. */
export function resolveThreadAnchor(input: {
  /** Certs this conversation sighted itself. Non-empty ⇒ it needs no anchor. */
  ownCerts: readonly string[];
  /** The book the thread reads into. Null cannot be scoped — no anchor. */
  entity: BookEntity | null;
  isBlue: boolean;
  /** The thread's own message span. */
  firstMessageAt: string;
  lastMessageAt: string;
  negotiations: readonly ContactNegotiation[];
  /** A live operator pick for THIS conversation, when one stands. A cert for a
      certified stone; a registry key for a described one — a described stone
      has NO cert, so a cert-only pick could never select one and the desk's
      ambiguity was unresolvable for exactly the stones that need a person. */
  operatorPickCert?: string | null;
  operatorPickStoneKey?: string | null;
}): ThreadAnchor {
  const none = (reason: CaptureReason): ThreadAnchor => ({
    status: "none",
    negotiation: null,
    compatible: [],
    outOfBook: 0,
    outOfWindow: 0,
    unvouched: 0,
    reason,
  });
  if (input.ownCerts.some((c) => normalizeCertKey(c))) return none(CAPTURE_REASON.noAnchor);
  if (!input.entity) return none(CAPTURE_REASON.noAnchor);

  const book = input.entity;
  const inBook = input.negotiations.filter(
    (n) => rollUpEntity(n.entity) === book && n.isBlue === input.isBlue,
  );
  const outOfBook = input.negotiations.length - inBook.length;
  const thread = { from: input.firstMessageAt, to: input.lastMessageAt };
  const inWindow = inBook.filter((n) => {
    const gap = intervalGapDays({ from: n.firstActivityAt, to: n.lastActivityAt }, thread);
    return gap != null && gap <= ANCHOR_WINDOW_DAYS;
  });
  const outOfWindow = inBook.length - inWindow.length;
  /* AND A PERSON HAS TO HAVE TOUCHED IT. A stone whose whole existence is
     unconfirmed AI rows cannot lend itself to a thread that would then mint
     more of them on it — see ContactNegotiation.vouched. Counted, not
     silently dropped: "nobody has confirmed this yet" is one confirmation away
     from being an anchor, and that is worth surfacing. */
  const compatible = inWindow
    .filter((n) => n.vouched)
    // Stable order so one thread logs the same candidate list twice. Keyed on
    // the IDENTITY, not the cert: certless candidates all have an empty cert
    // and would otherwise shuffle against each other run to run.
    .sort((a, b) =>
      negotiationKey(negotiationRef(a), a.entity, a.isBlue) <
      negotiationKey(negotiationRef(b), b.entity, b.isBlue)
        ? -1
        : 1,
    );
  const unvouched = inWindow.length - compatible.length;

  /* A PERSON'S ANSWER, first. Chosen from everything in the book rather than
     from the windowed set: the operator can see that a thread continues a deal
     that went quiet for two months, which is exactly the judgement the window
     cannot make. A pick naming a stone this contact has no negotiation on at
     all is stale — it falls through to the rules below rather than inventing
     one, and the log shows both. */
  const pickedCert = normalizeCertKey(input.operatorPickCert);
  const pickedKey = (input.operatorPickStoneKey ?? "").trim();
  if (pickedCert || pickedKey) {
    const hit = inBook.find((n) =>
      pickedKey
        ? (n.stoneKey ?? "").trim() === pickedKey
        : normalizeCertKey(n.cert) === pickedCert,
    );
    if (hit) {
      return {
        status: "operator",
        negotiation: hit,
        // The pick may name a negotiation the window excluded; it still has to
        // be reachable by a cert the thread names, so it joins the set.
        compatible: compatible.some((n) =>
          pickedKey
            ? (n.stoneKey ?? "").trim() === pickedKey
            : normalizeCertKey(n.cert) === pickedCert,
        )
          ? compatible
          : [...compatible, hit],
        outOfBook,
        outOfWindow,
        unvouched,
        reason: CAPTURE_REASON.anchoredByOperator,
      };
    }
  }
  if (compatible.length === 1) {
    return {
      status: "anchored",
      negotiation: compatible[0]!,
      compatible,
      outOfBook,
      outOfWindow,
      unvouched,
      reason: CAPTURE_REASON.anchoredViaContact,
    };
  }
  if (compatible.length > 1) {
    return {
      status: "ambiguous",
      negotiation: null,
      compatible,
      outOfBook,
      outOfWindow,
      unvouched,
      reason: CAPTURE_REASON.anchorAmbiguous,
    };
  }
  return { ...none(CAPTURE_REASON.noAnchor), outOfBook, outOfWindow, unvouched };
}

/** Fold a contact's live offer rows (plus the answers standing on them) into
    one negotiation per stone. Both writers read the same two tables, so the
    fold lives here rather than twice in SQL-shaped code.

    A row with NEITHER a cert nor a registry key is skipped — it names no
    stone, so it can be neither joined nor answered. A certless row that
    carries its stone_key is a first-class negotiation here: the ladder is
    keyed on the STONE, and a spec identity is a stone. */
export function buildContactNegotiations(input: {
  offers: ReadonlyArray<{
    cert: string | null;
    /** stone_registry.stone_key — the identity of a certless row. */
    stoneKey?: string | null;
    specFingerprint?: string | null;
    entity: string | null;
    isBlue: boolean;
    offeredAt: string;
    answered: boolean;
    /** A HUMAN has vouched for this row (needs_confirm = false). */
    vouched: boolean;
  }>;
  /** Answer times per NEGOTIATION key — see negotiationKey. Keyed on the cert
      alone, an answer in the red book moved a blue negotiation's clock and
      revived a dead deal off a row the joining thread cannot even see. */
  outcomeAtByKey?: ReadonlyMap<string, string[]>;
  /** Negotiation keys carrying at least one VOUCHED answer. A person marking
      a deal agreed is a human signal even when every ledger row under it is
      still an unconfirmed machine reading. */
  vouchedOutcomeKeys?: ReadonlySet<string>;
  /** Every sighting of the certs above, wherever it happened, by cert key. */
  sightingsByCert?: ReadonlyMap<string, CertSighting[]>;
  sightedInByCert?: ReadonlyMap<string, string[]>;
}): ContactNegotiation[] {
  /* One negotiation per (stone, entity, book) — the same stone offered under
     two entities is two deals in two companies' records, and folding them
     would hand a thread in one book the other book's ledger. */
  const byKey = new Map<string, ContactNegotiation>();
  for (const o of input.offers) {
    const key = normalizeCertKey(o.cert);
    const stoneKey = (o.stoneKey ?? "").trim() || null;
    if (!key && !stoneKey) continue;
    const ref: StoneRef = key
      ? { kind: "cert", cert: o.cert ?? "" }
      : { kind: "spec", stoneKey: stoneKey! };
    const id = negotiationKey(ref, o.entity, o.isBlue);
    const existing = byKey.get(id);
    if (!existing) {
      byKey.set(id, {
        cert: key ? o.cert ?? "" : "",
        stoneKey,
        specFingerprint: (o.specFingerprint ?? "").trim() || null,
        entity: o.entity,
        isBlue: o.isBlue,
        firstActivityAt: o.offeredAt,
        lastActivityAt: o.offeredAt,
        offerCount: 1,
        openOfferCount: o.answered ? 0 : 1,
        vouched: o.vouched,
        /* Sightings are a CERT's evidence — a described stone has none, and
           lending it another stone's would be exactly the fabrication the
           proximity gate exists to refuse. */
        sightings: key ? input.sightingsByCert?.get(key) ?? [] : [],
        sightedIn: key ? input.sightedInByCert?.get(key) ?? [] : [],
      });
      continue;
    }
    if (!existing.stoneKey && stoneKey) existing.stoneKey = stoneKey;
    existing.offerCount++;
    if (!o.answered) existing.openOfferCount++;
    if (o.vouched) existing.vouched = true;
    if (o.offeredAt < existing.firstActivityAt) existing.firstActivityAt = o.offeredAt;
    if (o.offeredAt > existing.lastActivityAt) existing.lastActivityAt = o.offeredAt;
  }
  for (const [id, n] of byKey) {
    for (const at of input.outcomeAtByKey?.get(id) ?? []) {
      if (at < n.firstActivityAt) n.firstActivityAt = at;
      if (at > n.lastActivityAt) n.lastActivityAt = at;
    }
    if (input.vouchedOutcomeKeys?.has(id)) n.vouched = true;
  }
  return Array.from(byKey.values());
}
