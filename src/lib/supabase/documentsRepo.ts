/* Documents repository — universal artifact CRUD via Supabase.
   Schema: supabase/migrations/0005_documents.sql + 0007_movements.sql.
   Covers all subtypes: CO/CI/SI/PI/DN/PR/WF/ST/VR/RN/WO/CWR.
   Movement metadata (ship_*, arrival_status, shipment_status) lives on
   the same row — no separate movements table. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import { stampOnCreate } from "@/lib/mode/stampMode";
import { CONSOLIDATION_LINK_UNVERIFIED } from "@/logic/documentValidation";
import { lifecycleOf, lifecycleStamps, resolveLifecycle } from "@/logic/documents/commitSignal";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LegacyDocument = any;

type DocumentRow = {
  id: string;
  doc_no: string;
  legacy_doc_no: string | null;
  subtype: string;
  entity: string;
  status: string;
  counterparty_contact_id: string | null;
  counterparty_legacy_id: number | null;
  inquiry_id: string | null;
  inquiry_legacy_id: string | null;
  inquiry_ticket_id: string | null;
  sister_doc_id: string | null;
  body: Record<string, unknown>;
  total_amount: number | null;
  total_currency: string | null;
  counterparty_has_signed_paper: boolean;
  signed_paper_outcome: string | null;
  buy_back_clause: unknown;
  arrival_status: string | null;
  shipment_status: string | null;
  movement_kind: string | null;
  ship_from_entity: string | null;
  ship_to_entity: string | null;
  ship_method: string | null;
  ship_tracking: string | null;
  ship_eta: string | null;
  ship_delivered_at: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  committed_at: string | null;
  closed_at: string | null;
  cancelled_at: string | null;
  deleted_at: string | null;
  created_by: string | null;
};

function rowToDocument(row: DocumentRow): LegacyDocument {
  const base = (row.data ?? {}) as Record<string, unknown>;
  return {
    ...base,
    id: row.legacy_doc_no ?? row.doc_no,
    uuid: row.id,
    docNo: row.doc_no,
    subtype: row.subtype,
    entity: row.entity,
    /* Rehydrate the fine-grained business-state label (Paid / Sent /
       Committed …) preserved under data.uiStatus on the way in. The
       column only holds the coarse lifecycle bucket; surfacing that
       raw would break status chips + open-balance filters that match
       on the rich label. Falls back to the column for legacy rows. */
    status: (base.uiStatus as string | undefined) ?? row.status,
    counterpartyId: row.counterparty_legacy_id ?? (base.counterpartyId as number | string | undefined),
    counterpartyUuid: row.counterparty_contact_id,
    inquiryId: row.inquiry_legacy_id ?? (base.inquiryId as string | undefined),
    inquiryUuid: row.inquiry_id,
    inquiryTicketId: row.inquiry_ticket_id,
    /* Surface the inquiry link under the UI's canonical field too, so a
       row whose link only lives in the column (not the JSON blob) still
       shows up in the inquiry's Documents tab. */
    linkedDealId: (base.linkedDealId as string | undefined) ?? row.inquiry_legacy_id ?? undefined,
    sisterDocUuid: row.sister_doc_id,
    /* doc_no is the server-authoritative canonical number (assigned at
       commit by generate_doc_no). Surface it so the UI prefers it over
       any provisional client-minted number once the doc round-trips. */
    serverDocNo: row.doc_no,
    body: row.body,
    totalAmount: row.total_amount,
    totalCurrency: row.total_currency,
    /* Canonical money columns win over the JSON blob. A server-side correction
       or enrichment can fix documents.total_amount / total_currency without
       rewriting data.amountNum / data.amountCurrency; both the Movements board
       and the draft store read amountNum / amountCurrency, so surface the
       column value here (column → JSON fallback). Never a conversion — just the
       authoritative figure. */
    amountNum:
      typeof row.total_amount === "number"
        ? row.total_amount
        : (base.amountNum as number | undefined),
    amountCurrency:
      (normaliseDocCurrency(row.total_currency) as "EUR" | "USD" | "GBP" | "AED" | null) ??
      (base.amountCurrency as "EUR" | "USD" | "GBP" | "AED" | undefined),
    counterpartyHasSignedPaper: row.counterparty_has_signed_paper,
    signedPaperOutcome: row.signed_paper_outcome,
    buyBackClause: row.buy_back_clause,
    arrivalStatus: row.arrival_status,
    shipmentStatus: row.shipment_status,
    movementKind: row.movement_kind,
    shipFromEntity: row.ship_from_entity,
    shipToEntity: row.ship_to_entity,
    shipMethod: row.ship_method,
    shipTracking: row.ship_tracking,
    shipEta: row.ship_eta,
    shipDeliveredAt: row.ship_delivered_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    committedAt: row.committed_at,
    closedAt: row.closed_at,
    cancelledAt: row.cancelled_at,
    /* `actions` is required on Document and read raw by the workspace and
       the list row (.filter / .slice), but the agent's draft-document writer
       inserts a `data` blob without it — and the column defaults to '{}'.
       Default here so one such draft can't blank Documents. */
    actions: Array.isArray(base.actions) ? base.actions : [],
    /* ── The void's stock-claim keys, lifted EXPLICITLY (2026-07-27) ──
       The `...base` spread above already carries anything the data blob holds,
       so these three arrive by accident today — and "by accident" is exactly
       the problem: nothing named them, no test pinned them, and the persistent
       "stock may need a manual check" banner that reads voidStockPending had
       never rendered once in the live app. Naming them here makes the contract
       explicit and typed, gives the mapper test something to assert, and
       normalises the flag to a real boolean so a stray "false"/0 in an old blob
       can't light the banner. These are the ONLY document keys the database
       lets a reversed (frozen) document change, which is why the client stock
       tail is allowed to write them at all. */
    voidStockPending: base.voidStockPending === true,
    voidStockDone:
      base.voidStockDone && typeof base.voidStockDone === "object"
        ? (base.voidStockDone as Record<string, boolean>)
        : undefined,
    voidStockLastError:
      typeof base.voidStockLastError === "string" ? base.voidStockLastError : undefined,
  } as LegacyDocument;
}

/** Merge a patch of ONLY `voidStock*` keys into a document's `data` blob,
 *  addressed by ROW UUID.
 *
 *  Separate from patchDocumentData for two reasons, both load-bearing:
 *
 *  1. UUID, not doc number. A voided document is resolved by the void RPC by
 *     uuid; doc numbers repeat across BR/OJ/GD and a renumber leaves two names
 *     for one row. The stock tail must write back to the exact row that was
 *     reversed, never to a same-numbered document in another company.
 *  2. The key allow-list. A reversed document is FROZEN in the database —
 *     documents_void_guard permits changes to `data.voidStock*` keys and
 *     nothing else. A caller that slipped any other key in would have the whole
 *     write refused, which surfaces as a mystery failure at the far end of a
 *     best-effort tail. Refusing it here names the mistake at its source.
 *
 *  Read-merge-write pinned to the row version we read, exactly like
 *  patchDocumentData: PostgREST cannot patch one jsonb key, so a concurrent
 *  edit must make this write MISS rather than clobber, and we go round again
 *  onto the fresh blob. Returns false when the row isn't there. */
export async function patchDocumentVoidStock(
  documentUuid: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const stray = Object.keys(patch).filter((k) => !k.startsWith("voidStock"));
  if (stray.length > 0) {
    throw new Error(
      `[documentsRepo] patchDocumentVoidStock refuses non-voidStock keys: ${stray.join(", ")}`,
    );
  }
  if (!documentUuid) return false;
  const sb = supabase();
  const ATTEMPTS = 3;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const { data: rows, error: selErr } = await sb
      .from("documents")
      .select("id, data, updated_at")
      .eq("id", documentUuid)
      .limit(1);
    if (selErr) throw selErr;
    const row = (rows ?? [])[0] as
      | { id: string; data: Record<string, unknown> | null; updated_at?: string | null }
      | undefined;
    if (!row) return false;
    const merged = { ...(row.data ?? {}), ...patch };
    let write = sb
      .from("documents")
      .update({ data: merged, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    write = row.updated_at ? write.eq("updated_at", row.updated_at) : write.is("updated_at", null);
    const { data: updated, error } = await write.select("id");
    if (error) throw error;
    if ((updated ?? []).length > 0) {
      invalidateDocumentsCache();
      return true;
    }
  }
  throw new Error(
    `[documentsRepo] patchDocumentVoidStock: ${documentUuid} kept changing under the patch (${ATTEMPTS} attempts) — nothing was written`,
  );
}

/* Map the UI's business-state status strings (Draft, Sent, Paid, Final…)
   onto the schema's lifecycle CHECK whitelist (draft/committed/closed/
   cancelled/reversed/written-off). The raw value survives in
   `data.uiStatus` so the read-side can rehydrate the original display.
   Mirrors the workOrdersRepo enum-normalisation pattern. */
/** THE LIFECYCLE COLUMN FOR A WHOLE DOCUMENT — read from both of its state
    fields, not from the display label alone.

    `normaliseDocStatus` below maps ONE label and is still the right answer
    when a label is all a caller has. It is the wrong answer for a document,
    because "Sent" is the label a COMMITTED sales invoice wears and also the
    label an unposted quote wears: the label list reads it as a draft, so a
    posted invoice was persisted with status "draft", never got a commit
    moment, and dropped out of the committed set — taking its Sold chip, its
    margin, and the "this deal is done" signal with it. */
export function documentLifecycleColumn(d: { status?: unknown; lifecycle?: unknown }): string {
  const state = resolveLifecycle(d);
  if (state) return state;
  console.warn("[documentsRepo] unknown UI status:", d.status, "lifecycle:", d.lifecycle);
  return "draft";
}

export function normaliseDocStatus(raw: unknown): string {
  /* ONE MAPPING, in logic/documents/commitSignal — the module that also
     decides whether the document is on the books. They used to be two
     lists, and the day they disagreed an Overdue invoice lost its commit
     stamp and could be booked a second time. A converted memo (CO → SI) is
     a completed lifecycle, "void"/"voided" become "reversed", and the rich
     display label round-trips via data.uiStatus either way. */
  const mapped = lifecycleOf(raw);
  if (mapped) return mapped;
  /* Unknown bucket — log + fall back to draft so the insert doesn't blow up. */
  console.warn("[documentsRepo] unknown UI status:", raw);
  return "draft";
}

/* Tighten currency to the schema CHECK list — Document seeds occasionally
   carry "USD"/"EUR" cast as broader strings; anything else round-trips
   through the data blob with null on the column. */
function normaliseDocCurrency(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const c = raw.trim().toUpperCase();
  return ["EUR", "USD", "GBP", "AED"].includes(c) ? c : null;
}

/* The movement_kind COLUMN has a CHECK whitelist
   (shipping/receiving/customer-order/customer-invoice/transfer), but the AI
   extractor uses its own vocabulary (carrier-shipment/memo-in/memo-out/…). An
   unmapped value violates the constraint and the whole draft fails to persist
   (silently — the mirror catches it), which is why AI movement cards never
   reached the DB. Map onto the column's vocabulary by direction; the real value
   is preserved in the data blob (data.movementKind) for the board + AI to read. */
const VALID_COL_MOVEMENT_KINDS = new Set([
  "shipping", "receiving", "customer-order", "customer-invoice", "transfer",
]);
function colMovementKind(d: LegacyDocument): string | null {
  const mk = d.movementKind;
  if (typeof mk === "string" && VALID_COL_MOVEMENT_KINDS.has(mk)) return mk;
  if (mk === "credit-return") return "transfer";
  if (d.direction === "out") return "shipping";
  if (d.direction === "in") return "receiving";
  return null;
}

/* WHO THE DOCUMENT IS WITH — the columns, filled at last.

   The picker has always handed the draft a real contact (`contactId`, the
   contacts table's numeric legacy id; some surfaces hand a uuid instead).
   This mapper read `d.counterpartyId` / `d.counterpartyUuid` — two field
   names NO document writer in the app has ever set. The result was measured
   on dev: 1 of 369 live documents carries a counterparty id, while 88 of
   them carry one in the blob the picker wrote. The identity was there the
   whole time and never reached the column it belongs in, so every join,
   payment score and reconciliation that keys on the counterparty was blind.

   Read all three names, and route by shape: a uuid is the FK, a number is
   the legacy id. A numeric string is a legacy id too — that is how it comes
   back out of a JSON round-trip. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function counterpartyColumns(d: LegacyDocument): {
  counterparty_contact_id: string | null;
  counterparty_legacy_id: number | null;
} {
  const uuid = typeof d.counterpartyUuid === "string" && UUID_RE.test(d.counterpartyUuid)
    ? d.counterpartyUuid
    : null;
  const raw = d.counterpartyId ?? d.contactId;
  if (typeof raw === "string" && UUID_RE.test(raw)) {
    return { counterparty_contact_id: uuid ?? raw, counterparty_legacy_id: null };
  }
  const num =
    typeof raw === "number" && Number.isFinite(raw)
      ? raw
      : typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw))
        ? Number(raw)
        : null;
  return { counterparty_contact_id: uuid, counterparty_legacy_id: num };
}

function documentToRow(d: LegacyDocument): Record<string, unknown> {
  /* ONE answer to "is this on the books?", for every write path — commit
     stamps the moment, void clears it (see logic/documents/commitSignal). */
  const stamps = lifecycleStamps(d);
  return {
    /* Dual-book: only an EXPLICIT boolean maps through (a release pinning its
       document to the book it sampled for GL + custody events). Hydrated docs
       never carry isBlue (rowToDocument doesn't map it), so ordinary edits
       keep omitting the column; upsertDocument additionally strips it for
       existing rows so no caller can ever re-colour one. */
    ...(typeof d.isBlue === "boolean" ? { is_blue: d.isBlue } : {}),
    doc_no: d.docNo ?? d.id,
    legacy_doc_no: typeof d.id === "string" ? d.id : null,
    subtype: d.subtype,
    entity: typeof d.entity === "string" ? d.entity.toLowerCase() : d.entity,
    status: documentLifecycleColumn(d),
    ...counterpartyColumns(d),
    inquiry_id: d.inquiryUuid ?? null,
    /* The UI links a doc to its inquiry via `linkedDealId` (pipeline-br.md
       v1.1 §3). Persist it into the dedicated inquiry_legacy_id column so
       "all docs for this inquiry" is a real indexed query at the data
       layer, not a scan of the JSON blob. Falls back to the older
       inquiryId field for any legacy caller that set it directly. */
    inquiry_legacy_id:
      typeof d.inquiryId === "string"
        ? d.inquiryId
        : typeof d.linkedDealId === "string"
          ? d.linkedDealId
          : null,
    inquiry_ticket_id: d.inquiryTicketId ?? null,
    sister_doc_id: d.sisterDocUuid ?? null,
    body: d.body ?? {},
    /* Prefer a REAL total. A hydrated draft carries totalAmount:0 from an
       earlier mirror, and letting that 0 shadow a freshly-computed amountNum
       kept committed docs stuck at total_amount 0.00 forever (PI26-054,
       2026-07-01). A doc whose BOTH fields are 0 still persists 0 honestly. */
    total_amount: typeof d.totalAmount === "number" && d.totalAmount !== 0
      ? d.totalAmount
      : (typeof d.amountNum === "number" && d.amountNum !== 0
        ? d.amountNum
        : (typeof d.totalAmount === "number" ? d.totalAmount
          : (typeof d.amountNum === "number" ? d.amountNum : null))),
    total_currency: normaliseDocCurrency(d.totalCurrency ?? d.amountCurrency ?? d.currency),
    counterparty_has_signed_paper: Boolean(d.counterpartyHasSignedPaper),
    signed_paper_outcome: d.signedPaperOutcome ?? null,
    buy_back_clause: d.buyBackClause ?? null,
    arrival_status: d.arrivalStatus ?? null,
    shipment_status: d.shipmentStatus ?? null,
    movement_kind: colMovementKind(d),
    ship_from_entity: d.shipFromEntity ?? null,
    ship_to_entity: d.shipToEntity ?? null,
    ship_method: d.shipMethod ?? null,
    ship_tracking: d.shipTracking ?? null,
    ship_eta: d.shipEta ?? null,
    ship_delivered_at: d.shipDeliveredAt ?? null,
    committed_at: stamps.committedAt,
    closed_at: d.closedAt ?? null,
    cancelled_at: stamps.cancelledAt,
    /* A DRAFT being (re-)mirrored is live by definition — the store is the
       source of truth for live drafts. Clear deleted_at so an upsert onto a
       previously soft-deleted row (e.g. a card removed then re-adopted)
       resurrects it instead of writing data onto a tombstone. Non-drafts omit
       the key (undefined → not sent), preserving any deliberate soft-delete. */
    deleted_at: documentLifecycleColumn(d) === "draft" ? null : undefined,
    /* Preserve the original UI display status under data.uiStatus so the
       read-side can rehydrate the fine-grained business-state label. */
    data: stripUnverifiedLink({
      ...d,
      /* THE MOMENT A VOIDED DOCUMENT HAD ENTERED THE BOOKS. The column is
         cleared by the void (that is what takes it off the books), so the
         record of when it was ON them lives in the blob — a fact an audit
         asks for and voiding used to destroy. Nothing reads it as a commit
         signal; it is written once and never moved. */
      committedWasAt: stamps.committedWasAt ?? undefined,
      /* isBlue is a BIRTH-ONLY pin (release flow) and must not survive into
         the JSON blob: rowToDocument spreads data back, so a captured copy
         would ride every hydrated doc and outrank the canonical is_blue
         column in the cascade's precedence — a stale snapshot re-posting a
         retry's GL into the wrong book. The column is the only carrier. */
      isBlue: undefined,
      uiStatus: typeof d.status === "string" ? d.status : undefined,
    }),
  };
}

/* The consolidation link-sync stamps CONSOLIDATION_LINK_UNVERIFIED on a draft
   whose server-side link it could NOT read (network blip / auth not ready). That
   marker is a LOCAL "we don't know yet" flag whose only job is to block a solo
   commit on THIS device — it is not a link and must never reach the DB.

   THE BUG THIS FIXES (round-3 review): the draft store mirrors the whole blob
   up, so the marker used to be written into documents.data.consolidationId. The
   preserve trigger only protects an OMITTED key — a non-null value REPLACES the
   real link. So a tab that hydrated before an agent linked a draft could stamp
   the marker over a genuine shipment id; the next healthy pass then read the
   marker as "no link" and wrote an explicit null, deleting the link for good.
   Release would then fail to supersede that member, leaving it unlocked and
   solo-sendable — the same goods invoiced and out-taken twice.

   Omitting the key is exactly right: the trigger keeps whatever the server
   already holds, and a brand-new draft that genuinely has no link still writes
   none. Local state is untouched, so the commit block stays in force here. */
function stripUnverifiedLink(data: Record<string, unknown>): Record<string, unknown> {
  if (data.consolidationId !== CONSOLIDATION_LINK_UNVERIFIED) return data;
  const { consolidationId: _marker, ...rest } = data;
  return rest;
}

export async function fetchDocuments(): Promise<LegacyDocument[]> {
  /* Dual-book read scope: official → blue rows only; red → everything.
     Paged to drain past PostgREST's ~1000-row cap (silent truncation otherwise);
     secondary order by id for stable page boundaries.
     Healthy-pagination contract (2026-07-14, Ife): newest-first with a hard
     boot cap — the boot payload must not scale with the lifetime of the
     business. Rows past the cap stay server-side for future paged views. */
  const PAGE = 1000;
  const MAX_BOOT_DOCS = 2000;
  const official = readOfficialMode();
  const out: LegacyDocument[] = [];
  for (let from = 0; from < MAX_BOOT_DOCS; from += PAGE) {
    let q = supabase().from("documents").select("*").is("deleted_at", null);
    q = withBlueScope(q, official);
    const { data, error } = await q
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    for (const r of rows) out.push(rowToDocument(r as DocumentRow));
    if (rows.length < PAGE) break;
  }
  return out;
}

/* ── Boot-time shared read (documents) — the fetchContactsShared pattern ────
   At boot the documents table was pulled independently by DeskStore, the
   Movements board (OrdersTab) and the Documents section — the same ~600KB of
   full-record JSON three times over, plus once per realtime echo in each
   (2026-07-07 perf audit). This collapses concurrent/soon-after callers to ONE
   network read: in-flight coalescing + a 30s TTL, keyed by dual-book scope
   (official vs red read different row sets). Realtime handlers call
   invalidateDocumentsCache() before refetching; every WRITE in this repo also
   invalidates, so a read issued after a save can never be served the pre-save
   snapshot. Auth-user changes clear it (RLS scope differs per operator). */
const DOCS_SHARED_TTL_MS = 30_000;
type DocsCacheEntry = { at: number; rows: LegacyDocument[] };
const docsCache = new Map<string, DocsCacheEntry>();
const docsInflight = new Map<string, Promise<LegacyDocument[]>>();
let docsCacheGen = 0;

export function invalidateDocumentsCache(): void {
  docsCacheGen += 1;
  docsCache.clear();
  /* Forget in-flight reads too (contacts pattern): a caller arriving AFTER a
     write/auth-change must start a FRESH fetch, never join a pre-invalidation
     promise — joining one served the pre-save snapshot and the update was
     silently dropped until the next event (Codex review 2026-07-07). The old
     promise still resolves for its ORIGINAL awaiters, who asked before the
     write — that's consistent. */
  docsInflight.clear();
}

let docsAuthWatchBound = false;
let lastDocsUserId: string | null | undefined = undefined;
function bindDocsAuthInvalidation(): void {
  if (docsAuthWatchBound) return;
  docsAuthWatchBound = true;
  try {
    supabase().auth.onAuthStateChange(
      (_event: string, session: { user?: { id?: string } } | null) => {
        const uid = session?.user?.id ?? null;
        if (lastDocsUserId !== undefined && uid !== lastDocsUserId) {
          invalidateDocumentsCache();
        }
        lastDocsUserId = uid;
      },
    );
  } catch {
    /* No browser client (SSR / tests) — the cache is inert there anyway. */
  }
}

function docsCacheKey(): string {
  return readOfficialMode() ? "blue" : "all";
}

/* DEEP-clone hand-outs: documents carry nested mutable state (lineItems,
   data jsonb) that consumers edit in place — a shallow clone shared those
   nested objects, so one consumer's edit poisoned every later cached read
   (proven by the break-it test 2026-07-07). structuredClone of ~240 plain-
   JSON rows is a few ms — nothing next to the network read it replaces. */
const cloneDocs = (rows: LegacyDocument[]): LegacyDocument[] => structuredClone(rows);

export async function fetchDocumentsShared(): Promise<LegacyDocument[]> {
  bindDocsAuthInvalidation();
  const key = docsCacheKey();
  const cached = docsCache.get(key);
  if (cached && Date.now() - cached.at < DOCS_SHARED_TTL_MS) {
    return cloneDocs(cached.rows);
  }
  const inflight = docsInflight.get(key);
  if (inflight) return inflight.then(cloneDocs);
  const gen = docsCacheGen;
  const p = fetchDocuments()
    .then((rows) => {
      /* Only cache if no invalidation fired while we were in flight. */
      if (gen === docsCacheGen) docsCache.set(key, { at: Date.now(), rows });
      return rows;
    })
    .finally(() => {
      /* Only clear OUR own entry — a post-invalidation refetch may already
         have registered a newer promise under this key. */
      if (docsInflight.get(key) === p) docsInflight.delete(key);
    });
  docsInflight.set(key, p);
  return p.then(cloneDocs);
}

/** AI-origin movement drafts — the draft documents the MovementConsumer
 *  mirrored from `messages.ai_extract` (they carry `data.originMessageId`).
 *  Hydrating these on mount makes the consumer idempotent at the DB level:
 *  a draft created on one browser/device renders on every other, and the
 *  scan skips re-creating it (no per-browser duplicates). Draft lifecycle
 *  only — committed/closed movements leave the draft lane. */
let aiDraftsInflight: Promise<LegacyDocument[]> | null = null;
export async function fetchAiMovementDrafts(): Promise<LegacyDocument[]> {
  /* In-flight coalescing only (no TTL): at boot the movement watcher's hydrate
     AND its mount re-sync both ask for this ~500KB read within the same second
     — share one network round-trip. A later call after settle is always fresh. */
  if (aiDraftsInflight) return aiDraftsInflight;
  aiDraftsInflight = (async () => {
    let q = supabase()
      .from("documents")
      .select("*")
      .is("deleted_at", null)
      .eq("status", "draft")
      .not("data->>originMessageId", "is", null);
    q = withBlueScope(q, readOfficialMode());
    const { data, error } = await q.order("updated_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map((r: unknown) => rowToDocument(r as DocumentRow));
  })().finally(() => {
    aiDraftsInflight = null;
  });
  return aiDraftsInflight;
}

/** The draft store's working set, straight from the DB (no localStorage).
 *  Every draft + recently-committed document (the same span localStorage used
 *  to cache), so the store hydrates from the DB on mount instead of a local
 *  blob: business documents never sit in localStorage, and a draft is never
 *  stale behind a per-browser cache. Committed docs older than 30 days are
 *  dropped to bound the read (older ones load on demand from fetchDocuments). */
export async function fetchWorkingSetDocuments(): Promise<LegacyDocument[]> {
  /* The 30-day committed cutoff is applied IN THE QUERY (drafts always kept)
     — it used to come down in full and be dropped client-side, paying the
     transfer for rows the store immediately discarded. */
  const cutoffIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  let q = supabase()
    .from("documents")
    .select("*")
    .is("deleted_at", null)
    .or(`status.eq.draft,and(status.eq.committed,updated_at.gte.${cutoffIso})`);
  q = withBlueScope(q, readOfficialMode());
  const { data, error } = await q.order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToDocument(r as DocumentRow));
}

/* legacy-draft-number → server-assigned canonical number, for the
   lifetime of the tab. Stops a re-mirror of the same committed doc
   (the diff-effect fires on every state change) from minting a fresh
   number on each pass. Survives reload via the DB read-back below. */
const serverDocNoCache = new Map<string, string>();

/* Every non-draft status. MUST stay in lockstep with the partial unique index
   `documents_issued_docno_uq` (20260702112500 — `where status <> 'draft'`): the
   index requires a unique (entity, doc_no) for EVERY non-draft row, so every
   non-draft status must be renumbered off the server sequence here. 'cancelled'
   was missing, so a cancelled doc kept its provisional (possibly colliding)
   client number, entered the index, and a second such write failed with 23505.
   Draft is the only status free to reuse a provisional number. */
const ISSUED_STATUSES = ["committed", "closed", "cancelled", "reversed", "written-off"];

export async function upsertDocument(d: LegacyDocument): Promise<void> {
  const row = documentToRow(d);
  const entity = String(row.entity ?? "");
  const legacy = typeof row.legacy_doc_no === "string" ? row.legacy_doc_no : null;
  const status = String(row.status ?? "draft");

  /* Server-authoritative numbering. A *draft* keeps its provisional
     client number (drafts are not issued artifacts and may collide
     harmlessly). The first time a doc reaches an issued state we mint
     ONE canonical number from the per-entity server sequence and pin
     it for good. Idempotent across re-mirrors AND reloads. */
  if (legacy && ISSUED_STATUSES.includes(status)) {
    const cacheKey = `${entity}::${legacy}`;
    let serverNo =
      serverDocNoCache.get(cacheKey) ??
      (typeof d?.serverDocNo === "string" ? d.serverDocNo : undefined) ??
      (typeof d?.data?.serverDocNo === "string" ? d.data.serverDocNo : undefined);

    if (!serverNo) {
      /* Already persisted with a server number on a previous session? */
      try {
        const { data: existing } = await supabase()
          .from("documents")
          .select("doc_no, data")
          .eq("entity", entity)
          .eq("legacy_doc_no", legacy)
          .maybeSingle();
        const existingData = (existing?.data ?? {}) as Record<string, unknown>;
        if (typeof existingData.serverDocNo === "string") {
          serverNo = existingData.serverDocNo;
        } else if (
          existing?.doc_no &&
          existing.doc_no !== legacy &&
          existingData.docNoProvisional !== true
        ) {
          serverNo = existing.doc_no as string;
        }
      } catch {
        /* read-back failed — fall through to mint */
      }
    }

    if (!serverNo) {
      try {
        serverNo = await generateDocNo(String(d.subtype), entity);
      } catch {
        /* offline / RPC unavailable — keep the provisional client
           number, flag it so the list can show it honestly. */
      }
    }

    const data = row.data as Record<string, unknown>;
    if (serverNo) {
      serverDocNoCache.set(cacheKey, serverNo);
      row.doc_no = serverNo;
      data.serverDocNo = serverNo;
      data.docNoProvisional = false;
    } else {
      data.docNoProvisional = true;
    }
  }

  const sb = supabase();
  /* Dual-book colour set at birth, preserved on edit. Composite key
     entity+legacy_doc_no; a null legacy_doc_no always inserts → treated new. */
  let exists = false;
  if (row.legacy_doc_no) {
    const { data: existingDoc, error: probeError } = await sb
      .from("documents")
      .select("id")
      .eq("entity", row.entity)
      .eq("legacy_doc_no", row.legacy_doc_no)
      .maybeSingle();
    /* A failed probe must NOT be read as "new" — the same rule stoneEventsRepo
       applies to its twin probe. Swallowing the error left `exists` false, so
       the `delete row.is_blue` below was skipped and stampOnCreate wrote the
       LIVE mode onto a row that already had a book: one transient read failure
       while working in blue could re-colour a RED (off-books) document onto the
       official books through the merge-duplicates upsert. Fail loudly instead;
       the caller retries. */
    if (probeError) throw probeError;
    exists = !!existingDoc;
  }
  /* Structural no-recolour guard: whatever a caller put on the object, an
     EXISTING row's colour is never in the payload — the colour is a birth
     property (the client-side twin of stone_events' freeze-book trigger).
     On create, an explicit d.isBlue (mapped by documentToRow — e.g. a
     release pinning its whole chain to one sampled book) wins inside
     stampMode; otherwise the live mode stamps as before. */
  if (exists) delete row.is_blue;
  const { error } = await sb
    .from("documents")
    .upsert(stampOnCreate(row, exists, readOfficialMode()), { onConflict: "entity,legacy_doc_no" });
  if (error) throw error;
  /* A read issued after this save must never see the pre-save snapshot. */
  invalidateDocumentsCache();
}

/** Targeted status + data patch for a doc that already exists in the DB.
 *  Finds by doc_no OR legacy_doc_no so it works regardless of whether
 *  the row was committed with a server-minted number or a provisional one.
 *  Returns true if a matching row was found and updated, false if the doc
 *  is not in the DB yet (caller should fall back to upsertDocument).
 *
 *  Use this for void / status-advance flows where fire-and-forget is not
 *  acceptable and you need to be sure Supabase has the new status before
 *  proceeding (so a page reload shows the correct state). */
export async function patchDocumentStatus(
  docNo: string,
  doc: LegacyDocument,
): Promise<boolean> {
  const row = documentToRow(doc);
  /* Scope by entity — doc numbers repeat across BR/OJ/GD, and this UPDATE has no
     limit, so without it a multi-entity user could flip the status of EVERY
     entity's identically-numbered doc at once. documentToRow lowercases entity. */
  let q = supabase()
    .from("documents")
    .update({
      status: row.status as string,
      data: row.data,
      /* THE VOID PATH RUNS THROUGH HERE, and a status flip that left the
         committed stamp behind would leave a voided document reading as
         committed to every downstream join — the Bought/Sold chip included.
         documentToRow derives both stamps from the same rule the mirror
         uses, so the two paths cannot disagree. */
      committed_at: row.committed_at ?? null,
      cancelled_at: row.cancelled_at ?? null,
    })
    .or(`doc_no.eq.${docNo},legacy_doc_no.eq.${docNo}`);
  if (row.entity) q = q.eq("entity", row.entity as string);
  const { error, data } = await q.select("id");
  if (error) throw error;
  const updated = Array.isArray(data) && data.length > 0;
  if (updated) invalidateDocumentsCache();
  return updated;
}

/** What KIND of document is this number, and is it still standing?
 *
 *  A two-column read of one row, by doc_no OR legacy_doc_no, scoped to the
 *  entity (numbers repeat across BR / OJ / GD). Deliberately NOT filtered by
 *  status: the caller — the void engine, resolving the sale a credit note
 *  reverses — specifically needs to see a parent that has itself been voided,
 *  and every list read in this file hides those (the working set keeps drafts
 *  plus 30 days of committed rows, so an older or reversed parent is invisible
 *  to it). Returns null when no such row exists.
 *
 *  Soft-deleted rows stay excluded: a deleted document is not a parent
 *  anything can be stood back out under. */
export async function fetchDocumentKindByNumber(
  docNo: string,
  entity?: string,
): Promise<{ subtype: string; status: string } | null> {
  const wanted = docNo.trim();
  if (!wanted) return null;
  /* LEGACY NUMBER FIRST, then the canonical one — the same order, for the same
     reason, as lookupDocumentUuid. A caller always asks by the client number it
     holds, which lives in legacy_doc_no after a server re-mint; within one
     entity that number can equal a DIFFERENT row's doc_no, so an unordered
     `or(...)` with a limit could return the namesake and hand back ITS subtype
     and reversed status. */
  const findBy = async (
    column: "legacy_doc_no" | "doc_no",
  ): Promise<{ subtype?: unknown; status?: unknown } | null> => {
    let q = supabase()
      .from("documents")
      .select("subtype, status")
      .is("deleted_at", null)
      .eq(column, wanted);
    if (entity) q = q.eq("entity", String(entity).toLowerCase());
    /* Errors THROW rather than resolve null: to the void engine a failed read
       and a genuine absence are different answers — one leaves the parent's
       liveness unknown, the other is a clean miss it may fall back from. */
    const { data, error } = await q.limit(1);
    if (error) throw error;
    return ((data ?? [])[0] as { subtype?: unknown; status?: unknown } | undefined) ?? null;
  };
  const row = (await findBy("legacy_doc_no")) ?? (await findBy("doc_no"));
  if (!row) return null;
  return {
    subtype: String(row.subtype ?? ""),
    status: String(row.status ?? ""),
  };
}

/** Merge a partial patch into a doc's `data` jsonb blob WITHOUT touching the
 *  `status` column or any other field — a read-merge-write of `data` only.
 *  Finds by doc_no OR legacy_doc_no. Returns true if a row was found+updated,
 *  false if the doc isn't in the DB yet.
 *
 *  Use this (not patchDocumentStatus) when the in-hand doc object may be a
 *  STALE snapshot (e.g. the pre-commit draft the cascade fires with) — writing
 *  its whole row back would clobber the committed status. The books-out-of-sync
 *  flag goes through here for exactly that reason. */
export async function patchDocumentData(
  docNo: string,
  patch: Record<string, unknown>,
  entity?: string,
): Promise<boolean> {
  const sb = supabase();
  /* LOST-UPDATE GUARD — the third instance of the pattern in this file, same
     shape as claimDraftsForConsolidation and the unlink below. This is a
     read-merge-write of the WHOLE data blob (PostgREST can't patch one jsonb
     key), so an operator edit landing between our SELECT and our UPDATE used to
     be silently overwritten by the copy we read — the filter was the row id
     alone, which always matches. The write is now pinned to the row VERSION we
     read (trg_documents_touch bumps updated_at on every update), so a
     concurrent edit makes this write MISS instead of clobbering, and we simply
     go round again: re-read the FRESH blob, merge the patch onto THAT. Merging
     onto current truth is exactly what the caller asked for, so a retry is
     correct, not a fudge.
     Persistent contention THROWS rather than returning false, because false is
     documented to mean "not in the DB — fall back to upsertDocument", and that
     fallback writes the caller's whole STALE row: the very clobber this guard
     exists to stop. The callers (booksSync) already treat this as best-effort
     and swallow the throw. */
  const ATTEMPTS = 3;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    /* Doc numbers are unique only PER entity — BR/OJ/GD each mint their own
       "SI26-300". Without an entity filter a multi-entity user (Ben) could resolve
       ANOTHER company's identically-numbered doc and write the books-out-of-sync
       flag onto the wrong entity's books. Scope by entity (like lookupDocumentUuid)
       and add a deterministic tie-break so the match is stable. */
    let q = sb
      .from("documents")
      .select("id, data, updated_at")
      .or(`doc_no.eq.${docNo},legacy_doc_no.eq.${docNo}`);
    if (entity) q = q.eq("entity", entity.toLowerCase());
    const { data: rows, error: selErr } = await q.order("id", { ascending: true }).limit(1);
    if (selErr) throw selErr;
    const row = (rows ?? [])[0] as
      | { id: string; data: Record<string, unknown> | null; updated_at?: string | null }
      | undefined;
    if (!row) return false;
    const merged = { ...(row.data ?? {}), ...patch };
    let write = sb
      .from("documents")
      .update({ data: merged, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    write = row.updated_at ? write.eq("updated_at", row.updated_at) : write.is("updated_at", null);
    /* .select("id") — rows-affected is the only proof the merge landed; a
       version-pinned UPDATE that matched nothing resolves without error. */
    const { data: updated, error } = await write.select("id");
    if (error) throw error;
    if ((updated ?? []).length > 0) {
      invalidateDocumentsCache();
      return true;
    }
    /* Zero rows = the doc moved under us. Loop and merge onto the new version. */
  }
  throw new Error(
    `[documentsRepo] patchDocumentData: ${docNo} kept changing under the patch (${ATTEMPTS} attempts) — nothing was written`,
  );
}

export async function softDeleteDocument(legacyDocNo: string, entity?: string): Promise<boolean> {
  /* Doc numbers REPEAT across BR/OJ/GD, so a legacy_doc_no-only filter can
     tombstone an unrelated draft in another entity. Callers that know the
     entity (e.g. releasing a consolidation's members) MUST pass it so the
     delete is scoped to the right company. Returns whether a row was actually
     tombstoned — a zero-row update (RLS-blocked or already gone) resolves
     WITHOUT error, so callers that must confirm cleanup check the boolean. */
  let q = supabase()
    .from("documents")
    .update({ deleted_at: new Date().toISOString() })
    .eq("legacy_doc_no", legacyDocNo);
  if (entity) q = q.eq("entity", entity);
  const { data, error } = await q.select("id");
  if (error) throw error;
  invalidateDocumentsCache();
  return (data ?? []).length > 0;
}

/** What the server currently says about specific documents — status and
    tombstone only, nothing else.
 *
 *  Used by the draft mirror's crash-recovery replay to answer one question
 *  before it re-sends an unconfirmed local blob: has the server already moved
 *  past this document? Replaying a draft over a row that has since been
 *  committed reverts it — seen live 2026-07-02, where a committed invoice
 *  re-hydrated as an editable draft on every device. Replaying over a
 *  tombstoned row resurrects it, because `upsertDocument` clears `deleted_at`.
 *
 *  THROWS on error, deliberately. The caller treats a failure as "no answer"
 *  and replays nothing, rather than reading a blinded read as "no such row". */
export async function fetchDocumentHeads(
  docs: Array<{ legacyDocNo: string; entity: string }>,
): Promise<Array<{ legacyDocNo: string; entity: string; status: string; deletedAt: string | null }>> {
  if (docs.length === 0) return [];
  const wanted = new Set(docs.map((d) => `${d.entity}::${d.legacyDocNo}`));
  const numbers = [...new Set(docs.map((d) => d.legacyDocNo))];
  /* CHUNKED, and deliberately small. PostgREST applies a max-rows cap and
     TRUNCATES silently — no error — so one wide `in(...)` could return only the
     first slice and every omitted document would classify as "absent", which is
     the one answer permitted to replay. A doc number can repeat across BR / OJ /
     GD, so each number can bring back several rows; 200 numbers per request
     stays far under any sane cap. */
  const CHUNK = 200;
  const out: Array<{
    legacyDocNo: string;
    entity: string;
    status: string;
    deletedAt: string | null;
  }> = [];
  for (let i = 0; i < numbers.length; i += CHUNK) {
    const slice = numbers.slice(i, i + CHUNK);
    const { data, error } = await supabase()
      .from("documents")
      .select("entity, legacy_doc_no, status, deleted_at")
      .in("legacy_doc_no", slice);
    /* Throwing aborts the WHOLE read. A partial answer is worse than none here:
       the caller would read the missing half as "no such row". */
    if (error) throw error;
    const rows = (data ?? []) as Array<{
      entity: string | null;
      legacy_doc_no: string | null;
      status: string | null;
      deleted_at: string | null;
    }>;
    for (const r of rows) {
      if (!r.legacy_doc_no) continue;
      if (!wanted.has(`${r.entity ?? ""}::${r.legacy_doc_no}`)) continue;
      out.push({
        legacyDocNo: String(r.legacy_doc_no),
        entity: String(r.entity ?? ""),
        status: String(r.status ?? ""),
        deletedAt: r.deleted_at ?? null,
      });
    }
  }
  return out;
}

/** Conditionally CLAIM draft docs for a consolidation — the concurrency guard
    for the manual combine. For each doc, stamps data.consolidationId ONLY if it
    is still unset (conditional on `data->>consolidationId=is.null`, scoped by
    entity so a repeated doc number in another company is never touched) and only
    if the row is still the VERSION we read. A zero-row update = CONTENDED, which
    now covers both losing races: another combine claimed the draft first, OR
    someone edited it mid-claim (see the lost-update guard below). Either way the
    doc is left alone rather than stolen or clobbered, and a retry is the right
    operator action — the second read picks up whatever landed. Caller creates
    the shipment's lines only for the claimed docs, so two operators combining
    the same drafts can never both own the same goods. */
export async function claimDraftsForConsolidation(
  docs: Array<{ legacyDocNo: string; entity: string }>,
  shipmentId: string,
): Promise<{ claimed: string[]; contended: string[]; missingHeader?: boolean }> {
  const sb = supabase();
  /* ATOMIC PATH FIRST (migration 20260801100000): the RPC LOCKS the shipment
     header before it stamps anything, which makes the claim atomic with
     `delete_fulfillment_if_empty` — the sweep could otherwise remove the header
     as "provably empty" between this claim's read and its write, leaving the
     draft stamped with a consolidationId pointing at nothing: commit-locked for
     ever and invisible on the board (Codex P1). It also writes ONLY the one
     jsonb key, so the whole-blob lost-update the loop below fights cannot
     happen at all. The loop stays as the pre-migration fallback. */
  const { data: rpcData, error: rpcErr } = await sb.rpc("claim_drafts_for_consolidation", {
    p_shipment: shipmentId,
    p_docs: docs.map((d) => ({ legacyDocNo: d.legacyDocNo, entity: d.entity })),
  });
  if (!rpcErr) {
    const out = (rpcData ?? {}) as { claimed?: unknown; contended?: unknown; missingHeader?: unknown };
    invalidateDocumentsCache();
    return {
      claimed: (Array.isArray(out.claimed) ? out.claimed : []).map(String),
      contended: (Array.isArray(out.contended) ? out.contended : []).map(String),
      /* missingHeader also comes back as every doc contended, so a caller that
         ignores this flag still behaves correctly. It is surfaced because the
         two cases need DIFFERENT words: "someone else combined these" sends the
         operator hunting for the other consolidation, when in truth the target
         shipment is gone or released and a reload is the actual fix. */
      missingHeader: out.missingHeader === true,
    };
  }
  const rpcCode = (rpcErr as { code?: string }).code;
  if (rpcCode !== "42883" && rpcCode !== "PGRST202") throw rpcErr;
  const claimed: string[] = [];
  const contended: string[] = [];
  for (const d of docs) {
    const { data: rows, error: selErr } = await sb
      .from("documents")
      .select("id, data, updated_at")
      .eq("legacy_doc_no", d.legacyDocNo)
      .eq("entity", d.entity)
      .eq("status", "draft")
      .is("deleted_at", null)
      .limit(1);
    /* A failed READ is not contention. Swallowing this error made a DB/RLS
       failure return an empty `rows`, which the no-row branch below reports as
       "already gathering elsewhere" — telling the operator someone else owns
       the draft when in truth nothing was checked. Throw so the caller shows
       the real failure and combines nothing. */
    if (selErr) throw selErr;
    const row = (rows ?? [])[0] as
      | { id: string; data?: Record<string, unknown>; updated_at?: string | null }
      | undefined;
    if (!row) { contended.push(d.legacyDocNo); continue; }
    const blob = (row.data ?? {}) as Record<string, unknown>;
    if (blob.consolidationId) { contended.push(d.legacyDocNo); continue; }
    /* Conditional write: only claim the doc if consolidationId is STILL null.
       LOST-UPDATE GUARD: PostgREST can't patch a single jsonb key, so this
       writes the WHOLE data blob back from the copy read a moment ago. An
       operator edit landing in that gap (new lines, a re-price, a corrected
       counterparty) would be silently overwritten by our stale copy — the
       consolidationId guard alone still matches, because their edit doesn't
       set the link. So the write is ALSO pinned to the row VERSION we read:
       trg_documents_touch bumps updated_at on every update, so a concurrent
       edit moves it and our filter matches zero rows. Mirrors the server-side
       claim in combineAgentRepo.server.ts — keep the two in step. */
    let claim = sb
      .from("documents")
      .update({ data: { ...blob, consolidationId: shipmentId }, updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "draft")
      .is("deleted_at", null)
      .is("data->>consolidationId", null);
    claim = row.updated_at ? claim.eq("updated_at", row.updated_at) : claim.is("updated_at", null);
    const { data: updated, error } = await claim.select("id");
    if (error) throw error;
    if ((updated ?? []).length > 0) claimed.push(d.legacyDocNo);
    /* Lost the race — either someone else claimed it or someone edited it
       between our read and our write. Contended either way: no goods are
       created for it, nothing of theirs is overwritten, retry re-reads. */
    else contended.push(d.legacyDocNo);
  }
  invalidateDocumentsCache();
  return { claimed, contended };
}

/** Why an unlink did NOT free a draft. `not-found` — no live draft row matched
    (committed, tombstoned, or another entity's same-numbered doc). `repointed`
    — the link no longer points at THIS shipment (moved to a live sibling, or
    already clear). `version-conflict` — the guarded UPDATE matched zero rows
    because the row changed under us; the link is untouched and still live.
    `error` — the read or the write failed. */
export type UnlinkSkipReason = "not-found" | "repointed" | "version-conflict" | "error";

/** Per-document outcome of a durable unlink. `cleared: true` ONLY when the
    guarded UPDATE actually changed that row — nothing else counts as freed.
    This shape exists because resolving IDENTICALLY for a real release and a
    silent skip is a double-sale path: the caller reported the draft "freed",
    dropped its local commit-lock and told the operator it could be sent on its
    own, while the database still tied it to a LIVE shipment — the same stones
    out twice and the client invoiced twice. Anything with cleared:false is
    still linked in the DB and MUST keep showing as locked. */
export type UnlinkDocResult = { docNo: string; cleared: boolean; reason?: UnlinkSkipReason };

/** Release draft docs FROM a consolidation — the exact inverse of the claim
    above, and the only safe way to undo one. Per doc it re-reads the CURRENT
    blob and clears consolidationId ONLY where it still points at THIS shipment;
    anything else is skipped, never stolen. That guard is the whole point: a
    draft freed from one consolidation can be re-linked to another (the AI
    combiner does exactly that, and pushes no UI undo), so an unconditional
    clear fired by a now-stale undo would cut the draft loose while its lines
    still sit in the LIVE shipment — the same stones sendable twice and the
    client invoiced twice.

    Keyed by legacy doc number + entity because the board's undo holds doc
    numbers, not uuids (combineAgentRepo's unlinkDocsFromShipment is the
    by-uuid twin). Doc numbers REPEAT across BR/OJ/GD, so the entity filter is
    load-bearing — without it an undo in one company could unlink another
    company's identically-numbered draft. The write repeats the guard as a
    conditional filter so a re-point landing between our read and our write
    loses the race instead of being overwritten. EXPLICIT null, never an
    omitted key: the preserve trigger keeps an absent link and drops it only on
    a deliberate null. Reports PER DOCUMENT (see UnlinkDocResult) and never
    throws for one doc, so a partial undo still tells the caller exactly which
    drafts came back and which stayed locked. */
export async function unlinkDocsFromShipmentByDocNo(
  docs: Array<{ legacyDocNo: string; entity: string }>,
  shipmentId: string,
): Promise<Array<{ docNo: string; cleared: boolean; reason?: "not-found" | "repointed" | "version-conflict" | "error" }>> {
  const sb = supabase();
  const results: UnlinkDocResult[] = [];
  for (const d of docs) {
    try {
      const { data: rows, error: selErr } = await sb
        .from("documents")
        .select("id, data, updated_at")
        .eq("legacy_doc_no", d.legacyDocNo)
        .eq("entity", d.entity)
        .eq("status", "draft")
        .is("deleted_at", null)
        .limit(1);
      if (selErr) throw selErr;
      const row = (rows ?? [])[0] as
        | { id: string; data?: Record<string, unknown>; updated_at?: string | null }
        | undefined;
      /* Committed, tombstoned, gone — or simply another company's doc of the
         same number. Nothing was released, so this is NOT a success. */
      if (!row) {
        results.push({ docNo: d.legacyDocNo, cleared: false, reason: "not-found" });
        continue;
      }
      const blob = (row.data ?? {}) as Record<string, unknown>;
      /* Re-pointed at a DIFFERENT live shipment (the AI combiner does exactly
         that and pushes no UI undo) — or already clear. Skipped either way, and
         reported cleared:false: the caller may only unlock a draft it watched
         THIS call release. Calling an already-clear draft "still locked" is the
         safe direction — a stale lock costs a reload, a false "freed" sends the
         same stones twice. */
      if (blob.consolidationId !== shipmentId) {
        results.push({ docNo: d.legacyDocNo, cleared: false, reason: "repointed" });
        continue;
      }
      /* LOST-UPDATE GUARD — the same one claimDraftsForConsolidation uses above,
         for the same reason: PostgREST can't patch a single jsonb key, so this
         writes the WHOLE data blob back from the copy read a moment ago. An
         operator edit landing in that gap (new lines, a re-price, a corrected
         counterparty) would be silently overwritten by our stale copy — the
         consolidationId filter alone still matches, because their edit doesn't
         touch the link. So the write is ALSO pinned to the row VERSION we read:
         trg_documents_touch bumps updated_at on every update, so a concurrent
         edit moves it and our filter matches ZERO rows. Missing beats
         clobbering — the draft stays locked (never double-sellable) and a retry
         re-reads whatever landed. Every other guard stays exactly as it was:
         entity scope + draft + alive on the read, the link filter repeated on
         the write, and the EXPLICIT null the preserve trigger needs. */
      let clear = sb
        .from("documents")
        .update({ data: { ...blob, consolidationId: null }, updated_at: new Date().toISOString() })
        .eq("id", row.id)
        .eq("status", "draft")
        .is("deleted_at", null)
        .eq("data->>consolidationId", shipmentId);
      clear = row.updated_at ? clear.eq("updated_at", row.updated_at) : clear.is("updated_at", null);
      /* .select("id") is what makes the answer honest: rows-affected ≥ 1 is the
         ONLY proof the link is gone. A guarded UPDATE that matched nothing
         resolves without error too, and resolving is not releasing. */
      const { data: updated, error } = await clear.select("id");
      if (error) throw error;
      results.push(
        (updated ?? []).length > 0
          ? { docNo: d.legacyDocNo, cleared: true }
          : { docNo: d.legacyDocNo, cleared: false, reason: "version-conflict" },
      );
    } catch (e) {
      /* One bad doc must not abort the sweep: a partial result is exactly what
         lets the caller name the drafts that stayed locked. Throwing here hid
         both the releases that DID land and the ones that didn't. */
      console.warn("[documentsRepo] unlink failed for", d.legacyDocNo, e);
      results.push({ docNo: d.legacyDocNo, cleared: false, reason: "error" });
    }
  }
  invalidateDocumentsCache();
  return results;
}

export async function generateDocNo(subtype: string, entity: string): Promise<string> {
  const { data, error } = await supabase().rpc("generate_doc_no", {
    p_subtype: subtype,
    p_entity: entity,
  });
  if (error) throw error;
  return data as string;
}

/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   the catch-up on self-hosted Realtime drops instead of dying until a reload.
   subscribeTable assigns a unique per-subscription channel name, so React
   StrictMode's mount→unmount→mount in dev (and any double-mount) can't call
   `.on(...)` on an already-subscribed fixed-name channel — Supabase throws
   "cannot add postgres_changes callbacks ... after subscribe()". */
export function subscribeToDocuments(onChange: () => void): () => void {
  const unsubTable = subscribeTable("documents", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
