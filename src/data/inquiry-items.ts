/* ═══ Tickets — per-sub-item spec, lot type × stone type ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §3.2.

   Each Inquiry (kind=source_stones | sell_from_client) holds Ticket[].
   A Ticket is the sub-item unit of work — one stone, one jewel, one
   service, one repair. Each carries its own spec, target price,
   matches, status.

   12 concrete (lotType × stoneType) combinations:
     - LotType:    single | parcel | pair | layout
     - StoneType:  diamond_nat | diamond_lab | colored

   Spec shapes are discriminated unions. Most fields are shared
   (cert lab, color, clarity, carat range, etc.) so the form layer
   composes them via shared sub-blocks.

   NOTE (filename): file is still `inquiry-items.ts` for import-stability
   during the rename. Physical rename happens in Phase 2 (§9.5 of
   leads-primary-rename.md). */

import type {
  CertLab,
  DiamondColor,
  DiamondShape,
  DiamondClarity,
  MakePreset,
  MakeGrade,
  FlourLevel,
  FancyPrimary,
  FancyIntensityLevel,
  ParcelLineQualityBand,
} from "@/data/inquiries";

export type LotType = "single" | "parcel" | "pair" | "layout";
export type StoneType = "diamond_nat" | "diamond_lab" | "colored";

/* ─── Ticket kind ───
   Per Ben 2026-04-20: an Inquiry can hold a mix of Ticket kinds, not
   just stones. A "Wedding set" Inquiry could hold 3 Jewel Tickets +
   2 Stone Tickets + 1 Repair Ticket side by side.

   - "stone"  — the historical default (lotType × stoneType + spec)
   - "jewel"  — a piece to make/deliver; carries `jewelSpec`
   - "repair" — a service task on a client piece; carries `repairSpec`
   - "watch"  — a watch piece (service or trade); carries `watchSpec`

   For back-compat, items without `kind` are treated as "stone". */
export type TicketKind = "stone" | "jewel" | "repair" | "watch";

export const TICKET_KIND_LABELS: Record<TicketKind, string> = {
  stone:  "Stone",
  jewel:  "Jewel — new",
  repair: "Repair",
  watch:  "Watch",
};

export const TICKET_KIND_ICONS: Record<TicketKind, string> = {
  stone:  "◆",
  jewel:  "✦",
  repair: "🔧",
  watch:  "⌚",
};

export const TICKET_KIND_TINT: Record<TicketKind, string> = {
  stone:  "bg-emerald-50 text-emerald-700 border-emerald-200",
  jewel:  "bg-violet-50 text-violet-700 border-violet-200",
  repair: "bg-orange-50 text-orange-700 border-orange-200",
  watch:  "bg-slate-50 text-slate-700 border-slate-200",
};

export const TICKET_KIND_DESCRIPTIONS: Record<TicketKind, string> = {
  stone:  "One stone / parcel / pair / layout.",
  jewel:  "A piece to design and deliver.",
  repair: "A service task on an existing piece.",
  watch:  "A watch — service, repair, or trade.",
};

/* ─── UI-level 6-option picker ───
   Ben's 2026-04-20 request: when adding a Ticket, the user picks
   from SIX flat options (Natural / Lab / Gem / Jewel / Repair / Watch)
   rather than the 3 internal kinds. `resolvePickType` maps the
   UI-level pick back to the internal (kind, stoneType) pair the
   factory needs — preserving the discriminated-union ItemSpec. */
export type TicketPickType = "nat" | "lab" | "gem" | "jewel" | "repair" | "watch";

export const TICKET_PICK_ORDER: TicketPickType[] = [
  "nat", "lab", "gem", "jewel", "repair", "watch",
];

export const TICKET_PICK_LABELS: Record<TicketPickType, string> = {
  nat:    "Natural diamond",
  lab:    "Lab diamond",
  gem:    "Gem (colored)",
  jewel:  "Jewel — new",
  repair: "Repair",
  watch:  "Watch",
};

export const TICKET_PICK_ICONS: Record<TicketPickType, string> = {
  nat:    "◆",
  lab:    "◇",
  gem:    "❖",
  jewel:  "✦",
  repair: "🔧",
  watch:  "⌚",
};

export const TICKET_PICK_TINT: Record<TicketPickType, string> = {
  nat:    "bg-emerald-50 text-emerald-700 border-emerald-200",
  lab:    "bg-sky-50 text-sky-700 border-sky-200",
  gem:    "bg-rose-50 text-rose-700 border-rose-200",
  jewel:  "bg-violet-50 text-violet-700 border-violet-200",
  repair: "bg-orange-50 text-orange-700 border-orange-200",
  watch:  "bg-slate-50 text-slate-700 border-slate-200",
};

export const TICKET_PICK_DESCRIPTIONS: Record<TicketPickType, string> = {
  nat:    "GIA / natural diamond — certified or loose.",
  lab:    "IGI / lab-grown diamond.",
  gem:    "Colored stone — ruby, sapphire, emerald, …",
  jewel:  "New piece to design and deliver.",
  repair: "Service on an existing piece (resize, stone reset, polish).",
  watch:  "Watch — service, refurb, or trade.",
};

/** Resolve a UI-level pick to the internal (kind, stoneType?) pair.
    Stone picks carry a stoneType; jewel/repair/watch ignore it (factory
    accepts a placeholder for shape consistency). */
export function resolvePickType(p: TicketPickType): { kind: TicketKind; stoneType: StoneType } {
  switch (p) {
    case "nat":    return { kind: "stone",  stoneType: "diamond_nat" };
    case "lab":    return { kind: "stone",  stoneType: "diamond_lab" };
    case "gem":    return { kind: "stone",  stoneType: "colored" };
    case "jewel":  return { kind: "jewel",  stoneType: "diamond_nat" };
    case "repair": return { kind: "repair", stoneType: "diamond_nat" };
    case "watch":  return { kind: "watch",  stoneType: "diamond_nat" };
  }
}

export const LOT_TYPE_LABELS: Record<LotType, string> = {
  single: "Single",
  parcel: "Parcel",
  pair: "Pair",
  layout: "Layout",
};

export const LOT_TYPE_DESCRIPTIONS: Record<LotType, string> = {
  single: "One stone.",
  parcel: "Bulk unmatched lot.",
  pair: "Two stones matched within tolerance (earrings, two-stone rings).",
  layout: "Several stones arranged for one jewel (3-stone, 5-stone, halo).",
};

export const STONE_TYPE_LABELS: Record<StoneType, string> = {
  diamond_nat: "Nat. Diamond",
  diamond_lab: "Lab-Grown",
  colored: "Gem",
};

export const STONE_TYPE_SHORT: Record<StoneType, string> = {
  diamond_nat: "NAT",
  diamond_lab: "LAB",
  colored: "GEM",
};

/* ─── 3-letter kind codes (for scannable rail chips) ───
   The original kind glyphs (◆/✦/🔧/⌚) aren't self-describing at a
   glance. In the Ticket nav rail we now show a 3-letter code instead.
   Stone rows pick the stoneType code (NAT/LAB/GEM) — more informative
   than a generic "STN". Jewel/Repair/Watch get JWL/RPR/WCH. */
export const TICKET_KIND_CODE: Record<TicketKind, string> = {
  stone:  "STN",
  jewel:  "JWL",
  repair: "RPR",
  watch:  "WCH",
};

/** Resolve the best 3-letter code for a Ticket row — stone rows
    lean on `stoneType` (NAT/LAB/GEM); non-stone rows use the kind
    code (JWL/RPR/WCH). */
export function ticketCode(
  kind: TicketKind,
  stoneType: StoneType,
): string {
  return kind === "stone" ? STONE_TYPE_SHORT[stoneType] : TICKET_KIND_CODE[kind];
}

/** Resolve the pick type (UI-level) for a Ticket row so the row
    chip can render the same canonical `pickGlyph()` SVG as the
    6-option picker. This keeps the "add flow" icon and the "row" icon
    in sync — user sees the same diamond / gem / ring / wrench / watch
    glyph they clicked on when they added the row. 2026-04-22. */
export function ticketPickType(
  kind: TicketKind,
  stoneType: StoneType,
): TicketPickType {
  if (kind === "stone") {
    switch (stoneType) {
      case "diamond_nat": return "nat";
      case "diamond_lab": return "lab";
      case "colored":     return "gem";
    }
  }
  /* kind is now jewel | repair | watch — all valid pick types already. */
  return kind;
}

/** Tint for the 3-letter code chip. Stone rows tint by stoneType
    (NAT=emerald, LAB=sky, GEM=rose) to match the 6-option picker; non-
    stone rows reuse the kind tint (JWL=violet, RPR=orange, WCH=slate). */
export function ticketCodeTint(
  kind: TicketKind,
  stoneType: StoneType,
): string {
  if (kind === "stone") {
    switch (stoneType) {
      case "diamond_nat": return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "diamond_lab": return "bg-sky-50 text-sky-700 border-sky-200";
      case "colored":     return "bg-rose-50 text-rose-700 border-rose-200";
    }
  }
  return TICKET_KIND_TINT[kind];
}

export type TicketStatus =
  | "open"
  | "offered"
  | "accepted"
  | "rejected"
  | "cancelled";

/* ─── Shared spec fragments ─── */

export type SizeMode = "ct" | "mm";

export type DiamondCommonSpec = {
  cert?: CertLab[];
  shape?: DiamondShape[];
  caratMin?: number;
  caratMax?: number;
  mmMin?: number;
  mmMax?: number;
  sizingMode?: SizeMode;
  colorMode?: "white" | "fancy";
  colorMin?: DiamondColor;
  colorMax?: DiamondColor;
  /** Fancy sub-mode. Default "range" — client expresses a preference band.
      "exact" is the escape hatch when a cert is on the table. */
  fancyMode?: "exact" | "range";
  /* Range mode fields: */
  fancyPrimaries?: FancyPrimary[];
  fancyIntensityMin?: FancyIntensityLevel;
  /** Range-mode ceiling. Undefined = any (up to Fancy Dark). */
  fancyIntensityMax?: FancyIntensityLevel;
  /** Range-mode caveat — free-text price/intensity conditional
      e.g. "Fancy Intense OK if $/ct < 5k". Matcher ignores; copilot reads. */
  fancyRangeCaveat?: string;
  /* Exact mode fields: */
  fancyExact?: string;
  /** GIA full name paired with `fancyExact`, e.g. "Fancy Vivid Pink". Cosmetic. */
  fancyExactFullName?: string;
  /** Exact-mode tolerance — free-text color modifier ("slightly brownish OK"). */
  fancyModifier?: string;
  clarityMin?: DiamondClarity;
  clarityMax?: DiamondClarity;
  makePreset?: MakePreset;
  /** Custom per-axis make — consulted only when makePreset === "custom".
      Each array is the set of ACCEPTABLE grades on that axis. Empty /
      undefined = any. */
  cutGrades?: MakeGrade[];
  polishGrades?: MakeGrade[];
  symmetryGrades?: MakeGrade[];
  /** Lab-only: accept "inverted" (crown-up negative tables etc.) cut. */
  invertedOk?: boolean;
  flourMin?: FlourLevel;
  flourMax?: FlourLevel;
  bgmTolerance?: "none" | "slight" | "any";
  /** Free-form shade note ("No BGM, M1 OK, Green OK, no Brown"). */
  shade?: string;
  /** Total depth % range. */
  tdMin?: number;
  tdMax?: number;
  /** Table % range. */
  tbMin?: number;
  tbMax?: number;
  /** Length-to-width ratio range (fancies only — rounds suppress). */
  ratioMin?: number;
  ratioMax?: number;
  /** Pricing — pick one mode (Rap discount / $/ct / total budget). */
  rapDiscountMin?: number;
  rapDiscountMax?: number;
  pricePerCtMin?: number;
  pricePerCtMax?: number;
  budgetTotalMin?: number;
  budgetTotalMax?: number;
  /** Free-form pricing note ("trade only", "ok to top up €5K"). */
  priceNote?: string;
  /** Origin country / provenance — natural diamonds only. Examples:
      "Canada", "Botswana", "Russia", "Australia", plus certified-
      origin markers "GIA DOR" (Diamond Origin Report), "Tracr",
      "Kimberley". Parallel to ColoredCommonSpec.origin so the data
      shape stays consistent across stone families. Empty / undefined
      = any. Lab diamonds should leave this empty. 2026-04-20. */
  origin?: string[];
};

export type ColoredCommonSpec = {
  /** Mineral group (kebab — corundum / beryl / tourmaline / …).
      Sourced from gems-settings.ts GEM_SPECIES. Optional. */
  species?: string;
  /** Commercial variety (kebab — ruby / sapphire / padparadscha / …).
      Sourced from gems-settings.ts GEM_SPECIES_VARIETIES. */
  variety?: string;
  /** Trade colour call (kebab — pigeon-blood / royal-blue / muzo-green
      / cornflower-blue / …). Lab-issued name. Optional; only set when
      a recognised trade call applies to the variety. 2026-05-05. */
  tradeCall?: string;
  /** Origin — country names or ISO-2 codes. Multiple = OR match. */
  origin?: string[];
  /** CIBJO/AGTA treatment code (N / H / H(a) / H(b) / F1 / F2 / F3 /
      O / F / R / U / C / D / W / B / IRR / LD). The four legacy values
      (none / heated / minor / any) remain valid for back-compat with
      pre-2026-05-05 inquiries; matchers normalise both. */
  treatment?: string;
  qualityTier?: "commercial" | "good" | "fine" | "top" | "gem";
  /** Cert lab — accepts any GEM_LABS code (SSEF / GUB / GRS / GIA_GEM
      / AIGS / LOTUS / AGL / …) plus the legacy four-letter forms. */
  cert?: string[];
  shape?: string[];
  caratMin?: number;
  caratMax?: number;
  mmMin?: number;
  mmMax?: number;
  pricePerCtMin?: number;
  pricePerCtMax?: number;
  budgetTotalMin?: number;
  budgetTotalMax?: number;
};

/* ─── Single (one stone) ─── */

export type SingleDiamondSpec = {
  lotType: "single";
  stoneType: "diamond_nat" | "diamond_lab";
  diamond: DiamondCommonSpec;
  /** Lab-only — growth method preference. */
  growthMethod?: "any" | "CVD" | "HPHT";
  /** Lab-only — reminder for FTC disclosure language on the offer. */
  ftcDisclosure?: boolean;
};

export type SingleColoredSpec = {
  lotType: "single";
  stoneType: "colored";
  colored: ColoredCommonSpec;
};

/* ─── Parcel (bulk unmatched) ─── */

export type ParcelDiamondSpec = {
  lotType: "parcel";
  stoneType: "diamond_nat" | "diamond_lab";
  diamond: DiamondCommonSpec;
  pcs?: number;
  totalCarat?: number;
  /** "+5/-6" sieve range. */
  sieveFrom?: string;
  sieveTo?: string;
  /** Per-band spec, mostly for diamond melee. */
  parcelLines?: Array<{
    band: ParcelLineQualityBand;
    sieveFrom?: string;
    sieveTo?: string;
    carats?: number;
    pricePerCt?: number;
  }>;
};

export type ParcelColoredSpec = {
  lotType: "parcel";
  stoneType: "colored";
  colored: ColoredCommonSpec;
  pcs?: number;
  totalCarat?: number;
};

/* ─── Pair (matched two stones) ─── */

export type PairDiamondSpec = {
  lotType: "pair";
  stoneType: "diamond_nat" | "diamond_lab";
  diamond: DiamondCommonSpec;
  /** Tolerance windows — out-of-norm flagged via spec-norms.ts. */
  matchedWithin: PairTolerance;
};

export type PairColoredSpec = {
  lotType: "pair";
  stoneType: "colored";
  colored: ColoredCommonSpec;
  matchedWithin: PairTolerance;
};

export type PairTolerance = {
  /** Carat ±tolerance per stone (eg 0.05 = ±5pt). */
  caratPlusMinus?: number;
  /** Color steps tolerance on D-Z ladder (eg 1 = ±1 grade). */
  colorSteps?: number;
  /** Clarity steps (eg 1-3). */
  clarityStepsMin?: number;
  clarityStepsMax?: number;
  /** Fluo steps (eg ±1, N/F only). */
  fluoSteps?: number;
  fluoNFOnly?: boolean;
  /** mm tolerance (mm). */
  mmPlusMinus?: number;
  /** Cert lab match required (true = both must be same lab). */
  certLabMustMatch?: boolean;
};

/* ─── Layout (multi-position arrangement) ─── */

export type LayoutPosition = {
  id: string;
  label: string;          // "center", "left side", "halo row"
  qty: number;
  spec: SingleDiamondSpec | SingleColoredSpec;
};

export type LayoutDiamondSpec = {
  lotType: "layout";
  stoneType: "diamond_nat" | "diamond_lab";
  positions: LayoutPosition[];
  /** Roll-up totals (computed; cached for display). */
  totalCarat?: number;
  totalPieces?: number;
};

export type LayoutColoredSpec = {
  lotType: "layout";
  stoneType: "colored";
  positions: LayoutPosition[];
  totalCarat?: number;
  totalPieces?: number;
};

/* ─── Discriminated union ─── */

export type ItemSpec =
  | SingleDiamondSpec
  | SingleColoredSpec
  | ParcelDiamondSpec
  | ParcelColoredSpec
  | PairDiamondSpec
  | PairColoredSpec
  | LayoutDiamondSpec
  | LayoutColoredSpec;

/* ─── Candidate — one option being considered for a Ticket ───
   Per Inquiry detail v3 §1. A Ticket gathers multiple candidates from
   different sources (Rapnet, internal stock, DMDEX, supplier outreach,
   manual). Each candidate carries its own cert / screenshot / price /
   contact / comms thread. For source_stones a candidate is a stone
   source; for sell_from_client a candidate is a buyer (same shape,
   actor flipped). */

export type CandidateSource =
  | "rapnet"      // Rapnet find (screenshot pasted)
  | "stock"       // own inventory
  | "catalog"     // own digital catalog piece (existing or created for the client)
  | "dmdex"       // DMDEX marketplace
  | "outreach"    // supplier reply from outreach
  | "manual"      // manually entered
  | "sighting";   // stone_registry sighting surfaced by the trading agent (trade spine)

export const CANDIDATE_SOURCE_LABELS: Record<CandidateSource, string> = {
  rapnet: "Rapnet",
  stock: "Stock",
  catalog: "Catalog",
  dmdex: "DMDEX",
  outreach: "Outreach",
  manual: "Manual",
  sighting: "Sighting",
};

/** The sources an OPERATOR adds by hand from the add-candidate tile.
    `sighting` is agent-born only (registry matches) — keeping the tile
    pinned to this list means the new source adds no seventh button. */
export const MANUAL_CANDIDATE_SOURCES: readonly CandidateSource[] = [
  "rapnet", "stock", "catalog", "dmdex", "outreach", "manual",
];

export type CandidateStatus =
  | "new"             // just found, not yet qualified
  | "shortlisted"     // passed initial filter
  | "asked"           // supplier asked for details/media (agent async flow)
  | "awaiting_media"  // waiting on supplier photos/video (agent async flow)
  | "received"        // supplier material arrived (agent async flow)
  | "checked"         // agent/operator verified the material (agent async flow)
  | "sent"            // forwarded to client / buyer
  | "pick"            // selected as the winner
  | "rejected";       // ruled out

export type CandidateCommDirection = "out" | "in";

export type CandidateCommEntry = {
  id: string;
  at: string;
  direction: CandidateCommDirection;
  channel: "whatsapp" | "email" | "note";
  /** Free-text or summary if the message is an image attachment. */
  body: string;
  attachmentId?: string;
};

export type CandidateContact = {
  name: string;
  phone?: string;
  email?: string;
  /** Human label for who this is — "Seller", "Buyer", "Atelier contact", etc. */
  role?: string;
};

export type Candidate = {
  id: string;
  /** Letter shorthand shown on the card — A / B / C / … */
  label: string;
  source: CandidateSource;
  /** External ref — stone ID, supplier name, Rapnet listing id. */
  sourceRef?: string;
  /** Linked catalog piece id (source === "catalog"). Deep-links to Catalog. */
  catalogPieceId?: string;
  /** Short spec line for the card, e.g. "2.51ct OV D VVS2 GIA". */
  specLine?: string;
  price?: number;
  pricePerCarat?: number;
  /** Relative to Rap — signed % (negative = discount). */
  rapPct?: number;
  currency?: "EUR" | "USD" | "GBP" | "AED";
  contact?: CandidateContact;
  /** Attachment ids — cert PDF, source screenshot, stone photos. */
  attachmentIds?: string[];
  /** The first attachment that is visually usable as a thumbnail. */
  thumbnailAttachmentId?: string;
  /** Per-side comms threads. */
  commsWithSource?: CandidateCommEntry[];   // seller (source) or buyer (sell)
  commsWithClient?: CandidateCommEntry[];
  status: CandidateStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
};

export function nextCandidateLabel(existing: Candidate[]): string {
  const used = new Set(existing.map((c) => c.label));
  for (let i = 0; i < 26; i++) {
    const l = String.fromCharCode(65 + i);
    if (!used.has(l)) return l;
  }
  return `C${existing.length + 1}`;
}

/** The subset of Candidate fields a door may SEED at creation time. The
    Find / Attach doors populate the found stone's real attributes in ONE
    write (never a blank-then-fill pair, which could strand a blank
    candidate if the fill write failed — Codex spar 2026-07-19). Identity
    (id/label/source/status/timestamps) is never caller-settable. */
export type CandidateInit = Partial<Pick<Candidate,
  | "sourceRef"
  | "catalogPieceId"
  | "specLine"
  | "price"
  | "pricePerCarat"
  | "rapPct"
  | "currency"
  | "contact"
  | "attachmentIds"
  | "thumbnailAttachmentId"
  | "notes"
>>;

export function newCandidate(source: CandidateSource, label: string, init?: CandidateInit): Candidate {
  const now = new Date().toISOString();
  return {
    id: `CD-${now.slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    label,
    source,
    status: "new",
    /* Seed fields ride in the SAME object the store persists — one
       candidate_upsert carries them, so there is no blank interim row. */
    ...init,
    createdAt: now,
    updatedAt: now,
  };
}

/* ─── Per-kind spec shapes ───
   Jewel / repair Tickets carry their own spec object. Stone Tickets
   continue to use the existing `lotType × stoneType + spec`
   fields (kept at the top level for back-compat with existing code). */

export type JewelLineSpec = {
  pieceType?: string;
  style?: string;
  size?: string;
  clientRef?: string;
  metal?: string;
  weight?: string;
  finish?: string;
  hallmark?: string;
  iterations?: Array<{ id: string; label: string; date: string; note?: string }>;
  references?: Array<{ id: string; label: string }>;
  notes?: string;
};

export type RepairLineSpec = {
  pieceDescription?: string;
  damage?: string;
  urgency?: "standard" | "rush" | "emergency";
  stockProvided?: "client" | "ours";
  deadline?: string;
  notes?: string;
};

/* ─── Watch spec ───
   Captured by watch-kind Tickets. Covers both service (repair /
   battery / polish) and trade (buy-in / sell-out) cases. Fields are
   deliberately loose — catalogue details come from a future watches
   database; for now the seller types what the client provides. */
export type WatchServiceType =
  | "battery"
  | "full_service"
  | "polish"
  | "crystal"
  | "strap"
  | "bezel"
  | "authentication"
  | "trade_in"
  | "trade_out"
  | "other";

export const WATCH_SERVICE_LABELS: Record<WatchServiceType, string> = {
  battery:        "Battery / movement",
  full_service:   "Full service",
  polish:         "Polish / refinish",
  crystal:        "Crystal replacement",
  strap:          "Strap / bracelet",
  bezel:          "Bezel / dial",
  authentication: "Authentication",
  trade_in:       "Trade-in (we buy)",
  trade_out:      "Trade-out (we sell)",
  other:          "Other",
};

export type WatchLineSpec = {
  brand?: string;                       // Rolex, Patek Philippe, Omega, …
  model?: string;                       // Submariner, Nautilus, Speedmaster
  reference?: string;                   // ref 126610LN
  serial?: string;                      // case/serial number
  year?: string;                        // 2020, ~2015, unknown
  caseMaterial?: string;                // steel, 18k WG, two-tone, titanium
  caseSize?: string;                    // 40mm, 41mm
  serviceType?: WatchServiceType;
  boxPapers?: "full_set" | "watch_only" | "papers_only" | "unknown";
  condition?: string;                   // short free text
  urgency?: "standard" | "rush" | "emergency";
  deadline?: string;                    // ISO date
  notes?: string;
};

/** Per-spec-field provenance — populated as the AI extracts spec from
    the conversation. Lets the UI show which fields are stated vs
    inferred vs guessed, and lets Pass 3 (spec drift) decide whether a
    new value is a refinement (edit) or a pivot (split). Per
    `inquiry-workbench-rework.md` §9.1. */
export type FieldSource =
  | "stated"      // client said this explicitly in a message
  | "inferred"    // AI inferred from context with high confidence
  | "manual"      // user typed it in
  | "guessed";    // AI guessed (low confidence — surface as a suggestion)

export type SpecSourceEntry = {
  source: FieldSource;
  /** 0–1. Below 0.5 → renders as a question instead of a value. */
  confidence: number;
  /** Which Conversation message produced this value, when known. */
  messageId?: string;
  updatedAt: string;
};

/** A gap the AI has detected — a field it thinks should be filled but
    isn't, with a pre-drafted question. Mode (`pro` / `private`) is
    inherited from the contact's `tradeMode`. */
export type OpenQuestion = {
  id: string;
  fieldPath: string;
  question: string;
  mode: "pro" | "private";
  addedAt: string;
};

/** External reference URL — Pinterest, Instagram, jeweler's site, eBay
    listing. Both clients (often) and users (occasionally) paste these
    as inspirations or competitive references. Per
    `inquiry-workbench-rework.md` §9.4. */
export type ReferenceLink = {
  url: string;
  title?: string;            // og:title or user-supplied
  thumbnailUrl?: string;     // og:image
  addedAt: string;
  addedBy: "client" | "user";
};

export type Ticket = {
  id: string;
  inquiryId: string;
  position: number;
  /** Optional position/slot label — used primarily for jewel tickets:
      "Center", "Side 1", "Halo row". Plain source/sell tickets usually leave
      this undefined. */
  label?: string;
  /** Kind discriminator. Optional for back-compat; undefined ⇒ "stone". */
  kind?: TicketKind;
  /* ─── Stone fields (kind === "stone" or undefined) ─── */
  lotType: LotType;
  stoneType: StoneType;
  spec: ItemSpec;
  /* ─── Jewel fields (kind === "jewel") ─── */
  jewelSpec?: JewelLineSpec;
  /* ─── Repair fields (kind === "repair") ─── */
  repairSpec?: RepairLineSpec;
  /* ─── Watch fields (kind === "watch") ─── */
  watchSpec?: WatchLineSpec;
  qty?: number;
  targetPricePerCarat?: number;
  targetTotal?: number;
  notes?: string;
  status: TicketStatus;
  /** 0–100. Computed via specQualityScore.ts using spec-norms.ts. */
  specQualityScore?: number;
  /** Attachment ids living on conversation. */
  attachmentIds?: string[];
  /** Candidates being considered for this Ticket (Inquiry detail v3 §1). */
  candidates?: Candidate[];
  createdAt: string;
  updatedAt: string;

  /* ─── Production milestone (Pass 2 kanban — 2026-05-14) ─── */
  /** Current production-pipeline milestone for this Ticket. The set of
      possible milestones varies by Ticket kind (stones get 2-dot strips,
      jewels get 6-dot, services 4-dot, etc.) — resolved at render time
      via src/data/ticket-milestones.ts. When null/undefined the Ticket
      is treated as "not in production" — no strip on the kanban card.
      Surfaces inside the In progress lane only; ignored elsewhere. */
  productionMilestone?: string;

  /* ─── AI-living spec (rework Pass 2) ─── */
  /** Per-field provenance keyed by dot-path (e.g. `"diamond.cert"`,
      `"diamond.caratMin"`, `"colored.species"`, `"jewel.metal"`).
      Populated by AI extraction + every manual edit. The UI uses this
      to show field-level chips (`stated` / `inferred` / `manual` /
      `guessed`) and to drive gap detection. */
  specSources?: Record<string, SpecSourceEntry>;
  /** Gaps the AI thinks should be filled, with pre-drafted questions
      that respect the contact's tradeMode. Surfaced via the gap chip
      on the Ticket row (`✦ 4/7 · 2 to ask`) and the Mode B Overview
      pane's "Draft questions" flow. */
  openQuestions?: OpenQuestion[];

  /* ─── References (rework Pass 2) ─── */
  /** Free-form description from the client — "like the one her sister
      has", "want it more delicate". Renders as a quote-styled block
      below the spec. */
  referenceText?: string;
  /** External URLs the client (or user) attached. Renders as link
      cards in the matching pane. */
  referenceLinks?: ReferenceLink[];
  /** Inspiration photos — separate from cert/spec attachments which
      live on `attachmentIds`. These are mood/reference shots that
      shouldn't get bundled with technical paperwork. */
  inspirationAttachmentIds?: string[];

  /* ─── Spec drift (rework Pass 3) ─── */
  /** Set when this Ticket was created as a pivot from another. Lets
      the Inquiry timeline show the journey (round → pear → won as
      pear). Per `inquiry-workbench-rework.md` §10.2. */
  derivedFromTicketId?: string;
  /** Which entity actually executes this Ticket, when it differs from
      the parent Inquiry's entity. Locked in
      `pending-decision-cross-entity-inquiries.md` Answer A: an OJ
      retail order whose stone is sourced at BR carries one OJ Inquiry
      with a Ticket where `executingEntity: "br"`, plus an optional
      BR-side purchase Inquiry. When unset, the Ticket executes at the
      Inquiry's entity (the common case). Inline union matches
      `InquiryEntity` in `tickets-v2.ts` — kept inline to avoid the
      circular import (this file is imported by tickets-v2.ts). */
  executingEntity?: "br" | "oj" | "aa" | "aj" | "hd" | "au" | "rg" | "ad" | "vh" | "gd";

  /* ─── Per-line owner (2026-06-16) ─── */
  /** Operator who OWNS this line — a User.id (e.g. "u-dima"). DISTINCT
      from the parent Inquiry's `owner` / `assignedToUserId` (the thread
      lead) ON PURPOSE: a stone line can be owned by a trader (Ben /
      Laurent) while the ring line in the SAME Inquiry is owned by the
      atelier (Dima). Set / cleared via the shared OperatorPicker on the
      Ticket card glance + the line-detail header (placement Option C).
      The picker smart-orders the roster by this line's `kind` and scopes
      by its `executingEntity`, but anyone on the roster stays pickable.
      Persists for free inside the inquiry's embedded `data` jsonb — no
      column, no migration. Undefined = unassigned. Flows forward: a won
      line prefills the Send-to-Workshop assignee. See
      `briefs/ticket-assignee.md`. */
  ownerUserId?: string;

  /** Why this Ticket terminated, if it did. Drives history view. */
  cancelReason?: "client_pivoted" | "no_match_found" | "other";

  /* ─── Provenance (inbox-ai-deal-memory, 2026-07-06) ─── */
  /** Ordered conversation-message ids this Ticket was created/refined
      from — per-line provenance so "which part of the conversation did
      this line come from" answers at Ticket level, not only Inquiry
      level. Never fabricated: absent on legacy rows; populated by
      create-from-message flows going forward. Rides the inquiry's
      embedded `data.items[]` jsonb — no column, no migration. */
  sourceMessageIds?: string[];
};

/** Helper — resolves an item's effective kind. Back-compat default. */
export function getItemKind(item: Ticket): TicketKind {
  return item.kind ?? "stone";
}

/* ─── Default spec factory by (lotType, stoneType) ─── */

export function emptySpec(lotType: LotType, stoneType: StoneType): ItemSpec {
  if (lotType === "single") {
    if (stoneType === "colored") return { lotType, stoneType, colored: {} };
    return { lotType, stoneType, diamond: { sizingMode: "ct" } };
  }
  if (lotType === "parcel") {
    if (stoneType === "colored") return { lotType, stoneType, colored: {} };
    return { lotType, stoneType, diamond: { sizingMode: "mm" } };
  }
  if (lotType === "pair") {
    const tol: PairTolerance = {
      caratPlusMinus: 0.05,
      colorSteps: 1,
      clarityStepsMin: 1,
      clarityStepsMax: 3,
      fluoSteps: 1,
      fluoNFOnly: true,
      mmPlusMinus: 0.05,
      certLabMustMatch: true,
    };
    if (stoneType === "colored") return { lotType, stoneType, colored: {}, matchedWithin: tol };
    return { lotType, stoneType, diamond: { sizingMode: "ct" }, matchedWithin: tol };
  }
  /* layout */
  if (stoneType === "colored") return { lotType, stoneType, positions: [] };
  return { lotType, stoneType, positions: [] };
}

export function newTicket(
  inquiryId: string,
  position: number,
  lotType: LotType,
  stoneType: StoneType,
  label?: string,
  kind: TicketKind = "stone",
): Ticket {
  const now = new Date().toISOString();
  const base: Ticket = {
    id: `LI-${now.slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    inquiryId,
    position,
    label,
    kind,
    lotType,
    stoneType,
    spec: emptySpec(lotType, stoneType),
    status: "open",
    createdAt: now,
    updatedAt: now,
  };
  if (kind === "jewel") {
    base.jewelSpec = {};
  } else if (kind === "repair") {
    base.repairSpec = { urgency: "standard", stockProvided: "client" };
  } else if (kind === "watch") {
    base.watchSpec = { urgency: "standard" };
  }
  return base;
}
