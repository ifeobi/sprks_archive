/* Books-out-of-sync flag — B3 of accounting-double-entry-fixes.
 *
 * The document commit / payment / write-off cascades are fire-and-forget:
 * a failed GL write used to vanish into the activity log while the doc
 * still flipped to Committed / Paid. This module records a PERSISTED flag
 * on the doc when a cascade fails, so the UI can surface a "books out of
 * sync" warning + a Retry action instead of a clean (lying) Paid.
 *
 * Persistence: the flag lives in the doc's `data` jsonb blob (documentToRow
 * spreads the whole doc), written via patchDocumentData — a `data`-only
 * merge that NEVER touches the `status` column. That matters because the
 * commit cascade fires with the pre-commit DRAFT object; writing its whole
 * row back (patchDocumentStatus) would clobber the committed status and make
 * the doc read as Draft again on reload.
 *
 * Live update: every set/clear also dispatches a window event so any mounted
 * doc list / detail patches its badge instantly; a realtime refetch is the
 * backstop if the optimistic event is missed.
 */

"use client";

import type { BooksOutOfSyncFlag, BooksSyncStage } from "@/data/documents";

export type { BooksSyncStage } from "@/data/documents";

/** Window event fired whenever a doc's books-sync flag is set or cleared.
 *  detail: { docNo: string; flag: BooksOutOfSyncFlag | null }. */
export const BOOKS_SYNC_EVENT = "sprks:books-sync-changed";

/** The slice of a cascade result this module reasons about — mirrors
 *  documentCascade's CascadeResult without importing it (no cycle). */
export type CascadeResultLike = {
  /** "partial" = some legs posted, a REQUIRED one did not (e.g. the gross pair
   *  landed but the VAT reclassification leg didn't). Never proof of sync. */
  status: "fired" | "partial" | "skipped" | "failed";
  reason?: string;
  error?: string;
};

/** Minimal doc shape the helpers read/mutate. */
type DocLike = {
  doc?: string;
  id?: string;
  booksOutOfSync?: BooksOutOfSyncFlag | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
};

/** The idempotent "already posted" skip reason per stage — the only skip
 *  that proves the GL entries already exist (so the books ARE in sync). */
function idempotentSkipReason(stage: BooksSyncStage): string {
  return stage === "payment" ? "already-paid-cascaded" : "already-cascaded";
}

/**
 * Does a RETRY's cascade result prove the books are now in sync (clear the
 * flag), or did it genuinely not post (keep the warning)?
 *
 * Clear ONLY on positive evidence the entries are posted:
 *   • status "fired"                       → just posted the pair.
 *   • status "skipped" + idempotent reason → entries already exist.
 * Keep the flag on:
 *   • status "failed"                      → still erroring.
 *   • status "partial"                     → a REQUIRED leg is still missing
 *     (the gross pair is on the books but the VAT leg isn't). Clearing here
 *     would toast "Books synced" over a document whose VAT never posted.
 *   • any OTHER skip (no-amount, no-mapping-*, doc-was-voided-before-cascade,
 *     no-payment-cascade-for-*) → nothing was posted; books still unbalanced.
 *
 * Pure + side-effect-free so it can be unit-tested without Supabase.
 */
export function retryResultResolvesSync(
  result: CascadeResultLike,
  stage: BooksSyncStage,
): boolean {
  if (result.status === "fired") return true;
  if (result.status === "skipped") {
    return result.reason === idempotentSkipReason(stage);
  }
  return false; // failed, or partial — a leg is still missing
}

/** Build the persisted flag from a stage + error (error truncated to 200).
 *  `amount` records what the failed post tried to book (payment stage) so a
 *  Retry re-posts exactly that. */
export function buildBooksOutOfSyncFlag(
  stage: BooksSyncStage,
  error: string,
  amount?: number,
): BooksOutOfSyncFlag {
  return {
    at: new Date().toISOString(),
    stage,
    error: (error ?? "").slice(0, 200),
    ...(typeof amount === "number" ? { amount } : {}),
  };
}

function emitBooksSyncChanged(docNo: string, flag: BooksOutOfSyncFlag | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BOOKS_SYNC_EVENT, { detail: { docNo, flag } }));
}

/** Mark a doc's books as out of sync after a failed cascade. Sets the
 *  in-memory flag + emits the live event immediately, then persists the
 *  `data`-only merge in the background (best-effort — visibility this
 *  session is the primary win; a realtime refetch backstops reload). */
export async function markBooksOutOfSync(
  doc: DocLike,
  stage: BooksSyncStage,
  error: string,
  amount?: number,
): Promise<void> {
  const docNo = doc.doc ?? doc.id;
  if (!docNo) return;
  const flag = buildBooksOutOfSyncFlag(stage, error, amount);
  doc.booksOutOfSync = flag; // mutate the shared object so re-renders see it
  emitBooksSyncChanged(docNo, flag);
  try {
    const { patchDocumentData } = await import("@/lib/supabase/documentsRepo");
    const entity = typeof doc.entity === "string" ? doc.entity : undefined;
    await patchDocumentData(docNo, { booksOutOfSync: flag }, entity);
  } catch (e) {
    console.warn("[booksSync] persist mark failed (non-fatal):", e);
  }
}

/** Clear a doc's books-out-of-sync flag after the post finally succeeds. */
export async function clearBooksOutOfSync(doc: DocLike): Promise<void> {
  const docNo = doc.doc ?? doc.id;
  if (!docNo) return;
  doc.booksOutOfSync = null;
  emitBooksSyncChanged(docNo, null);
  try {
    const { patchDocumentData } = await import("@/lib/supabase/documentsRepo");
    const entity = typeof doc.entity === "string" ? doc.entity : undefined;
    await patchDocumentData(docNo, { booksOutOfSync: null }, entity);
  } catch (e) {
    console.warn("[booksSync] persist clear failed (non-fatal):", e);
  }
}
