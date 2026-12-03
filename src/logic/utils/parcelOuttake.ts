/* Parcel outtake / restore math — the pure kernel behind document commit,
   void and credit-note side-effects for parcel lines (draftDocumentStore).

   Why this exists (audit 2026-07-02):
   - Whole-parcel (no sub id) commits ignored the line's carats: a PARTIAL
     un-sieved sale flipped the whole parcel out and zeroed avail — the
     remainder vanished from stock while the invoice billed only the take.
   - Void restored the sub's carats but not its pieces, never restored the
     headline ct/pcs the commit had decremented, and recomputed avail as
     Σ-subs — which is 0 for an un-sieved parcel, stranding it ACTIVE with
     avail 0. A commit + void round-trip must be a stock no-op.
   - Credit notes ran the generic outtake branch (direction "out"), so a
     CN RE-DECREMENTED the returned carats instead of restoring them.

   The kernel computes effective take/restore numbers; the store applies
   them and stamps the ACTUAL take on the line (tookCt / piecesMoved) so
   the reversal is exact even when the request was clamped. All carats
   round to 2dp, money is not handled here. */

const r2 = (n: number) => Math.round(n * 100) / 100;

export type OuttakeSubShape = { id: string; ct: number; pcs: number };

export type OuttakeParcelShape = {
  ct: number;
  pcs: number;
  avail?: number | null;
  subs?: OuttakeSubShape[];
};

export type OuttakeLineShape = {
  subParcelId?: string;
  caratWeight?: number;
  /* Stamped by the store at commit — the EFFECTIVE amounts taken. */
  tookCt?: number;
  piecesMoved?: number;
};

/* ── Replaying a take must move the PIECES it moved, not re-derive them ──
   (gate finding, 2026-07-26.) Both kernels below work out a piece count from
   the carat ratio when they are not told one. That is right the first time, on
   the row the take was decided against — and wrong on a replay, where the row
   has moved. The failure that made this a finding: a credit note's restore
   recorded only carats, so the replay divided by the CURRENT band and could
   derive ZERO pieces — the carats came back with no stones behind them.

   So both kernels accept an explicit `piecesMoved` and use it verbatim,
   clamped only where the stock cannot support it. `piecesMoved: 0` is a real
   answer (a whole-parcel line on a parcel with no piece count) and is honoured;
   only an absent value falls back to the ratio. */
function explicitPieces(line: OuttakeLineShape): number | undefined {
  return typeof line.piecesMoved === "number" && Number.isFinite(line.piecesMoved)
    ? Math.max(0, Math.round(line.piecesMoved))
    : undefined;
}

export type OuttakeResult = {
  /* effective amounts actually taken (≤ requested; clamped to stock) */
  tookCt: number;
  tookPcs: number;
  /* new values to apply */
  sub?: { id: string; ct: number; pcs: number };
  parcel: { ct: number; pcs: number; avail: number };
  /* flip the parcel to the doc's out-status? */
  depleted: boolean;
};

/* ── Commit: take the line's carats out of the parcel ── */
export function computeOuttake(
  p: OuttakeParcelShape,
  line: OuttakeLineShape,
): OuttakeResult | null {
  const prevAvail = typeof p.avail === "number" ? p.avail : p.ct;

  if (line.subParcelId && p.subs && p.subs.length > 0) {
    const sub = p.subs.find((s) => s.id === line.subParcelId);
    if (!sub) return null;
    const requested = line.caratWeight ?? 0;
    /* Clamp to the parcel's FREE carats as well as the band's own carats
       (audit 2026-07-25, corrected after review). The band figure alone is not
       a stock limit: carats reserved to a production card leave `avail`
       decremented while the band's ct and the headline stay untouched
       (stoneReservation's reserve, and the work-order split), so a band can
       read fuller than the parcel actually has free. Without this the same
       carats could go out twice — once to the bench, once out the door — with
       avail flooring at 0 and no error. The whole-parcel branch below has
       always clamped to both; this is the sieved branch catching up.

       (The original note here blamed consignment. That was wrong: the CO commit
       writes sub.ct, the headline and avail together, so it never produces the
       divergence. Production-card reservations do.)

       This is a SAFETY NET, not the user-facing rule. A silent clamp on its own
       would be its own bug — the invoice bills the requested carats while less
       stock moves, and the ledger quietly diverges from the goods. The commit
       gate in draftDocumentStore REFUSES such a line before it reaches this
       kernel, matching the sorted-parcel guard's precedent. The gate now bounds
       BOTH limits this line clamps to — the parcel's free carats AND the band's
       own carats, aggregated across every line of the document — and it judges
       them on the most conservative of (live DB row, in-memory row), which is
       never above the numbers this kernel then reads. So in the document flow
       the clamp cannot bite. (Before the 2026-07-25 review it only checked the
       parcel's free carats off the seed array: a line asking 6 ct from a 4 ct
       band on a 20 ct-free parcel sailed through the gate and was silently
       short-shipped here — billed 6, moved 4.) It stays because the kernel is a
       pure function other callers can reach, and an under-take reported honestly
       through tookCt still beats an over-take that invents stock.

       avail is parcel-wide, not per band, so it bounds the TOTAL that can leave
       a parcel rather than policing which band it leaves from. */
    const tookCt = r2(Math.max(0, Math.min(requested, sub.ct, prevAvail)));
    const askedPcs = explicitPieces(line);
    const tookPcs =
      askedPcs != null
        ? Math.min(sub.pcs, askedPcs)
        : sub.ct > 0
          ? Math.min(sub.pcs, Math.round((tookCt / sub.ct) * sub.pcs))
          : 0;
    const newSubCt = r2(sub.ct - tookCt);
    const newSubPcs = Math.max(0, sub.pcs - tookPcs);
    const newParcel = {
      ct: r2(Math.max(0, p.ct - tookCt)),
      pcs: Math.max(0, p.pcs - tookPcs),
      avail: r2(Math.max(0, prevAvail - tookCt)),
    };
    const depleted = p.subs.every((s) =>
      s.id === sub.id ? newSubCt <= 0.005 : s.ct <= 0.005,
    );
    return {
      tookCt,
      tookPcs,
      sub: { id: sub.id, ct: newSubCt, pcs: newSubPcs },
      parcel: newParcel,
      depleted,
    };
  }

  /* A whole-parcel (no-sub-id) line on a SORTED parcel would drop the
     headline while leaving every band full — a phantom Σ-delta, and a
     SOLD flip with non-empty bands. The three real callers all branch on
     subs.length so this can't happen today; guard the kernel anyway so a
     future caller can't silently break reconciliation. */
  if (p.subs && p.subs.length > 0) return null;

  /* Whole-parcel line (un-sieved, or legacy quick-add). Requested absent
     → take everything free (the pre-fix behavior for old drafts). */
  const requested = line.caratWeight ?? prevAvail;
  const tookCt = r2(Math.max(0, Math.min(requested, prevAvail, p.ct)));
  const askedWholePcs = explicitPieces(line);
  const tookPcs =
    askedWholePcs != null
      ? Math.min(p.pcs, askedWholePcs)
      : p.ct > 0
        ? Math.min(p.pcs, Math.round((tookCt / p.ct) * p.pcs))
        : tookCt > 0
          ? p.pcs
          : 0;
  const newParcel = {
    ct: r2(Math.max(0, p.ct - tookCt)),
    pcs: Math.max(0, p.pcs - tookPcs),
    avail: r2(Math.max(0, prevAvail - tookCt)),
  };
  return {
    tookCt,
    tookPcs,
    parcel: newParcel,
    depleted: newParcel.ct <= 0.005,
  };
}

/* ── Void / credit note: put the line's carats back ──
   Uses the stamped effective take when present; legacy lines (committed
   before stamping existed) fall back to the requested caratWeight and a
   pro-rated piece estimate. avail is capped at the restored headline ct
   so a restore can never fabricate availability beyond the parcel. */
export function computeRestore(
  p: OuttakeParcelShape,
  line: OuttakeLineShape,
): OuttakeResult | null {
  const backCt = r2(Math.max(0, line.tookCt ?? line.caratWeight ?? 0));
  if (backCt <= 0 && !line.piecesMoved) return null;
  const prevAvail = typeof p.avail === "number" ? p.avail : 0;

  if (line.subParcelId && p.subs && p.subs.length > 0) {
    const sub = p.subs.find((s) => s.id === line.subParcelId);
    if (!sub) return null;
    const backPcs =
      explicitPieces(line) ??
      (sub.ct > 0 ? Math.round((backCt / sub.ct) * sub.pcs) : 0);
    const newCt = r2(p.ct + backCt);
    return {
      tookCt: backCt,
      tookPcs: backPcs,
      sub: { id: sub.id, ct: r2(sub.ct + backCt), pcs: sub.pcs + backPcs },
      parcel: {
        ct: newCt,
        pcs: p.pcs + backPcs,
        avail: Math.min(newCt, r2(prevAvail + backCt)),
      },
      depleted: false,
    };
  }

  const backPcs =
    explicitPieces(line) ?? (p.ct > 0 ? Math.round((backCt / p.ct) * p.pcs) : 0);
  const newCt = r2(p.ct + backCt);
  return {
    tookCt: backCt,
    tookPcs: backPcs,
    parcel: {
      ct: newCt,
      pcs: p.pcs + backPcs,
      avail: Math.min(newCt, r2(prevAvail + backCt)),
    },
    depleted: false,
  };
}

/* ══ Commit gate: what a whole DOCUMENT asks of each parcel and each band ══
   The pure half of draftDocumentStore's free-carat guard. Pure so the gate can
   be tested without a store, a DB or a React tree — the caller injects the
   stock lookup, which is also the seam where LIVE (Supabase) numbers replace
   the in-memory seed row.

   Two limits, because the kernel above clamps to two:
     • the PARCEL's free carats (avail) — bounds the total that may leave;
     • the BAND's own carats (sub.ct)   — bounds what may leave one band.
   A gate that checked only the first let a 6 ct ask against a 4 ct band pass on
   a 20 ct-free parcel, and the kernel then short-shipped it silently (review
   2026-07-25). Both are aggregated across every unstamped line of the document:
   two 6 ct lines on one 10 ct parcel each pass a per-line check and then bill 12
   while 10 moves. */

/* Tolerance = half a POINT (0.005) plus a float-comparison epsilon.

   Why not tighter: the app's own quick-add drafts a 2dp-ROUNDED ask against a
   3dp free. Parcels.tsx rounds `avail` to 2dp when it builds the lines, while a
   production-card reservation writes `avail` at 3dp (round3, stoneReservation).
   So a parcel with 6,6675 ct free is legitimately drafted as a 6,67 ct ask —
   which 0.0005 refused, blocking the app's own flow on a rounding artefact.
   Rounding a free figure to 2dp can overstate it by at most 0.005, so 0.005 is
   exactly the display-rounding ceiling and admits nothing beyond it.

   Why not "round both to 2dp and compare": that admits up to 0.01 (the ask
   rounding DOWN by nearly 0.005 while the free rounds UP by nearly 0.005) —
   twice the exposure for the same convenience. A tolerance is the tighter of
   the two, so it is the one used.

   The epsilon only absorbs binary-float wobble at the exact boundary
   (6.665 + 0.005 landing on 6.670000000000001); it is not extra slack. */
export const CARAT_ROUNDING_TOLERANCE = 0.005 + 1e-9;

export type ParcelStockShape = {
  ct?: number | null;
  avail?: number | null;
  subs?: ReadonlyArray<{ id: string; ct: number }>;
};

/** Resolve a parcel's stock as the gate should see it. Returning undefined
    means "unknown parcel" — the gate then bounds nothing, exactly like the
    outtake loop, which skips a line whose parcel it cannot find. */
export type ParcelStockLookup = (parcelId: string) => ParcelStockShape | undefined;

export type ParcelAskLineShape = {
  parcelId?: string;
  subParcelId?: string;
  caratWeight?: number;
  /* Stamped at commit — an already-committed line asks for nothing more. */
  tookCt?: number;
  /* The EFFECTIVE pieces this ask moved, carried so a replay moves the same
     stones rather than re-deriving a count from a row that has since changed.
     See explicitPieces above for the failure that made this necessary. */
  piecesMoved?: number;
  /* WHICH BAND, not just its id (gate finding, 2026-07-26). Band ids are
     POSITIONAL — the Parcels screen's merge and sort renumber them ".1", ".2",
     ".3" over whatever is left. So ".2" after a re-sort can be a different pile
     of stones than the ".2" this document took from, and a replay that trusted
     the id alone would debit the wrong band. The fingerprint is the band's own
     description (its sieve and mm range) as it stood when the take was decided;
     a replay whose band no longer matches refuses instead of guessing. */
  bandFingerprint?: string;
};

/** The band's identity as a short comparable string — its sieve and millimetre
    range, which is what actually describes a pile of stones. Absent metadata
    yields an empty fingerprint, which compares equal to another empty one:
    a parcel whose bands carry no description is no worse off than before. */
export function bandFingerprint(
  band: { sieve?: unknown; mm?: unknown } | undefined,
): string {
  if (!band) return "";
  const s = typeof band.sieve === "string" ? band.sieve : "";
  const m = typeof band.mm === "string" ? band.mm : "";
  return `${s}|${m}`;
}

export type ParcelOverdraw = {
  parcelId: string;
  /** Set when the BAND is short; absent when the parcel itself is. */
  subParcelId?: string;
  /** Carats the document asks of this parcel / band, summed. */
  want: number;
  /** Carats actually available to it. */
  free: number;
  /** want − free, i.e. what would have been billed but never moved. */
  shortfall: number;
};

/** The free carats a parcel really has: `avail` when it is tracked, else the
    headline. Same resolution the outtake kernel uses for prevAvail. */
export function freeCarats(p: ParcelStockShape): number {
  if (typeof p.avail === "number") return p.avail;
  return typeof p.ct === "number" ? p.ct : 0;
}

/* The gate's view of a parcel used to be mostConservativeStock(seed, live) —
   the min() of the two readings. It was removed in review round 3
   (2026-07-26): capping the DB's figure with the locally-mutated seed made
   every local decrement permanent to the gate, so another tab's void or stock
   correction stayed invisible and valid asks were refused off numbers no
   screen was showing. The gate now judges the row the WRITE acts on — the seed
   row with the live stock adopted onto it — via parcelStockForGate in
   liveParcelStock.ts, which is the single place that merge is defined. */

/** Every parcel / band the document asks more of than it holds. Empty = the
    commit is safe to run: nothing will be billed that cannot move. */
export function findParcelOverdraws(
  lines: ReadonlyArray<ParcelAskLineShape>,
  lookup: ParcelStockLookup,
): ParcelOverdraw[] {
  const parcelWant = new Map<string, number>();
  const parcelFree = new Map<string, number>();
  const bandWant = new Map<string, { parcelId: string; subParcelId: string; want: number; free: number }>();

  for (const li of lines) {
    if (!li.parcelId || li.tookCt != null) continue;
    const stock = lookup(li.parcelId);
    if (!stock) continue;
    const free = freeCarats(stock);
    parcelFree.set(li.parcelId, free);

    /* A WHOLE-PARCEL line with no caratWeight takes ALL the free carats — that
       is what computeOuttake does (`requested = caratWeight ?? prevAvail`), so
       counting it as 0 undercounted a whole-parcel sale to nothing. Two such
       lines on one parcel are therefore a certain overdraw: the first takes
       everything, the second bills the same carats again and moves none.
       A BAND line is different: the kernel's sieved branch reads
       `caratWeight ?? 0`, so a band line with no carats genuinely asks for
       nothing. Mirror each branch exactly. */
    /* A NEGATIVE line must not CANCEL demand (review round 2, 2026-07-26).
       +12 and −2 against 10 free summed to 10 and passed — then the kernel,
       which floors every take at 0, moved 10 and the invoice billed 12. The
       kernel cannot take carats back on an outbound document, so neither can
       the aggregation: each line counts for what it can actually draw, never
       less than nothing. (The negative line is refused outright one layer up,
       in documentCommitErrors — this clamp is the aggregation's own floor, so
       the sum stays honest for any caller that reaches the kernel directly.) */
    const want = Math.max(0, li.caratWeight ?? (li.subParcelId ? 0 : free));
    parcelWant.set(li.parcelId, r2((parcelWant.get(li.parcelId) ?? 0) + want));

    if (li.subParcelId) {
      /* An unresolvable band is the sorted-parcel guard's business (that line
         has no valid take at all); don't double-refuse it here. */
      const band = (stock.subs ?? []).find((s) => s.id === li.subParcelId);
      if (!band) continue;
      const key = `${li.parcelId}\u0000${li.subParcelId}`;
      const prev = bandWant.get(key);
      bandWant.set(key, {
        parcelId: li.parcelId,
        subParcelId: li.subParcelId,
        want: r2((prev?.want ?? 0) + want),
        free: band.ct,
      });
    }
  }

  const out: ParcelOverdraw[] = [];
  for (const [parcelId, want] of parcelWant) {
    const free = parcelFree.get(parcelId) ?? 0;
    if (want > free + CARAT_ROUNDING_TOLERANCE) {
      out.push({ parcelId, want, free, shortfall: r2(want - free) });
    }
  }
  for (const b of bandWant.values()) {
    if (b.want > b.free + CARAT_ROUNDING_TOLERANCE) {
      out.push({
        parcelId: b.parcelId,
        subParcelId: b.subParcelId,
        want: b.want,
        free: b.free,
        shortfall: r2(b.want - b.free),
      });
    }
  }
  return out;
}

/* A restore may only un-flip a DOC-DRIVEN out-status back to ACTIVE.
   ARCHIVED / SPLIT / MERGED are structural states — voiding an old
   invoice must never resurrect an archived parcel. */
export function restoreStatus(current: string | undefined): string | null {
  return current === "SOLD" || current === "ON PF" || current === "ON MEMO"
    ? "ACTIVE"
    : null;
}
