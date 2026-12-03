/* ═══ CATALOG — master record of every piece we make ═══
   Per brief: src/docs/briefs/catalog.md (v2.0 · 2026-05-04)

   One shape, four lifecycle stages: Idea → Build → Approved → Published.
   Every piece carries the same record regardless of source (internal,
   customer commission, external designer submission). Mihai's stack
   engages only at Published.

   ─── How CRUD works in the prototype ───
   `catalogSeed` below is the seed baseline. The Catalog UI reads
   through getAllPieces() / useAllPieces() which merge seed + overrides
   + created − soft-deleted from localStorage (sprks.catalog-overrides.v1).
   Mirrors src/data/users.ts and src/data/personas.ts exactly.
   Persistence is localStorage-first AND mirrored to Supabase: useAllPieces()
   hydrates from the catalog_pieces table on first mount and subscribes to
   realtime so cross-device edits land without a refresh (see
   hydrateFromSupabase / catalogPiecesRepo); localStorage stays the offline
   source of truth and the mirror is best-effort.

   ─── Legacy compatibility ───
   collections.ts still exports CollectionModel, Collection,
   StorefrontListing, ConfiguredOrder, STOREFRONTS — those stay for
   TopProductsWidget, Storefronts.tsx, Auctions.tsx, OjDashboard.tsx.
   This file is purely additive. */

import { useEffect, useState } from "react";
import type { DriveFileRef } from "@/lib/supabase/driveFilesRepo";
import type { CastingSource } from "@/lib/fileSource/castingVersions";
import { getCurrentUser } from "@/data/users";

/* Acting user for authorship/audit fields. Resolves the signed-in operator
   at mutation time so edit-log + new-piece attribution is correct for whoever
   is actually working (was hardcoded "u-ben" — every piece + every locked-piece
   field change was credited to Ben regardless of who made it). Falls back to
   "u-ben" only if the user layer is somehow unavailable. */
function currentActorId(): string {
  try {
    return getCurrentUser().id || "u-ben";
  } catch {
    return "u-ben";
  }
}

/* ─── Types ─── */

export type Stage = "idea" | "build" | "approved" | "published";

export type Source =
  | "internal"
  | "customer-private"
  | "customer-professional"
  | "designer-submission";

export type Brand = "SampleJewelryCo" | "AA" | "AJ" | "HD" | "SampleRetailCo";

export const ALL_BRANDS: Brand[] = ["SampleJewelryCo", "AA", "AJ", "HD", "SampleRetailCo"];

export type Category =
  | "Ring"
  | "Pendant"
  | "Earrings"
  | "Bracelet"
  | "Necklace"
  | "Brooch"
  | "Object";

export const ALL_CATEGORIES: Category[] = [
  "Ring",
  "Pendant",
  "Earrings",
  "Bracelet",
  "Necklace",
  "Brooch",
  "Object",
];

export type ComponentType =
  | "design"
  | "rough-printing"
  | "casting"
  | "polishing"
  | "rhodium"
  | "stone-setting"
  | "engraving"
  | "qc"
  | "photography"
  | "other";

export type Amortization = "first-unit-only" | "every-unit" | "waived";

export type ProductionComponent = {
  type: ComponentType;
  qty: number;
  amortization?: Amortization;
  notes?: string;
};

export type Reference = {
  kind: "image" | "video" | "link" | "text";
  url?: string;
  text?: string;
  fromConversationId?: string;
  attachedAt: string; // ISO date
  attachedBy: string; // userId
};

export type Story = {
  id: string;
  kind: "photo" | "video" | "text-feedback";
  url?: string;
  text?: string;
  customerId?: string;
  customerName?: string; // denormalised for display
  permission: "marketing-public" | "marketing-internal" | "private";
  receivedAt: string; // ISO date
  receivedVia: string; // "WhatsApp", "email", "Instagram tag", "in person"
};

export type ShotSlot = {
  slotId: string; // "macro-3q", "top-down", "hand-on-face", etc.
  showsEngraving: boolean;
  approvedRender?: string;
  candidates: string[];
  source: "ai" | "photo";
  notes?: string;
};

export type BrandImagery = {
  shots: ShotSlot[];
  approved: boolean;
  approvedAt?: string;
  approvedBy?: string;
  promptHints?: string[];
};

export type Cad = {
  sourceFile?: string; // .3dm Rhino
  stlFile?: string; // .stl direct
  parametricSchema?: string; // Mihai's JSON
  canonicalRender?: string; // anchors AI imagery
  heroRender?: string;
  threeSixty?: string;
  lastUpdatedAt?: string;
};

export type ConfigOption = {
  field: string;
  label: string;
  type: "select" | "range" | "boolean" | "text";
  values?: string[];
  min?: number;
  max?: number;
  step?: number;
  priceImpact?: number;
  default?: string;
};

export type StoneSlot = {
  id: string;
  shape: string[];
  caratRange: { min: number; max: number };
  qualityFloor?: { color: string; clarity: string };
  count: number;
  required: boolean;
};

/* ─── Client-facing Showcase ───
   The contract the iPad showcase surfaces read. Stored INSIDE catalog_pieces.data
   (no migration — the repo round-trips the whole piece in `data`). A piece is
   "live to clients" only when stage==='published' AND showcase.visible===true.
   visibleVariants lets the operator narrow which configurator options a client
   sees; heroImage is the operator-chosen client hero (falls back to a public
   render). Publishing is a SERVER-CONFIRMED write (see publishToShowcase) so the
   operator never sees a "Live to clients" badge the unauthenticated showcase —
   which reads Supabase server-side — can't actually serve. */
export type ShowcaseVariantVisibility = {
  metals?: string[]; // subset of the metal configOption values shown to clients
  centreStone?: boolean; // show the centre-stone selector
  size?: boolean; // show the size selector
};

export type ShowcaseConfig = {
  visible: boolean;
  heroImage?: string;
  visibleVariants?: ShowcaseVariantVisibility;
  publishedAt?: string;
  publishedBy?: string; // operator userId
};

export type LockedByContract = {
  reason: string;
  customerId?: string;
  customerName?: string;
  lockedAt: string;
};

export type StageHistoryEntry = {
  stage: Stage;
  at: string;
  by: string; // userId
  note?: string;
};

export type EditLogEntry = {
  field: string;
  before: unknown;
  after: unknown;
  changedBy: string;
  changedAt: string;
  reason?: string;
};

export type ProductionInputs = {
  weightByMetal: Record<string, number>; // grams per metal type
  components: ProductionComponent[];
  overheadPct: number;
};

export type CatalogPiece = {
  id: string; // PCE-001 / migrated MDL-NNN keep their id
  name: string;
  category: Category;
  subcategory?: string;

  /* Lifecycle */
  stage: Stage;
  stageHistory: StageHistoryEntry[];

  /* Source — informational only */
  source: {
    kind: Source;
    originatedBy: string; // userId
    customerId?: string;
    customerName?: string;
    inquiryId?: string;
    references: Reference[];
  };

  /* Reuse */
  lockedByContract?: LockedByContract;

  /* CAD — required at Approved+ for STL; parametric only at Published */
  cad?: Cad;

  /* Atelier files PICKED from a connected Google Drive folder (3D / CAD /
     renders). Stores the stable {connectionId, sourceFileId} ref — never the
     path; the bytes stay in Drive. Persists in catalog_pieces.data like the
     rest of the piece, so no schema change. */
  driveFiles?: DriveFileRef[];

  /* Casting source — the supplier + model number this piece's CAD comes from
     (e.g. SADEIS / sr-0451). Set once, the piece auto-tracks that group's CURRENT
     CAD from the casting ledger. Rides catalog_pieces.data — no schema change. */
  castingSource?: CastingSource;

  /* Imagery — populated only at Published */
  imagery?: {
    perBrand: Partial<Record<Brand, BrandImagery>>;
  };

  /* Configurator — populated only at Published */
  configOptions?: ConfigOption[];
  baseSpec?: {
    metal?: string;
    weight?: number; // grams (legacy display)
    stones?: string;
    dimensions?: string;
    size?: string;
    stoneSlots?: StoneSlot[];
  };

  /* Production inputs — required at Approved+ (Pricing Engine reads these) */
  productionInputs?: ProductionInputs;

  /* Brand membership */
  brands: Brand[];
  exclusiveTo?: Brand;
  brandEngravings: Partial<Record<Brand, string>>;
  brandPriceMultipliers?: Partial<Record<Brand, number>>;

  /* Stories — customer content per piece */
  stories: Story[];

  /* Production stats (denormalised) */
  timesProduced: number;
  activeProductions: number;
  avgProductionDays: number;

  /* Marketing */
  collections: string[];
  tags: string[];

  /* Designer assignment (current) */
  currentDesignerId?: string;
  designTicketIds: string[];

  /* Legacy pricing — preserved during transition until Pricing Engine ships */
  legacy?: {
    baseCost?: number;
    suggestedRetail?: number;
    margin?: number;
    dmdx?: string;
    dmdxModelId?: string;
    mountingId?: string;
    mountingStock?: number;
  };

  /* Edit log — populated when lockedByContract is set */
  editLog?: EditLogEntry[];

  /* Timestamps */
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
  publishedAt?: string;
  archivedAt?: string;

  /* Soft-archive flag (separate from delete; archived pieces stay in catalog history) */
  archived?: boolean;

  /* Dual-book colour, surfaced from the catalog_pieces row (not stored in data).
     Undefined for seed/local-only pieces (treated as official/blue). The client
     showcase only ever serves blue pieces, so a red piece can't be published. */
  isBlue?: boolean;

  /* Client-facing Showcase publication — present once an operator publishes a
     Published piece to the iPad showcase. Rides in catalog_pieces.data. */
  showcase?: ShowcaseConfig;
};

/* ─── Stage helpers ─── */

export const STAGE_ORDER: Stage[] = ["idea", "build", "approved", "published"];

export const STAGE_LABEL: Record<Stage, string> = {
  idea: "Idea",
  build: "Build",
  approved: "Approved",
  published: "Published",
};

/* Published is the live/active stage → emerald ("green"), never the hold-orange
   it wore before (audit #29). Approved is the pending-publish milestone →
   softOrange (attention: ready to go live). Both Catalog views consume THIS
   map now, so the stage color is defined once. */
export const STAGE_TONE: Record<Stage, "gray" | "blue" | "green" | "softOrange"> = {
  idea: "gray",
  build: "blue",
  approved: "softOrange",
  published: "green",
};

export const SOURCE_LABEL: Record<Source, string> = {
  "internal": "Internal",
  "customer-private": "Private client",
  "customer-professional": "Pro client",
  "designer-submission": "Designer submission",
};

/* ─── Default brand metadata (consumed by Mihai's prompt extractor) ───
   Lives here for now; will move to Settings → Brands tab. */

export const BRAND_BACKGROUND_STYLE: Record<Brand, string> = {
  "SampleJewelryCo": "clean white studio macro, soft directional lighting",
  "AA": "Antwerp atelier macro on dark slate, dramatic side-light",
  "AJ": "moody jewel-toned slate, deep shadows",
  "HD": "premium clean studio, high-key, minimalist",
  "SampleRetailCo": "Parisian boutique lifestyle, warm natural light",
};

export const BRAND_DEFAULT_MARKUP: Record<Brand, number> = {
  "SampleJewelryCo": 1.0,
  "AA": 1.0,
  "AJ": 1.2,
  "HD": 1.0,
  "SampleRetailCo": 1.4,
};

export const BRAND_OWNER: Record<Brand, string> = {
  "SampleJewelryCo": "u-charlotte",
  "AA": "u-charlotte",
  "AJ": "u-charlotte",
  "HD": "u-selma",
  "SampleRetailCo": "u-laurent",
};

/* ─── Standard shot slots ─── */

export const STANDARD_SHOT_SLOTS: { id: string; label: string; showsEngraving: boolean; required: boolean }[] = [
  { id: "macro-3q", label: "Macro 3/4", showsEngraving: false, required: true },
  { id: "top-down", label: "Top down", showsEngraving: false, required: true },
  { id: "hand-on-face", label: "Hand on face / context", showsEngraving: false, required: true },
  { id: "slate-side", label: "Slate side profile", showsEngraving: false, required: true },
  { id: "in-velvet-box", label: "In velvet box", showsEngraving: false, required: false },
  { id: "lifestyle-1", label: "Lifestyle 1", showsEngraving: false, required: false },
  { id: "engraving-detail", label: "Engraving detail", showsEngraving: true, required: false },
  { id: "macro-detail", label: "Macro detail", showsEngraving: false, required: false },
];

/* ─── Seed data ─── */

const TODAY = "2026-05-04";

/* Migrated from collectionModels (collections.ts) — 9 entries.
   All migrated as stage="published" since they were on storefronts.
   Source defaulted to "internal" (none had external customer in legacy). */

const migratedSeed: CatalogPiece[] = [
  {
    id: "MDL-001",
    name: "Tiffany Solitaire",
    category: "Ring",
    subcategory: "Solitaire",
    stage: "published",
    stageHistory: [
      { stage: "approved", at: "2025-09-22", by: "u-dima-atelier" },
      { stage: "published", at: "2025-09-22", by: "u-charlotte" },
    ],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: {
      sourceFile: "/cad/mdl001.3dm",
      stlFile: "/cad/mdl001.stl",
      heroRender: "/renders/mdl001-front.jpg",
      threeSixty: "/renders/mdl001-360.mp4",
    },
    baseSpec: { metal: "18W", weight: 3.8, stones: "1.00ct Round center", dimensions: "∅6.5mm head, 1.8mm band, 4-prong", size: "52" },
    productionInputs: {
      weightByMetal: { "18W": 3.8 },
      components: [
        { type: "casting", qty: 1, amortization: "every-unit" },
        { type: "stone-setting", qty: 1, amortization: "every-unit" },
        { type: "polishing", qty: 1, amortization: "every-unit" },
        { type: "rhodium", qty: 1, amortization: "every-unit" },
        { type: "design", qty: 1, amortization: "first-unit-only" },
      ],
      overheadPct: 15,
    },
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["18W", "18Y", "18R", "PT"], default: "18W" },
      { field: "centerStone", label: "Center Stone", type: "select", values: ["0.50ct", "0.70ct", "1.00ct", "1.20ct", "1.50ct", "2.00ct"], priceImpact: 2200, default: "1.00ct" },
      { field: "size", label: "Ring Size", type: "range", min: 48, max: 62, step: 0.5, default: "52" },
      { field: "engraving", label: "Inside Engraving", type: "text", priceImpact: 15 },
    ],
    brands: ["SampleJewelryCo", "AJ", "AA", "HD", "SampleRetailCo"],
    brandEngravings: { SampleJewelryCo: "SampleJewelryCo ©", AJ: "Ajediam", SampleRetailCo: "SampleRetailCo", HD: "H.D" },
    stories: [],
    timesProduced: 47,
    activeProductions: 2,
    avgProductionDays: 12,
    collections: ["COL-001"],
    tags: ["solitaire", "engagement", "classic", "best-seller"],
    designTicketIds: [],
    legacy: { baseCost: 380, suggestedRetail: 680, margin: 79, dmdx: "Active", dmdxModelId: "DMDX-MDL-4821", mountingId: "MT-001", mountingStock: 8 },
    createdAt: "2025-09-15",
    updatedAt: "2026-03-20",
    approvedAt: "2025-09-22",
    publishedAt: "2025-09-22",
  },
  {
    id: "MDL-002",
    name: "Micro-Pavé Halo",
    category: "Ring",
    subcategory: "Halo",
    stage: "published",
    stageHistory: [
      { stage: "approved", at: "2025-10-04", by: "u-dima-atelier" },
      { stage: "published", at: "2025-10-04", by: "u-charlotte" },
    ],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: {
      sourceFile: "/cad/mdl002.3dm",
      heroRender: "/renders/mdl002-front.jpg",
      threeSixty: "/renders/mdl002-360.mp4",
    },
    baseSpec: { metal: "18W", weight: 4.6, stones: "1.00ct Oval center + 38 melee (0.42ctw)", dimensions: "12×10mm halo, 2.0mm band, micro-pavé", size: "52" },
    productionInputs: {
      weightByMetal: { "18W": 4.6 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 39 },
        { type: "polishing", qty: 1 },
        { type: "rhodium", qty: 1 },
        { type: "design", qty: 1, amortization: "first-unit-only" },
      ],
      overheadPct: 15,
    },
    brands: ["SampleJewelryCo", "AJ", "AA", "HD", "SampleRetailCo"],
    brandEngravings: { SampleJewelryCo: "SampleJewelryCo ©", AJ: "Ajediam", SampleRetailCo: "SampleRetailCo" },
    stories: [],
    timesProduced: 31,
    activeProductions: 1,
    avgProductionDays: 16,
    collections: ["COL-001"],
    tags: ["halo", "engagement", "pavé"],
    designTicketIds: [],
    legacy: { baseCost: 620, suggestedRetail: 1100, margin: 77, dmdx: "Active", dmdxModelId: "DMDX-MDL-4822", mountingId: "MT-003", mountingStock: 3 },
    createdAt: "2025-10-01",
    updatedAt: "2026-03-15",
    approvedAt: "2025-10-04",
    publishedAt: "2025-10-04",
  },
  {
    id: "MDL-003",
    name: "Eternity Band",
    category: "Ring",
    subcategory: "Eternity",
    stage: "published",
    stageHistory: [{ stage: "published", at: "2025-11-12", by: "u-charlotte" }],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: { sourceFile: "/cad/mdl003.3dm", heroRender: "/renders/mdl003-front.jpg" },
    baseSpec: { metal: "PT", weight: 4.2, stones: "20 round 0.05ct each (1.00ctw)", size: "52" },
    productionInputs: {
      weightByMetal: { PT: 4.2 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 20 },
        { type: "polishing", qty: 1 },
      ],
      overheadPct: 15,
    },
    brands: ["SampleJewelryCo", "AJ", "HD"],
    exclusiveTo: undefined,
    brandEngravings: { SampleJewelryCo: "SampleJewelryCo ©", AJ: "Ajediam" },
    stories: [],
    timesProduced: 22,
    activeProductions: 1,
    avgProductionDays: 14,
    collections: ["COL-002"],
    tags: ["eternity", "wedding"],
    designTicketIds: [],
    legacy: { baseCost: 980, suggestedRetail: 1750, margin: 79, dmdx: "Active" },
    createdAt: "2025-11-08",
    updatedAt: "2026-02-12",
    approvedAt: "2025-11-12",
    publishedAt: "2025-11-12",
  },
  {
    id: "MDL-004",
    name: "Pear Pendant",
    category: "Pendant",
    stage: "published",
    stageHistory: [{ stage: "published", at: "2025-12-03", by: "u-charlotte" }],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: { sourceFile: "/cad/mdl004.3dm", heroRender: "/renders/mdl004-front.jpg" },
    baseSpec: { metal: "18Y", weight: 2.8, stones: "0.70ct Pear center", dimensions: "Bezel set, 18\" chain" },
    productionInputs: {
      weightByMetal: { "18Y": 2.8 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 1 },
        { type: "polishing", qty: 1 },
      ],
      overheadPct: 15,
    },
    brands: ["AJ"],
    exclusiveTo: "AJ",
    brandEngravings: { AJ: "Ajediam" },
    stories: [],
    timesProduced: 14,
    activeProductions: 0,
    avgProductionDays: 10,
    collections: ["COL-002"],
    tags: ["pendant", "pear", "ajediam-exclusive"],
    designTicketIds: [],
    legacy: { baseCost: 380, suggestedRetail: 680, margin: 79 },
    createdAt: "2025-11-28",
    updatedAt: "2026-03-08",
    approvedAt: "2025-12-03",
    publishedAt: "2025-12-03",
  },
  {
    id: "MDL-005",
    name: "Rivière Necklace",
    category: "Necklace",
    stage: "published",
    stageHistory: [{ stage: "published", at: "2025-09-30", by: "u-charlotte" }],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: { sourceFile: "/cad/mdl005.3dm", heroRender: "/renders/mdl005-front.jpg" },
    baseSpec: { metal: "PT", weight: 18.4, stones: "32 round 0.15ct each (5.00ctw)", dimensions: "16\" length" },
    productionInputs: {
      weightByMetal: { PT: 18.4 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 32 },
        { type: "polishing", qty: 1 },
        { type: "design", qty: 1, amortization: "first-unit-only" },
      ],
      overheadPct: 15,
    },
    brands: ["SampleRetailCo"],
    exclusiveTo: "SampleRetailCo",
    brandEngravings: { SampleRetailCo: "SampleRetailCo" },
    stories: [],
    timesProduced: 4,
    activeProductions: 0,
    avgProductionDays: 28,
    collections: ["COL-003"],
    tags: ["rivière", "haute-joaillerie", "gdparis-exclusive"],
    designTicketIds: [],
    legacy: { baseCost: 4800, suggestedRetail: 8800, margin: 83 },
    createdAt: "2025-09-22",
    updatedAt: "2026-01-10",
    approvedAt: "2025-09-30",
    publishedAt: "2025-09-30",
  },
  {
    id: "MDL-006",
    name: "Classic Studs",
    category: "Earrings",
    subcategory: "Studs",
    stage: "published",
    stageHistory: [{ stage: "published", at: "2025-08-14", by: "u-charlotte" }],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: { sourceFile: "/cad/mdl006.3dm", heroRender: "/renders/mdl006-front.jpg" },
    baseSpec: { metal: "18W", weight: 1.4, stones: "Pair 0.50ct round each (1.00ctw)" },
    productionInputs: {
      weightByMetal: { "18W": 1.4 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 2 },
        { type: "polishing", qty: 1 },
      ],
      overheadPct: 15,
    },
    brands: ["SampleJewelryCo", "AJ", "AA", "HD", "SampleRetailCo"],
    brandEngravings: { SampleJewelryCo: "SampleJewelryCo ©" },
    stories: [],
    timesProduced: 89,
    activeProductions: 3,
    avgProductionDays: 8,
    collections: ["COL-001", "COL-005"],
    tags: ["studs", "classic", "best-seller"],
    designTicketIds: [],
    legacy: { baseCost: 220, suggestedRetail: 420, margin: 81 },
    createdAt: "2025-08-08",
    updatedAt: "2026-04-01",
    approvedAt: "2025-08-14",
    publishedAt: "2025-08-14",
  },
  {
    id: "MDL-007",
    name: "Tennis Bracelet",
    category: "Bracelet",
    stage: "published",
    stageHistory: [{ stage: "published", at: "2025-10-22", by: "u-charlotte" }],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: { sourceFile: "/cad/mdl007.3dm", heroRender: "/renders/mdl007-front.jpg" },
    baseSpec: { metal: "18W", weight: 12.6, stones: "44 round 0.10ct each (4.40ctw)", dimensions: "7\" length" },
    productionInputs: {
      weightByMetal: { "18W": 12.6 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 44 },
        { type: "polishing", qty: 1 },
      ],
      overheadPct: 15,
    },
    brands: ["SampleJewelryCo", "AJ", "HD"],
    brandEngravings: { SampleJewelryCo: "SampleJewelryCo ©", AJ: "Ajediam" },
    stories: [],
    timesProduced: 18,
    activeProductions: 1,
    avgProductionDays: 18,
    collections: ["COL-002"],
    tags: ["tennis", "classic"],
    designTicketIds: [],
    legacy: { baseCost: 1850, suggestedRetail: 3200, margin: 73 },
    createdAt: "2025-10-15",
    updatedAt: "2026-02-18",
    approvedAt: "2025-10-22",
    publishedAt: "2025-10-22",
  },
  {
    id: "MDL-008",
    name: "Three-Stone Trilogy",
    category: "Ring",
    subcategory: "Three-stone",
    stage: "approved",
    stageHistory: [
      { stage: "build", at: "2026-03-12", by: "u-dima-atelier" },
      { stage: "approved", at: "2026-04-08", by: "u-charlotte" },
    ],
    source: { kind: "internal", originatedBy: "u-charlotte", references: [] },
    cad: { sourceFile: "/cad/mdl008.3dm", heroRender: "/renders/mdl008-front.jpg" },
    baseSpec: { metal: "PT", weight: 4.8, stones: "Center 1.00ct + 2× side 0.50ct each", size: "52" },
    productionInputs: {
      weightByMetal: { PT: 4.8 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 3 },
        { type: "polishing", qty: 1 },
        { type: "design", qty: 1, amortization: "first-unit-only" },
      ],
      overheadPct: 15,
    },
    brands: ["SampleJewelryCo", "AJ", "HD"],
    brandEngravings: { SampleJewelryCo: "SampleJewelryCo ©", AJ: "Ajediam" },
    stories: [],
    timesProduced: 0,
    activeProductions: 0,
    avgProductionDays: 14,
    collections: [],
    tags: ["three-stone", "engagement", "review"],
    designTicketIds: [],
    legacy: { baseCost: 1250, suggestedRetail: 2400, margin: 79 },
    createdAt: "2026-03-12",
    updatedAt: "2026-04-08",
    approvedAt: "2026-04-08",
  },
  {
    id: "MDL-009",
    name: "Heritage Signet",
    category: "Ring",
    subcategory: "Signet",
    stage: "approved",
    stageHistory: [{ stage: "approved", at: "2026-04-15", by: "u-charlotte" }],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: { sourceFile: "/cad/mdl009.3dm", heroRender: "/renders/mdl009-front.jpg" },
    baseSpec: { metal: "18Y", weight: 6.8, stones: "Engravable signet face", size: "56" },
    productionInputs: {
      weightByMetal: { "18Y": 6.8 },
      components: [
        { type: "casting", qty: 1 },
        { type: "engraving", qty: 1, amortization: "every-unit" },
        { type: "polishing", qty: 1 },
      ],
      overheadPct: 15,
    },
    brands: ["SampleJewelryCo", "AA"],
    brandEngravings: { SampleJewelryCo: "SampleJewelryCo ©" },
    stories: [],
    timesProduced: 3,
    activeProductions: 1,
    avgProductionDays: 12,
    collections: ["COL-005"],
    tags: ["signet", "men", "draft-imagery"],
    designTicketIds: [],
    legacy: { baseCost: 320, suggestedRetail: 560, margin: 75 },
    createdAt: "2026-03-22",
    updatedAt: "2026-04-15",
    approvedAt: "2026-04-15",
  },
];

/* New edge-case seeds — cover stages, sources, locks, stories, AA brand,
   Brooch / Object categories that the migrated 9 don't cover. */

const newSeed: CatalogPiece[] = [
  {
    id: "PCE-101",
    name: "Anna's Engagement Ring (custom)",
    category: "Ring",
    subcategory: "Custom",
    stage: "approved",
    stageHistory: [
      { stage: "idea", at: "2026-04-10", by: "u-asma", note: "Customer brief received via WhatsApp" },
      { stage: "build", at: "2026-04-12", by: "u-dima-atelier", note: "Designer started" },
      { stage: "approved", at: "2026-04-22", by: "u-dima-atelier", note: "Customer approved final CAD" },
    ],
    source: {
      kind: "customer-private",
      originatedBy: "u-asma",
      customerId: "C-A-7421",
      customerName: "Anna Kowalski",
      inquiryId: "INQ-7901",
      references: [
        {
          kind: "image",
          url: "/refs/anna-ref-1.jpg",
          attachedAt: "2026-04-10",
          attachedBy: "u-asma",
          fromConversationId: "CONV-9831",
        },
        {
          kind: "text",
          text: "Loves the look but wants the band wider — something around 2.4mm — and 18Y not white. Stone is the 1.42ct from BR she chose last week.",
          attachedAt: "2026-04-10",
          attachedBy: "u-asma",
        },
      ],
    },
    cad: {
      sourceFile: "/cad/pce101.3dm",
      stlFile: "/cad/pce101.stl",
      heroRender: "/renders/pce101-front.jpg",
    },
    baseSpec: { metal: "18Y", weight: 4.4, stones: "1.42ct Round center", dimensions: "2.4mm band", size: "52" },
    productionInputs: {
      weightByMetal: { "18Y": 4.4 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 1 },
        { type: "polishing", qty: 1 },
        { type: "design", qty: 1, amortization: "first-unit-only" },
      ],
      overheadPct: 18,
    },
    brands: ["SampleJewelryCo"],
    brandEngravings: { SampleJewelryCo: "Anna ❤ 2026" },
    stories: [],
    timesProduced: 1,
    activeProductions: 0,
    avgProductionDays: 18,
    collections: [],
    tags: ["custom", "engagement", "wide-band"],
    currentDesignerId: "u-dima-atelier",
    designTicketIds: ["TKT-D-301"],
    createdAt: "2026-04-10",
    updatedAt: "2026-04-22",
    approvedAt: "2026-04-22",
  },
  {
    id: "PCE-102",
    name: "AA Brand Wedding Band",
    category: "Ring",
    subcategory: "Wedding",
    stage: "build",
    stageHistory: [
      { stage: "idea", at: "2026-04-25", by: "u-charlotte", note: "Internal initiative — AA exclusive" },
      { stage: "build", at: "2026-04-28", by: "u-dima-atelier", note: "Dima started CAD" },
    ],
    source: {
      kind: "internal",
      originatedBy: "u-charlotte",
      references: [
        {
          kind: "text",
          text: "Want a comfort-fit wedding band with a brushed satin centre and polished bevels. AA exclusive — bench-feel.",
          attachedAt: "2026-04-25",
          attachedBy: "u-charlotte",
        },
      ],
    },
    cad: {
      sourceFile: "/cad/pce102-draft.3dm",
      heroRender: "/renders/pce102-rough.jpg",
    },
    baseSpec: { metal: "18Y", weight: 5.6, dimensions: "4mm band, comfort-fit, brushed centre" },
    productionInputs: {
      weightByMetal: { "18Y": 5.6, "18W": 5.6, PT: 7.4 },
      components: [
        { type: "casting", qty: 1 },
        { type: "polishing", qty: 1 },
        { type: "design", qty: 1, amortization: "first-unit-only" },
      ],
      overheadPct: 15,
    },
    brands: ["AA"],
    exclusiveTo: "AA",
    brandEngravings: {},
    stories: [],
    timesProduced: 0,
    activeProductions: 0,
    avgProductionDays: 0,
    collections: [],
    tags: ["aa-exclusive", "wedding", "bench-craft"],
    currentDesignerId: "u-dima-atelier",
    designTicketIds: ["TKT-D-302"],
    createdAt: "2026-04-25",
    updatedAt: "2026-04-28",
  },
  {
    id: "PCE-103",
    name: "Vintage Rose Brooch (idea)",
    category: "Brooch",
    stage: "idea",
    stageHistory: [{ stage: "idea", at: "2026-05-02", by: "u-ben", note: "Saw a vintage piece — could fit AJ collection" }],
    source: {
      kind: "internal",
      originatedBy: "u-ben",
      references: [
        {
          kind: "image",
          url: "/refs/rose-brooch-vintage.jpg",
          attachedAt: "2026-05-02",
          attachedBy: "u-ben",
        },
        {
          kind: "text",
          text: "Vintage piece I saw at an antique market in Bruges. The petal arrangement is special — could fit the Heritage line at AJ.",
          attachedAt: "2026-05-02",
          attachedBy: "u-ben",
        },
      ],
    },
    brands: ["AJ"],
    brandEngravings: {},
    stories: [],
    timesProduced: 0,
    activeProductions: 0,
    avgProductionDays: 0,
    collections: [],
    tags: ["heritage", "ajediam", "rose", "brooch"],
    designTicketIds: [],
    createdAt: "2026-05-02",
    updatedAt: "2026-05-02",
  },
  {
    id: "PCE-104",
    name: "Cohen Family Crest Object",
    category: "Object",
    subcategory: "Heirloom",
    stage: "approved",
    stageHistory: [
      { stage: "build", at: "2025-11-04", by: "u-dima-atelier" },
      { stage: "approved", at: "2026-01-12", by: "u-dima-atelier" },
    ],
    source: {
      kind: "customer-professional",
      originatedBy: "u-ben",
      customerId: "C-COHEN",
      customerName: "Cohen Family Office",
      references: [
        {
          kind: "image",
          url: "/refs/cohen-crest.jpg",
          attachedAt: "2025-10-28",
          attachedBy: "u-ben",
        },
      ],
    },
    cad: { sourceFile: "/cad/pce104.3dm", stlFile: "/cad/pce104.stl" },
    baseSpec: { metal: "18Y", weight: 84.5, dimensions: "Desk paperweight, 80×60×30mm" },
    productionInputs: {
      weightByMetal: { "18Y": 84.5 },
      components: [
        { type: "casting", qty: 1 },
        { type: "engraving", qty: 1 },
        { type: "polishing", qty: 1 },
        { type: "design", qty: 1, amortization: "first-unit-only" },
      ],
      overheadPct: 25,
    },
    lockedByContract: {
      reason: "Cohen Family Office contract — exclusive design, single piece, no reproduction",
      customerId: "C-COHEN",
      customerName: "Cohen Family Office",
      lockedAt: "2025-11-04",
    },
    brands: ["SampleJewelryCo"],
    brandEngravings: {},
    stories: [],
    timesProduced: 1,
    activeProductions: 0,
    avgProductionDays: 70,
    collections: [],
    tags: ["heirloom", "locked", "single-piece"],
    designTicketIds: ["TKT-D-200"],
    editLog: [
      { field: "lockedByContract", before: undefined, after: { reason: "Cohen Family Office contract" }, changedBy: "u-ben", changedAt: "2025-11-04" },
      { field: "stage", before: "build", after: "approved", changedBy: "u-dima-atelier", changedAt: "2026-01-12" },
    ],
    createdAt: "2025-10-28",
    updatedAt: "2026-01-12",
    approvedAt: "2026-01-12",
  },
  {
    id: "PCE-105",
    name: "Hartenstein Signature Solitaire",
    category: "Ring",
    subcategory: "Solitaire",
    stage: "published",
    stageHistory: [
      { stage: "approved", at: "2026-02-18", by: "u-dima-atelier" },
      { stage: "published", at: "2026-03-05", by: "u-selma" },
    ],
    source: { kind: "internal", originatedBy: "u-ben", references: [] },
    cad: { sourceFile: "/cad/pce105.3dm", heroRender: "/renders/pce105-front.jpg" },
    baseSpec: { metal: "PT", weight: 4.0, stones: "1.50ct Round center, F VS1+", dimensions: "Knife-edge band, 1.6mm", size: "52" },
    productionInputs: {
      weightByMetal: { PT: 4.0 },
      components: [
        { type: "casting", qty: 1 },
        { type: "stone-setting", qty: 1 },
        { type: "polishing", qty: 1 },
        { type: "design", qty: 1, amortization: "first-unit-only" },
      ],
      overheadPct: 18,
    },
    imagery: {
      perBrand: {
        HD: {
          shots: [
            { slotId: "macro-3q", showsEngraving: false, candidates: ["/imagery/pce105-hd-3q-1.jpg", "/imagery/pce105-hd-3q-2.jpg"], approvedRender: "/imagery/pce105-hd-3q-1.jpg", source: "ai" },
            { slotId: "top-down", showsEngraving: false, candidates: ["/imagery/pce105-hd-top-1.jpg"], approvedRender: "/imagery/pce105-hd-top-1.jpg", source: "ai" },
            { slotId: "hand-on-face", showsEngraving: false, candidates: ["/imagery/pce105-hd-hand-1.jpg", "/imagery/pce105-hd-hand-2.jpg", "/imagery/pce105-hd-hand-3.jpg"], approvedRender: "/imagery/pce105-hd-hand-2.jpg", source: "ai" },
            { slotId: "slate-side", showsEngraving: false, candidates: ["/imagery/pce105-hd-slate-1.jpg"], approvedRender: "/imagery/pce105-hd-slate-1.jpg", source: "ai" },
          ],
          approved: true,
          approvedAt: "2026-03-05",
          approvedBy: "u-selma",
        },
      },
    },
    brands: ["HD"],
    exclusiveTo: "HD",
    brandEngravings: { HD: "H.D" },
    stories: [
      {
        id: "STORY-1",
        kind: "photo",
        url: "/stories/pce105-wedding.jpg",
        customerId: "C-FELIX",
        customerName: "Felix W.",
        permission: "marketing-public",
        receivedAt: "2026-04-12",
        receivedVia: "Instagram tag",
      },
      {
        id: "STORY-2",
        kind: "text-feedback",
        text: "Couldn't be happier with the ring — Selma's service was extraordinary.",
        customerId: "C-FELIX",
        customerName: "Felix W.",
        permission: "marketing-public",
        receivedAt: "2026-04-15",
        receivedVia: "email",
      },
    ],
    timesProduced: 8,
    activeProductions: 2,
    avgProductionDays: 14,
    collections: ["COL-007"],
    tags: ["hartenstein-exclusive", "signature", "platinum"],
    designTicketIds: [],
    legacy: {},
    createdAt: "2026-02-10",
    updatedAt: "2026-04-15",
    approvedAt: "2026-02-18",
    publishedAt: "2026-03-05",
  },
];

export const catalogSeed: CatalogPiece[] = [...migratedSeed, ...newSeed];

/* ─── localStorage persistence + Supabase mirror ───
   Local browser cache mirrors users.ts / personas.ts. Cross-device
   persistence layered on top via catalogPiecesRepo (Supabase).
   On first useAllPieces mount we hydrate the local store from
   Supabase; writes fire-and-forget upserts so the next session in
   any browser picks them up. Migration: 0021_catalog_pieces.sql. */

const STORE_KEY = "sprks.catalog-overrides.v1";
const EVENT = "sprks-catalog-changed";
const HYDRATE_KEY = "sprks.catalog-hydrated-at";

/* Tracks the updatedAt this browser last WROTE per piece, so the "this piece
   was updated — reload" banner can tell the operator's OWN edit (which also
   bumps updatedAt + re-renders) apart from a genuine cross-device change that
   arrived via realtime hydrate. Without it the banner false-fired on every
   in-place edit and trained users to ignore it. */
const lastLocalWriteAt: Record<string, string> = {};
export function wasLocalWrite(id: string, at?: string): boolean {
  return !!at && lastLocalWriteAt[id] === at;
}

/* Resolve the best image URL for a piece: an approved per-brand render first,
   then the hero render, then the canonical render. Returns undefined when the
   piece has no image yet (callers show a placeholder). Shared so the list row,
   the CAD preview, and the pickers all render the actual jewelry consistently. */
export function pieceHeroUrl(piece?: CatalogPiece, brand?: string): string | undefined {
  if (!piece) return undefined;
  const perBrand = piece.imagery?.perBrand ?? {};
  /* When a specific brand is asked for, only that brand's approved render counts
     — never leak another brand's styled render. When no brand is given, any
     approved render is fine. Then fall back to the brand-neutral hero/canonical. */
  const approved = brand
    ? perBrand[brand as Brand]?.shots?.find((s) => s.approvedRender)?.approvedRender
    : Object.values(perBrand).find((b) => b?.shots?.some((s) => s.approvedRender))?.shots?.find((s) => s.approvedRender)?.approvedRender;
  return approved || piece.cad?.heroRender || piece.cad?.canonicalRender || undefined;
}

export type CatalogOverride = Partial<Omit<CatalogPiece, "id">>;

type Store = {
  overrides: Record<string, CatalogOverride>;
  created: CatalogPiece[];
  deleted: string[];
};

const EMPTY_STORE: Store = { overrides: {}, created: [], deleted: [] };

function readStore(): Store {
  if (typeof window === "undefined") return EMPTY_STORE;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY_STORE;
    const parsed = JSON.parse(raw);
    return {
      overrides: parsed.overrides ?? {},
      created: Array.isArray(parsed.created) ? parsed.created : [],
      deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
    };
  } catch {
    return EMPTY_STORE;
  }
}

function writeStore(next: Store) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* swallow quota / private mode */
  }
}

function applyOverrides(p: CatalogPiece): CatalogPiece {
  const o = readStore().overrides[p.id];
  if (!o) return p;
  return { ...p, ...o };
}

export function getPiece(id: string): CatalogPiece | undefined {
  const s = readStore();
  /* A created row ALWAYS wins — for a seed promoted via hydrate, its id is in
     BOTH created[] (the live copy) and deleted[] (a marker that only suppresses
     the seed duplicate). Checking deleted first would wrongly hide the live row
     (and break restoring an archived seed). So: created → deleted-suppresses-seed
     → seed. */
  const fromCreated = s.created.find((p) => p.id === id);
  if (fromCreated) return fromCreated;
  if (s.deleted.includes(id)) return undefined;
  const fromSeed = catalogSeed.find((p) => p.id === id);
  return fromSeed ? applyOverrides(fromSeed) : undefined;
}

export function getAllPieces(): CatalogPiece[] {
  const s = readStore();
  /* Every row in created[] is live (a genuinely-deleted created piece is spliced
     out by deletePiece; deleted[] only ever holds seed ids). deleted[] suppresses
     the SEED copy of a promoted/deleted seed — it must NOT filter the created row,
     or a seed promoted by hydrate (incl. an archived seed) would vanish entirely. */
  const seeds = catalogSeed.filter((p) => !s.deleted.includes(p.id)).map(applyOverrides);
  const created = s.created;
  return [...seeds, ...created];
}

export function patchPiece(id: string, patch: CatalogOverride, onError?: (err: unknown) => void) {
  const s = readStore();
  const createdIdx = s.created.findIndex((p) => p.id === id);
  const now = new Date().toISOString();
  lastLocalWriteAt[id] = now; // mark this as our own write so the stale banner won't false-fire
  const patchedFields = Object.keys(patch);

  if (createdIdx >= 0) {
    const before = s.created[createdIdx];
    const after = { ...before, ...patch, updatedAt: now } as CatalogPiece;

    /* Edit log when locked */
    if (before.lockedByContract && patchedFields.length > 0) {
      const log = (after.editLog ?? []).slice();
      for (const f of patchedFields) {
        log.push({
          field: f,
          before: (before as unknown as Record<string, unknown>)[f],
          after: (patch as unknown as Record<string, unknown>)[f],
          changedBy: currentActorId(),
          changedAt: now,
        });
      }
      after.editLog = log;
    }
    s.created[createdIdx] = after;
    writeStore(s);
    /* Mirror created-piece edits too. createPiece() mirrors on insert and the
       seed-piece branch below mirrors on patch — without this, edits to a
       created piece (incl. Drive picks, CAD, references) only reached
       localStorage and were lost cross-device / on a realtime hydrate. */
    mirrorUpsert(after, onError);
    return;
  }

  const seedPiece = catalogSeed.find((p) => p.id === id);
  if (!seedPiece) return;

  const merged = applyOverrides(seedPiece);
  const cur = s.overrides[id] ?? {};

  /* Edit log when locked */
  const isLocked = (patch.lockedByContract ?? merged.lockedByContract) != null;
  if (isLocked && patchedFields.length > 0) {
    const before = merged;
    const log = (cur.editLog ?? before.editLog ?? []).slice();
    for (const f of patchedFields) {
      log.push({
        field: f,
        before: (before as unknown as Record<string, unknown>)[f],
        after: (patch as unknown as Record<string, unknown>)[f],
        changedBy: currentActorId(),
        changedAt: now,
      });
    }
    cur.editLog = log;
  }

  s.overrides[id] = { ...cur, ...patch, updatedAt: now };
  writeStore(s);
  /* Mirror the resolved full piece (override applied) so Supabase
     stores the post-patch shape, not just the diff. */
  const full = getPiece(id);
  if (full) mirrorUpsert(full, onError);
}

export function createPiece(piece: CatalogPiece, onError?: (err: unknown) => void) {
  const s = readStore();
  const exists = catalogSeed.some((p) => p.id === piece.id) || s.created.some((p) => p.id === piece.id);
  if (exists) throw new Error(`Catalog piece id already exists: ${piece.id}`);
  lastLocalWriteAt[piece.id] = piece.updatedAt;
  s.created.push(piece);
  s.deleted = s.deleted.filter((id) => id !== piece.id);
  writeStore(s);
  mirrorUpsert(piece, onError);
}

export function deletePiece(id: string, onError?: (err: unknown) => void) {
  const s = readStore();
  const createdIdx = s.created.findIndex((p) => p.id === id);
  if (createdIdx >= 0) {
    s.created.splice(createdIdx, 1);
    delete s.overrides[id];
  } else if (catalogSeed.some((p) => p.id === id)) {
    if (!s.deleted.includes(id)) s.deleted.push(id);
  }
  writeStore(s);
  mirrorDelete(id, onError);
}

export function restorePiece(id: string, onError?: (err: unknown) => void) {
  const s = readStore();
  s.deleted = s.deleted.filter((x) => x !== id);
  writeStore(s);
  mirrorRestore(id, onError);
}

/* Archive = REVERSIBLE soft-archive (NOT delete). Sets the `archived` flag via
   patchPiece so it persists + mirrors like any other field, works uniformly for
   seed AND created pieces, and can always be undone with unarchivePiece(). This
   replaced the old destructive path where "Archive" called deletePiece(), which
   permanently spliced created pieces out of the store with no way back. Archived
   pieces stay resolvable by id (getPiece/links keep working) — only the browse
   lists hide them by default. */
export function archivePiece(id: string, onError?: (err: unknown) => void) {
  patchPiece(id, { archived: true, archivedAt: new Date().toISOString() }, onError);
}

export function unarchivePiece(id: string, onError?: (err: unknown) => void) {
  patchPiece(id, { archived: false, archivedAt: undefined }, onError);
}

/* ─── Client Showcase publication ───
   Publishing flips a piece's CLIENT visibility, which the unauthenticated iPad
   showcase reads SERVER-SIDE from Supabase. So unlike every other catalog edit
   (local-first + fire-and-forget mirror), publish/unpublish AWAIT the Supabase
   write and REJECT on failure — the caller only shows "Live to clients" once the
   server actually has it. This closes the placebo-publish gap: an operator must
   never see "published" while the showcase (reading Supabase) never changed. */

/* A piece is genuinely live to clients only when BOTH the lifecycle stage and
   the showcase toggle agree (and it isn't archived). The projection enforces the
   same gate server-side; this is the operator-side selector. */
export function isShowcaseLive(piece: CatalogPiece): boolean {
  /* piece.isBlue === false → red/unofficial: the public projection filters it out,
     so it can never actually be live (treat undefined as official/blue). */
  return (
    piece.stage === "published" &&
    piece.showcase?.visible === true &&
    !piece.archived &&
    piece.isBlue !== false
  );
}

async function commitShowcase(id: string, showcase: ShowcaseConfig, now: string): Promise<void> {
  const piece = getPiece(id);
  if (!piece) throw new Error(`Catalog piece not found: ${id}`);
  /* The unauthenticated showcase reads Supabase SERVER-SIDE, so a publish that
     can't reach Supabase is a placebo — REQUIRE a confirmed server write, never
     fall through to a local-only flip that would show "live to clients" while the
     showcase (reading Supabase) never changed. */
  if (typeof window === "undefined") throw new Error("Showcase publish must run in the browser");
  const { supabaseConfigured } = await import("@/lib/supabase/client");
  if (!supabaseConfigured()) throw new Error("Can't reach the showcase store — publish not confirmed");
  const { upsertCatalogPiece } = await import("@/lib/supabase/catalogPiecesRepo");
  await upsertCatalogPiece({ ...piece, showcase, updatedAt: now }); // rejects → caller catches, nothing claimed
  /* Confirmed on the server → reflect in the local override store + fire the event. */
  patchPiece(id, { showcase });
}

/* Publish a Published piece to the client showcase. Throws if the piece isn't
   at Published stage, or if the server write fails (caller shows the error and
   does NOT flip the live badge). */
export async function publishToShowcase(
  id: string,
  opts?: { heroImage?: string; visibleVariants?: ShowcaseVariantVisibility },
): Promise<void> {
  const piece = getPiece(id);
  if (!piece) throw new Error(`Catalog piece not found: ${id}`);
  if (piece.stage !== "published") throw new Error("Only Published pieces can be shown to clients");
  if (piece.archived) throw new Error("Archived pieces can't be shown to clients — unarchive it first");
  if (piece.isBlue === false) throw new Error("This piece is off the books (unofficial) — it can't be shown to clients");
  /* A client-facing publish records WHO made it live — read the real operator
     directly (NOT currentActorId's "u-ben" fallback), so a missing operator fails
     closed instead of stamping fabricated authorship (INV-6 / FORB-6). */
  let me = "";
  try {
    me = getCurrentUser()?.id ?? "";
  } catch {
    me = "";
  }
  if (!me) throw new Error("No operator — cannot publish to showcase");
  const now = new Date().toISOString();
  const showcase: ShowcaseConfig = {
    ...(piece.showcase ?? {}),
    ...(opts?.heroImage !== undefined ? { heroImage: opts.heroImage } : {}),
    ...(opts?.visibleVariants !== undefined ? { visibleVariants: opts.visibleVariants } : {}),
    visible: true,
    publishedAt: piece.showcase?.publishedAt ?? now,
    publishedBy: me,
  };
  await commitShowcase(id, showcase, now);
}

/* Remove a piece from the client showcase (keeps it in the catalog — visible:false
   only). Server-confirmed like publish. */
export async function unpublishFromShowcase(id: string): Promise<void> {
  const piece = getPiece(id);
  if (!piece) throw new Error(`Catalog piece not found: ${id}`);
  const now = new Date().toISOString();
  const showcase: ShowcaseConfig = { ...(piece.showcase ?? { visible: false }), visible: false };
  await commitShowcase(id, showcase, now);
}

/* Edit the client-visible variants / hero without changing the live toggle. */
export async function setShowcaseConfig(
  id: string,
  patch: Partial<Pick<ShowcaseConfig, "heroImage" | "visibleVariants">>,
): Promise<void> {
  const piece = getPiece(id);
  if (!piece) throw new Error(`Catalog piece not found: ${id}`);
  const now = new Date().toISOString();
  const showcase: ShowcaseConfig = {
    visible: piece.showcase?.visible ?? false,
    ...(piece.showcase ?? {}),
    ...patch,
  };
  await commitShowcase(id, showcase, now);
}

/* Stage transitions — record stageHistory automatically */
export function transitionStage(id: string, toStage: Stage, byUserId: string, note?: string) {
  const piece = getPiece(id);
  if (!piece) return;
  const now = new Date().toISOString();
  const newHistory = [...piece.stageHistory, { stage: toStage, at: now, by: byUserId, note }];
  const patch: CatalogOverride = { stage: toStage, stageHistory: newHistory };
  if (toStage === "approved" && !piece.approvedAt) patch.approvedAt = now;
  if (toStage === "published" && !piece.publishedAt) patch.publishedAt = now;
  patchPiece(id, patch);
}

/* Promote eligibility check */
export function canPromoteToPublished(piece: CatalogPiece): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (piece.stage !== "approved") reasons.push("Piece must be at Approved stage");
  if (!piece.cad?.parametricSchema) reasons.push("Parametric schema (Mihai's JSON) required");
  if (!piece.cad?.canonicalRender) reasons.push("Canonical render required");
  if (piece.brands.length === 0) reasons.push("At least one brand tag required");
  if (piece.lockedByContract) reasons.push("Locked by contract — promote blocked");
  return { ok: reasons.length === 0, reasons };
}

/* Reactive hook. On first mount, hydrate the local store from
   Supabase (one-shot per browser session) and subscribe to realtime
   so cross-device edits land without a refresh. */
export function useAllPieces(): CatalogPiece[] {
  const [pieces, setPieces] = useState<CatalogPiece[]>(catalogSeed);
  useEffect(() => {
    const sync = () => setPieces(getAllPieces());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);

    /* Fire-and-forget hydrate + subscribe. Failures fall back to
       seed + localStorage so the screen stays usable offline. */
    let unsubscribe: (() => void) | undefined;
    (async () => {
      try {
        await hydrateFromSupabase();
        sync();
        const { subscribeToCatalogPieces } = await import("@/lib/supabase/catalogPiecesRepo");
        unsubscribe = subscribeToCatalogPieces(() => {
          /* On any change, force re-hydrate then resync. The flag
             check inside hydrateFromSupabase would short-circuit
             without forceHydrate=true. */
          void hydrateFromSupabase(true).then(sync).catch(() => undefined);
        });
      } catch {
        /* Supabase unconfigured or offline — local store still works. */
      }
    })();

    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
      if (unsubscribe) unsubscribe();
    };
  }, []);
  return pieces;
}

/* Helper: blank piece for the New Piece form */
export function emptyPiece(): CatalogPiece {
  const now = new Date().toISOString();
  const me = currentActorId();
  return {
    id: "",
    name: "",
    category: "Ring",
    stage: "idea",
    stageHistory: [{ stage: "idea", at: now, by: me }],
    source: { kind: "internal", originatedBy: me, references: [] },
    brands: [],
    brandEngravings: {},
    stories: [],
    timesProduced: 0,
    activeProductions: 0,
    avgProductionDays: 0,
    collections: [],
    tags: [],
    designTicketIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

/* Generate a fresh PCE-NNN id (created pieces only — migrated pieces keep MDL-NNN) */
export function nextPieceId(): string {
  const all = getAllPieces();
  let max = 100;
  for (const p of all) {
    const m = /^PCE-(\d+)$/.exec(p.id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return "PCE-" + String(max + 1).padStart(3, "0");
}

/* Add a story to a piece */
export function addStory(pieceId: string, story: Omit<Story, "id">) {
  const piece = getPiece(pieceId);
  if (!piece) return;
  const id = "STORY-" + (piece.stories.length + 1) + "-" + Date.now();
  const newStories = [...piece.stories, { ...story, id }];
  patchPiece(pieceId, { stories: newStories });
}

export function removeStory(pieceId: string, storyId: string) {
  const piece = getPiece(pieceId);
  if (!piece) return;
  patchPiece(pieceId, { stories: piece.stories.filter((s) => s.id !== storyId) });
}

export function updateStoryPermission(pieceId: string, storyId: string, permission: Story["permission"]) {
  const piece = getPiece(pieceId);
  if (!piece) return;
  const updated = piece.stories.map((s) => (s.id === storyId ? { ...s, permission } : s));
  patchPiece(pieceId, { stories: updated });
}

/* Add a reference to a piece */
export function addReference(pieceId: string, ref: Reference) {
  const piece = getPiece(pieceId);
  if (!piece) return;
  const newRefs = [...piece.source.references, ref];
  patchPiece(pieceId, { source: { ...piece.source, references: newRefs } });
}

export function removeReference(pieceId: string, refIndex: number) {
  const piece = getPiece(pieceId);
  if (!piece) return;
  const newRefs = piece.source.references.filter((_, i) => i !== refIndex);
  patchPiece(pieceId, { source: { ...piece.source, references: newRefs } });
}

/* Stone-slot editor persistence. Slots live under baseSpec; preserve the rest
   of baseSpec when writing. */
export function setStoneSlots(pieceId: string, slots: StoneSlot[], onError?: (err: unknown) => void) {
  const piece = getPiece(pieceId);
  if (!piece) return;
  patchPiece(pieceId, { baseSpec: { ...(piece.baseSpec ?? {}), stoneSlots: slots } }, onError);
}

/* Configurator-options editor persistence. */
export function setConfigOptions(pieceId: string, options: ConfigOption[], onError?: (err: unknown) => void) {
  patchPiece(pieceId, { configOptions: options }, onError);
}

/* Google Drive picks on a piece. Identity is {connectionId, sourceFileId} only
   (stable across rename/move) — used for de-dup + removal. Persists via patchPiece
   → catalog_pieces.data, like everything else on the piece. */
export function addPieceDriveFiles(pieceId: string, refs: DriveFileRef[]) {
  const piece = getPiece(pieceId);
  if (!piece || refs.length === 0) return;
  const merged = [...(piece.driveFiles ?? [])];
  for (const r of refs) {
    if (!merged.some((e) => e.connectionId === r.connectionId && e.sourceFileId === r.sourceFileId)) merged.push(r);
  }
  patchPiece(pieceId, { driveFiles: merged });
}

export function removePieceDriveFile(pieceId: string, ref: { connectionId: string; sourceFileId: string }) {
  const piece = getPiece(pieceId);
  if (!piece) return;
  patchPiece(pieceId, {
    driveFiles: (piece.driveFiles ?? []).filter(
      (e) => !(e.connectionId === ref.connectionId && e.sourceFileId === ref.sourceFileId),
    ),
  });
}

/* ─── Supabase mirror layer ─────────────────────────────────────── */

function mirrorUpsert(piece: CatalogPiece, onError?: (err: unknown) => void): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { upsertCatalogPiece } = await import("@/lib/supabase/catalogPiecesRepo");
      await upsertCatalogPiece(piece);
    } catch (err) {
      console.warn("[catalog] mirror upsert failed", err);
      onError?.(err);
    }
  })();
}

function mirrorDelete(id: string, onError?: (err: unknown) => void): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { softDeleteCatalogPiece } = await import("@/lib/supabase/catalogPiecesRepo");
      await softDeleteCatalogPiece(id);
    } catch (err) {
      console.warn("[catalog] mirror delete failed", err);
      onError?.(err);
    }
  })();
}

function mirrorRestore(id: string, onError?: (err: unknown) => void): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { restoreCatalogPiece } = await import("@/lib/supabase/catalogPiecesRepo");
      await restoreCatalogPiece(id);
    } catch (err) {
      console.warn("[catalog] mirror restore failed", err);
      onError?.(err);
    }
  })();
}

/* Hydrate the local store from Supabase. For each row returned:
   - If the id matches a seed piece, mark the seed id deleted and
     stash the row in `created` so getAllPieces returns the live
     copy (not the stale seed).
   - If the id is a fresh id (PCE-NNN), append to `created`.
   Local-only entries (haven't reached Supabase) are preserved.
   Runs at most once per browser session — the HYDRATE_KEY flag
   gates re-runs. Re-fetches on every realtime callback bypass the
   gate via forceHydrate. */
async function hydrateFromSupabase(forceHydrate = false): Promise<void> {
  if (typeof window === "undefined") return;
  if (!forceHydrate && window.sessionStorage.getItem(HYDRATE_KEY)) return;
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return;
    const { fetchCatalogPieces } = await import("@/lib/supabase/catalogPiecesRepo");
    const rows = await fetchCatalogPieces();
    if (rows.length === 0) {
      window.sessionStorage.setItem(HYDRATE_KEY, new Date().toISOString());
      return;
    }
    const s = readStore();
    const seedIds = new Set(catalogSeed.map((p) => p.id));
    /* Index local-created by id so we can update in place. */
    const createdById = new Map(s.created.map((p) => [p.id, p]));
    for (const row of rows) {
      /* Fold any pending local override for this id onto the incoming row
         BEFORE it becomes the live copy. Without this, a still-unmirrored
         offline edit (overrides[id]) was stranded the moment hydrate promoted
         the seed into created[] + pushed the id to deleted[] — applyOverrides
         only runs on the seed branch, never on created[], so the edit was
         silently lost. Newer-by-updatedAt wins (the server row may itself
         carry a more recent edit from another device). */
      let resolved = row;
      const pending = s.overrides[row.id];
      if (pending) {
        const pendingAt = (pending.updatedAt as string | undefined) ?? "";
        const rowAt = row.updatedAt ?? "";
        if (pendingAt > rowAt) resolved = { ...row, ...pending } as CatalogPiece;
        /* Cleared either way: it's now represented in the created row (or was
           superseded by a newer server copy), so it can never be re-stranded. */
        delete s.overrides[row.id];
      }
      createdById.set(row.id, resolved);
      if (seedIds.has(row.id) && !s.deleted.includes(row.id)) {
        /* Seed override path: hide the seed copy by adding to deleted,
           and the row in `created` becomes the live representation. */
        s.deleted.push(row.id);
      }
    }
    s.created = Array.from(createdById.values());
    writeStore(s);
    window.sessionStorage.setItem(HYDRATE_KEY, new Date().toISOString());
  } catch (err) {
    console.warn("[catalog] hydrate failed", err);
  }
}
