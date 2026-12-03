"use client";

/* Repo over public.casting_file_log's HUMAN columns — the durable "Needs filing"
   decision (Phase 4; brief src/docs/briefs/incoming-files-unified-system.md).

   READ is a normal authenticated SELECT: the row's RLS is LINE-scoped (see the
   migration — `casting_file_log_read_scoped`), so the browser only ever receives
   filing rows whose source message it may actually see. We therefore don't filter
   visibility here; Postgres is the wall.

   WRITE never happens from the browser — `postFiling` POSTs to /api/filing, which
   re-checks the caller's RLS on the source row and then writes service-role via the
   atomic, no-clobber `casting_file_log_human_file` RPC.

   Mirrors websiteUploadsRepo.ts (fetch + realtime + a row→shape projection). */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

/** The human columns of one casting_file_log row, camelCased for the store. Only
    rows with a non-null `human_decision` are an actual tray overlay. */
export type HumanFilingRow = {
  id: string;
  humanDecision: "filed" | "dismissed" | "kept" | null;
  contactId: string | null;
  contactName: string | null;
  catalogPieceId: string | null;
  pieceName: string | null;
  inquiryId: string | null;
  inquiryTitle: string | null;
  note: string | null;
  displayName: string | null;
  filedBy: string | null;
  filedAt: string | null;
};

type CastingFileLogHumanRow = {
  id: string;
  human_decision: string | null;
  contact_id: string | null;
  contact_name: string | null;
  catalog_piece_id: string | null;
  piece_name: string | null;
  inquiry_id: string | null;
  inquiry_title: string | null;
  note: string | null;
  display_name: string | null;
  filed_by: string | null;
  human_filed_at: string | null;
};

const SELECT =
  "id, human_decision, contact_id, contact_name, catalog_piece_id, piece_name, inquiry_id, inquiry_title, note, display_name, filed_by, human_filed_at";

/** Project a snake_case row into the camelCase overlay shape. Exported so the
    projection is unit-testable against a plain row object. */
export function rowToHumanFiling(row: CastingFileLogHumanRow): HumanFilingRow {
  const d = row.human_decision;
  return {
    id: row.id,
    humanDecision: d === "filed" || d === "dismissed" || d === "kept" ? d : null,
    contactId: row.contact_id ?? null,
    contactName: row.contact_name ?? null,
    catalogPieceId: row.catalog_piece_id ?? null,
    pieceName: row.piece_name ?? null,
    inquiryId: row.inquiry_id ?? null,
    inquiryTitle: row.inquiry_title ?? null,
    note: row.note ?? null,
    displayName: row.display_name ?? null,
    filedBy: row.filed_by ?? null,
    filedAt: row.human_filed_at ?? null,
  };
}

/** Fetch the human filing overlay, keyed by item id. Only rows a human has acted
    on (human_decision not null) — an item with no overlay row is simply "needs
    filing". Returns {} when Supabase isn't configured (prototype → localStorage). */
/* Multiple useFiling mounts (Inbox + each open conversation panel) reload on the
   SAME realtime events — collapse concurrent identical reads onto one in-flight
   promise so an event fans out one query, not one per mount. */
let filingsInFlight: { limit: number; p: Promise<Record<string, HumanFilingRow>> } | null = null;

export function fetchFilings(limit = 2000): Promise<Record<string, HumanFilingRow>> {
  if (filingsInFlight && filingsInFlight.limit === limit) return filingsInFlight.p;
  const p = fetchFilingsUncached(limit).finally(() => {
    if (filingsInFlight?.p === p) filingsInFlight = null;
  });
  filingsInFlight = { limit, p };
  return p;
}

async function fetchFilingsUncached(limit: number): Promise<Record<string, HumanFilingRow>> {
  if (!supabaseConfigured()) return {};
  const { data, error } = await supabase()
    .from("casting_file_log")
    .select(SELECT)
    .not("human_decision", "is", null)
    .order("human_filed_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) throw new Error(`filings read failed: ${error.message}`);
  const out: Record<string, HumanFilingRow> = {};
  for (const r of (data ?? []) as CastingFileLogHumanRow[]) out[r.id] = rowToHumanFiling(r);
  return out;
}

/** Realtime — fire `onChange` when any casting_file_log row lands / changes, so an
    open tray reflects a filing (human or auto) without a reload. Routed through
    the SHARED per-table channel registry (subscribeTable) — useFiling now mounts
    per conversation panel as well as in the Inbox, and per-caller channels are
    exactly what tripped self-hosted Realtime's rate limit (2026-07-02 audit). */
export function subscribeToFilings(onChange: () => void): () => void {
  if (!supabaseConfigured()) return () => {};
  return subscribeTable("casting_file_log", onChange, { reconcileOnSubscribe: true });
}

/** The body a `file` action carries (the promotion links). Other actions need
    only the id. */
export type FilingActionPayload = {
  id: string;
  contactId?: string | number | null;
  contactName?: string | null;
  catalogPieceId?: string | null;
  pieceName?: string | null;
  linkedInquiryId?: string | null;
  inquiryTitle?: string | null;
  note?: string | null;
  displayName?: string | null;
};

export type FilingAction = "file" | "unfile" | "dismiss" | "restore" | "keep";

/** POST a human filing decision to /api/filing. The route re-checks the caller's
    RLS on the source row (line-scoped) and writes service-role. Throws with the
    server's error code on failure so the caller can revert its optimistic update. */
export async function postFiling(action: FilingAction, payload: FilingActionPayload): Promise<void> {
  const res = await fetch("/api/filing", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
  });
  if (!res.ok) {
    let msg = `Filing failed (${res.status})`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j?.error) msg = j.error;
    } catch {
      /* non-JSON error body */
    }
    // Carry the HTTP status so callers can tell a permanent 4xx (don't retry) from
    // a transient 5xx / network error (retry) — the one-time migration needs this.
    const err = new Error(msg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
}
