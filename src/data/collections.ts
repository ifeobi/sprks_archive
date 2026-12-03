/* Phase A mock data. Phase B: replace with API endpoint. */
/* ═══ COLLECTIONS — OJ digital design library ═══
   Each MODEL is a reusable design template (CAD + renders + BOM).
   COLLECTIONs are marketing groups of models (seasonal, thematic).
   LISTINGs control per-storefront visibility and pricing.

   Key concepts:
   - Models are permanent (never auto-deleted)
   - A model can belong to multiple collections
   - A model can optionally reference a mounting from inventory
   - Models have configurable options (metal, stone, size) for client customization
   - DMDX push happens at model level, not collection level
   - Some models are shared across all brands, some are brand-exclusive
   - Each brand can add its own logo/engraving to shared models */

/* ─── Types ─── */

export type ModelStatus = "draft" | "review" | "approved" | "active" | "archived";
export type DmdxStatus = "Active" | "Pending" | "Not Listed" | "Removed";
export type ModelCategory = "Ring" | "Pendant" | "Earrings" | "Bracelet" | "Necklace" | "Brooch" | "Object";

export type ConfigOption = {
  field: string;         // "metal", "centerStone", "size", "engraving"
  label: string;
  type: "select" | "range" | "boolean" | "text";
  values?: string[];     // for select
  min?: number;          // for range
  max?: number;
  step?: number;
  priceImpact?: number;  // EUR per step/change (positive = more expensive)
  default?: string;
};

export type MediaAsset = {
  type: "render" | "360" | "cad" | "photo" | "video" | "lifestyle";
  label: string;
  url: string;           // placeholder URLs for Phase A
  size?: string;
};

export type BomLine = {
  category: "metal" | "stone" | "finding" | "labor" | "service";
  description: string;
  qty: string;
  unitCost: number;
  total: number;
};

export type CollectionModel = {
  id: string;            // "MDL-001"
  name: string;
  category: ModelCategory;
  subcategory?: string;  // "Solitaire", "Halo", "Eternity", "Tennis"
  designer: string;      // "Dima", "Charlotte", "External"

  /* Specs — the base configuration */
  metal: string;         // "18W", "PT", "18Y"
  weight: string;        // "4.2g"
  stones?: string;       // "1.00ct Round center + 28 melee"
  dimensions?: string;   // "∅6.5mm head, 1.8mm band"
  size?: string;         // "52" (default ring size)

  /* Pricing */
  baseCost: number;      // EUR, production cost
  suggestedRetail: number; // EUR, recommended sell
  margin: number;        // % calculated

  /* Status & publishing */
  status: ModelStatus;
  dmdx: DmdxStatus;
  dmdxModelId?: string;  // DMDX external ID once pushed

  /* Inventory link — if this model has pre-produced mountings in stock */
  mountingId?: string;   // "MT-001" from mountings inventory
  mountingStock?: number; // how many in stock (denormalized for display)

  /* Production stats */
  timesProduced: number;
  activeWOs: number;     // currently in production
  avgProductionDays: number;

  /* Media */
  media: MediaAsset[];
  heroRender?: string;   // primary thumbnail URL

  /* Configurator — which specs can the client change */
  configOptions: ConfigOption[];

  /* BOM — bill of materials (base configuration) */
  bom: BomLine[];

  /* Brand visibility — which storefronts show this model */
  sharedWithAll: boolean;      // true = available everywhere
  exclusiveTo?: string[];      // brand codes: ["OJ", "AJ", "GD"]
  signatureOf?: string;        // brand code if this is a signature piece

  /* Branding — per-brand customization */
  brandEngravings?: Record<string, string>; // { "OJ": "OnlyJewels ©", "AJ": "Ajediam", "GD": "GD Paris" }

  /* Timestamps */
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
  archivedAt?: string;

  /* Tags for filtering */
  tags: string[];
};

export type Collection = {
  id: string;             // "COL-001"
  name: string;
  slug: string;
  description: string;
  heroImage?: string;
  season?: string;        // "Spring 2026", "Permanent"
  launchDate?: string;
  status: "draft" | "published" | "archived";
  modelIds: string[];     // ordered
  createdBy: string;
  createdAt: string;
};

export type StorefrontListing = {
  modelId: string;
  storefront: string;     // "onlyjewels.com", "ajediam.com", etc.
  storefrontCode: string; // "OJ", "AJ", "GD", "AA", "HD"
  price: number;          // EUR, overrides model.suggestedRetail
  published: boolean;
  featured: boolean;
  badge?: string;         // "New", "Best Seller", "Limited"
  lastSyncAt?: string;
  dmdxStatus: DmdxStatus;
};

export type ConfiguredOrder = {
  id: string;             // "CFG-001"
  modelId: string;
  modelName: string;
  contactName: string;
  contactCompany?: string;
  contactFlag?: string;
  customizations: Record<string, string>; // { metal: "18R", centerStone: "0.70ct Oval" }
  basePrice: number;
  customPrice: number;    // after customization adjustments
  status: "quoted" | "confirmed" | "in_production" | "completed" | "cancelled";
  woId?: string;          // linked work order once in production
  source: string;         // "onlyjewels.com", "whatsapp", "showroom"
  createdAt: string;
};

/* ─── Storefront definitions ─── */

/* Platform adapter type — determines which Health panel and Integration
   Footer variant the Site Dashboard renders. New integrations (WooCommerce,
   Magento, BigCommerce, custom SaaS) can be added here as clients need. */
export type StorefrontPlatform = "shopify" | "custom" | "dmdx-feed" | "external";

export type SyncStatus = "connected" | "syncing" | "error" | "disconnected";

/* Shopify-specific connection metadata. Only present when platform === "shopify". */
export type ShopifyConnection = {
  shopDomain: string;          // "hartenstein-diamonds.myshopify.com"
  apiVersion: string;          // "2025-01"
  scopes: string[];
  webhookEndpoint: string;     // our ingest URL
  accessTokenMasked: string;   // "shpat_•••••••••••••••"
  rateLimit: { current: number; max: number };
};

/* Custom API metadata. Only present when platform === "custom". */
export type CustomConnection = {
  apiBase: string;             // "https://api.onlyjewels.com/v2"
  authMethod: "bearer" | "oauth" | "basic";
  lastHandshake: string;       // ISO
  stack: string;               // "Next.js 15 + Postgres", etc. Shown as informational only
};

/* DMDX feed metadata. Only present when platform === "dmdx-feed". */
export type DmdxFeedConnection = {
  feedUrl: string;
  pushSchedule: "hourly" | "daily" | "manual";
  lastPush: string;            // ISO
  lastPushSize: number;        // bytes
  modelsInFeed: number;
};

/* External-monitor metadata. Only present when platform === "external". */
export type ExternalConnection = {
  healthCheckUrl: string;
  lastSeen: string;            // ISO
  lastStatusCode: number;
};

export type StorefrontSite = {
  code: string;                // "OJ", "AJ", "GD", "AA", "HD", "RG", "AD", "VH"
  name: string;                // "OnlyJewels"
  url: string;                 // "onlyjewels.com"
  brand: string;               // "OnlyJewels BV"
  status: "Live" | "Planned" | "Hands-off";
  platform: StorefrontPlatform;
  entity: "oj" | "gd";        // which SPRKS entity this site belongs to
  navId: string;               // nav leaf id, e.g. "oj-site-onlyjewels"
  /* GA4 property id (numeric, no "properties/" prefix) — the exact-id boundary
     that joins this site to its Google-Analytics traffic on the Traffic page,
     so real-sales conversion can be computed per site. Only set for sites with
     a live GA property; absent = no GA / not connected (HD Hartenstein,
     antwerp-diamonds.com). Verified live 2026-06-23. */
  gaPropertyId?: string;
  /* Microsoft Clarity project id — the boundary that joins this site to its
     Clarity dashboard (heatmaps + session recordings) for the "Open in Clarity"
     deep-link on the Sites → Overview. Parallel to gaPropertyId. Absent = no
     Clarity project yet (the deep-link falls back to a "Set up Clarity" hint).
     A Clarity *project* is just an empty container in Clarity's own UI — setting
     this id installs NO tracking tag on the customer site, so it carries no
     privacy obligation (the tag + consent layer is a separate later phase). */
  clarityProjectId?: string;

  /* Platform-specific adapter blocks — only one is populated per site. */
  shopify?: ShopifyConnection;
  custom?: CustomConnection;
  dmdxFeed?: DmdxFeedConnection;
  external?: ExternalConnection;

  /* Runtime sync state (universal). */
  syncStatus: SyncStatus;
  lastSyncAt?: string;         // ISO

  /* Display. */
  logo?: string;
  engraving?: string;
  favicon?: string;            // optional icon URL, not used in Phase A
};

/* Shared scope list for Shopify sites — realistic Admin API scope names. */
const SHOPIFY_FULL_SCOPES = [
  "read_products",
  "write_products",
  "read_orders",
  "write_orders",
  "read_inventory",
  "write_inventory",
  "read_customers",
  "read_analytics",
];

export const STOREFRONTS: StorefrontSite[] = [
  {
    code: "OJ",
    name: "OnlyJewels",
    url: "onlyjewels.com",
    brand: "OnlyJewels BV",
    status: "Live",
    platform: "custom",
    entity: "oj",
    navId: "oj-site-onlyjewels",
    gaPropertyId: "408025727",
    engraving: "OnlyJewels ©",
    custom: {
      apiBase: "https://api.onlyjewels.com/v2",
      authMethod: "bearer",
      lastHandshake: "2026-04-14T08:14:00Z",
      stack: "Next.js 15 · Postgres · Vercel",
    },
    syncStatus: "connected",
    lastSyncAt: "2026-04-14T08:14:00Z",
  },
  {
    code: "AJ",
    name: "Ajediam",
    url: "ajediam.com",
    brand: "Ajediam",
    status: "Live",
    platform: "custom",
    entity: "oj",
    navId: "oj-site-ajediam",
    gaPropertyId: "255885827",
    engraving: "Ajediam",
    custom: {
      apiBase: "https://api.ajediam.com/v1",
      authMethod: "bearer",
      lastHandshake: "2026-04-14T08:11:00Z",
      stack: "Next.js 14 · Supabase · Vercel",
    },
    syncStatus: "connected",
    lastSyncAt: "2026-04-14T08:11:00Z",
  },
  {
    code: "AA",
    name: "Antwerp Ateliers",
    url: "antwerpateliers.com",
    brand: "Antwerp Ateliers",
    status: "Planned",
    platform: "custom",
    entity: "oj",
    navId: "oj-site-antwerpateliers",
    gaPropertyId: "542622476",
    custom: {
      apiBase: "https://api.antwerpateliers.com/v1",
      authMethod: "bearer",
      lastHandshake: "2026-03-28T16:00:00Z",
      stack: "Next.js 15 · Postgres (planned)",
    },
    syncStatus: "disconnected",
  },
  {
    code: "HD",
    name: "Hartenstein",
    url: "hartenstein-diamonds.com",
    brand: "Hartenstein",
    status: "Live",
    platform: "shopify",
    entity: "oj",
    navId: "oj-site-hartenstein",
    engraving: "H.D",
    shopify: {
      shopDomain: "hartenstein-diamonds.myshopify.com",
      apiVersion: "2025-01",
      scopes: SHOPIFY_FULL_SCOPES,
      webhookEndpoint: "https://api.sprks.net/webhooks/shopify/hartenstein",
      accessTokenMasked: "shpat_••••••••••••••••4f2a",
      rateLimit: { current: 32, max: 40 },
    },
    syncStatus: "connected",
    lastSyncAt: "2026-04-14T08:18:00Z",
  },
  {
    code: "GD",
    name: "GD Paris",
    url: "gdparis.com",
    brand: "GD Paris",
    status: "Live",
    platform: "custom",
    entity: "gd",
    navId: "gd-site-gdparis",
    gaPropertyId: "399926429",
    engraving: "GD Paris",
    custom: {
      apiBase: "https://api.gdparis.com/v1",
      authMethod: "bearer",
      lastHandshake: "2026-04-14T08:05:00Z",
      stack: "Next.js 14 · Postgres · Vercel",
    },
    syncStatus: "connected",
    lastSyncAt: "2026-04-14T08:05:00Z",
  },
  {
    code: "RG",
    name: "RealGems",
    url: "realgems.com",
    brand: "OnlyJewels BV",
    status: "Planned",
    platform: "custom",
    entity: "oj",
    navId: "oj-site-realgems",
    gaPropertyId: "542650831",
    custom: {
      apiBase: "https://api.realgems.com/v1",
      authMethod: "oauth",
      lastHandshake: "2026-02-14T10:00:00Z",
      stack: "Next.js 15 · Postgres (planned)",
    },
    syncStatus: "disconnected",
  },
  {
    code: "AD",
    name: "Antwerp Diamonds (DMDX)",
    url: "antwerp-diamonds.com",
    brand: "BiggerRocks BV",
    status: "Planned",
    platform: "dmdx-feed",
    entity: "oj",
    navId: "oj-site-antwerpdiamonds",
    dmdxFeed: {
      feedUrl: "https://feeds.dmdx.io/bigger-rocks.json",
      pushSchedule: "hourly",
      lastPush: "2026-04-14T08:00:00Z",
      lastPushSize: 234_112,
      modelsInFeed: 47,
    },
    syncStatus: "syncing",
    lastSyncAt: "2026-04-14T08:00:00Z",
  },
  {
    code: "VH",
    name: "Vhey",
    url: "vheny.com",
    brand: "OnlyJewels BV",
    status: "Planned",
    platform: "custom",
    entity: "oj",
    navId: "oj-site-vhey",
    gaPropertyId: "542620667",
    custom: {
      apiBase: "https://api.vheny.com/v1",
      authMethod: "oauth",
      lastHandshake: "2026-02-14T10:00:00Z",
      stack: "Next.js 15 · Postgres (planned)",
    },
    syncStatus: "disconnected",
  },
];

/** Look up a storefront by its nav leaf id ("oj-site-onlyjewels"). */
export function getStorefrontByNavId(navId: string): StorefrontSite | undefined {
  return STOREFRONTS.find((s) => s.navId === navId);
}

/** Live sites for an entity — used by quick-action routing and nav seeding. */
export function liveSitesForEntity(entity: "oj" | "gd"): StorefrontSite[] {
  return STOREFRONTS.filter((s) => s.entity === entity && s.status === "Live");
}

/** All sites for an entity, in display order. */
export function sitesForEntity(entity: "oj" | "gd"): StorefrontSite[] {
  return STOREFRONTS.filter((s) => s.entity === entity);
}

/* ─── Mock data ─── */

export const collectionModels: CollectionModel[] = [
  {
    id: "MDL-001",
    name: "Tiffany Solitaire",
    category: "Ring",
    subcategory: "Solitaire",
    designer: "Dima",
    metal: "18W",
    weight: "3.8g",
    stones: "1.00ct Round center",
    dimensions: "∅6.5mm head, 1.8mm band, 4-prong",
    size: "52",
    baseCost: 380,
    suggestedRetail: 680,
    margin: 79,
    status: "active",
    dmdx: "Active",
    dmdxModelId: "DMDX-MDL-4821",
    mountingId: "MT-001",
    mountingStock: 8,
    timesProduced: 47,
    activeWOs: 2,
    avgProductionDays: 12,
    media: [
      { type: "render", label: "Front view", url: "/renders/mdl001-front.jpg" },
      { type: "render", label: "Side view", url: "/renders/mdl001-side.jpg" },
      { type: "render", label: "Top view", url: "/renders/mdl001-top.jpg" },
      { type: "360", label: "360° turntable", url: "/renders/mdl001-360.mp4", size: "12 MB" },
      { type: "cad", label: "3DM file", url: "/cad/mdl001.3dm", size: "4.2 MB" },
      { type: "cad", label: "STL file", url: "/cad/mdl001.stl", size: "8.1 MB" },
      { type: "lifestyle", label: "On hand", url: "/renders/mdl001-lifestyle.jpg" },
    ],
    heroRender: "/renders/mdl001-front.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["18W", "18Y", "18R", "PT"], default: "18W" },
      { field: "centerStone", label: "Center Stone", type: "select", values: ["0.50ct", "0.70ct", "1.00ct", "1.20ct", "1.50ct", "2.00ct"], priceImpact: 2200, default: "1.00ct" },
      { field: "size", label: "Ring Size", type: "range", min: 48, max: 62, step: 0.5, default: "52" },
      { field: "engraving", label: "Inside Engraving", type: "text", priceImpact: 15 },
    ],
    bom: [
      { category: "metal", description: "18K White Gold", qty: "3.8g", unitCost: 42, total: 160 },
      { category: "finding", description: "Tiffany 6-prong head MT-001", qty: "1×", unitCost: 120, total: 120 },
      { category: "labor", description: "Assembly + setting + finish", qty: "6h", unitCost: 25, total: 150 },
      { category: "service", description: "Rhodium plating", qty: "1×", unitCost: 12, total: 12 },
      { category: "service", description: "Photography", qty: "1×", unitCost: 25, total: 25 },
    ],
    sharedWithAll: true,
    brandEngravings: { OJ: "OnlyJewels ©", AJ: "Ajediam", GD: "GD Paris", HD: "H.D" },
    createdAt: "2025-09-15",
    updatedAt: "2026-03-20",
    approvedAt: "2025-09-22",
    tags: ["solitaire", "engagement", "classic", "best-seller"],
  },
  {
    id: "MDL-002",
    name: "Micro-Pavé Halo",
    category: "Ring",
    subcategory: "Halo",
    designer: "Dima",
    metal: "18W",
    weight: "4.6g",
    stones: "1.00ct Oval center + 38 melee (0.42ctw)",
    dimensions: "12×10mm halo, 2.0mm band, micro-pavé",
    size: "52",
    baseCost: 620,
    suggestedRetail: 1100,
    margin: 77,
    status: "active",
    dmdx: "Active",
    dmdxModelId: "DMDX-MDL-4822",
    mountingId: "MT-003",
    mountingStock: 3,
    timesProduced: 31,
    activeWOs: 1,
    avgProductionDays: 16,
    media: [
      { type: "render", label: "Front view", url: "/renders/mdl002-front.jpg" },
      { type: "render", label: "Detail view", url: "/renders/mdl002-detail.jpg" },
      { type: "360", label: "360° turntable", url: "/renders/mdl002-360.mp4", size: "14 MB" },
      { type: "cad", label: "3DM file", url: "/cad/mdl002.3dm", size: "6.1 MB" },
      { type: "photo", label: "Finished piece", url: "/photos/mdl002-real.jpg" },
    ],
    heroRender: "/renders/mdl002-front.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["18W", "18Y", "18R", "PT"], default: "18W" },
      { field: "centerStone", label: "Center Stone", type: "select", values: ["0.70ct Oval", "1.00ct Oval", "1.50ct Oval", "1.00ct Cushion", "1.50ct Cushion"], priceImpact: 2800, default: "1.00ct Oval" },
      { field: "size", label: "Ring Size", type: "range", min: 48, max: 62, step: 0.5, default: "52" },
      { field: "haloDiamonds", label: "Halo Grade", type: "select", values: ["FG VS (standard)", "DEF VVS (premium)"], priceImpact: 180, default: "FG VS (standard)" },
      { field: "engraving", label: "Inside Engraving", type: "text", priceImpact: 15 },
    ],
    bom: [
      { category: "metal", description: "18K White Gold", qty: "4.6g", unitCost: 42, total: 193 },
      { category: "finding", description: "Micro-pavé halo head MT-003", qty: "1×", unitCost: 340, total: 340 },
      { category: "stone", description: "Melee FG VS 0.42ctw", qty: "38×", unitCost: 28, total: 28 },
      { category: "labor", description: "Assembly + pavé set + finish", qty: "10h", unitCost: 25, total: 250 },
      { category: "service", description: "Rhodium plating", qty: "1×", unitCost: 12, total: 12 },
    ],
    sharedWithAll: true,
    brandEngravings: { OJ: "OnlyJewels ©", AJ: "Ajediam", GD: "GD Paris" },
    createdAt: "2025-10-03",
    updatedAt: "2026-03-18",
    approvedAt: "2025-10-10",
    tags: ["halo", "engagement", "pavé", "oval"],
  },
  {
    id: "MDL-003",
    name: "Pear Drop Pendant",
    category: "Pendant",
    subcategory: "Solitaire",
    designer: "Dima",
    metal: "18W",
    weight: "2.1g",
    stones: "0.50ct Pear center",
    dimensions: "12×8mm frame, 18\" chain included",
    baseCost: 280,
    suggestedRetail: 520,
    margin: 86,
    status: "active",
    dmdx: "Active",
    dmdxModelId: "DMDX-MDL-4830",
    timesProduced: 22,
    activeWOs: 0,
    avgProductionDays: 8,
    media: [
      { type: "render", label: "Front view", url: "/renders/mdl003-front.jpg" },
      { type: "render", label: "Detail", url: "/renders/mdl003-detail.jpg" },
      { type: "360", label: "360° turntable", url: "/renders/mdl003-360.mp4", size: "9 MB" },
      { type: "cad", label: "3DM file", url: "/cad/mdl003.3dm", size: "3.1 MB" },
    ],
    heroRender: "/renders/mdl003-front.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["18W", "18Y", "18R"], default: "18W" },
      { field: "centerStone", label: "Center Stone", type: "select", values: ["0.30ct Pear", "0.50ct Pear", "0.70ct Pear", "1.00ct Pear"], priceImpact: 1600, default: "0.50ct Pear" },
      { field: "chainLength", label: "Chain", type: "select", values: ["16\"", "18\"", "20\"", "22\""], default: "18\"" },
      { field: "engraving", label: "Back Engraving", type: "text", priceImpact: 15 },
    ],
    bom: [
      { category: "metal", description: "18K White Gold + chain", qty: "2.1g + 2.4g", unitCost: 42, total: 189 },
      { category: "labor", description: "Setting + assembly + finish", qty: "4h", unitCost: 25, total: 100 },
      { category: "service", description: "Rhodium plating", qty: "1×", unitCost: 12, total: 12 },
    ],
    sharedWithAll: true,
    brandEngravings: { OJ: "OnlyJewels ©", AJ: "Ajediam", GD: "GD Paris" },
    createdAt: "2025-11-12",
    updatedAt: "2026-02-28",
    approvedAt: "2025-11-18",
    tags: ["pendant", "pear", "solitaire", "everyday"],
  },
  {
    id: "MDL-004",
    name: "Ajediam Signature Eternity",
    category: "Ring",
    subcategory: "Eternity",
    designer: "External (Vanessa M.)",
    metal: "PT",
    weight: "5.8g",
    stones: "23×0.10ct DEF VVS (2.30ctw)",
    dimensions: "3.0mm band, channel set, comfort fit",
    size: "52",
    baseCost: 890,
    suggestedRetail: 2200,
    margin: 147,
    status: "active",
    dmdx: "Active",
    dmdxModelId: "DMDX-MDL-4835",
    timesProduced: 14,
    activeWOs: 1,
    avgProductionDays: 18,
    media: [
      { type: "render", label: "Front view", url: "/renders/mdl004-front.jpg" },
      { type: "render", label: "Profile", url: "/renders/mdl004-profile.jpg" },
      { type: "360", label: "360° turntable", url: "/renders/mdl004-360.mp4", size: "11 MB" },
      { type: "cad", label: "3DM file", url: "/cad/mdl004.3dm", size: "5.4 MB" },
      { type: "lifestyle", label: "Styled shoot", url: "/photos/mdl004-lifestyle.jpg" },
      { type: "video", label: "Product video", url: "/videos/mdl004-promo.mp4", size: "28 MB" },
    ],
    heroRender: "/renders/mdl004-front.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["PT", "18W"], default: "PT" },
      { field: "stoneGrade", label: "Stone Grade", type: "select", values: ["FG VS (standard)", "DEF VVS (premium)", "DEF IF (flawless)"], priceImpact: 420, default: "DEF VVS (premium)" },
      { field: "size", label: "Ring Size", type: "range", min: 48, max: 58, step: 0.5, default: "52" },
      { field: "width", label: "Band Width", type: "select", values: ["2.5mm", "3.0mm", "3.5mm"], default: "3.0mm" },
    ],
    bom: [
      { category: "metal", description: "Platinum 950", qty: "5.8g", unitCost: 52, total: 302 },
      { category: "stone", description: "23× DEF VVS 0.10ct melee", qty: "2.30ctw", unitCost: 180, total: 414 },
      { category: "labor", description: "Channel set + finish", qty: "8h", unitCost: 25, total: 200 },
      { category: "service", description: "Hallmark", qty: "1×", unitCost: 15, total: 15 },
    ],
    sharedWithAll: false,
    exclusiveTo: ["AJ"],
    signatureOf: "AJ",
    brandEngravings: { AJ: "Ajediam ®" },
    createdAt: "2025-08-20",
    updatedAt: "2026-04-01",
    approvedAt: "2025-08-28",
    tags: ["eternity", "signature", "ajediam", "platinum", "channel"],
  },
  {
    id: "MDL-005",
    name: "GD Paris Rivière",
    category: "Necklace",
    subcategory: "Rivière",
    designer: "External (Maison Gallet)",
    metal: "18W",
    weight: "18.4g",
    stones: "37×0.15ct FG VS (5.55ctw) graduated",
    dimensions: "42cm length, graduated 3.0→4.5mm",
    baseCost: 2400,
    suggestedRetail: 5800,
    margin: 142,
    status: "active",
    dmdx: "Active",
    dmdxModelId: "DMDX-MDL-4840",
    timesProduced: 4,
    activeWOs: 0,
    avgProductionDays: 28,
    media: [
      { type: "render", label: "Full length", url: "/renders/mdl005-full.jpg" },
      { type: "render", label: "Clasp detail", url: "/renders/mdl005-clasp.jpg" },
      { type: "360", label: "360° turntable", url: "/renders/mdl005-360.mp4", size: "18 MB" },
      { type: "cad", label: "3DM file", url: "/cad/mdl005.3dm", size: "9.2 MB" },
      { type: "photo", label: "On model", url: "/photos/mdl005-model.jpg" },
    ],
    heroRender: "/renders/mdl005-full.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["18W", "18Y", "PT"], default: "18W" },
      { field: "length", label: "Length", type: "select", values: ["40cm", "42cm", "45cm"], default: "42cm" },
      { field: "stoneGrade", label: "Stone Grade", type: "select", values: ["FG VS (standard)", "DEF VVS (premium)"], priceImpact: 650, default: "FG VS (standard)" },
    ],
    bom: [
      { category: "metal", description: "18K White Gold", qty: "18.4g", unitCost: 42, total: 773 },
      { category: "stone", description: "37× FG VS graduated", qty: "5.55ctw", unitCost: 160, total: 888 },
      { category: "labor", description: "Assembly + set + finish", qty: "22h", unitCost: 25, total: 550 },
      { category: "service", description: "Photography", qty: "1×", unitCost: 25, total: 25 },
      { category: "service", description: "Hallmark", qty: "1×", unitCost: 15, total: 15 },
    ],
    sharedWithAll: false,
    exclusiveTo: ["GD"],
    signatureOf: "GD",
    brandEngravings: { GD: "GD Paris" },
    createdAt: "2025-12-10",
    updatedAt: "2026-03-15",
    approvedAt: "2025-12-18",
    tags: ["necklace", "rivière", "signature", "gdparis", "graduated"],
  },
  {
    id: "MDL-006",
    name: "Classic Studs",
    category: "Earrings",
    subcategory: "Studs",
    designer: "Dima",
    metal: "18W",
    weight: "1.6g",
    stones: "2×0.50ct Round (1.00ctw)",
    dimensions: "∅5.2mm each, push-back",
    baseCost: 220,
    suggestedRetail: 420,
    margin: 91,
    status: "active",
    dmdx: "Active",
    dmdxModelId: "DMDX-MDL-4845",
    timesProduced: 58,
    activeWOs: 0,
    avgProductionDays: 5,
    media: [
      { type: "render", label: "Pair view", url: "/renders/mdl006-pair.jpg" },
      { type: "render", label: "Back detail", url: "/renders/mdl006-back.jpg" },
      { type: "cad", label: "3DM file", url: "/cad/mdl006.3dm", size: "2.0 MB" },
    ],
    heroRender: "/renders/mdl006-pair.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["18W", "18Y", "PT"], default: "18W" },
      { field: "totalWeight", label: "Total Weight", type: "select", values: ["0.50ctw", "0.70ctw", "1.00ctw", "1.50ctw", "2.00ctw"], priceImpact: 1800, default: "1.00ctw" },
      { field: "backing", label: "Backing", type: "select", values: ["Push-back", "Screw-back (+€25)", "La Pousette (+€40)"], priceImpact: 25, default: "Push-back" },
    ],
    bom: [
      { category: "metal", description: "18K White Gold", qty: "1.6g", unitCost: 42, total: 67 },
      { category: "finding", description: "Push-back posts pair", qty: "1×", unitCost: 18, total: 18 },
      { category: "labor", description: "Setting + finish", qty: "3h", unitCost: 25, total: 75 },
      { category: "service", description: "Rhodium plating", qty: "1×", unitCost: 12, total: 12 },
    ],
    sharedWithAll: true,
    brandEngravings: { OJ: "OJ", AJ: "AJ", GD: "GD" },
    createdAt: "2025-07-01",
    updatedAt: "2026-04-05",
    approvedAt: "2025-07-05",
    tags: ["studs", "earrings", "classic", "everyday", "best-seller"],
  },
  {
    id: "MDL-007",
    name: "Bezel Tennis Bracelet",
    category: "Bracelet",
    subcategory: "Tennis",
    designer: "Dima",
    metal: "18W",
    weight: "12.5g",
    stones: "42×0.10ct FG VS (4.20ctw)",
    dimensions: "18cm, bezel set, box clasp + safety",
    size: "18cm",
    baseCost: 1400,
    suggestedRetail: 3200,
    margin: 129,
    status: "active",
    dmdx: "Active",
    dmdxModelId: "DMDX-MDL-4850",
    timesProduced: 11,
    activeWOs: 1,
    avgProductionDays: 20,
    media: [
      { type: "render", label: "Full length", url: "/renders/mdl007-full.jpg" },
      { type: "render", label: "Clasp detail", url: "/renders/mdl007-clasp.jpg" },
      { type: "360", label: "360° turntable", url: "/renders/mdl007-360.mp4", size: "15 MB" },
      { type: "cad", label: "3DM file", url: "/cad/mdl007.3dm", size: "7.8 MB" },
    ],
    heroRender: "/renders/mdl007-full.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["18W", "18Y", "18R", "PT"], default: "18W" },
      { field: "length", label: "Length", type: "select", values: ["16cm", "17cm", "18cm", "19cm", "20cm"], default: "18cm" },
      { field: "totalWeight", label: "Total Carat", type: "select", values: ["3.00ctw", "4.20ctw", "5.00ctw", "7.00ctw"], priceImpact: 1200, default: "4.20ctw" },
      { field: "settingStyle", label: "Setting", type: "select", values: ["Bezel", "Prong (+€200)", "Channel (+€150)"], priceImpact: 150, default: "Bezel" },
    ],
    bom: [
      { category: "metal", description: "18K White Gold", qty: "12.5g", unitCost: 42, total: 525 },
      { category: "stone", description: "42× FG VS 0.10ct melee", qty: "4.20ctw", unitCost: 140, total: 588 },
      { category: "finding", description: "Box clasp + safety chain", qty: "1×", unitCost: 45, total: 45 },
      { category: "labor", description: "Bezel set 42pcs + finish", qty: "14h", unitCost: 25, total: 350 },
      { category: "service", description: "Rhodium plating", qty: "1×", unitCost: 12, total: 12 },
    ],
    sharedWithAll: true,
    brandEngravings: { OJ: "OnlyJewels ©", AJ: "Ajediam", GD: "GD Paris" },
    createdAt: "2025-10-20",
    updatedAt: "2026-03-28",
    approvedAt: "2025-10-28",
    tags: ["tennis", "bracelet", "bezel", "everyday"],
  },
  {
    id: "MDL-008",
    name: "Cathedral Solitaire",
    category: "Ring",
    subcategory: "Solitaire",
    designer: "Dima",
    metal: "PT",
    weight: "5.2g",
    stones: "1.50ct Round center",
    dimensions: "Cathedral arch, 2.2mm band, 6-prong",
    size: "52",
    baseCost: 520,
    suggestedRetail: 980,
    margin: 88,
    status: "review",
    dmdx: "Not Listed",
    timesProduced: 0,
    activeWOs: 0,
    avgProductionDays: 0,
    media: [
      { type: "render", label: "Front view", url: "/renders/mdl008-front.jpg" },
      { type: "render", label: "Side cathedral", url: "/renders/mdl008-side.jpg" },
      { type: "cad", label: "3DM file", url: "/cad/mdl008.3dm", size: "4.8 MB" },
    ],
    heroRender: "/renders/mdl008-front.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["PT", "18W"], default: "PT" },
      { field: "centerStone", label: "Center Stone", type: "select", values: ["1.00ct Round", "1.50ct Round", "2.00ct Round"], priceImpact: 3200, default: "1.50ct Round" },
      { field: "size", label: "Ring Size", type: "range", min: 48, max: 62, step: 0.5, default: "52" },
    ],
    bom: [
      { category: "metal", description: "Platinum 950", qty: "5.2g", unitCost: 52, total: 270 },
      { category: "labor", description: "Cathedral construction + set + finish", qty: "8h", unitCost: 25, total: 200 },
      { category: "service", description: "Hallmark", qty: "1×", unitCost: 15, total: 15 },
    ],
    sharedWithAll: true,
    createdAt: "2026-03-28",
    updatedAt: "2026-04-10",
    tags: ["solitaire", "cathedral", "platinum", "new"],
  },
  {
    id: "MDL-009",
    name: "Twisted Pavé Band",
    category: "Ring",
    subcategory: "Band",
    designer: "Charlotte",
    metal: "18R",
    weight: "3.2g",
    stones: "18×0.02ct melee (0.36ctw)",
    dimensions: "2.5mm twisted band, micro-pavé half-set",
    size: "52",
    baseCost: 310,
    suggestedRetail: 580,
    margin: 87,
    status: "draft",
    dmdx: "Not Listed",
    timesProduced: 0,
    activeWOs: 0,
    avgProductionDays: 0,
    media: [
      { type: "render", label: "Front view", url: "/renders/mdl009-front.jpg" },
      { type: "cad", label: "3DM file", url: "/cad/mdl009.3dm", size: "3.5 MB" },
    ],
    heroRender: "/renders/mdl009-front.jpg",
    configOptions: [
      { field: "metal", label: "Metal", type: "select", values: ["18R", "18Y", "18W"], default: "18R" },
      { field: "size", label: "Ring Size", type: "range", min: 48, max: 58, step: 0.5, default: "52" },
      { field: "paveCoverage", label: "Pavé", type: "select", values: ["Half-set", "Full-set (+€120)"], priceImpact: 120, default: "Half-set" },
    ],
    bom: [
      { category: "metal", description: "18K Rose Gold", qty: "3.2g", unitCost: 42, total: 134 },
      { category: "stone", description: "18× melee", qty: "0.36ctw", unitCost: 120, total: 43 },
      { category: "labor", description: "Twist form + pavé + finish", qty: "5h", unitCost: 25, total: 125 },
    ],
    sharedWithAll: true,
    createdAt: "2026-04-05",
    updatedAt: "2026-04-10",
    tags: ["band", "twist", "pavé", "rose-gold", "draft"],
  },
];

/* ─── Collections (marketing groupings) ─── */

export const collections: Collection[] = [
  {
    id: "COL-001",
    name: "Essentials",
    slug: "essentials",
    description: "Permanent collection — core designs available year-round across all storefronts. The foundation pieces every jewelry brand needs.",
    season: "Permanent",
    status: "published",
    modelIds: ["MDL-001", "MDL-002", "MDL-003", "MDL-006", "MDL-007"],
    createdBy: "Charlotte",
    createdAt: "2025-07-01",
  },
  {
    id: "COL-002",
    name: "Spring 2026 Engagement",
    slug: "spring-2026-engagement",
    description: "Curated engagement ring selection for the spring proposal season. Features cathedral and halo designs with oval and round center stones.",
    season: "Spring 2026",
    launchDate: "2026-03-01",
    status: "published",
    modelIds: ["MDL-001", "MDL-002", "MDL-008"],
    createdBy: "Charlotte",
    createdAt: "2026-01-15",
  },
  {
    id: "COL-003",
    name: "Ajediam Signatures",
    slug: "ajediam-signatures",
    description: "Exclusive designs for the Ajediam brand. Platinum-focused, premium stone grades, distinctive Belgian aesthetic.",
    season: "Permanent",
    status: "published",
    modelIds: ["MDL-004"],
    createdBy: "Ben",
    createdAt: "2025-08-20",
  },
  {
    id: "COL-004",
    name: "GD Paris Haute Joaillerie",
    slug: "gdparis-haute",
    description: "Signature pieces for the Paris boutique. Rivière, statement necklaces, and high-end pieces for the Place Vendôme clientele.",
    season: "Permanent",
    status: "published",
    modelIds: ["MDL-005"],
    createdBy: "Ben",
    createdAt: "2025-12-10",
  },
  {
    id: "COL-005",
    name: "Summer 2026 Everyday",
    slug: "summer-2026-everyday",
    description: "Lightweight everyday pieces for summer — rose gold, minimal designs, stackable rings and delicate pendants.",
    season: "Summer 2026",
    launchDate: "2026-06-01",
    status: "draft",
    modelIds: ["MDL-009", "MDL-006", "MDL-003"],
    createdBy: "Charlotte",
    createdAt: "2026-04-01",
  },
];

/* ─── Storefront listings (per-model per-site pricing & status) ─── */

export const storefrontListings: StorefrontListing[] = [
  /* MDL-001 Tiffany Solitaire — shared across all live sites */
  { modelId: "MDL-001", storefront: "onlyjewels.com", storefrontCode: "OJ", price: 680, published: true, featured: true, badge: "Best Seller", dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-001", storefront: "ajediam.com", storefrontCode: "AJ", price: 780, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-001", storefront: "gdparis.com", storefrontCode: "GD", price: 850, published: true, featured: false, badge: "Classique", dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-001", storefront: "hartenstein-diamonds.com", storefrontCode: "HD", price: 580, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-11 22:30" },

  /* MDL-002 Micro-Pavé Halo — shared across all live sites */
  { modelId: "MDL-002", storefront: "onlyjewels.com", storefrontCode: "OJ", price: 1100, published: true, featured: true, badge: "New", dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-002", storefront: "ajediam.com", storefrontCode: "AJ", price: 1250, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-002", storefront: "gdparis.com", storefrontCode: "GD", price: 1400, published: true, featured: true, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },

  /* MDL-003 Pear Pendant — shared */
  { modelId: "MDL-003", storefront: "onlyjewels.com", storefrontCode: "OJ", price: 520, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-003", storefront: "ajediam.com", storefrontCode: "AJ", price: 620, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-003", storefront: "gdparis.com", storefrontCode: "GD", price: 680, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },

  /* MDL-004 Ajediam Signature Eternity — exclusive to AJ */
  { modelId: "MDL-004", storefront: "ajediam.com", storefrontCode: "AJ", price: 2200, published: true, featured: true, badge: "Signature", dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },

  /* MDL-005 GD Paris Rivière — exclusive to GD */
  { modelId: "MDL-005", storefront: "gdparis.com", storefrontCode: "GD", price: 5800, published: true, featured: true, badge: "Haute Joaillerie", dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },

  /* MDL-002 Micro-Pavé Halo — also listed on HD (Shopify) so drift row applies */
  { modelId: "MDL-002", storefront: "hartenstein-diamonds.com", storefrontCode: "HD", price: 980, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-11 22:30" },

  /* MDL-003 Pear Pendant — also listed on HD */
  { modelId: "MDL-003", storefront: "hartenstein-diamonds.com", storefrontCode: "HD", price: 420, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-11 22:30" },

  /* MDL-007 Tennis Bracelet — also listed on HD */
  { modelId: "MDL-007", storefront: "hartenstein-diamonds.com", storefrontCode: "HD", price: 2800, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-11 22:30" },

  /* MDL-006 Classic Studs — shared */
  { modelId: "MDL-006", storefront: "onlyjewels.com", storefrontCode: "OJ", price: 420, published: true, featured: false, badge: "Best Seller", dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-006", storefront: "ajediam.com", storefrontCode: "AJ", price: 480, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-006", storefront: "gdparis.com", storefrontCode: "GD", price: 520, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-006", storefront: "hartenstein-diamonds.com", storefrontCode: "HD", price: 360, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-11 22:30" },

  /* MDL-007 Tennis Bracelet — shared */
  { modelId: "MDL-007", storefront: "onlyjewels.com", storefrontCode: "OJ", price: 3200, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-007", storefront: "ajediam.com", storefrontCode: "AJ", price: 3600, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
  { modelId: "MDL-007", storefront: "gdparis.com", storefrontCode: "GD", price: 3800, published: true, featured: false, dmdxStatus: "Active", lastSyncAt: "2026-04-12 09:14" },
];

/* ─── Configured orders (client customization requests) ─── */

export const configuredOrders: ConfiguredOrder[] = [
  {
    id: "CFG-001",
    modelId: "MDL-001",
    modelName: "Tiffany Solitaire",
    contactName: "Maria K.",
    contactFlag: "🇧🇪",
    customizations: { metal: "18R", centerStone: "1.20ct Oval", size: "52.75", engraving: "M + L · 22.06.26" },
    basePrice: 680,
    customPrice: 920,
    status: "in_production",
    woId: "WO26-138",
    source: "showroom",
    createdAt: "2026-03-25",
  },
  {
    id: "CFG-002",
    modelId: "MDL-002",
    modelName: "Micro-Pavé Halo",
    contactName: "Tatiana Volkov",
    contactCompany: "Volkov Diamonds",
    contactFlag: "🇮🇱",
    customizations: { metal: "PT", centerStone: "1.50ct Cushion", haloDiamonds: "DEF VVS (premium)" },
    basePrice: 1100,
    customPrice: 4280,
    status: "quoted",
    source: "onlyjewels.com",
    createdAt: "2026-04-08",
  },
  {
    id: "CFG-003",
    modelId: "MDL-004",
    modelName: "Ajediam Signature Eternity",
    contactName: "Sophie Laurent",
    contactFlag: "🇫🇷",
    customizations: { stoneGrade: "DEF IF (flawless)", size: "50" },
    basePrice: 2200,
    customPrice: 3040,
    status: "confirmed",
    source: "ajediam.com",
    createdAt: "2026-04-02",
  },
  {
    id: "CFG-004",
    modelId: "MDL-006",
    modelName: "Classic Studs",
    contactName: "Oleg Petrov",
    contactFlag: "🇧🇪",
    customizations: { totalWeight: "1.50ctw", backing: "Screw-back (+€25)" },
    basePrice: 420,
    customPrice: 1345,
    status: "completed",
    woId: "WO26-128",
    source: "whatsapp",
    createdAt: "2026-02-14",
  },
  {
    id: "CFG-005",
    modelId: "MDL-007",
    modelName: "Bezel Tennis Bracelet",
    contactName: "Laurent (GD)",
    contactCompany: "GDParis",
    contactFlag: "🇫🇷",
    customizations: { metal: "18Y", length: "17cm", settingStyle: "Prong (+€200)" },
    basePrice: 3200,
    customPrice: 3550,
    status: "in_production",
    woId: "WO26-140",
    source: "gdparis.com",
    createdAt: "2026-03-18",
  },
  /* ─── Additional orders seeded per-site for the Site Dashboard feed ─── */
  /* onlyjewels.com — 4 more */
  {
    id: "CFG-006",
    modelId: "MDL-001",
    modelName: "Tiffany Solitaire",
    contactName: "James Cartwright",
    contactFlag: "🇬🇧",
    customizations: { metal: "18W", centerStone: "0,90ct Round F VS1", size: "54", engraving: "J + A 2026" },
    basePrice: 680,
    customPrice: 1240,
    status: "in_production",
    woId: "WO26-144",
    source: "onlyjewels.com",
    createdAt: "2026-04-12",
  },
  {
    id: "CFG-007",
    modelId: "MDL-003",
    modelName: "Pear Pendant",
    contactName: "Mei Wong",
    contactFlag: "🇸🇬",
    customizations: { metal: "18Y", chainLength: "45cm" },
    basePrice: 520,
    customPrice: 580,
    status: "completed",
    woId: "WO26-131",
    source: "onlyjewels.com",
    createdAt: "2026-04-09",
  },
  {
    id: "CFG-008",
    modelId: "MDL-006",
    modelName: "Classic Studs",
    contactName: "Priya Shah",
    contactFlag: "🇮🇳",
    customizations: { totalWeight: "0,80ctw", backing: "Push-back" },
    basePrice: 420,
    customPrice: 620,
    status: "confirmed",
    source: "onlyjewels.com",
    createdAt: "2026-04-13",
  },
  {
    id: "CFG-009",
    modelId: "MDL-007",
    modelName: "Bezel Tennis Bracelet",
    contactName: "Helena Bergström",
    contactFlag: "🇸🇪",
    customizations: { metal: "18W", length: "18cm" },
    basePrice: 3200,
    customPrice: 3400,
    status: "quoted",
    source: "onlyjewels.com",
    createdAt: "2026-04-13",
  },
  /* ajediam.com — 3 more */
  {
    id: "CFG-010",
    modelId: "MDL-001",
    modelName: "Tiffany Solitaire",
    contactName: "David Goldberg",
    contactCompany: "Goldberg Jewelers",
    contactFlag: "🇺🇸",
    customizations: { metal: "PT", centerStone: "1,01ct Round D IF" },
    basePrice: 780,
    customPrice: 6200,
    status: "confirmed",
    source: "ajediam.com",
    createdAt: "2026-04-11",
  },
  {
    id: "CFG-011",
    modelId: "MDL-004",
    modelName: "Ajediam Signature Eternity",
    contactName: "Anna Rozenbaum",
    contactFlag: "🇧🇪",
    customizations: { stoneGrade: "GH VS", size: "52" },
    basePrice: 2200,
    customPrice: 2450,
    status: "in_production",
    woId: "WO26-141",
    source: "ajediam.com",
    createdAt: "2026-04-07",
  },
  {
    id: "CFG-012",
    modelId: "MDL-006",
    modelName: "Classic Studs",
    contactName: "Thomas Beaumont",
    contactFlag: "🇫🇷",
    customizations: { totalWeight: "1,00ctw" },
    basePrice: 480,
    customPrice: 780,
    status: "completed",
    woId: "WO26-130",
    source: "ajediam.com",
    createdAt: "2026-04-03",
  },
  /* gdparis.com — 3 more */
  {
    id: "CFG-013",
    modelId: "MDL-005",
    modelName: "GD Paris Rivière",
    contactName: "Mme Marchand",
    contactFlag: "🇫🇷",
    customizations: { stones: "DEF VVS", length: "42cm" },
    basePrice: 5800,
    customPrice: 8400,
    status: "confirmed",
    source: "gdparis.com",
    createdAt: "2026-04-10",
  },
  {
    id: "CFG-014",
    modelId: "MDL-001",
    modelName: "Tiffany Solitaire",
    contactName: "Isabella Moretti",
    contactFlag: "🇮🇹",
    customizations: { metal: "PT", centerStone: "1,50ct Cushion E VS1" },
    basePrice: 850,
    customPrice: 7900,
    status: "in_production",
    woId: "WO26-143",
    source: "gdparis.com",
    createdAt: "2026-04-06",
  },
  {
    id: "CFG-015",
    modelId: "MDL-003",
    modelName: "Pear Pendant",
    contactName: "Clara Dupont",
    contactFlag: "🇫🇷",
    customizations: { metal: "18R", chainLength: "40cm" },
    basePrice: 680,
    customPrice: 680,
    status: "quoted",
    source: "gdparis.com",
    createdAt: "2026-04-13",
  },
  /* hartenstein-diamonds.com (Shopify) — 5 orders flowing via webhook ingest */
  {
    id: "CFG-016",
    modelId: "MDL-001",
    modelName: "Tiffany Solitaire",
    contactName: "Selma Hartenstein",
    contactFlag: "🇩🇪",
    customizations: { metal: "18W", centerStone: "0,71ct Round lab E VS2" },
    basePrice: 580,
    customPrice: 780,
    status: "completed",
    woId: "WO26-126",
    source: "hartenstein-diamonds.com",
    createdAt: "2026-04-04",
  },
  {
    id: "CFG-017",
    modelId: "MDL-002",
    modelName: "Micro-Pavé Halo",
    contactName: "Rafael Ortiz",
    contactFlag: "🇪🇸",
    customizations: { metal: "18Y", centerStone: "1,05ct Round lab F VS1" },
    basePrice: 980,
    customPrice: 1260,
    status: "in_production",
    woId: "WO26-142",
    source: "hartenstein-diamonds.com",
    createdAt: "2026-04-09",
  },
  {
    id: "CFG-018",
    modelId: "MDL-006",
    modelName: "Classic Studs",
    contactName: "Anja Fischer",
    contactFlag: "🇩🇪",
    customizations: { totalWeight: "0,50ctw lab" },
    basePrice: 360,
    customPrice: 420,
    status: "completed",
    woId: "WO26-125",
    source: "hartenstein-diamonds.com",
    createdAt: "2026-04-02",
  },
  {
    id: "CFG-019",
    modelId: "MDL-003",
    modelName: "Pear Pendant",
    contactName: "Lukas Wagner",
    contactFlag: "🇦🇹",
    customizations: { metal: "18W", chainLength: "42cm" },
    basePrice: 420,
    customPrice: 490,
    status: "confirmed",
    source: "hartenstein-diamonds.com",
    createdAt: "2026-04-12",
  },
  {
    id: "CFG-020",
    modelId: "MDL-001",
    modelName: "Tiffany Solitaire",
    contactName: "Emma van der Berg",
    contactFlag: "🇳🇱",
    customizations: { metal: "18W", centerStone: "0,92ct Round lab D VS1", size: "51" },
    basePrice: 580,
    customPrice: 840,
    status: "quoted",
    source: "hartenstein-diamonds.com",
    createdAt: "2026-04-13",
  },
];

/* ─── Helpers ─── */

export function getModelById(id: string): CollectionModel | undefined {
  return collectionModels.find((m) => m.id === id);
}

export function getListingsForModel(modelId: string): StorefrontListing[] {
  return storefrontListings.filter((l) => l.modelId === modelId);
}

export function getOrdersForModel(modelId: string): ConfiguredOrder[] {
  return configuredOrders.filter((o) => o.modelId === modelId);
}

export function getModelsInCollection(collectionId: string): CollectionModel[] {
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return [];
  return col.modelIds.map((id) => collectionModels.find((m) => m.id === id)).filter(Boolean) as CollectionModel[];
}

export const MODEL_STATUS_PILL: Record<ModelStatus, { tone: "green" | "orange" | "blue" | "gray" | "red"; label: string }> = {
  draft: { tone: "gray", label: "Draft" },
  review: { tone: "blue", label: "Review" },
  approved: { tone: "green", label: "Approved" },
  active: { tone: "green", label: "Active" },
  archived: { tone: "gray", label: "Archived" },
};

export const ORDER_STATUS_PILL: Record<string, { tone: "green" | "orange" | "blue" | "gray" | "red"; label: string }> = {
  quoted: { tone: "blue", label: "Quoted" },
  confirmed: { tone: "orange", label: "Confirmed" },
  in_production: { tone: "orange", label: "In Production" },
  completed: { tone: "green", label: "Completed" },
  cancelled: { tone: "red", label: "Cancelled" },
};
