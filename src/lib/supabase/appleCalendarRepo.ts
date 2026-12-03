/* Apple Calendar (CalDAV) repository.
 * Per briefs/appointments-workflow-anchored.md §4.9 (CalDAV connect path)
 * + ops-and-settings integration-connections pattern (mirrors Rapnet).
 *
 * Stores ONE row per operator's iCloud connection in the shared
 * `integration_connections` table (catalog_id='apple-calendar'). Apple
 * offers no third-party OAuth for iCloud calendars, so the operator
 * generates an app-specific password at appleid.apple.com and pastes
 * it into the connect drawer — same trust model as Rapnet's
 * client_id/secret.
 *
 * The password is stored encrypted-at-rest via credCrypto when
 * SPRKS_CRED_KEY is set on the server (no-op until then — same
 * graceful-degrade pattern as Rapnet + IMAP).
 */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { INTEGRATION_CONNECTIONS_PUBLIC_COLS } from "@/lib/supabase/operationsRepo";

export type AppleCalendar = {
  url: string;
  displayName: string;
  ctag?: string;
};

export type AppleCalendarRow = {
  id: string;
  catalog_id: string;
  entity_id: string | null;
  label: string;
  status: "connected" | "disconnected" | "error";
  notes: string | null;
  credentials: Record<string, unknown>;
  last_tested_at: string | null;
  data: Record<string, unknown>;
  ownership_user_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type AppleCalendarConnection = {
  id: string;
  /** Free-text nickname (e.g. "Ben — BR/OJ office calendar"). */
  label: string;
  status: "connected" | "disconnected" | "error";
  /** Entity short code the operator binds this connection to (drives the
   *  default entity for OUT-pushed events). Null for personal/global. */
  ownerEntity: string | null;
  /** Who owns a PERSONAL connection (stamped from the verified session on
   *  save). A personal calendar belongs to this user ONLY — the unified card
   *  uses this to avoid folding another operator's personal calendar into the
   *  current user's account (the table is readable by every operator). */
  ownershipUserId: string | null;
  /** Fallback owner for legacy rows created before ownership stamping. */
  createdBy: string | null;
  /** Apple ID (iCloud email). Displayed; never the password. */
  appleId: string | undefined;
  /** Stored only as a redacted indicator — the real password lives in
   *  the encrypted `credentials.app_password` blob. */
  hasPassword: boolean;
  /** Last Test connection run. */
  lastTestedAt: string | null;
  lastTestStatus: "ok" | "error" | undefined;
  lastTestError: string | undefined;
  /** Calendars discovered by the last Test (cached). Operator picks ONE
   *  to be the SPRKS sync target (OUT pushes + IN ghost-block source). */
  calendars: AppleCalendar[];
  /** Currently-selected calendar URL (the one we sync). */
  selectedCalendarUrl: string | undefined;
  /** Last successful sync run timestamp + summary counts. */
  lastSyncAt: string | null;
  lastSyncSummary: { pushed: number; pulled: number; ts: string } | undefined;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

function rowToConnection(row: AppleCalendarRow): AppleCalendarConnection {
  const blob = (row.data ?? {}) as Record<string, unknown>;
  const calendars = Array.isArray(blob.calendars)
    ? (blob.calendars as Array<Record<string, unknown>>)
        .filter((c) => typeof c.url === "string" && typeof c.displayName === "string")
        .map((c) => ({
          url: c.url as string,
          displayName: c.displayName as string,
          ctag: typeof c.ctag === "string" ? c.ctag : undefined,
        }))
    : [];
  const summaryRaw = blob.last_sync_summary as
    | { pushed?: number; pulled?: number; ts?: string }
    | undefined;
  const summary =
    summaryRaw &&
    typeof summaryRaw.pushed === "number" &&
    typeof summaryRaw.pulled === "number" &&
    typeof summaryRaw.ts === "string"
      ? { pushed: summaryRaw.pushed, pulled: summaryRaw.pulled, ts: summaryRaw.ts }
      : undefined;
  return {
    id: row.id,
    label: row.label,
    status: row.status,
    ownerEntity: row.entity_id,
    ownershipUserId: typeof row.ownership_user_id === "string" ? row.ownership_user_id : null,
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    /* Non-secret config now lives in the browser-readable `data` mirror
       (migration 0156); the secret `credentials` column is not selected. */
    appleId:
      typeof blob.apple_id === "string" ? (blob.apple_id as string) : undefined,
    hasPassword: blob.has_secret === true,
    lastTestedAt: row.last_tested_at,
    lastTestStatus:
      blob.last_test_status === "ok" || blob.last_test_status === "error"
        ? (blob.last_test_status as "ok" | "error")
        : undefined,
    lastTestError:
      typeof blob.last_test_error === "string" ? blob.last_test_error : undefined,
    calendars,
    selectedCalendarUrl:
      typeof blob.selected_calendar_url === "string"
        ? (blob.selected_calendar_url as string)
        : undefined,
    lastSyncAt: typeof blob.last_sync_at === "string" ? blob.last_sync_at : null,
    lastSyncSummary: summary,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function connectionToRow(
  c: Partial<AppleCalendarConnection> & { id: string; label: string } & {
    /** Plaintext app-password passed in by the drawer when the operator
     *  set/replaced it. The repo stores it as-is (and the server-side
     *  test endpoint re-encrypts via credCrypto on its own read path —
     *  same as Rapnet). Pass undefined to leave a stored password
     *  untouched. */
    appPassword?: string;
  },
): Partial<AppleCalendarRow> {
  const credentials: Record<string, unknown> = {};
  if (c.appleId !== undefined) credentials.apple_id = c.appleId;
  if (c.appPassword !== undefined) credentials.app_password = c.appPassword;
  const data: Record<string, unknown> = {};
  if (c.calendars) data.calendars = c.calendars;
  if (c.selectedCalendarUrl !== undefined) data.selected_calendar_url = c.selectedCalendarUrl;
  if (c.lastTestStatus) data.last_test_status = c.lastTestStatus;
  if (c.lastTestError !== undefined) data.last_test_error = c.lastTestError;
  if (c.lastSyncAt !== undefined) data.last_sync_at = c.lastSyncAt;
  if (c.lastSyncSummary) data.last_sync_summary = c.lastSyncSummary;
  return {
    id: c.id,
    catalog_id: "apple-calendar",
    entity_id: c.ownerEntity ?? null,
    label: c.label,
    status: c.status ?? "disconnected",
    notes: c.notes ?? null,
    /* Only include credentials when we have something to write; an empty
       object would clobber a stored password. */
    ...(Object.keys(credentials).length > 0 ? { credentials } : {}),
    last_tested_at: c.lastTestedAt ?? null,
    data,
  };
}

export function newAppleCalendarConnectionId(): string {
  return `conn-apple-cal-${Math.random().toString(36).slice(2, 10)}`;
}

export async function listAppleCalendarConnections(): Promise<AppleCalendarConnection[]> {
  const { data, error } = await supabase()
    .from("integration_connections")
    .select(INTEGRATION_CONNECTIONS_PUBLIC_COLS)
    .eq("catalog_id", "apple-calendar")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToConnection(r as AppleCalendarRow));
}

export async function getAppleCalendarConnection(
  id: string,
): Promise<AppleCalendarConnection | null> {
  const { data, error } = await supabase()
    .from("integration_connections")
    .select(INTEGRATION_CONNECTIONS_PUBLIC_COLS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToConnection(data as AppleCalendarRow) : null;
}

/** Find the Apple Calendar connection for a given entity (used by the
 *  CalDAV client to pick which calendar to push an OUT event to). */
export async function getAppleCalendarForEntity(
  entityCode: string,
): Promise<AppleCalendarConnection | null> {
  const { data, error } = await supabase()
    .from("integration_connections")
    .select(INTEGRATION_CONNECTIONS_PUBLIC_COLS)
    .eq("catalog_id", "apple-calendar")
    .eq("entity_id", entityCode.toLowerCase())
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  const row = (data ?? [])[0];
  return row ? rowToConnection(row as AppleCalendarRow) : null;
}

export async function upsertAppleCalendarConnection(
  c: Partial<AppleCalendarConnection> & { id: string; label: string } & {
    appPassword?: string;
  },
): Promise<void> {
  const row = connectionToRow(c);
  /* Route through the server save endpoint so the app-specific password
   * is encrypted at rest before it reaches Supabase. SPRKS_CRED_KEY is a
   * server-only env var, so a direct client upsert here would store the
   * iCloud password in plaintext — readable by every authenticated
   * operator. The route also authenticates the caller, merges credentials
   * server-side, and encrypts the secret. Mirrors patchConnection's
   * password path in src/data/integrations.ts. */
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

export async function deleteAppleCalendarConnection(id: string): Promise<void> {
  const { error } = await supabase()
    .from("integration_connections")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

/** Flip a calendar connection's sync on/off WITHOUT touching the stored
 *  credential (status-only update — the password + selected calendar stay).
 *  "off" = set disconnected (stops pull/push, keeps the login); turning back
 *  "on" should re-test the credential (POST /test) rather than blind-flip, so
 *  callers use this only for the OFF direction. */
export async function setAppleCalendarStatus(
  id: string,
  status: AppleCalendarConnection["status"],
): Promise<void> {
  const { error } = await supabase()
    .from("integration_connections")
    .update({ status })
    .eq("id", id);
  if (error) throw error;
}

/* Routed through resilientChannel's subscribeTable (with a row filter) —
   reconnects + re-fetches on self-hosted Realtime drops, unique channel name
   per call. Filtered to the apple-calendar row of integration_connections. */
export function subscribeToAppleCalendarConnections(onChange: () => void): () => void {
  return subscribeTable("integration_connections", onChange, {
    filter: "catalog_id=eq.apple-calendar",
  });
}

/* ── Phase 1: reuse the saved Apple Contacts login for a PERSONAL calendar ──
   These hit the dedicated reuse-login route. The whole point is that the
   app-specific password NEVER comes to the browser: the server reads the
   stored Contacts credential, runs the CalDAV test, and writes the personal
   row itself. The client only learns the Apple ID + the calendar names. Reuse
   is offered for the signed-in user's OWN personal calendar ONLY — an
   entity-bound calendar always requires its own explicit credential (enforced
   server-side too). */

const REUSE_ENDPOINT = "/api/integration-connections/apple-calendar/reuse-login";

export type AppleReuseTestResult = {
  status: "connected" | "error";
  appleId?: string;
  calendars: AppleCalendar[];
  reason?: string;
};

/** Does this user have a saved Apple login the calendar can reuse? Fails soft
    to unavailable so a backend hiccup just hides the shortcut. */
export async function checkAppleReuseAvailability(): Promise<{
  available: boolean;
  appleId?: string;
}> {
  try {
    const res = await fetch(REUSE_ENDPOINT, { method: "GET" });
    if (!res.ok) return { available: false };
    const json = (await res.json().catch(() => ({}))) as {
      available?: boolean;
      appleId?: string;
    };
    return { available: !!json.available, appleId: json.appleId };
  } catch {
    return { available: false };
  }
}

/** Run the CalDAV test using the stored Contacts credential (server-side).
    No row is written — the connection is created only on reuseSaveAppleLogin. */
export async function reuseTestAppleLogin(): Promise<AppleReuseTestResult> {
  const res = await fetch(REUSE_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "test" }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    status?: "connected" | "error";
    appleId?: string;
    calendars?: AppleCalendar[];
    reason?: string;
    error?: string;
  };
  if (!res.ok) {
    return {
      status: "error",
      appleId: json.appleId,
      calendars: [],
      reason: json.error ?? json.reason ?? `HTTP ${res.status}`,
    };
  }
  return {
    status: json.status === "connected" ? "connected" : "error",
    appleId: json.appleId,
    calendars: json.calendars ?? [],
    reason: json.reason,
  };
}

/** Persist the personal calendar connection using the reused login. The server
    re-reads + re-encrypts the credential, re-confirms the chosen calendar, and
    forces personal scope — the browser never carries the password. */
export async function reuseSaveAppleLogin(args: {
  id: string;
  label: string;
  selectedCalendarUrl: string;
}): Promise<void> {
  const res = await fetch(REUSE_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "save", ...args }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error ?? `Save failed (HTTP ${res.status})`);
  }
}
