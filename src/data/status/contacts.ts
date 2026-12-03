/* ═══ Contacts KYC → tone ═══════════════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Desk → Contacts.

   5-tone (incl. null) mapping:
     null    → non-B2B contact (no signal — private clients)
     emerald → KYC valid, >90d till expiry
     amber   → KYC expiring within 90 days
     red     → KYC missing or expired
     gray    → N/A / waived */

import type { StatusTone } from "@/ui/tokens";

export type ContactKycLike = {
  /** Entity codes a B2B contact operates under. Empty / undefined → private. */
  ents?: string[];
  /** Free-form KYC status string from seed data: "valid", "—", "missing",
   *  "expired", "n/a", "waived", or an issuer-specific label. */
  kyc?: string;
  /** Human-written expiry ("Jan 2027", "Mar 2026") — parsed leniently. */
  kycExp?: string;
};

export function contactKycToTone(c: ContactKycLike): StatusTone | null {
  if (!c.ents || c.ents.length === 0) return null;
  const kyc = (c.kyc || "").trim().toLowerCase();
  if (kyc === "—" || kyc === "" || kyc === "missing" || kyc === "expired") {
    return "red";
  }
  if (kyc === "n/a" || kyc === "waived") return "gray";
  if (c.kycExp && c.kycExp !== "—") {
    const expDate = new Date(`1 ${c.kycExp}`);
    if (isNaN(expDate.getTime())) return "emerald";
    const now = Date.now();
    const ninetyDays = 90 * 24 * 60 * 60 * 1000;
    if (expDate.getTime() < now) return "red";
    if (expDate.getTime() - now < ninetyDays) return "amber";
  }
  return "emerald";
}

export const CONTACT_TONE_HINT: Partial<Record<StatusTone, string>> = {
  red: "KYC missing or expired",
  amber: "KYC expiring within 90 days",
  emerald: "KYC valid",
  gray: "KYC N/A or waived",
};
