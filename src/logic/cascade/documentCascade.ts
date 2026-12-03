/* Document commit cascade — Phase 10 of accounting-redesign.
 *
 * When a Document moves from draft → committed, this module fires a
 * matching paired debit/credit entry in the universal accounting
 * table. The trigger map is in accounting-redesign.md §5.4.
 *
 * Best-effort by design: cascade failures DO NOT block the commit.
 * The doc still commits and the cascade error logs to console + a
 * "cascade-failed" data flag on the doc (Phase 17 cross-surface sync
 * will surface these to Jun via a triage UI).
 *
 * Idempotent: skip if an entry with this document_id already exists
 * (prevents double-cascade on commit retries / realtime echoes).
 *
 * Reversible: voiding a committed doc triggers reverseDocumentCascade
 * which deletes the entry pair (Atlas-style hard-delete; brief
 * lock #3 — revisit reversing entries later).
 *
 * GL account mapping per subtype — extends as new doc types ship. */

"use client";

import { supabase } from "@/lib/supabase/client";
import {
  createEntryPair,
  fetchEntriesByDocument,
  voidDocumentReversing,
  localTodayISO,
  type EntryDraft,
} from "@/lib/supabase/accountingEntriesRepo";
import {
  lookupContactUuid,
  lookupStoneUuid,
  lookupDocumentUuid,
} from "@/lib/supabase/legacyIdLookup";
import {
  glForDocument,
  glForDocCogs,
  vatLegForDocument as glForDocumentVat,
  arTradeAccountForEntity,
  apTradeAccountForEntity,
  settlementAccountForReceipt,
} from "@/logic/cascade/glAccountMap";
import {
  bookCurrencyForEntity,
  costTotalForLines,
  allLinesCostedInCurrency,
} from "@/logic/cascade/lineCost";
import type { DocumentLineItem } from "@/data/documents";
import { docLateInterestOverride } from "@/data/lateInterest";
import { isMissingColumnError } from "@/logic/stoneDeals/offerCapture";
import { fetchLiveBookSight } from "@/lib/mode/liveBookSight";

/* ─── Doc shape (loose — only fields the cascade reads) ─── */

type DocLike = {
  id?: string; // legacy id (string)
  uuid?: string; // Supabase uuid if wired
  doc?: string; // human-readable doc number
  subtype: string; // SI / PI / CO / CI / WF / ...
  entity: "br" | "oj" | "gd";
  amountNum?: number;
  amountCurrency?: "EUR" | "USD" | "GBP" | "AED";
  dateISO?: string;
  contactId?: number; // legacy contact id (number)
  contact?: string; // counterparty name
  subjectStoneId?: string; // first-line stone if single-stone doc
  parentDoc?: string; // the doc this descends from (e.g. an SI from a CO) — drives COGS routing
  lineItems?: DocumentLineItem[]; // for COGS: per-line acquisition cost (unitCost/costCurrency)
  /* Dual-book snapshot from the caller (e.g. a release samples the mode once
     for doc + GL + stone events). Absent → the pair stamps the live mode at
     insert time, exactly as before. This closes the drift where the cascade's
     async work (uuid lookups, idempotency probes) ran seconds after the
     commit and a mid-flight mode flip split the GL from its own document. */
  isBlue?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
};

/* ─── GL pair trigger map ─── */

/* Fix #1 (audit 2026-05-17): GL pair lookup moved to glAccountMap.ts
   which routes per entity (BR/OJ/GD). Previously this file hardcoded
   BR's GL codes for all three entities — OJ + GD docs posted into
   BR's books. The new helper returns the entity-specific codes. */

/* ─── Public API ─── */

/* Which supplementary stage of a document's cascade is still absent from the
   ledger. A LIST, never one value: a document can owe both a COGS leg and a VAT
   leg, and a run can end with either, both, or neither still missing. The gross
   pair is not a member — when IT fails the whole cascade throws and reports
   "failed", because nothing else can be posted on top of a pair that isn't there. */
export type CascadeLeg = "cogs" | "vat";

export type CascadeResult =
  | { status: "fired"; transactionId: string }
  /* PARTLY posted — some legs of this document reached the ledger and a
     REQUIRED one did not. Distinct from "fired" because the books are
     genuinely unbalanced (today: the gross pair is on the books but the VAT
     portion is still buried in revenue / stock), and distinct from "failed"
     because rows DID land, so a caller must not re-post the whole cascade
     blind. Callers must treat it as a non-success: keep / set the
     books-out-of-sync flag so the Retry action stays reachable. */
  | {
      status: "partial";
      transactionId: string;
      missing: readonly CascadeLeg[];
      /* Set when the run REFUSED to post the missing legs rather than trying
         and failing. Two cases, both anomalies in the rows that are ALREADY
         there: they contradict the document's own book pin (posting on top
         would either split one transaction across two sets of books or quietly
         move this document's tax and cost into a book it was never pinned to),
         or the stage is split across two groups, so there is no single pair to
         attach to. Named, so the operator sees the anomaly instead of a
         generic "didn't post". */
      anomaly?: StagePairConflict["reason"];
      error: string;
    }
  | { status: "skipped"; reason: string }
  /* `partial` marks a reversal that removed SOME entry pairs before failing —
     the caller must not tell the operator the books were left untouched. */
  | { status: "failed"; error: string; partial?: boolean };

/* Operator-facing name for the legs a partly-posted outcome is still missing.
   The toasts and the activity line say "its VAT line didn't post", never
   "missing: vat" — and never "VAT" for a run whose COGS leg is the one that
   failed, which is what a single hard-coded label did. */
export function describeMissingLegs(missing: readonly CascadeLeg[]): string {
  const label: Record<CascadeLeg, string> = {
    cogs: "cost-of-goods line",
    vat: "VAT line",
  };
  const named = missing.map((m) => label[m]).filter(Boolean);
  if (named.length === 0) return "a required line";
  if (named.length === 1) return named[0];
  return `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
}

/* The commit pair's deterministic transaction_id for a doc ref. The commit
   cascade posts a TDOC-<ref> pair; the payment cascade posts TPAY-<ref> and the
   COGS leg posts TCOGS-<ref> — distinct ids so they never collide. */
export function commitPairTxnId(docRef: string): string {
  return `TDOC-${docRef}`.slice(0, 32);
}

/* Stage-specific idempotency: is THIS doc's COMMIT pair already on the books?
   Pure + testable. Must match ONLY the TDOC-<ref> pair — a later payment
   (TPAY-*) or COGS (TCOGS-*) leg present while the commit pair is missing is NOT
   "already cascaded" (the commit still needs to fire). A broad "any entry → yes"
   answer would let a books-out-of-sync commit retry clear its warning with the
   commit pair never posted, hiding a real discrepancy. */
export function commitAlreadyCascaded(
  existing: ReadonlyArray<{ transaction_id: string }>,
  docRef: string,
): boolean {
  const id = commitPairTxnId(docRef);
  return existing.some((e) => e.transaction_id === id);
}

/* Renumber-proof stage idempotency (G12b, 2026-07-02). commitAlreadyCascaded
   above exact-matches TDOC-<ref>, which is correct ONLY while the ref is stable.
   But a doc's client number CHURNS on issue — the server re-mints doc_no and
   demotes the client number to legacy_doc_no — so a retry after the re-mint
   computes TDOC-<newRef>, misses the pair posted under the OLD number, and
   DOUBLE-POSTS (live: PI26-310 carried two TDOC pairs, found 2026-07-02).
   At the live call sites `existing` is already scoped to the STABLE document
   uuid (fetchEntriesByDocument), so "any row with this stage prefix for this
   uuid" IS this doc's pair regardless of which number it was written under —
   immune to the re-number. The TPAY and TCOGS prefixes stay distinct so a
   payment or COGS leg never counts as the commit pair (and vice-versa).

   DEPENDS ON HAVING SEEN EVERY ROW. `existing` comes from
   fetchEntriesByDocument, an RLS-scoped read: a stage this operator's policy
   hides reads here as ABSENT. Everything downstream inherits that — this probe,
   the stage-conflict reader below, and the repair path's "post exactly what is
   missing". A hidden stage therefore looks missing and is re-posted; what stops
   that becoming a duplicate is createEntryPair's claim-first guard on the
   stage's deterministic transaction_id, not this function. The blind spot
   itself is a dual-book/RLS interaction that predates the VAT leg (escalated
   separately, 2026-07-26) — nothing in this module widens it. */
export type StagePrefix = "TDOC-" | "TPAY-" | "TCOGS-" | "TVAT-";

export function hasStagePair(
  existing: ReadonlyArray<{ transaction_id: string }>,
  prefix: StagePrefix,
): boolean {
  return existing.some((e) => (e.transaction_id ?? "").startsWith(prefix));
}

/* THE PARTIAL-SIGHT INVARIANT (cross-session P0, 2026-07-26): never conclude
   "no cascade exists" from a read RLS may have filtered. The dual-book policies
   hide red rows from an operator without that company's red grant — same empty
   result as "nothing there", no error. A books-out-of-sync RETRY that trusts
   that emptiness re-posts the commit pair (+COGS) and double-counts official
   revenue; a VOID that trusts it deletes only the visible half and strands
   orphan legs. Pure and testable; used by both repair paths below.

   FIRST fires are exempt: the doc was created this instant, so a prior pair
   cannot exist, and a crash between commit and cascade re-enters through the
   Retry surface anyway (which passes retry: true). */
export function mayConcludeNoCascade(retry: boolean, fullBookSight: boolean): boolean {
  return !retry || fullBookSight;
}

/* ─── Reading the ledger back is DIAGNOSTIC, never authority (fix 2026-07-26) ───
   The first cut of the VAT leg read the book off the rows already on the books
   and posted the supplementary legs into THAT book, on the premise that a
   legacy row could abstain by carrying no flag. It cannot:
   `accounting_entries.is_blue` is `boolean NOT NULL DEFAULT true`
   (0120_accounting_is_blue.sql) and `documents.is_blue` likewise. So the
   read-back ALWAYS won and the document's own pin was never consulted — and any
   row that merely took the column default, or that a server-side writer stamped
   blue without asking (the accounting cron route posts with service-role and no
   isBlue), dragged this document's COGS and VAT into the OFFICIAL book against a
   RED document pin. Silent, and in the dangerous direction: red work surfacing
   in the official set.

   So the ladder is inverted. The document's pin is the authority for EVERY leg.
   This reader answers one question — do the rows already on the books
   CONTRADICT that pin? — and hands back a conflict, never a book, so it cannot
   be mistaken for authority a second time.

   It reads EVERY row of the stage rather than picking one, and it REFUSES
   outright when the stage has more than one group. A document carrying two
   same-prefix groups is the renumber double-post described above (live:
   PI26-310 with two TDOC pairs) — already broken, and a supplementary leg
   attached to whichever group `find` returned first would be attached by
   coin-flip: fetchEntriesByDocument orders by event_date DESC, so the "winner"
   changes with the dates, not with anything meaningful. Naming the ambiguity is
   the only honest answer; picking is not. */
export type StagePairConflict = {
  reason: "book-mismatch" | "ambiguous-stage-groups";
  detail: string;
};

const bookName = (isBlue: boolean) => (isBlue ? "official (blue)" : "unofficial (red)");

export function stagePairConflict(
  existing: ReadonlyArray<{ transaction_id: string; is_blue?: boolean }>,
  prefix: StagePrefix,
  pinnedBook: boolean | undefined,
): StagePairConflict | null {
  const rows = existing.filter((e) => (e.transaction_id ?? "").startsWith(prefix));
  if (rows.length === 0) return null;

  /* Ambiguity first, and independent of the book: a stage split across two
     transaction ids cannot be joined by anything, whatever colour the rows are. */
  const groups = Array.from(new Set(rows.map((r) => r.transaction_id))).sort();
  if (groups.length > 1) {
    return {
      reason: "ambiguous-stage-groups",
      detail:
        `this document carries ${groups.length} separate ${prefix.replace(/-$/, "")} groups ` +
        `(${groups.join(", ")}) — it is already double-posted, so no further leg is ` +
        `attached to it until that is resolved`,
    };
  }

  /* No document-side pin for the rows to contradict — a schema without
     documents.is_blue, or a document row this operator cannot read. Nothing to
     compare, so no conflict; the legs then post with `isBlue` undefined exactly
     as they did before the VAT leg existed (createEntryPair stamps the live
     mode). Promoting the rows to authority here is precisely the bug above. */
  if (pinnedBook === undefined) return null;
  const offending = rows.find((r) => r.is_blue != null && r.is_blue !== pinnedBook);
  if (!offending) return null;
  return {
    reason: "book-mismatch",
    detail:
      `the ${prefix.replace(/-$/, "")} rows already on the books are in the ` +
      `${bookName(offending.is_blue as boolean)} book, but this document is pinned to the ` +
      `${bookName(pinnedBook)} book`,
  };
}

/* Every stage a document's own commit cascade can own. TPAY is deliberately
   absent: a payment pair is a LATER, separately-fired transaction, not part of
   what this run posts or completes. */
export const COMMIT_STAGE_PREFIXES: readonly StagePrefix[] = ["TDOC-", "TCOGS-", "TVAT-"];

/* ─── ONE validation, applied to EVERY owed stage (fix 2026-07-26) ───
   The probe below used to validate the gross pair alone. Everything else was
   checked with `hasStagePair`, which answers "are there rows" and never "are
   they RIGHT" — so a COGS or VAT pair sitting in the OPPOSITE book from the
   document's own pin, or split across two transaction groups by a renumber
   double-post, read as a completed stage. Nothing was owed, the run reported
   already-cascaded, and the Retry that is the repair path's only caller cleared
   the books-out-of-sync badge over a supplementary posting that is in the wrong
   set of books or duplicated. Same class of miss the gross pair was already
   protected from, on the two legs that carry the tax and the cost of goods.

   One shared reader rather than a copy per stage, used by BOTH entry points —
   the pre-flight ledger probe and the claim-first insert returns — so the three
   stages cannot drift apart. First conflict wins: they are all the same verdict
   (refuse to attach anything further), and naming one anomaly the operator can
   go and look at beats concatenating three. */
export function stageConflictIn(
  existing: ReadonlyArray<{ transaction_id: string; is_blue?: boolean }>,
  pinnedBook: boolean | undefined,
  prefixes: readonly StagePrefix[] = COMMIT_STAGE_PREFIXES,
): StagePairConflict | null {
  for (const prefix of prefixes) {
    const conflict = stagePairConflict(existing, prefix, pinnedBook);
    if (conflict) return conflict;
  }
  return null;
}

/* Fire the cascade for a freshly-committed document. Idempotent —
   re-running for the same doc returns "skipped: already-cascaded".
   opts.retry marks the books-out-of-sync repair surfaces (Documents Retry,
   Reconciliation re-fire) — the paths where a prior pair MAY exist and the
   partial-sight invariant above must hold. */
export async function cascadeDocumentCommit(
  doc: DocLike,
  opts?: { retry?: boolean },
): Promise<CascadeResult> {
  /* Which book the GL pair posts into. Precedence: the caller's explicit
     snapshot (a release passes the one it also stamps on its custody events)
     → the document row's canonical colour (read in the pre-flight below)
     → undefined, letting createEntryPair fall back to the live mode. */
  let bookSnapshot: boolean | undefined = doc.isBlue;
  /* No amount → can't cascade. Some draft types commit without an
     amount (paperwork only). Skip without error. */
  if (!doc.amountNum || doc.amountNum <= 0) {
    return { status: "skipped", reason: "no-amount" };
  }

  const pair = glForDocument(doc.subtype, doc.entity);
  if (!pair) {
    return { status: "skipped", reason: `no-mapping-for-${doc.subtype}` };
  }

  /* Resolve uuid links from legacy ids. Fire-and-cache via the
     legacyIdLookup helper — second cascade for the same doc / stone /
     contact is a no-op against the cache. */
  const documentUuid =
    doc.uuid ?? (doc.doc ? await lookupDocumentUuid(doc.doc, doc.entity) : null);
  const stoneUuid = doc.subjectStoneId ? await lookupStoneUuid(doc.subjectStoneId) : null;
  const counterpartyContactUuid = doc.contactId ? await lookupContactUuid(doc.contactId) : null;

  /* Fix #5 (audit 2026-05-17): race-safety pre-flight. If the doc was
     voided between the caller initiating the cascade and the cascade
     actually firing (e.g. concurrent tabs, retried cascade, slow
     resolveScope), abort. Without this, a voided doc could end up
     with cascade entries that have to be reversed manually. */
  if (documentUuid) {
    try {
      /* Status-only projection, deliberately: bundling optional columns in
         here would make a missing column reject the WHOLE read on an older
         schema — PostgREST resolves with `error` set rather than throwing, so
         the void guard would silently vanish. Inspect the error for the same
         reason. */
      const { data: docState, error: stateErr } = await supabase()
        .from("documents")
        .select("status")
        .eq("id", documentUuid)
        .maybeSingle();
      if (stateErr) throw stateErr;
      if (docState && String(docState.status).toLowerCase() === "void") {
        return { status: "skipped", reason: "doc-was-voided-before-cascade" };
      }
    } catch (err) {
      console.warn("[documentCascade] pre-flight void check failed (non-fatal):", err);
    }
    /* Dual-book inheritance (2026-07-26): when the caller supplied no book
       snapshot, the GL pair takes the DOCUMENT's canonical colour — the row
       was stamped once at birth and can never be re-coloured — rather than
       the live mode at cascade time. Books-out-of-sync RETRIES then land in
       the doc's own book too: a retry hours later, in whatever mode the
       operator happens to be in, can no longer split the GL from its
       document. Separate read so a schema genuinely WITHOUT the column
       (older prod) degrades to the live-mode stamp without touching the void
       guard above — but ONLY that case. Any other failure fails the cascade
       CLOSED: a transient error swallowed here would silently fall back to
       the live mode and could post the pair into the opposite book; failing
       instead lands in the books-out-of-sync retry path, which is honest. */
    if (bookSnapshot === undefined) {
      const { data: colourRow, error: colourErr } = await supabase()
        .from("documents")
        .select("is_blue")
        .eq("id", documentUuid)
        .maybeSingle();
      if (colourErr) {
        /* isMissingColumnError knows every shape a missing column arrives in —
           42703 from Postgres, PGRST204 from PostgREST's schema cache, and the
           message-only variants. Hand-rolling the check here missed PGRST204
           and turned the intended schema-compat fallback into a hard fail. */
        if (!isMissingColumnError(colourErr)) {
          return { status: "failed", error: `book read failed: ${colourErr.message ?? "unknown"}` };
        }
        /* Missing column → schema-compat fallback: live-mode stamp. */
      } else if (colourRow && typeof colourRow.is_blue === "boolean") {
        bookSnapshot = colourRow.is_blue;
      }
    }
  }

  /* The ref every stage's deterministic transaction_id is built from. Commit
     pairs have used the TDOC-<ref> scheme since the 2026-05-17 deterministic-id
     redesign — there is no older commit id scheme to fall back to. */
  const docRef = doc.doc ?? doc.id ?? "—";
  const cascadeTxnId = commitPairTxnId(docRef);
  const retry = !!opts?.retry;
  /* A retry with no server identity has NOTHING to verify against — a legacy
     no-uuid doc's prior pair is undetectable, so re-firing is a blind
     double-post. Refuse rather than guess. (Null covers BOTH "genuinely never
     persisted" and "the identity lookup itself failed" — worded for both.) */
  if (retry && !documentUuid) {
    return {
      status: "failed",
      error: "couldn't resolve this document's server identity (missing or unreachable) — not re-posting blind; try again",
    };
  }
  /* PARTIAL-SIGHT BRACKET, first half (see mayConcludeNoCascade). On a RETRY,
     everything the stage-by-stage probe below concludes — emptiness, which
     legs are missing, which book the rows sit in — is only trustworthy if
     this operator can SEE both books for this company (RLS returns the same
     filtered view for all of it; live case class: PI26-310). Sight comes from
     current_user_red_entities() at OPERATION time, and BRACKETS the ledger
     read: checked here and re-checked after the read, so a grant flipped in
     either direction mid-window fails the retry closed. (Named residual: a
     revoke committed DURING the read plus a regrant before the re-check —
     two admin writes racing one HTTP round trip; binding entry claims to the
     document uuid is the structural close, left with the /ship review.) */
  const retrySightBefore = retry ? await fetchLiveBookSight(doc.entity) : "sighted";

  /* ─── What this document OWES the ledger ───
     Resolved BEFORE the probe below, because "which stages are still missing"
     is the question the probe has to answer — and a run that refuses to post a
     leg must be able to name it. Pure; no I/O. */

  /* ─── Cost basis (for COGS + memo/inventory relief) ───
     Total acquisition cost of the doc's lines, in the entity's book currency
     (lines whose cost is in another currency are excluded — never post a
     wrong-currency COGS). 0 when no line carries a known cost (diamonds today)
     → the cascade books revenue only, leaving today's honest gap. */
  const bookCurrency = bookCurrencyForEntity(doc.entity);
  const costTotal = costTotalForLines(doc.lineItems, bookCurrency);
  /* Every line costed in the book currency → the cost basis covers the WHOLE
     doc. Only then may a consignment switch to a cost basis (and its sale clear
     it exactly); a mixed doc keeps the full consignment-value basis so no goods
     fall off the books. */
  const fullyCosted = allLinesCostedInCurrency(doc.lineItems, bookCurrency);

  /* Does THIS document owe a COGS leg? A sale with a real cost basis, EXCEPT a
     CO-derived sale that isn't fully costed: that one would clear less than the
     memo asset holds and strand a residual, so it stays revenue-only (the
     honest gap). Resolved here, above the posting block, because a run that
     REFUSES to post the leg has to be able to name it as missing. */
  const fromMemo = (doc.parentDoc ?? "").trim().toUpperCase().startsWith("CO");
  const wantsCogs = doc.subtype === "SI" && costTotal > 0 && !(fromMemo && !fullyCosted);

  /* A consignment-out (CO) posts its memo asset at COST only when the cost basis
     covers every line (so the later sale clears it exactly), else at the
     consignment value (today's behaviour — preserves full asset tracking for
     cost-less or mixed-currency goods). The `costTotal > 0` guard mirrors the SI
     leg below: an all-zero-cost doc is "fully costed" yet has no real basis, so
     without it coAtCost would post a zero-amount memo pair. */
  const coAtCost = doc.subtype === "CO" && fullyCosted && costTotal > 0;
  const primaryAmount = coAtCost ? costTotal : doc.amountNum;
  const primaryCurrency = (
    coAtCost ? bookCurrency : doc.amountCurrency ?? "EUR"
  ) as EntryDraft["currency"];

  /* ─── VAT reclassification: owed, and usable? ───
     `wantsVat` is deliberately NOT gated on the sanity check: a document whose
     stored vatAmount is corrupt still OWES a VAT leg, it just can't get one
     yet. Folding sanity into "owes" would let the run report the idempotent
     already-cascaded skip — which CLEARS books-out-of-sync — on a document
     whose VAT never posted. It reports the partly-posted outcome instead, which
     keeps the badge. `vatSane` guards the absurd: VAT can never exceed the
     gross it was computed from, or the reclass would drive revenue negative. */
  const vatAmount = Number(doc.vatAmount ?? 0);
  const vatPair = glForDocumentVat(doc.subtype, doc.entity);
  const vatSane =
    Number.isFinite(vatAmount) && vatAmount > 0 && vatAmount < Number(doc.amountNum ?? 0);
  const wantsVat = vatPair != null && vatAmount > 0;

  /* ─── What is ALREADY on the ledger — stage by stage ───
     Idempotency is STAGE-SPECIFIC, and now per stage rather than "is the gross
     pair there?". The earlier shape probed the gross pair, then the VAT leg,
     and treated everything else as done: a repair whose COGS leg AND VAT leg had
     both failed came back, posted the VAT leg alone, reported success and
     cleared the flag — the COGS leg was abandoned forever, with the toast
     saying the books were synced. So each stage is probed independently and
     exactly the absent ones are posted.

     A broad "any entry exists → already cascaded" answer is unsafe for the same
     family of reasons: a doc can carry a later payment pair (TPAY-<ref>) while
     its commit pair is still MISSING — the original cascade failed, then a
     payment retry posted TPAY rows — and clearing the warning there hides a real
     discrepancy. Skip the probe entirely with no uuid (legacy doc; can't dedup)
     or no real ref: a "—" placeholder would make every ref-less doc share
     "TDOC-—". */
  let grossOnBooks = false;
  let cogsOnBooks = false;
  let vatOnBooks = false;
  /* ONE book decides every leg of this cascade: `bookSnapshot` — the caller's
     pin at the click, else the document row's own canonical colour. Gross, COGS
     and VAT all post into it. There is no second, ledger-side authority: see
     stagePairConflict above for why reading the colour back off the rows and
     following it is a bug, not a refinement.

     Set when the gross pair already on the books is something a supplementary
     leg must not be attached to: it contradicts the pin, or the stage is split
     across two groups so there is no single pair to join. Either way the
     supplementary legs are refused — never posted into a book this document was
     never pinned to, never attached to a coin-flip. */
  let stageConflict: StagePairConflict | null = null;
  if (documentUuid) {
    try {
      const existing = await fetchEntriesByDocument(documentUuid);
      /* PARTIAL-SIGHT BRACKET, second half. Under partial book sight this read
         is RLS-filtered, so EVERY conclusion below — emptiness, which stages
         are missing, which book the rows sit in — is unreliable on a retry.
         Re-check sight AFTER the read; either bracket not "sighted" fails the
         retry closed with the honest wording. First fires are exempt (the doc
         was created this instant; a crash re-enters through Retry). */
      if (retry) {
        const retrySightAfter = await fetchLiveBookSight(doc.entity);
        const fullSight = retrySightBefore === "sighted" && retrySightAfter === "sighted";
        if (!mayConcludeNoCascade(retry, fullSight)) {
          const unverified = retrySightBefore === "unverified" || retrySightAfter === "unverified";
          return {
            status: "failed",
            error: unverified
              ? "couldn't verify your book access just now — nothing was posted; try again"
              : `needs full-book access for ${doc.entity.toUpperCase()} — earlier postings may be outside your view`,
          };
        }
      }
      grossOnBooks = hasStagePair(existing, "TDOC-");
      cogsOnBooks = hasStagePair(existing, "TCOGS-");
      vatOnBooks = hasStagePair(existing, "TVAT-");
      /* EVERY stage already on the books is validated, not just the gross pair.
         The rows predate this run, so this is the one place a disagreement can
         surface before anything is written — and a COGS or VAT pair in the
         wrong book (or double-posted) is exactly the same anomaly as a gross
         one, previously invisible because `hasStagePair` above only counts
         rows. Diagnostic, never authority: the legs still post into the
         DOCUMENT's pinned book, or — on any conflict — not at all.
         stageConflictIn returns null for a stage with no rows, so no
         `grossOnBooks`-style guard is needed. */
      stageConflict = stageConflictIn(existing, bookSnapshot);
    } catch (err) {
      /* Non-fatal — proceed with create. The transaction_id column is indexed,
         not unique, so this skip is the primary dedup; worst case on a check
         failure is a duplicate pair Jun reconciles later (matches prior
         behaviour). On a RETRY the same leniency is a double-post — a prior
         pair is exactly what's plausible there — so a failed check fails the
         retry, never waves it through. */
      if (retry) {
        const m = err instanceof Error ? err.message : String(err);
        return { status: "failed", error: `couldn't verify earlier postings (${m}) — not re-posting blind` };
      }
      console.warn("[documentCascade] idempotency check failed (non-fatal):", err);
    }
  }

  /* The repair contract: post EVERY stage this document owes and does not have.
     Both flags are read again at the post sites — nothing here decides that a
     leg is "the one" to fix. */
  const cogsMissing = wantsCogs && !cogsOnBooks;
  const vatMissing = wantsVat && !vatOnBooks;
  if (grossOnBooks && !cogsMissing && !vatMissing) {
    /* A DETECTED CONFLICT OUTRANKS "nothing owed" (fix 2026-07-26). This exit
       used to fire first, so a document that owes neither a COGS nor a VAT leg
       — the common case: a purchase, or a sale with no cost basis and no VAT —
       reported the idempotent skip while its rows sat in the opposite book from
       its own pin, or in two transaction groups. `retryResultResolvesSync`
       reads that skip as positive proof the entries are posted, so Retry
       toasted "Books synced" and CLEARED the badge, and the anomaly became
       unreachable: nothing else in the app looks at these rows.

       Reported as partly-posted with the anomaly named. `missing` is genuinely
       empty — no leg is owed, so none is refused; what is wrong is the rows
       that are already there. The callers key their message off that emptiness
       rather than naming a leg that was never due. */
    if (stageConflict) {
      return {
        status: "partial",
        transactionId: cascadeTxnId,
        missing: [],
        anomaly: stageConflict.reason,
        error: stageConflict.detail,
      };
    }
    return { status: "skipped", reason: "already-cascaded" };
  }

  /* Fallback to local-today (CET/CEST for SPRKS entities), not UTC. */
  const eventDate = doc.dateISO || localTodayISO();
  const counterparty = doc.contact;
  const description =
    `${doc.subtype} commit — ${docRef}` +
    (counterparty ? ` (counterparty: ${counterparty})` : "") +
    ` [ref: ${docRef}]`;

  const baseFields: Omit<EntryDraft, "direction" | "account_code"> = {
    entity: doc.entity,
    type: "journal_auto",
    amount: primaryAmount,
    currency: primaryCurrency,
    description,
    document_id: documentUuid ?? null,
    stone_id: stoneUuid,
    counterparty_contact_id: counterpartyContactUuid,
    status: "posted",
    data: {
      cascadeReasoning: pair.reasoning,
      legacyDocId: doc.id,
      legacyDocRef: docRef,
      legacyContactId: doc.contactId,
      legacyStoneId: doc.subjectStoneId,
      /* Per-invoice late-interest trigger (Ben 2026-07-18): stamp the
         validated override onto the commit pair so the statement + accrual
         engines read it per invoice. Absent when the doc doesn't carry one
         — the contact's settings then drive accrual exactly as before. */
      ...(docLateInterestOverride(doc.lateInterestMonthlyRate) != null
        ? {
            lateInterestMonthlyRate: docLateInterestOverride(doc.lateInterestMonthlyRate),
            /* The override was agreed on THIS invoice, so its own due date
               (when set) is the accrual start — not the contact's terms.
               The statement engine honors data.dueDate on override rows. */
            ...(doc.dueDate ? { dueDate: String(doc.dueDate).slice(0, 10) } : {}),
          }
        : {}),
    },
  };

  try {
    let transactionId = cascadeTxnId;
    /* Legs this document OWES that this run did not get onto the books —
       whether the insert failed, the amount was refused, or the stage conflict
       resolved above made posting unsafe. Empty at the end = "fired"; anything
       in it = "partial", which keeps the books-out-of-sync badge and its Retry. */
    const missing: CascadeLeg[] = [];
    const legErrors: string[] = [];

    /* ─── First leg: the gross pair ───
       Skipped when it is already on the books: a repair run completes what is
       missing, it never re-posts what is there.

       Re-audit 2026-05-17: deterministic transaction_id derived from the doc
       ref. Two concurrent cascade fires for the same doc (e.g. two tabs
       committing simultaneously) collide on the createEntryPair idempotency
       check and the second short-circuits instead of writing a duplicate pair.
       Matches workOrderCascade's pattern. */
    if (!grossOnBooks) {
      const inserted = await createEntryPair(
        { ...baseFields, direction: "debit", account_code: pair.debit },
        { ...baseFields, direction: "credit", account_code: pair.credit },
        { eventDate, transactionId: cascadeTxnId, claimFirst: true, isBlue: bookSnapshot },
      );
      transactionId = inserted[0]?.transaction_id ?? cascadeTxnId;
      /* The rows we just got back are not necessarily the rows we just wrote:
         under claim-first, an already-claimed transaction_id hands back the
         PRE-EXISTING pair. If that pair sits in a different book from the one
         this document is pinned to, the supplementary legs below must not be
         posted at all — following the rows re-colours the document silently, and
         following the pin splits one transaction across two sets of books. Same
         verdict the repair path reaches from the ledger probe, reached here from
         the insert's own return. */
      if (!stageConflict) stageConflict = stageConflictIn(inserted, bookSnapshot, ["TDOC-"]);
    }

    /* ─── Second leg: COGS on a sale (Ben "go" 2026-06-15) ───
       A sale (SI) books the revenue pair above at sale value; here we ALSO
       expense the cost of goods and relieve the asset they came from, at COST:
         • SI descended from a consignment CO → Dr COGS / Cr MEMO-OUT (clears the
           memo position the CO opened — the CO posted it at this same cost).
         • SI of inventory goods            → Dr COGS / Cr INV.
       Fires ONLY when a real cost basis exists (costTotal > 0). No cost
       (diamonds today) → revenue-only, the honest pre-existing gap — never a
       fabricated COGS. Distinct transaction_id so reverseDocumentCascade (which
       deletes every txn id for the doc) unwinds it on a void.

       Posted on a REPAIR run too, not only on a fresh commit: this leg used to
       live inside the "fresh commit" branch, so a document whose COGS leg had
       failed could never get one — the repair posted VAT, reported success and
       cleared the flag with the cost of goods still unbooked. */
    if (cogsMissing) {
      if (stageConflict) {
        /* Refused, not failed: see the conflict check above. */
        missing.push("cogs");
      } else {
        const cogsPair = glForDocCogs(doc.entity, fromMemo);
        const cogsFields: Omit<EntryDraft, "direction" | "account_code"> = {
          ...baseFields,
          amount: costTotal,
          currency: bookCurrency as EntryDraft["currency"],
          data: { ...baseFields.data, cascadeReasoning: cogsPair.reasoning },
        };
        const cogsTxnId = `TCOGS-${docRef}`.slice(0, 32);
        /* Isolated: the revenue pair already posted. If the supplementary COGS
           leg fails, don't fail (or retry-skip) the whole cascade — that would
           mislabel a booked sale as "cascade failed". It is reported as a
           MISSING leg instead, which keeps the doc's Retry reachable. */
        try {
          const cogsRows = await createEntryPair(
            { ...cogsFields, direction: "debit", account_code: cogsPair.debit },
            { ...cogsFields, direction: "credit", account_code: cogsPair.credit },
            /* bookSnapshot — the document's own pin, the same book the gross
               pair above was posted into. Never a colour read back off the
               ledger: that reads the column DEFAULT as if it were a decision. */
            { eventDate, transactionId: cogsTxnId, claimFirst: true, isBlue: bookSnapshot },
          );
          /* Same validation the ledger probe runs, on the rows this call handed
             back — because under claim-first they are not necessarily the rows
             we just wrote. An already-claimed TCOGS id returns the PRE-EXISTING
             pair, which the blind-probe path (the probe threw) never saw and
             which can be in the other book. Refused, not "posted": the cost of
             goods for THIS document is not on its own book. */
          const cogsConflict = stageConflictIn(cogsRows, bookSnapshot, ["TCOGS-"]);
          if (cogsConflict) {
            stageConflict = stageConflict ?? cogsConflict;
            missing.push("cogs");
            legErrors.push(`COGS leg: ${cogsConflict.detail}`);
          }
        } catch (cogsErr: unknown) {
          const m = cogsErr instanceof Error ? cogsErr.message : String(cogsErr);
          console.warn(`[documentCascade] COGS leg failed for ${docRef} (revenue posted):`, m);
          missing.push("cogs");
          legErrors.push(`COGS leg: ${m}`);
        }
      }
    }

    /* ─── Third leg: VAT reclassification (audit 2026-07-25) ───
       The pair above posts at the GROSS document amount, so before this leg
       existed the VAT portion sat inside revenue (a sale) or inside stock cost
       (a purchase): revenue was overstated by the full VAT, the VAT-payable
       account was never credited, input VAT was never reclaimable, and a VAT
       return could not be derived from the ledger at all.

       This leg moves ONLY the VAT portion onto the tax accounts, leaving the
       gross pair untouched — so AR and AP still carry the gross the customer
       or supplier actually owes, which is correct.

       Fires only when the doc carries a real VAT amount. Reverse-charge,
       export, zero-rated AND margin-scheme docs all resolve to a zero effective
       rate upstream (draftDocumentStore forces it), so they carry vatAmount 0
       and post nothing here — margin VAT is implicit on the invoice and is NOT
       booked today. Its own transaction_id, and it inherits baseFields.document_id, so
       reverseDocumentCascade (which deletes every txn id linked to the doc)
       unwinds it on a void along with everything else.

       Both ways of not posting — the not-sane refusal and a thrown insert —
       leave the doc with its VAT still inside revenue / stock, so both surface
       to the caller as a non-success outcome. Reporting "fired" here is what
       made the repair path unreachable: the commit resolver cleared
       books-out-of-sync, so the Retry badge that is the repair's ONLY caller
       never appeared. */
    const vatTxnId = `TVAT-${docRef}`.slice(0, 32);
    let vatLegPosted = false;
    let vatLegError: string | null = null;
    if (vatMissing && !vatSane) {
      vatLegError = `vatAmount ${vatAmount} is not sane against amount ${doc.amountNum}`;
      console.warn(
        `[documentCascade] VAT leg SKIPPED for ${docRef}: ${vatLegError} — revenue/stock still carries the VAT.`,
      );
    }
    if (vatMissing && stageConflict) {
      /* Refused, not failed — the gross pair this leg would join is in the
         other book from the one this document is pinned to, or there are two of
         them and no way to tell which one this leg belongs to. */
      vatLegError = stageConflict.detail;
    } else if (vatMissing && vatPair && vatSane) {
      const vatFields: Omit<EntryDraft, "direction" | "account_code"> = {
        ...baseFields,
        amount: vatAmount,
        description: `${description} — VAT`,
        /* Same currency as the gross pair — the VAT is a slice of that amount,
           never a separately-denominated figure. */
        currency: primaryCurrency,
        data: {
          ...baseFields.data,
          cascadeReasoning: vatPair.reasoning,
          vatRate: doc.vatRate ?? null,
          vatRegime: doc.vatRegime ?? "standard",
          grossAmount: doc.amountNum ?? null,
        },
      };
      /* Isolated like the COGS leg: the gross pair has already posted. Failing
         the whole cascade here would mislabel a booked sale as "cascade failed"
         and leave the document looking un-posted when it is not. So don't throw
         — record that the leg is missing and report it as "partial" below, which
         keeps the books-out-of-sync badge (and its Retry) on the document. */
      try {
        const vatRows = await createEntryPair(
          { ...vatFields, direction: "debit", account_code: vatPair.debit },
          { ...vatFields, direction: "credit", account_code: vatPair.credit },
          /* The document's pinned book, explicitly — the same one the gross and
             COGS legs used. A VAT leg posted into the OTHER book would split one
             transaction across two sets of books and still clear the
             books-out-of-sync warning; a leg that FOLLOWED a contradicting gross
             pair is refused above rather than posted. */
          { eventDate, transactionId: vatTxnId, claimFirst: true, isBlue: bookSnapshot },
        );
        /* Same validation the ledger probe runs, on the rows this call handed
           back: under claim-first an already-claimed TVAT id returns the
           PRE-EXISTING pair, which the blind-probe path never saw and which can
           sit in the other book. "Rows came back" is not "this document's VAT
           is on this document's book". */
        const vatConflict = stageConflictIn(vatRows, bookSnapshot, ["TVAT-"]);
        if (vatConflict) {
          stageConflict = stageConflict ?? vatConflict;
          vatLegError = vatConflict.detail;
        } else {
          /* "Posted" means rows exist on the books — either just inserted or
             already there under this TVAT claim (createEntryPair returns the
             pre-existing pair rather than double-posting). An empty return is
             not proof of anything, so it counts as NOT posted. */
          vatLegPosted = vatRows.length > 0;
          if (!vatLegPosted) {
            vatLegError = "VAT leg insert returned no rows";
            console.warn(`[documentCascade] VAT leg for ${docRef}: ${vatLegError}`);
          }
        }
      } catch (vatErr: unknown) {
        vatLegError = vatErr instanceof Error ? vatErr.message : String(vatErr);
        console.warn(
          `[documentCascade] VAT leg failed for ${docRef} (gross pair posted — revenue/stock still carries the VAT):`,
          vatLegError,
        );
      }
    }

    if (vatMissing && !vatLegPosted) {
      missing.push("vat");
      legErrors.push(`VAT leg: ${vatLegError ?? "did not post"}`);
    }
    if (stageConflict) {
      /* Never silent, even when nothing supplementary was owed: a document
         whose rows sit in a different book from its own pin — or that carries
         two of the same stage — is an anomaly someone has to look at. */
      console.warn(
        `[documentCascade] ${stageConflict.reason} on ${docRef}: ${stageConflict.detail} — ` +
          (missing.length > 0
            ? `refused to post: ${missing.join(", ")}.`
            : "no supplementary leg was owed; reported as partly posted so the anomaly keeps its badge."),
      );
    }

    /* ─── Honest outcome ───
       Success is "every leg this document owes is on the books" — nothing
       weaker, and never "the leg I happened to try". A repair run writes only
       the absent legs, so if one of them didn't land the run may have written
       ZERO rows; reporting success there clears the books-out-of-sync flag and
       toasts "Books synced" over a document whose VAT is still buried in
       revenue (the corrupt-vatAmount case: vatAmount 1200 on a 1000 document
       fails vatSane, so nothing posts at all). Equally, a fresh commit whose
       gross pair landed but whose supplementary leg did not is partly posted,
       not posted: the flag must stay, because the repair path has exactly one
       caller — the Retry that flag puts on the document. */
    /* A DETECTED CONFLICT NEVER REACHES A SUCCESS RETURN — the same rule the
       already-cascaded exit above now obeys, applied to the other end. A run
       that owed nothing supplementary (or whose legs all landed) but found the
       rows in the wrong book, or in two groups, used to fall through to
       "fired": the console got a warning ending "nothing refused", and the
       resolver cleared books-out-of-sync on a document nobody would look at
       again. Partly-posted keeps the badge and the Retry, which is the only
       route back to the anomaly. */
    if (missing.length > 0 || stageConflict) {
      return {
        status: "partial",
        transactionId,
        missing,
        ...(stageConflict ? { anomaly: stageConflict.reason } : {}),
        error:
          stageConflict?.detail ??
          (legErrors.length > 0 ? legErrors.join("; ") : "a required leg did not post"),
      };
    }
    return { status: "fired", transactionId };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[documentCascade] create failed:", msg);
    return { status: "failed", error: msg };
  }
}

/* Plain-English mapping for the void RPC's `void:<reason>` error codes
   (void-reversing-entries migration, 2026-07-27). The RPC is the single
   source of truth for WHETHER a void is allowed; this only translates its
   verdict into words an operator reads in the toast. Falls through to the
   raw message for anything unrecognized (defensive — a future migration
   round can add a reason here without ever going silent in the meantime). */
function describeVoidRefusal(rawMessage: string): string {
  const code = rawMessage.match(/void:([a-z-]+)(\(([^)]*)\))?/)?.[0] ?? "";
  const detail = rawMessage.match(/void:[a-z-]+\(([^)]*)\)/)?.[1];
  if (code.startsWith("void:not-authorized")) return "you don't hold the void authority — ask an admin to grant it";
  if (code.startsWith("void:requires-full-book-access")) return "you don't have full (red-book) access to this company";
  if (code.startsWith("void:document-not-found")) return "the document couldn't be found — it may have moved or synced differently than expected";
  if (code.startsWith("void:not-voidable")) return `the document isn't in a voidable state (${detail ?? "not committed"})`;
  if (code.startsWith("void:suspect-listed")) return `this document was flagged by the legacy cleanup sweep (${detail ?? "unreviewed legacy reversal"}) — an admin needs to clear it before this can void`;
  if (code.startsWith("void:items-in-custody")) return `some items this document created have moved on (${detail ?? "in custody elsewhere"}) — resolve their custody first`;
  if (code.startsWith("void:period-locked-today")) return "today's accounting period is closed — reopen it, or ask an admin to";
  if (code.startsWith("void:payments-exist")) return "this document has a payment posted — voiding a paid document isn't supported yet; use a credit note instead";
  if (code.startsWith("void:payment-recorded-offledger")) return "this document was marked paid outside the ledger — voiding a paid document isn't supported yet; use a credit note instead";
  if (code.startsWith("void:retail-payment-confirmed")) return "a retail payment confirmation exists for this document — voiding a paid document isn't supported yet; use a credit note instead";
  if (code.startsWith("void:payment-attempt-unreconciled")) return "an unreconciled payment attempt exists for this document — resolve it before voiding";
  if (code.startsWith("void:paid-status-in-history")) return "this document's history shows it once reached a paid/closed state — voiding a paid document isn't supported yet; use a credit note instead";
  if (code.startsWith("void:cross-entity-rows")) return "some of this document's accounting entries sit in another company — a data fault that needs resolving before voiding";
  if (code.startsWith("void:unprovable-orphans")) return `some accounting entries can't be proven to belong only to this document (${detail ?? "ambiguous"}) — an admin needs to link them explicitly first`;
  if (code.startsWith("void:legacy-reversals-present")) return "an older, unlinked reversal already exists for this document's entries — an admin needs to review it before this can void";
  if (code.startsWith("void:unrecognized-rows")) return "this document has accounting entries in an unexpected shape — an admin needs to look before this can void";
  if (code.startsWith("void:unbalanced-group")) return `this document's postings don't balance (${detail ?? "debits ≠ credits"}) — a data fault that needs resolving before voiding`;
  if (code.startsWith("void:reason-required")) return "a reason is required to void a document";
  if (code.startsWith("void:invalid-entity")) return "invalid company for this document";
  if (code.startsWith("void:feature-disabled")) return "voiding isn't enabled yet";
  return rawMessage;
}

/* Reverse: the void RPC, atomically — replaces the old destructive
   delete-first path entirely (void-reversing-entries migration,
   2026-07-27). The server locks every accounting_entries row linked to
   this document, inserts a row-for-row reversing mirror for each (lineage
   stamped, book inherited per row), and sets the document's terminal
   reversed state — all in ONE transaction, or nothing changes at all.
   `deleteEntryPair` and the whole delete-loop this function used to run are
   GONE; a stale client still holding old code is refused server-side
   regardless (the entries table's cascade-delete guard trigger refuses any
   authenticated delete of a document-linked or stage-prefixed row,
   unconditionally, forever — see the migration).

   No-uuid docs get an HONEST FAILURE, never a silent skip: a document that
   genuinely needs its GL reversed but has no synced record id to reverse
   against is a real problem, not a no-op — the caller must sync it first. */
export async function reverseDocumentCascade(doc: DocLike, reason: string): Promise<CascadeResult> {
  if (!doc.uuid) {
    return {
      status: "failed",
      error: "this document has no synced record id (uuid) to reverse against — sync it, then void again",
    };
  }
  const trimmedReason = (reason ?? "").trim();
  if (!trimmedReason) {
    return { status: "failed", error: "a reason is required to void a document" };
  }
  /* RESOLVED CONFLICT, 2026-07-27 rebase: a parallel session ALSO built a
     server-side void RPC while this build was in flight — theirs,
     `void_document_cascade`, is a hardened version of the OLD mechanism
     (still a DELETE, just atomic + entity-sight-checked instead of the
     client loop). Ben's ruling on this plan is explicit: "THIS PLAN'S
     SESSION BUILDS IT" — the reversing-entries rebuild, not a hardened
     delete. void_document_reversing (this migration) wins: it never
     destroys history, mirrors instead of deletes, and is what the 29-round
     gate actually specified. Their void_document_cascade function may
     still be deployed on dev — calling it now fails closed regardless,
     because this migration's cascade-delete guard trigger refuses any
     authenticated DELETE of a document-linked row unconditionally, so it
     cannot silently resurrect the destructive path even if something still
     calls it. Flagged in the HANDOFF as a cleanup item (drop the now-dead
     function), not solved here — removing another session's landed
     migration is out of this build's scope. */
  try {
    const result = await voidDocumentReversing(doc.uuid, doc.entity, trimmedReason);
    if (result.already) {
      return { status: "skipped", reason: "already-reversed" };
    }
    if (result.reversed_rows === 0) {
      return { status: "skipped", reason: "no-cascade-to-reverse" };
    }
    return { status: "fired", transactionId: result.reversal_txn_ids.join(",") };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { status: "failed", error: describeVoidRefusal(msg) };
  }
}

/* ─── Payment-time cascade (deep-audit gap #5, 2026-05-21) ───
   The commit cascade books the receivable/payable (AR↔Sales on a sale,
   Inventory↔AP on a purchase). Recording a payment used to only flip the
   doc's status to "Paid" — the receivable was never cleared, so AR/AP
   ledgers overstated forever. This settles it:
     • Sale side (SI / PF): debit Bank, credit AR  — the customer paid us.
     • Purchase side (PI / PS): debit AP, credit Bank — we paid the supplier.
   Other subtypes have no AR/AP to settle → skipped.

   Settlement account: invoice money moves by BANK transfer, and bank-account
   entries are what reconciliation matches against a statement — so a receipt
   settles through the entity's bank account by default. A genuine cash-in-hand
   receipt is booked to the cash account via opts.settlementAccount (the caller
   offers "received in cash?"). Event date: a receipt posts on the day the money
   MOVED — today — not the invoice's own date, or the cash lands in the wrong
   (possibly closed) period; caller may pass an explicit paymentDateISO.
   transaction_id is TPAY-<docRef> so it never collides with the TDOC-<docRef>
   commit pair, and re-recording a payment that already posted short-circuits. */
export async function cascadeDocumentPayment(
  doc: DocLike,
  paymentAmount?: number,
  opts?: { settlementAccount?: string; paymentDateISO?: string; retry?: boolean },
): Promise<CascadeResult> {
  const amount = paymentAmount ?? doc.amountNum ?? 0;
  if (!amount || amount <= 0) {
    return { status: "skipped", reason: "no-amount" };
  }

  const isReceivable = doc.subtype === "SI" || doc.subtype === "PF";
  const isPayable = doc.subtype === "PI" || doc.subtype === "PS";
  if (!isReceivable && !isPayable) {
    return { status: "skipped", reason: `no-payment-cascade-for-${doc.subtype}` };
  }

  const settlement =
    opts?.settlementAccount ?? settlementAccountForReceipt(doc.entity, doc.amountCurrency ?? "EUR");
  const pair = isReceivable
    ? { debit: settlement, credit: arTradeAccountForEntity(doc.entity), reasoning: "payment-received" }
    : { debit: apTradeAccountForEntity(doc.entity), credit: settlement, reasoning: "payment-made" };

  const documentUuid =
    doc.uuid ?? (doc.doc ? await lookupDocumentUuid(doc.doc, doc.entity) : null);
  const counterpartyContactUuid = doc.contactId
    ? await lookupContactUuid(doc.contactId)
    : null;

  const docRef = doc.doc ?? doc.id ?? "—";
  const payTxnId = `TPAY-${docRef}`.slice(0, 32);

  /* Idempotency — skip if this doc already has a payment pair. Same
     partial-sight invariant as the commit stage: on a RETRY, an empty
     TPAY probe under partial book sight (or a failed probe, or no server
     identity at all) is never trusted — a red payment pair hidden by RLS
     would be re-posted. First fires keep today's leniency. */
  const payRetry = !!opts?.retry;
  if (payRetry && !documentUuid) {
    return {
      status: "failed",
      error: "can't verify earlier payment postings (document has no server identity) — not re-posting blind",
    };
  }
  if (documentUuid) {
    try {
      /* Same sight bracket as the commit stage — see the comment there. */
      const sightBefore = payRetry ? await fetchLiveBookSight(doc.entity) : "sighted";
      const existing = await fetchEntriesByDocument(documentUuid);
      if (hasStagePair(existing, "TPAY-")) {
        return { status: "skipped", reason: "already-paid-cascaded" };
      }
      const sightAfter = payRetry ? await fetchLiveBookSight(doc.entity) : "sighted";
      const fullSight = sightBefore === "sighted" && sightAfter === "sighted";
      if (!mayConcludeNoCascade(payRetry, fullSight)) {
        const unverified = sightBefore === "unverified" || sightAfter === "unverified";
        return {
          status: "failed",
          error: unverified
            ? "couldn't verify your book access just now — nothing was posted; try again"
            : `needs full-book access for ${doc.entity.toUpperCase()} — an earlier payment posting may be outside your view`,
        };
      }
    } catch (err) {
      if (payRetry) {
        const m = err instanceof Error ? err.message : String(err);
        return { status: "failed", error: `couldn't verify earlier payment postings (${m}) — not re-posting blind` };
      }
      console.warn("[documentCascade] payment idempotency check failed (non-fatal):", err);
    }
  }

  const eventDate = opts?.paymentDateISO || localTodayISO();
  const baseFields: Omit<EntryDraft, "direction" | "account_code"> = {
    entity: doc.entity,
    type: "journal_auto",
    amount,
    currency: (doc.amountCurrency ?? "EUR") as EntryDraft["currency"],
    description:
      `${doc.subtype} payment — ${docRef}` +
      (doc.contact ? ` (counterparty: ${doc.contact})` : ""),
    document_id: documentUuid ?? null,
    stone_id: null,
    counterparty_contact_id: counterpartyContactUuid,
    status: "posted",
    data: {
      cascadeReasoning: pair.reasoning,
      legacyDocId: doc.id,
      legacyDocRef: docRef,
      legacyContactId: doc.contactId,
    },
  };

  try {
    const inserted = await createEntryPair(
      { ...baseFields, direction: "debit", account_code: pair.debit },
      { ...baseFields, direction: "credit", account_code: pair.credit },
      { eventDate, transactionId: payTxnId, claimFirst: true },
    );
    return { status: "fired", transactionId: inserted[0]?.transaction_id ?? "—" };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[documentCascade] payment create failed:", msg);
    return { status: "failed", error: msg };
  }
}
