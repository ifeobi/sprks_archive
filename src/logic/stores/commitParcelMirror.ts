/* ═══ The DOCUMENT-side parcel mirror — merge + compare-and-swap ═══
   "use client" — runs only in the browser, alongside draftDocumentStore.

   ─── WHY THIS EXISTS ───
   Committing a sale (and voiding one) mutates the shared in-memory parcel row
   and then mirrors it to the `stones` table. Until now that mirror was a plain
   whole-row `upsertStone` of a snapshot the store may have been holding for a
   long time: last-write-wins over EVERY field, including ones the commit never
   touched.

   That is the same hazard the Parcels screen's mirror was fixed for on
   2026-07-26, and it is worse here because the numbers are money. A parcel is
   a SHARED POOL — `reserveParcelForCard` / `freeParcelFromCard` /
   `consumeParcelForCard` and the atomic `closeout_move_parcel_draw`
   transaction all write the same row from outside this store. A sale commit
   that lands right after a close-out move restores the pre-move `ct` AND the
   pre-move `prodCardDraws`, while the quarantine bucket keeps its credit and
   the append-only ledger keeps answering "already applied". The same carats
   then exist in both places, and the move can never legitimately be redone:
   a silent double-count the ledger cannot repair.

   ─── WHAT THIS DOES INSTEAD ───
   The exact discipline `Parcels.tsx` already proved, reused (not re-invented)
   through `stonesRepo.saveStoneMerged`:

     • re-read the row,
     • apply ONLY the fields this commit / void actually changed
       (`planStoneMerge`, pure + unit-tested),
     • append the new ledger event instead of overwriting the whole log,
     • write CONDITIONALLY on `updated_at` — a lost compare-and-swap re-reads
       the newer row and re-applies the same change on top of it,
     • REFUSE, writing nothing, when the carats/availability this commit
       computed from are no longer what the database holds. The commit's
       absolute numbers came from a balance that no longer exists, so writing
       them would erase whatever landed in between. Refuse rather than guess —
       the same posture `closeout_move_parcel_draw` itself takes.

   Nothing here is silent: a refused / lost / vanished write toasts the
   operator and lands a persistent activity line naming the document and the
   parcel, so the drift is visible instead of showing up weeks later as an
   unexplained double-count.

   Scope: PARCELS only. Singles, gems, gem-parcels, jewels, mountings and
   findings keep the plain whole-row mirror — none of them is a shared carat
   pool, none carries `prodCardDraws`, and none is written by the close-out
   transaction. */

"use client";

import { pushActivity } from "@/data/activity-log";
import { planStoneMerge } from "@/lib/supabase/stoneMergePlan";
import { saveStoneMerged, type StoneMergeSaveResult } from "@/lib/supabase/stonesRepo";
import { emitToast } from "@/ui/Toast";
import {
  PARCEL_INVENTORY_GUARD_FIELDS,
  PARCEL_SERVER_OWNED_FIELDS,
  parcelStatusFromStone,
  parcelToRow,
} from "@/ui/carats/parcelStockStatus";

type Row = Record<string, unknown>;

/** A parcel's `events` array is an append-only chain of custody (SELL / BUY /
    VOID / CREDIT_NOTE / CONSIGN RETURN …), written newest-first by `unshift`.
    A commit adds ONE entry to it; writing its whole stale copy back would drop
    every entry another writer appended meanwhile. Only the added entry lands.
    Deliberately not shared with the Parcels screen's policy: a split / sort on
    that screen rewrites the list wholesale, which is a different contract. */
export const PARCEL_APPEND_ONLY_FIELDS = ["events"] as const;

/** Deep copy of a parcel row, taken BEFORE the commit mutates it. It has to be
    deep: the commit mutates `subs[i].ct` in place and `unshift`es into
    `events`, so a shallow spread would share those arrays and the "before"
    would silently equal the "after" — the merge would then see no change and
    write nothing (or, worse, treat a moved band as untouched). */
export function snapshotParcelBaseline(p: Row): Row {
  try {
    return JSON.parse(JSON.stringify(p)) as Row;
  } catch {
    /* Unserialisable row (a cycle, a Date) — copy the three nested structures
       the document paths actually mutate, so the diff still sees a real
       BEFORE rather than the mutated object. */
    const out: Row = { ...p };
    for (const k of ["subs", "events", "prodCardDraws", "prodCardConsumptions"]) {
      const v = p[k];
      if (Array.isArray(v)) {
        out[k] = v.map((e) => (e && typeof e === "object" ? { ...(e as Row) } : e));
      }
    }
    return out;
  }
}

/** Line the three rows up in ONE field space before they are diffed.
    `parcelToRow` on every side so `kind` / `entity` / `status` are computed
    identically (otherwise they read as "changed" on every save), and the
    freshly-read row additionally gets its NATIVE status word back — the column
    holds the lossy enum, so diffing against it would write "avl-ins" into
    data.uiStatus and a SOLD parcel would round-trip to available. */
const toParcelRow = (p: Row) =>
  parcelToRow(p as unknown as { id: string; status: string; synthetic?: boolean; entity?: string }) as Row;
const freshParcelRow = (f: Row) => toParcelRow({ ...f, status: parcelStatusFromStone(f) });

/** Plan the row a COMMIT's own parcel write should actually send over the wire.

    THE SAME field scoping the merge mirror uses — only the fields this writer
    really changed land on top of the row the database holds now, `events` are
    APPENDED instead of overwritten with a stale copy, and `prodCardDraws` is
    never authored — but deliberately WITHOUT the inventory guard.

    Why without: the guard's answer to "the carats moved under me" is to refuse,
    because a merge planner has no way to recompute an absolute carat figure.
    The outtake writer does have one — it re-reads the parcel and re-runs the
    overdraw gate on the fresh numbers (rebaseParcelOuttake) before it gets
    here, which is strictly stronger than refusing. Handing it the guard as well
    would turn every winnable race into a refusal.

    `null` = nothing to write. Pure; no I/O. */
export function planCommittedParcelRow(prev: Row | null, next: Row, fresh: Row): Row | null {
  const plan = planStoneMerge(prev ? toParcelRow(prev) : null, toParcelRow(next), freshParcelRow(fresh), {
    neverWrite: PARCEL_SERVER_OWNED_FIELDS,
    appendFields: PARCEL_APPEND_ONLY_FIELDS,
  });
  return plan.action === "write" ? plan.row : null;
}

/** Mirror ONE parcel the commit / void changed, safely. `prev` is the
    pre-mutation snapshot; `next` is the mutated row. */
export async function saveCommittedParcel(
  prev: Row | null,
  next: Row,
): Promise<StoneMergeSaveResult> {
  /* Both sides go through `parcelToRow` so `kind` / `entity` / `status` are
     computed identically on the baseline and on the mutated row — otherwise
     they would read as "changed" on every save. `kind` resolves exactly as the
     old blind mirror's `kindOf` did (synthetic → parcel-lab). */
  return saveStoneMerged(prev ? toParcelRow(prev) : null, toParcelRow(next), {
    guardFields: PARCEL_INVENTORY_GUARD_FIELDS,
    neverWrite: PARCEL_SERVER_OWNED_FIELDS,
    appendFields: PARCEL_APPEND_ONLY_FIELDS,
    /* The read and the write speak different status vocabularies (the column
       holds the lossy enum, the store the native word), so line the fresh row
       up with the store's shape before diffing — exactly as the Parcels
       hydrate does. Without it every save looks like a status change and the
       lossy enum gets written back into data.uiStatus. */
    normalizeFresh: (f) => freshParcelRow(f as Row),
  });
}

/** Operator-facing sentence for an outcome that did NOT land. `null` for the
    outcomes that are fine (merged / unchanged / inserted). Pure — unit-tested
    without touching Supabase. */
export function parcelMirrorProblem(
  outcome: StoneMergeSaveResult["outcome"],
  parcelId: string,
  docNo: string,
): string | null {
  switch (outcome) {
    case "refused-stale":
      return `${parcelId}: its carats changed elsewhere while ${docNo} was being committed, so the stock move was NOT saved to the database. Reload Parcels and check the balance before re-issuing.`;
    case "lost-race":
      return `${parcelId} is being changed by someone else right now — ${docNo}'s stock move was NOT saved. Reload Parcels and check the balance.`;
    case "row-gone":
      return `${parcelId} is no longer readable here (removed, or on the other book) — ${docNo}'s stock move was NOT saved.`;
    default:
      return null;
  }
}

/** One parcel's result, handed back so the CALLER can do what only it can:
    persist a durable out-of-sync marker on the document and offer a Retry. The
    toast + activity line are still raised here (every caller wants them). */
export type ParcelMirrorReport = {
  parcelId: string;
  outcome: StoneMergeSaveResult["outcome"] | "error";
  /** Operator-facing sentence, or null when the write landed fine. */
  problem: string | null;
};

/** Mirror every parcel a commit / void touched. Fire-and-forget by design (the
    caller does not await it), de-duped by id, one row at a time — same shape
    as the mirror it replaces, only the WRITE is now safe. */
export async function mirrorParcelRows(
  rows: Row[],
  baselines: Map<string, Row>,
  ctx: { docNo: string; entity?: string },
): Promise<ParcelMirrorReport[]> {
  const uniq = Array.from(
    new Map(rows.map((r) => [String((r as { id?: unknown }).id), r])).values(),
  );
  const report: ParcelMirrorReport[] = [];
  for (const r of uniq) {
    const id = String((r as { id?: unknown }).id ?? "");
    try {
      const res = await saveCommittedParcel(baselines.get(id) ?? null, r);
      const problem = parcelMirrorProblem(res.outcome, id, ctx.docNo);
      report.push({ parcelId: id, outcome: res.outcome, problem });
      if (!problem) continue;
      console.error("[draftDocumentStore] parcel mirror not saved:", id, res.outcome, res.fields ?? "");
      emitToast(problem, "error");
      pushActivity({
        actor: "System",
        action: "stock mirror needs review",
        target: id,
        targetType: "parcel",
        detail: problem.slice(0, 200),
        entity: ctx.entity ?? "br",
        navId: `${ctx.entity ?? "br"}-parcels`,
      });
    } catch (err) {
      console.error("[draftDocumentStore] parcel mirror failed:", id, err);
      report.push({
        parcelId: id,
        outcome: "error",
        problem: `${id}: the stock write failed (${err instanceof Error ? err.message : String(err)}) — retry it`,
      });
    }
  }
  return report;
}
