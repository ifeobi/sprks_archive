/* Offer ledger repository — the shared "have we offered this stone to
   this contact, when, for how much, and what came of it" record. Locked
   decision (opportunities-deal-desk §2 #12; outreach-trade-board §2 #1):
   ONE record every offer surface writes to. Mirrors the OfferLedgerEntry
   + OfferOutcomeEvent shapes in src/data/opportunities.ts so callers stay
   decoupled from Postgres.
   Schema: supabase/migrations/0050_opportunities_offer_ledger.sql
         + supabase/migrations/0180_offer_ledger_arc.sql

   THE APPEND GATE (upsertOfferEntry) is the single chokepoint every
   writer funnels through — inquiry send, Outreach send, future AI
   capture, archive backfill, manual log. It dedupes by a deterministic
   fingerprint so the same offer seen by two paths collapses to one row,
   enriched not duplicated, and a real SPRKS send is never downgraded to
   an AI guess (CONTRACT INV-2/3/4). */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { fetchAllRows } from "@/lib/supabase/paged";
import { withBlueScope } from "@/lib/mode/blueScope";
import { stampMode } from "@/lib/mode/stampMode";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import {
  higherOrigin,
  offerFingerprint,
  type OfferLedgerEntry,
  type OfferOrigin,
  type OfferOutcomeEvent,
  type OfferOutcomeKind,
} from "@/data/opportunities";
import { normalizeCertNumber } from "@/logic/intake/cert-parse";
/* The merge's answer-carrying step lives in its own client-param module: the
   certless→cert merge runs server-side and must move answers identically. */
import { repointOutcomeEvents } from "@/lib/supabase/outcomeRepoint";

/** Ranking line for the confirm queue ("high confidence" vs not). It does
    NOT clear needs_confirm — no confidence does, from any writer (amended
    lock 2026-07-25): every AI-captured row lands in the confirm queue and
    only a human confirm takes it out. */
export const AI_CONFIRM_THRESHOLD = 0.75;

type OfferRow = {
  id: string;
  stone_cert: string;
  contact_id: string;
  contact_name: string | null;
  seller_id: string;
  entity: string | null;
  offered_at: string;
  price_per_ct: number | null;
  price_total: number | null;
  currency: string;
  channel: string;
  direction: string | null;
  inquiry_id: string | null;
  outcome: string | null;
  origin: string | null;
  confidence: number | null;
  source_message_id: string | null;
  needs_confirm: boolean | null;
  fingerprint: string | null;
  is_blue?: boolean | null;
  /* The identity of a stone with no certificate — see 20260726120000. */
  stone_key?: string | null;
  spec_fingerprint?: string | null;
  /** WHEN THE DESK FILED IT — not when the price was offered. The two differ
      by weeks on any backfilled thread, and "filed today" is a question about
      the desk's own day. */
  created_at?: string | null;
};

function rowToEntry(r: OfferRow): OfferLedgerEntry {
  return {
    id: r.id,
    stoneCert: r.stone_cert,
    stoneKey: r.stone_key ?? null,
    specFingerprint: r.spec_fingerprint ?? null,
    contactId: r.contact_id,
    contactName: r.contact_name ?? undefined,
    sellerId: r.seller_id,
    entity: (r.entity ?? undefined) as OfferLedgerEntry["entity"],
    offeredAt: r.offered_at,
    pricePerCt: r.price_per_ct ?? undefined,
    priceTotal: r.price_total ?? undefined,
    currency: r.currency,
    channel: r.channel as OfferLedgerEntry["channel"],
    direction: (r.direction ?? undefined) as OfferLedgerEntry["direction"],
    inquiryId: r.inquiry_id ?? undefined,
    outcome: (r.outcome ?? undefined) as OfferLedgerEntry["outcome"],
    origin: (r.origin ?? "sprks") as OfferOrigin,
    confidence: r.confidence ?? undefined,
    sourceMessageId: r.source_message_id ?? undefined,
    needsConfirm: r.needs_confirm ?? undefined,
    fingerprint: r.fingerprint ?? undefined,
    filedAt: r.created_at ?? undefined,
  };
}

export async function fetchOfferLedger(): Promise<OfferLedgerEntry[]> {
  /* Dual-book read scope: official mode → blue rows only; red → everything.
     The flag is read at query time so a mode flip + refetch re-filters.
     Entity scope is enforced by RLS (0180 — entity = any(current_user_entities)). */
  /* Paged to drain past PostgREST's ~1000-row cap (silent truncation otherwise);
     secondary order by id for stable page boundaries. */
  const official = readOfficialMode(); // sample the book scope ONCE — never re-read per page
  const raw = await fetchAllRows<OfferRow>(
    (from, to) =>
      withBlueScope(supabase().from("offer_ledger").select("*").is("deleted_at", null), official)
        .order("offered_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to),
    { label: "offer ledger" },
  );
  return raw.map((r) => rowToEntry(r as OfferRow));
}

/* ── Per-session cached read for the conversation rail ──
   The Copilot rail's briefing (useBriefingOffers) reads the WHOLE ledger on
   EVERY chat open, then filters to the one contact client-side. offer_ledger
   has no per-contact server filter that cleanly reproduces that id-OR-name
   fallback match (names carry commas/parens → a hand-rolled PostgREST `.or()`
   risks dropping rows the client would keep), so the real, safe win is to stop
   RE-DRAINING the table on every open: memoize the read for the session,
   invalidated the instant the ledger changes or the book (blue/red) flips — the
   same subscribeToOfferLedger signal every other offer surface already trusts —
   with a 60s TTL as a belt-and-braces refresh if a realtime tick is ever missed.
   The client-side contact filter is UNCHANGED, so the rows shown are identical;
   only the refetch cadence drops from per-open to per-change. Keyed by book mode
   so a blue/red flip never serves the wrong scope. Kept a session singleton
   (never unsubscribed) on purpose — the rail is opened repeatedly all session. */
let offerLedgerCache: { mode: boolean; at: number; data: OfferLedgerEntry[] } | null = null;
let offerLedgerInFlight: { mode: boolean; p: Promise<OfferLedgerEntry[]> } | null = null;
let offerLedgerSubArmed = false;
const OFFER_LEDGER_CACHE_TTL_MS = 60_000;

export async function fetchOfferLedgerCached(): Promise<OfferLedgerEntry[]> {
  const mode = readOfficialMode();
  const now = Date.now();
  if (
    offerLedgerCache &&
    offerLedgerCache.mode === mode &&
    now - offerLedgerCache.at < OFFER_LEDGER_CACHE_TTL_MS
  ) {
    return offerLedgerCache.data;
  }
  /* Coalesce a burst of opens: concurrent callers for the same book share the
     one in-flight drain instead of each firing a whole-table read. */
  if (offerLedgerInFlight && offerLedgerInFlight.mode === mode) {
    return offerLedgerInFlight.p;
  }
  /* Arm the invalidation ONCE (session-lifetime): any ledger change or a
     dual-book mode flip clears the cache so the next open re-drains fresh. */
  if (!offerLedgerSubArmed) {
    offerLedgerSubArmed = true;
    subscribeToOfferLedger(() => {
      offerLedgerCache = null;
    });
    /* An account switch MUST NOT serve the previous operator's rows. These
       cached entries are RLS-filtered by the signed-in user, but the cache is
       keyed only by book mode — and sign-out/sign-in is in-place (no reload,
       see auth.tsx), so the module singleton survives it. Without this, a second
       operator opening the Copilot rail within the 60s TTL after the first signs
       out would be served the first operator's offer ledger (cross-account
       disclosure). Clear on every auth transition, and drop any in-flight drain
       started under the prior session so it can't repopulate stale rows. Mirrors
       the documentsRepo shared-cache auth guard. */
    supabase().auth.onAuthStateChange(() => {
      offerLedgerCache = null;
      offerLedgerInFlight = null;
    });
  }
  const p = fetchOfferLedger()
    .then((data) => {
      offerLedgerCache = { mode, at: Date.now(), data };
      if (offerLedgerInFlight?.p === p) offerLedgerInFlight = null;
      return data;
    })
    .catch((err) => {
      /* Never cache a failure — the next open retries, exactly like the old
         per-open read always hitting the DB. */
      if (offerLedgerInFlight?.p === p) offerLedgerInFlight = null;
      throw err;
    });
  offerLedgerInFlight = { mode, p };
  return p;
}

/* ═══ THE APPEND GATE ═══
   Every ledger write goes through here. Compute the deterministic
   fingerprint, find any existing non-deleted row for it, and either
   ENRICH that row (fill nulls, upgrade origin monotonically — never
   touch cert/price/currency/channel/day/is_blue) or INSERT a new one.
   A unique partial index on fingerprint is the concurrency backstop:
   a racing duplicate insert is caught and re-resolved as an enrich. */

export type OfferGateInput = Omit<OfferLedgerEntry, "id" | "fingerprint" | "origin"> & {
  origin?: OfferOrigin;
};

async function selectByFingerprint(fp: string): Promise<OfferRow | null> {
  /* Dedupe is PER BOOK — the unique index is (fingerprint, is_blue) and
     the write stamps is_blue for the current mode, so the lookup MUST
     scope to the SAME book in BOTH modes. withBlueScope only filters in
     official mode (blue); in red mode it's a no-op and would see both
     books → a red write would enrich the blue row, or maybeSingle() would
     match 2 rows and throw. Scope explicitly to the current book. */
  const currentBookIsBlue = readOfficialMode();
  const { data, error } = await supabase()
    .from("offer_ledger")
    .select("*")
    .eq("fingerprint", fp)
    .eq("is_blue", currentBookIsBlue)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  // Only a real single row (object with an id) counts as a hit — guards
  // against a maybeSingle() that resolves to null OR an empty array.
  if (!data || Array.isArray(data) || !(data as OfferRow).id) return null;
  return data as OfferRow;
}

/** Build the enrich patch for an existing row: only ever FILL nulls +
    upgrade origin. Never overwrite an existing cert/price/currency/
    channel/seller (they're pinned by the fingerprint anyway). Returns
    null when there's nothing to change. */
function buildEnrichPatch(
  existing: OfferRow,
  input: OfferGateInput,
  incomingOrigin: OfferOrigin,
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};

  const winning = higherOrigin((existing.origin ?? "sprks") as OfferOrigin, incomingOrigin);
  if (winning !== (existing.origin ?? "sprks")) patch.origin = winning;

  // Fill metadata only when currently missing.
  if (existing.contact_name == null && input.contactName != null)
    patch.contact_name = input.contactName;
  if (existing.entity == null && input.entity != null) patch.entity = input.entity;
  if (existing.source_message_id == null && input.sourceMessageId != null)
    patch.source_message_id = input.sourceMessageId;
  if (existing.inquiry_id == null && input.inquiryId != null)
    patch.inquiry_id = input.inquiryId;
  // Confidence: only meaningful for AI rows; keep the higher confidence.
  if (input.confidence != null && (existing.confidence == null || input.confidence > existing.confidence))
    patch.confidence = input.confidence;
  // A deterministic winning origin is, by definition, confirmed.
  const deterministic = winning === "sprks" || winning === "manual" || winning === "reconstructed";
  if (deterministic && existing.needs_confirm) patch.needs_confirm = false;

  return Object.keys(patch).length > 0 ? patch : null;
}

async function insertNew(input: OfferGateInput, origin: OfferOrigin, fp: string): Promise<OfferRow> {
  /* An AI row ALWAYS waits for a human (amended lock 2026-07-25):
     needs_confirm is THE staging signal now that AI rows land official-book,
     and no confidence — and no caller, worker included — may pre-clear it.
     An explicit needsConfirm is honored only for human-origin writes, where
     the send or manual log is its own vouch. */
  const needsConfirm =
    origin === "ai_captured" ? true : input.needsConfirm ?? false;
  const { data, error } = await supabase()
    .from("offer_ledger")
    .insert(
      stampMode(
        {
          stone_cert: input.stoneCert,
          stone_key: input.stoneKey ?? null,
          spec_fingerprint: input.specFingerprint ?? null,
          contact_id: input.contactId,
          contact_name: input.contactName ?? null,
          seller_id: input.sellerId,
          entity: input.entity ?? null,
          offered_at: input.offeredAt,
          price_per_ct: input.pricePerCt ?? null,
          price_total: input.priceTotal ?? null,
          currency: input.currency,
          channel: input.channel,
          // Every gate writer is an operator/SPRKS OUTBOUND send; upsertOfferEntry
          // resolves this to 'out' before calling, so the stored column always
          // matches the direction baked into the dedupe fingerprint.
          direction: input.direction ?? "out",
          inquiry_id: input.inquiryId ?? null,
          outcome: input.outcome ?? null,
          origin,
          confidence: input.confidence ?? null,
          source_message_id: input.sourceMessageId ?? null,
          needs_confirm: needsConfirm,
          fingerprint: fp,
        },
        readOfficialMode(),
      ),
    )
    .select("*")
    .single();
  if (error) throw error;
  return data as OfferRow;
}

/** `created: false` means the fingerprint matched an EXISTING row — either
    enriched with new fields, or a genuine no-op (nothing new to fill). A
    caller that toasts a distinct "Logged" success must check this, or a
    silently-merged second offer reads as a successful NEW log when it
    wasn't — the append gate did its job (no duplicate row), but the caller
    still owes the operator an honest "this merged, it didn't create." */
export async function upsertOfferEntry(
  input: OfferGateInput,
): Promise<{ entry: OfferLedgerEntry; created: boolean }> {
  const origin: OfferOrigin = input.origin ?? "sprks";
  /* Every writer through this gate is an operator/SPRKS OUTBOUND send — we
     priced a stone TO a contact (inquiry offer, Outreach pitch, manual Trade
     log), so the offer flows 'out' unless a caller explicitly says otherwise.
     Before this default the gate left direction NULL and BOTH the outbound
     "real deals" view and the research drain (which filter direction='out')
     silently excluded every operator offer. Resolve the side ONCE here so the
     stored column and the fingerprint's direction segment can never diverge. */
  const direction: "in" | "out" = input.direction ?? "out";
  const fp = offerFingerprint({
    stoneCert: input.stoneCert,
    // A described stone keys on its registry identity — without it two of a
    // supplier's cert-less stones at one price on one day are one row.
    stoneKey: input.stoneKey,
    contactId: input.contactId,
    contactName: input.contactName,
    entity: input.entity,
    pricePerCt: input.pricePerCt,
    priceTotal: input.priceTotal,
    offeredAt: input.offeredAt,
    direction,
  });

  const existing = await selectByFingerprint(fp);
  if (existing) {
    const patch = buildEnrichPatch(existing, input, origin);
    if (!patch) return { entry: rowToEntry(existing), created: false };
    const { data, error } = await supabase()
      .from("offer_ledger")
      .update(patch)
      .eq("id", existing.id)
      .select("*")
      .single();
    if (error) throw error;
    return { entry: rowToEntry(data as OfferRow), created: false };
  }

  try {
    return { entry: rowToEntry(await insertNew({ ...input, direction }, origin, fp)), created: true };
  } catch (err: unknown) {
    // Unique-violation race: another writer inserted the same fingerprint
    // between our select and insert. Re-resolve as an enrich.
    const code = (err as { code?: string })?.code;
    if (code === "23505") {
      const now = await selectByFingerprint(fp);
      if (now) {
        const patch = buildEnrichPatch(now, input, origin);
        if (!patch) return { entry: rowToEntry(now), created: false };
        const { data, error } = await supabase()
          .from("offer_ledger")
          .update(patch)
          .eq("id", now.id)
          .select("*")
          .single();
        if (error) throw error;
        return { entry: rowToEntry(data as OfferRow), created: false };
      }
    }
    throw err;
  }
}

/** Back-compat thin wrapper — existing callers keep working, but now
    dedupe through the gate. Defaults origin to 'sprks'. */
export async function insertOfferEntry(input: OfferGateInput): Promise<void> {
  await upsertOfferEntry(input);
}

/** Soft-delete an offer row — the "not an offer / void" action on the
    confirm queue. Cascades to its outcome events (FK on delete cascade
    handles hard deletes; for soft delete we tombstone the parent and
    the board filters events to live offers). */
export async function voidOfferEntry(id: string): Promise<void> {
  /* .select("id") so we can tell a REAL void from a no-op: an update matching
     zero rows (already voided/deleted elsewhere, or RLS hides it) returns no
     error at all from Postgrest — without this check the caller would toast
     "voided" for a row that never actually changed. */
  const { data, error } = await supabase()
    .from("offer_ledger")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Nothing changed — this offer may have already been handled or removed.");
  }
}

/** Undo of a void — bring a soft-deleted capture back. */
export async function restoreOfferEntry(id: string): Promise<void> {
  const { data, error } = await supabase()
    .from("offer_ledger")
    .update({ deleted_at: null })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Nothing changed — this offer may have been removed for good.");
  }
}

/** Snapshot for the Undo of a confirm — everything confirm can change,
    plus the guard values that make the undo refuse to downgrade a row
    that was strengthened in the meantime (INV-4 both directions). */
export type OfferCapturePrior = {
  pricePerCt: number | null;
  priceTotal: number | null;
  stoneCert: string;
  origin: OfferOrigin;
  fingerprint: string | null;
  isBlue: boolean;
  /** The origin confirm wrote — the undo only reverts a row still in
      exactly this state; an enrich upgrade (e.g. → sprks) blocks it. */
  setOrigin: OfferOrigin;
  merged: boolean;
  survivorId?: string;
  survivorPriorOrigin?: OfferOrigin;
  /** Outcome events carried from the voided duplicate onto the survivor —
      so the undo can carry them back. */
  movedEventIds?: string[];
  /** …and the ones dropped because the survivor already carried that exact
      answer. Restored by the undo onto the duplicate they came from. */
  dedupedEventIds?: string[];
};

/** ONE promote path for both confirm flavors — plain and edit-then-confirm.
    A human vouches for the capture, so it: upgrades origin monotonically
    (INV-4), leaves the queue, and asserts the official book (is_blue=true —
    since the amended lock of 2026-07-25 AI captures already land there and
    needs_confirm alone carries staging, so this is idempotent for them; it
    still lifts any legacy red-parked row). The dedupe fingerprint is
    recomputed from the final values
    (INV-1) with the cert normalized through the shared identity
    (normalizeCertNumber — writers store digits-only; a typed "GIA 123…"
    must not mint a divergent fingerprint). If the final fingerprint
    collides with a live official row, this capture IS that offer: the
    row is voided and — when the survivor is itself still unconfirmed —
    the human's vouch is carried onto the survivor instead of dropped. */
async function promoteCapture(
  id: string,
  edit: { pricePerCt: number | null; priceTotal: number | null; stoneCert: string } | null,
): Promise<{ merged: boolean; prior: OfferCapturePrior }> {
  const { data, error: selErr } = await supabase()
    .from("offer_ledger")
    .select(
      "id, stone_cert, stone_key, spec_fingerprint, contact_id, contact_name, seller_id, entity, offered_at, price_per_ct, price_total, currency, channel, direction, inquiry_id, outcome, origin, confidence, source_message_id, needs_confirm, fingerprint, is_blue",
    )
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (selErr) throw selErr;
  const row = data as OfferRow | null;
  if (!row?.id) throw new Error("This capture is gone — it may have been handled elsewhere.");
  const cur = (row.origin ?? "ai_captured") as OfferOrigin;
  const winner = higherOrigin(cur, "manual");
  const cert = edit ? normalizeCertNumber(edit.stoneCert) : row.stone_cert;
  const pricePerCt = edit ? edit.pricePerCt : row.price_per_ct;
  const priceTotal = edit ? edit.priceTotal : row.price_total;
  const prior: OfferCapturePrior = {
    pricePerCt: row.price_per_ct,
    priceTotal: row.price_total,
    stoneCert: row.stone_cert,
    origin: cur,
    fingerprint: row.fingerprint,
    isBlue: row.is_blue ?? true,
    setOrigin: winner,
    merged: false,
  };
  const fp = offerFingerprint({
    stoneCert: cert,
    /* A confirmed cert-less row keeps its identity: recomputing without the
       stone key would fold every described stone of this contact, day and
       price into one fingerprint the moment a human vouched for one. */
    stoneKey: row.stone_key ?? null,
    contactId: row.contact_id,
    contactName: row.contact_name ?? undefined,
    entity: row.entity ?? undefined,
    pricePerCt: pricePerCt ?? undefined,
    priceTotal: priceTotal ?? undefined,
    offeredAt: row.offered_at,
    // Confirm never edits direction, so the recomputed fingerprint MUST carry
    // the row's own side or it would diverge from the sibling it should merge
    // with (and from the (fingerprint,is_blue) collision check below).
    direction: row.direction,
  });
  /* Compare-and-swap on BOTH needs_confirm AND origin against the snapshot we
     read: `winner` is derived from the origin at read time, so if a real send
     strengthens this row's origin between the read and here, guarding origin
     makes the write match 0 rows (→ "already handled", retry re-reads the
     stronger origin) instead of clobbering it back down to `winner` (INV-4). */
  let mainUpd = supabase()
    .from("offer_ledger")
    .update({
      price_per_ct: pricePerCt,
      price_total: priceTotal,
      stone_cert: cert,
      fingerprint: fp,
      needs_confirm: false,
      origin: winner,
      is_blue: true,
    })
    .eq("id", id)
    .eq("needs_confirm", true)
    .is("deleted_at", null);
  mainUpd = row.origin == null ? mainUpd.is("origin", null) : mainUpd.eq("origin", row.origin);
  const { data: updated, error } = await mainUpd.select("id");
  if (!error) {
    if (!updated || updated.length === 0) {
      throw new Error("Nothing changed — this offer may have already been handled or removed.");
    }
    return { merged: false, prior };
  }
  if ((error as { code?: string }).code !== "23505") throw error;

  /* Collision: a live official row already carries this exact offer.
     Carry the vouch onto it when it is still unconfirmed (otherwise it is
     already clean trail), then void this duplicate. */
  const { data: survData, error: survErr } = await supabase()
    .from("offer_ledger")
    .select("id, origin, needs_confirm")
    .eq("fingerprint", fp)
    .eq("is_blue", true)
    .is("deleted_at", null)
    .maybeSingle();
  /* A 23505 means a LIVE official row owns this fingerprint. If we cannot
     reconcile the duplicate against that survivor, we must NOT void this
     capture — that would destroy the only copy if the survivor was itself
     just removed. On any ambiguity, throw so the queued capture stays put
     and a retry either dedupes against the live survivor or (if the
     survivor is now gone) promotes this capture cleanly. */
  if (survErr) throw survErr;
  if (!survData || !(survData as { id?: string }).id) {
    throw new Error("This offer already exists but couldn't be reconciled — please retry.");
  }
  const surv = survData as { id: string; origin: string | null; needs_confirm: boolean | null };
  if (surv.needs_confirm) {
    /* Survivor is still unconfirmed → carry the human's vouch onto it, but
       only VOID this duplicate if that carry actually lands (1 row). A
       0-row match means the survivor was confirmed OR removed between the
       read and this write — ambiguous, so refuse rather than risk voiding
       the duplicate against a survivor that no longer exists. */
    const survPrior = (surv.origin ?? "ai_captured") as OfferOrigin;
    const survWinner = higherOrigin(survPrior, "manual");
    const { data: survUpd, error: survUpdErr } = await supabase()
      .from("offer_ledger")
      .update({ needs_confirm: false, origin: survWinner })
      .eq("id", surv.id)
      .eq("needs_confirm", true)
      .is("deleted_at", null)
      .select("id");
    if (survUpdErr) throw survUpdErr;
    if (!survUpd || survUpd.length === 0) {
      throw new Error("This offer was just handled elsewhere — please retry.");
    }
    prior.survivorId = surv.id;
    prior.survivorPriorOrigin = survPrior;
  }
  /* Carry this duplicate's ANSWERS onto the survivor before voiding it — a
     soft delete never cascades, so they would otherwise point at a dead row
     and the next drain would write them again on the survivor. */
  const carried = await repointOutcomeEvents(supabase(), id, surv.id);
  prior.movedEventIds = carried.moved;
  prior.dedupedEventIds = carried.deduped;

  /* Reached only when the survivor is a live, confirmed (or freshly vouched)
     official row — so this duplicate is safe to void. GUARD the void on
     needs_confirm=true: if another operator confirmed or corrected THIS queued
     row in the window between the 23505 and here, it is no longer a throwaway
     duplicate, so we must NOT soft-delete it. A 0-row match means exactly that —
     refuse and let a retry re-reconcile rather than destroy a confirmed record. */
  const { data: voided, error: voidErr } = await supabase()
    .from("offer_ledger")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("needs_confirm", true)
    .is("deleted_at", null)
    .select("id");
  if (voidErr) throw voidErr;
  if (!voided || voided.length === 0) {
    throw new Error("This offer was just handled elsewhere — please retry.");
  }
  prior.merged = true;
  return { merged: true, prior };
}

/** Confirm a needs-confirm AI capture as it stands. */
export async function confirmOfferEntry(
  id: string,
): Promise<{ merged: boolean; prior: OfferCapturePrior }> {
  return promoteCapture(id, null);
}

/** Edit-then-confirm: the AI's reading was nearly right (wrong number,
    wrong unit, wrong cert) — fix the fields AND vouch in one step, so a
    misread never has to be either confirmed-wrong or thrown away. */
export async function confirmOfferEntryEdited(
  id: string,
  edit: { pricePerCt: number | null; priceTotal: number | null; stoneCert: string },
): Promise<{ merged: boolean; prior: OfferCapturePrior }> {
  return promoteCapture(id, edit);
}

/** Undo of a confirm (both flavors). GUARDED: only a row still exactly as
    the confirm left it (needs_confirm=false, the origin we set) is
    reverted — if an enrich has since claimed it for a real send (origin
    'sprks'), the undo refuses instead of downgrading a genuine record to
    an AI guess (INV-4). The merged flavor restores the voided duplicate
    and re-queues the survivor the vouch was carried onto. */
export async function revertOfferCapture(id: string, prior: OfferCapturePrior): Promise<void> {
  if (prior.merged) {
    /* Re-queue the survivor FIRST, then restore the duplicate — order matters
       for atomicity. If the survivor revert throws (a genuine DB error), we
       bail BEFORE touching the duplicate, so the undo fails cleanly with the
       state unchanged (duplicate still voided) rather than leaving the
       duplicate restored while the survivor stays confirmed (two live rows). */
    let requeuedSurvivor = false;
    let setOnSurvivor: OfferOrigin | null = null;
    if (prior.survivorId && prior.survivorPriorOrigin) {
      setOnSurvivor = higherOrigin(prior.survivorPriorOrigin, "manual");
      /* Best-effort by design: if the survivor has been strengthened since (a
         real send enriched it), the origin guard matches 0 rows and we leave
         it (INV-4) and still restore the duplicate below. But a GENUINE DB
         error is not "strengthened since" — surface it and do NOT restore. */
      const { data: survReverted, error: survRevertErr } = await supabase()
        .from("offer_ledger")
        .update({ needs_confirm: true, origin: prior.survivorPriorOrigin })
        .eq("id", prior.survivorId)
        .eq("needs_confirm", false)
        .eq("origin", setOnSurvivor)
        .select("id");
      if (survRevertErr) throw survRevertErr;
      requeuedSurvivor = !!survReverted && survReverted.length > 0;
    }
    /* Neither write is a real transaction, so if restoring the duplicate fails
       AFTER we requeued the survivor, COMPENSATE — re-confirm the survivor so
       the undo fails atomically (state returns to post-merge: survivor
       confirmed, duplicate voided) rather than leaving it half-undone. The
       offer is never lost either way (the survivor always carries it); this
       keeps the outcome consistent + honest. */
    /* Carry the answers back off the survivor. Best-effort and in this order:
       the duplicate is about to become live again, so an answer left on the
       survivor would make the same acceptance count twice across two live
       rows. A failure here is reported by the restore path below rather than
       silently swallowed. */
    for (const evId of prior.movedEventIds ?? []) {
      await supabase()
        .from("offer_outcome_events")
        .update({ offer_id: id })
        .eq("id", evId)
        .eq("offer_id", prior.survivorId ?? "")
        .is("deleted_at", null)
        .select("id");
    }
    for (const evId of prior.dedupedEventIds ?? []) {
      await supabase()
        .from("offer_outcome_events")
        .update({ deleted_at: null })
        .eq("id", evId)
        .select("id");
    }
    try {
      await restoreOfferEntry(id); // fields were never changed on this path
    } catch (restoreErr) {
      if (requeuedSurvivor && prior.survivorId && setOnSurvivor) {
        await supabase()
          .from("offer_ledger")
          .update({ needs_confirm: false, origin: setOnSurvivor })
          .eq("id", prior.survivorId)
          .eq("needs_confirm", true)
          .is("deleted_at", null)
          .select("id");
      }
      throw restoreErr;
    }
    return;
  }
  const { data, error } = await supabase()
    .from("offer_ledger")
    .update({
      price_per_ct: prior.pricePerCt,
      price_total: prior.priceTotal,
      stone_cert: prior.stoneCert,
      fingerprint: prior.fingerprint,
      needs_confirm: true,
      origin: prior.origin,
      is_blue: prior.isBlue,
    })
    .eq("id", id)
    .eq("needs_confirm", false)
    .eq("origin", prior.setOrigin)
    .is("deleted_at", null)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(
      "Not undone — this record has been strengthened since (it may now be a real send).",
    );
  }
}

/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   on self-hosted Realtime drops, unique channel name per call. Also re-fires
   on a dual-book mode flip so the consumer re-fetches with the new scope. */
export function subscribeToOfferLedger(onChange: () => void): () => void {
  const unsubTable = subscribeTable("offer_ledger", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}

/* ═══ Outcome events — the deal arc ═══ */

type EventRow = {
  id: string;
  offer_id: string;
  entity: string | null;
  kind: string;
  counter_price: number | null;
  currency: string | null;
  at: string;
  origin: string | null;
  confidence: number | null;
  source_message_id: string | null;
  needs_confirm: boolean | null;
};

function eventRowTo(r: EventRow): OfferOutcomeEvent {
  return {
    id: r.id,
    offerId: r.offer_id,
    entity: (r.entity ?? undefined) as OfferOutcomeEvent["entity"],
    kind: r.kind as OfferOutcomeKind,
    counterPrice: r.counter_price ?? undefined,
    currency: r.currency ?? undefined,
    at: r.at,
    origin: (r.origin ?? "sprks") as OfferOutcomeEvent["origin"],
    confidence: r.confidence ?? undefined,
    sourceMessageId: r.source_message_id ?? undefined,
    needsConfirm: r.needs_confirm ?? undefined,
  };
}

export async function fetchOutcomeEvents(): Promise<OfferOutcomeEvent[]> {
  /* Dual-book read scope, same as the ledger: official mode → blue rows
     only; red → everything. Without this a red (unofficial) outcome
     would show in official mode. */
  /* Paged to drain past PostgREST's ~1000-row cap (silent truncation otherwise);
     secondary order by id for stable page boundaries. */
  const official = readOfficialMode(); // sample the book scope ONCE — never re-read per page
  const raw = await fetchAllRows<EventRow>(
    (from, to) =>
      withBlueScope(supabase().from("offer_outcome_events").select("*").is("deleted_at", null), official)
        .order("at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    { label: "offer outcome events" },
  );
  return raw.map((r) => eventRowTo(r as EventRow));
}

export type OutcomeInput = Omit<OfferOutcomeEvent, "id">;

/** Append one outcome event. EVERY event from AI is FORCED into the confirm
    queue (amended lock 2026-07-25 — only a human clears needs_confirm); a
    `sold`/`accepted` claim was always forced (CONTRACT INV-7/AC-5: a real
    sold state comes from stock/sale truth, never an AI guess rendered as
    clean), and an inferred rejection or counter is no more human-vouched
    than an inferred close. */
export async function insertOutcomeEvent(input: OutcomeInput): Promise<OfferOutcomeEvent> {
  const needsConfirm =
    input.origin === "ai_captured" ? true : input.needsConfirm ?? false;
  const { data, error } = await supabase()
    .from("offer_outcome_events")
    .insert(
      stampMode(
        {
          offer_id: input.offerId,
          entity: input.entity ?? null,
          kind: input.kind,
          counter_price: input.counterPrice ?? null,
          currency: input.currency ?? null,
          at: input.at,
          origin: input.origin,
          confidence: input.confidence ?? null,
          source_message_id: input.sourceMessageId ?? null,
          needs_confirm: needsConfirm,
        },
        readOfficialMode(),
      ),
    )
    .select("*")
    .single();
  if (error) throw error;
  return eventRowTo(data as EventRow);
}

export async function voidOutcomeEvent(id: string): Promise<void> {
  const { data, error } = await supabase()
    .from("offer_outcome_events")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Nothing changed — this event may have already been handled or removed.");
  }
}

/** Undo of an outcome void — bring the event back. */
export async function restoreOutcomeEvent(id: string): Promise<void> {
  const { data, error } = await supabase()
    .from("offer_outcome_events")
    .update({ deleted_at: null })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Nothing changed — this event may have been removed for good.");
  }
}

/** Undo of an outcome confirm — back to the queue with its prior origin.
    GUARDED on needs_confirm=false so a since-strengthened or re-handled
    event is refused rather than downgraded. */
export async function unconfirmOutcomeEvent(
  id: string,
  priorOrigin: string,
  setOrigin: string,
): Promise<void> {
  /* Identity-guarded (mirrors revertOfferCapture): revert ONLY a row still
     EXACTLY as this confirm left it — needs_confirm=false AND the origin this
     confirm set. If a real outcome has since strengthened it (e.g. a sale
     enriched origin past 'manual'), the origin no longer matches, 0 rows
     revert, and we refuse rather than downgrade a genuine outcome (INV-4). */
  const { data, error } = await supabase()
    .from("offer_outcome_events")
    .update({ needs_confirm: true, origin: priorOrigin })
    .eq("id", id)
    .eq("needs_confirm", false)
    .eq("origin", setOrigin)
    .is("deleted_at", null)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Not undone — this outcome has been handled again since.");
  }
}

/** Confirm an AI-read outcome — a HUMAN vouches for it, so it stops being
    an AI inference and is attributed to `manual`. This is what makes a
    confirmed `sold`/`accepted` honest: it's now an explicit human/SPRKS
    outcome (CONTRACT INV-7), not an AI guess rendered as real. */
export async function confirmOutcomeEvent(
  id: string,
): Promise<{ priorOrigin: string; setOrigin: string }> {
  /* Only an AI guess gets upgraded to human-vouched 'manual'; a real
     `system`/`sprks` outcome (e.g. a sold from the sale record) keeps its
     stronger provenance — confirming must never downgrade it (INV-4). */
  const { data, error: selErr } = await supabase()
    .from("offer_outcome_events")
    .select("origin")
    .eq("id", id)
    .maybeSingle();
  if (selErr) throw selErr;
  const rawOrigin = (data as { origin?: string | null } | null)?.origin ?? null;
  const cur = rawOrigin ?? "ai_captured";
  const next = cur === "ai_captured" ? "manual" : cur;
  /* Compare-and-swap on needs_confirm AND origin against the snapshot we read:
     - needs_confirm guard: ONLY the operator whose click actually flips
       true→false owns this confirm (and its undo). A second operator acting off
       a stale queue matches 0 rows and is told it was already handled — so their
       no-op confirm can never mint an undo that requeues the first vouch.
     - origin guard: `next` is derived from the origin at read time, so if a real
       sale strengthens this outcome's origin between the read and here, guarding
       origin makes the write match 0 rows (→ "already handled", retry re-reads
       the stronger origin) instead of downgrading it back to `next` (INV-4). */
  let outUpd = supabase()
    .from("offer_outcome_events")
    .update({ needs_confirm: false, origin: next })
    .eq("id", id)
    .eq("needs_confirm", true)
    .is("deleted_at", null);
  outUpd = rawOrigin == null ? outUpd.is("origin", null) : outUpd.eq("origin", rawOrigin);
  const { data: updated, error } = await outUpd.select("id");
  if (error) throw error;
  if (!updated || updated.length === 0) {
    throw new Error("Nothing changed — this event may have already been handled or removed.");
  }
  return { priorOrigin: cur, setOrigin: next };
}

export function subscribeToOutcomeEvents(onChange: () => void): () => void {
  const unsubTable = subscribeTable("offer_outcome_events", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
