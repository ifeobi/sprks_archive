/* Stock-out-of-sync flag — the parcel-outtake analog of booksSync.
 *
 * WHY THIS EXISTS (review round 3, 2026-07-26). The parcel outtake write runs
 * DETACHED, after commitDraft has already returned: the document is committed,
 * the GL pair is posted and the effective take is stamped on every line. When
 * that write then refuses (the fresh row no longer covers the take), loses its
 * race twice, or throws, the carats never leave the parcel — and the only trace
 * used to be a console line and, for one of the three outcomes, an activity
 * entry. Reload the app and there was nothing at all: a document that reads
 * fully committed against stock that never moved.
 *
 * This is deliberately the SAME shape as booksSync (B3): a persisted flag on
 * the doc, a live window event so mounted lists patch their badge instantly,
 * a red chip in the list + the workspace header, and a one-click Retry. An
 * operator who has learned "books out of sync → Retry" needs no second idiom.
 *
 * WHY THE STRUCTURAL FIX IS NOT HERE. The honest repair is for the parcel write
 * to be part of the commit's own outcome, so a refused write refuses the COMMIT
 * instead of reporting after the fact. commitDraft is synchronous by contract —
 * eight call sites branch on the Document it returns in the same tick — so that
 * is a signature change across all of them, and it belongs to the void-build's
 * stock-idempotency workstream, which is already re-cutting that seam (it has
 * to: a void must put back exactly what a commit took, through the same
 * idempotent, awaited path). Until then this makes the failure LOUD (toast),
 * DURABLE (persisted flag, survives reload) and RECOVERABLE (Retry), which is
 * what the operator actually needs from it.
 *
 * IDEMPOTENCY OF THE RETRY. The replay never reuses the stale in-memory
 * numbers: it re-reads the parcel, adopts the DB's stock, re-runs the overdraw
 * gate on those fresh numbers and only then applies the recorded take, under a
 * compare-and-swap on the freshly-read row. Running it twice on a parcel that
 * already has the carats out therefore refuses (overdrawn) rather than
 * double-drawing — unless the parcel has meanwhile been restored, which is
 * exactly the case where replaying IS correct.
 *
 * HONEST RESIDUALS, neither of them claimed away:
 *  • Reason "error" means the write THREW; whether the row was updated before
 *    the failure is unknowable from here, so a retry of a write that actually
 *    landed re-applies the take on top of it. The two certain outcomes
 *    (refused-overdrawn, lost) carry no such doubt — both prove nothing was
 *    written. The chip says which one it is.
 *  • patchDocumentData is read-merge-write on the doc's `data` blob with no
 *    lock, so a books-sync clear that reads the blob before this flag's write
 *    lands can drop the flag from the ROW (never from the screen — the in-memory
 *    flag and the event are set first, and the activity line is independent).
 *    Narrow: the GL cascade settles seconds before a stock write's round trip.
 *    Fixing it belongs with patchDocumentData, not here.
 */

"use client";

import type { StockOutOfSyncFlag, StockOutOfSyncParcel } from "@/data/documents";
import {
  replayParcelOuttake,
  type ParcelWriteDeps,
} from "@/logic/utils/parcelOuttakeWrite";
import { formatCarat, readLocaleFromStorage } from "@/lib/format";

/* Retry details reach the operator (stock warning + toast), so carats follow
   the regional format like every other surface — 3,01 ct, never 3.01, under
   the comma-decimal locales (ship gate 2026-07-27). Same non-hook pattern as
   the store's overdraw wording: this module renders no JSX but its strings do. */
const ctStr = (n: number | undefined | null): string =>
  n == null ? "?" : formatCarat(n, { unit: false, decimals: 2, locale: readLocaleFromStorage() });

export type { StockSyncReason, StockOutOfSyncParcel } from "@/data/documents";

/** Window event fired whenever a doc's stock-sync flag is set or cleared.
 *  detail: { docNo: string; flag: StockOutOfSyncFlag | null }. */
export const STOCK_SYNC_EVENT = "sprks:stock-sync-changed";

/** Minimal doc shape the helpers read/mutate — mirrors booksSync's DocLike. */
type DocLike = {
  doc?: string;
  id?: string;
  stockOutOfSync?: StockOutOfSyncFlag | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
};

function emitStockSyncChanged(docNo: string, flag: StockOutOfSyncFlag | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(STOCK_SYNC_EVENT, { detail: { docNo, flag } }));
}

/** Merge one parcel's failure into a doc's existing flag (or start a new one).
 *  Keyed by parcelId so a re-run replaces that parcel's entry instead of
 *  stacking duplicates. Pure — the persistence half is markStockOutOfSync. */
export function mergeStockOutOfSync(
  current: StockOutOfSyncFlag | null | undefined,
  entry: StockOutOfSyncParcel,
): StockOutOfSyncFlag {
  const kept = (current?.parcels ?? []).filter((p) => p.parcelId !== entry.parcelId);
  return {
    at: new Date().toISOString(),
    parcels: [...kept, { ...entry, detail: (entry.detail ?? "").slice(0, 200) }],
  };
}

/** Mark one parcel's carats as still in stock on a committed doc. Sets the
 *  in-memory flag + emits the live event synchronously (so a killed nav still
 *  leaves the operator's screen honest), then persists the `data`-only merge
 *  in the background — the same order, and the same patch helper, booksSync
 *  uses. `data`-only matters: the doc row's status column must not be touched
 *  by a stock failure. */
/** How many times the marker's own write is retried, and how long it waits
    between tries. Short and few: the common miss is the document row not being
    on the server YET (the commit's own upsert is in flight beside this), which
    settles in well under a second. */
const MARK_ATTEMPTS = 4;
const MARK_BACKOFF_MS = 400;

/** What happened to the marker's OWN write. */
export type StockMarkOutcome =
  /** On the document row. It survives a reload. */
  | "persisted"
  /** In memory and on screen only — the row write never landed. The operator
      has been told, because a badge that disappears on reload is worse than no
      badge: the document then reads perfectly clean over unmoved stock. */
  | "in-memory-only"
  /** Nothing to write to (no doc number). */
  | "skipped";

export async function markStockOutOfSync(
  doc: DocLike,
  entry: StockOutOfSyncParcel,
): Promise<StockMarkOutcome> {
  const docNo = doc.doc ?? doc.id;
  if (!docNo) return "skipped";
  const flag = mergeStockOutOfSync(doc.stockOutOfSync, entry);
  doc.stockOutOfSync = flag; // mutate the shared object so re-renders see it
  emitStockSyncChanged(docNo, flag);

  /* THE MARKER'S OWN WRITE CAN FAIL, AND USED TO BE TREATED AS SUCCESS
     (gate finding, 2026-07-26). Two ways: the patch throws (network, RLS), or
     it returns false because the committed document row is not on the server
     yet — the commit's own upsert is racing this one. Either way the badge
     existed only in this tab's memory and vanished on reload, leaving a
     clean-looking committed document over stock that never moved. That is the
     precise state this whole mechanism exists to make impossible.

     So: retry a few times with a short backoff (the row-not-there case settles
     almost immediately), and if it still will not land, SAY SO. A warning the
     operator can see beats a warning that quietly evaporates. */
  const entity = typeof doc.entity === "string" ? doc.entity : undefined;
  let lastError: unknown;
  for (let attempt = 1; attempt <= MARK_ATTEMPTS; attempt += 1) {
    try {
      const { patchDocumentData } = await import("@/lib/supabase/documentsRepo");
      const landed = await patchDocumentData(docNo, { stockOutOfSync: flag }, entity);
      if (landed) return "persisted";
      lastError = new Error("the document row was not found on the server");
    } catch (e) {
      lastError = e;
    }
    if (attempt < MARK_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, MARK_BACKOFF_MS * attempt));
    }
  }
  console.error("[stockSync] the out-of-sync marker could not be saved:", lastError);
  onMarkNotPersisted?.(docNo, entry, lastError);
  return "in-memory-only";
}

/** Called when the marker could not be written to the document row. The caller
    (the commit's failure path) wires this to a toast and an activity line, so
    the operator learns the warning is only on THIS screen and the document will
    look clean again after a reload. Injected rather than imported so this
    module keeps no dependency on the UI. */
let onMarkNotPersisted:
  | ((docNo: string, entry: StockOutOfSyncParcel, err: unknown) => void)
  | undefined;

export function setStockMarkFailureReporter(
  fn: ((docNo: string, entry: StockOutOfSyncParcel, err: unknown) => void) | undefined,
): void {
  onMarkNotPersisted = fn;
}

/** Drop one parcel from the flag (its carats finally moved), clearing the whole
 *  flag once no parcel is left. */
export async function clearStockOutOfSyncParcel(
  doc: DocLike,
  parcelId: string,
): Promise<void> {
  const docNo = doc.doc ?? doc.id;
  if (!docNo) return;
  const left = (doc.stockOutOfSync?.parcels ?? []).filter((p) => p.parcelId !== parcelId);
  const flag: StockOutOfSyncFlag | null =
    left.length > 0 ? { at: new Date().toISOString(), parcels: left } : null;
  doc.stockOutOfSync = flag;
  emitStockSyncChanged(docNo, flag);
  try {
    const { patchDocumentData } = await import("@/lib/supabase/documentsRepo");
    const entity = typeof doc.entity === "string" ? doc.entity : undefined;
    await patchDocumentData(docNo, { stockOutOfSync: flag }, entity);
  } catch (e) {
    console.warn("[stockSync] persist clear failed (non-fatal):", e);
  }
}

/** One operator-facing sentence for a failed parcel write — the toast text and
 *  the badge tooltip say the same thing, and both lead with the fact that
 *  matters: the carats did not move. */
export function stockOutOfSyncMessage(docNo: string, entry: StockOutOfSyncParcel): string {
  /* A credit note's failure is the mirror image — carats that never came BACK
     — and saying "did not leave stock" about a return would read as the
     opposite of what happened. */
  const what =
    entry.mode === "restore"
      ? "the returned carats did NOT go back into stock"
      : "the carats did NOT leave stock";
  return `${entry.parcelId}: ${what}. ${docNo} is committed and billed — ${entry.detail}`;
}

export type StockRetryOutcome =
  /** The take is now in the DB (first try or replayed on fresh numbers). */
  | { parcelId: string; result: "written"; row: Record<string, unknown> }
  /** The database already carried this take — nothing needed doing, and the
      badge is cleared. Distinguished from "written" so the caller does not
      claim it just moved carats it did not move. */
  | { parcelId: string; result: "already-applied" }
  /** A band this take drew from is no longer that band — the flag stays. */
  | { parcelId: string; result: "band-changed"; detail: string }
  /** The fresh row still does not cover the take — the flag stays. */
  | { parcelId: string; result: "refused-overdrawn"; detail: string }
  /** The replay could not move the FULL ask (parcel sorted since, band
      shrunk below the asked pieces) — nothing moved, the flag stays. */
  | { parcelId: string; result: "take-short"; detail: string }
  /** The DB records this operation with DIFFERENT figures than the plan —
      the flag stays; a human decides, never a silent clear. */
  | { parcelId: string; result: "applied-differently"; detail: string }
  /** Gone, or the CAS lost again — the flag stays. */
  | { parcelId: string; result: "lost"; detail: string }
  /** The retry itself threw — the flag stays. */
  | { parcelId: string; result: "error"; detail: string };

/** Re-run one flagged parcel's outtake write against a freshly-read row.
 *
 *  Deliberately routed through replayParcelOuttake (never writeParcelOuttake):
 *  the in-memory row is NOT a trustworthy baseline here — a refusal repairs it
 *  back to the DB's numbers, so writing it as-is would move nothing and report
 *  success. The replay always starts from the fresh row and re-gates. */
export async function retryStockOutOfSyncParcel(
  doc: DocLike,
  entry: StockOutOfSyncParcel,
  /* The row's metadata carrier — its id, uuid and kind, so the write knows what
     to target. Comes from the live snapshot now, not the seed fixture, which
     held none of the parcels the app really has. */
  parcelRow: Record<string, unknown> | undefined,
  deps?: ParcelWriteDeps,
): Promise<StockRetryOutcome> {
  try {
    const res = await replayParcelOuttake(
      {
        parcelId: entry.parcelId,
        /* Metadata carrier only — every stock figure on it is overwritten by
           the fresh row before the take is applied. */
        row: { ...(parcelRow ?? { id: entry.parcelId }) },
        asks: entry.asks,
        /* A credit note's return replays through the RESTORE kernel — running
           the outtake one on it would take the returned carats out again. */
        mode: entry.mode,
        outStatus: entry.outStatus,
        /* The three things that make a replay exact rather than merely
           plausible: the operation's name (so it cannot land twice), its
           chain-of-custody entry (so a successful retry leaves a trace on the
           parcel, which it did not before), and — carried on the asks — the
           pieces and band descriptions the take was decided against. */
        opKey: entry.opKey ?? "",
        event: entry.event,
      },
      deps,
    );
    if (res.outcome === "written-rebased") {
      await clearStockOutOfSyncParcel(doc, entry.parcelId);
      return { parcelId: entry.parcelId, result: "written", row: res.row };
    }
    if (res.outcome === "already-applied") {
      /* The database's own history says this take landed — the write that
         "failed" had in fact reached the server before it threw, or another tab
         replayed it first. Clearing the badge is the honest answer: the carats
         ARE where the document says they are, and replaying would double-debit
         a parcel that is already correct. */
      await clearStockOutOfSyncParcel(doc, entry.parcelId);
      return { parcelId: entry.parcelId, result: "already-applied" };
    }
    if (res.outcome === "refused-band-changed") {
      return {
        parcelId: entry.parcelId,
        result: "band-changed",
        detail: `band ${res.bands.join(", ")} has been re-sorted or merged since this document — it no longer holds the same stones, so nothing was moved. Check the parcel and correct the document`,
      };
    }
    if (res.outcome === "refused-overdrawn") {
      return {
        parcelId: entry.parcelId,
        result: "refused-overdrawn",
        detail: res.overdraws
          .map((o) =>
            `${o.subParcelId ? `band ${o.subParcelId}` : "parcel"} asks ${ctStr(o.want)} ct of ${ctStr(o.free)} free`,
          )
          .join("; "),
      };
    }
    if (res.outcome === "refused-take-short") {
      return {
        parcelId: entry.parcelId,
        result: "take-short",
        detail: res.short
          .map((s) =>
            `${s.subParcelId ? `band ${s.subParcelId}` : "the parcel"} can now give ${ctStr(s.tookCt)} ct${
              s.askedPcs != null ? ` / ${s.tookPcs} pcs` : ""
            } of the ${s.askedCt != null ? ctStr(s.askedCt) : "recorded"} ct${
              s.askedPcs != null ? ` / ${s.askedPcs} pcs` : ""
            } this document took — the parcel was re-sorted or its bands changed since. Nothing was moved; check the parcel and correct the document`,
          )
          .join("; "),
      };
    }
    if (res.outcome === "applied-differently") {
      return {
        parcelId: entry.parcelId,
        result: "applied-differently",
        detail: `the parcel's own history records ${res.recordedCt != null ? ctStr(res.recordedCt) : "no figure"} ct for this document, but the document now asks ${ctStr(res.plannedCt)} ct — it was likely edited after the stock moved. Nothing was moved or cleared; check the parcel's history against the document`,
      };
    }
    if (res.outcome === "no-baseline") {
      return {
        parcelId: entry.parcelId,
        result: "lost",
        detail:
          "there is no readable database row for this parcel here (hidden, or on the other book) — nothing was written",
      };
    }
    return {
      parcelId: entry.parcelId,
      result: "lost",
      detail: "the parcel is gone, or it kept changing under the write",
    };
  } catch (e) {
    return {
      parcelId: entry.parcelId,
      result: "error",
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}
