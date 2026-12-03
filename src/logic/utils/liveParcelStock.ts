/* Live parcel stock — the free carats the commit gate must judge by.

   WHY THIS EXISTS (pre-land review, 2026-07-25). The free-carat gate in
   draftDocumentStore read `avail` off the SEED array (src/data/parcels.ts). The
   exact producer the gate was built to stop — a production-card reservation
   (reserveParcelForCard) — writes ONLY Supabase: it decrements the DB row's
   `avail` and never touches that array. Parcels.tsx hydrates DB rows into its
   own component state, not back into the seed. So a card that reserved 7 ct of
   a 10 ct parcel left the gate still seeing 10 ct free — blind to the one case
   it existed for, while the SCREEN showed the true 3 ct.

   WHY THE FETCH DOES NOT LIVE INSIDE commitDraft. commitDraft is synchronous by
   contract: eight call sites branch on the Document it returns in the same tick
   (DocumentBuilder, DocumentWorkspace, OrdersTab, FulfillmentSurface,
   AtelierPickDrawer, DraftChecklistMode, ordersStore, IntercoCompletionPoster),
   and the whole stock side-effect loop runs synchronously after it. There is no
   await inside it to hang a fetch on, and making it async is a signature change
   across all eight — a separate, reviewable piece of work, not a side effect of
   a stock-gate fix. So the fetch runs at the async seams that PRECEDE a commit:
   the draft store's mount, and every time a parcel line lands on a draft. ONE
   batched read of every parcel row, never one per line.

   FAIL CLOSED, NOT STALE. The gate refuses to decide on a snapshot it has never
   loaded, or one older than LIVE_PARCEL_STOCK_MAX_AGE_MS, and kicks a refresh —
   the operator commits again a moment later and the refusal is judged on live
   numbers. Honest ceiling: when Supabase is not configured (seed-only demo,
   tests) or the read fails, the state goes "unavailable" and the gate falls
   back to the in-memory row rather than bricking every commit. That is a
   documented downgrade to the pre-fix behaviour, not a silent one.

   A FAILED REFRESH DROPS THE MAP (review round 2, 2026-07-26). It used to keep
   the last snapshot and only flip the state, so a transient failure left STALE
   carats in the map with a freshly-stamped age. Carats freed in the DB stayed
   invisible and commitDraft refused perfectly valid commits off numbers it had
   already been told not to trust. The snapshot is now cleared on failure, and
   `liveParcelStock` serves a reading ONLY while the state is "live" — the two
   together make "not live" mean exactly one thing everywhere: fall back to the
   in-memory row.

   IT FEEDS THE WRITE, NOT ONLY THE GATE (review round 2, 2026-07-26). Judging
   the commit on live carats while the outtake still ran on the seed row was the
   worse half of the same bug: gate passes on min(live, seed), mutation computes
   `seed − take` and upserts THAT, so a production card's draw was erased from
   the DB along with its prodCardDraws entry. adoptLiveParcelStock brings the
   in-memory row up to the DB's truth BEFORE the kernel takes carats out of it,
   which is why this module carries the whole stock shape (ct/pcs/avail/subs,
   prodCardDraws, updatedAt, uuid) and not just the three figures the gate
   compares. */

"use client";

import type { ParcelStockShape } from "@/logic/utils/parcelOuttake";

/* The two kinds the Parcels screen renders — same literal it hydrates with, and
   the value of PARCEL_KINDS in stoneReservation. Inlined so this module doesn't
   drag the reservation module (and its repo imports) into every consumer. */
export const PARCEL_KINDS = ["parcel-natural", "parcel-lab"];

/** How old a snapshot may be and still decide a commit. Short on purpose: a
    card reservation made while the operator was filling in the document is
    exactly the race this gate covers. */
export const LIVE_PARCEL_STOCK_MAX_AGE_MS = 60_000;

/** A band as the DB holds it. Carries the row's own extra metadata (sieve, mm,
    …) so a band that exists ONLY in the DB can be adopted whole instead of
    landing as a bare id — and so mirroring the adopted row back cannot strip
    what the seed never knew about. */
export type LiveParcelSub = { id: string; ct: number; pcs: number } & Record<string, unknown>;

/** Every stock field the outtake needs, as the DB currently holds it — not
    just the figures the gate compares. `prodCardDraws` and `updatedAt` exist
    ONLY on the live row (a production-card reservation writes them and nothing
    else), so a write that starts from the seed erases them. */
export type LiveParcelStock = {
  ct?: number | null;
  pcs?: number | null;
  avail?: number | null;
  subs?: LiveParcelSub[];
  /** Carats held by production cards, with the card that holds each. */
  prodCardDraws?: Array<{ cardId: string; carats: number }>;
  /** The row's optimistic-lock baseline — the CAS expectation for a write. */
  updatedAt?: string;
  /** Row uuid, for a parcel with no operator-facing legacy id. */
  uuid?: string;
};

export type LiveParcelStockState =
  /** never loaded — the gate must not decide yet */
  | "cold"
  /** loaded from Supabase */
  | "live"
  /** no DB configured, or the read failed — in-memory rows are all there is */
  | "unavailable";

let snapshot = new Map<string, LiveParcelStock>();
/* The WHOLE row behind each stock reading, kept beside it (repoint, 2026-07-26).
   `snapshot` deliberately carries only the figures a gate compares; the commit
   needs more than that — the custody event lands in `events`, the depletion flip
   writes `status`, and the CAS write targets `legacy_id`, falling back to `uuid`.
   None of those are stock. Before this map existed the commit could only find
   those fields on a SEED row, which is why a parcel that lives only in the
   database moved no stock at all.

   Treated as IMMUTABLE: it is the snapshot, not a workbench. Nothing hands it
   out directly — `liveParcelRow` returns a deep clone, and the commit mutates
   that clone. See parcelRowRegistry for why a shared mutable row is unsafe. */
let rowSnapshot = new Map<string, Record<string, unknown>>();
let state: LiveParcelStockState = "cold";
let loadedAt = 0;
let inFlight: Promise<void> | null = null;
/** Monotonic id per STARTED read. A forced refresh needs a load whose read
    began after its own call — wall-clock can tie inside one millisecond, a
    counter cannot. */
let readGeneration = 0;
/** Generation of the current in-flight read. */
let inFlightGen = 0;
/** Generation of the read behind the last SETTLED load (not when it settled —
    a read that started before a write and finished after it still predates it). */
let loadedGen = 0;

export function liveParcelStockState(): LiveParcelStockState {
  return state;
}

/** Milliseconds since the last settled load; Infinity when never loaded. */
export function liveParcelStockAgeMs(): number {
  return loadedAt === 0 ? Infinity : Date.now() - loadedAt;
}

/** The DB's current reading of one parcel, or undefined when there is none to
    be had — the parcel has no DB row at all (a pure seed parcel), or the
    snapshot is not "live" and must not be trusted. Both mean the same thing to
    every caller: fall back to the in-memory row. */
export function liveParcelStock(parcelId: string): LiveParcelStock | undefined {
  if (state !== "live") return undefined;
  return snapshot.get(parcelId);
}

/** A fresh, independent copy of the whole database row behind one parcel — the
    row a commit works ON, not just the figures it is judged BY.

    A CLONE per call, never the snapshot's own object. Two things depend on it:
    the snapshot must stay a faithful record of what the database said (a caller
    that mutated it in place would quietly rewrite history for every later
    reader), and two operations running in the same tab — a sale and a credit
    note on one parcel — must not end up mutating one shared row between them.

    Undefined means the same thing it means for `liveParcelStock`: there is no
    live reading to be had, either because this parcel has no database row or
    because the snapshot is not trustworthy right now. */
export function liveParcelRow(parcelId: string): Record<string, unknown> | undefined {
  if (state !== "live") return undefined;
  const row = rowSnapshot.get(parcelId);
  return row ? (structuredClone(row) as Record<string, unknown>) : undefined;
}

/** Does the live snapshot know this parcel at all? Cheaper than cloning the row
    when the caller only needs the yes/no — the gate asking "is this id a real
    parcel?" does not need a copy of it. */
export function hasLiveParcelRow(parcelId: string): boolean {
  return state === "live" && rowSnapshot.has(parcelId);
}

/** Read one stones-table row into the stock shape. Exported so the CAS retry
    path can re-read a parcel through exactly the same mapping the snapshot
    uses — a second, drifting reader of the same row is how the seed/live split
    started. */
export function toLiveParcelStock(row: Record<string, unknown>): LiveParcelStock {
  const rawSubs = Array.isArray(row.subs) ? (row.subs as Array<Record<string, unknown>>) : [];
  const rawDraws = Array.isArray(row.prodCardDraws)
    ? (row.prodCardDraws as Array<Record<string, unknown>>)
    : [];
  return {
    ct: typeof row.ct === "number" ? row.ct : null,
    pcs: typeof row.pcs === "number" ? row.pcs : null,
    avail: typeof row.avail === "number" ? row.avail : null,
    subs: rawSubs
      .filter((s) => typeof s?.id === "string" && typeof s?.ct === "number")
      .map((s) => ({
        ...s,
        id: s.id as string,
        ct: s.ct as number,
        pcs: typeof s.pcs === "number" ? (s.pcs as number) : 0,
      })),
    prodCardDraws: rawDraws
      .filter((d) => typeof d?.cardId === "string" && typeof d?.carats === "number")
      .map((d) => ({ cardId: d.cardId as string, carats: d.carats as number })),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : undefined,
    uuid: typeof row.uuid === "string" ? row.uuid : undefined,
  };
}

/** Bring an in-memory parcel row up to the DB's truth, IN PLACE, before any
    stock is taken out of it. Returns true when a live reading was applied.

    Why in place: the outtake loop mutates the shared parcelsData row and then
    mirrors that same object — so the row the kernel reads, the row the screen
    re-syncs from and the row that gets written must all be the one object.

    Why it must happen at all: the gate judges min(live, seed) but the kernel
    read the SEED. Live 3 free, seed 10, a 2 ct ask → the gate passes and the
    write lands avail 8, erasing a production card's 7 ct draw (and, since the
    mirror replaces the whole data blob, its prodCardDraws entry with it).

    Only stock truth is adopted — status vocabulary, events, pricing and the
    band metadata the seed carries are left alone. A band the DB knows and the
    seed does not is appended whole rather than dropped, or mirroring the row
    back would delete it from the DB. */
export function adoptLiveParcelStock(
  row: Record<string, unknown>,
  live: LiveParcelStock | undefined,
  opts?: {
    /** The live reading is AUTHORITATIVE, absences included. The default
        keep-what-you-had rule exists for the GATE's view of a seed row, where
        a figure the DB doesn't carry still has one honest source — the seed.
        A REPLAY's carrier row is the opposite case: its figures are the
        commit's own mutations, so "the DB has no such figure" must land as an
        absence (and a band the DB no longer has must go), or the replay writes
        the stale mutation back as if the database had said it. */
    absentIsTruth?: boolean;
  },
): boolean {
  if (!live) return false;
  const absentIsTruth = opts?.absentIsTruth === true;
  if (typeof live.ct === "number") row.ct = live.ct;
  else if (absentIsTruth) delete row.ct;
  if (typeof live.pcs === "number") row.pcs = live.pcs;
  else if (absentIsTruth) delete row.pcs;
  if (typeof live.avail === "number") row.avail = live.avail;
  else if (absentIsTruth) delete row.avail;

  if (absentIsTruth && Array.isArray(row.subs)) {
    /* Bands the DB no longer knows are gone — a merge or re-sort removed them.
       Keeping them here would resurrect them in the DB on the next whole-row
       band write (the Σ-of-bands then exceeds the parcel). Asked-for bands are
       protected upstream: changedBands refuses before any adoption when a band
       an ask names is missing or no longer matches its fingerprint. */
    const liveIds = new Set((live.subs ?? []).map((s) => s.id));
    row.subs = (row.subs as Array<Record<string, unknown>>).filter(
      (s) => typeof s?.id === "string" && liveIds.has(s.id as string),
    );
  }

  if (live.subs && live.subs.length > 0) {
    if (!Array.isArray(row.subs)) row.subs = [];
    const seedSubs = row.subs as Array<Record<string, unknown>>;
    for (const liveSub of live.subs) {
      const seedSub = seedSubs.find((s) => s.id === liveSub.id);
      if (seedSub) {
        seedSub.ct = liveSub.ct;
        seedSub.pcs = liveSub.pcs;
      } else {
        seedSubs.push({ ...liveSub });
      }
    }
  }

  /* Live-only fields. An empty draws list is still the DB's answer, so it wins
     over a stale local one; a row that never had the key keeps not having it. */
  if (live.prodCardDraws && (live.prodCardDraws.length > 0 || Array.isArray(row.prodCardDraws))) {
    row.prodCardDraws = live.prodCardDraws.map((d) => ({ ...d }));
  }
  if (live.updatedAt) row.updatedAt = live.updatedAt;
  if (live.uuid && typeof row.uuid !== "string") row.uuid = live.uuid;
  return true;
}

/** The row the GATE must judge: the in-memory row brought up to the DB's stock,
    which is exactly the row the WRITE will act on (the outtake loop adopts the
    same live reading before the kernel takes carats out of it).

    NOT the min() of the two (review round 3, 2026-07-26). Capping the live
    figure with the locally-mutated seed made every local decrement permanent
    to the gate: another tab's void, credit note or stock correction raised the
    DB back to 10 ct and the gate went on judging by the seed's 3 until a
    reload, refusing perfectly valid asks with numbers no screen was showing.
    The live row is the truth source the write already uses; the gate now uses
    the same one, so a passed line can still never be clamped downstream.

    A band the DB does not know keeps the seed's figure — that is the only
    knowledge there is about it, and dropping it would leave a real band
    ungated (adoptLiveParcelStock keeps such bands for the same reason). */
export function parcelStockForGate(
  seed: Record<string, unknown> | undefined,
  live: LiveParcelStock | undefined,
): ParcelStockShape | undefined {
  if (!seed) {
    return live
      ? ({ ct: live.ct, avail: live.avail, subs: live.subs?.map((s) => ({ ...s })) } as ParcelStockShape)
      : undefined;
  }
  const view: Record<string, unknown> = {
    ct: seed.ct,
    pcs: seed.pcs,
    avail: seed.avail,
    subs: Array.isArray(seed.subs)
      ? (seed.subs as Array<Record<string, unknown>>).map((s) => ({ ...s }))
      : undefined,
  };
  adoptLiveParcelStock(view, live);
  return view as unknown as ParcelStockShape;
}

/* ── The gate's readiness, and the window between a take and its write ────── */

export type ParcelStockGateReadiness =
  /** Decide the commit now. */
  | "ready"
  /** No usable reading yet (never loaded, or older than the max age) — refuse
      this commit, refresh, and the operator's next click is decided live. */
  | "refresh-and-retry"
  /** A DB is configured but its stock cannot be read (offline / signed out /
      RLS). REFUSE — see parcelStockGateReadiness for why this fails closed. */
  | "unavailable"
  /** This tab has a stock write in flight for one of the asked parcels; the
      snapshot still shows the pre-take figure. Refuse until it settles. */
  | "settling";

/** How long a parcel may stay "settling" before the gate stops waiting on it.
    A write that never settles (killed tab, hung socket) must not brick the
    parcel forever; after this the CAS is the remaining protection, which is
    what it was designed for. */
export const PARCEL_WRITE_SETTLE_MAX_MS = 30_000;

/** parcelId → when this tab's outtake write for it started. */
const unsettledWrites = new Map<string, number>();

/** Called synchronously by the commit, the moment carats come out of the
    in-memory row — BEFORE the detached write starts. */
export function beginParcelWrite(parcelId: string): void {
  unsettledWrites.set(parcelId, Date.now());
}

/** Called once the write has settled AND the snapshot has been refreshed, so
    the next gate reads DB truth rather than the pre-take figure. */
export function endParcelWrite(parcelId: string): void {
  unsettledWrites.delete(parcelId);
}

/** Which of these parcels this tab is still writing (ignoring markers older
    than PARCEL_WRITE_SETTLE_MAX_MS, which are pruned as they are found). */
export function parcelWritesSettling(parcelIds: readonly string[]): string[] {
  const now = Date.now();
  const out: string[] = [];
  for (const id of parcelIds) {
    const startedAt = unsettledWrites.get(id);
    if (startedAt == null) continue;
    if (now - startedAt > PARCEL_WRITE_SETTLE_MAX_MS) {
      unsettledWrites.delete(id);
      continue;
    }
    out.push(id);
  }
  return out;
}

/** May the commit gate decide on the current reading?
 *
 *  FAIL CLOSED WHEN A DB IS CONFIGURED (review round 3, 2026-07-26). The old
 *  rule let "unavailable" through on the argument that refusing while the
 *  network is down gains nothing. It gains the only thing that matters here:
 *  a failed refresh drops the snapshot, so the gate falls back to the seed row
 *  — which knows nothing about carats a production card holds — AND the writer
 *  then has no CAS baseline, so it takes the unlocked upsert path. That
 *  combination can resurrect held carats and overwrite another operator's draw
 *  in one step. A network blip must not be able to do that; "retry in a
 *  moment" is the honest answer.
 *
 *  The seed fallback survives ONLY where there is genuinely no DB to read
 *  (seed-only demo, unit tests) — there the in-memory rows are not a stale
 *  copy of the truth, they ARE the truth. That is why the caller passes
 *  `configured` rather than this module inferring it: the same "unavailable"
 *  state means two different things depending on it.
 *
 *  `askedParcelIds` adds the in-tab window: the commit decrements the row and
 *  starts a DETACHED write, while the age-capped snapshot keeps serving the
 *  pre-take figure for up to a minute. A second commit on the same parcel in
 *  that window would be judged on carats the first commit has already taken.
 *  Refusing for the sub-second it takes the write + refresh to settle is the
 *  guard; the alternative (folding the take into the snapshot optimistically)
 *  would put a wrong number in the map whenever the write then refused. */
export function parcelStockGateReadiness(
  configured: boolean,
  askedParcelIds: readonly string[] = [],
): ParcelStockGateReadiness {
  if (!configured) return "ready";
  if (state === "unavailable") return "unavailable";
  if (state === "cold") return "refresh-and-retry";
  if (liveParcelStockAgeMs() > LIVE_PARCEL_STOCK_MAX_AGE_MS) return "refresh-and-retry";
  return parcelWritesSettling(askedParcelIds).length > 0 ? "settling" : "ready";
}

/** Reload every parcel's live carats in ONE batched read. Concurrent calls
    share the in-flight promise; a call inside `maxAgeMs` of the last load is a
    no-op. Never throws — a failure settles the state as "unavailable". */
export async function refreshLiveParcelStock(
  opts: { maxAgeMs?: number } = {},
): Promise<void> {
  const maxAge = opts.maxAgeMs ?? LIVE_PARCEL_STOCK_MAX_AGE_MS;
  if (state !== "cold" && liveParcelStockAgeMs() < maxAge) return;
  if (inFlight) {
    if (maxAge > 0) return inFlight;
    /* A FORCED refresh (maxAgeMs: 0) is a settle saying "my write just landed —
       read AFTER it". Joining a read that STARTED before this call hands the
       caller a pre-write snapshot wearing a fresh timestamp, and the settling
       hold is then released onto pre-take carats (both reviews, 2026-07-27).
       Wait the old read out, then decide again: a settled or in-flight read
       from a LATER generation already covers the write; anything older gets
       one more, genuinely fresh read. */
    const needBeyond = inFlightGen;
    await inFlight.catch(() => undefined);
    if (loadedGen > needBeyond) return;
    if (inFlight && inFlightGen > needBeyond) return inFlight;
    return refreshLiveParcelStock(opts);
  }

  inFlightGen = ++readGeneration;
  inFlight = (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) {
        snapshot = new Map();
        rowSnapshot = new Map();
        state = "unavailable";
        loadedAt = Date.now();
        loadedGen = inFlightGen;
        return;
      }
      const { fetchStonesByKind } = await import("@/lib/supabase/stonesRepo");
      const rows = (await fetchStonesByKind(PARCEL_KINDS)) as Array<Record<string, unknown>>;
      const next = new Map<string, LiveParcelStock>();
      const nextRows = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        const id = typeof row?.id === "string" ? row.id : undefined;
        if (id) {
          next.set(id, toLiveParcelStock(row));
          nextRows.set(id, row);
        }
      }
      snapshot = next;
      rowSnapshot = nextRows;
      state = "live";
      loadedAt = Date.now();
      loadedGen = inFlightGen;
    } catch (err) {
      /* Offline / signed out / RLS. DROP the map, don't just relabel it: a kept
         snapshot is carats the DB has since freed, and the gate went on
         refusing valid commits against them for another interval. Clearing it
         makes the fallback the documented one — the in-memory row — instead of
         a stale reading wearing a fresh timestamp.

         loadedAt IS still stamped: it is the retry backoff, so a network that
         is down doesn't get re-asked on every keystroke. The age of a failed
         load decides nothing else — the gate's staleness check only looks at a
         "live" state, and liveParcelStock() serves nothing while not live. */
      console.warn("[liveParcelStock] refresh failed:", err);
      snapshot = new Map();
      rowSnapshot = new Map();
      state = "unavailable";
      loadedAt = Date.now();
      loadedGen = inFlightGen;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/* ── Test seams ──────────────────────────────────────────────────────────
   The fetch itself is I/O; the DECISION it feeds is pure (findParcelOverdraws
   takes an injected lookup). These two let a test stand in a live reading
   without a DB, so the gate's live-vs-seed behaviour is testable — see
   liveParcelStock.test.ts, which drives the erased-draw regression and the
   failed-refresh fallback through them. */
export function primeLiveParcelStock(
  rows: Array<{ id: string } & LiveParcelStock & Record<string, unknown>>,
  nextState: LiveParcelStockState = "live",
): void {
  snapshot = new Map(
    rows.map((r) => [
      r.id,
      {
        ct: r.ct,
        pcs: r.pcs,
        avail: r.avail,
        subs: r.subs,
        prodCardDraws: r.prodCardDraws,
        updatedAt: r.updatedAt,
        uuid: r.uuid,
      },
    ]),
  );
  /* The whole primed row is ALSO the row snapshot, so a test can stand in a
     database-only parcel — `events`, `status`, `kind` and all — and drive the
     commit path that used to need a seed entry to work at all. Extra fields on
     the primed object ride through untouched; that is the point. */
  rowSnapshot = new Map(
    rows.map((r) => [r.id, structuredClone(r) as Record<string, unknown>]),
  );
  state = nextState;
  loadedAt = Date.now();
}

export function resetLiveParcelStock(): void {
  snapshot = new Map();
  rowSnapshot = new Map();
  state = "cold";
  loadedAt = 0;
  inFlight = null;
  unsettledWrites.clear();
}
