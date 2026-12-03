/* AG Board API client — SPRKS reads freelancer hours from AG Board.
 *
 * Per brief: src/docs/briefs/payroll-via-ag-board-api.md
 *
 * SPRKS is pure money/contract for HR. The builder cockpit (AG Board)
 * owns every project's work + the Hubstaff connection + the
 * cross-project burn. SPRKS only consumes one slice: per-person hours
 * for the periods it needs to pay against an invoice.
 *
 * One global connection record in `integration_connections`
 * (catalog_id='ag-board') holds the API base URL + a service token
 * (stored on the row's `credentials` jsonb blob alongside other
 * connection credentials).
 *
 * Honest stub: until AG Board's API ships, every function returns the
 * "not connected" shape — never a fabricated number, never a fake
 * success. When AG Board lands, fill in the real fetch calls inside
 * the `c.connected === true` branch in each function. The shape that
 * the pay drawer + billing ledger consume stays stable.
 */

"use client";

import { supabase, supabaseConfigured } from "@/lib/supabase/client";

const AG_BOARD_CATALOG_ID = "ag-board";

/* ─── Connection lookup ──────────────────────────────────────────── */

type Resolved =
  | { connected: false; reason: string }
  | { connected: true; baseUrl: string; serviceToken: string };

/** Resolve the live AG Board connection from Supabase. Returns the
 *  honest "not connected" shape whenever Supabase isn't configured, no
 *  card exists, the card isn't in `connected` status, or the
 *  credentials are incomplete. */
async function resolveConnection(): Promise<Resolved> {
  if (!supabaseConfigured()) {
    return { connected: false, reason: "Supabase not configured" };
  }
  const { data, error } = await supabase()
    .from("integration_connections")
    .select("status, data")
    .eq("catalog_id", AG_BOARD_CATALOG_ID)
    .limit(1)
    .maybeSingle();
  if (error || !data) {
    return {
      connected: false,
      reason: "AG Board card not yet added in Settings → Integrations",
    };
  }
  if (data.status !== "connected") {
    return {
      connected: false,
      reason: `AG Board card is ${data.status ?? "draft"}`,
    };
  }
  /* The service token is a SECRET — after migration 0156 it lives in the
     service-role-only `credentials` column and is never readable by the
     browser. The browser only sees the non-secret mirror in `data` (baseUrl +
     has_secret). When AG Board's API ships, the token-bearing call MUST run in
     a server route (service-role read), not here. */
  const blob = (data.data ?? {}) as Record<string, unknown>;
  const baseUrl = typeof blob.baseUrl === "string" ? blob.baseUrl : "";
  const hasToken = blob.has_secret === true;
  if (!baseUrl || !hasToken) {
    return {
      connected: false,
      reason: "AG Board card has no base URL or service token",
    };
  }
  /* Even with a fully populated card, AG Board's API isn't live yet —
     honest until that ships. When it does, call it from a SERVER route (the
     browser can't read the service token); replace this with that round-trip. */
  return {
    connected: false,
    reason: "AG Board API not yet live",
  };
}

/* ─── Public surface ─────────────────────────────────────────────── */

/** Hours record for one person across a billing window. */
export type AGBoardMemberHours = {
  personId: string;
  hours: number;
  activityPct: number | null;
  source: "ag-board";
};

/** Fetch tracked hours for a set of personIds across [from, to] inclusive
 *  (both dates ISO `YYYY-MM-DD`). Returns `null` when AG Board isn't
 *  connected — callers render the honest "AG Board not connected"
 *  state. Never fabricates rows. */
export async function fetchMemberHours(
  personIds: string[],
  from: string,
  to: string,
): Promise<AGBoardMemberHours[] | null> {
  void personIds;
  void from;
  void to;
  const c = await resolveConnection();
  if (!c.connected) return null;
  /* When AG Board's API exists, replace with a POST:
   *
   *   const res = await fetch(`${c.baseUrl}/members/hours`, {
   *     method: "POST",
   *     headers: {
   *       "content-type": "application/json",
   *       authorization: `Bearer ${c.serviceToken}`,
   *     },
   *     body: JSON.stringify({ personIds, from, to }),
   *   });
   *   if (!res.ok) return null;
   *   return (await res.json()) as AGBoardMemberHours[];
   */
  return null;
}

/** SPRKS ↔ AG Board member-id mapping. AG Board may expose the
 *  underlying Hubstaff id for parity-checking; SPRKS never reads it. */
export type AGBoardMemberMapping = {
  personId: string;
  agBoardMemberId: string;
  hubstaffMemberId?: string;
};

/** Resolve a SPRKS personId to its AG Board member id. Returns `null`
 *  when AG Board isn't connected. Used by the pay drawer if SPRKS
 *  needs to label a row with the AG Board identifier (e.g. for a
 *  jump-out link), never to write back to AG Board. */
export async function fetchMemberByContact(
  personId: string,
): Promise<AGBoardMemberMapping | null> {
  void personId;
  const c = await resolveConnection();
  if (!c.connected) return null;
  /* When AG Board's API exists, replace with:
   *
   *   const res = await fetch(`${c.baseUrl}/members/lookup`, {
   *     method: "POST",
   *     headers: {
   *       "content-type": "application/json",
   *       authorization: `Bearer ${c.serviceToken}`,
   *     },
   *     body: JSON.stringify({ personId }),
   *   });
   *   if (!res.ok) return null;
   *   return (await res.json()) as AGBoardMemberMapping;
   */
  return null;
}

/** Connection-health check used by the Integrations card's Test
 *  button. Honest until AG Board ships its API. */
export type AGBoardConnectionTest =
  | { connected: false; reason: string }
  | { connected: true };

export async function testConnection(): Promise<AGBoardConnectionTest> {
  const c = await resolveConnection();
  if (!c.connected) return { connected: false, reason: c.reason };
  return { connected: true };
}
