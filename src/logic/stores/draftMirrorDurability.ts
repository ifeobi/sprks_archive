/* ═══ DRAFT MIRROR — CRASH-RECOVERY DURABILITY MODEL ═══════════════════════
 *
 * The pure half of the drafts→Supabase mirror's durability. No React, no
 * storage access of its own: every function here takes what it needs and
 * returns a decision, so the whole model is unit-testable without a browser.
 * `draftDocumentStore.tsx` is the adapter that owns the refs, the effects and
 * the one function allowed to write localStorage.
 *
 * WHY THIS EXISTS AS ITS OWN MODULE. Six consecutive adversarial review rounds
 * (Codex GPT-5.6 Sol, max effort, 2026-07-26) each found a new hole in the
 * previous round's bookkeeping inside the store, and the seventh round refused
 * to patch it an eighth time. The structural mistake behind all of them:
 *
 *   the diff baseline was made to carry two jobs with different lifetimes —
 *   "what is NEW" and "what is still OWED".
 *
 * `mirrorPrevRef` advances the instant a pass STARTS. That is right for "what
 * is new" (it is what makes a burst of keystrokes mirror as one write). It is
 * wrong for "what is still owed", because a write that has not landed — or that
 * failed and was swallowed — is already in the past as far as the diff sees it.
 *
 * So the two jobs are separated. The diff decides only what to ENQUEUE. This
 * ledger decides what is still owed, and durability depends on nothing else.
 *
 * Full design, invariants I1–I8, and the named residuals:
 * src/docs/briefs/draft-mirror-durability.md
 */

/* ─── Shapes ─── */

/** One document version that has been produced locally and NOT yet confirmed
 *  written to the database. At most one per `key` — a whole-document upsert of
 *  v2 subsumes v1, so keeping both could only ever re-send stale data. */
export type OwedEntry<D = unknown> = {
  /** `${entity}::${doc}`. Book-qualified, always: doc numbers repeat across
   *  BR / OJ / GD and a bare number collapses namesakes. */
  key: string;
  /** Per-tab monotonic counter. Object identity works in memory but does not
   *  survive JSON; this is what tells a confirmation for v1 apart from v2. */
  version: number;
  /** The document blob to send. Always the LATEST local content for this key —
   *  which is why an edit that is staged and then reverted is never replayed. */
  doc: D;
  /** Which foreign slot key this entry was adopted from, if any. The source is
   *  removed only once every entry that came from it is settled — confirmed, or
   *  dropped by the replay guard — so a slot is never deleted while anything it
   *  held is still owed. */
  source?: string;
  /** True when this entry came out of storage — this tab's own slot from a
   *  previous life, another tab's abandoned slot, or the pre-v2 shared slot.
   *  Only these go through the replay guard, because only these are being sent
   *  blind: an entry enqueued live this session was produced from the board the
   *  operator is looking at. Provenance, and permanent: it is also what strips
   *  the consolidation-link decision from the payload. */
  adopted?: boolean;
  /** The dual-book mode this document was TYPED in.
   *
   *  `is_blue` is a birth property, stamped from the live mode at the moment a
   *  row is first written. A recovered document is first written in whatever
   *  session happens to replay it — so an edit made in red mode, replayed by a
   *  later official session, would be born onto the official books. Capturing
   *  the mode with the edit and pinning it on the send keeps the birth in the
   *  book the operator was actually working in. */
  bornOfficial?: boolean;
  /** Set on an entry carried across a provider remount that was NOT recovered
   *  debt. When it finally confirms, the board it belongs to has been replaced,
   *  so the new one has to re-read the server — otherwise it keeps showing a
   *  copy that predates this write and the next whole-row edit erases it. */
  needsReconcile?: boolean;
  /** Set once the replay guard has an ANSWER about this entry and allowed it.
   *
   *  An adopted entry is HELD out of every drain until this is true. That is
   *  what makes "an error is not an answer" real rather than aspirational: if
   *  the head query fails, the entry is neither dropped nor sent — it waits for
   *  a load where the server can actually be asked. Without the hold, the guard
   *  would only cover whichever drain happened to be queued behind it, and the
   *  next retry tick would send the same blob unguarded. */
  guarded?: boolean;
  /** THE SAME HOLD, FOR A **LIVE** ENTRY THAT CAN NO LONGER TRUST ITS OWN AGE.
   *
   *  `adopted` says "this blob came out of storage, ask before replaying it".
   *  It was the only thing that ever consulted the server — so a LIVE entry,
   *  produced on this board and then stuck owed, was retried forever with no
   *  question asked. That is a real, silent overwrite: an edit fails to send
   *  (a blip), sits on the 5s→60s ladder, ANOTHER device commits / cancels /
   *  releases / discards that same document, and when our retry finally
   *  succeeds it upserts the stale blob blind. `upsertDocument` clears
   *  `deleted_at` for a draft, so that either RESURRECTS a document somebody
   *  deliberately discarded or drags a committed row back to `status='draft'`
   *  with its commit stamp nulled — the 2026-07-02 failure, arriving by a
   *  different door.
   *
   *  So a live entry is marked here the moment its own claim to be current
   *  expires, and is then held exactly like a recovered one until the replay
   *  guard has an ANSWER about it. Two things expire that claim:
   *    * its send FAILED — we no longer know what the row looks like, and the
   *      next attempt is a whole backoff step away;
   *    * its document LEFT the board by a remote cause — another tab's sync,
   *      or a re-hydrate that no longer lists it.
   *
   *  It is deliberately NOT `adopted`. The recovery send path strips the
   *  consolidation-link decision, so pushing live debt through it would turn a
   *  deliberate unlink into a silent no-op on the money path this work may not
   *  disturb (the tenth gate's P1). This flag buys the head check and nothing
   *  else.
   *
   *  A fresh local edit CLEARS it, by construction: `enqueueOwed` builds a new
   *  entry and carries only `source` and `bornOfficial` forward. That copy came
   *  off the board in front of the operator, so it is sendable at once — I6,
   *  nothing in the durability path may suppress a real edit. */
  recheck?: boolean;
};

/** One page load's own localStorage record. A serialization of its ledger, plus
 *  the liveness proof another page needs before it may adopt anything.
 *
 *  THE OWNER IS A PAGE LOAD, NOT A TAB. An earlier revision keyed slots on a
 *  sessionStorage tab id plus a page id, and needed collision detection because
 *  duplicating a tab CLONES sessionStorage. That detection could only fire once
 *  a slot already existed, so two duplicated tabs that were both debt-free at
 *  the moment of duplication kept the same owner id and later overwrote each
 *  other's key; and a reload inside the lease looked like a duplicate, so the
 *  page abandoned its own crashed slot. Keying on the page load removes both:
 *  two live contexts can never share a key, and a reload's previous slot is
 *  simply another page's slot, recovered by the ordinary adoption path. */
export type SlotRecord<D = unknown> = {
  /** Minted fresh on every page load, in memory only. */
  pageId: string;
  entries: OwedEntry<D>[];
};

/* NO TIMESTAMP LIVES HERE. Every clock this model used to carry — a lease
   deadline, a heartbeat, a per-entry staging time compared across pages — was
   removed, because `Date.now()` can be corrected backwards and every rule built
   on it could therefore order two edits the wrong way round. Liveness is asked
   over the channel; conflicts are resolved by not resolving them. Adding a
   timestamp back is how that family returns. */

/** What the server says about one owed document, for the replay guard. */
export type DocumentHead = { key: string; status: string; deletedAt?: string | null };

/* ─── Constants ─── */

/** Per-page slot key prefix. A page writes and deletes ONLY `PREFIX + its
 *  pageId`; the shared v1 key is what let one tab delete another's staged edit. */
export const SLOT_PREFIX = "sprks.draft-mirror-recovery.v2:";
/** The old shared slot. Adopted once on mount, and its key deleted only after
 *  this page's own slot is written and read back, so an edit staged by the
 *  pre-deploy bundle is not stranded by the upgrade. */
export const LEGACY_SLOT_KEY = "sprks.draft-mirror-recovery.v1";

/** How long to wait for a page to answer the BroadcastChannel challenge before
 *  treating its slot as abandoned.
 *
 *  THIS IS THE ONLY LIVENESS TEST, and it does no clock arithmetic at all.
 *  Earlier revisions also carried a 120 s lease, a 15 s heartbeat, timestamp
 *  arbitration between pages, and a displacement detector for pages wrongly
 *  declared dead — and every review round found another hole in that family,
 *  because all of it inferred liveness from wall-clock time that `Date.now()`
 *  does not guarantee (it can jump backwards). A running page ANSWERS, even
 *  when its timers are throttled to one wake a minute; a page that does not
 *  answer is not running. That is a direct observation, and it replaced the
 *  lot. */
export const CHALLENGE_MS = 400;
/** Retry backoff ladder, capped.
 *
 *  There is no attempt cap. An earlier revision PARKED an entry after fifty
 *  failures; that trades "retries forever" for "silently stops trying while
 *  telling nobody", which is worse — invariant I3 says anything owed is retried
 *  until the database confirms it. A permanently rejected write therefore
 *  re-attempts once a minute for as long as the tab lives, and says so in the
 *  console each time. Noisy is correct here: it is a real unsaved edit. */
export const BACKOFF_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

/** Rank of a document's SERVER-SIDE status. Only the direction matters: a
 *  recovery replay may push a document forward or re-assert where it already
 *  is, never drag it backwards.
 *
 *  Values are the schema's lifecycle CHECK whitelist, which is what
 *  `normaliseDocStatus` maps every UI status onto. Anything unknown ranks as a
 *  draft, the most conservative answer (it can only make us MORE willing to
 *  drop a replay). */
const STATUS_RANK: Record<string, number> = {
  draft: 0,
  committed: 1,
  closed: 2,
  cancelled: 2,
  reversed: 2,
  "written-off": 2,
};

export function statusRank(status: string): number {
  return STATUS_RANK[status] ?? 0;
}

/** Rank 2 is not one state — it is four DIFFERENT terminal states that happen
 *  to sit at the same depth. `closed` and `cancelled` are not interchangeable,
 *  and a recovered blob must never turn one into the other. */
export const TERMINAL_RANK = 2;

/* ─── Keys ─── */

/** The one key shape used everywhere in this model. Book-qualified. */
export function entryKey(entity: string | undefined, doc: string): string {
  return `${entity ?? ""}::${doc}`;
}

export function slotKeyFor(pageId: string): string {
  return SLOT_PREFIX + pageId;
}

export function isSlotKey(k: string): boolean {
  return k.startsWith(SLOT_PREFIX);
}

/* ─── Serialization ─── */

export function serializeSlot<D>(rec: SlotRecord<D>): string {
  return JSON.stringify(rec);
}

/** STRICT parse: a record is either wholly well-formed or it is not a record at
 *  all, and the caller treats null as "unreadable — leave it alone", never as
 *  "an empty slot belonging to someone".
 *
 *  ALL-OR-NOTHING ON THE ENTRIES, deliberately. An earlier revision filtered
 *  malformed entries out and kept the rest, which quietly turned a partly
 *  unreadable slot into a claimable one: adoption would take the entries it
 *  could read, then DELETE the source — discarding whatever the parser had not
 *  understood, which may well have been an intact document under a schema this
 *  build does not know. One bad entry now makes the whole slot unreadable, and
 *  an unreadable slot is kept forever rather than adopted or deleted. */
export function parseSlot<D>(
  raw: string | null | undefined,
  /** How to derive an entry's key from the document itself. Supplied by the
   *  adapter, which knows the document shape. When given, every entry's stored
   *  key must AGREE with its payload — see below. */
  keyOfDoc?: (doc: D) => string,
): SlotRecord<D> | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<SlotRecord<D>>;
    if (!p || typeof p !== "object") return null;
    if (typeof p.pageId !== "string" || !p.pageId) return null;
    if (!Array.isArray(p.entries)) return null;
    const ok = p.entries.every((raw) => {
      const e = raw as OwedEntry<D>;
      if (!e || typeof e.key !== "string" || !e.key) return false;
      if (typeof e.version !== "number" || !Number.isFinite(e.version)) return false;
      if (e.doc === undefined || e.doc === null) return false;
      /* THE KEY MUST AGREE WITH THE PAYLOAD. A record whose key says one book
         and whose document says another looks up the wrong head — the server's
         answer about the real row never arrives, the entry classifies as
         "absent", and a committed or tombstoned document is replayed over.
         Disagreement is not a document we can reason about, so the whole record
         is unreadable and is kept rather than acted on. */
      if (keyOfDoc && keyOfDoc(e.doc) !== e.key) return false;
      return true;
    });
    if (!ok) return null;
    return { pageId: p.pageId, entries: p.entries as OwedEntry<D>[] };
  } catch {
    return null;
  }
}

/** The pre-v2 shared slot: `{ seq, docs: Document[] }` with no versions and no
 *  book-qualified keys. Rebuilt into entries so nothing staged by the old
 *  bundle is stranded. */
export function parseLegacySlot<D extends { doc?: unknown; entity?: unknown }>(
  raw: string | null | undefined,
): { state: "empty" | "valid" | "unreadable"; entries: OwedEntry<D>[] } {
  if (raw === null || raw === undefined) return { state: "empty", entries: [] };
  try {
    const p = JSON.parse(raw) as { docs?: D[] };
    if (!p || typeof p !== "object" || !Array.isArray(p.docs)) {
      return { state: "unreadable", entries: [] };
    }
    if (p.docs.length === 0) return { state: "empty", entries: [] };
    /* ALL OR NOTHING, like the v2 parser. Filtering the documents we can read
       and then deleting the source destroys whatever this build did not
       understand — and "did not understand" is exactly the case where the
       operator's edit is least replaceable. */
    if (!p.docs.every((d) => d && typeof d.doc === "string")) {
      return { state: "unreadable", entries: [] };
    }
    return {
      state: "valid",
      entries: p.docs.map((d) => ({
        key: entryKey(typeof d.entity === "string" ? d.entity : undefined, String(d.doc)),
        version: 0,
        doc: d,
        adopted: true,
      })),
    };
  } catch {
    return { state: "unreadable", entries: [] };
  }
}

/* ─── Ledger mutations ─── *
   The ledger is a Map<key, OwedEntry>, mutated in place. Each function returns
   whether anything changed, so the adapter knows when to re-persist. */

export function enqueueOwed<D>(
  ledger: Map<string, OwedEntry<D>>,
  key: string,
  doc: D,
  version: number,
  bornOfficial?: boolean,
): void {
  /* Replaces any older version for the same key — v2 subsumes v1.
   *
   *  THE SOURCE IS CARRIED FORWARD. If the entry being replaced came out of
   *  another page's slot, that slot is still the only durable copy of it, and
   *  it is retired only once nothing in the ledger still points at it. Dropping
   *  the pointer here would let a live edit — typed while the recovery was still
   *  being checked — retire the slot before anything had been sent from it. */
  const prev = ledger.get(key);
  const carried: Partial<OwedEntry<D>> = {};
  if (prev?.source) carried.source = prev.source;
  if (bornOfficial !== undefined) carried.bornOfficial = bornOfficial;
  ledger.set(key, { key, version, doc, ...carried });
}

/** I2 — an entry leaves the ledger ONLY when the database confirms that exact
 *  version. If E2 was enqueued while E1 was in flight, E1's confirmation finds
 *  version 2 sitting in the ledger and correctly declines to clear it. */
export function confirmOwed<D>(
  ledger: Map<string, OwedEntry<D>>,
  key: string,
  version: number,
): boolean {
  const cur = ledger.get(key);
  if (!cur || cur.version !== version) return false;
  ledger.delete(key);
  return true;
}

/** WITHDRAW — a document this tab was live-watching has LEFT the drafts board
 *  (discard, void-and-remove, reset), so its owed write must not be sent.
 *
 *  Not optional: `upsertDocument` clears `deleted_at`, so re-sending an owed
 *  entry for a document that was discarded and soft-deleted would RESURRECT it
 *  — the same resurrection that got the legacy-blob migration deleted in
 *  2026-07-09. Dev only narrowly avoids this because its slot is wiped by the
 *  next completing pass; this model keeps entries alive for minutes, so it has
 *  to close the hole it widens.
 *
 *  `keys` must be exactly the documents that were on the board a moment ago and
 *  are not on it now. An ADOPTED entry for a document that was never on this
 *  board can never appear in that set, so it is safe — and correct — to
 *  withdraw adopted entries too: once a recovered document is on the board and
 *  the operator discards it, the recovered copy is superseded like any other.
 *  (An earlier revision exempted adopted entries and re-opened the resurrection
 *  it was written to close.) */
export function withdrawOwed<D>(
  ledger: Map<string, OwedEntry<D>>,
  keys: Iterable<string>,
): boolean {
  let changed = false;
  for (const k of keys) {
    if (!ledger.has(k)) continue;
    ledger.delete(k);
    changed = true;
  }
  return changed;
}

/** What the retry and heartbeat timers key off: **is anything owed at all**.
 *
 *  Nothing finer. An earlier revision published a per-version signature, which
 *  changed on every keystroke and re-rendered the provider for no benefit — the
 *  timers only ever ask "arm or disarm". A drafts-array dependency was the
 *  original sin here (it tore the timer down on every keystroke, so continuous
 *  typing postponed the retry indefinitely); a version signature was a quieter
 *  version of the same mistake. */
export function owedIsEmpty<D>(ledger: Map<string, OwedEntry<D>>): boolean {
  return ledger.size === 0;
}

export function nextBackoffMs(attempt: number): number {
  if (attempt <= 0) return BACKOFF_MS[0];
  return BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
}

/** May this entry be sent right now? An entry is HELD until the replay guard
 *  has an answer about it when it is either RECOVERED (`adopted` — a blob out
 *  of storage) or STALE-BY-EVENT (`recheck` — a live entry whose send failed,
 *  or whose document left the board by a remote cause). Everything else is
 *  sendable the moment it is enqueued.
 *
 *  The `recheck` half is what stops the retry ladder overwriting blind. Before
 *  it, `!e.adopted` returned true unconditionally, so a live entry that had
 *  been owed for minutes — while another device committed, cancelled or
 *  discarded the same document — was sent with nobody having asked the server
 *  anything since the moment it was typed. */
export function isSendable<D>(e: OwedEntry<D>): boolean {
  if (e.guarded === true) return true;
  return !e.adopted && !e.recheck;
}

/** Is every entry that came from this slot key now settled — confirmed, or
 *  dropped by the guard? Only then may the slot itself be removed. */
export function sourceSettled<D>(ledger: Map<string, OwedEntry<D>>, source: string): boolean {
  for (const e of ledger.values()) if (e.source === source) return false;
  return true;
}

/** Entries still waiting on the replay guard — recovered blobs, and live
 *  entries whose claim to be current has expired (see `recheck`). */
export function heldForGuard<D>(ledger: Map<string, OwedEntry<D>>): OwedEntry<D>[] {
  return [...ledger.values()].filter((e) => (e.adopted || e.recheck) && !e.guarded);
}

/** A send FAILED — hold this entry until the server has been asked again.
 *
 *  I3 is untouched: the entry is not dropped, not capped and not forgotten. All
 *  that changes is that the NEXT attempt goes behind the head check instead of
 *  writing blind, because between a failure and the retry a whole backoff step
 *  later, another device can have moved the row. Any clearance the guard had
 *  granted is released with it: a clearance is an answer about one moment, and
 *  a failed write is a new moment.
 *
 *  VERSION-CHECKED, like every other piece of bookkeeping here — a newer edit
 *  enqueued while this write was in flight is a fresh copy off the board and
 *  must stay sendable. */
export function markForRecheck<D>(
  ledger: Map<string, OwedEntry<D>>,
  key: string,
  version: number,
): boolean {
  const cur = ledger.get(key);
  if (!cur || cur.version !== version) return false;
  if (cur.recheck === true && cur.guarded !== true) return false; // already held
  ledger.set(key, { ...cur, recheck: true, guarded: false });
  return true;
}

/** A document this tab owes a write for is NOT in the board it has just been
 *  handed. Hold it until the server has been asked.
 *
 *  WHY NOT WITHDRAW IT, which is what a LOCAL removal gets. Because the two are
 *  not the same fact. A local removal is the operator discarding the document
 *  in front of them — unambiguous. A board arriving from somewhere else can
 *  omit a document for reasons that have nothing to do with its lifecycle:
 *  a cross-tab sync carries another tab's IN-MEMORY state (which may itself be
 *  unpersisted, and may simply predate a draft created here a moment ago), and
 *  a re-hydrate is scoped — RLS, the dual-book blue filter, and a 30-day
 *  committed window all drop rows that are perfectly alive. Withdrawing on any
 *  of those destroys an unsent edit outright, which is a worse failure than the
 *  one being closed.
 *
 *  So the entry is neither sent nor dropped here. It is held, and the ONE
 *  authority allowed to decide — the server's own head — either drops it
 *  (tombstoned, or moved past) or clears it to send. Board-removal is still not
 *  a confirmation of anything; it is only a reason to stop trusting our copy. */
export function recheckMissing<D>(
  ledger: Map<string, OwedEntry<D>>,
  present: Set<string>,
): string[] {
  const marked: string[] = [];
  for (const [k, e] of ledger) {
    if (present.has(k)) continue;
    /* Recovered entries are already held, and were never on this board. */
    if (e.adopted) continue;
    if (e.recheck === true && e.guarded !== true) continue; // already held
    ledger.set(k, { ...e, recheck: true, guarded: false });
    marked.push(k);
  }
  return marked;
}

/** Re-hydrating the board from the server must not silently discard an edit
 *  that has not reached the server yet.
 *
 *  A HYDRATE replaces `state.drafts` wholesale, and it no longer only happens
 *  at mount: a recovery landing mid-session triggers one. So an operator typing
 *  into document A can have their in-progress text replaced by the server's
 *  older copy of A because a DIFFERENT document, in a crashed tab, was
 *  recovered. The row on screen is then stale, and their very next keystroke
 *  builds on it and overwrites their own earlier typing.
 *
 *  So a row the ledger still owes a SENDABLE, LIVE write for keeps its local
 *  copy. Everything else is the server's.
 *
 *  TWO EXCLUSIONS, both deliberate, and both are P1s from earlier rounds:
 *  * **Never an `adopted` entry.** A recovered blob may not be hand-merged onto
 *    the board — the ninth gate cut exactly that feature because it could put an
 *    outbound draft carrying no consolidation link in front of the operator,
 *    solo-committable before the link sync had said anything.
 *  * **Never a HELD entry** (`isSendable` false). If the ledger will not write
 *    it until the server has been asked, the board must not show it as current
 *    either — otherwise the next edit is derived from a copy the server may
 *    already have moved past, which is how a stale draft ends up reverting a
 *    committed row.
 *
 *  AND IT NEVER INSERTS. Only rows the server returned are considered; a
 *  document absent from the working set is not added to the board by this. */
export function overlayOwed<D>(
  rows: D[],
  ledger: Map<string, OwedEntry<D>>,
  keyOf: (row: D) => string,
): D[] {
  if (ledger.size === 0) return rows;
  let replaced = false;
  const out = rows.map((r) => {
    const e = ledger.get(keyOf(r));
    if (!e || e.adopted || !isSendable(e)) return r;
    replaced = true;
    return e.doc;
  });
  return replaced ? out : rows;
}

/* ─── Ownership ─── */

export type SlotScanItem = { key: string; raw: string | null };

/** Sort every slot key in localStorage into what this tab may do with it.
 *
 *  I1 — a tab writes or deletes only its OWN slot, except one it has first
 *  CLAIMED by proving the owner stopped heartbeating. There is no blind delete
 *  of a shared key anywhere in this model.
 *
 *  Note what is NOT here: no age-based reaper. Deleting a slot because it is
 *  old is a silent discard of real operator edits (I8), and it guards against
 *  nothing — keys only accumulate if tabs die owing writes, which are exactly
 *  the slots adoption picks up. Only an UNPARSEABLE slot is deleted, because it
 *  holds nothing recoverable by definition. */
export function classifySlots<D>(
  items: SlotScanItem[],
  myPageId: string,
  keyOfDoc?: (doc: D) => string,
): {
  /** Every readable foreign slot. Whether any of them may be adopted is decided
   *  by ASKING their owners, not by reading a clock. */
  foreign: { key: string; raw: string; record: SlotRecord<D> }[];
  /** Foreign keys that would not parse. Reported, never deleted: a schema skew
   *  or one malformed field can leave intact document blobs inside, and
   *  automatic deletion would destroy the only copy of a real edit (I8). */
  unreadableKeys: string[];
} {
  const foreign: { key: string; raw: string; record: SlotRecord<D> }[] = [];
  const unreadableKeys: string[] = [];
  const myKey = slotKeyFor(myPageId);

  for (const { key, raw } of items) {
    if (!isSlotKey(key)) continue;
    if (key === myKey) continue; // mine, and nothing here decides anything about it
    const record = parseSlot<D>(raw, keyOfDoc);
    if (!record || raw == null) {
      unreadableKeys.push(key);
      continue;
    }
    foreign.push({ key, raw, record });
  }

  return { foreign, unreadableKeys };
}

/** May this page adopt a foreign slot?
 *
 *  ADOPTION NEVER WRITES TO A FOREIGN KEY, and never guesses from a clock. The
 *  only evidence is the owner's own answer: a page that replies to the
 *  BroadcastChannel challenge is running and keeps its slot; a page that stays
 *  silent for the whole window is not running, and its unsent edits are ours to
 *  finish.
 *
 *  Two pages can still both adopt the same silent slot. Deliberate and safe:
 *  the result is the same idempotent document sent twice, never an edit lost.
 *
 *  (An earlier revision stamped a `claimedBy` marker into the foreign record to
 *  arbitrate that race. The write was itself the bug — an owner that woke and
 *  re-staged mid-challenge had its NEW record replaced by the claimant's older
 *  snapshot, and the follow-up delete then matched the claimant's own write.) */
export function decideAdoption(ownerAnswered: boolean): "skip" | "adopt" {
  return ownerAnswered ? "skip" : "adopt";
}

/** A recovery replay must never carry a consolidation link decision.
 *
 *  THE HAZARD. `preserve_doc_consolidation_link` reads an OMITTED key as "keep
 *  whatever the row has" and an EXPLICIT NULL as "the operator deliberately
 *  unlinked this". A staged blob is by definition older than the server, so if
 *  a shipment link was created after it was staged, replaying that blob's
 *  absent link reaches the trigger as a deliberate unlink and destroys the
 *  link — after which Release can no longer supersede the member and the same
 *  goods can be invoiced twice.
 *
 *  So a replayed document goes up with the key REMOVED, and the trigger keeps
 *  whatever the server already holds. The cost is that a recovery can never
 *  perform an unlink — which is right: an unlink is a deliberate operator
 *  action, not something a crash net should infer from stale state.
 *
 *  This changes nothing about the link lock itself. The marker is device-local,
 *  the trigger is untouched, and a live unlink still mirrors normally. */
export function stripLinkDecision<D extends object>(doc: D): D {
  if (!("consolidationId" in doc)) return doc;
  const copy = { ...doc } as Record<string, unknown>;
  delete copy.consolidationId;
  return copy as D;
}

/** Fold adopted entries into my ledger.
 *
 *  CONFLICT RULE: if I ALREADY OWE any document in that slot, NOTHING from it is
 *  adopted and the caller leaves the whole slot in place — so neither copy is
 *  lost, and the slot is picked up on a later pass once those keys are settled.
 *
 *  All-or-nothing matters: taking the non-conflicting half and registering the
 *  slot as adopted would let it be retired once that half settled, deleting the
 *  only durable copy of the half that was deliberately NOT taken.
 *
 *  An earlier revision compared the two copies' staging timestamps and kept the
 *  newer. Cut: `Date.now()` can be corrected backwards, so that comparison could
 *  silently order two edits the wrong way round.
 *
 *  Adopted entries are RE-STAMPED with versions from my own counter — versions
 *  are per-page, so a foreign number carries no meaning in my ledger. */
export function mergeAdopted<D>(
  ledger: Map<string, OwedEntry<D>>,
  adopted: OwedEntry<D>[],
  nextVersion: () => number,
  source?: string,
): boolean {
  /* Refuse the whole batch if any of it collides. */
  for (const e of adopted) if (ledger.has(e.key)) return false;
  let changed = false;
  for (const e of adopted) {
    /* `guarded` is deliberately RESET. Clearance is an answer about the server
       at one moment; an entry that was cleared, not sent, and then recovered
       from storage a page load later has to ask again — the row may have been
       committed or discarded in between. This is the single door from storage
       into the ledger, so resetting it here covers every path. */
    ledger.set(e.key, { ...e, version: nextVersion(), adopted: true, guarded: false, source });
    changed = true;
  }
  return changed;
}

/* ─── Replay guard (I7) ─── */

/** Which owed entries may be replayed against the server, given what the server
 *  says about them right now.
 *
 *  THE RULE IS DIRECTIONAL: a recovery replay may push a document FORWARD in
 *  its lifecycle, or re-assert where it already is. It may never drag it
 *  BACKWARDS.
 *
 *  * `heads === null` — the head query FAILED. An error is not an answer, so
 *    nothing is replayed and nothing is dropped; everything stays owed for the
 *    next attempt. (The project's standing rule: a blinded read is not an empty
 *    result.)
 *  * tombstoned row — DROP, whatever the staged copy says. `upsertDocument`
 *    clears `deleted_at`, so a replay would not update a document, it would
 *    RESURRECT one that was deliberately discarded.
 *  * server rank ABOVE the staged copy — DROP. A staged draft over a committed
 *    row is the failure seen live on 2026-07-02, where a slow write landing
 *    after a commit reverted the row and the committed invoice re-hydrated as
 *    editable on every device. A staged *committed* copy over a row already
 *    closed or cancelled is the same mistake one stage further on.
 *  * server rank equal or below — REPLAY. This is what keeps a real unsent
 *    COMMIT recoverable: staged "committed" over a server row still "draft" is
 *    exactly the write that never landed.
 *  * row not seen — REPLAY. The ordinary recovery case (the row never reached
 *    the server at all), and also exactly dev's behaviour, which replays every
 *    staged document blind.
 *
 *  TWO RESIDUALS, stated rather than glossed.
 *  1. "Not seen" cannot distinguish absent from RLS-hidden, so a committed row
 *     hidden from this user would be replayed. Narrowed, not closed.
 *  2. This is a check-then-write, not an atomic one: another device can commit
 *     between the head read and the upsert. Closing that needs a
 *     revision-pinned conditional write — see the brief, §5. */
export function planReplay<D>(
  entries: OwedEntry<D>[],
  heads: Map<string, DocumentHead> | null,
  stagedStatus: (doc: D) => string,
): { replay: OwedEntry<D>[]; drop: string[] } {
  if (heads === null) return { replay: [], drop: [] };
  const replay: OwedEntry<D>[] = [];
  const drop: string[] = [];
  for (const e of entries) {
    const head = heads.get(e.key);
    if (head?.deletedAt) {
      drop.push(e.key);
      continue;
    }
    if (head) {
      const staged = stagedStatus(e.doc);
      if (statusRank(head.status) > statusRank(staged)) {
        drop.push(e.key);
        continue;
      }
      /* TERMINAL STATES ARE NOT INTERCHANGEABLE. `closed`, `cancelled`,
         `reversed` and `written-off` all sit at the same depth, so a rank
         comparison alone would let a recovered "closed" blob overwrite a newer
         "cancelled" row and quietly rewrite how a document ended. At the end of
         the line, only an exact match may re-assert. */
      if (statusRank(head.status) === TERMINAL_RANK && head.status !== staged) {
        drop.push(e.key);
        continue;
      }
    }
    replay.push(e);
  }
  return { replay, drop };
}
