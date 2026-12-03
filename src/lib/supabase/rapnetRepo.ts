/* Rapnet repository — credentials + per-stone sync state.
   Schema: supabase/migrations/0045_rapnet_persistence.sql (stones flags)
           supabase/migrations/0018_integration_connections.sql (creds)

   Credentials live in `integration_connections` with catalog_id='rapnet'.
   Each row = one Rapnet login. The `data.applies_to_entities` array
   captures which entity short codes push through that login — supports
   "one global account used by all entities" and "one credential per
   entity" under a single shape.

   Per-stone Rapnet state is split between:
     - Top-level columns on `stones`: upload_to_rapnet, nc_flag (queryable).
     - JSONB sub-blob `stones.data.rapnet`: status, upload_id, lot_id,
       last_error, last_sync_at (flexible). */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { INTEGRATION_CONNECTIONS_PUBLIC_COLS } from "@/lib/supabase/operationsRepo";

export type RapnetSyncStatus =
  | "not_listed"
  | "pending"
  | "listed"
  | "removed"
  | "sold_cleared";

export type RapnetConnectionRow = {
  id: string;
  catalog_id: string;
  entity_id: string | null;
  label: string;
  status: "connected" | "disconnected" | "error";
  notes: string | null;
  credentials: Record<string, unknown>;
  last_tested_at: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type RapnetConnection = {
  id: string;
  /** Free-text nickname shown in the UI (e.g. "BR main"). */
  label: string;
  /** Connection state. */
  status: "connected" | "disconnected" | "error";
  /** Entity that owns this credential record (creator). May be null
   *  for legacy / global connections. Use `appliesToEntities` for
   *  which entities push through it. */
  ownerEntity: string | null;
  /** Entity short codes that push stones through this login. */
  appliesToEntities: string[];
  /** Last successful or failed test timestamp. */
  lastTestedAt: string | null;
  /** Latest test status: 'ok' | 'error' | undefined if never tested. */
  lastTestStatus: "ok" | "error" | undefined;
  /** Latest test error message (when lastTestStatus === 'error'). */
  lastTestError: string | undefined;
  /** Last successful sync run timestamp. */
  lastSyncAt: string | null;
  /** Last sync summary counters. */
  lastSyncSummary:
    | { uploaded: number; removed: number; failed: number; ts: string }
    | undefined;
  /** Last 4 chars of client_id for display (never the full id). */
  clientIdLast4: string | undefined;
  /** Optional default "Member Comment" appended to every push under
   *  this login (set on the credential, applies to all stones). */
  defaultMemberComment: string | undefined;
  /** Rapnet Availability default — "G" (Guaranteed), "M" (Memo), "H"
   *  (Hold), "N" (Not Available). Set on the credential; flows into
   *  the CSV Availability column for every push. Hardcoded to "G" in
   *  Ife's old service — now operator-configurable per login. */
  defaultAvailability: string | undefined;
  /** Country / location default — flows into the CSV Country column
   *  when a stone doesn't override it. Falls back to the entity's
   *  jurisdiction map in the CSV builder. */
  defaultCountry: string | undefined;
  /** Treatment default — "N" for untreated; flows into the CSV
   *  Treatment column when a stone doesn't override it. */
  defaultTreatment: string | undefined;
  /** Optional opaque notes operator left on the row. */
  notes: string | null;
  /** Raw stored credentials — never log, never display. */
  credentials: {
    clientId?: string;
    clientSecret?: string;
  };
  createdAt: string;
  updatedAt: string;
};

export type RapnetState = {
  status: RapnetSyncStatus;
  uploadId?: string;
  lotId?: string;
  lastError?: string;
  lastSyncAt?: string;
  /* Rapaport list provenance — the publication date of the list the RAP
     price was read from (YYYY-MM-DD, "Friday published"), which source
     served it, and the benchmark $/ct at that list. Persisted here (not a
     new column) so both the Singles price card and the Rapnet tab can show
     "Rap list <date>" without a stale-date guess. Written on a Fetch RAP
     price call + by the weekly refresh cron. */
  rapListDate?: string;
  rapListSource?: "dmdx" | "rapnet";
  rapListPpc?: number;
  /* When WE last pulled the RAP price (distinct from lastSyncAt, which is
     when the LISTING status was last checked — keeping them separate stops a
     price refresh from making the listing-status chip look freshly verified). */
  rapListSyncAt?: string;
};

/* ────────────────────────────────────────────────────────────────────
   Connection (credentials) CRUD
   ──────────────────────────────────────────────────────────────────── */

function rowToConnection(row: RapnetConnectionRow): RapnetConnection {
  const blob = (row.data ?? {}) as Record<string, unknown>;
  const summaryRaw = blob.last_sync_summary as
    | { uploaded?: number; removed?: number; failed?: number; ts?: string }
    | undefined;
  const summary =
    summaryRaw &&
    typeof summaryRaw.uploaded === "number" &&
    typeof summaryRaw.removed === "number" &&
    typeof summaryRaw.failed === "number" &&
    typeof summaryRaw.ts === "string"
      ? {
          uploaded: summaryRaw.uploaded,
          removed: summaryRaw.removed,
          failed: summaryRaw.failed,
          ts: summaryRaw.ts,
        }
      : undefined;
  return {
    id: row.id,
    label: row.label,
    status: row.status,
    ownerEntity: row.entity_id,
    appliesToEntities: Array.isArray(blob.applies_to_entities)
      ? (blob.applies_to_entities as string[]).filter((x) => typeof x === "string")
      : [],
    lastTestedAt: row.last_tested_at,
    lastTestStatus:
      blob.last_test_status === "ok" || blob.last_test_status === "error"
        ? (blob.last_test_status as "ok" | "error")
        : undefined,
    lastTestError:
      typeof blob.last_test_error === "string" ? blob.last_test_error : undefined,
    lastSyncAt: typeof blob.last_sync_at === "string" ? blob.last_sync_at : null,
    lastSyncSummary: summary,
    clientIdLast4:
      typeof blob.client_id_last4 === "string" ? blob.client_id_last4 : undefined,
    defaultMemberComment:
      typeof blob.default_member_comment === "string"
        ? blob.default_member_comment
        : undefined,
    defaultAvailability:
      typeof blob.default_availability === "string"
        ? blob.default_availability
        : undefined,
    defaultCountry:
      typeof blob.default_country === "string"
        ? blob.default_country
        : undefined,
    defaultTreatment:
      typeof blob.default_treatment === "string"
        ? blob.default_treatment
        : undefined,
    notes: row.notes,
    /* Non-secret config (client_id) comes from the browser-readable `data`
       mirror (migration 0156); the secret `credentials` column is not selected.
       clientSecret is a secret — never read into the browser. The edit drawer
       re-saves without it and the service-role save route preserves the stored
       one (merge-don't-clobber). */
    credentials: {
      clientId:
        typeof blob.client_id === "string" ? (blob.client_id as string) : undefined,
      clientSecret: undefined,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function connectionToRow(c: Partial<RapnetConnection> & { id: string; label: string }): Record<string, unknown> {
  const data: Record<string, unknown> = {
    applies_to_entities: c.appliesToEntities ?? [],
    last_test_status: c.lastTestStatus,
    last_test_error: c.lastTestError,
    last_sync_at: c.lastSyncAt,
    last_sync_summary: c.lastSyncSummary,
    client_id_last4: c.clientIdLast4,
    default_member_comment: c.defaultMemberComment,
    default_availability: c.defaultAvailability,
    default_country: c.defaultCountry,
    default_treatment: c.defaultTreatment,
  };
  /* Strip undefined to avoid clobbering existing blob fields on partial writes. */
  Object.keys(data).forEach((k) => {
    if (data[k] === undefined) delete data[k];
  });
  const credentials: Record<string, unknown> = {};
  if (c.credentials?.clientId !== undefined) credentials.client_id = c.credentials.clientId;
  if (c.credentials?.clientSecret !== undefined) credentials.client_secret = c.credentials.clientSecret;
  return {
    id: c.id,
    catalog_id: "rapnet",
    entity_id: c.ownerEntity ?? null,
    label: c.label,
    status: c.status ?? "disconnected",
    notes: c.notes ?? null,
    credentials,
    last_tested_at: c.lastTestedAt ?? null,
    data,
  };
}

/* Generate a stable Rapnet connection id. Mirrors the conn-xxxxxxxx
   shape used by other integration_connections rows. */
export function newRapnetConnectionId(): string {
  return `conn-rapnet-${Math.random().toString(36).slice(2, 10)}`;
}

export async function listRapnetConnections(): Promise<RapnetConnection[]> {
  const { data, error } = await supabase()
    .from("integration_connections")
    .select(INTEGRATION_CONNECTIONS_PUBLIC_COLS)
    .eq("catalog_id", "rapnet")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToConnection(r as RapnetConnectionRow));
}

export async function getRapnetConnection(id: string): Promise<RapnetConnection | null> {
  const { data, error } = await supabase()
    .from("integration_connections")
    .select(INTEGRATION_CONNECTIONS_PUBLIC_COLS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToConnection(data as RapnetConnectionRow) : null;
}

/* Find the connection a given entity uses for Rapnet pushes. Returns
   null if no connection applies to that entity. If multiple connections
   apply (operator error), returns the most-recently-created. */
export async function getRapnetConnectionForEntity(
  entityCode: string,
): Promise<RapnetConnection | null> {
  const { data, error } = await supabase()
    .from("integration_connections")
    .select(INTEGRATION_CONNECTIONS_PUBLIC_COLS)
    .eq("catalog_id", "rapnet")
    .contains("data", { applies_to_entities: [entityCode.toLowerCase()] })
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  const row = (data ?? [])[0];
  return row ? rowToConnection(row as RapnetConnectionRow) : null;
}

export async function upsertRapnetConnection(
  c: Partial<RapnetConnection> & { id: string; label: string },
): Promise<void> {
  const row = connectionToRow(c);
  /* Route through the service-role save endpoint — after migration 0156 the
   * browser can't INSERT integration_connections or write the secret
   * `credentials` column (the Rapnet client_secret). The route authenticates
   * the caller, enforces entity-scope, merges+preserves the stored secret, and
   * mirrors client_id into the browser-readable `data`. Mirrors the Apple
   * Calendar + IMAP save paths. */
  const res = await fetch("/api/integration-connections/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ row }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error ?? `Save failed (HTTP ${res.status})`);
  }
}

export async function deleteRapnetConnection(id: string): Promise<void> {
  const { error } = await supabase()
    .from("integration_connections")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

/* Routed through resilientChannel's subscribeTable (with a row filter) —
   reconnects + re-fetches on self-hosted Realtime drops, unique channel name
   per call. Filtered to the rapnet row of integration_connections. */
export function subscribeToRapnetConnections(onChange: () => void): () => void {
  return subscribeTable("integration_connections", onChange, {
    filter: "catalog_id=eq.rapnet",
  });
}

/* ────────────────────────────────────────────────────────────────────
   Per-stone Rapnet flags + state
   ──────────────────────────────────────────────────────────────────── */

/* Flip the per-stone Upload-to-Rapnet and/or Confidential flags. Both
   are queryable top-level columns. Resolves the stone by legacy_id
   (the human-readable stock #). */
export async function setStoneRapnetFlags(
  legacyId: string,
  flags: { uploadToRapnet?: boolean; ncFlag?: boolean },
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (flags.uploadToRapnet !== undefined) patch.upload_to_rapnet = flags.uploadToRapnet;
  if (flags.ncFlag !== undefined) patch.nc_flag = flags.ncFlag;
  if (Object.keys(patch).length === 0) return;
  const { error } = await supabase()
    .from("stones")
    .update(patch)
    .eq("legacy_id", legacyId);
  if (error) throw error;
}

/* Patch the stones.data.rapnet sub-blob with new sync state. Reads the
   current data blob, merges, writes back. Single-stone writes during
   sync; not in any hot loop. */
export async function updateStoneRapnetState(
  legacyId: string,
  patch: Partial<RapnetState>,
): Promise<void> {
  const { data, error } = await supabase()
    .from("stones")
    .select("data")
    .eq("legacy_id", legacyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const current = (data.data ?? {}) as Record<string, unknown>;
  const currentRapnet = ((current.rapnet ?? {}) as Record<string, unknown>) as RapnetState;
  const nextRapnet: RapnetState = { ...currentRapnet, ...patch } as RapnetState;
  const { error: e2 } = await supabase()
    .from("stones")
    .update({ data: { ...current, rapnet: nextRapnet } })
    .eq("legacy_id", legacyId);
  if (e2) throw e2;
}

/* Pull every stone for an entity that is currently opted-in to Rapnet
   (regardless of confidential flag or sold status — caller filters on
   the 3-tier rules during sync). */
export async function fetchStonesForRapnetSync(entityCode: string): Promise<unknown[]> {
  const { data, error } = await supabase()
    .from("stones")
    .select("*")
    .eq("entity", entityCode.toLowerCase())
    .eq("upload_to_rapnet", true)
    .is("deleted_at", null)
    .in("kind", ["single-natural", "single-lab"]);
  if (error) throw error;
  return data ?? [];
}

/* Lightweight count for Cockpit / Rapnet card "currently listed" tile. */
export async function countListedStones(entityCode: string): Promise<number> {
  const { count, error } = await supabase()
    .from("stones")
    .select("id", { count: "exact", head: true })
    .eq("entity", entityCode.toLowerCase())
    .eq("upload_to_rapnet", true)
    .eq("nc_flag", false)
    .is("deleted_at", null)
    .in("kind", ["single-natural", "single-lab"]);
  if (error) throw error;
  return count ?? 0;
}
