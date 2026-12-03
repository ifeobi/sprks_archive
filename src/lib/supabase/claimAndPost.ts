/* ─── Idempotent money-write guard: the claim / takeover / settle state machine ──
 *
 * Two money repos hand-rolled the SAME once-only guarded-ledger-post protocol:
 *   • accountingEntriesRepo   — claimForPost + markClaimPosted around createEntryPair,
 *                               claims table `accounting_journal_claims (transaction_id, entity)`.
 *   • auctionBookingRepo.server — the private `claimAndPost`, claims table
 *                               `auction_journal_posts (scope_type, scope_id, moment)`.
 * (productionCardsRepo only ECHOES the insert-on-conflict-do-nothing idea for card-id
 *  collisions — it has no post / settle / stale-takeover, so it is NOT routed here.)
 *
 * The protocol, in one sentence: upsert a claim row (onConflict DO NOTHING) so exactly
 * one caller wins; a loser either returns the already-posted result, backs off while the
 * winner is mid-post, or — if the winner crashed and left a claim older than the stale
 * window — takes the claim over ATOMICALLY (a conditional update pinned to the winner's
 * exact `updated_at`, so of many concurrent losers exactly one recovers) and posts;
 * settle the claim once the rows land; release it on a failed post.
 *
 * This file is the ONE place that state machine lives. It is split in two so the money-
 * critical DECISION is pure and testable in isolation from the I/O:
 *
 *   1. `evaluateClaimGate(...)` — a PURE function: (won? / alreadyPosted? / claim row /
 *      clock / stale window) → one of "post" | "already" | "takeover" | "pending".
 *      Zero I/O, zero React, zero store. This is the part both repos duplicated and the
 *      part with the double-post / lost-update hazards, so it gets the unit-test suite.
 *
 *   2. `claimAndPost(...)` — an async ORCHESTRATOR built on the decision above. It drives
 *      an injected `ClaimGate` (the four claim-table ops) + a `post` closure + an
 *      `alreadyPosted` probe. auctionBookingRepo routes its whole `claimAndPost` through
 *      this; the gate is the only auction-specific part. Tested against a fake gate.
 *
 * NO money math lives here — no amounts, signs, rounding or currency. The kernel only
 * decides WHICH branch runs; the actual debit/credit legs are built and inserted by the
 * caller's unchanged code. Extracting it therefore cannot move a posted number.
 */

/** Default crash window: a claim still "claimed" and older than this is treated as a
 *  crashed poster and may be taken over. Both repos used 120s. */
export const DEFAULT_STALE_CLAIM_MS = 120_000;

/** The current state of a claim row as read back by a loser. */
export interface ClaimRowState {
  status: string | null;
  /** ISO timestamp of the row's last write — the value a stale-takeover pins itself to. */
  updatedAt: string | null;
}

/** The pure decision the state machine makes after gathering the facts. */
export type ClaimGateDecision =
  /** We own the claim (won the insert, or the caller took over a stale one) → post now. */
  | "post"
  /** The transaction is already on the books, or its claim row already reads posted →
   *  short-circuit; do not post again. */
  | "already"
  /** The winner's claim is "claimed" but older than the stale window → the caller should
   *  attempt an ATOMIC takeover (conditional update on the exact `updatedAt`) and, only if
   *  that update matches, post as the recoverer. If it does not match → treat as "pending". */
  | "takeover"
  /** Someone else holds a live claim and nothing is posted yet → back off. */
  | "pending";

export interface EvaluateClaimGateInput {
  /** Did OUR claim upsert insert the row (onConflict DO NOTHING returned us a row)? */
  won: boolean;
  /** Do the posted entries for this transaction already exist? (Callers that only probe
   *  this in the loser path pass false for a winner — a winner provably cannot have
   *  already-posted entries, since posting requires first holding the claim.) */
  alreadyPosted: boolean;
  /** The claim row a loser read back (status + updated_at). null when the row vanished. */
  claim: ClaimRowState | null;
  /** Current time in ms (injectable for deterministic tests). */
  nowMs: number;
  /** Crash window in ms. */
  staleMs: number;
}

/**
 * PURE claim/takeover decision — the money-safety heart of the guard.
 *
 * Order of checks is deliberate and matches BOTH repos' hand-rolled logic:
 *   1. alreadyPosted wins over everything — a transaction on the books must never post a
 *      second time, whoever is asking (auction checked this before the won/loser split).
 *   2. A won claim → post (accounting returned "post" the instant its upsert won).
 *   3. A loser inspects the winner's claim row:
 *        • status "posted"    → "already" (the winner settled between our probes; both
 *          repos treat this as done — in accounting this state is unreachable because a
 *          settled claim implies entries exist, so `alreadyPosted` already returned above).
 *        • status !== "claimed" → "pending" (nothing takeable).
 *        • no `updatedAt`      → "pending" (no timestamp to pin an atomic takeover to).
 *        • age <= staleMs      → "pending" (winner still inside its window — back off).
 *        • age  > staleMs      → "takeover" (crashed poster → caller races the atomic update).
 *
 * The boundary is EXCLUSIVE (`age > staleMs`, not `>=`) exactly as both originals wrote it,
 * so a claim exactly `staleMs` old still backs off.
 */
export function evaluateClaimGate(input: EvaluateClaimGateInput): ClaimGateDecision {
  const { won, alreadyPosted, claim, nowMs, staleMs } = input;

  // 1. Already on the books → idempotent short-circuit (redelivery, or a winner that
  //    somehow already posted). Checked first so a posted txn never double-posts.
  if (alreadyPosted) return "already";

  // 2. We atomically won the claim insert → we own the post.
  if (won) return "post";

  // 3. Lost the claim and nothing is posted yet — inspect the winner's claim row.
  const status = claim?.status ?? null;
  const updatedAt = claim?.updatedAt ?? null;

  if (status === "posted") return "already"; // winner settled between our checks
  if (status !== "claimed") return "pending"; // failed / vanished / unknown → nothing to take
  if (!updatedAt) return "pending"; // no timestamp to pin an atomic takeover to

  const ageMs = nowMs - new Date(updatedAt).getTime();
  if (ageMs <= staleMs) return "pending"; // winner still within its window — back off

  return "takeover"; // stale crash → caller attempts the atomic takeover
}

/* ─── Orchestrator ────────────────────────────────────────────────────────────── */

/** The four claim-table operations the orchestrator drives. Each is backed by the
 *  caller's own claims table (accounting_journal_claims / auction_journal_posts / …),
 *  so the orchestrator stays table-agnostic. */
export interface ClaimGate {
  /** Upsert the claim with onConflict DO NOTHING. Return true iff THIS call inserted the
   *  row (we won the race); false iff a row already existed (we lost). */
  claim(): Promise<boolean>;
  /** Read the current claim row's status + updated_at (maybeSingle). null if it's gone. */
  readClaim(): Promise<ClaimRowState | null>;
  /** Atomic stale-takeover: a conditional update that only matches while the row still
   *  carries `staleUpdatedAt`, writing a fresh `updated_at` (which re-arms the window).
   *  Return true iff exactly this caller's update matched (took the claim over). */
  takeover(staleUpdatedAt: string): Promise<boolean>;
  /** Mark the claim settled ("posted") once the rows land. Best-effort — the rows are
   *  already written, so a failed settle only forfeits the fast-path for a later retry. */
  settle(): Promise<void>;
  /** Release the claim after a FAILED post (the caller decides how: delete the row, or
   *  mark it "failed"). Lets the next attempt re-post without waiting out the stale window. */
  release(err: unknown): Promise<void>;
}

export interface ClaimAndPostOptions {
  /** Crash window; defaults to DEFAULT_STALE_CLAIM_MS. */
  staleMs?: number;
  /** Probe whether the posted rows for this transaction already exist. */
  alreadyPosted: () => Promise<boolean>;
  /** Injectable clock (defaults to Date.now) so tests pin the stale boundary. */
  now?: () => number;
}

export interface ClaimAndPostResult<T> {
  /** What `post()` returned, on a genuine first post. null on every short-circuit. */
  rows: T | null;
  /** True only when THIS call posted the rows for real. */
  posted: boolean;
  /** True when the transaction was already on the books (idempotent no-op). */
  already: boolean;
  /** True when another caller holds a live claim and we backed off. */
  pending: boolean;
  /** True when this call posted after taking over a crashed (stale) claim. */
  recovered: boolean;
}

const RESULT_ALREADY: ClaimAndPostResult<never> = {
  rows: null,
  posted: false,
  already: true,
  pending: false,
  recovered: false,
};
const RESULT_PENDING: ClaimAndPostResult<never> = {
  rows: null,
  posted: false,
  already: false,
  pending: true,
  recovered: false,
};

/**
 * Run the once-only guarded post: claim → (already? → done) → (loser? → back off or take
 * over a stale claim) → post → settle, releasing the claim on a failed post.
 *
 * Faithful to auctionBookingRepo's original private `claimAndPost`:
 *   • The `alreadyPosted` probe runs after the claim for the WINNER too (a redelivery that
 *     already posted short-circuits even if it re-wins a released claim), and AGAIN right
 *     before the insert (guards a tight retry after a takeover). Both settle the claim.
 *   • A loser whose claim row reads "posted" returns `already` WITHOUT a settle write (it
 *     is already settled) — distinct from the entries-exist paths, which do settle.
 *   • A failed post calls `release(err)` and re-throws; a post that threw but whose rows
 *     actually landed is caught by the pre-post `alreadyPosted` probe on the next attempt.
 *
 * The zero-legs shortcut and balance assertion auction does BEFORE claiming are caller
 * concerns (they are about the legs, not the guard) and stay in the auction wrapper.
 */
export async function claimAndPost<T>(
  gate: ClaimGate,
  post: () => Promise<T>,
  opts: ClaimAndPostOptions,
): Promise<ClaimAndPostResult<T>> {
  const staleMs = opts.staleMs ?? DEFAULT_STALE_CLAIM_MS;
  const now = opts.now ?? Date.now;

  // 1. Claim (insert-on-conflict-do-nothing). The winner gets a row back.
  const won = await gate.claim();

  // 2. Already posted? (deterministic txn id → a redelivery sees the prior rows.) Runs for
  //    winner and loser alike; settles the claim so callers/flags converge.
  if (await opts.alreadyPosted()) {
    await gate.settle();
    return RESULT_ALREADY;
  }

  // 3. A loser that found no entries either waits for the live winner (pending) or takes
  //    over a stale/crashed claim (>staleMs).
  let recovered = false;
  if (!won) {
    const claim = await gate.readClaim();
    const decision = evaluateClaimGate({ won: false, alreadyPosted: false, claim, nowMs: now(), staleMs });
    if (decision === "already") return RESULT_ALREADY; // claim row already "posted" — no settle needed
    if (decision === "pending") return RESULT_PENDING;
    // decision === "takeover" — race the atomic conditional update on the exact updated_at.
    const updatedAt = claim?.updatedAt;
    if (!updatedAt) return RESULT_PENDING; // evaluate only returns "takeover" with an updatedAt, but stay defensive
    const took = await gate.takeover(updatedAt);
    if (!took) return RESULT_PENDING; // another loser won the takeover — back off
    recovered = true;
  }

  // 4. Final existing-check guards a tight retry between the decision and the insert.
  if (await opts.alreadyPosted()) {
    await gate.settle();
    return RESULT_ALREADY;
  }

  // 5. Post for real. On failure, release the claim so the next attempt re-posts at once.
  let rows: T;
  try {
    rows = await post();
  } catch (err) {
    await gate.release(err);
    throw err;
  }
  await gate.settle();
  return { rows, posted: true, already: false, pending: false, recovered };
}
