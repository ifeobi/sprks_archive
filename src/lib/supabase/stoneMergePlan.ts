/* Pure merge planner for a stock screen's whole-row save — NO Supabase
   imports, so the whole decision is unit-testable without mocking the DB
   (same convention as ./stoneRowMap).

   ═══ WHY THIS EXISTS ═══
   The stock screens hold their list in React state, hydrate it once on mount,
   and mirror every change back as a WHOLE-ROW upsert (useStoneMirror →
   stonesRepo.upsertStone). That is last-write-wins over every field of the
   row, including fields the screen never displayed and the operator never
   touched — so an edit to a parcel's colour re-writes its carats, its
   available balance and its production-card draw list from a snapshot that
   may be minutes old.

   That is not a cosmetic staleness. `closeout_move_parcel_draw` moves a
   card's melee out of the source parcel and into a quarantine bucket in ONE
   database transaction, and records the move in an append-only ledger that is
   the idempotency proof. A whole-row save that lands right after that
   transaction commits restores the pre-move `ct` AND the pre-move
   `prodCardDraws` — while the bucket credit and the ledger row survive. The
   same carats then exist in BOTH places (a real double-count), and because
   the ledger says the move already happened the function will never redo it:
   the next attempt reports `needs-review` forever.

   ═══ WHAT THIS PLANNER DOES ═══
   Given the last-reconciled snapshot (`prev`), the row the screen wants to
   write (`next`) and the row as it exists in the database RIGHT NOW (`fresh`),
   it decides one of three things:

     write   — apply ONLY the fields the operator actually changed on top of
               the fresh row. Everything untouched keeps the database's value,
               so a concurrent close-out move, reserve or release survives.
     skip    — nothing changed; do not write at all.
     refuse  — an INVENTORY-GUARDED field (carats / availability) was edited
               against a baseline the row has since moved off. Neither value
               is trustworthy: the operator's number was computed from the old
               balance, and blindly writing it would erase the change that
               landed in between. Refuse and let the caller surface it —
               the same "refuse rather than guess" posture the close-out
               transaction itself takes when the parcel and the ledger
               disagree.

   `appendFields` are the third shape: an append-only LOG (a parcel's `events`
   chain of custody). Writing the writer's whole stale array back would delete
   every entry appended in between, so only the entries it actually ADDED are
   re-applied on top of the live log.

   `neverWrite` fields are ALWAYS taken from the fresh row, whatever the
   screen holds: those are server-owned (a production card's draw list is
   written by the reservation layer and by the close-out transaction, never by
   a stock screen), so a stale copy of one can only ever resurrect something
   that was legitimately removed.

   The caller still has to make the write itself CONDITIONAL on the row not
   having changed since `fresh` was read (compare-and-swap on `updated_at`) —
   this module closes the wide window (a whole screen session), the CAS closes
   the narrow one (read → write). */

export type StoneFields = Record<string, unknown>;

export type StoneMergePlan =
  /** Apply `row` — the fresh database row with only `changed` overwritten. */
  | { action: "write"; row: StoneFields; changed: string[] }
  /** The screen's copy and its own baseline agree — nothing to persist. */
  | { action: "skip" }
  /** A guarded money field was edited on a stale base — write NOTHING. */
  | { action: "refuse"; fields: string[] };

export interface StoneMergeOptions {
  /** Fields whose edit is refused when the live row has moved off the
      baseline the edit was computed from (parcels: `ct`, `avail`). */
  guardFields?: readonly string[];
  /** Fields this writer may never author — always taken from the live row
      (parcels: `prodCardDraws`). */
  neverWrite?: readonly string[];
  /** APPEND-ONLY LOGS (parcels: `events`). A whole-array overwrite is wrong
      for a ledger: the writer holds a stale copy plus its own new entries, so
      writing it verbatim DELETES every entry another writer appended in the
      meantime. For these fields only the entries THIS writer added (present in
      `next`, absent from `prev`) are re-applied, on top of whatever the live
      row now holds — at the FRONT, the newest-first `events.unshift()`
      convention every parcel / jewel event writer in this codebase uses.

      Re-running the plan against a newer `fresh` (a lost CAS) therefore
      re-applies the same one entry rather than accumulating duplicates.

      Needs a baseline: with `prev === null` there is no way to tell the
      writer's own entries from its stale copy of everyone else's, so the
      field falls back to normal whole-value handling. */
  appendFields?: readonly string[];
}

/* Distinct from any JSON.stringify output, so an ABSENT field and the
   string "undefined" are never confused. */
const UNDEFINED_SENTINEL = "\u0000absent";

/* Reference equality first (unchanged fields are usually the very same object
   after a spread), then a structural compare. An unserialisable value falls
   back to "different", which errs toward writing the operator's edit rather
   than silently dropping it. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  let sa: string;
  let sb: string;
  try {
    sa = JSON.stringify(a) ?? UNDEFINED_SENTINEL;
    sb = JSON.stringify(b) ?? UNDEFINED_SENTINEL;
  } catch {
    return false;
  }
  return sa === sb;
}

const has = (o: StoneFields, k: string): boolean =>
  Object.prototype.hasOwnProperty.call(o, k);

/* Stable identity for one entry of an append-only log. These entries are plain
   data objects with no id, so structural equality is the only handle we have;
   key order is normalised so two equal entries built by different code paths
   still match. An unserialisable entry (impossible for a row that round-trips
   through jsonb, but never assumed) collapses onto one shared key: the worst it
   can do is fail to add the writer's OWN entry — it can never delete an entry
   another writer appended, which is the only outcome that matters here. Pure:
   no module state, same inputs always give the same key. */
const UNSERIALISABLE_KEY = "\u0000unserialisable";
function entryKey(e: unknown): string {
  try {
    if (e === null || typeof e !== "object") {
      return `p:${JSON.stringify(e) ?? UNDEFINED_SENTINEL}`;
    }
    if (Array.isArray(e)) return `a:${JSON.stringify(e)}`;
    const o = e as Record<string, unknown>;
    const keys = Object.keys(o).sort();
    return `o:${JSON.stringify(keys.map((k) => [k, o[k]]))}`;
  } catch {
    return UNSERIALISABLE_KEY;
  }
}

/* The entries `next` carries that `prev` did not — order preserved, multiset
   aware (two identical events are two additions, not one). */
function addedEntries(prevV: unknown, nextV: unknown): unknown[] {
  if (!Array.isArray(nextV)) return [];
  const before = Array.isArray(prevV) ? prevV : [];
  const counts = new Map<string, number>();
  for (const e of before) {
    const k = entryKey(e);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const out: unknown[] = [];
  for (const e of nextV) {
    const k = entryKey(e);
    const n = counts.get(k) ?? 0;
    if (n > 0) counts.set(k, n - 1);
    else out.push(e);
  }
  return out;
}

export function planStoneMerge(
  prev: StoneFields | null,
  next: StoneFields,
  fresh: StoneFields,
  opts: StoneMergeOptions = {},
): StoneMergePlan {
  const neverWrite = new Set(opts.neverWrite ?? []);
  const guarded = new Set(opts.guardFields ?? []);
  /* Append semantics need a baseline to separate this writer's own entries
     from its stale copy of everyone else's — without one, fall back to the
     normal whole-value path (documented on StoneMergeOptions.appendFields). */
  const appendOnly = new Set(prev ? (opts.appendFields ?? []) : []);
  const appended = new Map<string, unknown[]>();

  /* Which fields did THIS writer actually change? With a baseline that is the
     field-level diff. Without one (a row the screen believes it is creating,
     yet which already exists) we cannot tell an intended overwrite from a
     stale snapshot, so every field it carries counts as proposed — and the
     guard below is what stops it silently overwriting a live balance. */
  const changed: string[] = [];
  const keys = new Set<string>([
    ...(prev ? Object.keys(prev) : []),
    ...Object.keys(next),
  ]);
  for (const k of keys) {
    if (neverWrite.has(k)) continue;
    if (appendOnly.has(k)) {
      /* Only the entries this writer ADDED count as a change; its stale copy
         of the rest is never written back over the live log. */
      const add = addedEntries(prev![k], next[k]);
      if (add.length > 0) {
        appended.set(k, add);
        changed.push(k);
      }
      continue;
    }
    if (prev) {
      if (!sameValue(prev[k], next[k])) changed.push(k);
    } else if (has(next, k)) {
      changed.push(k);
    }
  }

  /* A guarded field may only be written when the value it was derived FROM is
     still the value in the database. With a baseline that is prev vs fresh;
     without one, the proposed value must already match the live row (i.e. the
     "create" is not actually changing a live balance). */
  const stale: string[] = [];
  for (const k of changed) {
    if (!guarded.has(k)) continue;
    const base = prev ? prev[k] : next[k];
    if (!sameValue(base, fresh[k])) stale.push(k);
  }
  if (stale.length > 0) return { action: "refuse", fields: stale };

  if (changed.length === 0) return { action: "skip" };

  const row: StoneFields = { ...fresh };
  for (const k of changed) {
    const add = appended.get(k);
    if (add) {
      const live = Array.isArray(fresh[k]) ? (fresh[k] as unknown[]) : [];
      row[k] = [...add, ...live];
      continue;
    }
    if (has(next, k)) row[k] = next[k];
    else delete row[k];
  }
  /* Explicit, even though `row` started as a copy of `fresh`: these fields are
     server-owned and must survive any future change to how `row` is seeded. */
  for (const k of neverWrite) {
    if (has(fresh, k)) row[k] = fresh[k];
    else delete row[k];
  }
  return { action: "write", row, changed };
}
