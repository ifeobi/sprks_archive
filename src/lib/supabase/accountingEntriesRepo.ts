/* Accounting entries repository — the universal `accounting_entries`
   table from 0017_accounting_universal_fabric.sql. Atlas port:
   every financial event is a paired debit + credit row sharing a
   transaction_id, with cross-cutting nullable links to stone,
   parcel, document, counterparty, bank/cash/crypto location, and
   GL account.

   Pair invariant: every business event writes two rows (debit +
   credit) via createEntryPair. Reads can fetch one or both halves.
   Deletes wipe both halves of a pair atomically. */

"use client";

import { supabase, rpcError } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { fetchAllRows } from "@/lib/supabase/paged";
import { localTodayISO } from "@/lib/time/localDay";
import { withBlueScope } from "@/lib/mode/blueScope";
import { stampMode } from "@/lib/mode/stampMode";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import { evaluateClaimGate } from "@/lib/supabase/claimAndPost";
import { UnverifiedPostError } from "@/logic/accounting/postOutcome";

/** The three legal entities, each with its own books. Declared here rather than
    imported from `@/data/*` so the repo layer stays free of the seed modules —
    structurally identical to DocEntity / AcctEntity, so callers pass either.
    Every helper that touches a single company's rows takes this, never a bare
    `string`: the entity is half the key, and a typo'd one silently matches
    nothing (audit 2026-07-26). */
export type EntityCode = "br" | "oj" | "gd";

/** Row shape as returned by Postgres — snake_case columns. */
export type AccountingEntryRow = {
  id: string;
  legacy_id: string | null;
  entity: EntityCode;
  type: "bank" | "cash" | "crypto" | "journal_manual" | "journal_auto";
  direction: "debit" | "credit";
  transaction_id: string;
  event_date: string;
  posted_at: string;
  amount: string;
  currency: "EUR" | "USD" | "GBP" | "AED";
  account_code: string;
  description: string;
  counterparty_contact_id: string | null;
  stone_id: string | null;
  parcel_id: string | null;
  document_id: string | null;
  bank_account_id: string | null;
  cash_box_id: string | null;
  crypto_wallet_id: string | null;
  reconciled: boolean;
  status: "matched" | "unmatched" | "exception" | "posted" | "void";
  locked: boolean;
  fx_rate: string | null;
  /* Lineage (void-reversing-entries, 2026-07-27 migration): set on a
     reversing row to the id of the original it reverses. A row is a
     reversal iff this is non-null; a row IS reversed iff some OTHER row's
     reversal_of points at it — always derived, never a separate flag. */
  reversal_of: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  modified_by: string | null;
  /* Dual-book flag (migration 0120, default true = official/blue). Optional in
     the type because most object literals don't set it (the DB default applies);
     list reads that need it must include is_blue in their select (LIST_COLUMNS). */
  is_blue?: boolean;
};

/** UI-friendly shape — same fields, numeric amounts unboxed. */
export type AccountingEntry = Omit<AccountingEntryRow, "amount" | "fx_rate"> & {
  amount: number;
  fxRate: number | null;
};

function rowToEntry(row: AccountingEntryRow): AccountingEntry {
  return {
    ...row,
    amount: parseFloat(row.amount),
    fxRate: row.fx_rate ? parseFloat(row.fx_rate) : null,
  };
}

/** Optional filter shape for list fetches. */
export type EntryFilter = {
  entity?: EntityCode;
  type?: AccountingEntryRow["type"];
  status?: AccountingEntryRow["status"];
  fromDate?: string;
  toDate?: string;
  /* Blue/red dual-book scope. Omitted / false = show everything (red, the
     superset — preserves prior behaviour for callers that don't pass it).
     true = official mode → only is_blue=true rows. Pass the live
     useOfficialMode() flag. accounting_entries.is_blue IS the dual-book
     flag (migration 0120, default true = official). */
  official?: boolean;
};

/* List/aggregation reads do NOT need the full `data` jsonb. Serialising that
   blob for the whole table was the accounting fetch-timeout (measured 2026-06-25:
   select(*) of ~1200 rows = 18-28s and aborted at 15s; dropping the blob ≈ halves
   the payload). We fetch the real columns + ONLY the three data subkeys any list
   consumer actually reads — legacyAccountId / legacyCashBoxId / legacyWalletId
   (fallback ids the Bank/Cash/Crypto ledgers use when the FK column is null) —
   then reconstruct a minimal `data`. The scoped fetchers below keep select(*) so
   the write/merge path (updateEntryPair, via readEntityEntriesOrThrow) still
   round-trips the full blob. */
const LIST_COLUMNS =
  "id,legacy_id,entity,type,direction,transaction_id,event_date,posted_at,amount," +
  "currency,account_code,description,counterparty_contact_id,stone_id,parcel_id," +
  "document_id,bank_account_id,cash_box_id,crypto_wallet_id,reconciled,status,locked,is_blue," +
  "reversal_of," +
  "fx_rate,created_at,updated_at," +
  "la:data->>legacyAccountId,lc:data->>legacyCashBoxId,lw:data->>legacyWalletId," +
  /* Bank/recon list consumers read these three out of the data blob too: the
     real reconciliation status (the top-level status column is hardcoded
     "posted" on write), the human bank Ref, and the counterparty link. Without
     them every supabase bank row read back as "posted" — status filters matched
     nothing and the unmatched/exception attention counts were always 0. */
  "st:data->>status,lr:data->>legacyRef,lci:data->>legacyContactId";

/* ─── Shared range-paging loop for the list fetchers ──────────────────────────
   Supabase caps a single response at ~1000 rows (PostgREST max-rows on this
   stack), so any list read that can outgrow one page MUST page: the BR journal
   alone is ~1,224 rows (measured 2026-07-07) and the old unpaged fetchEntries
   silently truncated it — Journal/Statements computed money totals on the
   newest 1000 rows only. One loop serves both paged fetchers below so a future
   paging fix can't land in one and miss the other (exactly how this bug
   happened: fetchEntriesByContact got paging first, fetchEntries didn't).

   Contract for makeQuery(from, to):
   - Build a FRESH query per call — supabase builders are single-shot; reusing
     one across .range() calls mutates shared state.
   - End the order chain with the `id` tiebreaker so the sort is TOTAL —
     otherwise rows tied on the visible sort keys reorder between page
     requests and the seams dupe or skip rows even on an unchanged table.
   - Sample any mutable scope (e.g. the blue/red mode) ONCE before the loop,
     never inside makeQuery via a live read — a mid-fetch flip would mix two
     books in one result.

   Writes landing BETWEEN page requests can still shift offsets: `seen` drops
   any row served twice (a dupe would double-count money), and subscribed
   consumers refetch on the realtime tick, so a transient skip self-heals.
   Stop condition assumes server max-rows >= PAGE (true here: 1000). */
async function fetchAllEntryPages(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  makeQuery: (from: number, to: number) => any,
): Promise<Record<string, unknown>[]> {
  // Shared drain (src/lib/supabase/paged.ts). Dedupe-by-id, the id-null loud-fail
  // and the 500k runaway backstop all live there now; this file keeps only the
  // makeQuery contract documented above (fresh query per page, id tiebreaker,
  // official mode sampled once by the callers below).
  return fetchAllRows<Record<string, unknown>>(makeQuery, { label: "accounting" });
}

export async function fetchEntries(filter: EntryFilter = {}, signal?: AbortSignal): Promise<AccountingEntry[]> {
  /* Sample the dual-book scope ONCE for the whole fetch. readOfficialMode()
     reads mutable state; re-reading it per page could mix official and
     unofficial rows in one result if the operator flips the view mid-fetch.
     Defaulting here (not per caller) keeps every list read on the operator's
     live blue/red view; an explicit filter.official still wins. */
  const official = filter.official ?? readOfficialMode();
  const raw = await fetchAllEntryPages((from, to) => {
    let q = supabase().from("accounting_entries").select(LIST_COLUMNS);
    if (filter.entity) q = q.eq("entity", filter.entity);
    if (filter.type) q = q.eq("type", filter.type);
    if (filter.status) q = q.eq("status", filter.status);
    if (filter.fromDate) q = q.gte("event_date", filter.fromDate);
    if (filter.toDate) q = q.lte("event_date", filter.toDate);
    q = withBlueScope(q, official);
    if (signal) q = q.abortSignal(signal);
    return q
      .order("event_date", { ascending: false })
      .order("posted_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
  });
  return raw.map((r) => {
    const { la, lc, lw, st, lr, lci, ...rest } = r;
    const reconstructed = {
      ...rest,
      data: {
        ...(la != null ? { legacyAccountId: la } : {}),
        ...(lc != null ? { legacyCashBoxId: lc } : {}),
        ...(lw != null ? { legacyWalletId: lw } : {}),
        ...(st != null ? { status: st } : {}),
        ...(lr != null ? { legacyRef: lr } : {}),
        ...(lci != null ? { legacyContactId: lci } : {}),
      },
    };
    return rowToEntry(reconstructed as AccountingEntryRow);
  });
}

export async function fetchEntriesByTransactionId(transactionId: string, signal?: AbortSignal): Promise<AccountingEntry[]> {
  let q = supabase()
    .from("accounting_entries")
    .select("*")
    .eq("transaction_id", transactionId)
    .order("direction", { ascending: true });
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
}

export async function fetchEntriesByStone(stoneId: string, signal?: AbortSignal): Promise<AccountingEntry[]> {
  let q = supabase()
    .from("accounting_entries")
    .select("*")
    .eq("stone_id", stoneId)
    .order("event_date", { ascending: false });
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
}

export async function fetchEntriesByParcel(parcelId: string, signal?: AbortSignal): Promise<AccountingEntry[]> {
  let q = supabase()
    .from("accounting_entries")
    .select("*")
    .eq("parcel_id", parcelId)
    .order("event_date", { ascending: false });
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
}

export async function fetchEntriesByContact(contactId: string, signal?: AbortSignal): Promise<AccountingEntry[]> {
  // Paged — a contact with a long imported history (Rasul = 1094 entry rows)
  // would otherwise silently truncate to the newest 1000, throwing the running
  // balance off. Shares fetchAllEntryPages with fetchEntries above so both
  // loops carry the same seam guarantees (id tiebreaker, dupe guard).
  const raw = await fetchAllEntryPages((from, to) => {
    let q = supabase()
      .from("accounting_entries")
      .select("*")
      .eq("counterparty_contact_id", contactId)
      .order("event_date", { ascending: false })
      .order("posted_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    if (signal) q = q.abortSignal(signal);
    return q;
  });
  return raw.map((r) => rowToEntry(r as unknown as AccountingEntryRow));
}

export async function fetchEntriesByDocument(documentId: string, signal?: AbortSignal): Promise<AccountingEntry[]> {
  let q = supabase()
    .from("accounting_entries")
    .select("*")
    .eq("document_id", documentId)
    .order("event_date", { ascending: false });
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
}

export async function fetchEntriesByAccount(accountCode: string, signal?: AbortSignal): Promise<AccountingEntry[]> {
  let q = supabase()
    .from("accounting_entries")
    .select("*")
    .eq("account_code", accountCode)
    .order("event_date", { ascending: false });
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
}

/** Build a fresh transaction_id. Atlas used short uppercase tokens
    like "CA25-X9F3"; we keep the same shape for cross-system
    legibility. The "-" separator is intentional. */
export function generateTransactionId(): string {
  /* Pass-4 audit: bumped from 4 base36 chars to 8 (36^8 ≈ 2.8 trillion
     keyspace). At 4 chars the birthday-paradox collision probability
     hit ~7% at 5000 entries/year — non-trivial and silent because the
     transaction_id index isn't UNIQUE. Existing 4-char IDs stay valid;
     new entries just have more entropy. */
  const year = String(new Date().getFullYear()).slice(-2);
  const random = Math.random().toString(36).slice(2, 10).toUpperCase();
  return `T${year}-${random}`;
}

/** A single half of a paired entry — caller provides both halves
    via `createEntryPair`. We omit pair-managed fields (id, dates,
    posted_at, created/updated). */
export type EntryDraft = {
  entity: EntityCode;
  type: AccountingEntryRow["type"];
  direction: "debit" | "credit";
  amount: number;
  currency: "EUR" | "USD" | "GBP" | "AED";
  account_code: string;
  description: string;
  counterparty_contact_id?: string | null;
  stone_id?: string | null;
  parcel_id?: string | null;
  document_id?: string | null;
  bank_account_id?: string | null;
  cash_box_id?: string | null;
  crypto_wallet_id?: string | null;
  reconciled?: boolean;
  status?: AccountingEntryRow["status"];
  fx_rate?: number | null;
  data?: Record<string, unknown>;
};

/** Sleep helper for retry backoff. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Return today as YYYY-MM-DD in the BOOKS timezone.
 *
 * Re-exported from the shared books-time toolkit (`@/lib/time`) so every
 * "today" in the app resolves identically. The earlier browser-local version
 * was fine only while every viewer sat in CET; a teammate viewing from Manila
 * (or Ben travelling) would post to the wrong fiscal day. Anchoring to the
 * books zone fixes that without changing anything for a CET user. */
export { localTodayISO };

/** Decide whether an error is worth retrying.
    Transient: network drop, 5xx, timeout, no-status (offline).
    Permanent: 4xx (bad request, RLS denial, FK violation, conflict),
    PostgreSQL constraint errors (23xxx codes — duplicate key, NOT
    NULL, FK, CHECK). Retrying these wastes time and creates noise. */
function isTransientError(err: unknown): boolean {
  if (!err) return false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = err as any;
  /* Supabase errors carry a `code` (PostgreSQL SQLSTATE or 'PGRST...').
     PG 23xxx = integrity constraint; never recoverable. PGRST 4xx = bad
     request from PostgREST; never recoverable. */
  const code = String(e.code ?? "");
  if (code.startsWith("23")) return false; // PG integrity constraint
  if (code === "PGRST301" || code === "PGRST302") return false; // auth
  /* HTTP status if available. */
  const status = e.status ?? e.statusCode;
  if (typeof status === "number") {
    if (status >= 400 && status < 500) return false; // 4xx = client error
    return true; // 5xx = transient; 0 / undefined treated as network
  }
  /* Message-based fallback for network-y errors. */
  const msg = String(e.message ?? "").toLowerCase();
  if (msg.includes("fetch failed") || msg.includes("network") || msg.includes("timeout") || msg.includes("econnreset")) {
    return true;
  }
  /* Unknown error shape — default to transient so we get one retry,
     but not multiple. */
  return true;
}

/** Retry an async operation with exponential backoff.
    Used by createEntryPair / createCompoundEntries so a transient
    Supabase blip doesn't drop a cascade entry silently. Logs each
    retry attempt; gives up after the configured max OR on the first
    non-transient (4xx / constraint) error.

    Fix #2 (audit 2026-05-17): idempotency. If the first attempt
    actually wrote rows server-side but the response was lost in
    flight (e.g. network drop after commit), a naive retry would
    create duplicate rows. The `checkAlreadyDone` callback runs at
    the start of each retry attempt; if it returns a non-null value,
    we treat the previous attempt as having succeeded and short-
    circuit with that result. Callers wire this to a transaction_id
    lookup so retries become idempotent. */
async function withRetry<T>(
  op: () => Promise<T>,
  label: string,
  options: {
    maxAttempts?: number;
    baseDelayMs?: number;
    checkAlreadyDone?: () => Promise<T | null>;
  } = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelay = options.baseDelayMs ?? 500;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1 && options.checkAlreadyDone) {
      // The idempotency recheck runs BEFORE re-inserting. If it CONFIRMS the prior
      // attempt landed, short-circuit. If it CANNOT confirm (throws — an unverifiable
      // read), we must NOT blindly re-insert: after a lost-response first attempt the
      // rows may already be on the books, so a second insert would post a duplicate
      // pair. Surface the check failure so the caller's own guard (the claim cleanup)
      // resolves it instead of racing a double-post. A check that returns null means a
      // CONFIRMED-empty read, so retrying is safe. (Codex break-it EDGE-2, 2026-07-11.)
      const existing = await options.checkAlreadyDone();
      if (existing) {
        console.log(`[accounting] ${label} idempotency hit — previous attempt succeeded server-side, returning existing rows`);
        return existing;
      }
    }
    try {
      return await op();
    } catch (err) {
      lastErr = err;
      if (!isTransientError(err)) {
        console.warn(`[accounting] ${label} permanent error — not retrying:`, err);
        throw err;
      }
      if (attempt < maxAttempts) {
        const delay = baseDelay * Math.pow(2, attempt - 1);
        console.warn(`[accounting] ${label} attempt ${attempt}/${maxAttempts} (transient), retrying in ${delay}ms:`, err);
        await sleep(delay);
      }
    }
  }
  throw lastErr;
}

/* ─── Once-only post claim (ship-gate #7 + uuid-less-retry MEDIUM) ────────────
   The idempotency probe above only runs on retry (attempt > 1), so two truly-
   concurrent FIRST fires for the same deterministic transaction_id both saw "not
   posted" and both inserted a duplicate GL pair. accounting_entries.transaction_id
   can't be unique (pairs + ledger-import batches share one id across legs), so we
   guard with a separate claim table — mirroring the auction auction_journal_posts
   pattern. Opt-in via createEntryPair's `claimFirst`; only the deterministic-id
   document cascade uses it. */
const STALE_CLAIM_MS = 120_000;

type ClaimDecision =
  | { action: "post" }
  | { action: "return"; rows: AccountingEntry[] }
  | { action: "pending" };

/** Entity-scoped entry fetch for the claim guard. The deterministic
    transaction_id (e.g. TDOC-SI26-300) is reused across BR/OJ/GD — doc numbers
    are unique only PER entity — so the claim and its row lookups MUST be entity-
    scoped, or a loser could return another company's GL pair as if it were this
    one's (and that company's invoice would never post). */
async function fetchEntityEntriesByTransactionId(
  transactionId: string,
  entity: EntityCode,
): Promise<AccountingEntry[]> {
  const { data } = await supabase()
    .from("accounting_entries")
    .select("*")
    .eq("transaction_id", transactionId)
    .eq("entity", entity);
  return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
}

/** Atomically claim `(transactionId, entity)` before posting. Only one concurrent
    caller wins the unique claim and posts; a loser returns the winner's already-
    posted rows, waits while the winner is mid-post, or takes over a crashed (stale)
    claim (>120s). Keyed on (transaction_id, entity) — never transaction_id alone —
    so BR/OJ/GD docs sharing a number don't collide. Mirrors
    auctionBookingRepo.claimAndPost (entity-disambiguated scope). */
async function claimForPost(transactionId: string, entity: EntityCode): Promise<ClaimDecision> {
  const { data: claimed, error: claimErr } = await supabase()
    .from("accounting_journal_claims")
    .upsert(
      { transaction_id: transactionId, entity, status: "claimed" },
      { onConflict: "transaction_id,entity", ignoreDuplicates: true },
    )
    .select("transaction_id");
  if (claimErr) throw claimErr;
  if (Array.isArray(claimed) && claimed.length > 0) return { action: "post" }; // we won the claim

  // Lost the claim → another caller already posted, or one is mid-post right now.
  const existing = await fetchEntityEntriesByTransactionId(transactionId, entity);
  if (existing.length > 0) return { action: "return", rows: existing };

  // Claim exists but no entries yet — the shared kernel (evaluateClaimGate) decides
  // whether this is a live winner to wait on (pending) or a crashed claim (>STALE) we
  // may take over. Same decision the auction poster runs; extracted so both share it.
  const { data: claimRow } = await supabase()
    .from("accounting_journal_claims")
    .select("status, updated_at")
    .eq("transaction_id", transactionId)
    .eq("entity", entity)
    .maybeSingle();
  const row = claimRow as { status?: string; updated_at?: string } | null;
  const updatedAt = row?.updated_at ?? null;
  const decision = evaluateClaimGate({
    won: false,
    alreadyPosted: false, // the entries-exist check above already returned on a hit
    claim: { status: row?.status ?? null, updatedAt },
    nowMs: Date.now(),
    staleMs: STALE_CLAIM_MS,
  });
  if (decision === "takeover" && updatedAt) {
    // Optimistic takeover: only the updater that matches the EXACT stale
    // updated_at proceeds, so concurrent losers don't all re-post.
    const { data: took } = await supabase()
      .from("accounting_journal_claims")
      .update({ updated_at: new Date().toISOString() })
      .eq("transaction_id", transactionId)
      .eq("entity", entity)
      .eq("status", "claimed") // never take over a claim the winner already settled
      .eq("updated_at", updatedAt)
      .select("transaction_id");
    if (Array.isArray(took) && took.length > 0) return { action: "post" };
  }
  return { action: "pending" };
}

/** Flip a claim to 'posted' once its entries land. Best-effort — the rows are
    already written; a failed flip only forfeits the stale-takeover fast-path. */
async function markClaimPosted(transactionId: string, entity: EntityCode): Promise<void> {
  try {
    await supabase()
      .from("accounting_journal_claims")
      .update({ status: "posted", updated_at: new Date().toISOString() })
      .eq("transaction_id", transactionId)
      .eq("entity", entity);
  } catch (err) {
    console.warn(`[accounting] mark-claim-posted failed (${transactionId}/${entity}):`, err);
  }
}

/** Confirmed entity-scoped existing-entries read — the reader every write path
    uses (claim guard, updateEntryPair, lockEntryPair). Unlike
    `fetchEntityEntriesByTransactionId` (which swallows a query error to []), this
    THROWS on a query error, so a caller can never mistake "couldn't check" for
    "nothing posted". That distinction is money-critical twice over: after a
    lost-response insert, treating an unverifiable read as empty would release/skip
    the claim and let a retry double-post the pair (Codex spar 2026-07-11); and on
    the lock path a swallowed network failure turned into a silent successful
    no-op, so Reverse could post its reversing pair, fail to lock the original, and
    still report success (Codex review 2026-07-25). Fail-soft stays right for the
    claim PROBE only — a failed probe should fall through to the claim rather than
    abort a commit. */
export async function readEntityEntriesOrThrow(
  transactionId: string,
  entity: EntityCode,
): Promise<AccountingEntry[]> {
  const { data, error } = await supabase()
    .from("accounting_entries")
    .select("*")
    .eq("transaction_id", transactionId)
    .eq("entity", entity);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
}

/** The new-vs-existing outcome of a guarded post. Exactly one of `posted` /
    `already` is true on a successful return: `posted` only when THIS call inserted
    the pair for the first time; `already` when the pair was already on the books
    (an idempotent no-op, or the winner's rows returned to a concurrent loser).
    Bank-import uses the signal to tally + toast honestly under its claimFirst
    guard. `createEntryPair` is the thin back-compat wrapper that returns `.rows`. */
export interface CreateEntryPairResult {
  rows: AccountingEntry[];
  posted: boolean;
  already: boolean;
}

/** Create a paired debit + credit, reporting whether this call posted a NEW pair
    or resolved to an already-existing one. The two halves share a transaction_id.
    event_date defaults to today; pass explicitly if you need a historical post.

    Throws if either insert fails (Supabase handles atomicity within the batch
    insert). Retries with exponential backoff (3 attempts) on transient failures so
    a momentary Supabase blip doesn't drop a cascade entry silently.

    Idempotency under the opt-in claimFirst guard is airtight against the two
    lost-response windows: (1) a winner/stale-takeover probes for already-landed
    entries BEFORE inserting, so holding the claim can never double-post; (2) the
    crash-cleanup releases (deletes) the claim only after a CONFIRMED-empty read —
    an unverifiable read leaves the claim for the stale window rather than risk a
    double-post. */
export async function createEntryPairWithSignal(
  debit: EntryDraft,
  credit: EntryDraft,
  options: { transactionId?: string; eventDate?: string; claimFirst?: boolean; isBlue?: boolean } = {},
): Promise<CreateEntryPairResult> {
  if (debit.direction !== "debit") throw new Error("[accounting] first arg of createEntryPair must be direction='debit'");
  if (credit.direction !== "credit") throw new Error("[accounting] second arg must be direction='credit'");
  if (Math.abs(debit.amount - credit.amount) > 0.001) {
    throw new Error(`[accounting] pair amounts must match: debit=${debit.amount} credit=${credit.amount}`);
  }
  if (debit.currency !== credit.currency) {
    throw new Error(`[accounting] pair currencies must match: debit=${debit.currency} credit=${credit.currency}`);
  }
  const transactionId = options.transactionId ?? generateTransactionId();
  const eventDate = options.eventDate ?? localTodayISO();

  /* Once-only guard (opt-in: document cascade + bank import). Claim the
     deterministic transaction_id so two concurrent FIRST fires can't both post the
     pair. Callers without claimFirst (random ids, payments, journals, imports)
     behave exactly as before — the whole block is skipped. */
  if (options.claimFirst && options.transactionId) {
    const decision = await claimForPost(transactionId, debit.entity);
    if (decision.action === "return") return { rows: decision.rows, posted: false, already: true }; // already on the books
    if (decision.action === "pending") {
      // A concurrent winner is mid-post — wait briefly + re-fetch (entity-scoped, so
      // never another company's same-numbered doc); never double-insert.
      for (let i = 0; i < 3; i++) {
        await sleep(400 * (i + 1));
        const rows = await fetchEntityEntriesByTransactionId(transactionId, debit.entity);
        if (rows.length > 0) return { rows, posted: false, already: true };
      }
      /* UNKNOWN, not failed: the winner still holds a live claim and may commit
         a moment after this last poll. A caller must not tell its operator the
         write did not happen — see UnverifiedPostError. */
      throw new UnverifiedPostError(
        transactionId,
        debit.entity,
        new Error(`[accounting] transaction ${transactionId} is being posted concurrently — retry`),
      );
    }
    // decision.action === "post" → we own the claim (fresh win OR stale takeover);
    // the winner-side idempotency probe runs INSIDE the try below, so a transient
    // probe failure releases the just-won claim instead of stranding it 120s.
  }

  const draftToRow = (d: EntryDraft) => ({
    entity: d.entity,
    type: d.type,
    direction: d.direction,
    transaction_id: transactionId,
    event_date: eventDate,
    amount: d.amount.toFixed(2),
    currency: d.currency,
    account_code: d.account_code,
    description: d.description,
    counterparty_contact_id: d.counterparty_contact_id ?? null,
    stone_id: d.stone_id ?? null,
    parcel_id: d.parcel_id ?? null,
    document_id: d.document_id ?? null,
    bank_account_id: d.bank_account_id ?? null,
    cash_box_id: d.cash_box_id ?? null,
    crypto_wallet_id: d.crypto_wallet_id ?? null,
    reconciled: d.reconciled ?? false,
    status: d.status ?? "posted",
    fx_rate: d.fx_rate != null ? d.fx_rate.toFixed(6) : null,
    data: d.data ?? {},
  });
  let rows: AccountingEntry[];
  try {
    /* Winner-side idempotency probe (defense in depth), INSIDE the release path: a
       taken-over claim — or a claim released after a prior post's response was lost —
       can sit atop already-landed entries. Probe ONCE before inserting so holding the
       claim can NEVER double-post. It THROWS on a failed read (never proceeds blind);
       being inside this try, a transient probe failure falls to the catch's
       confirmed-read cleanup, which releases the just-won claim rather than stranding
       it for the 120s stale window. claimFirst-scoped — non-guarded callers skip it. */
    if (options.claimFirst && options.transactionId) {
      const preexisting = await readEntityEntriesOrThrow(transactionId, debit.entity);
      if (preexisting.length > 0) {
        await markClaimPosted(transactionId, debit.entity);
        return { rows: preexisting, posted: false, already: true };
      }
    }
    rows = await withRetry(
      async () => {
        /* Stamp both halves with the SAME dual-book mode — a pair is one
           transaction and must share one colour. Insert path, so no preserve. */
        const blue = options.isBlue ?? readOfficialMode();
        const { data, error } = await supabase()
          .from("accounting_entries")
          .insert([stampMode(draftToRow(debit), blue), stampMode(draftToRow(credit), blue)])
          .select("*");
        if (error) throw error;
        return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
      },
      `createEntryPair (${transactionId})`,
      {
        /* Fix #2 — idempotency check. If a previous attempt wrote rows
           server-side but the response was lost, this returns those rows
           on retry instead of double-inserting. Entity-scoped: a deterministic
           id (TDOC-SI26-300) is reused across BR/OJ/GD, so an un-scoped match
           could return another company's pair and skip this one's post.
           Error-AWARE (readEntityEntriesOrThrow throws on a failed read): an
           unverifiable recheck aborts the retry rather than green-lighting a
           blind re-insert that could double-post. */
        checkAlreadyDone: async () => {
          const existing = await readEntityEntriesOrThrow(transactionId, debit.entity);
          return existing.length > 0 ? existing : null;
        },
      },
    );
  } catch (err) {
    /* The insert — or the pre-insert winner-probe — failed after we WON the claim.
       If the rows DID land despite the error (a lost response, or entries a prior
       holder left), settle the claim and return them instead of re-throwing, so a
       retry can't double-post. Otherwise release the claim so the next attempt can
       re-post immediately — a stranded 'claimed' row would wedge this doc for the
       full stale window (120s) with a phantom "posting concurrently" error and no
       concurrency present.

       CRITICAL: release ONLY after a CONFIRMED-empty read. readEntityEntriesOrThrow
       throws on a failed verification query, so an UNVERIFIABLE read leaves the
       claim in place (the stale window / a later successful probe resolves it) —
       deleting an unconfirmed claim after a lost-response insert would let a retry
       win a fresh claim and double-post the pair. (Codex spar 2026-07-11.) All
       entity-scoped.

       The same read decides what the CALLER is allowed to say happened. A
       confirmed-empty read proves nothing landed; an unverifiable one leaves the
       outcome genuinely unknown, and the throw is marked so the UI says
       "unconfirmed" instead of asserting "not posted" (see UnverifiedPostError). */
    if (options.claimFirst && options.transactionId) {
      let confirmedAbsent = false;
      try {
        const landed = await readEntityEntriesOrThrow(transactionId, debit.entity);
        if (landed.length > 0) {
          await markClaimPosted(transactionId, debit.entity);
          return { rows: landed, posted: false, already: true };
        }
        confirmedAbsent = true;
      } catch {
        /* read errored → cannot confirm the pair's absence, so LEAVE the claim. */
      }
      if (!confirmedAbsent) throw new UnverifiedPostError(transactionId, debit.entity, err);
      /* Confirmed empty → safe to release so the next attempt re-posts at once.
         A failed release only strands the claim for the stale window; the read
         already proved the pair is absent, so this stays a definite failure. */
      try {
        await supabase()
          .from("accounting_journal_claims")
          .delete()
          .eq("transaction_id", transactionId)
          .eq("entity", debit.entity);
      } catch {
        /* claim left behind; the 120s stale window recovers it. */
      }
    }
    throw err;
  }
  // Settle the claim so a later same-id call short-circuits without the stale wait.
  if (options.claimFirst && options.transactionId) await markClaimPosted(transactionId, debit.entity);
  return { rows, posted: true, already: false };
}

/** Create a paired debit + credit — the back-compat entry point returning just the
    two inserted (or already-existing) rows. Thin wrapper over
    createEntryPairWithSignal; every existing caller keeps its `AccountingEntry[]`
    return, byte-identical. Reach for createEntryPairWithSignal when you need the
    {posted, already} outcome (bank-import). */
export async function createEntryPair(
  debit: EntryDraft,
  credit: EntryDraft,
  options: { transactionId?: string; eventDate?: string; claimFirst?: boolean; isBlue?: boolean } = {},
): Promise<AccountingEntry[]> {
  return (await createEntryPairWithSignal(debit, credit, options)).rows;
}

/** Bulk-insert many debit+credit pairs in chunks. Used by the ledger
    importer to load a contact's full historical account in one shot.
    Each pair shares its own transaction_id + event_date. Returns the
    number of ROWS inserted (= pairs × 2). Inserts in chunks so a large
    sheet doesn't hit payload limits. Not idempotent — the caller guards
    against double-submit (the modal disables the button while running). */
export async function bulkCreateEntryPairs(
  pairs: { debit: EntryDraft; credit: EntryDraft; transactionId: string; eventDate: string }[],
  onProgress?: (insertedRows: number, totalRows: number) => void,
): Promise<number> {
  const toRow = (d: EntryDraft, transactionId: string, eventDate: string) => ({
    entity: d.entity,
    type: d.type,
    direction: d.direction,
    transaction_id: transactionId,
    event_date: eventDate,
    amount: d.amount.toFixed(2),
    currency: d.currency,
    account_code: d.account_code,
    description: d.description,
    counterparty_contact_id: d.counterparty_contact_id ?? null,
    stone_id: d.stone_id ?? null,
    parcel_id: d.parcel_id ?? null,
    document_id: d.document_id ?? null,
    bank_account_id: d.bank_account_id ?? null,
    cash_box_id: d.cash_box_id ?? null,
    crypto_wallet_id: d.crypto_wallet_id ?? null,
    reconciled: d.reconciled ?? false,
    status: d.status ?? "posted",
    fx_rate: d.fx_rate != null ? d.fx_rate.toFixed(6) : null,
    data: d.data ?? {},
  });

  /* Stamp every pair with the live dual-book mode (insert path). */
  const blue = readOfficialMode();
  const rows = pairs.flatMap((p) => [
    stampMode(toRow(p.debit, p.transactionId, p.eventDate), blue),
    stampMode(toRow(p.credit, p.transactionId, p.eventDate), blue),
  ]);

  const CHUNK = 400;
  let inserted = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const { error } = await supabase().from("accounting_entries").insert(slice);
    if (error) {
      throw new Error(
        `[accounting] bulk insert failed at row ${i} (${inserted} of ${rows.length} already written): ${error.message}`,
      );
    }
    inserted += slice.length;
    onProgress?.(inserted, rows.length);
  }
  return inserted;
}

/** Create N compound entries sharing a transaction_id. Used for
    compound journal entries with multiple debit / credit lines (e.g.
    a payroll entry with employee net + tax withheld + employer FICA
    all hitting different accounts). Validates that sum of debits
    equals sum of credits before inserting. */
export async function createCompoundEntries(
  drafts: EntryDraft[],
  options: { transactionId?: string; eventDate?: string } = {},
): Promise<AccountingEntry[]> {
  if (drafts.length < 2) {
    throw new Error("[accounting] compound entry needs at least 2 lines");
  }
  let totalDebit = 0;
  let totalCredit = 0;
  let firstCurrency: string | undefined;
  for (const d of drafts) {
    if (firstCurrency && d.currency !== firstCurrency) {
      throw new Error(`[accounting] compound entry currencies must match: ${firstCurrency} vs ${d.currency}`);
    }
    firstCurrency = d.currency;
    if (d.direction === "debit") totalDebit += d.amount;
    else totalCredit += d.amount;
  }
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`[accounting] compound entry doesn't balance: debits=${totalDebit} credits=${totalCredit}`);
  }
  const transactionId = options.transactionId ?? generateTransactionId();
  const eventDate = options.eventDate ?? localTodayISO();
  /* Stamp every line with the live dual-book mode (insert path). All lines
     of one compound entry share a transaction_id, so they share one colour. */
  const blue = readOfficialMode();
  const rows = drafts.map((d) => stampMode({
    entity: d.entity,
    type: d.type,
    direction: d.direction,
    transaction_id: transactionId,
    event_date: eventDate,
    amount: d.amount.toFixed(2),
    currency: d.currency,
    account_code: d.account_code,
    description: d.description,
    counterparty_contact_id: d.counterparty_contact_id ?? null,
    stone_id: d.stone_id ?? null,
    parcel_id: d.parcel_id ?? null,
    document_id: d.document_id ?? null,
    bank_account_id: d.bank_account_id ?? null,
    cash_box_id: d.cash_box_id ?? null,
    crypto_wallet_id: d.crypto_wallet_id ?? null,
    reconciled: d.reconciled ?? false,
    status: d.status ?? "posted",
    fx_rate: d.fx_rate != null ? d.fx_rate.toFixed(6) : null,
    data: d.data ?? {},
  }, blue));
  /* Re-audit 2026-05-17: previously did a raw insert with no retry +
     no idempotency check, so a transient Supabase blip after the
     server committed would have produced duplicate compound rows on
     retry. Now uses the same withRetry + transaction_id check as
     createEntryPair. */
  return withRetry(
    async () => {
      const { data, error } = await supabase()
        .from("accounting_entries")
        .insert(rows)
        .select("*");
      if (error) throw error;
      return (data ?? []).map((r: unknown) => rowToEntry(r as AccountingEntryRow));
    },
    `createCompoundEntries (${transactionId})`,
    {
      checkAlreadyDone: async () => {
        const { data } = await supabase()
          .from("accounting_entries")
          .select("*")
          .eq("transaction_id", transactionId);
        if (data && data.length > 0) {
          return data.map((r: unknown) => rowToEntry(r as AccountingEntryRow));
        }
        return null;
      },
    },
  );
}

/** Patch a single entry — used for description fixes, reconciled
    flag toggles, status changes, locked flips during period close.
    Does NOT touch the pair half — call again for that.

    Re-audit 2026-05-17: migration 0036 added a DB-level trigger that
    blocks material updates to locked rows. We do a client-side
    pre-check too for a cleaner error message — but the DB trigger
    is the safety net. */
export async function updateEntry(id: string, patch: Partial<AccountingEntryRow>): Promise<AccountingEntry> {
  /* Pre-flight: bail with a clear error if the row is locked. */
  const current = await supabase()
    .from("accounting_entries")
    .select("locked,transaction_id")
    .eq("id", id)
    .maybeSingle();
  if (current.data?.locked === true) {
    /* Allow only the lock-flip itself (period close / re-open). */
    const onlyTouchingLock = Object.keys(patch).every((k) => k === "locked");
    if (!onlyTouchingLock) {
      throw new Error(
        `[accounting] row ${current.data.transaction_id} is locked — material updates are blocked. Re-open the period to edit.`,
      );
    }
  }
  const { data, error } = await supabase()
    .from("accounting_entries")
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  return rowToEntry(data as AccountingEntryRow);
}

/** Update BOTH halves of a pair atomically. Used when a status mutation
    needs to apply to both the debit and credit row of the same
    transaction — e.g. "mark this bank entry matched" needs to mark the
    bank side AND its counterpart GL side. Mirrors the local
    `updateBankPair` helper in BankLedger.tsx so any consumer (Bank /
    Cash / Crypto Ledger, Reconciliation, future surfaces) gets the
    same pair-aware behaviour without re-implementing it.

    Patch merges with existing `data` jsonb if a data field is supplied,
    so callers can append match references without clobbering prior
    data. Honors the lock check baked into `updateEntry` for each row.

    ENTITY IS REQUIRED (audit 2026-07-26) — the same collision the void paths
    were scoped for. transaction_id derives from the document number, and
    document numbers are unique only PER entity, so TDOC-SI26-300 exists in all
    three companies at once. Matching on transaction_id alone meant reconciling
    SampleTradingCo' line ALSO flipped SampleJewelryCo' and SampleRetailCo' same-numbered rows to
    matched/exception. Operators hold all three entities, so RLS never stopped
    it. Reads the pair error-aware and entity-scoped; still throws when the pair
    is empty (message keeps the "no entries found" wording callers match on to
    tell a legacy-only id from a real cloud failure). */
export async function updateEntryPair(
  transactionId: string,
  entity: EntityCode,
  patch: { status?: AccountingEntryRow["status"]; description?: string; data?: Record<string, unknown> },
): Promise<void> {
  const pair = await readEntityEntriesOrThrow(transactionId, entity);
  if (pair.length === 0) {
    throw new Error(`[accounting] no entries found for transaction ${transactionId} in entity ${entity}`);
  }
  await Promise.all(
    pair.map((e) =>
      updateEntry(e.id, {
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.data !== undefined
          ? { data: { ...(e.data as Record<string, unknown>), ...patch.data } }
          : {}),
      }),
    ),
  );
}

/** Lock BOTH halves of a pair (period close, or freezing a reversed
    original). Writes the REAL top-level `locked` column on each row —
    NOT `data.locked` — because the ledgers render lock state from the
    top-level column (e.g. pairsToJournalEntries maps `locked:
    debit.locked`) and the DB trigger (migration 0036) guards it.
    `updateEntry` permits this lock-only patch even on an already-locked
    row, so re-locking is idempotent.

    ENTITY IS REQUIRED and the read is error-aware: a locked row in one company
    must not freeze — or falsely appear to freeze — another company's
    same-numbered pair (audit 2026-07-25).

    THROWS when it matched no rows (Codex review 2026-07-25). Locking zero rows
    silently is how Reverse ends up reporting the original was frozen when it was
    not, leaving it open to a second reversal that double-offsets it. Callers
    holding a LEGACY-ONLY id (no universal rows at all — a seed journal) must NOT
    call this and treat the throw as a cloud failure: decide legacy-vs-cloud
    BEFORE calling, the way JournalEntries does. */
export async function lockEntryPair(transactionId: string, entity: EntityCode): Promise<void> {
  const pair = await readEntityEntriesOrThrow(transactionId, entity);
  /* A lock that matched nothing is not a success. Silently locking zero rows is
     how a reversal ends up claiming the original was frozen when it was not. */
  if (pair.length === 0) {
    throw new Error(
      `[accounting] no rows found for pair ${transactionId} in entity ${entity} — nothing was locked.`,
    );
  }
  await Promise.all(pair.map((e) => updateEntry(e.id, { locked: true })));
}

/** Structured outcome for the two reversal RPCs below — mirrors what the SQL
    functions return as jsonb. `already: true` means a retry found the target
    already reversed (idempotent no-op, not an error). */
export type ReversalResult = {
  already: boolean;
  reversed_rows: number;
  reversal_txn_ids: string[];
  posting_date: string;
};

/** The void RPC — void-reversing-entries migration (2026-07-27). Atomically
    locks every accounting_entries row belonging to `documentId`, inserts a
    row-for-row reversing mirror for each (lineage stamped, book inherited
    per-row, never sampled from ambient mode), and sets the document to its
    terminal reversed state — all in ONE database transaction. Replaces the
    old destructive deleteEntryPair-based void path entirely: that function
    is gone, and a stale client attempting the old delete loop is refused
    server-side regardless (the entries table's cascade-delete guard trigger
    refuses any authenticated delete of a document-linked or stage-prefixed
    row now, permanently — see the migration).

    Throws on every refusal (void:not-authorized, void:requires-full-book-
    access, void:document-not-found, void:not-voidable(<status>),
    void:items-in-custody(...), void:period-locked-today, the five payment-
    evidence reasons, void:cross-entity-rows, void:unprovable-orphans(...),
    void:legacy-reversals-present, void:unrecognized-rows, void:unbalanced-
    group(...), void:reason-required, void:invalid-entity,
    void:feature-disabled) — the caller maps the error message to a reason
    the operator can read; there is no partial-success shape to handle,
    because the RPC either fully reverses the document or changes nothing. */
export async function voidDocumentReversing(
  documentId: string,
  entity: EntityCode,
  reason: string,
): Promise<ReversalResult> {
  const { data, error } = await supabase().rpc("void_document_reversing", {
    p_document_id: documentId,
    p_entity: entity,
    p_reason: reason,
  });
  if (error) throw rpcError(error);
  return data as ReversalResult;
}

/** The journal screen's manual reversal — now atomic, sharing the void RPC's
    internal machinery. `rowIds` must be the COMPLETE set of accounting_entries
    ids for one (transaction_id, entity, currency, book) group — the RPC
    verifies completeness itself and refuses a partial or merged selection.
    Refuses payment groups and any group still linked to a LIVE (not yet
    reversed) document outright — those must go through voidDocumentReversing
    instead. Throws on every refusal (reverse:not-authorized, reverse:
    requires-full-book-access, reverse:row-not-found, reverse:mixed-group,
    reverse:reversal-row-selected, reverse:partial-or-merged-group,
    reverse:payment-group, reverse:document-linked-live, reverse:
    unrecognized-rows, reverse:unbalanced-group, reverse:period-locked-today,
    reverse:partially-already-reversed, reverse:reason-required,
    reverse:invalid-entity, reverse:no-rows-selected, reverse:feature-
    disabled). */
/** Every business refusal this RPC can raise — a `raise exception` inside a
 *  Postgres function means NOTHING committed (the whole call is one
 *  transaction), so these are definite, never ambiguous. Anything else
 *  (a dropped connection, a timeout) is a genuinely UNKNOWN outcome: the
 *  transaction may have committed with the response lost in transit. */
const REVERSE_KNOWN_REFUSALS = [
  "reverse:not-authorized", "reverse:requires-full-book-access", "reverse:row-not-found",
  "reverse:mixed-group", "reverse:reversal-row-selected", "reverse:partial-or-merged-group",
  "reverse:payment-group", "reverse:document-linked-live", "reverse:unrecognized-rows",
  "reverse:unbalanced-group", "reverse:period-locked-today", "reverse:partially-already-reversed",
  "reverse:reason-required", "reverse:invalid-entity", "reverse:no-rows-selected",
  "reverse:feature-disabled",
] as const;

export async function reverseEntryGroup(
  rowIds: string[],
  entity: EntityCode,
  reason: string,
): Promise<ReversalResult> {
  /* The call itself is wrapped, not just its `{error}` response: a genuine
     transport failure (fetch throwing on a dropped connection, a timeout,
     DNS) rejects the promise outright rather than resolving with an `error`
     field — that is exactly the ambiguous case the classification below
     exists to catch, so it must reach the SAME handling, not bypass it. */
  let data: unknown;
  let error: unknown;
  try {
    ({ data, error } = await supabase().rpc("reverse_entry_group", {
      p_row_ids: rowIds,
      p_entity: entity,
      p_reason: reason,
    }));
  } catch (thrown) {
    error = thrown;
  }
  if (!error) return data as ReversalResult;
  /* Fourth-pass review, 2026-07-27: the REVERSE_KNOWN_REFUSALS message-prefix
     allowlist only covers reverse_entry_group's own top-level `raise
     exception ... 'reverse:...'` calls — it cannot know about every internal
     exception void_internal.reverse_row_set can raise (e.g. "post-mirror
     imbalance"), which are EQUALLY definite (any raised Postgres exception
     rolls the whole transaction back) but don't share that prefix. Checking
     for a real Postgres error CODE instead is the general form of the same
     test: PostgREST only attaches `.code` (a SQLSTATE) when the DATABASE
     itself responded with a structured refusal — which by definition means
     the transaction rolled back, whole and clean, before the client saw
     anything. A raw network/transport failure (a dropped connection, a
     timeout) never reaches PostgREST's error formatting at all, so it never
     carries a `.code`. That is the real, general line between "the database
     told us no" (always definite) and "we don't know if it heard us" (the
     only case that may need the recheck below) — independent of which
     specific message or prefix a particular exception happens to use. */
  const hasPgCode = typeof error === "object" && error !== null && "code" in error
    && typeof (error as { code?: unknown }).code === "string" && (error as { code: string }).code !== "";
  const err = rpcError(error);
  if (hasPgCode) throw err;
  /* Fallback for a plain-Error shape with no `.code` at all (defence in
     depth — the message-prefix list still catches the common named
     refusals even if something upstream ever strips the code). */
  const msg = err.message;
  if (REVERSE_KNOWN_REFUSALS.some((code) => msg.includes(code))) throw err;
  /* Anything else (network drop, timeout) leaves the outcome genuinely
     unknown — unlike a raised exception, the request may have reached
     the database and committed, with only the RESPONSE lost. Verify by
     re-reading for the lineage this call itself would have created,
     entity-scoped (mirrors createEntryPair's own claimFirst recheck —
     an id repeats across BR/OJ/GD, so an unscoped read could confirm a
     DIFFERENT company's reversal instead of this one's).

     Three outcomes, not two — confirmedAbsent tracks which one:
       landed          → treat as already-reversed, return normally.
       confirmed absent → the original error is a real, definite failure.
       read itself failed → cannot confirm absence either way; only THIS
                            case may say "unconfirmed" rather than assert
                            a fact the read never actually established. */
  let confirmedAbsent = false;
  try {
    /* A single immediate read is not proof of absence (sixth-pass review,
       2026-07-27, caught reviewing the CashLedger merge this same fix rides
       with): the transport failure that lands us here can be the CLIENT
       giving up (a timeout) while the server's transaction is still
       committing, not just a lost response after the fact. One empty read
       fired the instant the catch runs can race that in-flight commit and
       read "nothing yet" a moment before it lands — which would then throw
       `err` as a CONFIRMED refusal for a reversal that actually succeeded.
       Spaced re-reads over ~3s give a slow-under-load commit of this simple,
       synchronous SQL function room to land before this concludes the row
       was never written.

       Seventh-pass review (same day): a BOUNDED wait can narrow this race
       but never mathematically close it — an unbounded network can always
       out-wait any fixed budget. Widening it further is still the right
       call, not a false sense of safety, because the two ways this can be
       wrong are not symmetric. A false "confirmed absent" here means the
       operator sees "refused" for a reversal that lands a beat later —
       self-healing, because the RPC's own idempotency makes pressing
       Reverse again report "already reversed" rather than double-post.
       Removing this branch entirely (always treating transport ambiguity as
       UnverifiedPostError) would trade that narrow, self-healing miss for a
       guaranteed one: EVERY plain network failure — connection refused, DNS,
       offline — never reaches the server at all, and would fabricate a local
       "reversed" mirror for an original nothing ever touched. That is the
       exact fabrication this feature exists to prevent, on the single most
       common failure shape. A closed-loop guarantee needs the RPC to persist
       an operation-status row before it commits — a real change, not a
       same-day tactical one — so a bounded wait remains the deliberate
       tradeoff until that lands. */
    let fullyCovered = false;
    for (let attempt = 0; attempt < 6 && !fullyCovered; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 600));
      const { data: mirrors, error: checkErr } = await supabase()
        .from("accounting_entries")
        .select("transaction_id, reversal_of")
        .eq("entity", entity)
        .in("reversal_of", rowIds);
      if (checkErr) throw checkErr;
      /* Full coverage only (fifth-pass review, 2026-07-27): reverse_entry_group
         itself refuses a PARTIAL group (some rows already reversed, some not —
         "reverse:partially-already-reversed") rather than silently reversing
         the rest. A recheck that returns success on ANY match, without
         confirming every requested row is covered, could tell the caller a
         two-row pair was fully reversed when only one row actually was — an
         RPC transport failure right after reversing just A, with B's half
         never landing, would let this read find A, report "already: true",
         and the caller creates a full local reversal for a pair that is only
         half-real server-side. */
      const rows = (mirrors ?? []) as Array<{ transaction_id: string; reversal_of: string }>;
      const coveredRowIds = new Set(rows.map((r) => r.reversal_of));
      fullyCovered = rowIds.length > 0 && rowIds.every((id) => coveredRowIds.has(id));
      if (fullyCovered) {
        const txnIds = rows.map((r) => r.transaction_id);
        return {
          already: true,
          reversed_rows: 0,
          reversal_txn_ids: Array.from(new Set(txnIds)),
          posting_date: new Date().toISOString().slice(0, 10),
        };
      }
    }
    confirmedAbsent = true;
  } catch {
    /* recheck itself failed → cannot confirm absence either way. */
  }
  if (confirmedAbsent) throw err;
  throw new UnverifiedPostError(rowIds.join(","), entity, err);
}

/** Subscribe to realtime changes on the accounting_entries table.
    Callback fires per INSERT/UPDATE/DELETE; typical pattern is
    re-fetch + dispatch. Returns an unsubscribe function.

    Channel name suffixed with a random token so the hook can be
    called multiple times on the same page (e.g. one consumer scoped
    by stone, another by document) without Supabase rejecting the
    duplicate-name subscription. */
/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   on self-hosted Realtime drops, unique channel name per call. */
export function subscribeToEntries(onChange: () => void): () => void {
  const unsubTable = subscribeTable("accounting_entries", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
