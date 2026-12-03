/* ═══ Entity Profiles — company info, bank details, legal text ═══
   Seed data for each legal entity in SPRKS. Used by:
   - PDF generation (headers, payment instructions, legal footer)
   - Settings → Documents → Entity Profiles
   - Documents screen (entity-scoped docs)

   Phase A: static data here. Phase B: persists to /settings/entities endpoint. */

import type { DocEntity, DocSubtype, DocCurrency } from "@/data/documents";

/* ─── Types ─── */

export type Address = {
  company?: string;
  name?: string;
  street: string;
  city: string;
  postcode: string;
  country: string;
  countryCode: string;
  phone?: string;
  email?: string;
  vatNo?: string;
};

export type BankDetails = {
  accountHolder: string;
  bankName: string;
  iban: string;
  swift: string;
  currency: DocCurrency;
};

export type EntityProfile = {
  entity: DocEntity;
  companyName: string;
  fullLegalName: string;
  vatNumber: string;
  diamondLicense?: string;
  address: Address;
  phone: string;
  email: string;
  website?: string;
  bankDetails: BankDetails;
  /** Secondary bank for cross-currency (USD for BR, etc.) */
  bankDetailsAlt?: BankDetails;
  legalText: string[];
  consignmentTerms: string[];
  signatureLabel: string;
  defaultCurrency: DocCurrency;
  defaultVatRate: number;
  /** Late-payment interest charged per month, as a percent (1 = "1% per
      month"). Printed on the payment box. Default 1 keeps the current papers'
      wording; Belgian practice is often 1.5 — set per entity here. */
  lateInterestPctPerMonth?: number;
  country: string;
};

/* ─── Status Flows — per document type ─── */

export const STATUS_FLOWS: Record<DocSubtype, string[]> = {
  SI: ["Draft", "Sent", "Received", "Matched", "Paid"],
  PF: ["Draft", "Sent", "Viewed", "Accepted", "Converted"],
  /* SN retired 2026-05-06 — short-term memos use CO with optional memoExpiry. */
  PI: ["Draft", "Received", "Verified", "Approved", "Paid"],
  PS: ["Draft", "Received", "Reviewed", "Filed"],
  BQ: ["Draft", "Sent", "Viewed", "Accepted", "Rejected", "Expired"],
  /* PO + SCN added 2026-05-17 to close the spec/code drift after the
     Phase-3 wire-up. */
  PO: ["Draft", "Sent", "Acknowledged", "Goods Received", "Closed"],
  SCN: ["Draft", "Issued", "Applied", "Closed"],
  CO: ["Draft", "Sent", "Viewed", "Returned", "Sold"],
  CI: ["Draft", "Received", "Inspected", "Accepted", "Returned"],
  CN: ["Draft", "Issued", "Applied", "Closed"],
  WO: ["Created", "Assigned", "In Progress", "QC", "Complete"],
  /* CWR retired 2026-05-05 — folded into unified WO. */
  VR: ["Draft", "Reviewed", "Signed", "Delivered"],
  ST: ["Generated", "Reviewed", "Sent"],
  /* IT row removed — IT doc subtype was retired (see HANDOFF-it-removal-2026-05-03). */
  DN: ["Created", "Shipped", "In Transit", "Delivered"],
  RN: ["Created", "Shipped", "Received", "Inspected"],
  SS: ["Created", "Printed", "Attached"],
  PR: ["Draft", "Received", "Quoted", "In Service", "Ready", "Returned"],
  WF: ["Draft", "Final"],
  INS: ["Draft", "Filed", "Adjusting", "Settled", "Closed"],
};

/** Get the progress index (0-based) for a status string within its type's flow. */
export function statusIndex(subtype: DocSubtype, status: string): number {
  const flow = STATUS_FLOWS[subtype];
  const idx = flow.findIndex((s) => s.toLowerCase() === status.toLowerCase());
  /* Some statuses like "Overdue", "Pending KYC" are not in the flow —
     treat them as stuck at the earliest matching step. */
  if (idx >= 0) return idx;
  if (/paid|complete|deliver/i.test(status)) return flow.length - 1;
  if (/progress|active/i.test(status)) return Math.floor(flow.length / 2);
  if (/sent|received/i.test(status)) return 1;
  return 0;
}

/* ─── Entity Profiles Seed Data ─── */

export const entityProfiles: Record<DocEntity, EntityProfile> = {
  br: {
    entity: "br",
    companyName: "BiggerRocks",
    fullLegalName: "BiggerRocks BV",
    vatNumber: "BE 0789.456.123",
    diamondLicense: "HRD-BR-48291",
    address: {
      street: "Hoveniersstraat 2, Bus 340",
      city: "Antwerp",
      postcode: "2018",
      country: "Belgium",
      countryCode: "BE",
    },
    phone: "+32 3 233 48 12",
    email: "redacted@example.invalid",
    website: "www.biggerrocks.com",
    bankDetails: {
      accountHolder: "BiggerRocks BV",
      bankName: "KBC Bank NV",
      iban: "BE68 7390 0754 3126",
      swift: "KREDBEBB",
      currency: "EUR",
    },
    bankDetailsAlt: {
      accountHolder: "BiggerRocks BV",
      bankName: "KBC Bank NV",
      iban: "BE42 7390 0754 3289",
      swift: "KREDBEBB",
      currency: "USD",
    },
    legalText: [
      "All polished diamonds offered by BiggerRocks BV originate from legitimate sources not involved in funding conflict. BiggerRocks BV hereby guarantees that these diamonds are conflict-free, based on personal knowledge and/or written guarantees provided by the supplier(s).",
      "These diamonds were obtained through legitimate channels in compliance with United Nations Resolutions, the Kimberley Process Certification Scheme, and the World Diamond Council System of Warranties. BiggerRocks BV confirms that no diamonds from the Russian Federation, Zimbabwe, or any OFAC-sanctioned territory are included in this shipment.",
      "Any dispute arising from this transaction shall be submitted to the arbitration of the Antwerp World Diamond Centre (AWDC). Belgian law applies. The courts of Antwerp shall have exclusive jurisdiction.",
    ],
    consignmentTerms: [
      "The goods described herein remain the sole property of BiggerRocks BV at all times during the consignment period. The recipient acknowledges receipt for the purpose of inspection and/or showing to prospective buyers only.",
      "The recipient assumes full liability for the goods from the moment of receipt until the moment of return to BiggerRocks BV. This includes, but is not limited to, loss, theft, damage, or deterioration of any kind.",
      "The goods must be returned in identical condition within the agreed consignment period. Any extension of the consignment period must be agreed upon in writing by BiggerRocks BV prior to the original expiry date.",
      "The recipient shall insure the goods for their full declared value at their own expense during the entire consignment period. Proof of insurance must be available upon request.",
      "In the event of sale, the recipient must immediately notify BiggerRocks BV and settle payment within 5 business days. Conversion of consignment to sale without prior written consent constitutes a breach of this agreement.",
    ],
    signatureLabel: "Stamp & Signature BiggerRocks BV",
    defaultCurrency: "USD",
    defaultVatRate: 0,
    lateInterestPctPerMonth: 1,
    country: "Belgium",
  },

  oj: {
    entity: "oj",
    companyName: "OnlyJewels",
    fullLegalName: "OnlyJewels BV",
    vatNumber: "BE 0712.345.678",
    address: {
      street: "Vestingstraat 39",
      city: "Antwerp",
      postcode: "2018",
      country: "Belgium",
      countryCode: "BE",
    },
    phone: "+32 3 226 19 07",
    email: "redacted@example.invalid",
    website: "www.onlyjewels.com",
    bankDetails: {
      accountHolder: "OnlyJewels BV",
      bankName: "BNP Paribas Fortis",
      iban: "BE39 0017 2145 6789",
      swift: "GEBABEBB",
      currency: "EUR",
    },
    legalText: [
      "OnlyJewels BV is a registered Belgian jewelry manufacturer specializing in bespoke and production jewelry. All pieces are crafted in our Antwerp atelier under strict quality control.",
      "VAT is applied in accordance with Belgian law. Fabrication services are exempt under Article 44 §1 WBTW where applicable. Stone supply is subject to Belgian VAT at 21%.",
      "Any dispute arising from this transaction shall be settled under Belgian law. The courts of Antwerp shall have exclusive jurisdiction.",
    ],
    consignmentTerms: [
      "The jewelry items described herein remain the sole property of OnlyJewels BV during the consignment period.",
      "The recipient assumes full liability for the goods from receipt until return, including loss, theft, and damage.",
      "Items must be returned in identical condition within the agreed period. Extensions require written consent.",
      "The recipient shall insure the goods for their full declared value at their own expense.",
      "Sale of consigned items requires immediate notification and payment within 5 business days.",
    ],
    signatureLabel: "Stamp & Signature OnlyJewels BV",
    defaultCurrency: "EUR",
    defaultVatRate: 0.21,
    lateInterestPctPerMonth: 1,
    country: "Belgium",
  },

  gd: {
    entity: "gd",
    companyName: "GD Paris",
    fullLegalName: "GD Paris",
    vatNumber: "En cours d'immatriculation",
    address: {
      street: "31-33 Rue de Mogador",
      city: "Paris",
      postcode: "75009",
      country: "France",
      countryCode: "FR",
    },
    phone: "+33 1 84 88 77 88",
    email: "redacted@example.invalid",
    website: "www.gdparis.com",
    bankDetails: {
      accountHolder: "GD Paris",
      bankName: "CIC — Agence Paris Mogador",
      iban: "En cours d'ouverture",
      swift: "—",
      currency: "EUR",
    },
    legalText: [
      "GD Paris est une societe de droit francais en cours d'immatriculation au RCS de Paris. Tous les bijoux et diamants proposes sont accompagnes de certificats d'authenticite.",
      "TVA applicable selon la legislation francaise en vigueur. Taux normal de 20%.",
      "Tout litige relatif a cette transaction sera soumis aux tribunaux competents de Paris. Le droit francais s'applique.",
    ],
    consignmentTerms: [
      "Les biens decrits restent la propriete exclusive de GD Paris pendant toute la duree de la consignation.",
      "Le destinataire assume l'entiere responsabilite des biens des leur reception jusqu'a leur retour.",
      "Les biens doivent etre retournes dans un etat identique dans le delai convenu.",
      "Le destinataire doit assurer les biens pour leur valeur declaree integrale.",
      "En cas de vente, le destinataire doit notifier immediatement GD Paris et regler le paiement sous 5 jours ouvrables.",
    ],
    signatureLabel: "Cachet & Signature GD Paris",
    defaultCurrency: "EUR",
    defaultVatRate: 0.20,
    lateInterestPctPerMonth: 1,
    country: "France",
  },
};

/** Get entity profile by entity code. */
export function getEntityProfile(entity: DocEntity): EntityProfile {
  return entityProfiles[entity];
}

/* ─── Brand Profiles — for PDF letterhead overlay (Q2.7) ───
   When a Document carries a `brand` tag (AA / AJ / HD), the PDF header
   swaps the brand name + colour + brand-specific contact details over
   the entity profile. The legal block (entity's VAT / fullLegalName /
   address / bank) STAYS at the entity level — only the visual branding
   shifts. So an OJ-issued document tagged AJ prints with "Ajediam" in
   the header, the AJ colour, the AJ website / email — but the legal
   footer reads "OnlyJewels BV", VAT BE0XXX, OJ bank IBAN, etc.

   AA (Antwerp Ateliers), AJ (Ajediam), HD (Hartenstein Diamonds) all
   book at OJ legally. BR / OJ / GD entries here mirror the entity
   profile names so a doc tagged with its own entity prints normally
   (no override needed). */

export type BrandProfile = {
  brand: "OJ" | "AA" | "AJ" | "HD" | "BR" | "GD";
  /** Display name for the PDF header (overrides entityProfile.companyName). */
  displayName: string;
  /** Brand-specific tagline shown under the name in the header. */
  tagline?: string;
  /** Brand colour (hex) — used for the header band + accent strokes. */
  colour: string;
  /** Brand-specific website on the letterhead footer. */
  website?: string;
  /** Brand-specific contact email shown on the letterhead. */
  email?: string;
  /** Brand-specific phone shown on the letterhead. */
  phone?: string;
  /** Inline SVG markup rendered in the PDF header (next to the brand
      name). Inlined so the print iframe doesn't need to fetch external
      images. The defaults below are simple coloured-circle monograms;
      replace with the real brand asset by swapping the SVG string. */
  logoSvg?: string;
};

/** Build a coloured-circle monogram SVG for a brand. Sized 64x64,
    embeds inline in the print HTML. Replace per-brand with the real
    asset by overriding `logoSvg` directly on the BrandProfile entry. */
function monogramSvg(colour: string, initials: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 64 64" role="img" aria-label="${initials} logo"><circle cx="32" cy="32" r="30" fill="${colour}"/><text x="32" y="41" text-anchor="middle" fill="white" font-family="Inter,Helvetica,Arial,sans-serif" font-size="22" font-weight="700" letter-spacing="-0.5">${initials}</text></svg>`;
}

export const BRAND_PROFILES: Record<"OJ" | "AA" | "AJ" | "HD" | "BR" | "GD", BrandProfile> = {
  OJ: {
    brand: "OJ",
    displayName: "OnlyJewels",
    tagline: "Modern jewellery from Antwerp",
    colour: "#3b82f6",
    website: "www.onlyjewels.com",
    email: "redacted@example.invalid",
    phone: "+32 3 226 19 07",
    logoSvg: monogramSvg("#3b82f6", "OJ"),
  },
  AA: {
    brand: "AA",
    displayName: "Antwerp Ateliers",
    tagline: "Atelier-grade casting + bench work",
    colour: "#8b5cf6",
    website: "www.antwerpateliers.com",
    email: "redacted@example.invalid",
    phone: "+32 3 226 19 07",
    logoSvg: monogramSvg("#8b5cf6", "AA"),
  },
  AJ: {
    brand: "AJ",
    displayName: "Ajediam",
    tagline: "Heritage diamond house · since 1976",
    colour: "#ec4899",
    website: "www.ajediam.com",
    email: "redacted@example.invalid",
    phone: "+32 3 226 19 07",
    logoSvg: monogramSvg("#ec4899", "AJ"),
  },
  HD: {
    brand: "HD",
    displayName: "Hartenstein Diamonds",
    tagline: "Diamonds online · curated by Antwerp",
    colour: "#0ea5e9",
    website: "www.hartenstein-diamonds.com",
    email: "redacted@example.invalid",
    phone: "+32 3 226 19 07",
    logoSvg: monogramSvg("#0ea5e9", "HD"),
  },
  BR: {
    brand: "BR",
    displayName: "BiggerRocks",
    tagline: "Diamond trading · Antwerp",
    colour: "#10b981",
    website: "www.biggerrocks.com",
    email: "redacted@example.invalid",
    phone: "+32 3 233 48 12",
    logoSvg: monogramSvg("#10b981", "BR"),
  },
  GD: {
    brand: "GD",
    displayName: "GD Paris",
    tagline: "Diamants & Joaillerie",
    colour: "#f97316",
    website: "www.gdparis.com",
    email: "redacted@example.invalid",
    phone: "+33 1 84 88 77 88",
    logoSvg: monogramSvg("#f97316", "GD"),
  },
};

/** Get brand profile by brand code. */
export function getBrandProfile(brand: "OJ" | "AA" | "AJ" | "HD" | "BR" | "GD"): BrandProfile {
  return BRAND_PROFILES[brand];
}

/** Bank account whose currency MATCHES the document currency, or `null` when
    this entity has no account in that currency. The old version fell through
    to the EUR bank for any unmatched currency — so a GBP/AED (or a USD-at-OJ)
    invoice printed the EUR IBAN and the customer would wire to the wrong-
    currency account (real money misdirected). Returning null forces callers to
    show a clear "no <CUR> account" notice instead of a wrong IBAN. Today only
    BR carries a USD alt account; GBP/AED have no account anywhere, so those
    resolve to null by design until an account is configured. */
export function getBankForCurrency(
  entity: DocEntity,
  currency: "EUR" | "USD" | "GBP" | "AED",
): BankDetails | null {
  const profile = entityProfiles[entity];
  if (profile.bankDetails.currency === currency) return profile.bankDetails;
  if (profile.bankDetailsAlt?.currency === currency) return profile.bankDetailsAlt;
  return null;
}
