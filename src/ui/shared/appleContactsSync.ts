/* ═══ appleContactsSync — Phase D of contacts-declutter brief ═══
   UI-side helpers that compose the display string SPRKS writes to
   Apple's `lastName` field, and parse incoming phone-book additions
   back into structured Person + Company fields.

   Real CardDAV / iCloud plumbing lives in src/logic/ (Ife's territory).
   This file is just the shape-agnostic string helpers + a mock sync
   handler so the UI can demonstrate the flow without a live backend.

   ── Ownership rules per brief §6.1 ──
   · Shared structured (firstName, phones, emails, addresses) — 2-way
   · Computed display (the lastName string) — SPRKS → Apple only
   · SPRKS-only (reliabilityScore, kycDocs, tags, …) — never synced

   ── Display string format per brief §6.2 + Ben's screenshots ──
     {lastName}{vip ? " ⓥ" : ""} {companyName} {countryFlag}

   Example inputs / outputs:
     Kavin     Shah    Venus Jewel  🇮🇳  (not VIP)   →  "Shah Venus Jewel 🇮🇳"
     Dharmesh  Jain    Venus Jewel  🇮🇳  (not VIP)   →  "Jain Venus Jewel 🇮🇳"
     Chiragbhai Shah   Anita        🇧🇪  (VIP)       →  "Shah ⓥ Anita 🇧🇪"
*/

import { companyFuzzy, companyById } from "@/data/companies";
import { getContactTypes } from "@/data/contactTaxonomy";

/** VIP marker character — per brief §6.2, mid-line position between
    surname and company. Chosen to match Ben's screenshots. */
export const VIP_MARKER = "ⓥ";

/** Strip the phone-book display decorations SPRKS pushes into Apple/WhatsApp
    names — the VIP marker (ⓥ) and the trailing country flag — so identity
    surfaces show a clean human name even for contacts that were imported but
    never split into structured fields yet.

    Presentational ONLY: this does not mutate the record, and the raw name still
    feeds the Acquisition "split needed" parser (parseImportedName), which is
    where the raw composite is meant to be seen. Company tokens are left intact
    (they can't be separated from the person name without the structured split).

      "Sahlan Yilmaz ⓥ 🇦🇪"        → "Sahlan Yilmaz"
      "Shah ⓥ Anita 🇧🇪"          → "Shah Anita"
      "Dave Sand Sand Gems 🇧🇪"   → "Dave Sand Sand Gems"   (company stays) */
export function cleanImportedDisplayName(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .split(VIP_MARKER)
    .join(" ")
    .replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export type SyncablePerson = {
  firstName?: string;
  lastName?: string;
  /** Fallback when firstName / lastName aren't set. */
  name?: string;
  companyId?: string;
  vip?: boolean;
  /** Flag for private individuals with no Company — fallback direct on Person. */
  flag?: string;
  /** Structured TYPE — synced to Apple's Department field as "Main · Sub".
   *  Brief: contacts-types-and-tags.md §4.3. Granular tags + capabilities
   *  never sync; only TYPE goes out so WhatsApp / iPhone show one readable
   *  line, not a 20-underscore-tag dump. */
  type?: { id: string; sub?: string };
};

/** Compose the lastName display string SPRKS pushes to Apple Contacts.
    Safe for Persons with no Company (e.g. private clients) — the
    company + flag slots just don't render. */
export function composeDisplayLastName(person: SyncablePerson): string {
  const parts: string[] = [];
  const ln = person.lastName ?? (person.name?.split(" ").slice(1).join(" ") || "");
  if (ln) parts.push(ln);
  if (person.vip) parts.push(VIP_MARKER);
  const company = companyById(person.companyId);
  if (company?.name) parts.push(company.name);
  const flag = company?.countryFlag ?? person.flag ?? "";
  if (flag) parts.push(flag);
  return parts.filter(Boolean).join(" ");
}

/** Compose the full display name (firstName + display lastName) — the
    string WhatsApp actually shows when you tap a chat. */
export function composeDisplayFullName(person: SyncablePerson): string {
  const fn = person.firstName ?? person.name?.split(" ")[0] ?? "";
  const ln = composeDisplayLastName(person);
  return [fn, ln].filter(Boolean).join(" ");
}

/** Compose the structured TYPE string SPRKS pushes to Apple's
    Department field. Examples:
      type: { id: "dealer-trader", sub: "diamonds" }  →  "Dealer/Trader · Diamonds"
      type: { id: "polisher" }                        →  "Polisher"
      type: undefined                                 →  ""  (clears on Apple side)

    Granular tag IDs (`_wht-cent`, `_pro-poro`) and capabilities are
    intentionally NEVER passed to this composer — they stay in SPRKS.
    Brief: contacts-types-and-tags.md §4.3. */
export function composeDepartment(person: SyncablePerson): string {
  if (!person.type?.id) return "";
  const types = getContactTypes();
  const t = types.find((x) => x.id === person.type!.id);
  if (!t) return "";
  if (!person.type.sub) return t.label;
  const sub = t.subs?.find((x) => x.id === person.type!.sub);
  return sub ? `${t.label} · ${sub.label}` : t.label;
}

/* ─── Parse-on-import (phone → SPRKS) ───────────────────────────────

   Ben's daily workflow:
   1. New contact encountered → add in Mac Contacts by hand as
      "Kavin Shah Venus Jewel 🇮🇳"
   2. CardDAV sync pushes to SPRKS.
   3. SPRKS detects new Contact with no companyId and runs this parse.
   4. Proposes a split into structured Person + Company to Ben in
      Acquisition tab → "Split needed" queue.
   5. Ben approves. SPRKS stores structured; rewrites Apple's lastName
      from structured (now canonical). */

export type ParseProposal = {
  firstName: string;
  lastName: string;
  /** Resolved Company id if a known name was found, else null. */
  companyId: string | null;
  /** Proposed new Company name when no match exists. */
  proposedCompanyName: string | null;
  countryFlag: string | null;
  vip: boolean;
  /** 0 – 1 confidence — heuristic, not calibrated. */
  confidence: number;
  /** Human-readable explanation shown alongside Accept / Reject. */
  rationale: string;
};

/** Parse a phone-book-style display name into structured fields.
    Input: "Kavin Shah Venus Jewel 🇮🇳" or "Chiragbhai Shah ⓥ Anita 🇧🇪".
    Output: ParseProposal with Confidence score + rationale for the UI. */
export function parseImportedName(raw: string): ParseProposal {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { firstName: "", lastName: "", companyId: null, proposedCompanyName: null, countryFlag: null, vip: false, confidence: 0, rationale: "Empty input." };
  }

  /* Extract trailing flag emoji — any emoji-looking char at the end. */
  const flagMatch = trimmed.match(/([\u{1F1E6}-\u{1F1FF}]{2})$/u);
  const countryFlag = flagMatch ? flagMatch[1] : null;
  const withoutFlag = flagMatch ? trimmed.slice(0, -flagMatch[1].length).trim() : trimmed;

  /* Extract VIP marker — ⓥ anywhere in the string. */
  const vip = withoutFlag.includes(VIP_MARKER);
  const withoutVip = withoutFlag.replace(VIP_MARKER, "").replace(/\s+/g, " ").trim();

  /* Try to match a known Company name at the end. */
  const fuzzyCompany = companyFuzzy(withoutVip);
  const companyId = fuzzyCompany?.id ?? null;

  let peopleSegment = withoutVip;
  let proposedCompanyName: string | null = null;
  if (fuzzyCompany) {
    const idx = withoutVip.toLowerCase().lastIndexOf(fuzzyCompany.name.toLowerCase());
    if (idx > 0) peopleSegment = withoutVip.slice(0, idx).trim();
  } else {
    /* Heuristic: 3+ tokens — assume first token is firstName, second is
       lastName, remaining tokens are the (new) company name. */
    const tokens = withoutVip.split(/\s+/);
    if (tokens.length >= 3) {
      peopleSegment = tokens.slice(0, 2).join(" ");
      proposedCompanyName = tokens.slice(2).join(" ");
    }
  }

  const peopleTokens = peopleSegment.split(/\s+/).filter(Boolean);
  const firstName = peopleTokens[0] ?? "";
  const lastName = peopleTokens.slice(1).join(" ") || "";

  /* Heuristic confidence */
  let confidence = 0.3;
  if (firstName && lastName) confidence += 0.3;
  if (fuzzyCompany) confidence += 0.25;
  if (countryFlag) confidence += 0.15;
  confidence = Math.min(1, confidence);

  const rationale =
    fuzzyCompany
      ? `Matched known company "${fuzzyCompany.name}" at the end; split on that boundary.`
      : proposedCompanyName
      ? `Unknown company "${proposedCompanyName}" — will be created on approval.`
      : lastName
      ? `No company tokens detected — treating input as Person only.`
      : `Only one name token found — review manually.`;

  return { firstName, lastName, companyId, proposedCompanyName, countryFlag, vip, confidence, rationale };
}
