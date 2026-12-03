/** Shared auth → operator-id resolution. Used by the server
 *  (operatorIdentity.server.ts) and the client (useCurrentOperatorId +
 *  productionStore + UI) to resolve who is currently signed in.
 *
 *  IDENTITY MODEL (2026-06-12): the authoritative link is
 *  `app_metadata.operator_id`, set SERVER-SIDE (service-role) at
 *  provisioning / backfill. It is keyed on the auth USER (so it survives
 *  email changes) and is never client-writable, so it can't drift or be
 *  spoofed. Resolve via `resolveOperatorId(email, app_metadata)`.
 *
 *  The login-email map below is the FALLBACK only — for sessions whose
 *  token predates the app_metadata backfill, and the few call sites that
 *  still read the map directly. Keys are lowercased LOGIN emails (Ben logs
 *  in `redacted@example.invalid`, not the `redacted@example.invalid` roster email); we deliberately do
 *  NOT join on the roster display email — it would 403 the real account.
 *  New invites write app_metadata, so this map no longer needs hand-editing
 *  per teammate. */

/* Staging single-operator bridge — OPT-IN, default OFF. Ife signs into staging
   with this personal account and must resolve to his operator "u-ife" or every
   Sprks AI write dies on no_operator_for_account. This alias authorizes that Gmail
   AS the u-ife super-admin for server-side agent actions, so it MUST NOT be live
   on dev/prod. It is
   gated behind NEXT_PUBLIC_SPRKS_STAGING_OPERATOR_BRIDGE, which only the staging
   deploy sets; with it unset (dev/prod) the account correctly resolves to
   no_operator_for_account. */
const STAGING_OPERATOR_BRIDGE =
  process.env.NEXT_PUBLIC_SPRKS_STAGING_OPERATOR_BRIDGE === "1";

/* Real current LOGIN emails → operator id (fallback resolution). The team
   signs in with personal addresses; the old @company addresses bounce on
   reset and are NOT logins. Mirrored into app_metadata.operator_id by the
   2026-06-12 backfill, which is the authoritative source. */
export const AUTH_EMAIL_TO_OPERATOR: Readonly<Record<string, string>> = {
  "redacted@example.invalid": "u-ben",
  ...(STAGING_OPERATOR_BRIDGE ? { "redacted@example.invalid": "u-ife" } : {}),
  "redacted@example.invalid": "u-dima",
  "redacted@example.invalid": "u-jun",
  "redacted@example.invalid": "u-asma",
  "redacted@example.invalid": "u-laurent",
};

/** Auth app_metadata we read for identity. `operator_id` is set server-side
 *  (service-role) — never client-writable — so it is the authoritative,
 *  drift-proof identity link, keyed on the auth user. */
export type OperatorAppMetadata =
  | { operator_id?: string | null; [key: string]: unknown }
  | null
  | undefined;

/** Resolve the operator id for an authenticated user. Prefers the server-set
 *  app_metadata.operator_id (authoritative; survives email changes); falls
 *  back to the login-email map for tokens that predate the backfill. Returns
 *  null when the account maps to no operator (e.g. Ife — backend only). */
export function resolveOperatorId(
  email: string | null | undefined,
  appMetadata?: OperatorAppMetadata,
): string | null {
  const fromMeta = appMetadata?.operator_id;
  if (fromMeta) return fromMeta;
  const key = (email ?? "").trim().toLowerCase();
  return (key && AUTH_EMAIL_TO_OPERATOR[key]) || null;
}
