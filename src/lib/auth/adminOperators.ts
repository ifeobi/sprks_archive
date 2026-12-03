/** Server-safe admin check for the team-provisioning routes.
 *
 *  DERIVED from the roster's accessTier in src/data/users.seed.ts — so it can
 *  never drift from the roster the way a hand-maintained list did. The seed is
 *  server-safe (no React imports); src/data/users.ts itself is NOT (it pulls the
 *  override-store hooks), so server routes / RSC contexts import THIS module, not
 *  the roster directly. When the roster moves to the DB this becomes a
 *  profiles/app_metadata lookup. */

import { usersData } from "@/data/users.seed";

/** accessTier values that may administer the team. */
const ADMIN_TIERS: ReadonlySet<string> = new Set(["super-admin", "admin"]);

/** Operator ids allowed to administer the team — every roster member whose
 *  accessTier is admin / super-admin. Today that is SIX: u-ben, u-ife, u-mihai,
 *  u-jan, u-jun, u-charlotte. It is roster-DERIVED, so adding an admin to the
 *  roster silently widens it.
 *
 *  Do NOT reach for this as a stand-in for a database write gate. Some gates are
 *  deliberately narrower than "an admin" — e.g. recording an auto-refill
 *  attestation, which the DB restricts to two operators
 *  (AUTO_REFILL_ATTEST_OPERATOR_IDS in src/logic/phone/autoRefillState.ts). A
 *  stale "today: u-ben, u-ife" note here is exactly how that pair drifted apart
 *  and put four admins in front of a button that always failed. */
export const ADMIN_OPERATOR_IDS: ReadonlySet<string> = new Set(
  usersData.filter((u) => ADMIN_TIERS.has(u.accessTier)).map((u) => u.id),
);

export function isAdminOperator(operatorId: string | null | undefined): boolean {
  return !!operatorId && ADMIN_OPERATOR_IDS.has(operatorId);
}
