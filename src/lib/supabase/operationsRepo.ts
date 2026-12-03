/* Operations repository — policies, personas, flows, stations, routines, config tables.
   Schema: supabase/migrations/0004_operations.sql.
   Generic CRUD helpers over the ~10 config tables. Each follows
   the same { id, label, payload/data jsonb } shape, so we can share
   the wrapper instead of writing 10 separate repos. */

"use client";

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LegacyConfigRow = any;

type OperationsTable =
  | "policies"
  | "policy_overrides"
  | "pricing_overrides"
  | "policy_audit_log"
  | "personas"
  | "flows"
  | "stations"
  | "routines"
  | "notification_rules"
  | "ai_capture_rules"
  | "approval_thresholds"
  | "working_calendars"
  | "integration_connections"
  | "operator_line_access"
  | "operator_access"
  | "roles"
  | "team_users";

/* integration_connections.credentials holds the only real secrets on these
   config tables (IMAP/SMTP password, WhatsApp Baileys session, Rapnet/AG Board
   tokens). After migration 0156 the browser's `authenticated` role has NO
   privilege on that column, so a `select('*')` would 403 the whole fetch.
   Project every column EXCEPT credentials — the browser reads identity/config
   from the `data` mirror instead; secrets only ever move through the
   service-role API routes. */
export const INTEGRATION_CONNECTIONS_PUBLIC_COLS =
  "id, catalog_id, entity_id, label, status, mode, notes, last_tested_at, " +
  "created_at, updated_at, created_by, ownership_kind, ownership_user_id, " +
  "purpose, purposes, email_last_uid, data";

export async function fetchAll(table: OperationsTable): Promise<LegacyConfigRow[]> {
  const projection =
    table === "integration_connections"
      ? INTEGRATION_CONNECTIONS_PUBLIC_COLS
      : "*";
  const { data, error } = await supabase().from(table).select(projection);
  if (error) throw error;
  return data ?? [];
}

/** Cheap emptiness probe — a head-only count, no rows transferred. The
    bootstrap used to answer "is this table empty?" by fetching the WHOLE
    table (7 tables, every boot); this asks the server for a count of at
    most one row instead. NOTE: count is RLS-scoped like any read — same
    visibility the fetchAll would have had, so the decision is unchanged. */
export async function tableHasRows(table: OperationsTable): Promise<boolean> {
  const { count, error } = await supabase()
    .from(table)
    .select("id", { count: "exact", head: true })
    .limit(1);
  if (error) throw error;
  /* Fail CLOSED on an unusable probe: a NULL count means the server didn't
     answer the question (missing count header) — treating that as "empty"
     would let the bootstrap seed into a table whose rows it simply couldn't
     see (the RLS-blinded-zero lesson, CLAUDE.md). A real 0 keeps the same
     trust the old fetchAll-to-count had: visible-empty → seed. */
  if (count == null) throw new Error(`tableHasRows(${table}): count unknown (RLS/header) — refusing to treat as empty`);
  return count > 0;
}

export async function upsertRow(
  table: OperationsTable,
  row: LegacyConfigRow,
  onConflict?: string,
): Promise<void> {
  const q = supabase().from(table);
  const { error } = onConflict
    ? await q.upsert(row, { onConflict })
    : await q.upsert(row);
  if (error) throw error;
}

export async function deleteRow(table: OperationsTable, id: string): Promise<void> {
  const { error } = await supabase().from(table).delete().eq("id", id);
  if (error) throw error;
}

/* Delete-by-natural-key. Used by policy_overrides where the natural key
   is override_key (the canonical "<kind>:<scope>" string), not the uuid
   id. Resolvers reference rows by that string so an id-based delete
   would require an extra fetch. */
export async function deleteByKey(
  table: OperationsTable,
  column: string,
  value: string,
): Promise<void> {
  const { error } = await supabase().from(table).delete().eq(column, value);
  if (error) throw error;
}

/* NOTE: this `subscribeToTable` is the Operations-specific entry point (kept
   for its existing callers + OperationsTable typing). It now delegates to
   resilientChannel's `subscribeTable` — so it reconnects + re-fetches on
   self-hosted Realtime drops instead of dying silently, and inherits the
   unique-channel-name guard (supabase-js dedupes channels by name; calling
   `.on()` on an already-subscribed channel throws "cannot add postgres_changes
   callbacks after subscribe()", which React StrictMode + tab-switch remounts
   triggered in useOperations). Distinct from resilientChannel's lower-level
   `subscribeTable` only by name + the OperationsTable type. */
export function subscribeToTable(
  table: OperationsTable,
  onChange: () => void,
): () => void {
  /* Realtime needs Supabase env. In legacy / no-env dev mode, no-op gracefully
     (mirrors how the async fetch helpers degrade) instead of throwing — a sync
     throw here from an effect crashes the whole shell. Callers keep their
     localStorage-event + polling fallbacks. No effect when env IS wired. */
  if (!supabaseConfigured()) return () => {};
  return subscribeTable(table, onChange);
}

/* Convenience wrappers per table. */

export async function fetchPolicies(): Promise<LegacyConfigRow[]> {
  return fetchAll("policies");
}
export async function upsertPolicy(row: LegacyConfigRow): Promise<void> {
  return upsertRow("policies", row);
}

export async function fetchPersonas(): Promise<LegacyConfigRow[]> {
  return fetchAll("personas");
}
export async function upsertPersona(row: LegacyConfigRow): Promise<void> {
  return upsertRow("personas", row, "legacy_id");
}

export async function fetchFlows(): Promise<LegacyConfigRow[]> {
  return fetchAll("flows");
}
export async function upsertFlow(row: LegacyConfigRow): Promise<void> {
  return upsertRow("flows", row, "legacy_id");
}

export async function fetchStations(): Promise<LegacyConfigRow[]> {
  return fetchAll("stations");
}
export async function upsertStation(row: LegacyConfigRow): Promise<void> {
  return upsertRow("stations", row);
}

export async function fetchRoutines(): Promise<LegacyConfigRow[]> {
  return fetchAll("routines");
}
export async function upsertRoutine(row: LegacyConfigRow): Promise<void> {
  return upsertRow("routines", row, "legacy_id");
}
