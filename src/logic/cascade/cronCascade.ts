/* Cron cascade — Phase 13 of accounting-redesign.
 *
 * Two periodic jobs that fire entries without per-doc user action:
 *
 *   1. Interest accrual — per-contact: only contacts with interest
 *      ENABLED (Money tab → Payment Terms → Edit) accrue, at their saved
 *      monthly rate, once past their saved terms days. Contacts without
 *      saved settings accrue nothing (interest is opt-in, default OFF).
 *      The math + the delta-vs-posted cadence guarantee live in
 *      interestAccrualEngine.ts (one engine; the customer statement and
 *      the GL can't disagree, and re-runs never double-charge).
 *      Operator clicks "Run interest accrual now" in Settings →
 *      Records → Period Processes. Locked entries on commit.
 *
 *   2. FX revaluation — non-USD balances mark-to-market against
 *      current rates. Daily ish; operator clicks "Run FX revaluation"
 *      and confirms. Locked entries on commit.
 *
 * v1 = manual triggers. v2 = a nightly scheduler — still deferred, and
 * gated on the 2026-06-10 locked decision (no scheduler before delta
 * posting; this engine satisfies the precondition, the wiring itself
 * stays a deliberate decision in locked-decisions.md).
 *
 * Both functions return a CronPreview first (no DB writes), then the
 * caller calls `commit*` with the preview to actually fire entries.
 * This gives the operator a "preview → confirm → commit" UX matching
 * the brief.
 */

"use client";

import { supabase } from "@/lib/supabase/client";
import {
  createEntryPair,
  type EntryDraft,
} from "@/lib/supabase/accountingEntriesRepo";
import {
  glForInterestAccrual,
  glForFxRevaluation,
  bankAccountForFx,
} from "@/logic/cascade/glAccountMap";
import {
  sumPostedFxByCurrency,
  FX_REASONING,
  FX_POSTING_RATES,
} from "@/logic/cascade/fxRevaluationEngine";
import { round2 } from "@/lib/money/round2";
import {
  computeInterestPostings,
  loadInterestSettings,
  fetchEntityArRows,
  resolveMissingContactNames,
  accrualTodayISO,
  buildInterestEntryFields,
  INTEREST_REASONING,
  type AccrualPosting,
} from "@/logic/cascade/interestAccrualEngine";

export type InterestRow = {
  contactUuid: string | null;
  contactId: number | undefined;   // legacy id
  contactName: string;
  openBalance: number;             // outstanding principal (statement basis)
  currency: "EUR" | "USD" | "GBP" | "AED";
  daysOverdue: number;             // oldest still-open invoice
  monthlyRate: number;             // the contact's own rate (fraction, e.g. 0.01 = 1%)
  interestAccrued: number;         // lifetime accrued to today (statement engine)
  interestPosted: number;          // already on the GL from prior runs
  interestAmount: number;          // the DELTA this run posts
  reasoning: string;
};

export type FxRow = {
  currency: "EUR" | "GBP" | "AED";
  nativeBalance: number;
  postingRate: number; // weighted-avg rate at which the balance was acquired
  currentRate: number; // today's rate vs USD
  usdEquivAtPosting: number;
  usdEquivNow: number;
  unrealizedDelta: number; // FULL mark-to-market position: positive = gain, negative = loss
  alreadyPosted: number;   // net USD gain/loss prior revaluations already booked
  deltaToPost: number;     // the INCREMENT this run posts = unrealizedDelta − alreadyPosted
};

export type CronPreview = {
  kind: "interest" | "fx";
  entity: "br" | "oj" | "gd";
  rows: InterestRow[] | FxRow[];
  /** ALL rows in the preview (every non-USD balance for FX) — the admin
   *  Period-Processes table renders each one. */
  totalEntries: number;
  totalValueUsdEquiv: number;
  /** What the run will ACTUALLY post: FX skips sub-cent incremental deltas, so
   *  this is ≤ totalEntries. The Team accrual card headlines from THIS so it
   *  never claims a run that would post nothing (ship-gate #5). For interest
   *  (no skip) it equals totalEntries. */
  postableEntries: number;
  postableValueUsdEquiv: number;
  generatedAt: string;
};

/* ─── Interest accrual ─── */

/* Both the preview and the commit build rows the same way: the shared
   accrual engine statements every opted-in contact (per-invoice FIFO,
   daily accrual — identical to the customer statement) and returns the
   DELTA vs interest already posted. See interestAccrualEngine.ts for
   the cadence guarantees (repeat runs post zero, no compounding). */
/* The accrual engine's raw postings — what actually gets committed. The commit
   posts these through buildInterestEntryFields (the shared read-back contract);
   the preview maps them to InterestRow for the operator's confirm table. */
async function buildInterestPostings(entity: "br" | "oj" | "gd"): Promise<AccrualPosting[]> {
  const sb = supabase();
  const settingsByKey = await loadInterestSettings(sb);
  const arRows = await fetchEntityArRows(sb, entity);
  const asOf = accrualTodayISO();
  return resolveMissingContactNames(
    sb,
    computeInterestPostings({ entity, arRows, settingsByKey, asOf }),
  );
}

function postingToInterestRow(p: AccrualPosting, asOf: string): InterestRow {
  return {
    contactUuid: p.contactUuid,
    contactId: p.legacyContactId,
    contactName: p.contactName,
    openBalance: p.openPrincipal,
    currency: p.currency,
    daysOverdue: p.daysOverdue,
    monthlyRate: p.monthlyRate,
    interestAccrued: p.interestAccrued,
    interestPosted: p.interestPosted,
    interestAmount: p.interestDelta,
    reasoning: `interest-accrual-to-${asOf}`,
  };
}

async function buildInterestRows(entity: "br" | "oj" | "gd"): Promise<InterestRow[]> {
  const asOf = accrualTodayISO();
  const postings = await buildInterestPostings(entity);
  return postings.map((p) => postingToInterestRow(p, asOf));
}

export async function previewInterestAccrual(entity: "br" | "oj" | "gd"): Promise<CronPreview> {
  const rows = await buildInterestRows(entity);
  /* Header total only (display) — converts with the same fallback table the
     FX job uses, so GBP/AED no longer pretend to be 1:1 with USD. */
  const totalValueUsdEquiv = rows.reduce(
    (s, r) => s + r.interestAmount * (FALLBACK_RATES[r.currency] ?? 1),
    0,
  );
  return {
    kind: "interest",
    entity,
    rows,
    totalEntries: rows.length,
    totalValueUsdEquiv,
    // Interest posts every row (no sub-cent skip), so postable == total.
    postableEntries: rows.length,
    postableValueUsdEquiv: totalValueUsdEquiv,
    generatedAt: new Date().toISOString(),
  };
}

/* Fix D — idempotency check. Returns true if a cron job of the given
   reasoning already fired for this entity today. */
async function alreadyRanToday(entity: "br" | "oj" | "gd", reasoning: string): Promise<boolean> {
  /* Re-audit 2026-05-17: indexed .contains() query (GIN index from
     migration 0036) instead of fetchEntries + JS filter. O(log n)
     instead of O(N). Matches the cron route's pattern in
     src/app/api/cron/accounting/route.ts. */
  const today = accrualTodayISO();
  const { data } = await supabase()
    .from("accounting_entries")
    .select("id")
    .eq("entity", entity)
    .eq("event_date", today)
    .contains("data", { cascadeReasoning: reasoning })
    .limit(1);
  return Boolean(data && data.length > 0);
}

export type InterestCommitResult = {
  fired: number;
  attempted: number;
  /** true = the once-a-day gate tripped (another tab/session posted first). */
  alreadyRanToday: boolean;
};

export async function commitInterestAccrual(preview: CronPreview): Promise<InterestCommitResult> {
  if (preview.kind !== "interest") throw new Error("commitInterestAccrual: wrong preview kind");
  if (await alreadyRanToday(preview.entity, INTEREST_REASONING)) {
    console.warn("[cronCascade] interest accrual already ran today for", preview.entity, "— skipping");
    return { fired: 0, attempted: 0, alreadyRanToday: true };
  }
  /* The preview the operator confirmed may be stale — left open overnight,
     or another session posted in between. Deltas are computed against
     "already posted", so committing stale rows would double-charge. Rebuild
     from the live books and require an exact match; on any drift the
     operator re-runs the preview (they must confirm what will ACTUALLY post). */
  const fresh = await buildInterestPostings(preview.entity);
  const previewRows = preview.rows as InterestRow[];
  const keyOfPosting = (p: AccrualPosting) => `${p.contactUuid ?? p.legacyContactId ?? p.contactName}|${p.currency}`;
  const keyOfRow = (r: InterestRow) => `${r.contactUuid ?? r.contactId ?? r.contactName}|${r.currency}`;
  const freshByKey = new Map(fresh.map((p) => [keyOfPosting(p), p]));
  const stale =
    fresh.length !== previewRows.length ||
    previewRows.some((r) => {
      const f = freshByKey.get(keyOfRow(r));
      return !f || Math.abs(f.interestDelta - r.interestAmount) > 0.005;
    });
  if (stale) {
    throw new Error("The books changed since this preview — run the preview again.");
  }
  const today = accrualTodayISO();
  let fired = 0;
  for (const p of fresh) {
    /* Built through the SHARED buildInterestEntryFields so the description +
       data object (the engine's delta read-back contract) can never drift
       between this in-app path and the server cron route. */
    const baseFields = buildInterestEntryFields(p, preview.entity, today);
    const pair = glForInterestAccrual(preview.entity);
    try {
      await createEntryPair(
        { ...baseFields, direction: "debit", account_code: pair.debit },
        { ...baseFields, direction: "credit", account_code: pair.credit },
        { eventDate: today },
      );
      fired++;
    } catch (err) {
      console.error("[cronCascade] interest entry failed for", p.contactName, err);
    }
  }
  return { fired, attempted: fresh.length, alreadyRanToday: false };
}

/* ─── FX revaluation ─── */

/* For BR books, USD is functional currency. Non-USD bank/cash holdings
   accrue an unrealized gain/loss vs current rates.
   v1 used hardcoded rates; v2 fetches from ECB's daily reference rates
   feed at preview time (with hardcoded fallback if the fetch fails).
   AED is not in the ECB feed — manual override stays hardcoded. */
const FALLBACK_RATES: Record<string, number> = {
  EUR: 1.08,
  GBP: 1.27,
  AED: 0.27,
  USD: 1,
  USDT: 1,
};

/* Cache rates for the current process; refresh once per call. */
let rateCache: { fetchedAt: number; rates: Record<string, number> } | null = null;
const RATE_CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4h

async function fetchEcbRates(): Promise<Record<string, number>> {
  /* ECB publishes daily EUR-base reference rates as XML. We invert to
     USD-base for SPRKS (USD = functional currency for BR). AED isn't
     in the feed — falls back to the hardcoded entry below. */
  const now = Date.now();
  if (rateCache && now - rateCache.fetchedAt < RATE_CACHE_TTL_MS) {
    return rateCache.rates;
  }
  try {
    const res = await fetch("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml");
    if (!res.ok) throw new Error(`ECB feed ${res.status}`);
    const xml = await res.text();
    /* Lightweight regex parse — ECB XML structure is stable
       (<Cube currency="USD" rate="1.0850"/>). */
    const eurToUsdMatch = xml.match(/currency="USD"\s+rate="([\d.]+)"/);
    const eurToGbpMatch = xml.match(/currency="GBP"\s+rate="([\d.]+)"/);
    if (!eurToUsdMatch) throw new Error("ECB feed: no USD rate");
    const eurToUsd = parseFloat(eurToUsdMatch[1]);
    const eurToGbp = eurToGbpMatch ? parseFloat(eurToGbpMatch[1]) : 0.86;
    /* Convert ECB's EUR-base to USD-base for BR books. */
    const usdPerEur = eurToUsd; // 1 EUR = X USD
    const usdPerGbp = eurToUsd / eurToGbp; // 1 GBP = (EUR/GBP × USD/EUR)
    const rates: Record<string, number> = {
      USD: 1,
      USDT: 1,
      EUR: usdPerEur,
      GBP: usdPerGbp,
      AED: FALLBACK_RATES.AED, // not in ECB feed
    };
    rateCache = { fetchedAt: now, rates };
    return rates;
  } catch (err) {
    console.warn("[cronCascade] ECB fetch failed, using fallback rates:", err);
    return FALLBACK_RATES;
  }
}

/** Honest FX headline (ship-gate #5): commitFxRevaluation posts ONLY rows whose
 *  incremental deltaToPost clears one cent, and posts that delta — not the full
 *  cumulative unrealizedDelta. So the card counts exactly the postable rows and
 *  sums their deltaToPost. Pure + exported so it is unit-testable without the DB,
 *  and so the preview total can never drift from what the writer will do. */
export function fxPostableTotals(
  rows: readonly { deltaToPost: number }[],
): { totalEntries: number; totalValueUsdEquiv: number } {
  const postable = rows.filter((r) => Math.abs(r.deltaToPost) >= 0.01);
  return {
    totalEntries: postable.length,
    totalValueUsdEquiv: round2(postable.reduce((s, r) => s + r.deltaToPost, 0)),
  };
}

export async function previewFxRevaluation(entity: "br" | "oj" | "gd"): Promise<CronPreview> {
  const currentRates = await fetchEcbRates();
  /* Re-audit 2026-05-17 (fourth pass): server-side .like() filter so
     the query returns only asset entries (A-1xxx codes). Previously
     pulled all entries then JS-filtered with startsWith. */
  const { data: entries } = await supabase()
    .from("accounting_entries")
    .select("*")
    .eq("entity", entity)
    .like("account_code", "A-1%")
    .neq("status", "void");
  /* Sum native balances per currency. */
  const byCurrency = new Map<string, number>();
  for (const e of entries ?? []) {
    const amountNum = typeof e.amount === "string" ? parseFloat(e.amount) : (e.amount as number);
    const signed = e.direction === "debit" ? amountNum : -amountNum;
    byCurrency.set(e.currency, (byCurrency.get(e.currency) ?? 0) + signed);
  }
  /* Read back what prior revaluations already posted per native currency, so the
     preview's "to post" (deltaToPost) is the CHANGE since the last run — not the
     full cumulative gain re-posted every time (the ~N×-inflation bug). Same
     delta-vs-posted netting as the interest engine; the FX math lives in the shared
     fxRevaluationEngine (FX_POSTING_RATES + sumPostedFxByCurrency), used by the
     server cron route too, so the two can't drift. */
  const { data: priorFx } = await supabase()
    .from("accounting_entries")
    .select("account_code, direction, amount, currency, data, status")
    .eq("entity", entity)
    .contains("data", { cascadeReasoning: FX_REASONING });
  const alreadyPostedByCurrency = sumPostedFxByCurrency(
    priorFx ?? [],
    (currency) => bankAccountForFx(entity, currency),
  );
  const rows: FxRow[] = [];
  for (const [currency, balance] of byCurrency) {
    if (currency === "USD") continue; // functional currency, no reval
    if (Math.abs(balance) < 0.01) continue;
    const postingRate = FX_POSTING_RATES[currency] ?? 1;
    const currentRate = currentRates[currency] ?? 1;
    const usdEquivAtPosting = balance * postingRate;
    const usdEquivNow = balance * currentRate;
    const unrealizedDelta = round2(usdEquivNow - usdEquivAtPosting);
    const alreadyPosted = round2(alreadyPostedByCurrency.get(currency) ?? 0);
    rows.push({
      currency: currency as FxRow["currency"],
      nativeBalance: balance,
      postingRate,
      currentRate,
      usdEquivAtPosting,
      usdEquivNow,
      unrealizedDelta,
      alreadyPosted,
      deltaToPost: round2(unrealizedDelta - alreadyPosted),
    });
  }
  /* total* describe ALL non-USD balances (the Period-Processes table renders
     every one). postable* is what the run will ACTUALLY post — commit skips
     sub-cent incremental deltas — and after a prior revaluation can legitimately
     be 0/0. The Team accrual card headlines from postable* so it never claims a
     run that would post nothing (ship-gate #5); Period-Processes keeps its full
     balance view unchanged. */
  const totalValueUsdEquiv = rows.reduce((s, r) => s + r.unrealizedDelta, 0);
  const { totalEntries: postableEntries, totalValueUsdEquiv: postableValueUsdEquiv } =
    fxPostableTotals(rows);
  return {
    kind: "fx",
    entity,
    rows,
    totalEntries: rows.length,
    totalValueUsdEquiv: round2(totalValueUsdEquiv),
    postableEntries,
    postableValueUsdEquiv,
    generatedAt: new Date().toISOString(),
  };
}

export type FxCommitResult = {
  fired: number;
  /** Rows that PASSED the sub-cent filter, i.e. the run tried to post them.
   *  fired < attempted ⇒ a real per-entry failure (not a legitimate skip). */
  attempted: number;
  /** true = the once-a-day gate tripped (another tab/session posted first). */
  alreadyRanToday: boolean;
};

export async function commitFxRevaluation(preview: CronPreview): Promise<FxCommitResult> {
  if (preview.kind !== "fx") throw new Error("commitFxRevaluation: wrong preview kind");
  if (await alreadyRanToday(preview.entity, "cron-fx-revaluation")) {
    console.warn("[cronCascade] FX revaluation already ran today for", preview.entity, "— skipping");
    return { fired: 0, attempted: 0, alreadyRanToday: true };
  }
  const today = accrualTodayISO();
  let fired = 0;
  let attempted = 0;
  for (const r of preview.rows as FxRow[]) {
    /* Post only the INCREMENT since the last revaluation — not the full
       cumulative position (r.unrealizedDelta), which would re-post every run. */
    if (Math.abs(r.deltaToPost) < 0.01) continue;
    attempted++;
    const isGain = r.deltaToPost > 0;
    const amount = Math.abs(r.deltaToPost);
    const description = `FX revaluation ${r.currency} (rate ${r.postingRate} → ${r.currentRate}, ${isGain ? "gain" : "loss"})`;
    const baseFields: Omit<EntryDraft, "direction" | "account_code"> = {
      entity: preview.entity,
      type: "journal_auto",
      amount,
      currency: "USD",
      description,
      status: "posted",
      data: {
        cascadeReasoning: "cron-fx-revaluation",
        currency: r.currency,
        nativeBalance: r.nativeBalance,
        postingRate: r.postingRate,
        currentRate: r.currentRate,
        revalPeriod: today,
      },
    };
    /* Fix #2: pull bank account + FX gain/loss pair from the shared
       map. Concentrating the entity-aware GL routing in one helper
       means cronCascade and the server cron route can't drift. */
    const bankAccount = bankAccountForFx(preview.entity, r.currency);
    const pair = glForFxRevaluation(preview.entity, isGain, bankAccount);
    try {
      await createEntryPair(
        { ...baseFields, direction: "debit", account_code: pair.debit },
        { ...baseFields, direction: "credit", account_code: pair.credit },
        { eventDate: today },
      );
      fired++;
    } catch (err) {
      console.error("[cronCascade] FX entry failed for", r.currency, err);
    }
  }
  return { fired, attempted, alreadyRanToday: false };
}
