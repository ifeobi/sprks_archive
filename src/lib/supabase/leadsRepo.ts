/* Leads repository — Movements "Announced" pre-paper placeholders via Supabase.
   Mirrors the pattern of inboxRepo.ts / inquiriesRepo.ts:
   - queryable columns up top, full record echoed into `data` jsonb (forward-compat)
   - rowToLead / leadToRow map snake_case ↔ the camelCase Lead type
   - subscribeToLeads for realtime (the worker writes Announced leads server-side)

   Why this exists: the Movements leads used to live ONLY in browser localStorage
   (sprks.leads.v1), so they weren't durable, weren't cross-device, and — the real
   blocker — server-side Sprks AI / the inbox worker can't read localStorage. Ben
   (CEO) gave Ife the go-ahead to take stateful data off localStorage into the DB
   (2026-06-25). leadStore keeps localStorage as an offline cache and mirrors here.

   Schema: supabase/migrations/20260625140000_leads.sql */

"use client";

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import type {
  Lead,
  LeadId,
  LeadDirection,
  LeadSource,
  LeadStatus,
} from "@/data/leads";
import type { DocEntity } from "@/data/documents";

type LeadRow = {
  id: string;
  entity: string;
  direction: string;
  counterparty_name: string;
  counterparty_id: number | string | null;
  description: string | null;
  estimated_price: number | string | null;
  estimated_weight: number | string | null;
  currency: string | null;
  location: string | null;
  notes: string | null;
  source: string;
  ai_confidence: number | string | null;
  ai_snippet: string | null;
  ai_message_id: string | null;
  linked_conversation_id: string | null;
  linked_deal_id: string | null;
  assigned_to: string;
  status: string;
  created_by: string;
  converted_to_draft: string | null;
  converted_at: string | null;
  rejected_at: string | null;
  rejected_reason: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

/* Postgres `numeric` can come back from PostgREST as a string (to preserve
   precision), so coerce the money/weight/confidence columns through Number(). */
function num(v: number | string | null | undefined): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function rowToLead(row: LeadRow): Lead {
  /* Spread the forward-compat `data` blob first, then let the real columns win —
     so any Lead field added later (mirrored into data by leadToRow) survives
     without a schema change, while the queryable columns stay authoritative. */
  const base = (row.data ?? {}) as Partial<Lead>;
  return {
    ...base,
    id: row.id,
    entity: row.entity as DocEntity,
    direction: row.direction as LeadDirection,
    counterpartyName: row.counterparty_name,
    counterpartyId: num(row.counterparty_id),
    description: row.description ?? "",
    estimatedPrice: num(row.estimated_price),
    estimatedWeight: num(row.estimated_weight),
    currency: (row.currency as Lead["currency"]) ?? undefined,
    location: row.location ?? undefined,
    notes: row.notes ?? undefined,
    source: row.source as LeadSource,
    aiConfidence: num(row.ai_confidence),
    aiSnippet: row.ai_snippet ?? undefined,
    aiMessageId: row.ai_message_id ?? undefined,
    linkedConversationId: row.linked_conversation_id ?? undefined,
    linkedDealId: row.linked_deal_id ?? undefined,
    assignedTo: row.assigned_to,
    status: row.status as LeadStatus,
    createdAt: row.created_at,
    createdBy: row.created_by,
    convertedToDraft: row.converted_to_draft ?? undefined,
    convertedAt: row.converted_at ?? undefined,
    rejectedAt: row.rejected_at ?? undefined,
    rejectedReason: row.rejected_reason ?? undefined,
  };
}

function leadToRow(l: Lead): Record<string, unknown> {
  return {
    id: l.id,
    entity: l.entity,
    direction: l.direction,
    counterparty_name: l.counterpartyName,
    counterparty_id: typeof l.counterpartyId === "number" ? l.counterpartyId : null,
    description: l.description ?? "",
    estimated_price: typeof l.estimatedPrice === "number" ? l.estimatedPrice : null,
    estimated_weight: typeof l.estimatedWeight === "number" ? l.estimatedWeight : null,
    currency: l.currency ?? null,
    location: l.location ?? null,
    notes: l.notes ?? null,
    source: l.source,
    ai_confidence: typeof l.aiConfidence === "number" ? l.aiConfidence : null,
    ai_snippet: l.aiSnippet ?? null,
    ai_message_id: l.aiMessageId ?? null,
    linked_conversation_id: l.linkedConversationId ?? null,
    linked_deal_id: l.linkedDealId ?? null,
    assigned_to: l.assignedTo,
    status: l.status,
    created_by: l.createdBy,
    converted_to_draft: l.convertedToDraft ?? null,
    converted_at: l.convertedAt ?? null,
    rejected_at: l.rejectedAt ?? null,
    rejected_reason: l.rejectedReason ?? null,
    /* created_at is a write-once column (DB DEFAULT now()); send our value so a
       migrated-up local lead keeps its original timestamp, but never touch
       updated_at — the trg_leads_touch trigger owns it. */
    created_at: l.createdAt,
    /* Full mirror for forward-compat (see rowToLead's `...base`). */
    data: l,
  };
}

/* PostgrestError's message/code/details/hint are non-enumerable, so a bare
   console.error(err) prints `{}`. Wrap the readable parts into a plain Error so
   the fire-and-forget `.catch` in leadStore logs something actionable. */
function readableSupabaseError(
  where: string,
  id: string | null | undefined,
  error: { message?: string; code?: string; details?: string; hint?: string },
): Error {
  const detail = [error.message, error.code, error.details, error.hint]
    .filter(Boolean)
    .join(" · ");
  return new Error(`${where}(${id ?? "?"}): ${detail || "unknown supabase error"}`);
}

/** All live (non-deleted) leads, newest first. Throws if the table is
    unreachable / not yet migrated — leadStore catches and falls back to its
    localStorage cache, so a missing table is non-breaking. */
export async function fetchLeads(): Promise<Lead[]> {
  const { data, error } = await supabase()
    .from("leads")
    .select("*")
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw readableSupabaseError("fetchLeads", null, error);
  return (data ?? []).map((r: unknown) => rowToLead(r as LeadRow));
}

/** Insert-or-update one lead (keyed on the app id, e.g. "LE26-0003"). Used for
    every lifecycle write — create, update, claim, convert, reject — since each
    just persists the full current row. */
export async function upsertLead(lead: Lead): Promise<void> {
  const { error } = await supabase()
    .from("leads")
    .upsert(leadToRow(lead), { onConflict: "id" });
  if (error) throw readableSupabaseError("upsertLead", lead.id, error);
}

/** Persist several leads at once — used by leadStore's one-time "migrate up"
    of real local leads that predate the table. */
export async function upsertLeads(leads: Lead[]): Promise<void> {
  if (!leads.length) return;
  const { error } = await supabase()
    .from("leads")
    .upsert(leads.map(leadToRow), { onConflict: "id" });
  if (error) throw readableSupabaseError("upsertLeads", `${leads.length} rows`, error);
}

/** Soft-delete (sets deleted_at; the row stays for audit). fetchLeads filters
    it out, so it vanishes from the board on the next hydrate just like a hard
    delete, without losing the record. */
export async function softDeleteLead(id: LeadId): Promise<void> {
  const { error } = await supabase()
    .from("leads")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw readableSupabaseError("softDeleteLead", id, error);
}

/** Realtime: fires whenever any lead row changes (the inbox worker writes
    Announced leads server-side, so the Movements board updates live with no
    refresh). resilientSubscribe reconnects on drop / tab wake and runs the
    catch-up callback after recovering. */
export function subscribeToLeads(onChange: () => void): () => void {
  return resilientSubscribe({
    name: "leads",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "leads" },
        () => onChange(),
      ),
    onReconnect: () => onChange(),
  });
}
