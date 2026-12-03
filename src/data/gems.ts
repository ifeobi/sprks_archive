/* ═══ SPRKS GEMS — individual stones (singles) ═══
   Colored gemstone records. Separate from diamond Stone (stones.ts) because
   gems use species/variety classification, Munsell color, type-aware clarity,
   CIBJO treatment codes, origin as a first-class pricing lever, and no RAP.

   See src/docs/briefs/gems-section.md for full background.

   Phase A: mock data. Phase B: API-backed. */
/* eslint-disable */

import type {
  GemSpecies,
  GemVariety,
  GemColorHue,
  GemColorTone,
  GemColorSaturation,
  GemClarityGrade,
  ClarityType,
  TreatmentCode,
  TreatmentSummary,
  GemShape,
  GemCutStyle,
  PriceTier,
  GemPhenomenon,
} from "@/data/gems-settings";

/* ─── Treatment entry ─── */

export type TreatmentEntry = {
  code: TreatmentCode;
  detail?: string;
  disclosed: boolean;
};

/* ─── Origin certainty ─── */

export type OriginCertainty = "none" | "stated" | "tested";

/* ─── Gem media ─── */

export type GemMediaKind = "cert" | "origin" | "stills" | "360" | "video" | "microscopy";

export type GemMedia = {
  t: GemMediaKind;
  l: string;       // label ("SSEF 103274", "Face up", etc.)
  url?: string;    // optional link
};

/* ─── Purchase provenance ─── */

export type GemPurchase = {
  date: string;             // DD.MM.YY
  from: string;             // seller name
  doc: string;              // PI-2025-NNN
  costPerCt?: number;       // USD per carat at purchase
};

/* ─── Gem record ─── */

export type Gem = {
  /* Identity */
  id: string;                       // e.g. "GR25-0001"
  /** DB row uuid (stones.id) — present on rows loaded from Supabase, absent
      on local seeds. The history spine keys on this. */
  uuid?: string;
  serial?: string;                  // internal barcode / RFID tag

  /* Entity ownership */
  ownerEntity: "br" | "oj" | "gd";
  originEntity?: "br" | "oj" | "gd";

  /* Set membership — reserved for future Couples / Layouts */
  setId?: string;
  setRole?: string;

  /* Classification */
  species: GemSpecies;
  variety: GemVariety;
  tradeColor?: string;              // trade colour call code, e.g. "pigeon-blood"
  phenomenon?: GemPhenomenon;

  /* Lab report */
  lab?: string;                     // GemLab code
  reportNo?: string;
  reportDate?: string;              // ISO-8601 YYYY-MM-DD
  reportType?: "identification" | "origin" | "full-grading" | "mini";

  /* Size & shape */
  ct: number;
  shape: GemShape;
  cutStyle: GemCutStyle;
  cutQuality?: "excellent" | "very-good" | "good" | "fair" | "poor" | "commercial";
  lenMm?: number;
  widMm?: number;
  depMm?: number;

  /* Colour (Munsell) */
  hue: GemColorHue;
  tone: GemColorTone;
  saturation: GemColorSaturation;
  colorDescriptor?: string;         // free-text human description

  /* Clarity */
  clarityType: ClarityType;         // 1 | 2 | 3
  clarity: GemClarityGrade;

  /* Treatment */
  treatments: TreatmentEntry[];     // at least 1 entry — "N" for untreated
  treatmentSummary: TreatmentSummary;

  /* Origin */
  country?: string;                 // ISO-2
  region?: string;
  mine?: string;
  originCertainty: OriginCertainty;
  originReportLab?: string;         // GemLab code

  /* Pricing — no RAP */
  costUsd?: number;
  costPerCtUsd?: number;
  askUsd?: number;
  askPerCtUsd?: number;
  priceTier?: PriceTier;
  currency: "EUR" | "USD" | "GBP" | "AED";

  /* Status & location */
  sc: string;                       // GemStatus code
  loc: string;                      // location code
  flg?: string;                     // flag emoji
  shf?: string;                     // shelf / safe slot
  own: string;                      // ownership meta: "OS" | "PT-..." | "CO-..." | "EX-..."

  /* Media */
  media: GemMedia[];

  /* Audit */
  purch?: GemPurchase;
  tags?: string[];

  /* Lab lifecycle (only populated when at lab) */
  labSentDate?: string;             // DD.MM.YY
  labExpectedReturn?: string;       // DD.MM.YY
  labReference?: string;            // "SSEF Tracking #..."

  /* ─── Goods In/Out Phase A — paper trail flags ─── */
  pendingOutOn?: string;
  pendingInOn?: string;      // pipeline-br.md — draft PI/PS/CI this gem is expected on
  fromDoc?: string;
  lockedByDraft?: boolean;
};

/* ─── Minimal StoneLike adapter for PartnerTab reuse ─── */

import type { StoneLike } from "@/ui/carats/stoneEventStore";

/** Cast a Gem into a StoneLike so PartnerTab / helpers can read it
    without any code change on their side. */
export function gemAsStoneLike(gem: Gem): StoneLike {
  return {
    id: gem.id,
    own: gem.own,
    total: gem.askUsd,
    ts: gem.askUsd ?? null,
    purch: gem.purch
      ? { date: gem.purch.date, from: gem.purch.from, doc: gem.purch.doc, rapAtBuy: gem.purch.costPerCt }
      : undefined,
    shape: gem.shape,
    ct: gem.ct,
    sc: gem.sc,
    media: gem.media.map((m) => ({ t: m.t, l: m.l })),
    lab: gem.lab,
  };
}

/* ─── Test data ─── */

/* Real-world references used below:
   - "GRS Type Pigeon's Blood" — GRS 1996/2017 criteria
   - "Royal Blue" — SSEF + Gübelin harmonisation 2015
   - "Padparadscha" — SSEF criterion
   - "Muzo Green" — Gübelin call for top Colombian emerald
   - "Neon Blue (Paraíba)" — GRS call for copper-bearing tourmaline
   - "Mahenge Pink" — GRS call, 2007 Mahenge discovery

   Carat weights use comma decimals for display (formatted at render).
   USD throughout BR; EUR shown only on OJ/GD owned stones.
*/

export const gemsData: Gem[] = [
  /* ─────────── Corundum — Rubies (3 stones) ─────────── */

  {
    id: "GR25-0014",
    serial: "RFID-GR14-2025",
    ownerEntity: "br",
    species: "corundum",
    variety: "ruby",
    tradeColor: "pigeon-blood",
    lab: "LOTUS",
    reportNo: "LGL-3124-20240318",
    reportDate: "2024-03-18",
    reportType: "origin",
    ct: 2.34,
    shape: "cushion",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 8.12,
    widMm: 6.04,
    depMm: 4.22,
    hue: "R",
    tone: 5,
    saturation: 6,
    colorDescriptor: "Vivid red, slight fluorescence under UV, high Cr, low Fe",
    clarityType: 2,
    clarity: "VS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "MM",
    region: "Mogok",
    mine: "Mogok Valley",
    originCertainty: "tested",
    originReportLab: "LOTUS",
    costUsd: 38000,
    costPerCtUsd: 16239,
    askUsd: 43290,
    askPerCtUsd: 18500,
    priceTier: "extra-fine",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-01 / R01-A03",
    own: "OS",
    media: [
      { t: "cert",   l: "Lotus LGL-3124-20240318", url: "https://example.com/lgl-3124.pdf" },
      { t: "origin", l: "Lotus Origin — Mogok, Burma" },
      { t: "stills", l: "Face-up photo" },
      { t: "stills", l: "Side profile" },
      { t: "microscopy", l: "Silk + rutile needles 10×" },
    ],
    purch: { date: "18.01.25", from: "U Htoo Gems (Mogok)", doc: "PI-2025-004", costPerCt: 16239 },
    tags: ["auction-candidate","unheated","burma"],
  },

  {
    id: "GR25-0039",
    ownerEntity: "br",
    species: "corundum",
    variety: "ruby",
    lab: "AIGS",
    reportNo: "AIGS-24-04817",
    reportDate: "2024-01-22",
    reportType: "full-grading",
    ct: 2.52,
    shape: "oval",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 8.82,
    widMm: 7.12,
    depMm: 4.58,
    hue: "R",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Strong red with slight purple modifier",
    clarityType: 2,
    clarity: "SI1",
    treatments: [{ code: "H(a)", detail: "Low-temperature thermal enhancement (standard Bangkok heat)", disclosed: true }],
    treatmentSummary: "minor",
    country: "MZ",
    region: "Montepuez",
    originCertainty: "tested",
    originReportLab: "AIGS",
    costUsd: 6800,
    costPerCtUsd: 2698,
    askUsd: 8064,
    askPerCtUsd: 3200,
    priceTier: "good",
    currency: "USD",
    sc: "HLD-PF",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-02 / R02-B05",
    own: "OS",
    media: [
      { t: "cert",   l: "AIGS-24-04817" },
      { t: "origin", l: "AIGS origin — Montepuez" },
      { t: "stills", l: "Face-up" },
    ],
    purch: { date: "22.01.25", from: "Gemfields Mozambique", doc: "PI-2025-007", costPerCt: 2698 },
  },

  {
    id: "GR25-0008",
    ownerEntity: "br",
    species: "corundum",
    variety: "star-ruby",
    phenomenon: "asterism-6",
    ct: 5.54,
    shape: "cabochon-oval",
    cutStyle: "cabochon",
    cutQuality: "good",
    lenMm: 10.84,
    widMm: 9.22,
    depMm: 6.02,
    hue: "rP",
    tone: 4,
    saturation: 4,
    colorDescriptor: "Purplish red with strong 6-ray star",
    clarityType: 2,
    clarity: "I1",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "LK",
    region: "Ratnapura",
    originCertainty: "stated",
    costUsd: 5200,
    costPerCtUsd: 939,
    askUsd: 6648,
    askPerCtUsd: 1200,
    priceTier: "good",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-03 / R04-C02",
    own: "OS",
    media: [
      { t: "stills", l: "Under point light — star visible" },
      { t: "stills", l: "Profile view" },
    ],
    purch: { date: "04.11.24", from: "Colombo Gem Bureau", doc: "PI-2024-091", costPerCt: 939 },
    tags: ["phenomenon","unheated"],
  },

  /* ─────────── Corundum — Sapphires (4 stones) ─────────── */

  {
    id: "GS25-0041",
    serial: "RFID-GS41-2025",
    ownerEntity: "br",
    species: "corundum",
    variety: "sapphire",
    tradeColor: "royal-blue",
    lab: "SSEF",
    reportNo: "SSEF-103274",
    reportDate: "2024-01-15",
    reportType: "origin",
    ct: 5.03,
    shape: "cushion",
    cutStyle: "mixed",
    cutQuality: "excellent",
    lenMm: 10.84,
    widMm: 9.12,
    depMm: 5.80,
    hue: "vB",
    tone: 6,
    saturation: 6,
    colorDescriptor: "Vivid royal blue with velvety appearance — classic Kashmir character",
    clarityType: 2,
    clarity: "VVS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "IN",
    region: "Kashmir",
    mine: "Padar (historic)",
    originCertainty: "tested",
    originReportLab: "SSEF",
    costUsd: 185000,
    costPerCtUsd: 36780,
    askUsd: 211260,
    askPerCtUsd: 42000,
    priceTier: "extra-fine",
    currency: "USD",
    sc: "HLD-CRT",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Vault-A / Slot-01",
    own: "OS",
    media: [
      { t: "cert",   l: "SSEF-103274" },
      { t: "origin", l: "SSEF Origin — Kashmir" },
      { t: "cert",   l: "Gübelin 24-GR-00412 (confirmation)" },
      { t: "stills", l: "Face-up under daylight" },
      { t: "stills", l: "Face-up under incandescent" },
      { t: "microscopy", l: "Silk + feathers 20×" },
    ],
    purch: { date: "10.01.25", from: "Sotheby's Geneva (private)", doc: "PI-2025-001", costPerCt: 36780 },
    labSentDate: "02.04.25",
    labExpectedReturn: "20.05.25",
    labReference: "Gübelin 2nd-opinion request",
    tags: ["auction-candidate","kashmir","unheated","swiss-double"],
  },

  {
    id: "GS25-0028",
    ownerEntity: "br",
    species: "corundum",
    variety: "sapphire",
    lab: "GIA_GEM",
    reportNo: "6235100045",
    reportDate: "2024-05-02",
    reportType: "origin",
    ct: 10.15,
    shape: "oval",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 13.84,
    widMm: 10.92,
    depMm: 6.88,
    hue: "B",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Strong blue, slight purplish undertone — Ceylon character",
    clarityType: 2,
    clarity: "VS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "LK",
    region: "Ratnapura",
    mine: "Elahera",
    originCertainty: "tested",
    originReportLab: "GIA_GEM",
    costUsd: 41200,
    costPerCtUsd: 4059,
    askUsd: 45675,
    askPerCtUsd: 4500,
    priceTier: "fine",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-01 / R01-B02",
    own: "OS",
    media: [
      { t: "cert",   l: "GIA-6235100045" },
      { t: "origin", l: "GIA Origin — Sri Lanka" },
      { t: "stills", l: "Face-up" },
      { t: "stills", l: "Profile" },
    ],
    purch: { date: "12.05.25", from: "Premadasa Gems (Colombo)", doc: "PI-2025-027", costPerCt: 4059 },
  },

  {
    id: "GS25-0033",
    ownerEntity: "br",
    species: "corundum",
    variety: "padparadscha",
    tradeColor: "padparadscha",
    lab: "SSEF",
    reportNo: "SSEF-104128",
    reportDate: "2024-02-28",
    reportType: "full-grading",
    ct: 4.92,
    shape: "cushion",
    cutStyle: "mixed",
    cutQuality: "excellent",
    lenMm: 10.14,
    widMm: 8.88,
    depMm: 5.55,
    hue: "yO",
    tone: 4,
    saturation: 5,
    colorDescriptor: "Delicate pinkish-orange — padparadscha lotus flower hue",
    clarityType: 2,
    clarity: "VS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "LK",
    region: "Balangoda",
    originCertainty: "tested",
    originReportLab: "SSEF",
    costUsd: 42000,
    costPerCtUsd: 8537,
    askUsd: 48200,
    askPerCtUsd: 9800,
    priceTier: "fine",
    currency: "USD",
    sc: "HLD-CO",
    loc: "PAR",
    flg: "🇫🇷",
    shf: "SampleRetailCo consignment",
    own: "CO-Laurent",
    media: [
      { t: "cert",   l: "SSEF-104128" },
      { t: "stills", l: "Lotus flower color" },
      { t: "stills", l: "Side view" },
    ],
    purch: { date: "02.03.25", from: "Premadasa Gems (Colombo)", doc: "PI-2025-014", costPerCt: 8537 },
    tags: ["padparadscha","unheated","ceylon"],
  },

  {
    id: "GS25-0072",
    ownerEntity: "br",
    species: "corundum",
    variety: "yellow-sapphire",
    lab: "AIGS",
    reportNo: "AIGS-24-05211",
    reportDate: "2024-02-14",
    reportType: "full-grading",
    ct: 3.18,
    shape: "oval",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 9.14,
    widMm: 7.22,
    depMm: 4.88,
    hue: "Y",
    tone: 4,
    saturation: 5,
    colorDescriptor: "Strong canary yellow — Ceylon natural",
    clarityType: 2,
    clarity: "VS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "LK",
    region: "Ratnapura",
    originCertainty: "tested",
    originReportLab: "AIGS",
    costUsd: 5400,
    costPerCtUsd: 1698,
    askUsd: 6360,
    askPerCtUsd: 2000,
    priceTier: "good",
    currency: "USD",
    sc: "WRK-CRT",
    loc: "CH",
    flg: "🇨🇭",
    shf: "At SSEF",
    own: "OS",
    media: [
      { t: "cert", l: "AIGS-24-05211" },
    ],
    purch: { date: "14.02.25", from: "Nimal Gems (Ratnapura)", doc: "PI-2025-010", costPerCt: 1698 },
    labSentDate: "28.03.25",
    labExpectedReturn: "28.05.25",
    labReference: "SSEF upgrade — origin report requested",
  },

  /* ─────────── Beryl — Emeralds (3 stones) ─────────── */

  {
    id: "GE25-0018",
    ownerEntity: "br",
    species: "beryl",
    variety: "emerald",
    tradeColor: "muzo-green",
    lab: "GUB",
    reportNo: "24-GR-00301",
    reportDate: "2024-02-10",
    reportType: "origin",
    ct: 3.47,
    shape: "emerald-cut",
    cutStyle: "step",
    cutQuality: "very-good",
    lenMm: 9.62,
    widMm: 7.42,
    depMm: 5.22,
    hue: "bG",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Classic Muzo bluish-green, slight yellowish modifier under warm light",
    clarityType: 3,
    clarity: "SI1",
    treatments: [{ code: "F1", detail: "Minor oil (cedar wood oil only)", disclosed: true }],
    treatmentSummary: "minor",
    country: "CO",
    region: "Muzo",
    mine: "Muzo mine",
    originCertainty: "tested",
    originReportLab: "GUB",
    costUsd: 36200,
    costPerCtUsd: 10432,
    askUsd: 41640,
    askPerCtUsd: 12000,
    priceTier: "fine",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-01 / R02-C04",
    own: "PT-Petrov",
    media: [
      { t: "cert",   l: "Gübelin 24-GR-00301" },
      { t: "origin", l: "Gübelin Origin — Muzo, Colombia" },
      { t: "stills", l: "Face-up" },
      { t: "microscopy", l: "Three-phase inclusions 30×" },
    ],
    purch: { date: "22.02.25", from: "Muzo International (Bogotá)", doc: "PI-2025-012", costPerCt: 10432 },
    tags: ["muzo","colombian","minor-oil"],
  },

  {
    id: "GE25-0024",
    ownerEntity: "br",
    species: "beryl",
    variety: "emerald",
    lab: "GRS",
    reportNo: "GRS2024-0138",
    reportDate: "2024-03-01",
    reportType: "full-grading",
    ct: 1.88,
    shape: "octagon",
    cutStyle: "step",
    cutQuality: "good",
    lenMm: 8.04,
    widMm: 6.12,
    depMm: 4.32,
    hue: "G",
    tone: 4,
    saturation: 4,
    colorDescriptor: "Medium green, typical Zambian — slightly bluish",
    clarityType: 3,
    clarity: "SI2",
    treatments: [{ code: "F2", detail: "Moderate oiling — cedar oil and minor ExCel resin detected", disclosed: true }],
    treatmentSummary: "moderate",
    country: "ZM",
    region: "Kagem",
    mine: "Kagem Kafubu",
    originCertainty: "tested",
    originReportLab: "GRS",
    costUsd: 2180,
    costPerCtUsd: 1160,
    askUsd: 2632,
    askPerCtUsd: 1400,
    priceTier: "good",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-02 / R03-A01",
    own: "OS",
    media: [
      { t: "cert", l: "GRS2024-0138" },
      { t: "stills", l: "Face-up" },
    ],
    purch: { date: "05.03.25", from: "Gemfields Zambia (Kagem)", doc: "PI-2025-015", costPerCt: 1160 },
  },

  {
    id: "GE25-0001",
    ownerEntity: "oj",
    originEntity: "br",
    species: "beryl",
    variety: "emerald",
    lab: "SSEF",
    reportNo: "SSEF-103889",
    reportDate: "2024-04-11",
    reportType: "full-grading",
    ct: 2.12,
    shape: "oval",
    cutStyle: "mixed",
    cutQuality: "excellent",
    lenMm: 8.42,
    widMm: 6.32,
    depMm: 4.58,
    hue: "G",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Vivid green Muzo style",
    clarityType: 3,
    clarity: "SI1",
    treatments: [{ code: "F1", disclosed: true }],
    treatmentSummary: "minor",
    country: "CO",
    region: "Muzo",
    originCertainty: "tested",
    originReportLab: "SSEF",
    costUsd: 18900,
    costPerCtUsd: 8915,
    askUsd: 22260,
    askPerCtUsd: 10500,
    priceTier: "fine",
    currency: "EUR",
    sc: "AVL-OJ",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "OJ-PROD / Lot-A12",
    own: "OS",
    media: [
      { t: "cert", l: "SSEF-103889" },
    ],
    purch: { date: "18.04.25", from: "Internal transfer BR→OJ", doc: "IT-2025-008" },
    tags: ["oj-stock","for-jewel-production"],
  },

  /* ─────────── Tourmaline (2 stones) ─────────── */

  {
    id: "GT25-0006",
    ownerEntity: "br",
    species: "tourmaline",
    variety: "paraiba",
    tradeColor: "neon-blue",
    lab: "GRS",
    reportNo: "GRS2024-0205",
    reportDate: "2024-03-18",
    reportType: "full-grading",
    ct: 7.12,
    shape: "oval",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 12.84,
    widMm: 10.02,
    depMm: 7.22,
    hue: "gB",
    tone: 5,
    saturation: 6,
    colorDescriptor: "Electric neon blue-green with strong copper fluorescence",
    clarityType: 2,
    clarity: "VVS",
    treatments: [{ code: "H", detail: "Standard heat treatment", disclosed: true }],
    treatmentSummary: "minor",
    country: "MZ",
    region: "Mavuco",
    mine: "Mavuco",
    originCertainty: "tested",
    originReportLab: "GRS",
    costUsd: 32400,
    costPerCtUsd: 4551,
    askUsd: 37024,
    askPerCtUsd: 5200,
    priceTier: "fine",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-01 / R02-D01",
    own: "OS",
    media: [
      { t: "cert", l: "GRS2024-0205 — Neon Blue" },
      { t: "stills", l: "Face-up — neon character" },
    ],
    purch: { date: "25.03.25", from: "Mavuco Direct (Mozambique)", doc: "PI-2025-020", costPerCt: 4551 },
    tags: ["paraiba","neon-blue","copper-bearing"],
  },

  {
    id: "GT25-0011",
    ownerEntity: "br",
    species: "tourmaline",
    variety: "rubellite",
    ct: 4.88,
    shape: "cushion",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 10.22,
    widMm: 8.84,
    depMm: 5.12,
    hue: "rP",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Strong magenta-red rubellite, clean with minor silk",
    clarityType: 2,
    clarity: "SI1",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "BR",
    region: "Cruzeiro",
    mine: "Cruzeiro mine",
    originCertainty: "stated",
    costUsd: 2400,
    costPerCtUsd: 492,
    askUsd: 2928,
    askPerCtUsd: 600,
    priceTier: "good",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-02 / R04-B03",
    own: "OS",
    media: [
      { t: "stills", l: "Face-up" },
    ],
    purch: { date: "30.03.25", from: "Cruzeiro Gems (Minas Gerais)", doc: "PI-2025-022", costPerCt: 492 },
  },

  /* ─────────── Chrysoberyl (1 stone) ─────────── */

  {
    id: "GA25-0001",
    serial: "RFID-GA01-2025",
    ownerEntity: "br",
    species: "chrysoberyl",
    variety: "alexandrite",
    phenomenon: "color-change",
    lab: "GUB",
    reportNo: "24-GR-00277",
    reportDate: "2024-02-05",
    reportType: "origin",
    ct: 1.54,
    shape: "cushion",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 6.42,
    widMm: 5.84,
    depMm: 4.02,
    hue: "sgG",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Strong day → night color change: bluish-green daylight to purplish-red incandescent (~85%)",
    clarityType: 2,
    clarity: "VS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "RU",
    region: "Ural Mountains",
    mine: "Bobrovka River",
    originCertainty: "tested",
    originReportLab: "GUB",
    costUsd: 32000,
    costPerCtUsd: 20779,
    askUsd: 36960,
    askPerCtUsd: 24000,
    priceTier: "extra-fine",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Vault-A / Slot-02",
    own: "OS",
    media: [
      { t: "cert", l: "Gübelin 24-GR-00277" },
      { t: "origin", l: "Gübelin Origin — Ural Mountains" },
      { t: "stills", l: "Daylight color" },
      { t: "stills", l: "Incandescent color" },
      { t: "video",  l: "Color-change transition" },
    ],
    purch: { date: "10.02.25", from: "Christie's Geneva (private treaty)", doc: "PI-2025-008", costPerCt: 20779 },
    tags: ["alexandrite","russian","color-change","auction-candidate"],
  },

  /* ─────────── Spinel (1 stone) ─────────── */

  {
    id: "GN25-0046",
    ownerEntity: "br",
    species: "spinel",
    variety: "mahenge-spinel",
    tradeColor: "mahenge-pink",
    lab: "GRS",
    reportNo: "GRS2024-0098",
    reportDate: "2024-01-30",
    reportType: "full-grading",
    ct: 3.62,
    shape: "cushion",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 9.12,
    widMm: 8.04,
    depMm: 5.22,
    hue: "stgRP",
    tone: 4,
    saturation: 6,
    colorDescriptor: "Vivid hot pink-red, high saturation — classic Mahenge",
    clarityType: 2,
    clarity: "VVS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "TZ",
    region: "Mahenge",
    originCertainty: "tested",
    originReportLab: "GRS",
    costUsd: 15800,
    costPerCtUsd: 4365,
    askUsd: 18100,
    askPerCtUsd: 5000,
    priceTier: "extra-fine",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-01 / R02-D02",
    own: "OS",
    media: [
      { t: "cert", l: "GRS2024-0098 — Mahenge Pink" },
      { t: "stills", l: "Face-up under daylight" },
    ],
    purch: { date: "01.02.25", from: "Tanzanite One Trading", doc: "PI-2025-006", costPerCt: 4365 },
    tags: ["mahenge","pink-spinel","unheated"],
  },

  /* ─────────── Garnet (2 stones) ─────────── */

  {
    id: "GG25-0004",
    ownerEntity: "br",
    species: "garnet",
    variety: "tsavorite",
    tradeColor: "vivid-green",
    lab: "LOTUS",
    reportNo: "LGL-4210-20240412",
    reportDate: "2024-04-12",
    reportType: "full-grading",
    ct: 6.02,
    shape: "oval",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 11.22,
    widMm: 8.44,
    depMm: 5.88,
    hue: "sgG",
    tone: 5,
    saturation: 6,
    colorDescriptor: "Vivid grass green, strong Cr/V signature",
    clarityType: 2,
    clarity: "VS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "KE",
    region: "Tsavo",
    mine: "Kuranze",
    originCertainty: "tested",
    originReportLab: "LOTUS",
    costUsd: 24000,
    costPerCtUsd: 3987,
    askUsd: 28896,
    askPerCtUsd: 4800,
    priceTier: "fine",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-02 / R03-B01",
    own: "OS",
    media: [
      { t: "cert", l: "LGL-4210-20240412" },
    ],
    purch: { date: "20.04.25", from: "Bridges Tsavorite (Nairobi)", doc: "PI-2025-024", costPerCt: 3987 },
  },

  {
    id: "GG25-0007",
    ownerEntity: "br",
    species: "garnet",
    variety: "demantoid",
    tradeColor: "russian-green",
    lab: "GUB",
    reportNo: "24-GR-00344",
    reportDate: "2024-03-04",
    reportType: "origin",
    ct: 2.15,
    shape: "round",
    cutStyle: "brilliant",
    cutQuality: "excellent",
    lenMm: 7.84,
    widMm: 7.82,
    depMm: 4.84,
    hue: "sgG",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Strong green with visible horsetail byssolite inclusions — Russian character",
    clarityType: 2,
    clarity: "SI1",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "RU",
    region: "Ural Mountains",
    mine: "Sissertsky",
    originCertainty: "tested",
    originReportLab: "GUB",
    costUsd: 16200,
    costPerCtUsd: 7535,
    askUsd: 19350,
    askPerCtUsd: 9000,
    priceTier: "fine",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-02 / R03-C02",
    own: "OS",
    media: [
      { t: "cert", l: "Gübelin 24-GR-00344" },
      { t: "microscopy", l: "Horsetail inclusion 40×" },
    ],
    purch: { date: "15.03.25", from: "Ural Mineral Trading (Yekaterinburg)", doc: "PI-2025-017", costPerCt: 7535 },
    tags: ["horsetail","russian","demantoid"],
  },

  /* ─────────── Zoisite — Tanzanite (1 stone) ─────────── */

  {
    id: "GZ25-0012",
    ownerEntity: "gd",
    originEntity: "br",
    species: "zoisite",
    variety: "tanzanite",
    ct: 2.88,
    shape: "pear",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 11.02,
    widMm: 7.22,
    depMm: 4.88,
    hue: "bV",
    tone: 5,
    saturation: 6,
    colorDescriptor: "Strong bluish-violet (primary) with red flash (secondary) under incandescent light — AAA",
    clarityType: 1,
    clarity: "VVS",
    treatments: [{ code: "H", detail: "Standard heating (universally applied to all commercial tanzanite)", disclosed: true }],
    treatmentSummary: "minor",
    country: "TZ",
    region: "Merelani",
    mine: "Merelani Hills — Block D",
    originCertainty: "stated",
    costUsd: 1920,
    costPerCtUsd: 667,
    askUsd: 2448,
    askPerCtUsd: 850,
    priceTier: "good",
    currency: "EUR",
    sc: "AVL-GD",
    loc: "PAR",
    flg: "🇫🇷",
    shf: "SampleRetailCo Boutique / Display-3",
    own: "OS",
    media: [
      { t: "stills", l: "Face-up under daylight" },
      { t: "stills", l: "Under incandescent — red flash" },
    ],
    purch: { date: "22.02.25", from: "Internal transfer BR→GD", doc: "IT-2025-003" },
    tags: ["aaa","gd-stock","retail"],
  },

  /* ─────────── Topaz (1 stone) ─────────── */

  {
    id: "GC25-0003",
    ownerEntity: "br",
    species: "topaz",
    variety: "imperial-topaz",
    tradeColor: "imperial",
    ct: 3.14,
    shape: "cushion",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 8.84,
    widMm: 7.42,
    depMm: 5.22,
    hue: "yO",
    tone: 4,
    saturation: 5,
    colorDescriptor: "Sherry orange — classic Ouro Preto imperial",
    clarityType: 1,
    clarity: "VVS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "BR",
    region: "Ouro Preto",
    mine: "Capão",
    originCertainty: "stated",
    costUsd: 2600,
    costPerCtUsd: 828,
    askUsd: 3140,
    askPerCtUsd: 1000,
    priceTier: "good",
    currency: "USD",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "Safe-02 / R04-A01",
    own: "OS",
    media: [
      { t: "stills", l: "Face-up" },
    ],
    purch: { date: "15.03.25", from: "Ouro Preto Trading (MG)", doc: "PI-2025-018", costPerCt: 828 },
  },

  /* ─────────── Internal transfer in transit ─────────── */

  {
    id: "GR25-0025",
    ownerEntity: "br",
    species: "corundum",
    variety: "ruby",
    lab: "GRS",
    reportNo: "GRS2024-0310",
    reportDate: "2024-04-20",
    reportType: "full-grading",
    ct: 1.18,
    shape: "oval",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 6.82,
    widMm: 5.12,
    depMm: 3.48,
    hue: "R",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Strong red, faintly purplish",
    clarityType: 2,
    clarity: "VS",
    treatments: [{ code: "H(a)", detail: "Low-temp heat", disclosed: true }],
    treatmentSummary: "minor",
    country: "MZ",
    region: "Montepuez",
    originCertainty: "tested",
    originReportLab: "GRS",
    costUsd: 2380,
    costPerCtUsd: 2017,
    askUsd: 2892,
    askPerCtUsd: 2450,
    priceTier: "good",
    currency: "USD",
    sc: "HLD-IT",
    loc: "IN-TRANSIT-OJ",
    flg: "🇧🇪",
    shf: "Transfer slip IT-2025-012",
    own: "OS",
    media: [
      { t: "cert", l: "GRS2024-0310" },
    ],
    purch: { date: "02.04.25", from: "Gemfields Mozambique", doc: "PI-2025-023", costPerCt: 2017 },
    tags: ["transfer","to-oj","for-mounting"],
  },

  /* ─────────── SampleJewelryCo-owned gems (ownerEntity:"oj") ───────────
     OJ books in EUR. Distinct OJG- ids that can never collide with a BR
     gem id (the persistence layer upserts by id alone). */
  {
    id: "OJG-SAP001",
    ownerEntity: "oj",
    species: "corundum",
    variety: "sapphire",
    tradeColor: "royal-blue",
    lab: "GRS",
    reportNo: "GRS2026-041207",
    reportDate: "2026-02-11",
    reportType: "origin",
    ct: 3.12,
    shape: "oval",
    cutStyle: "mixed",
    cutQuality: "very-good",
    lenMm: 9.42,
    widMm: 7.18,
    depMm: 4.88,
    hue: "B",
    tone: 5,
    saturation: 6,
    colorDescriptor: "Royal blue, strong saturation, eye-clean",
    clarityType: 2,
    clarity: "VS",
    treatments: [{ code: "N", disclosed: true }],
    treatmentSummary: "none",
    country: "LK",
    region: "Ratnapura",
    originCertainty: "tested",
    originReportLab: "GRS",
    costUsd: 9800,
    costPerCtUsd: 3141,
    askUsd: 13260,
    askPerCtUsd: 4250,
    priceTier: "fine",
    currency: "EUR",
    sc: "AVL-INS",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "OJ-Gem-01",
    own: "OS",
    media: [
      { t: "cert", l: "GRS2026-041207" },
      { t: "stills", l: "Face-up photo" },
    ],
    purch: { date: "11.02.26", from: "Ceylon Gem House (Colombo)", doc: "OJ-PI-2026-009", costPerCt: 3141 },
    tags: ["unheated","ceylon","for-mounting"],
  },

  {
    id: "OJG-EME001",
    ownerEntity: "oj",
    species: "beryl",
    variety: "emerald",
    tradeColor: "vivid-green",
    lab: "GUBELIN",
    reportNo: "GUB-26-2204",
    reportDate: "2026-03-02",
    reportType: "origin",
    ct: 2.47,
    shape: "emerald-cut",
    cutStyle: "step",
    cutQuality: "good",
    lenMm: 8.84,
    widMm: 6.92,
    depMm: 4.55,
    hue: "G",
    tone: 5,
    saturation: 5,
    colorDescriptor: "Vivid green, minor jardin, vibrant",
    clarityType: 3,
    clarity: "SI2",
    treatments: [{ code: "O", disclosed: true }],
    treatmentSummary: "minor",
    country: "CO",
    region: "Muzo",
    originCertainty: "tested",
    originReportLab: "GUBELIN",
    costUsd: 7200,
    costPerCtUsd: 2915,
    askUsd: 9633,
    askPerCtUsd: 3900,
    priceTier: "fine",
    currency: "EUR",
    sc: "HLD-US",
    loc: "ANR",
    flg: "🇧🇪",
    shf: "OJ-Gem-02",
    own: "OS",
    media: [
      { t: "cert", l: "GUB-26-2204" },
    ],
    purch: { date: "02.03.26", from: "Muzo Emerald Colombia", doc: "OJ-PI-2026-018", costPerCt: 2915 },
    tags: ["colombian","minor-oil","for-mounting"],
  },
];

/* Quick lookup */
export const gemById: Record<string, Gem> = Object.fromEntries(
  gemsData.map((g) => [g.id, g]),
);

/* ─── Gem event model (for ledger) ─── */

export type GemEventCategory =
  | "TXN"       // financial transaction (purchase, sale, cost)
  | "DOC"       // document creation / linking
  | "STATUS"    // status change
  | "DETAILS"   // details edit (non-financial)
  | "MEDIA"     // media uploaded / removed
  | "PARTNER"   // partner settlement event
  | "INCIDENT"  // incident (break, loss, treatment discovery)
  | "NOTE"      // free-form note
  | "CERT"      // lab submission / return / origin report received
  | "XFER";     // internal entity transfer

export type GemEvent = {
  id: string;
  gemId: string;
  date: string;          // DD.MM.YY
  dateISO: string;       // YYYY-MM-DD
  category: GemEventCategory;
  title: string;
  detail?: string;
  /** Amount (positive = in, negative = out). Undefined for non-financial. */
  amount?: number;
  currency?: "EUR" | "USD" | "GBP" | "AED";
  /** Running balance after this event. */
  balance?: number;
  reimbursable?: boolean;
  paidBy?: string;
  doc?: string;          // linked doc id
  actor?: string;        // who performed the action
  locked?: boolean;      // cannot edit (past month)
  reversed?: boolean;
};

/** Generate the default event timeline for a gem based on its state. */
export function mockGemEvents(gem: Gem): GemEvent[] {
  const events: GemEvent[] = [];
  let running = 0;
  const purch = gem.purch;

  if (purch) {
    const amount = -(gem.costUsd ?? 0);
    running += amount;
    events.push({
      id: `${gem.id}-evt-purch`,
      gemId: gem.id,
      date: purch.date,
      dateISO: isoFromDMY(purch.date),
      category: "TXN",
      title: "Purchase",
      detail: `${gem.ct.toString().replace(".", ",")}ct ${varietyLabel(gem.variety)} from ${purch.from}`,
      amount,
      currency: gem.currency,
      balance: running,
      doc: purch.doc,
      actor: "Ben",
      locked: true,
    });
  }

  if (gem.lab && gem.reportNo) {
    const certFee = 320;
    running -= certFee;
    events.push({
      id: `${gem.id}-evt-cert`,
      gemId: gem.id,
      date: shiftDate(purch?.date ?? "01.01.25", 14),
      dateISO: isoFromDMY(shiftDate(purch?.date ?? "01.01.25", 14)),
      category: "CERT",
      title: `${gem.lab} report received`,
      detail: `Report ${gem.reportNo}${gem.reportType === "origin" ? " · origin" : ""}`,
      amount: -certFee,
      currency: gem.currency,
      balance: running,
      doc: gem.reportNo,
      actor: "Ben",
      locked: true,
    });
  }

  if (gem.sc === "WRK-CRT" && gem.labSentDate) {
    events.push({
      id: `${gem.id}-evt-tolab`,
      gemId: gem.id,
      date: gem.labSentDate,
      dateISO: isoFromDMY(gem.labSentDate),
      category: "CERT",
      title: `Sent to ${gem.lab ?? "lab"} for grading`,
      detail: `${gem.labReference ?? "Lab submission"} — expected return ${gem.labExpectedReturn ?? "TBD"}`,
      actor: "Ben",
    });
  }

  if (gem.sc === "HLD-IT") {
    const dest = gem.loc.includes("OJ") ? "SampleJewelryCo" : gem.loc.includes("GD") ? "SampleRetailCo" : "other entity";
    events.push({
      id: `${gem.id}-evt-xfer`,
      gemId: gem.id,
      date: "10.04.25",
      dateISO: "2025-04-10",
      category: "XFER",
      title: `Internal transfer → ${dest}`,
      detail: `Transfer slip ${gem.shf ?? "IT-pending"}; awaiting physical handover`,
      actor: "Ben",
    });
  }

  if (gem.sc === "HLD-PF") {
    events.push({
      id: `${gem.id}-evt-pf`,
      gemId: gem.id,
      date: "28.03.25",
      dateISO: "2025-03-28",
      category: "DOC",
      title: "Pro-forma invoice issued",
      detail: "PF-2025-042 — 7-day hold pending client confirmation",
      doc: "PF-2025-042",
      actor: "Ben",
    });
  }

  if (gem.sc === "HLD-CO") {
    events.push({
      id: `${gem.id}-evt-co`,
      gemId: gem.id,
      date: "08.03.25",
      dateISO: "2025-03-08",
      category: "DOC",
      title: "Consigned out",
      detail: "CO-2025-018 — 30-day consignment to Laurent (SampleRetailCo)",
      doc: "CO-2025-018",
      actor: "Ben",
    });
  }

  events.push({
    id: `${gem.id}-evt-classified`,
    gemId: gem.id,
    date: purch?.date ?? "01.01.25",
    dateISO: isoFromDMY(purch?.date ?? "01.01.25"),
    category: "DETAILS",
    title: "Classification recorded",
    detail: `${varietyLabel(gem.variety)} · ${gem.treatmentSummary === "none" ? "untreated" : gem.treatmentSummary} · ${gem.country ?? "origin TBD"}`,
    actor: "Ben",
  });

  return events;
}

function isoFromDMY(dmy: string): string {
  const [d, m, y] = dmy.split(".");
  if (!d || !m || !y) return "2025-01-01";
  const yyyy = y.length === 2 ? "20" + y : y;
  return `${yyyy}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function shiftDate(dmy: string, days: number): string {
  const iso = isoFromDMY(dmy);
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(2);
  return `${dd}.${mm}.${yy}`;
}

function varietyLabel(variety: GemVariety): string {
  const map: Partial<Record<GemVariety, string>> = {
    ruby: "Ruby",
    sapphire: "Sapphire",
    "star-ruby": "Star Ruby",
    "star-sapphire": "Star Sapphire",
    padparadscha: "Padparadscha",
    "pink-sapphire": "Pink Sapphire",
    "yellow-sapphire": "Yellow Sapphire",
    "green-sapphire": "Green Sapphire",
    "orange-sapphire": "Orange Sapphire",
    "purple-sapphire": "Purple Sapphire",
    "white-sapphire": "White Sapphire",
    "parti-sapphire": "Parti Sapphire",
    emerald: "Emerald",
    aquamarine: "Aquamarine",
    morganite: "Morganite",
    heliodor: "Heliodor",
    "red-beryl": "Red Beryl",
    goshenite: "Goshenite",
    "green-beryl": "Green Beryl",
    alexandrite: "Alexandrite",
    "cats-eye-chrysoberyl": "Cat's Eye Chrysoberyl",
    chrysoberyl: "Chrysoberyl",
    paraiba: "Paraíba Tourmaline",
    rubellite: "Rubellite",
    indicolite: "Indicolite",
    "chrome-tourmaline": "Chrome Tourmaline",
    "watermelon-tourmaline": "Watermelon Tourmaline",
    "bicolor-tourmaline": "Bi-color Tourmaline",
    "green-tourmaline": "Green Tourmaline",
    "pink-tourmaline": "Pink Tourmaline",
    "yellow-tourmaline": "Yellow Tourmaline",
    "cats-eye-tourmaline": "Cat's Eye Tourmaline",
    tsavorite: "Tsavorite",
    demantoid: "Demantoid",
    rhodolite: "Rhodolite",
    spessartine: "Spessartine",
    "mandarin-garnet": "Mandarin Garnet",
    pyrope: "Pyrope",
    almandine: "Almandine",
    "mali-garnet": "Mali Garnet",
    "color-change-garnet": "Color-Change Garnet",
    "red-spinel": "Red Spinel",
    "pink-spinel": "Pink Spinel",
    "cobalt-spinel": "Cobalt Spinel",
    "mahenge-spinel": "Mahenge Spinel",
    "grey-spinel": "Grey Spinel",
    "flame-spinel": "Flame Spinel",
    "black-spinel": "Black Spinel",
    tanzanite: "Tanzanite",
    thulite: "Thulite",
    "green-zoisite": "Green Zoisite",
    "imperial-topaz": "Imperial Topaz",
    "blue-topaz": "Blue Topaz",
    "pink-topaz": "Pink Topaz",
    "sherry-topaz": "Sherry Topaz",
    "white-topaz": "White Topaz",
    peridot: "Peridot",
    "blue-zircon": "Blue Zircon",
    "white-zircon": "White Zircon",
    "yellow-zircon": "Yellow Zircon",
    amethyst: "Amethyst",
    citrine: "Citrine",
    "rose-quartz": "Rose Quartz",
    "smoky-quartz": "Smoky Quartz",
    "rock-crystal": "Rock Crystal",
    prasiolite: "Prasiolite",
    ametrine: "Ametrine",
    "black-opal": "Black Opal",
    "white-opal": "White Opal",
    "boulder-opal": "Boulder Opal",
    "fire-opal": "Fire Opal",
    "welo-opal": "Welo Opal",
    "crystal-opal": "Crystal Opal",
    "imperial-jadeite": "Imperial Jadeite",
    "lavender-jadeite": "Lavender Jadeite",
    jadeite: "Jadeite",
    nephrite: "Nephrite",
    moonstone: "Moonstone",
    labradorite: "Labradorite",
    sunstone: "Sunstone",
    amazonite: "Amazonite",
    "chrome-diopside": "Chrome Diopside",
    apatite: "Apatite",
    iolite: "Iolite",
    sphene: "Sphene",
    kyanite: "Kyanite",
    benitoite: "Benitoite",
    "other-gem": "Other",
  };
  return map[variety] ?? variety;
}

export { varietyLabel };
