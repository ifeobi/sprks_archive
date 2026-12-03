/* ═══ Documents — THE COMMITTED SIGNAL ═══

   "Is this document on the books?" had no single answer. The schema has
   carried `committed_at` since 0005 and NOTHING ever wrote it (0 of 444
   rows on dev, including all 10 whose status says committed); the app
   answered the question from `data.lifecycle`, the notification sources
   answered it from `data.lifecycle` too — with a comment saying the column
   is never populated — and `cancelled_at` was as empty as its sibling.

   That is fine for a screen that just needs a chip. It is NOT fine for
   Bought / Sold: those may only come from a committed, live document
   (INV-2), so "committed" has to be one fact a join can stand on, not a
   label three surfaces each derive their own way.

   This module is that fact:
   - `lifecycleStamps` — what the timestamps must be for a document in a
     given state. Commit stamps the moment; void CLEARS the commit and
     stamps the cancellation. Every write path runs this, so a document
     cannot be committed on one screen and uncommitted on another.
   - `isCommittedLive` — the read side: committed, and not voided.

   WHAT IS DELIBERATELY NOT HERE: a backfill. The 10 rows already sitting
   at status "committed" have no recorded commit moment anywhere — the
   lifecycle table is empty too — so any timestamp we wrote for them would
   be invented. They stay unstamped and honestly cannot back a Bought/Sold
   chip; nothing else about them changes. */

/* ── THE ONE STATUS VOCABULARY ────────────────────────────────────────────

   The documents module speaks two status languages: a rich business label
   the operator reads ("Sent", "Overdue", "Paid", "Void") and the six-value
   lifecycle the column accepts. `documentsRepo.normaliseDocStatus` has always
   done the translation; this is that same mapping, living where the
   committed signal is decided, so the two can never drift.

   THE DRIFT THIS CLOSES was a P0. A short allowlist of "committed" words
   meant an invoice going Overdue, a memo going Completed or an insurance
   claim going Settled fell through to the draft branch and NULLED its commit
   stamp — the Bought chip and the margin vanished, "book it" was offered
   again, and a second purchase invoice could be minted for one deal. */
export type DocLifecycleState =
  | "draft"
  | "committed"
  | "closed"
  | "cancelled"
  | "reversed"
  | "written-off";

const COLUMN_VALUES: ReadonlySet<string> = new Set([
  "draft",
  "committed",
  "closed",
  "cancelled",
  "reversed",
  "written-off",
]);
const AS_DRAFT: ReadonlySet<string> = new Set(["created", "pending kyc", "in progress", "sent"]);
const AS_CLOSED: ReadonlySet<string> = new Set([
  "final",
  "completed",
  "delivered",
  "paid",
  "matched",
  "overdue",
  "received",
  "converted",
  "settled",
  "active",
  "pending",
]);

function norm(status: unknown): string {
  return typeof status === "string" ? status.trim().toLowerCase() : "";
}

/** The lifecycle a status string means, or null when nothing recognises it.
    Null is the caller's cue to warn — never a silent "draft". */
export function lifecycleOf(status: unknown): DocLifecycleState | null {
  const s = norm(status);
  if (!s) return null;
  if (COLUMN_VALUES.has(s)) return s as DocLifecycleState;
  if (AS_DRAFT.has(s)) return "draft";
  if (AS_CLOSED.has(s)) return "closed";
  if (s === "canceled") return "cancelled";
  if (s === "void" || s === "voided") return "reversed";
  return null;
}

/** ONLY these mean the document came OFF the books. Everything else is a
    document still on them, or one that never got there. */
const OFF_THE_BOOKS: ReadonlySet<DocLifecycleState> = new Set([
  "cancelled",
  "reversed",
  "written-off",
]);

export function isVoidStatus(status: unknown): boolean {
  const l = lifecycleOf(status);
  return l != null && OFF_THE_BOOKS.has(l);
}

export function isCommittedStatus(status: unknown): boolean {
  const l = lifecycleOf(status);
  return l === "committed" || l === "closed";
}

/* ── THE SECOND SIGNAL: `Document.lifecycle` ───────────────────────────────

   A document carries TWO state fields: `lifecycle`, the coarse machine
   state, and `status`, the rich label an operator reads. They are not the
   same vocabulary and one word belongs to both — "Sent".

   THE HOLE THIS CLOSES. `createDocument` gives a COMMITTED sales invoice the
   display label "Sent" (that is what a posted SI looks like on the desk).
   "Sent" is also what an unposted quote or a purchase order says, so the
   label list reads it as a draft — correctly, for those. Reading the label
   ALONE therefore filed a committed invoice as a draft: its lifecycle column
   was written "draft", no commit moment was ever minted, `isCommittedLive`
   answered false, and the Sold chip and the margin vanished from a trade
   that was fully on the books. The offer then read as unbooked and the desk
   offered to book it again.

   So both signals are read, and the rules between them are the safe ones:
   OFF the books always wins (a void in either field voids the document), and
   otherwise the field claiming the MORE committed state is believed — a
   label cannot demote a document its own lifecycle says is posted. */
const LIFECYCLE_FIELD: Readonly<Record<string, DocLifecycleState>> = {
  draft: "draft",
  /* Submitted, awaiting the counterparty — not on the books. Deliberately
     NOT routed through the label list, where "pending" means a posted PI
     awaiting payment and would read as closed. */
  pending: "draft",
  committed: "committed",
  paid: "closed",
  closed: "closed",
  "split-committed": "closed",
  void: "reversed",
  rejected: "cancelled",
};

function lifecycleFieldOf(lifecycle: unknown): DocLifecycleState | null {
  const s = norm(lifecycle);
  return s ? (LIFECYCLE_FIELD[s] ?? null) : null;
}

/** The lifecycle a document is really in, read from BOTH of its state
    fields. Null when neither says anything a caller can act on. */
export function resolveLifecycle(doc: { status?: unknown; lifecycle?: unknown }): DocLifecycleState | null {
  const fromLabel = lifecycleOf(doc.status);
  const fromField = lifecycleFieldOf(doc.lifecycle);
  /* Off the books wins from either side: a document somebody voided is
     voided, whichever field records it. */
  if (fromLabel && OFF_THE_BOOKS.has(fromLabel)) return fromLabel;
  if (fromField && OFF_THE_BOOKS.has(fromField)) return fromField;
  /* Otherwise the more-committed claim stands. The label is the finer of the
     two (Paid → closed), so it is preferred when it makes a claim at all. */
  if (fromLabel === "committed" || fromLabel === "closed") return fromLabel;
  if (fromField === "committed" || fromField === "closed") return fromField;
  return fromLabel ?? fromField;
}

export type LifecycleStamps = {
  /** ISO moment the document went on the books, or null when it is not on
      them — a voided document has NO commit stamp, that is the point. */
  committedAt: string | null;
  /** ISO moment it was voided / cancelled, or null. */
  cancelledAt: string | null;
  /** THE MOMENT IT DID ENTER THE BOOKS, kept after a void.

      Clearing `committedAt` is what takes a voided document off the books,
      and that is right — but it also DESTROYED the only record of when the
      document had entered them. A void is a reversal, not an un-happening:
      the posting existed, in a period that is now closed or closing, and
      "this was on the books from the 12th to the 27th" is exactly what an
      audit asks. It was being erased on the first void, unrecoverably.

      So the moment moves here instead of vanishing. Nothing reads it as a
      commit signal — `isCommittedLive` never looks at it — it is the record
      of a fact, kept once and never overwritten by a later re-save. */
  committedWasAt: string | null;
};

/** WHAT THE TIMESTAMPS MUST BE for a document in this state.

    A commit stamp is set ONCE and never moved by a later re-save: the
    moment a document went on the books does not change when somebody edits
    its shipping note.

    `mint` IS THE WHOLE CARE HERE. Only the code performing the transition
    may create a stamp, because only there is "now" the truth. Every other
    write path — the mirror, a status patch, a re-save — passes through what
    the document already carries. A mapper that minted would put today's
    date on the ten legacy rows whose commit moment is genuinely unknown,
    and an invented moment is worse than an absent one: it reads as fact.
    Those rows stay unstamped, and honestly cannot back a Bought/Sold chip. */
export function lifecycleStamps(
  doc: {
    status?: unknown;
    lifecycle?: unknown;
    committedAt?: unknown;
    committedWasAt?: unknown;
    cancelledAt?: unknown;
    voidedAt?: unknown;
  },
  opts: { mint?: boolean; now?: () => string } = {},
): LifecycleStamps {
  const now = opts.now ?? (() => new Date().toISOString());
  const mint = opts.mint === true;
  const prevCommitted = typeof doc.committedAt === "string" && doc.committedAt ? doc.committedAt : null;
  const prevCancelled = typeof doc.cancelledAt === "string" && doc.cancelledAt ? doc.cancelledAt : null;
  const voidedAt = typeof doc.voidedAt === "string" && doc.voidedAt ? doc.voidedAt : null;
  /* Written ONCE, at the first void, and passed through untouched after —
     a second void or a later re-save must not move it. */
  const prevWasAt =
    typeof doc.committedWasAt === "string" && doc.committedWasAt ? doc.committedWasAt : null;
  /* BOTH state fields decide, not the display label alone — a committed
     sales invoice whose label is "Sent" is on the books and must be stamped
     as such (see resolveLifecycle). */
  const state = resolveLifecycle(doc);

  if (state != null && OFF_THE_BOOKS.has(state)) {
    /* VOID CLEARS THE COMMITTED SIGNAL, on every path — this one does not
       wait for `mint`, because clearing is not a claim: a reversed document
       is not on the books and must stop reading as committed downstream.
       That is what removes its Bought / Sold chip. The cancellation stamp
       prefers the void's own recorded moment over the clock. */
    return {
      committedAt: null,
      cancelledAt: prevCancelled ?? voidedAt ?? (mint ? now() : null),
      /* …and the moment it HAD entered the books is kept, not destroyed. */
      committedWasAt: prevWasAt ?? prevCommitted,
    };
  }

  /* A VOID OR A REVERSAL IS THE ONLY THING THAT CLEARS IT. Every other
     transition — Sent, Overdue, Paid, Completed, Delivered, Settled, and
     any label nobody has taught this module yet — PRESERVES the moment the
     document went on the books. Nulling on an unrecognised word was the way
     a committed purchase could quietly become bookable a second time. */
  return {
    committedAt:
      prevCommitted ?? (mint && (state === "committed" || state === "closed") ? now() : null),
    cancelledAt: prevCancelled,
    committedWasAt: prevWasAt,
  };
}

/** THE READ SIDE — is this row a committed, live document?

    Reads the canonical column, never a label: a status string can say
    "Committed" while the moment it happened is unknown (every row written
    before this module existed), and a Bought / Sold chip standing on an
    unknown moment is exactly the kind of claim D3 forbids. */
export function isCommittedLive(row: {
  committed_at?: string | null;
  cancelled_at?: string | null;
  deleted_at?: string | null;
  status?: string | null;
}): boolean {
  if (!row.committed_at) return false;
  if (row.cancelled_at) return false;
  if (row.deleted_at) return false;
  if (isVoidStatus(row.status)) return false;
  /* A stamp on something still called a draft is a data artifact (a storm
     that reverted the status), not a posting — and a chip standing on it
     would claim a trade nobody booked. */
  return lifecycleOf(row.status) !== "draft";
}

/* ── BOOKING DOCUMENTS ──────────────────────────────────────────────────

   The subtypes that put money on somebody's account: a sale, a purchase, a
   consignment, a credit. These are the ones that MUST name who they are
   with — an invoice whose counterparty is a free-text string is a document
   nobody can chase, reconcile or score for payment. Deliberately excludes
   the paperwork that has no counterparty of its own (write-offs, internal
   statements, valuations, quotes, shipping notes). */
export const BOOKING_SUBTYPES = ["SI", "PI", "PS", "CO", "CI", "CN", "SCN"] as const;

export function isBookingSubtype(subtype: unknown): boolean {
  return typeof subtype === "string" && (BOOKING_SUBTYPES as readonly string[]).includes(subtype);
}
