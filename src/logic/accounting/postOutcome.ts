/* ═══ What a guarded ledger post actually proved, and how the operator is told ═══
 *
 * `createEntryPairWithSignal` claims (transaction_id, entity) before it inserts,
 * and it is deliberately careful about what it does with that claim when the
 * insert fails:
 *
 *   • the verification read comes back EMPTY → the pair provably never landed, so
 *     the claim is released and the next press re-posts immediately. A definite
 *     failure: nothing is on the books.
 *   • the verification read itself FAILS → the insert may have committed
 *     server-side with the response lost in flight. The claim is deliberately
 *     LEFT in place, because deleting an unconfirmed claim would let a retry
 *     win a fresh one and double-post. Nobody knows whether the pair landed.
 *   • a concurrent winner holds the claim and the poll window expires → the
 *     winner may well commit a moment later. Again: nobody knows.
 *
 * Both of the last two are UNKNOWN, not failure, and the difference is money.
 * The reversal toast used to flatten all three into "Reversal NOT posted to the
 * cloud ledger — saved locally only", which asserts something the app cannot
 * know. An operator who believes it presses Reverse again on a reversal that
 * DID post: the deterministic id and the claim guard stop the double post, but
 * only because they hold — the message was still a claim of fact made without
 * the fact.
 *
 * So the repo marks the unknown outcomes with `UnverifiedPostError` (the original
 * error is preserved as `cause`, and the message is unchanged, so every existing
 * caller that only reads `.message` behaves exactly as before), and the UI says
 * "unconfirmed — reload before retrying" instead of "not posted".
 */

/** A guarded post whose outcome could NOT be determined. The pair may or may not
 *  be on the books; the claim was intentionally left in place so a retry cannot
 *  double-post while the question is open. Distinguished from a plain throw,
 *  which means the post provably did not land. */
export class UnverifiedPostError extends Error {
  readonly transactionId: string;
  readonly entity: string;

  constructor(transactionId: string, entity: string, cause: unknown) {
    /* Keep the underlying message verbatim: callers that log or slice
       `err.message` (the document cascade, the ledger screens) read the same
       text they read before this type existed. */
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "UnverifiedPostError";
    this.transactionId = transactionId;
    this.entity = entity;
    this.cause = cause;
  }
}

/** Did this failure leave the post's outcome UNKNOWN? A false answer means the
 *  write provably did not land, and only then may the UI say so. */
export function isUnverifiedPost(err: unknown): boolean {
  return err instanceof UnverifiedPostError;
}

export type ReversalFailure = {
  /** The entry's human reference, e.g. `JE-2026-0417`. */
  ref: string;
  /** True once the offsetting pair RESOLVED — from here only the lock can fail. */
  pairPosted: boolean;
  /** Whatever was thrown. */
  error: unknown;
  /** The pair landed, but the ORIGINAL was locked before it could be marked
   *  reversed — so it still carries whatever status it had before. Retrying
   *  cannot fix it (a locked row refuses material patches), and the stale
   *  status can leave money-moving actions offered against a reversed entry:
   *  the Cash Ledger only offers "Deposit to Bank" on a receipt that is not yet
   *  reconciled. This outcome must NEVER read as a clean success, and must not
   *  advise the retry the plain posted-but-unfrozen case advises. */
  lockedNotMarked?: boolean;
};

export type ToastLine = { text: string; tone: "error" | "warn" };

/** The honest toast for a reversal that did not complete cleanly.
 *
 *  Four outcomes, four sentences — and only the first three may state what
 *  happened to the books:
 *    locked   — the pair is on the books, the original is frozen UNMARKED.
 *               Not retryable; the entry needs a human before it is acted on.
 *    posted   — the pair is on the books and the freeze failed. Retry is safe.
 *    unknown  — nobody knows whether the pair landed. Reload before retrying.
 *    failed   — the pair provably never landed. Local mirror only. */
export function reversalFailureToast({ ref, pairPosted, error, lockedNotMarked }: ReversalFailure): ToastLine {
  const msg = error instanceof Error ? error.message : String(error);
  if (pairPosted && lockedNotMarked) {
    return {
      text:
        `Reversal for ${ref} posted, but ${ref} is LOCKED and could not be marked reversed — ` +
        `it may still offer actions like Deposit to Bank. Re-open the entry and check it before acting on it. ` +
        `${msg.slice(0, 60)}`,
      tone: "error",
    };
  }
  if (pairPosted) {
    return {
      text: `Reversal posted, but freezing ${ref} failed — press Reverse again, it won't post twice. ${msg.slice(0, 60)}`,
      tone: "error",
    };
  }
  if (isUnverifiedPost(error)) {
    return {
      text:
        `Reversal for ${ref} is UNCONFIRMED — it may or may not have posted to the cloud ledger. ` +
        `Reload the journal before pressing Reverse again. ${msg.slice(0, 80)}`,
      tone: "warn",
    };
  }
  return {
    text: `Reversal NOT posted to the cloud ledger — saved locally only. ${msg.slice(0, 80)}`,
    tone: "error",
  };
}
