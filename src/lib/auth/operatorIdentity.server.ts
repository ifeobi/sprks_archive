/* ═══ operatorIdentity.server — who is this request acting AS? ═══

   Server-only. Turns the AUTHENTICATED Supabase session into the app's
   operator id (e.g. "u-ben"). Identity comes from the session cookie —
   NEVER from a client-supplied ?operatorId= or body.actingOperatorId. That
   was an IDOR: a logged-in operator could read another's AI chat history or
   make the agent act AS them simply by passing the other id. The client may
   still SEND an operator id, but the server treats it as a claim to verify
   against the session, not as authorization.

   ── IDENTITY MODEL (2026-06-12) ──
   operator_id is now carried on the auth user's `app_metadata.operator_id`,
   set SERVER-SIDE (service-role) at provisioning / backfill. It is keyed on
   the auth user (survives email changes) and is never client-writable, so a
   logged-in user cannot spoof it. resolveOperatorId() reads it from the
   verified session, falling back to the login-email map (operatorMap.ts) for
   tokens that predate the backfill. See briefs/team-onboarding-user-management.md. */

import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { resolveOperatorId, type OperatorAppMetadata } from "@/lib/auth/operatorMap";

/** PURE email-only bridge — unit-testable without Supabase or Next. Returns
 *  the operator id for a login email, or null. The session path below also
 *  passes app_metadata (the authoritative server-set link). */
export function operatorIdForAuthEmail(
  email: string | null | undefined,
): string | null {
  return resolveOperatorId(email);
}

export type OperatorIdentity =
  | { ok: true; operatorId: string; email: string; authUserId: string }
  | { ok: false; status: 401 | 403 | 503; error: string };

/** A verified auth session (any signed-in user), or a typed auth failure.
 *  Internal — the building block shared by the two public gates below. */
type VerifiedSession =
  | { ok: true; email: string; authUserId: string; appMetadata: OperatorAppMetadata }
  | { ok: false; status: 401 | 503; error: string };

/** Turn the request's Supabase session cookie into a verified user.
 *  - 503 when Supabase env isn't wired.
 *  - 401 when there is no signed-in user.
 *  Does NOT resolve or require an operator — the caller decides whether it
 *  needs one (resolveOperatorFromSession does; requireAuthedUser does not). */
async function verifySession(): Promise<VerifiedSession> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return { ok: false, status: 503, error: "not_configured" };
  }

  const cookieStore = await cookies();
  const sb = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll() {
        /* read-only on server route */
      },
    },
  });

  const { data, error } = await sb.auth.getUser();
  if (error || !data?.user) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  return {
    ok: true,
    email: data.user.email ?? "",
    authUserId: data.user.id,
    appMetadata: data.user.app_metadata,
  };
}

/** Resolve the operator id from the request's Supabase session cookie.
 *  - 503 when Supabase env isn't wired.
 *  - 401 when there is no signed-in user.
 *  - 403 when the signed-in account maps to no operator.
 *  - ok  with the authoritative operatorId otherwise.
 *  Use on routes that ACT AS the operator (writes, agent actions, contacting a
 *  third party). For read-only data any signed-in user is enough — use
 *  requireAuthedUser instead, so accounts that map to no operator (e.g. Ife)
 *  aren't 403'd out of plain reads. */
export async function resolveOperatorFromSession(): Promise<OperatorIdentity> {
  const s = await verifySession();
  if (!s.ok) return s;

  const operatorId = resolveOperatorId(s.email, s.appMetadata);
  if (!operatorId) {
    return { ok: false, status: 403, error: "no_operator_for_account" };
  }

  return {
    ok: true,
    operatorId,
    email: s.email.toLowerCase(),
    authUserId: s.authUserId,
  };
}

export type AuthedSession =
  | { ok: true; email: string; authUserId: string }
  | { ok: false; status: 401 | 403 | 503; error: string };

/** True when the verified session belongs to a STOREFRONT BUYER, not staff.
 *  Buyers are minted with app_metadata.role = "buyer" and never an operator_id
 *  (storefrontAuth.server.ts). The marker is server-set (service-role) and not
 *  client-writable, so it is trustworthy for authorization — same trust basis
 *  as operator_id. Since buyers now hold real Supabase auth accounts, "any
 *  authenticated user" is no longer "staff only"; this splits the two.
 *
 *  operator_id WINS: if the account carries an operator_id it is staff, even if
 *  a legacy role:"buyer" lingers (the team-invite promotion path merges
 *  operator_id onto an existing storefront account without clearing role, so a
 *  promoted operator would otherwise be wrongly 403'd out of staff routes). */
export function isBuyerSession(appMetadata: OperatorAppMetadata): boolean {
  if (appMetadata?.operator_id) return false;
  return (appMetadata as { role?: unknown }).role === "buyer";
}

/** Require an authenticated Supabase STAFF user — any signed-in account that is
 *  NOT a storefront buyer. Does NOT require the account to map to an operator,
 *  so a non-operator teammate (e.g. Ife — backend-only, viewers/drivers, or
 *  teammates before the app_metadata backfill) is allowed, but an external
 *  auction buyer is 403'd. Use on read / query / staff-action endpoints that
 *  must be closed to anonymous callers AND to buyers — e.g. routes that spend a
 *  shared upstream API key, read licensed pricing, or touch workspace-internal
 *  data. Returns 401 (no session) / 403 (buyer) / 503 (env). Operator identity
 *  only matters when acting AS someone; resolveOperatorFromSession adds that. */
export async function requireAuthedUser(): Promise<AuthedSession> {
  const s = await verifySession();
  if (!s.ok) return s;
  if (isBuyerSession(s.appMetadata)) {
    return { ok: false, status: 403, error: "staff_only" };
  }
  return { ok: true, email: s.email.toLowerCase(), authUserId: s.authUserId };
}

export type OperatorBearerIdentity =
  | { ok: true; operatorId: string; userId: string; email: string }
  | { ok: false; response: NextResponse };

/** Bearer-token sibling of resolveOperatorFromSession, for routes the BROWSER
 *  calls with an explicit `Authorization: Bearer <access-token>` (not the
 *  session cookie). Verifies the token AND that the account maps to an operator
 *  — so a merely-authenticated, non-operator account (e.g. Ife — backend-only,
 *  or a future storefront login) is 403'd, not allowed through. Use on routes
 *  that ACT AS / reveal a third party's data (payout IBANs, money booking).
 *  Operator id comes from the verified session's app_metadata.operator_id
 *  (server-set, not client-writable) or the login-email map. */
export async function resolveOperatorFromBearer(req: Request): Promise<OperatorBearerIdentity> {
  const auth = req.headers.get("authorization") ?? req.headers.get("Authorization");
  if (!auth || !auth.toLowerCase().startsWith("bearer ")) {
    return { ok: false, response: NextResponse.json({ error: "missing_bearer_token" }, { status: 401 }) };
  }
  const token = auth.slice(7).trim();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return { ok: false, response: NextResponse.json({ error: "supabase_env_missing" }, { status: 500 }) };
  }
  const supa = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await supa.auth.getUser();
  if (error || !data.user) {
    return { ok: false, response: NextResponse.json({ error: "invalid_token", detail: error?.message }, { status: 401 }) };
  }
  const metaOperator = (data.user.app_metadata as { operator_id?: string } | undefined)?.operator_id;
  const operatorId = metaOperator || operatorIdForAuthEmail(data.user.email);
  if (!operatorId) {
    return { ok: false, response: NextResponse.json({ error: "not_an_operator" }, { status: 403 }) };
  }
  return { ok: true, operatorId, userId: data.user.id, email: (data.user.email ?? "").toLowerCase() };
}

/** Build the request's RLS-scoped Supabase client — cookie-bound, anon key,
 *  so every query runs AS the signed-in operator and the per-company +
 *  dual-book (red/blue) RLS applies. Returns null when Supabase env isn't
 *  wired (caller then falls back to service-role = legacy behaviour).
 *
 *  /api/agent hands this to runWithAgentDb() so Sprks AI's data reads/writes
 *  go through the operator's wall instead of the service-role bypass — the
 *  fix for the 2026-06-22 cross-entity + red leak. Same client shape
 *  verifySession() builds; kept separate so it can be used without forcing an
 *  auth.getUser() round-trip at every call site. */
export async function createRlsScopedClient(): Promise<SupabaseClient | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll() {
        /* read-only on server route */
      },
    },
  });
}

/** Bearer sibling of resolveOperatorEntities — the operator's entity scope read from the
 *  DB's own current_user_entities() using an EXPLICIT `Authorization: Bearer` token (the
 *  auction/consignor money routes authenticate by bearer, not the session cookie). Same
 *  fail-closed contract: returns [] on missing token / env / RPC error, so the caller
 *  denies. Use to confine a bearer-authenticated SERVICE-ROLE money action to the caller's
 *  own companies. */
export async function resolveOperatorEntitiesFromBearer(req: Request): Promise<string[]> {
  const auth = req.headers.get("authorization") ?? req.headers.get("Authorization");
  if (!auth || !auth.toLowerCase().startsWith("bearer ")) return [];
  const token = auth.slice(7).trim();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return [];
  const supa = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await supa.rpc("current_user_entities");
  if (error) return [];
  return Array.isArray(data) ? (data as unknown[]).map((e) => String(e).toLowerCase()) : [];
}

/** The signed-in operator's entity scope (brand-expanded: br/oj/gd plus the OJ
 *  brands aa/aj/hd/au and br→sd), read from the SAME source the DB's own RLS
 *  scopes on — current_user_entities() (0040, SECURITY DEFINER, keyed on
 *  auth.uid()) via the cookie-bound client. Authoritative + RLS-safe.
 *
 *  Fail-closed: returns [] on any missing env, RPC error, or profile-less caller
 *  (current_user_entities() itself returns {} for an account with no profiles
 *  row). The caller then denies — use this to gate a SERVICE-ROLE write (which
 *  bypasses RLS) to the operator's own companies, so a service-role bypass can't
 *  book another entity's goods. Mirrors callerEntityOwnsConnection in the worker
 *  route. */
export async function resolveOperatorEntities(): Promise<string[]> {
  const sb = await createRlsScopedClient();
  if (!sb) return [];
  const { data, error } = await sb.rpc("current_user_entities");
  if (error) return [];
  /* Lowercase so the membership check is case-insensitive against a lead's entity
     (also lowercased): the RLS value space is lowercase by convention, but a
     future uppercase data-entry quirk must not wrongly 403 a legitimate operator. */
  return Array.isArray(data) ? (data as unknown[]).map((e) => String(e).toLowerCase()) : [];
}
