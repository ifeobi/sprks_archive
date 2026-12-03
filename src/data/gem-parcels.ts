/* ═══ SPRKS GEM PARCELS — parcels / lots / matched sets ═══
   Coloured-stone parcels come in four distinct shapes, none of which map
   cleanly onto the diamond sieve/mm/average-$/ct model used by src/data/parcels.ts:

     • Calibrated — uniform shape × mm × treatment, priced per piece.
     • Mixed      — heterogeneous mine-run lot, priced per carat.
     • Matched    — pair / trilogy / suite with matching characteristics.
     • Melee      — very small stones, priced per carat in bulk.

   See src/docs/briefs/gems-section.md §3.9 for the gem-dealer perspective.

   Phase A: mock data. Phase B: API-backed. */
/* eslint-disable */

import type {
  GemSpecies,
  GemVariety,
  TreatmentCode,
  TreatmentSummary,
  GemShape,
  PriceTier,
} from "@/data/gems-settings";
import type { TreatmentEntry, GemMedia } from "@/data/gems";

export type GemParcelKind = "calibrated" | "mixed" | "matched" | "melee";

/** One row of a calibrated / melee / matched layout. */
export type GemParcelLayout = {
  id: string;                      // "L-001"
  shape: GemShape;
  mmSize: string;                  // "3.0" (round), "4x3" (oval), "5x3" (marquise), "1.5" (melee)
  approxCtEach?: number;
  count: number;
  totalCt?: number;
  pricePerPc?: number;
  pricePerCt?: number;
};

export type GemParcelEvent = {
  id: string;
  parcelId: string;
  date: string;                    // DD.MM.YY
  dateISO: string;                 // YYYY-MM-DD
  type: "CREATE" | "PURCH" | "CERT" | "SORT" | "ALLOC" | "SALE" | "DOC" | "STATUS" | "CORRECTION" | "NOTE";
  title: string;
  detail?: string;
  amount?: number;
  currency?: "EUR" | "USD" | "GBP" | "AED";
  balance?: number;
  doc?: string;
  actor?: string;
  locked?: boolean;
};

export type GemParcel = {
  /* Identity */
  id: string;                      // "GP25-RUB-001"
  kind: GemParcelKind;

  /* Entity ownership */
  ownerEntity: "br" | "oj" | "gd";
  originEntity?: "br" | "oj" | "gd";

  /* Classification */
  species: GemSpecies;
  variety: GemVariety;
  tradeColor?: string;

  /* Treatment */
  treatments: TreatmentEntry[];
  treatmentSummary: TreatmentSummary;

  /* Origin */
  country?: string;
  region?: string;
  originMixed?: boolean;
  originCertainty: "none" | "stated" | "tested";

  /* Quality */
  priceTier: PriceTier;

  /* Contents — shape depends on kind */
  layouts?: GemParcelLayout[];     // calibrated / matched / melee
  totalCt?: number;                // mixed / melee aggregate
  totalPcs?: number;
  minCtEach?: number;              // mixed lots
  maxCtEach?: number;
  avgCtEach?: number;

  /* Pricing */
  pricingMode: "per-pc" | "per-ct" | "per-lot";
  pricePerCt?: number;
  pricePerPc?: number;
  totalValueUsd: number;           // total wholesale value at ask
  costUsd?: number;
  currency: "EUR" | "USD" | "GBP" | "AED";

  /* Status & location */
  sc: string;                      // GemStatus
  loc: string;
  flg?: string;
  shf?: string;
  own: string;                     // OS | PT-xx | CO-xx | EX-xx

  /* Media */
  media: GemMedia[];

  /* Audit */
  purch?: { date: string; from: string; doc: string };

  /* Short description for list row */
  summary: string;

  /* Events */
  events: GemParcelEvent[];

  /* ─── Goods In/Out Phase A — paper trail flags ─── */
  pendingOutOn?: string;     // doc this parcel is on as outbound draft
  pendingInOn?: string;      // pipeline-br.md — draft PI/PS/CI this parcel is expected on
  fromDoc?: string;          // doc this parcel came in on — paper trail anchor
  lockedByDraft?: boolean;   // locked from outside changes while on a draft
};

/* ─── Test data — 6 parcels covering all 4 kinds + entity mix ─── */

export const gemParcelsData: GemParcel[] = [
  /* 1. Calibrated ruby melee for halo production */
  {
    id: "GP25-RUB-001",
    kind: "calibrated",
    ownerEntity: "br",
    species: "corundum",
    variety: "ruby",
    treatments: [{ code: "H", detail: "Standard heat", disclosed: true }],
    treatmentSummary: "minor",
    country: "MZ",
    region: "Montepuez",
    originCertainty: "stated",
    priceTier: "commercial",
    layouts: [
      { id: "L-001", shape: "round", mmSize: "3.0", approxCtEach: 0.105, count: 24, totalCt: 2.52, pricePerPc: 45,  pricePerCt: 428 },
      { id: "L-002", shape: "round", mmSize: "2.5", approxCtEach: 0.070, count: 36, totalCt: 2.52, pricePerPc: 28,  pricePerCt: 400 },
      { id: "L-003", shape: "round", mmSize: "2.0", approxCtEach: 0.045, count: 48, totalCt: 2.16, pricePerPc: 14,  pricePerCt: 311 },
    ],
    totalCt: 7.20,
    totalPcs: 108,
    pricingMode: "per-pc",
    totalValueUsd: 2592, // 24×45 + 36×28 + 48×14 = 1080 + 1008 + 504
    costUsd: 2140,
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Parcel Safe / P-01",
    own: "OS",
    media: [
      { t: "stills", l: "Parcel sorted by size" },
    ],
    purch: { date: "02.02.25", from: "Gemfields Mozambique", doc: "PI-2025-009" },
    summary: "Calibrated ruby halo set · 3.0 / 2.5 / 2.0 mm round · 108 pcs",
    events: [
      { id: "p1-e1", parcelId: "GP25-RUB-001", date: "02.02.25", dateISO: "2025-02-02", type: "PURCH", title: "Purchase",              detail: "108-pc halo set from Gemfields Mozambique", amount: -2140, currency: "USD", balance: -2140, doc: "PI-2025-009", actor: "Ben", locked: true },
      { id: "p1-e2", parcelId: "GP25-RUB-001", date: "03.02.25", dateISO: "2025-02-03", type: "SORT",  title: "Sorted by mm",           detail: "Split into 3 layouts: 3.0mm×24, 2.5mm×36, 2.0mm×48", actor: "Ben" },
      { id: "p1-e3", parcelId: "GP25-RUB-001", date: "05.02.25", dateISO: "2025-02-05", type: "STATUS", title: "Available — In Stock",   detail: "Parcel activated", actor: "Ben" },
    ],
  },

  /* 2. Mixed-lot Mogok unheated sapphire mine run */
  {
    id: "GP25-SAP-005",
    kind: "mixed",
    ownerEntity: "br",
    species: "corundum",
    variety: "sapphire",
    tradeColor: undefined,
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "MM",
    region: "Mogok",
    originCertainty: "stated",
    priceTier: "fine",
    totalCt: 50.00,
    totalPcs: 30,
    minCtEach: 0.80,
    maxCtEach: 2.50,
    avgCtEach: 1.67,
    pricingMode: "per-ct",
    pricePerCt: 1800,
    totalValueUsd: 90000,
    costUsd: 72000,
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Parcel Safe / P-03",
    own: "PT-Volkov",
    media: [
      { t: "stills", l: "Lot photograph — full spread" },
      { t: "stills", l: "Representative faceted pieces" },
    ],
    purch: { date: "15.01.25", from: "U Win Myint (Mogok direct)", doc: "PI-2025-002" },
    summary: "Mogok unheated sapphire mine run · 30 pcs · 50 ct · 0,80–2,50 ct each",
    events: [
      { id: "p2-e1", parcelId: "GP25-SAP-005", date: "15.01.25", dateISO: "2025-01-15", type: "PURCH", title: "Purchase", detail: "30-pc mine run from U Win Myint, Mogok direct", amount: -72000, currency: "USD", balance: -72000, doc: "PI-2025-002", actor: "Ben", locked: true },
      { id: "p2-e2", parcelId: "GP25-SAP-005", date: "20.01.25", dateISO: "2025-01-20", type: "STATUS", title: "Available — In Stock", actor: "Ben" },
      { id: "p2-e3", parcelId: "GP25-SAP-005", date: "10.02.25", dateISO: "2025-02-10", type: "NOTE",  title: "Partner split recorded", detail: "60% BR / 40% Volkov per PT-agreement-2025-02", actor: "Ben" },
    ],
  },

  /* 3. Zambian emerald melee parcel (oil-treated commercial grade) */
  {
    id: "GP25-EMR-003",
    kind: "melee",
    ownerEntity: "br",
    species: "beryl",
    variety: "emerald",
    treatments: [{ code: "F1", detail: "Minor cedar oil", disclosed: true }],
    treatmentSummary: "minor",
    country: "ZM",
    region: "Kagem",
    originCertainty: "stated",
    priceTier: "commercial",
    layouts: [
      { id: "L-001", shape: "oval",  mmSize: "1.5x1.0", approxCtEach: 0.012, count: 120, totalCt: 1.44, pricePerPc: 6,   pricePerCt: 500 },
      { id: "L-002", shape: "round", mmSize: "1.2",     approxCtEach: 0.015, count: 200, totalCt: 3.00, pricePerPc: 4.6, pricePerCt: 307 },
      { id: "L-003", shape: "round", mmSize: "1.0",     approxCtEach: 0.010, count: 180, totalCt: 1.80, pricePerPc: 2.8, pricePerCt: 280 },
    ],
    totalCt: 6.24,
    totalPcs: 500,
    pricingMode: "per-pc",
    totalValueUsd: 2144, // 120×6 + 200×4.6 + 180×2.8 = 720+920+504
    costUsd: 1740,
    currency: "USD",
    sc: "HLD-PF",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Parcel Safe / P-05",
    own: "OS",
    media: [
      { t: "stills", l: "Parcel in sieve" },
    ],
    purch: { date: "25.02.25", from: "Gemfields Zambia", doc: "PI-2025-013" },
    summary: "Zambian emerald melee · 500 pcs · 1.0–1.5 mm mix",
    events: [
      { id: "p3-e1", parcelId: "GP25-EMR-003", date: "25.02.25", dateISO: "2025-02-25", type: "PURCH", title: "Purchase",           detail: "500-pc melee from Gemfields Zambia", amount: -1740, currency: "USD", balance: -1740, doc: "PI-2025-013", actor: "Ben", locked: true },
      { id: "p3-e2", parcelId: "GP25-EMR-003", date: "01.03.25", dateISO: "2025-03-01", type: "SORT", title: "Sorted into 3 layouts", actor: "Ben" },
      { id: "p3-e3", parcelId: "GP25-EMR-003", date: "28.03.25", dateISO: "2025-03-28", type: "DOC",  title: "Pro-forma issued",    detail: "PF-2025-052 — held for Ajediam pavé setting order", doc: "PF-2025-052", actor: "Ben" },
    ],
  },

  /* 4. Matched tsavorite earring pair */
  {
    id: "GP25-TSV-001",
    kind: "matched",
    ownerEntity: "br",
    species: "garnet",
    variety: "tsavorite",
    tradeColor: "vivid-green",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "KE",
    region: "Tsavo",
    originCertainty: "stated",
    priceTier: "fine",
    layouts: [
      { id: "L-001", shape: "oval", mmSize: "5x4", approxCtEach: 0.60, count: 2, totalCt: 1.20, pricePerPc: 1750, pricePerCt: 2917 },
    ],
    totalCt: 1.20,
    totalPcs: 2,
    pricingMode: "per-pc",
    totalValueUsd: 3500,
    costUsd: 2800,
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-02 / Pair-case-01",
    own: "OS",
    media: [
      { t: "stills", l: "Matched pair — side by side" },
    ],
    purch: { date: "12.03.25", from: "Bridges Tsavorite (Nairobi)", doc: "PI-2025-016" },
    summary: "Matched tsavorite earring pair · 5×4 mm oval · 1,20 ct total",
    events: [
      { id: "p4-e1", parcelId: "GP25-TSV-001", date: "12.03.25", dateISO: "2025-03-12", type: "PURCH",  title: "Purchase",   detail: "Matched pair from Bridges Tsavorite", amount: -2800, currency: "USD", balance: -2800, doc: "PI-2025-016", actor: "Ben", locked: true },
      { id: "p4-e2", parcelId: "GP25-TSV-001", date: "14.03.25", dateISO: "2025-03-14", type: "STATUS", title: "Available — In Stock", actor: "Ben" },
    ],
  },

  /* 5. Mahenge spinel mixed lot (premium tier) */
  {
    id: "GP25-SPN-002",
    kind: "mixed",
    ownerEntity: "br",
    species: "spinel",
    variety: "mahenge-spinel",
    tradeColor: "mahenge-pink",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "TZ",
    region: "Mahenge",
    originCertainty: "stated",
    priceTier: "fine",
    totalCt: 18.50,
    totalPcs: 8,
    minCtEach: 1.80,
    maxCtEach: 3.50,
    avgCtEach: 2.31,
    pricingMode: "per-ct",
    pricePerCt: 3500,
    totalValueUsd: 64750,
    costUsd: 52800,
    currency: "USD",
    sc: "WRK-CRT",
    loc: "CH",
    flg: "🇨🇭",
    shf: "At SSEF (full set)",
    own: "OS",
    media: [
      { t: "stills", l: "Full set before sending to lab" },
    ],
    purch: { date: "18.02.25", from: "Tanzanite One Trading", doc: "PI-2025-011" },
    summary: "Mahenge spinel mixed lot · 8 pcs · 18,50 ct · 1,80–3,50 ct",
    events: [
      { id: "p5-e1", parcelId: "GP25-SPN-002", date: "18.02.25", dateISO: "2025-02-18", type: "PURCH", title: "Purchase",         detail: "8-pc Mahenge lot from Tanzanite One", amount: -52800, currency: "USD", balance: -52800, doc: "PI-2025-011", actor: "Ben", locked: true },
      { id: "p5-e2", parcelId: "GP25-SPN-002", date: "05.04.25", dateISO: "2025-04-05", type: "CERT",  title: "Sent to SSEF",     detail: "Full set sent for origin + colour calls — expected return 30.05.25", actor: "Ben" },
    ],
  },

  /* 6. Calibrated matched Ceylon sapphire pair */
  {
    id: "GP25-SAP-019",
    kind: "calibrated",
    ownerEntity: "br",
    species: "corundum",
    variety: "sapphire",
    treatments: [{ code: "H", detail: "Standard heat", disclosed: true }],
    treatmentSummary: "minor",
    country: "LK",
    region: "Ratnapura",
    originCertainty: "stated",
    priceTier: "good",
    layouts: [
      { id: "L-001", shape: "round", mmSize: "4.5", approxCtEach: 0.525, count: 2, totalCt: 1.05, pricePerPc: 900, pricePerCt: 1714 },
    ],
    totalCt: 1.05,
    totalPcs: 2,
    pricingMode: "per-pc",
    totalValueUsd: 1800,
    costUsd: 1420,
    currency: "USD",
    sc: "HLD-CO",
    loc: "PAR",
    flg: "🇫🇷",
    shf: "SampleRetailCo consignment",
    own: "CO-Laurent",
    media: [
      { t: "stills", l: "Matched pair" },
    ],
    purch: { date: "10.03.25", from: "Premadasa Gems (Colombo)", doc: "PI-2025-014" },
    summary: "Matched calibrated Ceylon sapphire pair · 4.5 mm round",
    events: [
      { id: "p6-e1", parcelId: "GP25-SAP-019", date: "10.03.25", dateISO: "2025-03-10", type: "PURCH", title: "Purchase",        detail: "Matched 4.5mm pair from Premadasa Gems", amount: -1420, currency: "USD", balance: -1420, doc: "PI-2025-014", actor: "Ben", locked: true },
      { id: "p6-e2", parcelId: "GP25-SAP-019", date: "22.03.25", dateISO: "2025-03-22", type: "DOC",    title: "Consigned to SampleRetailCo", detail: "CO-2025-019 — 30-day memo for engagement ring commission", doc: "CO-2025-019", actor: "Ben" },
    ],
  },

  /* ─── SampleJewelryCo-owned gem parcel (ownerEntity:"oj") — calibrated sapphire
     melee for pavé production. EUR. Distinct OJGP- id. ─── */
  {
    id: "OJGP26-SAP-001",
    kind: "calibrated",
    ownerEntity: "oj",
    species: "corundum",
    variety: "sapphire",
    tradeColor: "royal-blue",
    treatments: [{ code: "H", detail: "Standard heat", disclosed: true }],
    treatmentSummary: "minor",
    country: "LK",
    region: "Ratnapura",
    originCertainty: "stated",
    priceTier: "good",
    layouts: [
      { id: "OJL-001", shape: "round", mmSize: "2.0", approxCtEach: 0.040, count: 60, totalCt: 2.40, pricePerPc: 18, pricePerCt: 450 },
      { id: "OJL-002", shape: "round", mmSize: "1.5", approxCtEach: 0.018, count: 90, totalCt: 1.62, pricePerPc: 9,  pricePerCt: 500 },
    ],
    totalCt: 4.02,
    totalPcs: 150,
    pricingMode: "per-pc",
    totalValueUsd: 1890, // 60×18 + 90×9 = 1080 + 810
    costUsd: 1520,
    currency: "EUR",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "OJ-Parcel / P-01",
    own: "OS",
    media: [
      { t: "stills", l: "Calibrated melee by size" },
    ],
    purch: { date: "14.03.26", from: "Ceylon Gem House (Colombo)", doc: "OJ-PI-2026-016" },
    summary: "Calibrated royal-blue sapphire pavé melee · 2.0 / 1.5 mm round · 150 pcs",
    events: [
      { id: "ojp1-e1", parcelId: "OJGP26-SAP-001", date: "14.03.26", dateISO: "2026-03-14", type: "PURCH", title: "Purchase", detail: "150-pc calibrated melee from Ceylon Gem House", amount: -1520, currency: "EUR", balance: -1520, doc: "OJ-PI-2026-016", actor: "Ben", locked: true },
      { id: "ojp1-e2", parcelId: "OJGP26-SAP-001", date: "16.03.26", dateISO: "2026-03-16", type: "STATUS", title: "Available — In Stock", detail: "Parcel activated for pavé production", actor: "Ben" },
    ],
  },
];

export const gemParcelById: Record<string, GemParcel> = Object.fromEntries(
  gemParcelsData.map((p) => [p.id, p]),
);
