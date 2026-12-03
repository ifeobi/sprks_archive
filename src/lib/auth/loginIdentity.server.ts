/** Server-only: turn what someone TYPED into the sign-in box into the email
 *  GoTrue can authenticate — and nothing else.
 *
 *  This module is the whole reason usernames are safe. The lookup runs under
 *  the service key, where the login map is readable; it never leaves this
 *  process boundary. A caller gets an email or `null`, and MUST NOT let the
 *  difference show: "no such username" and "wrong password" are the same
 *  answer to the outside world.
 *
 *  Never import this from client code — it reads SUPABASE_SERVICE_ROLE_KEY. */

import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { looksLikeEmail, validateUsername } from "@/lib/auth/username";

/** Service-role client, or null when Supabase env isn't wired. Non-persisting:
 *  nothing about a caller's session may survive on the server. */
export function serviceRoleClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Anon-key client for the public GoTrue calls we make server-side (password
 *  grant, recovery mail). Non-persisting for the same reason. */
export function anonAuthClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** The bucket key an identifier is rate-limited under. Normalized so casing
 *  variants can't each get their own budget. Never logged. */
export function throttleKeyFor(identifier: string): string {
  const trimmed = (identifier ?? "").trim();
  return looksLikeEmail(trimmed)
    ? trimmed.toLowerCase()
    : trimmed.normalize("NFKC").trim().toLowerCase();
}

/** Resolve a typed identifier to the email GoTrue should authenticate.
 *
 *  - Contains "@" → it's an email; hand it back trimmed + lowercased. We do NOT
 *    check that it exists: GoTrue answers that, and asking here would add a
 *    second, differently-timed path to the same question.
 *  - Otherwise → a username: validate, look up the ACTIVE row, return that
 *    account's email.
 *
 *  Returns null for an invalid username, an unknown one, a retired one, or one
 *  whose account has since been deleted. The caller must treat all of those
 *  exactly like a wrong password. */
export async function resolveIdentifierToEmail(identifier: string): Promise<string | null> {
  const raw = (identifier ?? "").trim();
  if (!raw) return null;

  if (looksLikeEmail(raw)) return raw.toLowerCase();

  const check = validateUsername(raw);
  if (!check.ok) return null;

  const admin = serviceRoleClient();
  if (!admin) return null;

  const { data, error } = await admin
    .from("login_usernames")
    .select("auth_user_id")
    .eq("username", check.username)
    .is("retired_at", null)
    .not("auth_user_id", "is", null)
    .maybeSingle();
  if (error || !data?.auth_user_id) return null;

  const { data: userData, error: userError } = await admin.auth.admin.getUserById(
    data.auth_user_id as string,
  );
  if (userError || !userData?.user?.email) return null;
  return userData.user.email.toLowerCase();
}

/** The active username on an account, for admin display. */
export async function activeUsernameForAccount(
  admin: SupabaseClient,
  authUserId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from("login_usernames")
    .select("username")
    .eq("auth_user_id", authUserId)
    .is("retired_at", null)
    .maybeSingle();
  if (error || !data) return null;
  return (data.username as string) ?? null;
}

/** True when a username is unavailable — taken, retired, or orphaned by a
 *  deleted account. Every row in the table counts: a retired handle is never
 *  re-issued, so "free" means "no row at all". */
export async function isUsernameTaken(
  admin: SupabaseClient,
  username: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("login_usernames")
    .select("username")
    .eq("username", username)
    .maybeSingle();
  if (error) return true; // fail closed: never call a name free on a read error
  return !!data;
}

/** Every auth account claiming this operator, via the authoritative
 *  app_metadata.operator_id link. Usually one — but not always: u-ben owns
 *  three (a real login plus two verification accounts) and u-dima and u-ife own
 *  two apiece, so "the account for this operator" is a question that genuinely
 *  has several answers. */
export async function accountsForOperator(
  admin: SupabaseClient,
  operatorId: string,
): Promise<User[] | null> {
  const perPage = 1000;
  const matches: User[] = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) return null;
    for (const u of data.users) {
      const meta = (u.app_metadata ?? {}) as { operator_id?: string };
      if (meta.operator_id === operatorId) matches.push(u);
    }
    if (data.users.length < perPage) break;
  }
  return matches;
}

export type OperatorAccountLookup =
  | { ok: true; user: User }
  | { ok: false; reason: "none" | "ambiguous" | "mismatch" | "listing_failed" };

/** Resolve WHICH account a username should attach to.
 *
 *  Never guesses. One candidate → that one. Several → the caller must name the
 *  account (the admin picks it by email in the Team drawer), and the id they
 *  name is re-checked against the operator's own accounts here, so a chosen id
 *  can only ever be one this operator already owned. Picking the first of
 *  several would quietly attach a login credential to whichever account sorted
 *  first — which is precisely how one person ends up signing in as another. */
export async function resolveTargetAccount(
  admin: SupabaseClient,
  operatorId: string,
  requestedAuthUserId?: string,
): Promise<OperatorAccountLookup> {
  const matches = await accountsForOperator(admin, operatorId);
  if (!matches) return { ok: false, reason: "listing_failed" };
  if (matches.length === 0) return { ok: false, reason: "none" };

  if (requestedAuthUserId) {
    const chosen = matches.find((u) => u.id === requestedAuthUserId);
    return chosen ? { ok: true, user: chosen } : { ok: false, reason: "mismatch" };
  }
  if (matches.length > 1) return { ok: false, reason: "ambiguous" };
  return { ok: true, user: matches[0]! };
}
