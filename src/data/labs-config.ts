/* ═══ Labs config — Settings → Service Contacts → Labs source of truth ═══
   Per briefs/lab-pricing-price-book.md (supersedes the flat-cost model from
   settings-operations-wo.md §4 + work-orders-br.md §4.1).

   A lab bill for one stone is three things stacked: a base fee that scales by
   the stone's CARAT WEIGHT (band grid), a SPEED surcharge (% over Standard),
   and per-ADD-ON fees. Colored-stone labs add a REPORT-TYPE axis (ID vs
   ID+Origin). Some labs publish no public list at all → quote mode.

   v2: defaults baked in here, user edits persist to localStorage. The Lab
   Submission form + Service Workspace tab + AI capture all read from
   getLabs() so a single edit propagates everywhere.

   Seed prices researched 2026-05-29 (sources per lab below). They are
   EDITABLE DEFAULTS — the operator's negotiated rate overrides any band. */

export type LabTier = "Standard" | "Fast" | "SuperFast";

/** The five canonical add-on services. Availability stays on `extras`
    (boolean); the per-stone fee lives in `pricing.extraPrices`. */
export type LabExtraKey =
  | "type2a"
  | "sealing"
  | "inscription"
  | "borderlineFeedback"
  | "originReport";

/** One carat-weight bracket. `price` null = quote / operator to fill.
    `minPrice` applies only when the parent report type is per-carat. */
export type CaratBand = {
  fromCt: number;
  toCt: number | null; // null = "and up"
  price: number | null;
  minPrice?: number | null;
};

export type LabReportType = {
  key: string; // "full" | "dossier" | "dir" | "id" | "id-origin" | "appendix" | "gem-passport" | custom
  label: string;
  /** flat = `price` is the whole-stone fee for the band; per_carat = `price` is €/ct (× weight, floored at `minPrice`). */
  priceMode?: "flat" | "per_carat";
  bands: CaratBand[];
};

export type LabExtraPrice = {
  price: number | null; // small-stone (or only) fee; null = available, price on request
  priceLargeCt?: number | null; // fee at/above splitCt
  splitCt?: number; // size boundary, default 1.00
};

export type LabPricing = {
  /** tiered = published band grid; quote = no public list, operator enters per submission. */
  mode: "tiered" | "quote";
  reportTypes: LabReportType[];
  extraPrices: Partial<Record<LabExtraKey, LabExtraPrice>>;
  /** quote-mode optional headline number (Gübelin Gem Passport, IGI negotiated). */
  indicativeFlat?: number | null;
  effectiveDate?: string; // ISO date of the price list
  sourceUrl?: string;
  lastEditedAt?: string;
};

export type LabConfig = {
  key: string;
  label: string;
  city: string;
  /** Lab PROCESSING time in working days per offered tier — the lab's own
      bench time once the stone is in hand. A null value = the tier is offered
      but the lab publishes no fixed turnaround (render "—"); an ABSENT key =
      the tier isn't offered at all. */
  turnaround: { Standard: number | null; Fast?: number | null; SuperFast?: number | null };
  /** One-way insured-courier transit from Antwerp in working days (round trip
      = ×2). 0 for the Antwerp-local labs; the slow leg is GIA Mumbai. */
  transitDaysFromAntwerp: number;
  /** Per-tier surcharge as % over Standard (Fast / SuperFast only). */
  surcharge: { Fast?: number; SuperFast?: number };
  /** Which extras the lab offers — drives the form's checkbox list + the chips. */
  extras: {
    sealing: boolean;
    type2a: boolean;
    inscription: boolean;
    borderlineFeedback: boolean;
    originReport: boolean;
  };
  /** Full per-lab price book (carat bands × report type + priced extras). */
  pricing: LabPricing;
  /** Submission ID format hint for AI capture (e.g. "GIA-YYYY-MM-NNNN"). */
  submissionIdFormat: string;
  /** Email domains the AI watches for cert + status emails. */
  emailDomains: string[];
  /** Lab counter contact for queries. */
  contact: string;
  /** Currency the lab invoices in. */
  currency: "USD" | "EUR" | "CHF" | "INR";
  /** Optional status / logistics note shown on the row
      (e.g. "Closed 2022 — submit via GIA Mumbai"). */
  statusNote?: string;
  /** Inactive labs hide from new-WO pickers but stay referenceable. */
  active: boolean;
};

const DEFAULT_LABS: LabConfig[] = [
  {
    key: "HRD-ANR",
    label: "HRD Antwerp",
    city: "Antwerp, BE",
    // Express published exactly (HRD price list, Nov 2025): Super-Fast (1-Day) =
    // same day if dropped before 10:00 (ready by 16:00); Fast (2-Day) = next day
    // if dropped before 12:00. Standard has no published day count. Walk-in only.
    turnaround: { Standard: null, Fast: 1, SuperFast: 0 },
    transitDaysFromAntwerp: 0,
    statusNote: "Express is walk-in, first-come — drop by 10:00 (same-day) / 12:00 (next-day).",
    surcharge: { Fast: 50, SuperFast: 100 },
    extras: { sealing: true, type2a: false, inscription: true, borderlineFeedback: true, originReport: false },
    pricing: {
      mode: "tiered",
      // Full Diamond Grading Report, D-to-Z, EUR ex-VAT, eff 2026-01-01.
      // 7.00ct+ tiers (incl. 10.00–10.99 €629.64) live on HRD's PDF — left as
      // quote here so an operator fills their own; >11.00ct is quote at HRD too.
      reportTypes: [
        {
          key: "full",
          label: "Full grading report",
          priceMode: "flat",
          bands: [
            { fromCt: 0, toCt: 0.49, price: 58.65 },
            { fromCt: 0.5, toCt: 0.69, price: 73.97 },
            { fromCt: 0.7, toCt: 0.89, price: 81.64 },
            { fromCt: 0.9, toCt: 0.99, price: 93.14 },
            { fromCt: 1.0, toCt: 1.49, price: 108.47 },
            { fromCt: 1.5, toCt: 1.99, price: 135.3 },
            { fromCt: 2.0, toCt: 2.99, price: 192.77 },
            { fromCt: 3.0, toCt: 3.99, price: 269.42 },
            { fromCt: 4.0, toCt: 4.99, price: 342.22 },
            { fromCt: 5.0, toCt: 5.99, price: 418.86 },
            { fromCt: 6.0, toCt: 6.99, price: 461.03 },
            { fromCt: 7.0, toCt: null, price: null },
          ],
        },
        {
          key: "dir",
          label: "DIR (compact, <1ct)",
          priceMode: "per_carat",
          bands: [
            { fromCt: 0, toCt: 0.29, price: 77.22, minPrice: 21.06 },
            { fromCt: 0.3, toCt: 0.99, price: 77.22, minPrice: 28.08 },
          ],
        },
      ],
      extraPrices: {
        inscription: { price: 1.63, priceLargeCt: 21.7, splitCt: 1.0 },
        sealing: { price: 14.46, priceLargeCt: 21.7, splitCt: 1.0 },
        borderlineFeedback: { price: null },
      },
      effectiveDate: "2026-01-01",
      sourceUrl:
        "https://hrdantwerp.com/wp-content/uploads/2026/01/Antwerp-Price-List-Updated-November-2025-Standard.pdf",
    },
    submissionIdFormat: "HRD-NNNNNNNNN",
    emailDomains: ["hrdantwerp.com"],
    contact: "HRD Antwerp counter",
    currency: "EUR",
    active: true,
  },
  {
    key: "IGI-ANR",
    label: "IGI Antwerp",
    city: "Antwerp, BE",
    // IGI publishes NO turnaround at all (its Antwerp page lists only address +
    // phone). Don't fake express tiers — Standard is offered, day count unknown.
    turnaround: { Standard: null },
    transitDaysFromAntwerp: 0,
    statusNote: "Turnaround not published — confirm with the lab (Schupstraat 1).",
    surcharge: { Fast: 50, SuperFast: 100 },
    extras: { sealing: true, type2a: false, inscription: true, borderlineFeedback: true, originReport: false },
    pricing: {
      // IGI publishes NO public diamond grading fee schedule (checked 2026).
      // Quote-only: the operator enters their negotiated per-stone rate.
      mode: "quote",
      reportTypes: [
        { key: "full", label: "Grading report", priceMode: "flat", bands: [{ fromCt: 0, toCt: null, price: null }] },
      ],
      extraPrices: {},
      indicativeFlat: 70,
      sourceUrl: "https://www.igi.org/reports/diamond-reports/",
    },
    submissionIdFormat: "IGI-NNNNNN",
    emailDomains: ["igi.org", "igiworldwide.com"],
    contact: "IGI Antwerp counter",
    currency: "EUR",
    active: true,
  },
  {
    key: "GIA-ANR",
    label: "GIA Antwerp",
    city: "Antwerp, BE",
    // GIA's Antwerp lab CLOSED 31 Jul 2022. Kept for reference, marked inactive
    // below — from Antwerp, GIA grading now ships to GIA's US labs (New York /
    // Carlsbad) via Malca-Amit.
    turnaround: { Standard: null },
    transitDaysFromAntwerp: 0,
    statusNote: "Lab closed July 2022 — submit GIA grading via GIA New York / Carlsbad.",
    surcharge: { SuperFast: 100 },
    extras: { sealing: false, type2a: true, inscription: true, borderlineFeedback: true, originReport: false },
    pricing: {
      // GIA's weight-bracket STRUCTURE is confirmed; the USD per-bracket prices
      // sit behind a bot-wall + canvas PDF and could not be auto-extracted, so
      // every band ships price:null for the operator to fill (their negotiated
      // rate overrides anyway). 24-Hour Service = +100% (SuperFast).
      mode: "tiered",
      reportTypes: [
        {
          key: "full",
          label: "Diamond Grading Report",
          priceMode: "flat",
          bands: [
            { fromCt: 0.15, toCt: 0.22, price: null },
            { fromCt: 0.23, toCt: 0.46, price: null },
            { fromCt: 0.47, toCt: 0.69, price: null },
            { fromCt: 0.7, toCt: 0.99, price: null },
            { fromCt: 1.0, toCt: 1.19, price: null },
            { fromCt: 1.2, toCt: 1.49, price: null },
            { fromCt: 1.5, toCt: 1.99, price: null },
            { fromCt: 2.0, toCt: 2.99, price: null },
            { fromCt: 3.0, toCt: 3.99, price: null },
            { fromCt: 4.0, toCt: 4.99, price: null },
            { fromCt: 5.0, toCt: 5.99, price: null },
            { fromCt: 6.0, toCt: 7.99, price: null },
            { fromCt: 8.0, toCt: 9.99, price: null },
            { fromCt: 10.0, toCt: 11.99, price: null },
            { fromCt: 12.0, toCt: 14.99, price: null },
            { fromCt: 15.0, toCt: 19.99, price: null },
            { fromCt: 20.0, toCt: 24.99, price: null },
            { fromCt: 25.0, toCt: 29.99, price: null },
            { fromCt: 30.0, toCt: 39.99, price: null },
            { fromCt: 40.0, toCt: 49.99, price: null },
            { fromCt: 50.0, toCt: null, price: null },
          ],
        },
        {
          key: "dossier",
          label: "Diamond Dossier (<2ct)",
          priceMode: "flat",
          bands: [
            { fromCt: 0.15, toCt: 0.22, price: null },
            { fromCt: 0.23, toCt: 0.29, price: null },
            { fromCt: 0.3, toCt: 0.39, price: null },
            { fromCt: 0.4, toCt: 0.49, price: null },
            { fromCt: 0.5, toCt: 0.69, price: null },
            { fromCt: 0.7, toCt: 0.99, price: null },
            { fromCt: 1.0, toCt: 1.49, price: null },
            { fromCt: 1.5, toCt: 1.99, price: null },
          ],
        },
      ],
      extraPrices: {
        inscription: { price: null },
        type2a: { price: null },
        borderlineFeedback: { price: null },
      },
      sourceUrl: "https://www.gia.edu/gem-lab-service/fees-and-payment",
    },
    submissionIdFormat: "GIA-YYYY-MM-NNNN",
    emailDomains: ["gia.edu"],
    contact: "GIA Antwerp counter",
    currency: "USD",
    active: false,
  },
  {
    key: "GIA-NY",
    label: "GIA New York",
    city: "New York, NY",
    // GIA's Antwerp lab closed in 2022 → from Antwerp, GIA grading ships to GIA's
    // US labs. GIA quotes a live, volume-driven estimate (~5 working days
    // baseline) — no fixed SLA, no standing express for NEW grading. Antwerp→NY
    // ~3 working days each way (insured air-freight + US customs; estimate).
    turnaround: { Standard: 5 },
    transitDaysFromAntwerp: 3,
    statusNote: "GIA quotes a live ~5-day estimate (volume-driven, not a fixed SLA).",
    surcharge: {},
    extras: { sealing: false, type2a: true, inscription: true, borderlineFeedback: true, originReport: false },
    pricing: {
      // Same GIA USD list as Antwerp (account-agnostic global schedule).
      mode: "tiered",
      reportTypes: [
        {
          key: "full",
          label: "Diamond Grading Report",
          priceMode: "flat",
          bands: [
            { fromCt: 0.15, toCt: 0.22, price: null },
            { fromCt: 0.23, toCt: 0.46, price: null },
            { fromCt: 0.47, toCt: 0.69, price: null },
            { fromCt: 0.7, toCt: 0.99, price: null },
            { fromCt: 1.0, toCt: 1.19, price: null },
            { fromCt: 1.2, toCt: 1.49, price: null },
            { fromCt: 1.5, toCt: 1.99, price: null },
            { fromCt: 2.0, toCt: 2.99, price: null },
            { fromCt: 3.0, toCt: 3.99, price: null },
            { fromCt: 4.0, toCt: 4.99, price: null },
            { fromCt: 5.0, toCt: 5.99, price: null },
            { fromCt: 6.0, toCt: 7.99, price: null },
            { fromCt: 8.0, toCt: 9.99, price: null },
            { fromCt: 10.0, toCt: 11.99, price: null },
            { fromCt: 12.0, toCt: 14.99, price: null },
            { fromCt: 15.0, toCt: 19.99, price: null },
            { fromCt: 20.0, toCt: 24.99, price: null },
            { fromCt: 25.0, toCt: 29.99, price: null },
            { fromCt: 30.0, toCt: 39.99, price: null },
            { fromCt: 40.0, toCt: 49.99, price: null },
            { fromCt: 50.0, toCt: null, price: null },
          ],
        },
        {
          key: "dossier",
          label: "Diamond Dossier (<2ct)",
          priceMode: "flat",
          bands: [
            { fromCt: 0.15, toCt: 0.22, price: null },
            { fromCt: 0.23, toCt: 0.29, price: null },
            { fromCt: 0.3, toCt: 0.39, price: null },
            { fromCt: 0.4, toCt: 0.49, price: null },
            { fromCt: 0.5, toCt: 0.69, price: null },
            { fromCt: 0.7, toCt: 0.99, price: null },
            { fromCt: 1.0, toCt: 1.49, price: null },
            { fromCt: 1.5, toCt: 1.99, price: null },
          ],
        },
      ],
      extraPrices: {
        inscription: { price: null },
        type2a: { price: null },
        borderlineFeedback: { price: null },
      },
      sourceUrl: "https://www.gia.edu/gem-lab-service/fees-and-payment",
    },
    submissionIdFormat: "GIA-YYYY-MM-NNNN",
    emailDomains: ["gia.edu"],
    contact: "GIA New York counter",
    currency: "USD",
    active: true,
  },
  {
    key: "GIA-CARL",
    label: "GIA Carlsbad",
    city: "Carlsbad, CA",
    // GIA HQ lab. Same live ~5-day estimate. Antwerp→Carlsbad (US west coast)
    // ~4 working days each way (insured air-freight + US customs; estimate).
    turnaround: { Standard: 5 },
    transitDaysFromAntwerp: 4,
    statusNote: "GIA quotes a live ~5-day estimate (volume-driven, not a fixed SLA).",
    surcharge: {},
    extras: { sealing: false, type2a: true, inscription: true, borderlineFeedback: true, originReport: false },
    pricing: {
      // Same GIA USD list (account-agnostic global schedule); USD prices are
      // operator-entered (GIA's USD PDF is bot-walled).
      mode: "tiered",
      reportTypes: [
        {
          key: "full",
          label: "Diamond Grading Report",
          priceMode: "flat",
          bands: [
            { fromCt: 0.15, toCt: 0.22, price: null },
            { fromCt: 0.23, toCt: 0.46, price: null },
            { fromCt: 0.47, toCt: 0.69, price: null },
            { fromCt: 0.7, toCt: 0.99, price: null },
            { fromCt: 1.0, toCt: 1.19, price: null },
            { fromCt: 1.2, toCt: 1.49, price: null },
            { fromCt: 1.5, toCt: 1.99, price: null },
            { fromCt: 2.0, toCt: 2.99, price: null },
            { fromCt: 3.0, toCt: 3.99, price: null },
            { fromCt: 4.0, toCt: 4.99, price: null },
            { fromCt: 5.0, toCt: 5.99, price: null },
            { fromCt: 6.0, toCt: 7.99, price: null },
            { fromCt: 8.0, toCt: 9.99, price: null },
            { fromCt: 10.0, toCt: 11.99, price: null },
            { fromCt: 12.0, toCt: 14.99, price: null },
            { fromCt: 15.0, toCt: 19.99, price: null },
            { fromCt: 20.0, toCt: 24.99, price: null },
            { fromCt: 25.0, toCt: 29.99, price: null },
            { fromCt: 30.0, toCt: 39.99, price: null },
            { fromCt: 40.0, toCt: 49.99, price: null },
            { fromCt: 50.0, toCt: null, price: null },
          ],
        },
        {
          key: "dossier",
          label: "Diamond Dossier (<2ct)",
          priceMode: "flat",
          bands: [
            { fromCt: 0.15, toCt: 0.22, price: null },
            { fromCt: 0.23, toCt: 0.29, price: null },
            { fromCt: 0.3, toCt: 0.39, price: null },
            { fromCt: 0.4, toCt: 0.49, price: null },
            { fromCt: 0.5, toCt: 0.69, price: null },
            { fromCt: 0.7, toCt: 0.99, price: null },
            { fromCt: 1.0, toCt: 1.49, price: null },
            { fromCt: 1.5, toCt: 1.99, price: null },
          ],
        },
      ],
      extraPrices: {
        inscription: { price: null },
        type2a: { price: null },
        borderlineFeedback: { price: null },
      },
      sourceUrl: "https://www.gia.edu/gem-lab-service/fees-and-payment",
    },
    submissionIdFormat: "GIA-YYYY-MM-NNNN",
    emailDomains: ["gia.edu"],
    contact: "GIA Carlsbad counter",
    currency: "USD",
    active: true,
  },
  {
    key: "SSEF",
    label: "SSEF",
    city: "Basel, CH",
    // SSEF: ~2 weeks standard (~10 working days); Express = 3 working days at
    // +50% (mapped to Fast), appointment fixed in advance. Antwerp→Basel ~2 days
    // each way by insured courier.
    turnaround: { Standard: 10, Fast: 3 },
    transitDaysFromAntwerp: 2,
    statusNote: "Express (3-day) needs an appointment fixed in advance.",
    surcharge: { Fast: 50 },
    extras: { sealing: false, type2a: false, inscription: false, borderlineFeedback: true, originReport: true },
    pricing: {
      // Colored-stone lab — prices per stone, CHF ex-VAT, eff 2026-03. ID vs
      // ID+Origin is the report-type axis (origin ≈ doubles the fee). Endpoints
      // confirmed from ssef.ch/PriceList.pdf; the full per-tier ladder above
      // 1.99ct is quote here until transcribed.
      mode: "tiered",
      reportTypes: [
        {
          key: "id",
          label: "ID Report",
          priceMode: "flat",
          bands: [
            { fromCt: 0, toCt: 1.99, price: 375 },
            { fromCt: 2.0, toCt: null, price: null },
          ],
        },
        {
          key: "id-origin",
          label: "ID + Origin Report",
          priceMode: "flat",
          bands: [
            { fromCt: 0, toCt: 1.99, price: 750 },
            { fromCt: 2.0, toCt: null, price: null },
          ],
        },
        {
          key: "appendix",
          label: "Premium Appendix (research)",
          priceMode: "flat",
          bands: [{ fromCt: 0, toCt: null, price: 2500 }],
        },
      ],
      extraPrices: {},
      effectiveDate: "2026-03-01",
      sourceUrl: "https://www.ssef.ch/PriceList.pdf",
    },
    submissionIdFormat: "SSEF-YYYY-NNNNN",
    emailDomains: ["ssef.ch"],
    contact: "SSEF counter",
    currency: "CHF",
    active: true,
  },
  {
    key: "GUB",
    label: "Gübelin",
    city: "Lucerne, CH",
    // Gem Passport ~10 working days (0.5–3ct); full reports are case-based with
    // no fixed SLA. Antwerp→Lucerne ~2 days each way by insured courier.
    turnaround: { Standard: 10 },
    transitDaysFromAntwerp: 2,
    statusNote: "Full reports are quote/case-based timing; Gem Passport ~10 days.",
    surcharge: {},
    extras: { sealing: false, type2a: false, inscription: false, borderlineFeedback: true, originReport: true },
    pricing: {
      // Gübelin does not publish a public tier table ("schedule provided on
      // request"). Quote-only. The single public flat fee is the Gem Passport
      // (CHF 200, unmounted emerald/ruby/blue sapphire ≤3ct). Full report
      // range guidance ~CHF 250–2,500.
      mode: "quote",
      reportTypes: [
        {
          key: "gem-passport",
          label: "Gem Passport (AI, ≤3ct)",
          priceMode: "flat",
          bands: [{ fromCt: 0, toCt: 3.0, price: 200 }],
        },
        {
          key: "full",
          label: "Gemmological Report",
          priceMode: "flat",
          bands: [{ fromCt: 0, toCt: null, price: null }],
        },
      ],
      extraPrices: {},
      indicativeFlat: 250,
      sourceUrl: "https://gubelingemlab.com/prices/",
    },
    submissionIdFormat: "GUB-NNNNNN",
    emailDomains: ["gubelinlab.com"],
    contact: "Gübelin counter",
    currency: "CHF",
    active: true,
  },
  {
    key: "GRS",
    label: "GRS GemResearch Swisslab",
    city: "Lucerne, CH",
    // Colored-stone lab (ruby / sapphire / emerald) + origin determination +
    // treatment detection, Lucerne HQ (also a Bangkok lab). Quote / case-based
    // like SSEF + Gübelin — prices + turnaround not seeded yet; the monthly lab
    // watcher will surface its published figures. Antwerp→Lucerne ~2 days each way.
    turnaround: { Standard: null },
    transitDaysFromAntwerp: 2,
    statusNote: "Quote-based (coloured stones + origin) — prices not seeded yet; confirm per submission.",
    surcharge: {},
    extras: { sealing: false, type2a: false, inscription: false, borderlineFeedback: true, originReport: true },
    pricing: {
      mode: "quote",
      reportTypes: [
        { key: "full", label: "GRS Report", priceMode: "flat", bands: [{ fromCt: 0, toCt: null, price: null }] },
        { key: "id-origin", label: "GRS + Origin", priceMode: "flat", bands: [{ fromCt: 0, toCt: null, price: null }] },
      ],
      extraPrices: {},
      sourceUrl: "https://gemresearch.ch/",
    },
    submissionIdFormat: "GRS-NNNNNN",
    emailDomains: ["gemresearch.ch"],
    contact: "GRS counter",
    currency: "CHF",
    active: true,
  },
];

/* Versioned key. Bumped v1 → v2 with the price-book model (2026-05-29), then
   v2 → v3 when the lab catalogue itself changed (GIA Antwerp closed → GIA New
   York + Carlsbad; GRS added). Bumping the key is how an existing browser picks
   up a changed DEFAULT_LABS catalogue — otherwise getLabs() returns the stale
   persisted array and the new/removed labs never appear. migrateLab still runs
   so a future shape change has a landing spot. */
const KEY = "br-labs-config-v3";

/** Wrap a legacy (v1) row — which carried a flat `defaultCostUsd` and no
    `pricing` — into the v2 price-book shape so old localStorage survives. */
function migrateLab(raw: unknown): LabConfig {
  const lab = raw as LabConfig & { defaultCostUsd?: number };
  // Backfill transit (added with the times model) from the seed, else 0 —
  // stored v1/v2 rows predate the field and it's a required number.
  const seed = DEFAULT_LABS.find((d) => d.key === lab.key);
  const withTransit: LabConfig = {
    ...lab,
    transitDaysFromAntwerp:
      typeof lab.transitDaysFromAntwerp === "number"
        ? lab.transitDaysFromAntwerp
        : (seed?.transitDaysFromAntwerp ?? 0),
  };
  if (withTransit.pricing && Array.isArray(withTransit.pricing.reportTypes)) return withTransit;
  const flat = typeof lab.defaultCostUsd === "number" ? lab.defaultCostUsd : null;
  return {
    ...withTransit,
    pricing: {
      mode: flat != null ? "tiered" : "quote",
      reportTypes: [
        {
          key: "full",
          label: "Grading report",
          priceMode: "flat",
          bands: [{ fromCt: 0, toCt: null, price: flat }],
        },
      ],
      extraPrices: {},
      indicativeFlat: flat,
    },
  };
}

export function getLabs(): LabConfig[] {
  if (typeof window === "undefined") return DEFAULT_LABS;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_LABS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_LABS;
    return parsed.map(migrateLab);
  } catch {
    return DEFAULT_LABS;
  }
}

export function saveLabs(labs: LabConfig[]) {
  if (typeof window === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(labs));
  window.dispatchEvent(new Event("br-labs-config-changed"));
}

export function resetLabs() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(KEY);
  window.dispatchEvent(new Event("br-labs-config-changed"));
}

export function getActiveLabs(): LabConfig[] {
  return getLabs().filter((l) => l.active);
}
