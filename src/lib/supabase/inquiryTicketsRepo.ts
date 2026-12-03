/* Inquiry Tickets + Candidates repository — the table-backed spine.
   Brief: src/docs/briefs/trade-spine.md (Tickets + Candidates promoted from
   inquiries.data.items[] jsonb to real tables, 2026-07-18).

   READ MODEL — one paged pull of all live ticket + candidate rows, joined
   client-side to the inquiry set the store already fetched (children of
   inquiries the caller can't see are RLS-hidden server-side anyway). An
   inquiry is TABLE-MODE once inquiries.tickets_promoted_at is set — its
   items come from rows, including an intentional zero-ticket state. A
   never-promoted inquiry keeps rendering its embedded data.items[]
   (dual-read fallback; worker drafts + repair-at-create still write jsonb
   until their first table write promotes them server-side).

   WRITE MODEL — every mutation goes through the SECURITY DEFINER RPCs
   (ticket_upsert / ticket_delete / candidate_upsert / candidate_transition /
   candidate_delete). Direct table DML is revoked. Writes are addressed by
   the UI's legacy string ids (LI-… / CD-… / the inquiry's T-…/D-… id) — the
   server resolves uuids internally, so the client never maps ids. Writes to
   the same inquiry are serialized through a per-inquiry promise chain (two
   rapid edits can't land out of order), and a write that arrives before the
   inquiry's own create-upsert has landed retries on "not found" (the same
   posture softDeleteInquiry takes).

   Cross-tab sync: every RPC write touches the parent inquiries row
   server-side (owners/count recompute + updated_at bump), which fires the
   EXISTING inquiries realtime subscription — no extra channels here. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { fetchAllRows as drainPaged, PAGE_SIZE } from "@/lib/supabase/paged";
import type { Ticket, Candidate } from "@/data/inquiry-items";

/* ── Row shapes (what PostgREST returns) ── */

type TicketRow = {
  id: string;
  inquiry_id: string;
  kind: string;
  lot_type: string | null;
  stone_type: string | null;
  sort_order: number;
  legacy_item_id: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

type CandidateRow = {
  id: string;
  ticket_id: string;
  inquiry_id: string;
  stone_registry_id: string | null;
  supplier_contact_id: string | null;
  supplier_conversation_id: string | null;
  source: string;
  source_ref: string | null;
  status: string;
  sort_order: number;
  price: number | null;
  price_per_carat: number | null;
  rap_pct: number | null;
  currency: string | null;
  created_by: string;
  agent_id: string | null;
  legacy_candidate_id: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

/** Per-inquiry table state, keyed by the inquiry's LEGACY id (the id the
    store/UI carries). `promotedAt` null ⇒ never materialized ⇒ dual-read
    keeps the embedded jsonb items. */
export type InquiryTicketsOverlay = {
  rowUuid: string;
  promotedAt: string | null;
  items: Ticket[];
};

export type TicketsOverlayMap = Map<string, InquiryTicketsOverlay>;

/* ── Row → UI rehydration ──
   `data` is the round-trip-complete original object; lifted columns overlay
   on top where they are authoritative (status moves only through the
   transition RPC, which keeps data.status in lockstep — the column still
   wins defensively). UI identity: the legacy id when the row was born from
   the embedded copy / an operator write; the row uuid for agent-born rows. */

function rowToCandidate(row: CandidateRow): Candidate {
  const base = (row.data ?? {}) as Partial<Candidate>;
  return {
    ...(base as Candidate),
    id: row.legacy_candidate_id ?? row.id,
    source: row.source as Candidate["source"],
    status: row.status as Candidate["status"],
    sourceRef: row.source_ref ?? base.sourceRef,
    /* `?? undefined` keeps 0 intact (only null falls through) and normalises
       SQL null → undefined so the UI's `!== undefined` checks behave. */
    price: row.price ?? base.price ?? undefined,
    pricePerCarat: row.price_per_carat ?? base.pricePerCarat ?? undefined,
    rapPct: row.rap_pct ?? base.rapPct ?? undefined,
    currency: (row.currency ?? base.currency ?? undefined) as Candidate["currency"],
    createdAt: (base.createdAt as string | undefined) ?? row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToTicket(row: TicketRow, candidates: Candidate[]): Ticket {
  const base = (row.data ?? {}) as Partial<Ticket>;
  return {
    ...(base as Ticket),
    id: row.legacy_item_id ?? row.id,
    kind: (row.kind as Ticket["kind"]) ?? base.kind,
    candidates,
    createdAt: (base.createdAt as string | undefined) ?? row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ── Fetch — all live child rows, via the shared paged drain (paged.ts:
      cross-page dedupe, loud null-key, runaway backstop — the four guards
      every hand-rolled loop here used to miss) ── */

function fetchTableRows<T extends { id: string }>(table: string, orderCol: string): Promise<T[]> {
  return drainPaged<T>(
    (from, to) =>
      supabase()
        .from(table)
        .select("*")
        .order(orderCol, { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    { label: `inquiryTickets:${table}`, pageSize: PAGE_SIZE },
  );
}

/** Slim parent map: inquiry uuid → { legacyId, promotedAt }. PROMOTED rows
    only — the overlay never uses a never-promoted entry (dual-read keeps the
    embedded items), so the scan stays proportional to the promoted set
    instead of the whole book including archived history. */
async function fetchInquiryMarkers(): Promise<
  Map<string, { legacyId: string; promotedAt: string | null }>
> {
  type MarkerRow = { id: string; legacy_id: string; tickets_promoted_at: string | null };
  const rows = await drainPaged<MarkerRow>(
    (from, to) =>
      supabase()
        .from("inquiries")
        .select("id, legacy_id, tickets_promoted_at")
        .is("deleted_at", null)
        .not("tickets_promoted_at", "is", null)
        .order("id", { ascending: true })
        .range(from, to),
    { label: "inquiryTickets:markers", pageSize: PAGE_SIZE },
  );
  const map = new Map<string, { legacyId: string; promotedAt: string | null }>();
  for (const r of rows) {
    map.set(r.id, { legacyId: r.legacy_id, promotedAt: r.tickets_promoted_at });
  }
  return map;
}

/* Overlay share-cache — the read this rides with (fetchInquiriesShared) is
   TTL'd + in-flight-joined; without the same here every 1.8s realtime burst
   pulled three fresh full-table reads. Writes invalidate on settle so a
   post-write refetch can't serve the pre-write snapshot. */
const OVERLAY_TTL_MS = 10_000;
let overlayCache: { at: number; map: TicketsOverlayMap } | null = null;
let overlayInflight: Promise<TicketsOverlayMap> | null = null;
let overlayGen = 0;

export function invalidateTicketsOverlay(): void {
  overlayGen += 1;
  overlayCache = null;
  overlayInflight = null;
}

export async function fetchTicketsOverlay(): Promise<TicketsOverlayMap> {
  if (overlayCache && Date.now() - overlayCache.at < OVERLAY_TTL_MS) {
    return overlayCache.map;
  }
  if (overlayInflight) return overlayInflight;
  const gen = overlayGen;
  const run = fetchTicketsOverlayUncached()
    .then((map) => {
      if (gen === overlayGen) overlayCache = { at: Date.now(), map };
      return map;
    })
    .finally(() => {
      if (overlayInflight === run) overlayInflight = null;
    });
  overlayInflight = run;
  return run;
}

/** Pull the full table-backed picture: every promoted inquiry's tickets (with
    their candidates attached), keyed by the inquiry's legacy id. */
async function fetchTicketsOverlayUncached(): Promise<TicketsOverlayMap> {
  const [markers, ticketRows, candidateRows] = await Promise.all([
    fetchInquiryMarkers(),
    fetchTableRows<TicketRow>("inquiry_tickets", "sort_order"),
    fetchTableRows<CandidateRow>("inquiry_candidates", "sort_order"),
  ]);

  const candsByTicket = new Map<string, Candidate[]>();
  for (const c of candidateRows) {
    const list = candsByTicket.get(c.ticket_id) ?? [];
    list.push(rowToCandidate(c));
    candsByTicket.set(c.ticket_id, list);
  }

  const overlay: TicketsOverlayMap = new Map();
  for (const [uuid, m] of markers) {
    overlay.set(m.legacyId, { rowUuid: uuid, promotedAt: m.promotedAt, items: [] });
  }
  for (const t of ticketRows) {
    const marker = markers.get(t.inquiry_id);
    if (!marker) continue; // deleted / RLS-hidden parent
    const entry = overlay.get(marker.legacyId);
    if (!entry) continue;
    entry.items.push(rowToTicket(t, candsByTicket.get(t.id) ?? []));
  }
  /* Row order: sort_order asc (fetch order), stable across pages. */
  return overlay;
}

/* ── Write path — per-inquiry serialized RPC calls with not-found retry ── */

const RETRIES = 4;
const RETRY_BASE_MS = 1500;

/** True for the "parent inquiry not there yet" class — the inquiry's own
    create-upsert may still be in flight; retrying is correct. */
function isNotFound(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "P0002";
}

async function rpcWithRetry<T>(
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, RETRY_BASE_MS * attempt));
    }
    const { data, error } = await supabase().rpc(fn, args);
    if (!error) return data as T;
    lastErr = error;
    if (!isNotFound(error)) break;
  }
  throw lastErr;
}

/* Per-inquiry promise chain: writes to one inquiry run strictly in order
   (an add → edit → reorder burst can't interleave its retries), while
   different inquiries proceed in parallel. Entries are cleaned up when the
   chain drains so the map can't grow without bound. */
const chains = new Map<string, Promise<unknown>>();

function enqueue<T>(inquiryId: string, job: () => Promise<T>): Promise<T> {
  const prev = chains.get(inquiryId) ?? Promise.resolve();
  const next = prev.then(job, job);
  /* Settle hook: invalidate the overlay cache (a follow-up refetch must see
     this write) and drop the chain entry once the tail we stored IS this one
     (comparing the unwrapped promise never matched — the map grew forever). */
  const stored: Promise<unknown> = next
    .catch(() => undefined)
    .finally(() => {
      invalidateTicketsOverlay();
      if (chains.get(inquiryId) === stored) chains.delete(inquiryId);
    });
  chains.set(inquiryId, stored);
  return next;
}

/** The full item object minus candidates[] — what the ticket row's data
    column carries (candidates live in their own rows). */
function ticketPayload(item: Ticket): Record<string, unknown> {
  const { candidates: _drop, ...rest } = item;
  return rest as unknown as Record<string, unknown>;
}

/** `sortOrder` is passed ONLY at add time (the append index). Updates send
    null so the server keeps the row's existing order — the UI's reorder is
    index-based (pushTicketSortOrder), while `item.position` is a historical
    field that must not clobber a later reorder. */
export function pushTicketUpsert(
  inquiryLegacyId: string,
  item: Ticket,
  sortOrder?: number,
): Promise<unknown> {
  return enqueue(inquiryLegacyId, () =>
    rpcWithRetry("ticket_upsert", {
      p_inquiry_id: inquiryLegacyId,
      p_ticket_id: item.id,
      p_kind: item.kind ?? "stone",
      p_lot_type: item.lotType ?? null,
      p_stone_type: item.stoneType ?? null,
      p_sort_order: typeof sortOrder === "number" ? sortOrder : null,
      p_data: ticketPayload(item),
    }),
  );
}

export function pushTicketSortOrder(
  inquiryLegacyId: string,
  orderedItems: readonly Ticket[],
): Promise<unknown> {
  return enqueue(inquiryLegacyId, () =>
    rpcWithRetry("ticket_reorder", {
      p_inquiry_id: inquiryLegacyId,
      p_ticket_ids: orderedItems.map((it) => it.id),
    }),
  );
}

export function pushTicketDelete(inquiryLegacyId: string, ticketId: string): Promise<unknown> {
  return enqueue(inquiryLegacyId, () =>
    rpcWithRetry("ticket_delete", {
      p_inquiry_id: inquiryLegacyId,
      p_ticket_id: ticketId,
    }),
  );
}

export function pushCandidateUpsert(
  inquiryLegacyId: string,
  ticketId: string,
  candidate: Candidate,
): Promise<unknown> {
  return enqueue(inquiryLegacyId, () =>
    rpcWithRetry("candidate_upsert", {
      p_inquiry_id: inquiryLegacyId,
      p_ticket_id: ticketId,
      p_candidate_id: candidate.id,
      p_source: candidate.source,
      p_source_ref: candidate.sourceRef ?? null,
      p_status: candidate.status,
      p_price: candidate.price ?? null,
      p_price_per_carat: candidate.pricePerCarat ?? null,
      p_rap_pct: candidate.rapPct ?? null,
      p_currency: candidate.currency ?? null,
      p_data: candidate as unknown as Record<string, unknown>,
    }),
  );
}

export function pushCandidateTransition(
  inquiryLegacyId: string,
  ticketId: string,
  candidateId: string,
  toStatus: Candidate["status"],
  opts?: { note?: string; unpick?: boolean },
): Promise<unknown> {
  return enqueue(inquiryLegacyId, () =>
    rpcWithRetry("candidate_transition", {
      p_inquiry_id: inquiryLegacyId,
      p_ticket_id: ticketId,
      p_candidate_id: candidateId,
      p_to_status: toStatus,
      p_note: opts?.note ?? null,
      p_unpick: opts?.unpick ?? false,
    }),
  );
}

export function pushCandidateDelete(
  inquiryLegacyId: string,
  ticketId: string,
  candidateId: string,
): Promise<unknown> {
  return enqueue(inquiryLegacyId, () =>
    rpcWithRetry("candidate_delete", {
      p_inquiry_id: inquiryLegacyId,
      p_ticket_id: ticketId,
      p_candidate_id: candidateId,
    }),
  );
}
