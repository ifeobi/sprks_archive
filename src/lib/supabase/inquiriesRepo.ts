/* Inquiries repository — Supabase-backed CRUD.
   Mirrors src/data/tickets-v2.ts's Inquiry shape. Hot columns
   (kind/stage/entity/contact/...) get promoted to real schema; the
   rest of the rich record (items[], stageHistory, pendingProposals,
   AI fields, etc.) round-trips through the `data` jsonb column.

   Pattern matches contactsRepo.ts so the wiring is identical from the
   store's perspective. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import { stampOnCreate } from "@/lib/mode/stampMode";
import type { Inquiry } from "@/data/tickets-v2";

/** Postgres row shape — what Supabase returns. */
type InquiryRow = {
  legacy_id: string;
  id: string;
  kind: string;
  stage: string;
  status: string;
  priority: string;
  entity: string;
  contact_legacy_id: number | null;
  contact_id: string | null;
  contact_name: string | null;
  conversation_id: string | null;
  deal_id: string | null;
  inbox_thread_id: string | null;
  created_from_message_id: string | null;
  title: string | null;
  value: string | null;
  currency: string | null;
  margin: number | null;
  channel: string | null;
  preview: string | null;
  unread: boolean;
  tickets_count: number;
  due_at: string | null;
  reminder_at: string | null;
  assigned_to_user_id: string | null;
  owner: string | null;
  created_by_email: string | null;
  ai_suggested: Record<string, unknown> | null;
  needs_reply: boolean;
  last_inbound_at: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

/** Rehydrate a Postgres row into the v2 Inquiry shape. The `data` blob
    carries the canonical original record; promoted columns overlay on
    top so list-view changes flow back into the expected fields. */
function rowToInquiry(row: InquiryRow): Inquiry {
  const base = (row.data ?? {}) as Record<string, unknown>;
  return {
    ...base,
    /* Promoted columns win over stale data blob in case they diverge. */
    id: row.legacy_id,                            // v2 string id ("T-...")
    kind: row.kind,
    stage: row.stage,
    status: row.status,
    priority: row.priority,
    /* Fold the removed `sd` (LegacyPartner — parked entity removed 2026-06-18) to
       `br`: the DB CHECK still permits entity='sd' (migration 0139) but ENTITY_META
       no longer has it, so normalize legacy rows at the boundary (matches the
       sd→br fold kept in access-control.legalEntityOf + the worker SQL). */
    entity: (row.entity as string) === "sd" ? "br" : row.entity,
    contactId: row.contact_legacy_id ?? (base.contactId as number | string | undefined),
    contactName: row.contact_name ?? (base.contactName as string | undefined),
    conversationId: row.conversation_id ?? (base.conversationId as string | undefined),
    dealId: row.deal_id ?? (base.dealId as string | undefined),
    inboxThreadId: row.inbox_thread_id ?? (base.inboxThreadId as string | undefined),
    createdFromMessageId:
      row.created_from_message_id ?? (base.createdFromMessageId as string | undefined),
    title: row.title ?? (base.title as string | undefined),
    value: row.value ?? (base.value as string | undefined),
    currency: row.currency ?? (base.currency as string | undefined),
    margin: row.margin ?? (base.margin as number | undefined),
    channel: row.channel ?? (base.channel as string | undefined),
    preview: row.preview ?? (base.preview as string | undefined),
    unread: row.unread ?? Boolean(base.unread),
    dueAt: row.due_at ?? (base.dueAt as string | undefined),
    reminderAt: row.reminder_at ?? (base.reminderAt as string | undefined),
    assignedToUserId:
      row.assigned_to_user_id ?? (base.assignedToUserId as string | undefined),
    owner: row.owner ?? (base.owner as string | undefined),
    aiSuggested: row.ai_suggested
      ? (row.ai_suggested as Inquiry["aiSuggested"])
      : (base.aiSuggested as Inquiry["aiSuggested"]),
    /* DB-owned needs-reply spine columns (triggers stamp them; the column is
       ALWAYS the truth — never fall back to a stale copy in the data blob).
       inquiryToRow deliberately omits both so an FE upsert can't clobber. */
    needsReply: row.needs_reply ?? false,
    lastInboundAt: row.last_inbound_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } as Inquiry;
}

/** Map a full Inquiry to a Postgres row patch.
    Tickets stay embedded in `data.items[]` for now — we'll split into
    a peer table when we need per-ticket queries across inquiries.

    The shape that comes in is EITHER:
    - a v2 Inquiry (has `kind`/`stage`/`entity` matching schema enums and
      a string `id` like "T-…" / "IQ26-…"), or
    - a v1 Deal coerced via `as any` from DeskStore.state.deals (has
      `title`, `value`, `currency`, `owner`, `inboxThreadId`, etc. but
      stores its legacy id on `legacyDealId` — falling back to `id`).
    Normalisation here mirrors the workOrdersRepo enum-fix pattern:
    coerce entity to lowercase, accept either dealId or legacyDealId,
    and prefer the bridged deal title over the embedded one. */
function inquiryToRow(inq: Inquiry): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyInq = inq as any;
  const entityRaw = (inq.entity as string | undefined) ?? "";
  const entity = entityRaw.toLowerCase();
  /* v1 Deal stores its back-compat id on `legacyDealId`, not `dealId`;
     fall back so the column gets filled either way. */
  const dealId = (anyInq.dealId as string | undefined) ?? (anyInq.legacyDealId as string | undefined) ?? null;
  return {
    legacy_id: inq.id,
    /* A live inquiry in app state is by definition NOT deleted. Always clear
       deleted_at on upsert so RESTORE_DEAL (undo of a delete) and re-create of
       a previously soft-deleted id truly un-delete the row — otherwise the
       upsert leaves a stale deleted_at set by softDeleteInquiry and the "undo"
       only restores local state while fetchInquiries() (which filters
       `.is('deleted_at', null)`) drops it again on the next reload. */
    deleted_at: null,
    /* The column is NOT NULL but the v1 Deal shape carries `kind` only
       optionally (commercial axis, default "Sale" per the 2026-05-12 rename).
       A deal minted without it must not turn into a rejected insert — that
       silently un-persists every new inquiry created through the deal path. */
    kind: inq.kind ?? "Sale",
    stage: inq.stage,
    status: inq.status ?? "open",
    priority: inq.priority ?? "normal",
    entity,
    contact_legacy_id: typeof inq.contactId === "number" ? inq.contactId : null,
    contact_name: inq.contactName ?? null,
    conversation_id: inq.conversationId ?? null,
    deal_id: dealId,
    inbox_thread_id: inq.inboxThreadId ?? null,
    created_from_message_id: inq.createdFromMessageId ?? null,
    title: inq.title ?? null,
    value: inq.value ?? null,
    currency: inq.currency ?? null,
    margin: typeof inq.margin === "number" ? inq.margin : null,
    channel: inq.channel ?? null,
    preview: inq.preview ?? null,
    unread: Boolean(inq.unread),
    tickets_count: Array.isArray(inq.items) ? inq.items.length : 0,
    due_at: inq.dueAt ?? null,
    reminder_at: inq.reminderAt ?? null,
    assigned_to_user_id: inq.assignedToUserId ?? null,
    owner: inq.owner ?? null,
    /* ai_suggested is DELIBERATELY OMITTED (review-desk single-writer rule,
       2026-07-12): PostgREST upserts only touch columns present in the body,
       so leaving the key out preserves the server value. Both client stores
       full-row-upsert this same row — the v1 Deal bridge drops `aiSuggested`
       entirely, so including the key here meant EVERY deal-side edit silently
       nulled a fresh AI chip. The chip column is now written ONLY by
       setInquiryAiSuggested() below. */
    /* Strip computed/timestamps from data blob so we don't round-trip
       stale copies — the promoted columns are the source of truth. */
    data: inq,
  };
}

/** Single-writer for the `ai_suggested` column (review-desk decisions +
    their undo). Targeted one-column UPDATE — never a full-row upsert, so a
    stale in-memory copy of the rest of the row can't ride along. Resolves
    the app-side id via legacy_id. Throws when it didn't hit EXACTLY one
    live row (0 = wrong id / RLS-hidden; the caller must surface that as a
    visible failure, not a silent success). */
export async function setInquiryAiSuggested(
  legacyId: string,
  value: Inquiry["aiSuggested"] | null,
): Promise<void> {
  const { data, error } = await supabase()
    .from("inquiries")
    .update({ ai_suggested: value ?? null })
    .eq("legacy_id", legacyId)
    .is("deleted_at", null)
    .select("id");
  if (error) throw error;
  if (!data || data.length !== 1) {
    throw new Error(
      `ai_suggested update hit ${data?.length ?? 0} rows for ${legacyId} (want exactly 1)`,
    );
  }
  invalidateInquiriesCache();
}

/** List live (non-soft-deleted) inquiries, newest first — the WORKING SET.
    Healthy-pagination contract (2026-07-14, Ife): the boot hydrate carries
    the full ACTIVE book (paged, hard-capped) plus only the most-recent
    slice of `archived` — closed history must not scale the boot payload
    with the lifetime of the business. Older archived rows stay server-side
    for a future paged history view. */
export async function fetchInquiries(): Promise<Inquiry[]> {
  /* Dual-book read scope: official → blue rows only; red → everything.
     Paged to drain past PostgREST's ~1000-row cap (silent truncation otherwise);
     secondary order by id for stable page boundaries. */
  const PAGE = 500;
  /* Runaway guard for the active set — 3000 open inquiries is far beyond a
     real working book; past it, the boot pull is the wrong tool anyway. */
  const MAX_ACTIVE = 3000;
  const ARCHIVED_RECENT = 100;
  const official = readOfficialMode();
  const out: Inquiry[] = [];
  for (let from = 0; from < MAX_ACTIVE; from += PAGE) {
    let q = supabase()
      .from("inquiries")
      .select("*")
      .is("deleted_at", null)
      .neq("stage", "archived");
    q = withBlueScope(q, official);
    const { data, error } = await q
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    for (const r of rows) out.push(rowToInquiry(r as InquiryRow));
    if (rows.length < PAGE) break;
  }
  {
    let q = supabase()
      .from("inquiries")
      .select("*")
      .is("deleted_at", null)
      .eq("stage", "archived");
    q = withBlueScope(q, official);
    const { data, error } = await q
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(ARCHIVED_RECENT);
    if (error) throw error;
    for (const r of data ?? []) out.push(rowToInquiry(r as InquiryRow));
  }
  return out;
}

/** Cheap HEAD count of INTAKE inquiries — exactly `deals.filter(stage==="intake")
    .length` computed server-side, so the sidebar badge stays accurate without
    the full ~3000-row `deals` set in memory. Same scope as fetchInquiries
    (deleted_at IS NULL + dual-book blue scope + RLS); intake ⊂ active, so the
    `neq archived` filter there is moot here. `count:'exact', head:true` returns
    the total in the Content-Range header with zero rows serialised. */
export async function countIntakeInquiries(): Promise<number> {
  let q = supabase()
    .from("inquiries")
    .select("*", { count: "exact", head: true })
    .is("deleted_at", null)
    .eq("stage", "intake");
  q = withBlueScope(q, readOfficialMode());
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

/* ── Boot-time shared read (inquiries) — the fetchContactsShared pattern ────
   The whole inquiries table (full-record jsonb per row) was pulled TWICE at
   every boot — once by DeskStore (state.deals) and again by InquiryStore
   (tickets) — and re-pulled by both on every realtime event (2026-07-07 perf
   audit). Concurrent/soon-after callers now share ONE network read. Keyed by
   dual-book scope; realtime handlers invalidate before refetching; writes in
   this repo invalidate so a post-save read can't serve the pre-save snapshot. */
const INQUIRIES_SHARED_TTL_MS = 15_000;
type InquiriesCacheEntry = { at: number; rows: Inquiry[] };
const inquiriesCache = new Map<string, InquiriesCacheEntry>();
const inquiriesInflight = new Map<string, Promise<Inquiry[]>>();
let inquiriesCacheGen = 0;

export function invalidateInquiriesCache(): void {
  inquiriesCacheGen += 1;
  inquiriesCache.clear();
  /* Forget in-flight reads too (contacts pattern) — a post-write caller must
     never join a pre-invalidation promise (Codex review 2026-07-07). */
  inquiriesInflight.clear();
}

let inqAuthWatchBound = false;
let lastInqUserId: string | null | undefined = undefined;
function bindInquiriesAuthInvalidation(): void {
  if (inqAuthWatchBound) return;
  inqAuthWatchBound = true;
  try {
    supabase().auth.onAuthStateChange(
      (_event: string, session: { user?: { id?: string } } | null) => {
        const uid = session?.user?.id ?? null;
        if (lastInqUserId !== undefined && uid !== lastInqUserId) {
          invalidateInquiriesCache();
        }
        lastInqUserId = uid;
      },
    );
  } catch {
    /* No browser client (SSR / tests). */
  }
}

/* DEEP-clone hand-outs — inquiries carry nested mutable jsonb (documentIds,
   stageHistory, tickets); a shallow clone would let one consumer's in-place
   edit poison later cached reads (same mechanism the documents break-it test
   proved 2026-07-07). */
const cloneInquiries = (rows: Inquiry[]): Inquiry[] => structuredClone(rows);

export async function fetchInquiriesShared(): Promise<Inquiry[]> {
  bindInquiriesAuthInvalidation();
  const key = readOfficialMode() ? "blue" : "all";
  const cached = inquiriesCache.get(key);
  if (cached && Date.now() - cached.at < INQUIRIES_SHARED_TTL_MS) {
    return cloneInquiries(cached.rows);
  }
  const inflight = inquiriesInflight.get(key);
  if (inflight) return inflight.then(cloneInquiries);
  const gen = inquiriesCacheGen;
  const p = fetchInquiries()
    .then((rows) => {
      if (gen === inquiriesCacheGen) inquiriesCache.set(key, { at: Date.now(), rows });
      return rows;
    })
    .finally(() => {
      /* Only clear OUR own entry — never a newer post-invalidation promise. */
      if (inquiriesInflight.get(key) === p) inquiriesInflight.delete(key);
    });
  inquiriesInflight.set(key, p);
  return p.then(cloneInquiries);
}

/** Get one inquiry by its v2 string legacy_id ("T-YYYYMMDD-XXXX"). */
export async function fetchInquiryByLegacyId(legacyId: string): Promise<Inquiry | null> {
  const { data, error } = await supabase()
    .from("inquiries")
    .select("*")
    .eq("legacy_id", legacyId)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToInquiry(data as unknown as InquiryRow) : null;
}

/** Upsert (insert-or-update) a full inquiry. Idempotent on legacy_id —
    used by the persistence effect in InquiryStore which doesn't try to
    diff field-by-field. */
export async function upsertInquiry(inq: Inquiry): Promise<void> {
  const row = inquiryToRow(inq);
  const sb = supabase();
  /* Dual-book colour is set at birth and preserved on edit: new inquiry →
     stamp the live mode; existing inquiry → keep its stored colour. */
  let exists = false;
  if (row.legacy_id) {
    const { data } = await sb
      .from("inquiries")
      .select("legacy_id")
      .eq("legacy_id", row.legacy_id)
      .maybeSingle();
    exists = !!data;
  }
  const { error } = await sb
    .from("inquiries")
    .upsert(stampOnCreate(row, exists, readOfficialMode()), { onConflict: "legacy_id" });
  if (error) throw error;
  invalidateInquiriesCache();
}

/** Server-authoritative inquiry number ("D-NNNN"). Atomic + row-locked in
    Postgres (migration 0112) so two sessions calling concurrently can never
    get the same number. The D- id is written to legacy_id (the upsert
    conflict key), so making it server-minted is what stops the silent
    overwrite. Every D- mint path in DeskStore (createDeal/createInquiry,
    storefront ingest, split) routes through this when Supabase is configured.
    Mirrors documentsRepo.generateDocNo. */
export async function generateInquiryNo(): Promise<string> {
  const { data, error } = await supabase().rpc("generate_inquiry_no");
  if (error) throw error;
  return data as string;
}

/** Soft-delete by legacy_id. Sets deleted_at = now() so the row stays
    around (audit) but drops out of fetchInquiries(). Hard delete is
    admin-only via the RLS policy.

    Retries while the row doesn't exist yet: the stores' sync effects fire
    this without awaiting the CREATE upsert that may still be in flight for
    the same row (create → instant Undo). An UPDATE matching 0 rows would
    "succeed" silently and the late-landing insert would resurrect the
    deleted inquiry on the next hydrate. A row that never reaches Supabase
    at all stops after the last retry — nothing exists to resurrect, which
    is already the right end state. */
export async function softDeleteInquiry(legacyId: string): Promise<void> {
  const stamp = new Date().toISOString();
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500 * attempt));
    const { data, error } = await supabase()
      .from("inquiries")
      .update({ deleted_at: stamp })
      .eq("legacy_id", legacyId)
      .select("legacy_id");
    if (error) throw error;
    if ((data ?? []).length > 0) {
      invalidateInquiriesCache();
      return;
    }
  }
}

/** Subscribe to realtime changes — usual contract: caller re-fetches +
    merges in the change callback. Returns an unsubscribe function. Routed
    through resilientChannel's subscribeTable so the inquiries kanban
    reconnects + catches up on self-hosted Realtime drops instead of going
    stale until a reload. */
export function subscribeToInquiries(onChange: () => void): () => void {
  const unsubTable = subscribeTable("inquiries", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
