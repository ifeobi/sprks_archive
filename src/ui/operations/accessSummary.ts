/* The four-layer "Access at a glance" summary — a plain-English read of WHAT a
   person can reach (Companies · Brands · Inboxes · Can do). The read side of the
   Access card (access-model-clarity.md, the "one place to understand who can see
   what" ask). Kept standalone so it's unit-testable without the editor UI tree.

   HONESTY RULE (Codex review): it reflects ONLY what is ENFORCED today, so it
   never presents an unenforced restriction as real reach —
     • Companies  = entityScope (enforced: nav + inbox).
     • Brands     = derived from OJ scope, NOT the carried-but-unenforced
                    operator_access.brands (brand-level narrowing isn't wired yet
                    — an OJ-scoped person still reaches every OJ brand area).
     • Inboxes    = the WhatsApp line rule (enforced) + shared email (entity-gated).
     • Can do     = the real User capability flags (enforced). cost-mode / see-vs-
                    act from operator_access are deliberately omitted until they're
                    actually enforced.
   Setting-from-the-card + the role dial are the next slice. */
import type { User } from "@/data/users";
import type { LineAccessRule } from "@/data/line-access";

const COMPANY_NAME: Record<string, string> = {
  br: "SampleTradingCo",
  oj: "SampleJewelryCo",
  gd: "SampleRetailCo",
};

export type AccessSummary = {
  companies: string;
  brands: string;
  inboxes: string;
  abilities: string;
};

export function summarizeAccess(
  user: User,
  lineRule: LineAccessRule | undefined,
): AccessSummary {
  const isAdmin = user.accessTier === "super-admin" || user.accessTier === "admin";

  const companies = isAdmin
    ? "All companies"
    : user.entityScope.length === 0
      ? "None set"
      : user.entityScope.map((e) => COMPANY_NAME[e] ?? e).join(" · ");

  // Brand-level access is not enforced yet, so the only honest read is the
  // enforced reality: an OJ-scoped person reaches every SampleJewelryCo brand area;
  // a person with no OJ reach has none.
  const hasOj = isAdmin || user.entityScope.includes("oj");
  const brands = isAdmin ? "All brands" : hasOj ? "All SampleJewelryCo brands" : "—";

  const inboxes = isAdmin
    ? "All inboxes"
    : !lineRule || lineRule.mode === "all"
      ? "All WhatsApp lines in scope · shared email"
      : "Specific WhatsApp lines · shared email";

  // Can do — ONLY the enforced User capability flags. Leads with the messaging
  // posture, then lists the elevated powers the person actually holds.
  const powers: string[] = [];
  powers.push(user.allowOutboundMessaging ? "can send" : "read-only");
  if (user.canRelease) powers.push("finalize");
  if (user.canViewCockpit) powers.push("Cockpit");
  if (user.canViewOperations) powers.push("Admin");
  if (user.canRunPayroll) powers.push("Payroll");
  if (user.canUsePins) powers.push("pins");
  if (user.canCancelProduction) powers.push("cancel production");
  const abilities = powers.join(" · ");

  return { companies, brands, inboxes, abilities };
}
