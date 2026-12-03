/* Where a parcel row comes from — the database, and only the database.

   ═══ WHY THIS EXISTS (Ben's ruling, 2026-07-26) ═══

   "The database is the source of truth for parcels; the seed array is demo
   data." Before this module every parcel the commit path touched was found by
   `parcelsData.find(p => p.id === line.parcelId)` — a lookup into
   src/data/parcels.ts, a fixture. Measured against the live dev database, the
   parcels the app actually holds are rows whose ids are DP26-FHDG,
   GP26-RUB-0001 and four CLOSEOUT buckets; the fixture holds DS23-C7FL,
   DS26-QJB and friends. The two lists do not overlap.

   So the lookup returned nothing for every real parcel, and the whole outtake
   block sat behind `if (idx >= 0)`. Nothing happened: no carats came out, no
   effective take was stamped on the line, no custody event was written, no
   write plan was made. The commit gate DID judge those parcels correctly (it
   reads the live snapshot), so the state of the world was the worst possible
   one — a guard that refuses an overdraw and then never debits the stock it
   just protected. Protection you can see and cannot rely on.

   The seed array survives here for exactly one case: there is no database at
   all (a unit test, a seed-only demo). There the in-memory rows are not a
   stale copy of the truth — they ARE the truth. Everywhere else it is unused.

   ═══ WHY A REGISTRY PER OPERATION, NOT ONE SHARED MAP ═══

   The first draft of this cached working rows in a module-level Map. A review
   killed it, and the reasoning is worth keeping: the parcel writes run
   DETACHED (commitDraft is synchronous and returns before its own write), and
   the credit-note and void paths do not pass through the draw path's settling
   hold at all. Two operations on one parcel in one tab could therefore hold
   the same row object, and the second would mutate carats and append events
   under the first one's feet — between the first one computing its take and
   its compare-and-swap landing. The write would then persist a blend of two
   operations, and the loser's replay would see its own work already there.

   A registry is created per commit / per void / per restore pass. Each takes
   its own clone of the live row. Two concurrent operations produce two
   independent writes, each compare-and-swapped on the reading it was computed
   from — which is precisely the case the CAS was built for: one wins, the
   other re-reads, rebases and either replays or refuses out loud.

   ═══ THE THIRD ANSWER: A PLACEHOLDER IS NOT A PARCEL ═══

   `movementExtractToDocument` mints synthetic parcel ids (DP-AI-…) for any
   multi-piece line it reads out of a message — and, unlike its stone-id
   sibling, it does so for OUTBOUND drafts too. Such an id names no database
   row and never will: it is a note saying "this line looks like a parcel",
   not a reference to stock. Resolving it as "no row" would be true but would
   send the operator hunting for a parcel that was never meant to exist, so it
   gets its own answer and its own sentence. */

"use client";

import { liveParcelRow, liveParcelStockState } from "@/logic/utils/liveParcelStock";

type Row = Record<string, unknown>;

/** Where the row the caller is about to mutate actually came from. */
export type ParcelRowOrigin =
  /** A clone of the database row — the only origin a money guard may trust. */
  | "live"
  /** The seed fixture, and ONLY because there is no database configured. */
  | "seed";

export type ParcelRowResolution =
  | { kind: "resolved"; row: Row; origin: ParcelRowOrigin }
  /** The id is a synthetic placeholder from message extraction, not stock. */
  | { kind: "unresolved-placeholder" }
  /** A database is configured and readable, and it has no such parcel. */
  | { kind: "no-row" };

/** Synthetic parcel ids minted by movement extraction (movementExtractToDocument).
    They are a hint on a draft line, never a reference to a stone row. */
const EXTRACTION_PLACEHOLDER = /^DP-AI-/;

export function isExtractionPlaceholderParcelId(parcelId: string): boolean {
  return EXTRACTION_PLACEHOLDER.test(parcelId);
}

export type ParcelRowRegistry = {
  /** Resolve one parcel to the row THIS operation will mutate. Repeat calls in
      the same registry return the SAME object — the outtake loop takes carats
      out across several lines and every one of them must see the last one's
      effect, exactly as the shared array used to give it for free. */
  resolve(parcelId: string): ParcelRowResolution;
  /** Every row this operation actually touched, in touch order. */
  touched(): Array<{ parcelId: string; row: Row; origin: ParcelRowOrigin }>;
  /** Did this registry hand out a row for that parcel? */
  has(parcelId: string): boolean;
  /** The row handed out for that parcel, if any — for a caller that needs to
      reach a row again without re-resolving (the settle pass repairing rows
      whose write never landed). */
  rowFor(parcelId: string): Row | undefined;
};

/** Build a registry for ONE operation (a commit, a void, a restore pass).
 *
 *  `configured` is the caller's answer to "is a Supabase configured?" — passed
 *  in rather than read here, for the same reason the gate takes it: the same
 *  absence means two different things (a test with no DB vs a signed-out
 *  operator whose DB exists), and only the caller knows which.
 *
 *  `seedRows` is the demo fixture, injected so this module has no import edge
 *  to src/data and a test can drive both origins without one. */
export function createParcelRowRegistry(opts: {
  configured: boolean;
  seedRows?: ReadonlyArray<Row>;
}): ParcelRowRegistry {
  const working = new Map<string, { row: Row; origin: ParcelRowOrigin }>();
  const order: string[] = [];

  const remember = (parcelId: string, row: Row, origin: ParcelRowOrigin) => {
    working.set(parcelId, { row, origin });
    order.push(parcelId);
    return { kind: "resolved", row, origin } as const;
  };

  return {
    resolve(parcelId: string): ParcelRowResolution {
      const held = working.get(parcelId);
      if (held) return { kind: "resolved", row: held.row, origin: held.origin };

      /* NO DATABASE → the seed IS the truth. This is the whole of the fixture's
         remaining life: a unit test, or a seed-only demo build. */
      if (!opts.configured) {
        const seed = (opts.seedRows ?? []).find((p) => p.id === parcelId);
        return seed ? remember(parcelId, seed, "seed") : { kind: "no-row" };
      }

      /* A DATABASE IS CONFIGURED. From here the seed is not consulted at all —
         not as a fallback, not as a merge base. A guard that quietly decides a
         real ask on fixture numbers is the exact failure this module exists to
         end.

         The snapshot not being "live" is not this function's problem to soften:
         the commit gate refuses before it gets here (parcelStockGateReadiness),
         and any other caller learns the honest answer, which is that there is
         no row to be had right now. */
      const live = liveParcelRow(parcelId);
      if (live) return remember(parcelId, live, "live");
      if (isExtractionPlaceholderParcelId(parcelId)) return { kind: "unresolved-placeholder" };
      return { kind: "no-row" };
    },

    touched() {
      return order.map((id) => {
        const held = working.get(id)!;
        return { parcelId: id, row: held.row, origin: held.origin };
      });
    },

    has(parcelId: string) {
      return working.has(parcelId);
    },

    rowFor(parcelId: string) {
      return working.get(parcelId)?.row;
    },
  };
}

/** One operator-facing sentence per unresolvable parcel, for the commit gate's
    refusal. Says what is actually wrong — the two cases have different fixes
    and must not share a message. */
export function unresolvedParcelMessage(
  parcelId: string,
  kind: "unresolved-placeholder" | "no-row",
): string {
  if (kind === "unresolved-placeholder") {
    return `${parcelId} is a placeholder the message reader put on this line, not a parcel in stock — pick the real parcel before committing.`;
  }
  return `${parcelId} isn't a parcel we can read here (removed, or on the other book) — nothing would leave stock, so the document can't be committed against it.`;
}

/** Is the live snapshot in a state where `resolve` can answer at all? Exposed
    so a caller that is NOT the commit gate (the void path, the Retry) can tell
    "this parcel does not exist" from "we cannot see any parcel right now". */
export function parcelRowsReadable(configured: boolean): boolean {
  return !configured || liveParcelStockState() === "live";
}
