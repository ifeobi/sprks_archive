/* WhatsApp number — validation + normalisation.
 *
 * Lives in its OWN module (no React import) so BOTH the client (onboarding
 * wizard + Team drawers, via re-export from src/data/users.ts) AND the
 * server route (/api/team/complete-onboarding) can share one definition.
 * `src/data/users.ts` imports React hooks, so a server route can't import
 * from it — keep this leaf dependency-free. */

/** Strip the cosmetic separators people type (spaces, dashes, dots,
 *  parentheses) so `+32 470 12 34 56` and `+32-470-123456` both collapse to
 *  the canonical `+32470123456`. Leaves a leading `+` and digits. */
export function normalizeWhatsApp(raw: string): string {
  return raw.trim().replace(/[\s().\-]/g, "");
}

/** True when `raw` is a plausible international WhatsApp number: a leading
 *  `+`, country code, and 8–15 digits total (E.164 caps at 15). Deliberately
 *  light — we're not verifying the number exists, just that it's well-formed
 *  enough to dial. Empty / missing fails (the wizard makes it required). */
export function isValidWhatsApp(raw: string | undefined | null): boolean {
  if (!raw) return false;
  return /^\+\d{8,15}$/.test(normalizeWhatsApp(raw));
}
