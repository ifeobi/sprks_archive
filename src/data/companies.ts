/* Phase C of contacts-declutter brief (2026-04-22).
   Company entity — the org a Person works for. One Company holds many
   Person contacts (multi-person companies per brief §15.4). Kept as a
   mock shape; Ife's NestJS API will replace. Type-loose on purpose to
   mirror contacts.ts hygiene (eslint-disable). */

/* eslint-disable */

export type Company = {
  id: string;
  name: string;
  /** Country 2-letter code, for maps / filters. */
  country: string;
  /** Flag emoji for display (mirrors Contact.flag). */
  countryFlag: string;
  /** Primary city for the registered address. */
  city?: string;
  /** Registered address (legal). */
  registeredAddress?: { street: string; postcode: string; city: string; country: string };
  /** Billing / shipping (default fall-through to registered). */
  billingAddress?: { street: string; postcode: string; city: string; country: string };
  shippingAddress?: { street: string; postcode: string; city: string; country: string };
  /** VAT / tax ID. */
  vat?: string;
  /** Company registration number (Chamber of Commerce / KBO / BCE / SIRET). */
  registrationNumber?: string;
  /** Incoterms default. */
  incoterms?: string;
  /** Primary section this company trades in. */
  primarySection: "carats" | "jewels" | "metals";
  /** Entity scopes the company interacts with (matches Contact.ents). */
  ents: string[];
  /** Free-text note about the company. */
  note?: string;
  /** Optional hero summary shown in the Company drawer. */
  summary?: string;
};

export const companiesData: Company[] = [
  {
    id: "venus-jewel",
    name: "Venus Jewel",
    country: "IN",
    countryFlag: "🇮🇳",
    city: "Mumbai",
    registeredAddress: { street: "2nd Floor Prasad Chambers, Opera House", postcode: "400004", city: "Mumbai", country: "IN" },
    vat: "IN-27AAECV1234A1Z5",
    registrationNumber: "U36910MH1969PTC014420",
    incoterms: "FCA Mumbai",
    primarySection: "carats",
    ents: ["br"],
    summary: "Major Indian diamond manufacturer. Specialises in rounds + cushions 0.5–3 ct. Multi-desk operation — different people handle different spec niches.",
  },
  {
    id: "volkov-diamonds",
    name: "Volkov Diamonds",
    country: "RU",
    countryFlag: "🇷🇺",
    city: "Moscow",
    vat: "RU-7707083893",
    primarySection: "carats",
    ents: ["br"],
    summary: "Moscow-based dealer. Buys ovals and rounds, always GIA. Referred into SPRKS by Alexandra Schmaroek.",
  },
  {
    id: "goldberg-jewelers",
    name: "Goldberg Jewelers",
    country: "US",
    countryFlag: "🇺🇸",
    city: "New York",
    registeredAddress: { street: "580 Fifth Avenue, Suite 1210", postcode: "10036", city: "New York", country: "US" },
    registrationNumber: "EIN 13-1234567",
    incoterms: "DAP New York",
    primarySection: "carats",
    ents: ["br", "oj"],
    summary: "Top US retail client. Dual-entity: loose stones (BR) + finished jewelry (OJ). Fast payer, monthly ordering cadence.",
  },
  {
    id: "surat-gems",
    name: "Surat Gems Ltd",
    country: "IN",
    countryFlag: "🇮🇳",
    city: "Surat",
    vat: "IN-24AABCS5678B1Z9",
    primarySection: "carats",
    ents: ["br"],
    summary: "Volume manufacturer. Commercial quality rounds under 2 ct. Cert-discrepancy history — monitor.",
  },
  {
    id: "kalisch-design",
    name: "Kalisch Design",
    country: "DE",
    countryFlag: "🇩🇪",
    city: "Hamburg",
    vat: "DE-123456789",
    primarySection: "jewels",
    ents: ["oj"],
    summary: "German designer-jeweler. Platinum specialist. Referred Maria K. — potential referral network.",
  },
  {
    id: "patel-sons",
    name: "Patel & Sons",
    country: "IN",
    countryFlag: "🇮🇳",
    city: "Mumbai",
    primarySection: "carats",
    ents: ["br"],
    summary: "Fancy-color specialist. Low frequency, high per-inquiry value. Direct-from-mine partnerships.",
  },
  {
    id: "de-haan-diamonds",
    name: "De Haan Diamonds",
    country: "BE",
    countryFlag: "🇧🇪",
    city: "Antwerp",
    vat: "BE-0654321098",
    registrationNumber: "BCE 0654.321.098",
    primarySection: "carats",
    ents: ["br"],
    summary: "Premium Antwerp wholesaler. Competitive pricing on top-quality rounds + fancies. Tight margins, excellent stones.",
  },
  {
    id: "hartenstein-gmbh",
    name: "Hartenstein GmbH",
    country: "DE",
    countryFlag: "🇩🇪",
    city: "Berlin",
    vat: "DE-987654321",
    primarySection: "carats",
    ents: ["br", "oj"],
    summary: "Lab-grown diamond partner. 50/50 revenue split on hartenstein-diamonds.com site.",
  },
  {
    id: "estate-collection-bv",
    name: "Estate Collection BV",
    country: "NL",
    countryFlag: "🇳🇱",
    city: "The Hague",
    vat: "NL-NL123456789B01",
    primarySection: "carats",
    ents: ["br", "oj"],
    summary: "Estate jewelry + rare-stone consignment source. 180-day consignment terms, 20% commission.",
  },
  {
    id: "lumiere-labs",
    name: "Lumière Labs SAS",
    country: "FR",
    countryFlag: "🇫🇷",
    city: "Marseille",
    vat: "FR-45923456789",
    registrationNumber: "923 456 789 00015",
    primarySection: "carats",
    ents: ["gd"],
    summary: "French lab-grown supplier. IGI-certified, fast turnaround. Prepay only.",
  },
  {
    id: "maison-delcroix",
    name: "Maison Delcroix",
    country: "FR",
    countryFlag: "🇫🇷",
    city: "Paris",
    vat: "FR-12845123456",
    registrationNumber: "845 123 456 00012",
    primarySection: "jewels",
    ents: ["gd"],
    summary: "B2B Paris dealer. Preferred tier. Supplies 2 boutiques on Rue du Faubourg Saint-Honoré.",
  },
];

/* ─── Lookups ──────────────────────────────────────────────────────── */

export const companyById = (id: string | undefined | null): Company | undefined =>
  id ? companiesData.find((c) => c.id === id) : undefined;

export const companyByName = (name: string | undefined): Company | undefined =>
  name ? companiesData.find((c) => c.name.toLowerCase() === name.toLowerCase()) : undefined;

/** Fuzzy match — "Venus Jewel" / "venus jewels" / "Venus Jewel Pvt Ltd" all
    resolve to the Venus Jewel company if the first two tokens match. Used
    by the AppleContactsSync import flow to propose a companyId when
    parsing "Shah Venus Jewel 🇮🇳" from a phone-typed lastName field. */
export const companyFuzzy = (candidate: string | undefined): Company | undefined => {
  if (!candidate) return undefined;
  const c = candidate.toLowerCase().trim();
  return (
    companiesData.find((co) => c.includes(co.name.toLowerCase())) ||
    companiesData.find((co) => {
      const tokens = co.name.toLowerCase().split(/\s+/);
      return tokens.length >= 2 && tokens.slice(0, 2).every((t) => c.includes(t));
    })
  );
};

/** Contacts list (Person rollup) for a given company. Caller passes the
    contacts array to keep this file dep-free. */
export const peopleAtCompany = (companyId: string, allContacts: Array<{ companyId?: string; id: number; name: string; role?: string }>): typeof allContacts =>
  allContacts.filter((c) => c.companyId === companyId);
