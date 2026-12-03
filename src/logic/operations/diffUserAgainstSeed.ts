/* ═══ diffUserAgainstSeed — the seed-vs-draft patch for editing a team person ═══
   EditPersonDrawer.handleSave computes a UserOverride patch by diffing the
   cleaned draft against the seed user, then persists only what changed. The
   contactMethods part is subtle: normalizeContactMethods returns FRESH objects,
   so a per-element reference compare would see an untouched list as
   always-changed and freeze a contactMethods override on EVERY save — which then
   permanently shadows any later seed correction. That branchy diff lived inline
   in a 1848-line component with zero unit coverage.

   This module owns the diff as a pure function: plain User in, UserOverride out.
   No React, no store. The 3-store commit (patchUser / setLineRule / setAccessRule)
   stays in the handler — it already models partial-commit honestly (each write is
   server-first awaited and surfaces its own failure without implying rollback). */

import {
  type User,
  type UserOverride,
  getContactMethods,
  normalizeContactMethods,
  deriveContactMirrors,
} from "@/data/users";

/** Identity + the contactMethods-derived mirrors are handled separately. */
const SKIP_KEYS = new Set<keyof User>(["id", "contactMethods", "email", "whatsappNumber"]);

/**
 * Diff a cleaned draft user against its seed and return only the changed fields
 * as a UserOverride (the localStorage override patchUser persists).
 *
 * - Scalar fields: included when `!==` the seed.
 * - Array fields: included when length or any element (by reference) differs.
 * - contactMethods: compared BY VALUE (both normalized) so an untouched list is
 *   correctly seen as unchanged; on a real change, the flat email/whatsapp
 *   mirrors are patched too but ONLY when non-empty (a blanked row never wipes a
 *   stored primary).
 */
export function diffUserAgainstSeed(clean: User, seed: User): UserOverride {
  const patch: UserOverride = {};

  (Object.keys(clean) as Array<keyof User>).forEach((k) => {
    if (SKIP_KEYS.has(k)) return;
    const v = clean[k];
    const sv = seed[k];
    if (Array.isArray(v) && Array.isArray(sv)) {
      if (v.length !== sv.length || v.some((x, i) => x !== sv[i])) {
        (patch as Record<string, unknown>)[k] = v;
      }
    } else if (v !== sv) {
      (patch as Record<string, unknown>)[k] = v;
    }
  });

  const seedMethods = normalizeContactMethods(getContactMethods(seed));
  const cleanMethods = normalizeContactMethods(clean.contactMethods ?? []);
  if (JSON.stringify(seedMethods) !== JSON.stringify(cleanMethods)) {
    patch.contactMethods = cleanMethods;
    const { email, whatsappNumber } = deriveContactMirrors(cleanMethods);
    if (email) patch.email = email;
    if (whatsappNumber) patch.whatsappNumber = whatsappNumber;
  }

  return patch;
}
