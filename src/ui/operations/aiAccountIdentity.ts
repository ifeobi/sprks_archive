/* Which Anthropic account Sprks AI runs on — the one-line answer, derived once.
 *
 * Why (brief `ai-usage-visibility.md` §1): the wallet card said "Connected ·
 * key ••••tail" and nothing else. On a machine with four Claude logins that
 * never answered the actual question — WHICH subscription is being spent. The
 * same line has to read identically on the wallet card and on System status,
 * so the derivation lives here, pure, instead of being re-typed on two screens.
 *
 * Pure + dependency-free: no React, no client imports, unit-testable directly.
 * It renders DISPLAY strings only — an email or a typed label. A credential (or
 * any part of one) must never reach this module.
 */

export type AccountIdentityInput = {
  effectiveMode: "api" | "subscription" | "codex" | null;
  planLabel?: string | null;
  accountEmail?: string | null;
  accountLabel?: string | null;
};

/** The plan's own name, only when it adds information. "subscription" / "api"
 *  are placeholder stamps, not plan names — they would read "Claude
 *  subscription — flat subscription". A real label that already begins with
 *  "Claude" is not prefixed again. */
export function planPhrase(planLabel: string | null | undefined): string | null {
  const plan = (planLabel ?? "").trim();
  if (!plan) return null;
  const lower = plan.toLowerCase();
  if (lower === "subscription" || lower === "api") return null;
  return /^claude\b/i.test(plan) ? plan : `Claude ${plan}`;
}

/** The account we can honestly name: the profile email if the token gave one,
 *  else the label an admin typed once. Null = we do not know, and the card asks
 *  instead of guessing. */
export function accountName(info: AccountIdentityInput | null): string | null {
  const email = info?.accountEmail?.trim();
  if (email) return email;
  const label = info?.accountLabel?.trim();
  return label ? label : null;
}

/** The full line for subscription mode: "Runs on ben@… · Claude Max — flat
 *  subscription". Null on the pay-per-use wallet (the card keeps its own API
 *  copy there) and null while the account is unknown. */
export function accountIdentityLine(info: AccountIdentityInput | null): string | null {
  if (!info || info.effectiveMode !== "subscription") return null;
  const who = accountName(info);
  if (!who) return null;
  const plan = planPhrase(info.planLabel);
  return plan
    ? `Runs on ${who} · ${plan} — flat subscription`
    : `Runs on ${who} — flat Claude subscription`;
}
