/* ═══ SPRKS TOKENS — color constants, entity names, stage maps ═══ */

/* Entity name lookup — the four primary nav-visible entities.
   AA (Antwerp Ateliers) and AJ (Ajediam) are real legal entities but don't
   get their own nav section — they're surfaced via data on cross-entity
   screens only. Those use AllEntityId below. */
/* "gd" is the canonical code post inquiry-deal collapse Round 5
   sweep (per Ben's 2026-04-26 lock #1). The legacy "gd" was renamed
   in-place; no alias retained. */
export type EntityId = "br" | "oj" | "gd";
export const entityNames: Record<EntityId, { n: string; s: string }> = {
  br: { n: "SampleTradingCo", s: "BR" },
  oj: { n: "SampleJewelryCo", s: "OJ" },
  gd: { n: "SampleRetailCo", s: "GD" },
};

/* Full entity set — including AA (Antwerp Ateliers), AJ (Ajediam) and
   HD (Hartenstein Diamonds). Used by entityIconBgClass so cross-entity
   rows can tint by brand. */
/* ojs / aas are storefront-website leaves of the "Brands" (sites) switcher
   group — SampleJewelryCo.com and AntwerpAteliers.com. They reuse the OJ / AA
   brands (a website is not a new brand); their own inbox scope resolves to
   oj-direct / aa via expandEntityFilter below. Kept distinct from oj/aa so the
   Brands dropdown can show them separately from the "SampleJewelryCo" all-row and
   the "Antwerp Ateliers" unit under the OJ chip. */
export type AllEntityId = "br" | "oj" | "gd" | "aa" | "aj" | "hd" | "au" | "rg" | "ad" | "vh" | "ojs" | "aas" | "ojd";

export const allEntityNames: Record<AllEntityId, { n: string; s: string }> = {
  br: { n: "SampleTradingCo",          s: "BR" },
  oj: { n: "SampleJewelryCo",           s: "OJ" },
  gd: { n: "SampleRetailCo",              s: "GD" },
  aa: { n: "Antwerp Ateliers",     s: "AA" },
  aj: { n: "Ajediam",              s: "AJ" },
  hd: { n: "Hartenstein Diamonds", s: "HD" },
  au: { n: "Auctions",             s: "AU" },
  rg: { n: "RealGems",             s: "RG" },
  ad: { n: "Antwerp Diamonds",     s: "AD" },
  vh: { n: "Vhey",                 s: "VH" },
  ojs: { n: "SampleJewelryCo.com",      s: "OJ" },
  aas: { n: "AntwerpAteliers.com", s: "AA" },
  ojd: { n: "SampleJewelryCo",          s: "OJ" },
};

/* ═══ BRANDS — the client-visible codes (v2 scheme) ═══
   Per src/docs/briefs/inbox-pipeline-v2.md §2 locked decisions 2–7.

   Six brand codes, flat. Each is what the client sees on a pill,
   invoice, or channel identity. AA / AJ / HD roll up to OJ in
   finance/legal but are displayed as independent leaves everywhere
   client-facing.

   Note: `AcctEntity` (src/data/accounting.ts) stays as the legal-entity
   type ("br" | "oj" | "gd") — that represents the three BVs/SARLs
   for bookkeeping. `Brand` is a different concept layered on top,
   driving Inbox pills, Deal brand column, storefront tagging, etc. */

export type Brand = "OJ" | "AA" | "AJ" | "HD" | "BR" | "GD" | "AU" | "RG" | "AD" | "VH";

/** Parent brand for rollup reporting. null means the brand is
    standalone (no parent). AA, AJ, HD roll up to OJ in finance
    reports but display independently in client-facing UI. */
export const BRAND_PARENT: Record<Brand, Brand | null> = {
  OJ: null,
  AA: "OJ",
  AJ: "OJ",
  HD: "OJ",
  BR: null,
  GD: null,
  AU: "OJ",
  RG: "OJ",
  AD: "OJ",
  VH: "OJ",
};

/** Inbox entity-filter expansion — the set of entity codes a top-nav filter
 *  selection covers. A parent legal entity (oj) surfaces its brand storefronts
 *  (aa/aj/hd/au/rg/ad/vh); a brand selection (aj) stays exact. Derived from
 *  BRAND_PARENT so it can't drift, and mirrors expandEntity() in inboxRepo.ts
 *  (both trace to BRAND_PARENT) so the inbox channel-health cards and the
 *  conversation list scope to identical sets. */
export function expandEntityFilter(id: AllEntityId): AllEntityId[] {
  /* Display leaves resolve to their own direct scope — SampleJewelryCo.com / SampleJewelryCo
     = oj-direct (the umbrella's own storefront traffic, distinct from the "OJ All"
     rollup), AntwerpAteliers.com = aa. They carry no children of their own. */
  const leaf = LEAF_SCOPE[id];
  if (leaf) return leaf;
  const self = id.toUpperCase() as Brand;
  const children = (Object.keys(BRAND_PARENT) as Brand[])
    .filter((b) => BRAND_PARENT[b] === self)
    .map((b) => b.toLowerCase() as AllEntityId);
  return [id, ...children];
}

/** Display leaves → the existing data-tagged scope they filter to. SampleJewelryCo.com
    (Brands) and SampleJewelryCo (OJ menu) both show oj-direct; AntwerpAteliers.com shows
    aa. Mirrored in inboxRepo.ts's expandEntity() so the FE brand chips and the DB
    query agree. Distinct from the "OJ All" row (scope "oj"), which rolls up to every
    OJ brand. */
const LEAF_SCOPE: Partial<Record<AllEntityId, AllEntityId[]>> = {
  ojs: ["oj"],
  aas: ["aa"],
  ojd: ["oj"],
};

/** Resolve a display-leaf id (ojs/aas/ojd) to the REAL conversation-entity code
 *  (oj/aa/oj) that DB queries match on; any non-leaf id passes through unchanged.
 *  Unlike expandEntityFilter this does NOT broaden a parent to its brand children —
 *  it ONLY unwraps storefront leaves. Use it before handing an entity filter to a
 *  query that keys on real entity codes (e.g. reconcile), so picking SampleJewelryCo.com
 *  doesn't query a phantom "ojs" entity and return an empty result. */
export function realEntityScope(id: AllEntityId): AllEntityId[] {
  return LEAF_SCOPE[id] ?? [id];
}

/** Per-brand canonical hex color (same palette as entityColors below —
    client-facing pills and chrome use these). HD is new (sky blue).
    Exported 2026-06-12 so the Documents workspace brand chip reads the
    canonical palette instead of duplicating the hex map inline. */
export const BRAND_COLORS: Record<Brand, string> = {
  OJ: "#3b82f6", // blue
  AA: "#8b5cf6", // purple
  AJ: "#ec4899", // pink
  HD: "#0ea5e9", // sky — NEW, distinguishes Hartenstein from OJ
  BR: "#10b981", // emerald
  GD: "#f97316", // orange
  AU: "#ca8a04", // gold — Auctions (OJ brand); gavel-gold, distinct from amber/orange status tones
  RG: "#e11d48", // rose — RealGems (OJ storefront brand)
  AD: "#6366f1", // indigo — Antwerp Diamonds (OJ storefront brand, DMDX feed)
  VH: "#0d9488", // teal — Vhey (OJ storefront brand)
};

/** Tailwind class pair for brand pill / avatar bg.
    De-slop color law (2026-07-07): identity is NOT decoration. Every brand
    initial-chip renders in ONE neutral gray — the old per-brand pastel rainbow
    (blue/purple/pink/sky/emerald/orange/yellow/rose/indigo/teal) carried no
    meaning to the operator and read as an AI template. Brand identity survives
    ONLY as the small solid dot from BRAND_COLORS and on commit buttons — never
    as a background wash. Every brand shares this pair so the law can't drift. */
const NEUTRAL_MARK = "bg-gray-100 text-gray-600";
export const BRAND_BG_CLASS: Record<Brand, string> = {
  OJ: NEUTRAL_MARK,
  AA: NEUTRAL_MARK,
  AJ: NEUTRAL_MARK,
  HD: NEUTRAL_MARK,
  BR: NEUTRAL_MARK,
  GD: NEUTRAL_MARK,
  AU: NEUTRAL_MARK,
  RG: NEUTRAL_MARK,
  AD: NEUTRAL_MARK,
  VH: NEUTRAL_MARK,
};

/** Map lowercase AllEntityId to uppercase Brand — bridge for existing
    code that uses AllEntityId. br→BR, oj→OJ, gd→GD, aa→AA, aj→AJ, hd→HD. */
export function allEntityIdToBrand(id: AllEntityId): Brand {
  switch (id) {
    case "br": return "BR";
    case "oj": return "OJ";
    case "gd": return "GD";
    case "aa": return "AA";
    case "aj": return "AJ";
    case "hd": return "HD";
    case "au": return "AU";
    case "rg": return "RG";
    case "ad": return "AD";
    case "vh": return "VH";
    case "ojs": return "OJ"; // SampleJewelryCo.com — OJ's own storefront website
    case "aas": return "AA"; // AntwerpAteliers.com — the AA brand's website
    case "ojd": return "OJ"; // SampleJewelryCo — the OJ-direct storefront row in the OJ menu
  }
}

/* ═══ ENTITY CAPABILITY TABLE — single source of truth ═══

   Unification brief (2026-04-19): filter/picker inconsistencies across
   screens — sidebar shows 3 entities, Inbox filter shows 3, walk-in
   dialog shows 4, screens disagree on who exists. This table closes
   that gap. Every filter, picker, and dialog reads from here.

   Per brand:
     - label / short — display names for pills and dropdowns
     - acctEntity   — legal-entity rollup (br/oj/gd) for bookkeeping
     - color / bgClass — pulled from BRAND_COLORS / BRAND_BG_CLASS above
     - hasWalkIn    — does [+ New] → Walk-in channel apply?
                      AJ and HD are online-only, so false.
     - hasInboxTraffic — does this brand receive inbound conversations?
                      All 6 do in v1 (inbox is the router for everyone).
     - hasDeals     — can deals be booked against this brand?
     - locations    — physical walk-in location(s). Empty = online only.

   Data-layer note (2026-04-19): Conversation.primaryEntity is keyed to
   the 3 legal entities (br/oj/gd). Brand tagging at the conversation
   level is a follow-up; in v1 the NewDialog stamps `brand` on new walk-
   ins and the Inbox filter shows all 6 options, with legacy rows
   falling back to `primaryEntity → brand` mapping. */

export type EntityLocation = {
  /** Stable id for picker + URL slug use, unique across all entities. */
  id: string;
  /** City — drives the location chip on conversations / appointments. */
  city: string;
  /** Long-form label for dropdowns ("Antwerp atelier", "Paris shop"). */
  label: string;
};

export type EntityCapability = {
  id: AllEntityId;
  brand: Brand;
  label: string;
  short: string;
  /* Legal-entity rollup for bookkeeping — ALWAYS one of the three booking
     entities (br/oj/gd), never the display-only EntityId set. AA/AJ/HD roll up
     to OJ. Kept 3-wide so a display entity can't leak into accounting. */
  acctEntity: "br" | "oj" | "gd";
  /* Switcher nesting (2026-06-20; reworked 2026-06-24). The top-nav switcher
     has four chips — BR · OJ · GD · Sites — mirroring the app sidebar. This
     field says which dropdown an id folds under:
       "oj"    → OJ chip's dropdown (the OJ business units: Ateliers AA, Auctions AU)
       "sites" → the new Sites chip's dropdown (the storefront websites:
                 Ajediam.com AJ, Hartenstein-diamonds.com HD, RealGems.com RG,
                 Antwerp-Diamonds.com AD, Vheny.com VH)
       undefined → a top-level chip (BR, OJ, GD).
     "sites" is a VIRTUAL group with no entity of its own; its "All sites" row
     scopes to "oj" (every site rolls up to SampleJewelryCo). Distinct from acctEntity
     (books) and BRAND_PARENT (reporting rollup). */
  navParent?: AllEntityId | "sites";
  /* Switcher display name (2026-06-20). The bar chip always shows `short`
     (BR/OJ/GD); this is the longer label shown on the DROPDOWN rows of a
     grouped chip — e.g. OJ's sites read "SampleJewelryCo.com", "Ajediam.com",
     "OJ Ateliers". Falls back to `label` when unset. Kept separate from
     `label` so the URL-style names don't leak into badges/pickers/prose. */
  navLabel?: string;
  color: string;
  bgClass: string;
  hasWalkIn: boolean;
  hasInboxTraffic: boolean;
  hasDeals: boolean;
  locations: EntityLocation[];
};

export const ENTITY_META: Record<AllEntityId, EntityCapability> = {
  br: {
    id: "br", brand: "BR",
    label: "SampleTradingCo", short: "BR",
    acctEntity: "br",
    color: BRAND_COLORS.BR, bgClass: BRAND_BG_CLASS.BR,
    hasWalkIn: true, hasInboxTraffic: true, hasDeals: true,
    locations: [{ id: "br-antwerp", city: "Antwerp", label: "Antwerp trading floor" }],
  },
  oj: {
    id: "oj", brand: "OJ",
    label: "SampleJewelryCo", short: "OJ", navLabel: "SampleJewelryCo.com",
    acctEntity: "oj",
    color: BRAND_COLORS.OJ, bgClass: BRAND_BG_CLASS.OJ,
    hasWalkIn: true, hasInboxTraffic: true, hasDeals: true,
    locations: [{ id: "oj-antwerp", city: "Antwerp", label: "Antwerp HQ" }],
  },
  /* SampleJewelryCo (direct) — the flagship storefront's OWN inbox, shown as the first
     row UNDER the line in the OJ chip's dropdown (Ben 2026-07-06). Distinct from
     the "OJ All" row above the line (which rolls up every OJ brand): ojd scopes to
     oj-direct only (redacted@example.invalid traffic tagged "oj"). Twin of the ojs
     "SampleJewelryCo.com" row under Brands; both reuse the OJ brand + blue dot. Inbox-
     facing only — not bookable, no walk-in. */
  ojd: {
    id: "ojd", brand: "OJ",
    label: "SampleJewelryCo", short: "OJ", navLabel: "SampleJewelryCo",
    acctEntity: "oj", navParent: "oj",
    color: BRAND_COLORS.OJ, bgClass: BRAND_BG_CLASS.OJ,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: false,
    locations: [],
  },
  aa: {
    id: "aa", brand: "AA",
    label: "Antwerp Ateliers", short: "AA", navLabel: "Antwerp Ateliers",
    acctEntity: "oj", navParent: "oj",
    color: BRAND_COLORS.AA, bgClass: BRAND_BG_CLASS.AA,
    hasWalkIn: true, hasInboxTraffic: true, hasDeals: true,
    locations: [{ id: "aa-antwerp", city: "Antwerp", label: "Antwerp atelier" }],
  },
  aj: {
    id: "aj", brand: "AJ",
    label: "Ajediam", short: "AJ", navLabel: "Ajediam.com",
    acctEntity: "oj", navParent: "sites",
    color: BRAND_COLORS.AJ, bgClass: BRAND_BG_CLASS.AJ,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: true,
    locations: [],
  },
  hd: {
    id: "hd", brand: "HD",
    label: "Hartenstein Diamonds", short: "HD", navLabel: "Hartenstein-diamonds.com",
    acctEntity: "oj", navParent: "sites",
    color: BRAND_COLORS.HD, bgClass: BRAND_BG_CLASS.HD,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: true,
    locations: [],
  },
  /* Auctions — an OJ brand (like AA/AJ/HD): auction-sourced enquiries and
     lots book at SampleJewelryCo. Shows as an inbox chip (hasInboxTraffic) and
     can carry deals; no physical walk-in location of its own. Added
     2026-06-18 per Ben — "it's a brand, part of OJ, like AA". */
  au: {
    id: "au", brand: "AU",
    label: "Auctions", short: "AU", navLabel: "OJ Auctions",
    acctEntity: "oj", navParent: "oj",
    color: BRAND_COLORS.AU, bgClass: BRAND_BG_CLASS.AU,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: true,
    locations: [],
  },
  /* RealGems / Antwerp Diamonds / Vhey — OJ storefront brands (realgems.com,
     antwerp-diamonds.com, vheny.com): book at SampleJewelryCo, each shows as an
     inbox chip (hasInboxTraffic) AND a Sites leaf under OJ. Promoted from
     plain storefronts to brands 2026-06-21 per Ben — "add them to the
     SampleJewelryCo inbox chips + under Sites", same model as AA/AJ/HD. */
  rg: {
    id: "rg", brand: "RG",
    label: "RealGems", short: "RG", navLabel: "RealGems.com",
    acctEntity: "oj", navParent: "sites",
    color: BRAND_COLORS.RG, bgClass: BRAND_BG_CLASS.RG,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: true,
    locations: [],
  },
  ad: {
    id: "ad", brand: "AD",
    label: "Antwerp Diamonds", short: "AD", navLabel: "Antwerp-Diamonds.com",
    acctEntity: "oj", navParent: "sites",
    color: BRAND_COLORS.AD, bgClass: BRAND_BG_CLASS.AD,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: true,
    locations: [],
  },
  vh: {
    id: "vh", brand: "VH",
    label: "Vhey", short: "VH", navLabel: "Vheny.com",
    acctEntity: "oj", navParent: "sites",
    color: BRAND_COLORS.VH, bgClass: BRAND_BG_CLASS.VH,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: true,
    locations: [],
  },
  /* SampleJewelryCo.com / AntwerpAteliers.com — storefront WEBSITES surfaced as rows
     in the "Brands" (sites) switcher (Ben 2026-07-06). A website is not a new
     brand, so they reuse the OJ / AA brands + dots; their inbox scope resolves
     to oj-direct / aa via expandEntityFilter + inboxRepo.expandEntity. Inbox-
     facing only — not separately bookable (books at OJ) and no walk-in, so they
     don't duplicate OJ/AA in the deals or walk-in pickers. */
  ojs: {
    id: "ojs", brand: "OJ",
    label: "SampleJewelryCo", short: "OJ", navLabel: "SampleJewelryCo.com",
    acctEntity: "oj", navParent: "sites",
    color: BRAND_COLORS.OJ, bgClass: BRAND_BG_CLASS.OJ,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: false,
    locations: [],
  },
  aas: {
    id: "aas", brand: "AA",
    label: "Antwerp Ateliers", short: "AA", navLabel: "AntwerpAteliers.com",
    acctEntity: "oj", navParent: "sites",
    color: BRAND_COLORS.AA, bgClass: BRAND_BG_CLASS.AA,
    hasWalkIn: false, hasInboxTraffic: true, hasDeals: false,
    locations: [],
  },
  gd: {
    id: "gd", brand: "GD",
    label: "SampleRetailCo", short: "GD",
    acctEntity: "gd",
    color: BRAND_COLORS.GD, bgClass: BRAND_BG_CLASS.GD,
    hasWalkIn: true, hasInboxTraffic: true, hasDeals: true,
    locations: [{ id: "gd-paris", city: "Paris", label: "Paris shop" }],
  },
};

/** Canonical display order for lists / pickers. Ordered for the top-nav
    switcher (2026-06-20; reworked 2026-06-24): BR, then OJ, then the ids that
    fold into OJ or Sites (AJ, HD, AA, AU, RG, AD, VH — see ENTITY_META.navParent),
    then GD. The switcher pulls the navParent'd ids into two dropdowns —
    OJ's (Ateliers AA · Auctions AU) and Sites' (Ajediam.com · Hartenstein-
    diamonds.com · RealGems.com · Antwerp-Diamonds.com · Vheny.com) — leaving the
    top row as BR · OJ · GD · Sites. Everything books at OJ (acctEntity). */
export const ENTITY_ORDER: readonly AllEntityId[] = [
  "br", "oj", "ojs", "aj", "hd", "ojd", "aa", "au", "rg", "ad", "aas", "vh", "gd",
] as const;

export type EntityFilterOption = {
  id: AllEntityId | "all";
  /** Short code shown on the chip ("BR", "OJ", "GD"…). Full brand name
      goes on the `title`/hover tooltip so the filter row stays compact. */
  label: string;
  title?: string;
  brand?: Brand;
};

/** Entity-filter options with "All" prepended — pass to <EntityFilter/>. */
export function entityFilterOptions(
  filter: "inbox" | "deals" | "walkIn",
): EntityFilterOption[] {
  const pred: Record<typeof filter, (c: EntityCapability) => boolean> = {
    inbox:  (c) => c.hasInboxTraffic,
    deals:  (c) => c.hasDeals,
    walkIn: (c) => c.hasWalkIn,
  };
  const opts = ENTITY_ORDER
    .filter((id) => pred[filter](ENTITY_META[id]))
    .map<EntityFilterOption>((id) => ({
      id,
      label: ENTITY_META[id].short,
      title: ENTITY_META[id].label,
      brand: ENTITY_META[id].brand,
    }));
  return [{ id: "all", label: "All" }, ...opts];
}

/** Access-aware UI helper: is this switcher option visible to an operator?
    `allowed` = the AllEntityIds the operator may see. Sentinels NOT in
    ENTITY_META ("all"/"internal") always pass; `allowed === undefined` (open
    view / not loaded) = show all. UI convenience only — RLS is the real
    boundary. NOTE: pass each screen's OWN access scope (Inbox = entityScope;
    Inquiries/Contacts = the operator's restricted rule entities, or undefined
    when unrestricted) — never borrow another screen's scope. */
export function isEntityOptionVisible(
  id: string,
  allowed: readonly string[] | undefined,
): boolean {
  if (!allowed) return true;
  if (!(id in ENTITY_META)) return true;
  return allowed.includes(id);
}

/** Clamp a persisted entity-filter value to what the operator may see, so a
    saved scope they've lost can't silently filter a screen to an empty hidden
    view. Sentinels + allowed values pass; an out-of-scope real value → the
    caller's honest fallback. `allowed` undefined OR empty → value untouched
    (empty = fail-closed/unresolved; the screen's own data gate handles it —
    don't strand the saved value on it). */
export function clampEntityFilter<T extends string>(
  value: T,
  allowed: readonly string[] | undefined,
  fallback: T,
): T {
  if (!allowed || allowed.length === 0) return value;
  if (!(value in ENTITY_META)) return value;
  if (allowed.includes(value)) return value;
  return fallback;
}

/** Raw entity list (no "All") — for brand pickers inside NewDialog etc. */
export function entityList(
  filter: "inbox" | "deals" | "walkIn",
): EntityCapability[] {
  const pred: Record<typeof filter, (c: EntityCapability) => boolean> = {
    inbox:  (c) => c.hasInboxTraffic,
    deals:  (c) => c.hasDeals,
    walkIn: (c) => c.hasWalkIn,
  };
  return ENTITY_ORDER
    .filter((id) => pred[filter](ENTITY_META[id]))
    .map((id) => ENTITY_META[id]);
}

/* ═══ THE ACCENT — one blue app-wide (de-slop color law, 2026-07-08) ═══
   Tailwind call sites use the utilities wired in globals.css — bg-accent,
   text-accent-ink, border-accent-ring, ring-accent-ring. These hex constants
   exist for inline-style/TS call sites (charts, canvas, style={}). Never
   introduce another blue: no Tailwind blue-500/600 chrome, no second accent.
   Law: src/docs/briefs/deslop-design-system-rollout.md §1-2. */
export const ACCENT = {
  fill: "#0a84ff", // fills, bubbles, active tabs — bg-accent
  ink: "#0071e3",  // accent text + links — text-accent-ink
  ring: "#b8d6f5", // focus rings, selected borders — border-accent-ring
} as const;

/* Entity colors — per UI_STANDARDS.md. */
export const entityColors: Record<EntityId, string> = {
  br: "#10b981", // emerald — SampleTradingCo
  oj: "#3b82f6", // blue — SampleJewelryCo
  gd: "#f97316", // orange — SampleRetailCo
};

/* ═══ STATUS TONES — the canonical 6+1 base palette (+1 carats-only) ═══
   See src/docs/STATUS_SEMANTICS.md for the full per-screen meaning table.

   Locked by the status-indicators-unification brief (2026-04-15):
   - Left-edge stripe = STATUS in every screen (Carats, Jewels, Desk,
     Documents, Accounting, Sales, Shop, Cockpit).
   - Entity moves to a subtle icon-background tint via entityIconBgClass.
   - Status tone is resolved per domain by a domain-specific helper
     (e.g., `statusGroupToTone` in carats-settings, `stockLevelToTone`
     in jewels-shared, `inboxTicketToTone` in desk/inboxStatus, etc.).

   The `incident` and `virtual` tones are Carats-only extensions — they
   represent stone states that don't exist in any other domain
   (INC = broken/lost/stolen, VRT = DMDX virtual / dropship-on-sale). */

export type StatusTone =
  | "emerald"  // OK / handled / active / in stock / matched / confirmed / paid
  | "amber"    // warning / at risk / stuck / being worked on / needs attention
  | "orange"   // soft hold / reserved / pro forma / memo out (light orange)
  | "red"      // critical / blocked / overdue / escalated / hard hold
  | "gray"     // archived / sold / closed / done / past
  | "incident" // Carats INC only — broken / lost / stolen (dark gray)
  | "virtual"; // Carats VRT only — DMDX-aggregated virtual stock (teal)

export const statusTones: Record<StatusTone, string> = {
  emerald:  "#10b981", // Tailwind emerald-500 — matches entityColors.br
  amber:    "#f59e0b", // Tailwind amber-500
  orange:   "#fb923c", // Tailwind orange-400 — distinct from amber
  red:      "#ef4444", // Tailwind red-500
  gray:     "#9ca3af", // Tailwind gray-400
  incident: "#374151", // Tailwind gray-700
  virtual:  "#14b8a6", // Tailwind teal-500 — distinct from OJ blue + AA purple
};

/* Tailwind class-name helpers for when we stay inside the utility system
   (dark mode auto-inversion applies to these classes via globals.css). */

export const statusBorderClass: Record<StatusTone, string> = {
  emerald:  "border-l-emerald-500",
  amber:    "border-l-amber-500",
  orange:   "border-l-orange-400",
  red:      "border-l-red-500",
  gray:     "border-l-gray-400",
  incident: "border-l-gray-700",
  virtual:  "border-l-teal-500",
};

export const statusBgClass: Record<StatusTone, string> = {
  emerald:  "bg-emerald-500",
  amber:    "bg-amber-500",
  orange:   "bg-orange-400",
  red:      "bg-red-500",
  gray:     "bg-gray-400",
  incident: "bg-gray-700",
  virtual:  "bg-teal-500",
};

/* ═══ Tinted anchor text — the "stripe-less status" pattern ═══
   Apply to the row's anchor field (timestamp on Inbox, time on
   Appointments, KYC expiry on Contacts, stock count on Jewels) to
   signal status WITHOUT a separate stripe or pill.

   Design intent: signal only when it matters. "OK" tones (emerald
   active, gray done/archived) map to the default muted gray so the
   anchor field looks the same as any other row — the eye ignores it.
   Only attention tones (amber / orange / red) break out of the
   default colour. This keeps the list quiet by default and loud
   exactly where action is needed. */

export const statusTextClass: Record<StatusTone, string> = {
  emerald:  "text-gray-400",  // handled / OK — default muted
  amber:    "text-amber-600", // needs attention
  orange:   "text-orange-600", // soft hold / overdue follow-up
  red:      "text-red-600",   // critical / blocked / window closing
  gray:     "text-gray-400",  // archived / done — default muted
  incident: "text-red-700",   // Carats INC only — heavier red
  virtual:  "text-teal-600",  // Carats VRT only
};

/* ═══ ENTITY ICON BACKGROUND — subtle Tailwind 100-level tint ═══
   Used by EntityIconBg (src/ui/Shared.tsx) to wrap a row's leading icon
   or avatar in a colored background square. Replaces the old entity-
   colored left-edge stripe on cross-entity Desk lists. The 100-level
   tints auto-flip to low-opacity overlays in dark mode via globals.css. */

/* De-slop color law (2026-07-07): the leading icon/avatar square is ONE neutral
   gray for every entity — the old per-entity 100-level tints were the same
   meaningless rainbow BRAND_BG_CLASS carried. Entity identity survives as the
   small solid dot (entityColors / BRAND_COLORS), not as a background wash. */
export const entityIconBgClass: Record<AllEntityId, string> = {
  br: NEUTRAL_MARK,  // SampleTradingCo
  oj: NEUTRAL_MARK,  // SampleJewelryCo
  gd: NEUTRAL_MARK,  // SampleRetailCo
  aa: NEUTRAL_MARK,  // Antwerp Ateliers
  aj: NEUTRAL_MARK,  // Ajediam
  hd: NEUTRAL_MARK,  // Hartenstein Diamonds
  au: NEUTRAL_MARK,  // Auctions (OJ brand)
  rg: NEUTRAL_MARK,  // RealGems (OJ storefront brand)
  ad: NEUTRAL_MARK,  // Antwerp Diamonds (OJ storefront brand)
  vh: NEUTRAL_MARK,  // Vhey (OJ storefront brand)
  ojs: NEUTRAL_MARK, // SampleJewelryCo.com storefront (OJ brand)
  aas: NEUTRAL_MARK, // AntwerpAteliers.com storefront (AA brand)
  ojd: NEUTRAL_MARK, // SampleJewelryCo (direct) row in the OJ menu
};

/* Ticket stage maps — regrouped 2026-04-20 into three visual acts.
   Stage I · Pre-sale:   intake → in convo → quoted → agreed
   Stage II · Fulfillment: in motion (production + ready) → shipped
   Terminal:              won · lost
   Legacy code names in the enum (`new`, `confirmed`, `production`,
   `ready`, `ship`) render under their new UI labels — never surface
   the code name to the user. `production` + `ready` both render as
   "In motion" and share one kanban column. */
export const stageLabels: Record<string, string> = {
  /* Display labels — renamed 2026-05-14 per operator-intuition pass.
     Tokens kept as-is for code stability; only the rendered text
     changes. Old "Intake" / "In conversation" / "Agreed" / "In motion" /
     "Shipped" were architecturally distinct but operationally invisible
     to new users. New names match Movements / Documents / Accounting
     vocabulary where possible (Confirmed, Shipping). See
     leads-primary-rename.md §2 for the supersede note. */
  captured:   "Captured",
  new:        "New",
  inConvo:    "Open",
  quoted:     "Quoted",
  confirmed:  "Confirmed",
  production: "In progress",
  ready:      "Ready",
  ship:       "Shipping",
  delivered:  "Delivered",
  won:        "Won",
  lost:       "Lost",
};

/* Canonical stage tone. Single source of truth so the Ticket inquiry detail
   header, the Job drawer, the Job inquiry detail, and any future surface all
   agree on what color a stage is. Aligned with UI_STANDARDS.md:
     - emerald = active / positive outcome
     - amber   = warning / needs action (pre-sale pending)
     - red     = critical / bad outcome
     - blue    = hold / fulfillment (in motion)
     - gray    = done / inert
   Extracted 2026-04-22 from three divergent local copies in JobDrawer,
   JobWorkbench, and InquiryHeader so the chip color never disagrees
   between surfaces. */
export type StageTone = "emerald" | "amber" | "red" | "blue" | "orange" | "gray";
export function stageTone(stage?: string): StageTone {
  if (!stage) return "gray";
  switch (stage) {
    /* Pre-conversation states. "intake" is the post-collapse canonical
       (was "new" in v1) — both kept so Deal records pre- and post-
       Round 5 normalization render consistently. AI-extracted candidates
       also live here (with the inline aiSuggested chip), per the
       2026-05-17 Captured stage dissolution. Legacy "captured" tokens
       still on disk fall through this branch until migrateLegacyStage
       picks them up. */
    case "intake":
    case "new":
    case "captured":
      return "amber";
    case "inConvo":
    case "quoted":
      return "amber";
    /* "agreed" is the post-collapse canonical (was "confirmed" in v1). */
    case "agreed":
    case "confirmed":
    case "won":
      return "emerald";
    case "production":
    case "ready":
    case "ship":
      return "blue";
    case "delivered":
      return "emerald";
    case "lost":
    case "dormant":
      return "red";
    case "archived":
      return "gray";
    default:
      return "gray";
  }
}

export const stageOrder = [
  "new",
  "inConvo",
  "quoted",
  "confirmed",
  "production",
  "ready",
  "ship",
  "won",
  "lost",
] as const;

/* Kanban column-group model. Each column in the 3-act board can host
   one or more stages; `production` + `ready` both land in the "In
   motion" column. `stages[0]` is the canonical stage used when a card
   is dropped into the column (the most-common entry stage). */
export type KanbanActId = "presale" | "fulfillment" | "terminal";
export type KanbanColumn = {
  id: string;
  label: string;
  /** Stages that live in this column. Multi-stage columns show a
      sub-state chip on the card. */
  stages: readonly string[];
  act: KanbanActId;
};
export const kanbanActs: { id: KanbanActId; label: string }[] = [
  { id: "presale",     label: "Stage I · Pre-sale" },
  { id: "fulfillment", label: "Stage II · Fulfillment" },
  { id: "terminal",    label: "Terminal" },
];
export const kanbanColumns: KanbanColumn[] = [
  /* Stage tokens follow the v2 InquiryStage union (intake / inConvo /
     agreed / production / ready / ship / won / lost). v1 tickets are
     migrated on input (DeskStore.seedDeals → migrateLegacyStage)
     before reaching this filter; v2-native bridged inquiries store
     v2 tokens directly. Both end up matching the same column names.
     2026-05-13: removed legacy ["new"] / ["confirmed"] / ["quoted"]
     entries that were silently breaking Intake + Agreed columns. */
  { id: "intake",    label: "New",          stages: ["intake"],                act: "presale" },
  { id: "inConvo",   label: "Open",         stages: ["inConvo"],               act: "presale" },
  { id: "quoted",    label: "Quoted",       stages: ["quoted"],                act: "presale" },
  { id: "agreed",    label: "Confirmed",    stages: ["agreed"],                act: "presale" },
  { id: "inMotion",  label: "In progress",  stages: ["production", "ready"],   act: "fulfillment" },
  { id: "shipped",   label: "Shipping",     stages: ["ship"],                  act: "fulfillment" },
  { id: "delivered", label: "Delivered",    stages: ["delivered"],             act: "fulfillment" },
  { id: "won",       label: "Won",          stages: ["won"],                   act: "terminal" },
  { id: "lost",      label: "Lost",         stages: ["lost"],                  act: "terminal" },
];
