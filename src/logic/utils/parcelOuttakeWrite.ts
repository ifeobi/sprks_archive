/* Writing a parcel outtake to the DB WITHOUT last-writer-wins.

   WHY THIS EXISTS (review round 2, 2026-07-26). The commit gate judges a
   snapshot that may be up to LIVE_PARCEL_STOCK_MAX_AGE_MS old, so two
   operators can both validate against the same reading of one parcel and
   jointly overdraw it. The mirror then wrote each result with a plain upsert:
   the second write simply overwrote the first, and the carats the first sale
   took vanished from the DB while its invoice stayed on the books.

   The repo already had the answer for exactly this shape of problem — the
   production-card draw path (stoneReservation's parcelCas) reads the row, acts
   on fresh numbers and writes only while `updated_at` is unchanged. This is
   that pattern applied to the document outtake: re-read the parcel, re-run the
   SAME gate on the DB's current numbers, apply the take to them, and write
   under a compare-and-swap on that reading. Refuse — loudly — when the fresh
   numbers no longer allow it.

   ═══ TWO RULES THIS MODULE MAY NEVER BREAK (review round 4, 2026-07-26) ═══

   1. NO BASELINE → NO WRITE. There used to be a fall-through here: a plan with
      no `expectedUpdatedAt` (no live row for the parcel) took a blind whole-row
      upsert — the very writer the merge mirror was built to delete. The parcels
      that reach it are exactly the ones a whole-row write hurts most: one that
      is RLS-hidden, on the other book, or has no DB row at all. Its whole
      `data` blob would be authored from an in-memory snapshot that was never
      the database's. The branch is gone, the repo's unconditional upsert
      primitive is no longer imported here, and `ParcelWriteDeps` carries no
      unconditional write at all — the refusal (`no-baseline`) rides the
      caller's honest failure path (durable marker + toast + activity + Retry)
      like every other one. A break-it test greps this file for both.

   2. ONLY THE FIELDS THIS COMMIT COMPUTED. `updateStoneIfUnchanged` writes the
      row's ENTIRE `data` blob, so handing it the in-memory row replaced every
      field on it — deleting the events another writer appended and authoring a
      `prodCardDraws` list this commit never computed. The row that goes over
      the wire is therefore planned by the SAME merge planner the restore half
      uses (planCommittedParcelRow → planStoneMerge): the fresh row with only
      this commit's own changes on top, `events` APPENDED, `prodCardDraws`
      always the live one. The CAS rides on top of that, not instead of it.

   HONEST RESIDUAL, not a claim of atomicity. The gate and the write are still
   two round trips: two commits can interleave between them, and this does not
   change that. What it changes is who loses and how. Before, the loser was
   silent and the DB kept whichever write happened to land last. Now the loser
   re-checks, and either replays its take onto the winner's numbers or refuses
   with the overdraw message — the operator learns the stock did not move. A
   truly atomic commit belongs server-side (an RPC that gates and decrements in
   one transaction) and is deliberately out of scope here.

   ALSO NOT FIXED HERE (documented, cosmetic): a rebased row keeps the ledger
   events the commit already unshifted, so their `bal` figure is the balance the
   commit expected rather than the post-race one. The carats, pieces and avail
   are correct; the historical balance column on that one event can read one
   race behind. */

"use client";

import {
  bandFingerprint,
  CARAT_ROUNDING_TOLERANCE,
  computeOuttake,
  computeRestore,
  findParcelOverdraws,
  restoreStatus,
  type OuttakeLineShape,
  type OuttakeParcelShape,
  type ParcelAskLineShape,
  type ParcelOverdraw,
  type ParcelStockShape,
} from "@/logic/utils/parcelOuttake";
import {
  adoptLiveParcelStock,
  toLiveParcelStock,
} from "@/logic/utils/liveParcelStock";
import { planCommittedParcelRow } from "@/logic/stores/commitParcelMirror";
import { parcelStatusFromStone } from "@/ui/carats/parcelStockStatus";
import { fetchParcelById, updateStoneIfUnchanged } from "@/lib/supabase/stonesRepo";

type Row = Record<string, unknown>;

/** Which direction the recorded asks move carats. A CREDIT NOTE puts them back
    (`restore`); everything else takes them out (`draw`). Both halves share this
    module so a failed restore gets the same durable marker + Retry a failed
    draw does — the replay just runs the other kernel. */
export type ParcelWriteMode = "draw" | "restore";

/** Everything the write needs to redo its own work on fresh numbers. */
export type ParcelOuttakePlan = {
  parcelId: string;
  /** THIS DOCUMENT'S TAKE ON THIS PARCEL, named once and for all — the thing
      that makes the write idempotent (gate finding, 2026-07-26).

      The hole it closes: the replay re-reads, re-gates and re-applies the take.
      Run it in a second tab (or twice on one) against a parcel that has since
      been restored and it happily debits the stock a second time, because
      "does this row still cover 2 ct?" is a question about the row, not about
      whether THIS document already took them. Dev's older field-scoped merge
      could not do that; this writer could, which made it a regression.

      The key rides on the custody event the write appends, so the DATABASE
      itself carries the answer: if the fresh row's chain of custody already
      names this operation, the take has landed and nothing more is written.
      One mechanism, not two — the event has to be appended anyway (see
      `event` below), and `events` is already an append-only merge field. */
  opKey: string;
  /** The parcel's chain-of-custody entry for this take, stamped with `opKey`.
      Carried rather than left to the commit because a RETRY starts from a
      freshly-read row that never received it — before this, a successful retry
      moved the carats and left the parcel's own history with no line saying
      where they went, so the warning cleared over a document-shaped hole. */
  event?: Record<string, unknown>;
  /** The in-memory row the commit already mutated. NEVER written whole — it is
      the "after" side of the field diff (see planCommittedParcelRow). */
  row: Row;
  /** The PRE-mutation snapshot of that same row, so the write can tell what
      this commit actually changed from what it merely holds a stale copy of.
      Absent on a Retry (the row is a metadata carrier read back from a durable
      marker): the replay then diffs against the freshly-read row instead, so it
      still writes only what the replay itself computed. */
  baseline?: Row;
  /** What this document asked of THIS parcel, as the asks were BEFORE commit
      stamped the effective take on them (a stamped line asks for nothing, so
      the gate would skip it on replay). */
  asks: ParcelAskLineShape[];
  /** Bands this take drew from, by id, as they were described when the take was
      decided — the replay's proof that ".2" is still the same pile of stones.
      Carried alongside the asks so a marker read back from disk has it too. */
  bandFingerprints?: Record<string, string>;
  /** Draw (default) or restore. */
  mode?: ParcelWriteMode;
  /** updatedAt of the reading the take was computed from. ABSENT = there was no
      live row to lock against, and the write REFUSES — see rule 1 above. */
  expectedUpdatedAt?: string;
  /** Status to flip to when the replay depletes the parcel (SOLD / ON MEMO…). */
  outStatus?: string;
};

export type ParcelOuttakeWriteResult =
  /** CAS won against the reading the take was computed from. */
  | { outcome: "written" }
  /** The database already carries this exact operation — nothing was written,
      and nothing needed to be. Treated as success by every caller. */
  | { outcome: "already-applied" }
  /** A band this take drew from is no longer the band it drew from: it is gone,
      or a re-sort renumbered the ids and this one now describes other stones.
      Nothing is written — debiting the wrong pile is worse than not debiting. */
  | { outcome: "refused-band-changed"; bands: string[] }
  /** The row had moved; the take was re-gated and replayed onto it. */
  | { outcome: "written-rebased"; row: Row }
  /** No row to lock against (no live reading, or the DB row carries no
      `updated_at`). NOTHING is written — a blind whole-row write is not an
      option this module offers. */
  | { outcome: "no-baseline" }
  /** CAS lost and the fresh numbers no longer cover the take. Nothing written. */
  | { outcome: "refused-overdrawn"; overdraws: ParcelOverdraw[] }
  /** The replay could not move what the plan asked — the kernel produced no
      take (or a smaller one) for at least one ask: the parcel was sorted since,
      a band shrank below the asked pieces, or the ask no longer maps onto the
      row's shape. NOTHING is written and no opKey is stamped: reporting this as
      success used to clear the warning over stock that never moved, and the
      stamped key then poisoned every later Retry as "already applied"
      (review 2026-07-27). */
  | { outcome: "refused-take-short"; short: ParcelTakeShort[] }
  /** The database already carries this operation's key, but with DIFFERENT
      figures than this plan asks — someone re-committed the document with
      changed lines, or the recorded event predates an edit. Clearing the
      badge would silently bless the mismatch; nothing is written and the
      caller says it out loud. */
  | { outcome: "applied-differently"; recordedCt?: number; plannedCt: number }
  /** The parcel is gone, or the retry lost too. Nothing written. */
  | { outcome: "lost" };

/** One ask the replay could not honour in full. */
export type ParcelTakeShort = {
  subParcelId?: string;
  askedCt?: number;
  tookCt: number;
  askedPcs?: number;
  tookPcs: number;
};

/** Redo the commit's take against the row the DB actually holds now.

    Returns a NEW row (the in-memory one is left exactly as the commit made it,
    so a refusal changes nothing), the same row as it stood BEFORE the asks were
    applied (the field-diff baseline a Retry has no other way to get) plus
    whatever the gate finds. A non-empty `overdraws` means the take is no longer
    possible and the row must NOT be written. Pure — no I/O — so the race path is
    testable without a DB. */
/** Has the database already been told about this exact operation? Read off the
    fresh row's own chain of custody, which is where the write puts the key. */
export function parcelOpAlreadyApplied(fresh: Row, opKey: string): boolean {
  return parcelOpEventFor(fresh, opKey) !== undefined;
}

/** The custody entry the database holds for this operation, when it holds one —
    so a caller can check the RECORDED figures against the plan's, not just the
    key's existence. */
export function parcelOpEventFor(fresh: Row, opKey: string): Row | undefined {
  if (!opKey) return undefined;
  const events = Array.isArray(fresh.events) ? (fresh.events as Array<Row>) : [];
  return events.find((e) => e && typeof e === "object" && e.opKey === opKey);
}

/** Total carats a plan's asks name, when they name any (an old marker whose
    asks carry no figures yields undefined — existence is all we can check). */
export function plannedCaratTotal(plan: ParcelOuttakePlan): number | undefined {
  let sum = 0;
  let named = false;
  for (const ask of plan.asks) {
    if (typeof ask.caratWeight === "number") {
      sum += Math.max(0, ask.caratWeight);
      named = true;
    }
  }
  return named ? sum : undefined;
}

/** Which of this take's bands the fresh row can no longer honour — gone, or
    renumbered onto a different pile of stones. An ask with no fingerprint
    recorded (a marker written before this existed) is checked for EXISTENCE
    only: refusing every legacy marker would be a worse failure than the one
    this guards against. */
export function changedBands(plan: ParcelOuttakePlan, fresh: Row): string[] {
  const bands = Array.isArray(fresh.subs) ? (fresh.subs as Array<Row>) : [];
  const bad: string[] = [];
  for (const ask of plan.asks) {
    const id = ask.subParcelId;
    if (!id) continue;
    const band = bands.find((b) => b?.id === id);
    if (!band) {
      if (!bad.includes(id)) bad.push(id);
      continue;
    }
    const expected = ask.bandFingerprint ?? plan.bandFingerprints?.[id];
    if (expected == null) continue; // legacy marker — existence is all we know
    if (bandFingerprint(band as { sieve?: unknown; mm?: unknown }) !== expected) {
      if (!bad.includes(id)) bad.push(id);
    }
  }
  return bad;
}

export function rebaseParcelOuttake(
  plan: ParcelOuttakePlan,
  fresh: Row,
): { row: Row; before: Row; overdraws: ParcelOverdraw[]; short: ParcelTakeShort[] } {
  const row: Row = { ...plan.row };
  /* Bands are mutated by the replay — clone them, or a refusal would leave the
     in-memory row half-rebased. */
  if (Array.isArray(row.subs)) {
    row.subs = (row.subs as Array<Row>).map((s) => ({ ...s }));
  }
  /* The chain of custody is stamped by the replay — clone it, or the stamp
     lands in plan.row's own array and a SECOND CAS attempt then finds its own
     event already inside its "before": the diff carries nothing, and the
     attempt that wins writes the carats with no opKey and no custody line
     (review 2026-07-27). The idempotency this module exists for would erase
     itself exactly when the write is retried. */
  if (Array.isArray(row.events)) {
    row.events = (row.events as Array<Row>).map((e) =>
      e && typeof e === "object" ? { ...e } : e,
    );
  }
  /* Same adoption the commit does, against the winner's row: stock truth in,
     the commit's own status / events / metadata left alone. absentIsTruth:
     the carrier row's figures are the commit's own mutations, so a figure or
     band the DB does not hold must land as an absence here — keeping it would
     write the stale mutation back (avail decremented from a value the DB never
     had; a merged-away band resurrected into `subs`). */
  adoptLiveParcelStock(row, toLiveParcelStock(fresh), { absentIsTruth: true });

  /* THE STATUS IS REBASED TOO (review round 3, 2026-07-26). adoptLiveParcelStock
     deliberately adopts only stock — status vocabulary is the caller's. But the
     row this replay starts from is the one the COMMIT already mutated, and the
     commit flipped it to the out-status when ITS plan depleted the parcel. A
     race whose winner RESTORED carats (a void, a credit note, a correction)
     leaves a fresh row with stock again, and the replay then wrote positive
     carats under a terminal SOLD — a parcel that reads sold out while holding
     goods, invisible to every active-stock list. So take the DB's status as the
     baseline and let the depletion below re-decide it from the fresh numbers.

     Through parcelStatusFromStone, NOT off the column: the `status` column
     holds the lossy enum ("avl-ins"), and copying that onto the row would
     persist it as the parcel's native word — the exact round-trip bug the
     Parcels hydrate and the merge mirror's normalizeFresh both exist to stop. */
  row.status = parcelStatusFromStone(fresh as { uiStatus?: unknown; status?: unknown });

  /* The diff baseline for a Retry: the fresh row's stock on the plan's carrier
     row, before a single ask has been applied. Everything the write then sends
     is something the replay itself computed. */
  const before: Row = JSON.parse(JSON.stringify(row)) as Row;

  /* THE REPLAY MUST PROVE THE ASK LANDED (review 2026-07-27). computeOuttake /
     computeRestore answer "what can this row give?" — null, or a CLAMPED take —
     and the old loops accepted whatever came back. A whole-parcel ask against a
     parcel sorted into bands since the commit produced NO take at all; a band
     that shrank produced a smaller one. Both were then written (or "written" as
     a no-op), reported as success, custody-stamped — and the stamped key made
     every later Retry answer "already applied". Anything short of the full ask
     is now a refusal: nothing written, nothing stamped, said out loud. */
  const short: ParcelTakeShort[] = [];
  const recordShort = (
    ask: ParcelAskLineShape,
    tookCt: number,
    tookPcs: number,
    /* A kernel that answered null moved NOTHING for this ask — that is a
       shortfall even when the ask names no figure (a whole-parcel ask against
       a parcel sorted since names none, and is exactly the case that used to
       no-op silently). A numeric comparison alone can't see it. */
    kernelRefused = false,
  ): void => {
    const askedCt = typeof ask.caratWeight === "number" ? ask.caratWeight : undefined;
    const askedPcs = typeof ask.piecesMoved === "number" ? ask.piecesMoved : undefined;
    const ctShort = askedCt != null && tookCt + CARAT_ROUNDING_TOLERANCE < askedCt;
    const pcsShort = askedPcs != null && askedPcs > 0 && tookPcs < askedPcs;
    if (kernelRefused || ctShort || pcsShort) {
      short.push({ subParcelId: ask.subParcelId, askedCt, tookCt, askedPcs, tookPcs });
    }
  };

  if (plan.mode === "restore") {
    /* A restore can never overdraw — it puts carats back — so there is no
       free-carat gate. It CAN still fail to land where the take came from: a
       parcel sorted into bands since the sale has no honest home for a
       band-less return (a headline-only restore breaks Σ-bands = parcel), and
       a missing band is the fingerprint guard's refusal. Those are refusals,
       not skips. It un-flips a doc-driven out-status exactly as the credit-note
       block does; a structural ARCHIVED / SPLIT / MERGED stays put. */
    for (const ask of plan.asks) {
      const nowSorted =
        !ask.subParcelId && Array.isArray(row.subs) && (row.subs as Array<Row>).length > 0;
      const back = nowSorted
        ? null
        : computeRestore(row as unknown as OuttakeParcelShape, ask as OuttakeLineShape);
      if (!back) {
        recordShort(ask, 0, 0, true);
        continue;
      }
      if (back.sub && Array.isArray(row.subs)) {
        const sub = (row.subs as Array<Row>).find((s) => s.id === back.sub!.id);
        if (sub) {
          sub.ct = back.sub.ct;
          sub.pcs = back.sub.pcs;
        }
      }
      row.ct = back.parcel.ct;
      row.pcs = back.parcel.pcs;
      row.avail = back.parcel.avail;
      recordShort(ask, back.tookCt, back.tookPcs);
    }
    if (short.length > 0) return { row, before, overdraws: [], short };
    const un = restoreStatus(row.status as string | undefined);
    if (un) row.status = un;
    stampCustodyEvent(plan, row);
    return { row, before, overdraws: [], short: [] };
  }

  const overdraws = findParcelOverdraws(plan.asks, (id) =>
    id === plan.parcelId ? (row as unknown as ParcelStockShape) : undefined,
  );
  if (overdraws.length > 0) return { row, before, overdraws, short: [] };

  /* Depletion is a property of the row AFTER every ask, not of any one of them:
     each computeOuttake reads the row the previous ask already mutated, so the
     last real take carries the final verdict. */
  let depleted = false;
  for (const ask of plan.asks) {
    const out = computeOuttake(row as unknown as OuttakeParcelShape, ask);
    if (!out) {
      recordShort(ask, 0, 0, true);
      continue;
    }
    if (out.sub && Array.isArray(row.subs)) {
      const sub = (row.subs as Array<Row>).find((s) => s.id === out.sub!.id);
      if (sub) {
        sub.ct = out.sub.ct;
        sub.pcs = out.sub.pcs;
      }
    }
    row.ct = out.parcel.ct;
    row.pcs = out.parcel.pcs;
    row.avail = out.parcel.avail;
    depleted = out.depleted;
    recordShort(ask, out.tookCt, out.tookPcs);
  }
  if (short.length > 0) return { row, before, overdraws: [], short };
  if (depleted && plan.outStatus) row.status = plan.outStatus;
  stampCustodyEvent(plan, row);
  return { row, before, overdraws: [], short: [] };
}

/** Put this take's chain-of-custody entry on the row, unless it is already
    there — which it is on the FIRST-TRY path, because the commit unshifted it
    before handing the plan over, and is not on a RETRY, whose carrier row was
    read fresh from the database.

    Both halves of the finding live here: the retry gets its custody line (the
    warning used to clear with nothing in the parcel's history to show for it),
    and the entry carries `opKey`, which is what makes a second replay of the
    same take recognise itself. `bal` is re-stated from the row AFTER the asks
    have been applied, so a rebased write records the balance that actually
    landed rather than the one the original commit expected. */
function stampCustodyEvent(plan: ParcelOuttakePlan, row: Row): void {
  if (!plan.opKey) return;
  if (!Array.isArray(row.events)) row.events = [];
  const events = row.events as Array<Row>;
  if (events.some((e) => e && typeof e === "object" && e.opKey === plan.opKey)) return;
  /* NO EVENT SUPPLIED IS NOT A REASON TO SKIP THE KEY. Only SI, PF and CO get a
     named custody type; any other stock-moving subtype reaches here with none —
     and if the key rode only on a supplied event, exactly those takes would
     have no idempotency at all, which is the hole this whole mechanism exists
     to close. A minimal entry is written instead: it says what moved, when, and
     under which document, which is the least a chain of custody can say. */
  const fallback: Row = {
    date: new Date().toISOString().slice(0, 10),
    type: plan.mode === "restore" ? "STOCK RETURN" : "STOCK OUT",
    comment: "Recorded by the stock write",
  };
  /* The entry SAYS WHAT MOVED whenever the plan can: a custody line with no
     figure can't testify later (the applied-differently check reads it), and
     "goods moved, amount unrecorded" is barely custody at all. A supplied
     event's own figure wins; the planned total only fills silence. */
  const plannedCt = plannedCaratTotal(plan);
  const signedCt =
    plannedCt != null ? (plan.mode === "restore" ? plannedCt : -plannedCt) : undefined;
  events.unshift({
    ...(signedCt != null ? { ct: signedCt } : {}),
    ...(plan.event ?? fallback),
    opKey: plan.opKey,
    ...(typeof row.ct === "number" ? { bal: row.ct } : {}),
  });
}

/** The DB half, injectable so the race path can be driven in a test.

    There is deliberately NO unconditional `write` here. A writer that can only
    compare-and-swap cannot silently become a last-writer-wins upsert again —
    the shape of the module is the guarantee, not a comment asking for care. */
export type ParcelWriteDeps = {
  fetchParcel(parcelId: string): Promise<Row | undefined>;
  writeIfUnchanged(row: Row, expectedUpdatedAt: string): Promise<boolean>;
};

/* The real DB. Not exported — nothing outside this module should reach the
   repo through it; a test supplies its own deps instead. */
const supabaseParcelWriteDeps: ParcelWriteDeps = {
  /* ONE ROW, NOT EVERY PARCEL (gate finding, 2026-07-26). This used to page the
     whole parcel table on every CAS attempt — up to four full reads for one
     document that draws from two parcels and loses a race. `fetchParcelById`
     selects the single row by the id the app uses (its legacy id, or its uuid
     when it has no operator-facing one), under the same dual-book read scope. */
  fetchParcel: (parcelId) => fetchParcelById(parcelId),
  writeIfUnchanged: (row, expectedUpdatedAt) => updateStoneIfUnchanged(row, expectedUpdatedAt),
};

/** ONE retry: a second lost CAS is contention this path should not spin on —
    it reports "lost" and the caller says so. Each attempt RE-READS: retrying
    against the reading that already lost is not a retry. */
const PARCEL_WRITE_ATTEMPTS = 2;

type ApplyResult =
  | { outcome: "written"; rebased: boolean; row: Row }
  | { outcome: "already-applied" }
  | { outcome: "applied-differently"; recordedCt?: number; plannedCt: number }
  | { outcome: "no-baseline" }
  | { outcome: "refused-band-changed"; bands: string[] }
  | { outcome: "refused-overdrawn"; overdraws: ParcelOverdraw[] }
  | { outcome: "refused-take-short"; short: ParcelTakeShort[] }
  | { outcome: "lost" };

/** Read → re-gate → apply → merge → compare-and-swap. The one write path.

    `expected` is the reading the caller believes the DB is still on; when the
    fresh row disagrees the result is flagged `rebased` so the caller can bring
    its in-memory row (and the screen) onto the numbers that actually landed. */
async function applyParcelWrite(
  plan: ParcelOuttakePlan,
  deps: ParcelWriteDeps,
  expected?: string,
): Promise<ApplyResult> {
  let rebased = expected == null;
  for (let attempt = 0; attempt < PARCEL_WRITE_ATTEMPTS; attempt++) {
    const fresh = await deps.fetchParcel(plan.parcelId);
    if (!fresh) return { outcome: "lost" };
    const stamp = typeof fresh.updatedAt === "string" ? fresh.updatedAt : "";
    /* No `updated_at` on the row we just read = no lock to write under. Rule 1:
       refuse rather than fall back to a whole-row write. */
    if (!stamp) return { outcome: "no-baseline" };
    if (stamp !== expected) rebased = true;

    /* IDEMPOTENCY, BEFORE ANYTHING IS RE-GATED (gate finding, 2026-07-26). The
       row already carries this operation in its chain of custody, so the carats
       are out and re-applying them would debit the parcel twice — which is
       exactly what a second tab, or a Retry on a write that actually landed
       before it threw, used to do. Asking the row "have I been here?" is not
       the same question as "can you still afford it?", and only the first one
       is safe to ask twice. */
    const recordedOp = parcelOpEventFor(fresh, plan.opKey);
    if (recordedOp) {
      /* The key alone says "this operation landed" — but landed AS WHAT? A
         re-commit whose lines were edited carries the same key with different
         asks, and clearing on the key alone would report the NEW take as
         landed because the OLD one did (review 2026-07-27). When both sides
         name their carats, they must agree; a legacy entry with no figure
         keeps the existence-only behaviour. */
      const plannedCt = plannedCaratTotal(plan);
      const recordedCt =
        typeof recordedOp.ct === "number" ? Math.abs(recordedOp.ct as number) : undefined;
      if (
        plannedCt != null &&
        recordedCt != null &&
        Math.abs(recordedCt - plannedCt) > CARAT_ROUNDING_TOLERANCE
      ) {
        return { outcome: "applied-differently", recordedCt, plannedCt };
      }
      return { outcome: "already-applied" };
    }

    /* AND THE BANDS MUST STILL BE THE BANDS. Band ids are positional, so a
       concurrent merge or re-sort can leave ".2" pointing at a different pile.
       Checked before the take is applied, and a failure is a refusal rather
       than a skip: the old code walked past a missing band and carried on with
       the rest, which is how a replay could debit the wrong stones. */
    const movedBands = changedBands(plan, fresh);
    if (movedBands.length > 0) return { outcome: "refused-band-changed", bands: movedBands };

    const { row, before, overdraws, short } = rebaseParcelOuttake(plan, fresh);
    if (overdraws.length > 0) return { outcome: "refused-overdrawn", overdraws };
    if (short.length > 0) return { outcome: "refused-take-short", short };

    /* Only what this commit changed, on top of what the DB holds now. */
    const merged = planCommittedParcelRow(plan.baseline ?? before, row, fresh);
    /* Nothing to write — the DB already holds exactly this. Reporting it as
       written is honest: the carats are where the document says they are. */
    if (!merged) return { outcome: "written", rebased, row };
    if (await deps.writeIfUnchanged(merged, stamp)) {
      return { outcome: "written", rebased, row };
    }
    /* CAS lost — someone wrote between our read and our write. Loop: re-read
       the newer row, re-gate the take on it and re-apply. */
  }
  return { outcome: "lost" };
}

/** The outcomes a replay can reach — it never takes the first-try path, because
    it always starts from a freshly-read row. */
export type ParcelOuttakeReplayResult = Extract<
  ParcelOuttakeWriteResult,
  {
    outcome:
      | "written-rebased"
      | "already-applied"
      | "applied-differently"
      | "refused-band-changed"
      | "refused-overdrawn"
      | "refused-take-short"
      | "lost"
      | "no-baseline";
  }
>;

/** Re-read the parcel, re-gate the take on the DB's current numbers and write
    it under a CAS on THAT reading.

    Exported because it is also the whole of a Retry (see stockSync): after a
    failed write the in-memory row is not a baseline anyone should trust — it
    may still hold the take the DB refused, or have been repaired back to the
    DB's numbers — so a retry must always come through here rather than through
    writeParcelOuttake's first-try CAS. */
export async function replayParcelOuttake(
  plan: ParcelOuttakePlan,
  deps: ParcelWriteDeps = supabaseParcelWriteDeps,
): Promise<ParcelOuttakeReplayResult> {
  const res = await applyParcelWrite(plan, deps);
  if (res.outcome === "written") return { outcome: "written-rebased", row: res.row };
  return res;
}

/** Persist one parcel's stock move, losing loudly instead of last-writer-wins. */
export async function writeParcelOuttake(
  plan: ParcelOuttakePlan,
  deps: ParcelWriteDeps = supabaseParcelWriteDeps,
): Promise<ParcelOuttakeWriteResult> {
  /* RULE 1. No live reading for this parcel — it is hidden, on the other book,
     or has no row at all. There is nothing to compare-and-swap against and
     nothing trustworthy to merge onto, so nothing is written. */
  if (!plan.expectedUpdatedAt) return { outcome: "no-baseline" };
  const res = await applyParcelWrite(plan, deps, plan.expectedUpdatedAt);
  if (res.outcome !== "written") return res;
  return res.rebased ? { outcome: "written-rebased", row: res.row } : { outcome: "written" };
}
