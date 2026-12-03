/* Work Orders repository — BR / OJ / GD work orders + events.
   Schema: supabase/migrations/0008_work_orders.sql. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import { stampOnCreate } from "@/lib/mode/stampMode";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LegacyWorkOrder = any;

type WorkOrderRow = {
  id: string;
  wo_no: string;
  legacy_wo_no: string | null;
  kind: string;
  entity: string;
  brand_tag: string;
  stage: string;
  status: string;
  title: string | null;
  linked_inquiry_id: string | null;
  linked_inquiry_legacy_id: string | null;
  linked_ticket_id: string | null;
  linked_stone_ids: string[];
  linked_doc_id: string | null;
  linked_legacy_doc_no: string | null;
  assigned_to_user_id: string | null;
  station_id: string | null;
  operation_type: string | null;
  priority: number;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  committed_at: string | null;
  closed_at: string | null;
  cancelled_at: string | null;
  deleted_at: string | null;
};

function rowToWorkOrder(row: WorkOrderRow): LegacyWorkOrder {
  const base = (row.data ?? {}) as Record<string, unknown>;
  return {
    ...base,
    id: row.legacy_wo_no ?? row.wo_no,
    uuid: row.id,
    woNo: row.wo_no,
    kind: row.kind,
    entity: row.entity,
    brandTag: row.brand_tag,
    /* `workOrderToRow` collapses the granular legacy status into a
       coarse DB bucket ('open'|'blocked'|'done'|'cancelled') to satisfy
       the schema CHECK, but preserves the full original WO in `data`
       (and the granular value in `stage`). Read it back from the
       preserved original first so a round-trip keeps fidelity —
       otherwise e.g. "completed" returns as "done" and every derived
       view (retail status, state machine) misreads it. Fall back to the
       coarse columns only when `data` lacks the field. */
    stage: (base.stage as string | undefined) ?? row.stage,
    status: (base.status as string | undefined) ?? row.status,
    title: row.title,
    linkedInquiryId: row.linked_inquiry_legacy_id ?? (base.linkedInquiryId as string | undefined),
    linkedInquiryUuid: row.linked_inquiry_id,
    linkedTicketId: row.linked_ticket_id,
    linkedStoneIds: row.linked_stone_ids,
    linkedDocId: row.linked_legacy_doc_no ?? (base.linkedDocId as string | undefined),
    linkedDocUuid: row.linked_doc_id,
    assignedToUserId: row.assigned_to_user_id,
    stationId: row.station_id,
    operationType: row.operation_type,
    priority: row.priority,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    committedAt: row.committed_at,
    closedAt: row.closed_at,
    cancelledAt: row.cancelled_at,
  } as LegacyWorkOrder;
}

function workOrderToRow(w: LegacyWorkOrder): Record<string, unknown> {
  // Schema CHECK constraint requires lowercase entity ('br'|'oj'|'gd').
  // Seed data has "BR" (uppercase) in some rows — normalise here.
  const entityLower = typeof w.entity === "string" ? w.entity.toLowerCase() : "br";
  // Schema CHECK requires status in ('open','blocked','done','cancelled').
  // The legacy WO has granular statuses (in_house, returning, received, etc.).
  // Map the granular status to the high-level bucket; preserve full value in data.
  const statusBucket = (() => {
    const s = w.status as string | undefined;
    if (!s) return "open";
    if (["completed", "received", "ready", "done"].includes(s)) return "done";
    if (s === "cancelled") return "cancelled";
    if (s === "blocked") return "blocked";
    return "open";
  })();
  // Map legacy kind (TicketKind: stone/jewel/repair/watch) to the
  // schema enum ('br-internal'|'oj-production'|...). Default by entity.
  const kindMapped = (() => {
    if (typeof w.kind === "string" && [
      "br-internal", "oj-production", "oj-repair", "oj-mounting-work",
      "gd-service", "lab-submission",
    ].includes(w.kind)) {
      return w.kind;
    }
    if (entityLower === "oj") return "oj-production";
    if (entityLower === "gd") return "gd-service";
    return "br-internal";
  })();
  return {
    wo_no: w.woNo ?? w.id,
    legacy_wo_no: typeof w.id === "string" ? w.id : null,
    kind: kindMapped,
    entity: entityLower,
    brand_tag: w.brandTag ?? "none",
    stage: w.stage ?? (typeof w.status === "string" ? w.status : "created"),
    status: statusBucket,
    title: w.title ?? null,
    linked_inquiry_id: w.linkedInquiryUuid ?? null,
    linked_inquiry_legacy_id: typeof w.linkedInquiryId === "string" ? w.linkedInquiryId : null,
    linked_ticket_id: w.linkedTicketId ?? null,
    linked_stone_ids: Array.isArray(w.linkedStoneIds) ? w.linkedStoneIds : [],
    linked_doc_id: w.linkedDocUuid ?? null,
    linked_legacy_doc_no: typeof w.linkedDocId === "string" ? w.linkedDocId : null,
    assigned_to_user_id: w.assignedToUserId ?? null,
    station_id: w.stationId ?? null,
    operation_type: w.operationType ?? null,
    priority: typeof w.priority === "number" ? w.priority : 0,
    committed_at: w.committedAt ?? null,
    closed_at: w.closedAt ?? null,
    cancelled_at: w.cancelledAt ?? null,
    data: w,
  };
}

export async function fetchWorkOrders(): Promise<LegacyWorkOrder[]> {
  /* Dual-book read scope: official → blue rows only; red → everything.
     Paged to drain past PostgREST's ~1000-row cap (silent truncation otherwise);
     secondary order by id for stable page boundaries. */
  const PAGE = 1000;
  const official = readOfficialMode();
  const out: LegacyWorkOrder[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase().from("work_orders").select("*").is("deleted_at", null);
    q = withBlueScope(q, official);
    const { data, error } = await q
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    for (const r of rows) out.push(rowToWorkOrder(r as WorkOrderRow));
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function upsertWorkOrder(w: LegacyWorkOrder): Promise<void> {
  const row = workOrderToRow(w);
  const sb = supabase();
  /* Dual-book colour set at birth, preserved on edit. */
  let exists = false;
  if (row.legacy_wo_no) {
    const { data } = await sb
      .from("work_orders")
      .select("legacy_wo_no")
      .eq("legacy_wo_no", row.legacy_wo_no)
      .maybeSingle();
    exists = !!data;
  }
  const { error } = await sb
    .from("work_orders")
    .upsert(stampOnCreate(row, exists, readOfficialMode()), { onConflict: "legacy_wo_no" });
  if (error) throw error;
}

export async function softDeleteWorkOrder(legacyWoNo: string): Promise<void> {
  const { error } = await supabase()
    .from("work_orders")
    .update({ deleted_at: new Date().toISOString() })
    .eq("legacy_wo_no", legacyWoNo);
  if (error) throw error;
}

/* Routed through resilientChannel's subscribeTable. This also fixes a real
   two-tab collision: the old fixed channel name "work_orders-realtime" meant
   a second open tab tried to register a duplicate-named channel and Supabase
   rejected its `.on(...)` ("cannot add postgres_changes callbacks after
   subscribe()"), so the second tab silently stopped receiving WO updates.
   subscribeTable assigns a unique channel name per call, so tabs no longer
   collide — and the subscription reconnects + catches up on self-hosted
   Realtime drops instead of dying until a reload. */
export function subscribeToWorkOrders(onChange: () => void): () => void {
  const unsubTable = subscribeTable("work_orders", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
