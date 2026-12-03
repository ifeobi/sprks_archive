/* Phase A mock data. Phase B: replace with API endpoint. */
/* ═══ AUCTIONS — OJ auction lot data ═══
   Lots can come from: Catalog (piece-based, reproducible), Jewels Stock
   (unique pieces), or Client Consignment (items given to us for sale). */

export type AuctionStatus = "upcoming" | "active" | "ending" | "closed" | "cancelled";

export type Bid = {
  bidder: string;
  flag: string;
  amount: number;
  time: string;
};

export type AuctionSettlement = {
  winner: string;
  winnerFlag: string;
  hammerPrice: number;
  buyerPremium: number;         // percentage (e.g. 15)
  buyerPremiumAmount: number;
  totalDue: number;
  invoiceId?: string;
  invoiceDate?: string;
  paymentStatus: "pending" | "partial" | "paid";
  paymentDate?: string;
  shippingStatus: "pending" | "shipped" | "delivered";
  shippingCarrier?: string;
  trackingNumber?: string;
  commissionRate: number;       // 0 for stock, percentage for consignment
  commissionAmount: number;
  netToOj: number;
};

export type AuctionLot = {
  id: string;
  title: string;
  description: string;
  category: string;
  metal: string;
  stones?: string;
  reserve: number;
  startingBid: number;
  currentBid: number;
  bidCount: number;
  status: AuctionStatus;
  platform: string;
  startDate: string;
  endDate: string;
  timeRemaining?: string;
  source: "stock" | "collection" | "consignment";
  sourceId?: string;
  jewelsStockId?: string;
  consignor?: string;
  bids: Bid[];
  settlement?: AuctionSettlement;

  /* ── Auction-foundation fields (migration 0144). All optional so the
     existing seed + UI keep working; the engine (S4) populates them.
     The repo maps reserve↔reserve_price, startingBid↔start_bid,
     currentBid↔current_bid, bidCount↔total_bids to real columns. ── */
  legacyId?: string;                 // Mongo _id (import bridge)
  auctionId?: string;                // parent auctions.id (uuid)
  lotNo?: number;
  sku?: string;
  slug?: string;
  /* Three distinct source links — exactly one set, matching `source`. */
  stockStoneId?: string;             // source='stock' → stones.id (uuid)
  catalogPieceId?: string;           // source='collection' → catalog_pieces.id (text)
  consignorSubmissionId?: string;    // source='consignment' → consignor_submissions.id (uuid)
  /* Bid-engine timing (precise — the seed's startDate/endDate stay for display). */
  startAt?: string;
  endAt?: string;
  minGapBetweenBids?: number;
  estimatedMin?: number;
  estimatedMax?: number;
  /* Anti-snipe lifecycle. */
  originalEndAt?: string;
  lastExtendedAt?: string;
  extendedCount?: number;
  closedAt?: string;
  /* Result / winner. */
  winnerBidId?: string;
  winnerContactId?: string;
  winnerBidAmount?: number;
  result?: AuctionLotResult;
  withdrawnAt?: string;
  withdrawnReason?: string;
  /* Consignment settlement inputs (snapshot at assignment). */
  consignerRate?: number;
  extraFees?: number;
  viewCount?: number;
};

export type AuctionLotResult =
  | "sold"
  | "not_sold"
  | "reserve_not_met"
  | "cancelled"
  | "sold_second_chance"
  | "withdrawn";

export const STATUS_PILL: Record<AuctionStatus, { tone: "green" | "orange" | "red" | "blue" | "gray"; label: string }> = {
  upcoming: { tone: "blue", label: "Upcoming" },
  active: { tone: "green", label: "Active" },
  ending: { tone: "orange", label: "Ending Soon" },
  closed: { tone: "gray", label: "Closed" },
  cancelled: { tone: "red", label: "Cancelled" },
};

export const auctionLots: AuctionLot[] = [
  {
    id: "AUC-001",
    title: "Art Deco Emerald Ring",
    description: "1.03ct natural Colombian emerald set in platinum Art Deco mount with 22 round brilliant melee. GIA certified emerald, excellent transparency.",
    category: "Ring",
    metal: "PT",
    stones: "1.03ct Emerald + 22 melee",
    reserve: 3800,
    startingBid: 2500,
    currentBid: 4100,
    bidCount: 14,
    status: "ending",
    platform: "onlyjewels.com",
    startDate: "2026-04-06",
    endDate: "2026-04-13",
    timeRemaining: "6h 24m",
    source: "stock",
    jewelsStockId: "JW-002",
    bids: [
      { bidder: "Sophie L.", flag: "\u{1F1EB}\u{1F1F7}", amount: 4100, time: "2h ago" },
      { bidder: "Anonymous", flag: "\u{1F1EC}\u{1F1E7}", amount: 3900, time: "5h ago" },
      { bidder: "Sophie L.", flag: "\u{1F1EB}\u{1F1F7}", amount: 3600, time: "1d ago" },
      { bidder: "Collector_88", flag: "\u{1F1FA}\u{1F1F8}", amount: 3200, time: "2d ago" },
      { bidder: "Anonymous", flag: "\u{1F1EC}\u{1F1E7}", amount: 2800, time: "3d ago" },
    ],
  },
  {
    id: "AUC-002",
    title: "Signed Cartier Love Bracelet 18K Rose",
    description: "Cartier Love bracelet in 18K rose gold, size 17. Complete with box, papers, screwdriver. Excellent condition, minimal wear.",
    category: "Bracelet",
    metal: "18R",
    reserve: 5200,
    startingBid: 4000,
    currentBid: 5800,
    bidCount: 22,
    status: "active",
    platform: "onlyjewels.com",
    startDate: "2026-04-10",
    endDate: "2026-04-17",
    timeRemaining: "4d 12h",
    source: "consignment",
    consignor: "Estate of Mme Dupont",
    bids: [
      { bidder: "ParisLuxe", flag: "\u{1F1EB}\u{1F1F7}", amount: 5800, time: "4h ago" },
      { bidder: "VintageJewels", flag: "\u{1F1E9}\u{1F1EA}", amount: 5500, time: "8h ago" },
      { bidder: "ParisLuxe", flag: "\u{1F1EB}\u{1F1F7}", amount: 5200, time: "1d ago" },
    ],
  },
  {
    id: "AUC-003",
    title: "Fancy Yellow Cushion Diamond 3.02ct",
    description: "3.02ct Fancy Yellow Cushion Modified Brilliant, VS2 clarity. GIA certified. Set in a custom 18K yellow gold solitaire ring. Intense saturation.",
    category: "Ring",
    metal: "18Y",
    stones: "3.02ct Fancy Yellow Cushion VS2",
    reserve: 18000,
    startingBid: 12000,
    currentBid: 15200,
    bidCount: 8,
    status: "active",
    platform: "onlyjewels.com",
    startDate: "2026-04-08",
    endDate: "2026-04-15",
    timeRemaining: "2d 6h",
    source: "stock",
    bids: [
      { bidder: "Tatiana V.", flag: "\u{1F1EE}\u{1F1F1}", amount: 15200, time: "6h ago" },
      { bidder: "DiamondHouse", flag: "\u{1F1E6}\u{1F1EA}", amount: 14000, time: "1d ago" },
      { bidder: "Tatiana V.", flag: "\u{1F1EE}\u{1F1F1}", amount: 13500, time: "2d ago" },
    ],
  },
  {
    id: "AUC-004",
    title: "Micro-Pav\u00E9 Halo Pendant \u2014 From Collection",
    description: "From the Essentials collection. 0.70ct Round center stone, 28 melee in micro-pav\u00E9 halo setting. 18K white gold, 18\" chain.",
    category: "Pendant",
    metal: "18W",
    stones: "0.70ct Round + 28 melee",
    reserve: 1800,
    startingBid: 1200,
    currentBid: 1200,
    bidCount: 0,
    status: "upcoming",
    platform: "ajediam.com",
    startDate: "2026-04-15",
    endDate: "2026-04-22",
    source: "collection",
    sourceId: "MDL-002",
    bids: [],
  },
  {
    id: "AUC-005",
    title: "Victorian Pearl & Diamond Brooch",
    description: "Antique Victorian brooch circa 1880. Natural pearl center surrounded by old mine cut diamonds. Gold and silver mount. Estate consignment.",
    category: "Brooch",
    metal: "Gold/Silver",
    stones: "Natural pearl + old mine cuts",
    reserve: 2200,
    startingBid: 1500,
    currentBid: 2800,
    bidCount: 11,
    status: "closed",
    platform: "onlyjewels.com",
    startDate: "2026-03-25",
    endDate: "2026-04-01",
    source: "consignment",
    consignor: "Antwerp Estate Collection",
    bids: [
      { bidder: "MuseumBuyer", flag: "\u{1F1F3}\u{1F1F1}", amount: 2800, time: "12d ago" },
      { bidder: "VintageJewels", flag: "\u{1F1E9}\u{1F1EA}", amount: 2600, time: "12d ago" },
      { bidder: "MuseumBuyer", flag: "\u{1F1F3}\u{1F1F1}", amount: 2400, time: "13d ago" },
    ],
    settlement: {
      winner: "MuseumBuyer",
      winnerFlag: "\u{1F1F3}\u{1F1F1}",
      hammerPrice: 2800,
      buyerPremium: 15,
      buyerPremiumAmount: 420,
      totalDue: 3220,
      invoiceId: "INV26-0087",
      invoiceDate: "2026-04-02",
      paymentStatus: "paid",
      paymentDate: "2026-04-05",
      shippingStatus: "shipped",
      shippingCarrier: "FedEx",
      trackingNumber: "7489 2031 4856",
      commissionRate: 20,
      commissionAmount: 560,
      netToOj: 2240,
    },
  },
  {
    id: "AUC-006",
    title: "5.00ctw Tennis Bracelet 18K White",
    description: "42 round brilliant diamonds totaling 5.00ctw, F-G VS, set in 18K white gold. Handmade by Antwerp Ateliers. From the Essentials collection.",
    category: "Bracelet",
    metal: "18W",
    stones: "42\u00D70.12ct FG VS (5.00ctw)",
    reserve: 5500,
    startingBid: 4000,
    currentBid: 4000,
    bidCount: 0,
    status: "upcoming",
    platform: "onlyjewels.com",
    startDate: "2026-04-20",
    endDate: "2026-04-27",
    source: "stock",
    jewelsStockId: "JW-005",
    bids: [],
  },
  {
    id: "AUC-007",
    title: "Sapphire & Diamond Cluster Earrings",
    description: "Pair of cluster earrings featuring 2 oval Ceylon sapphires totaling 2.40ct surrounded by 24 round brilliant diamonds. 18K white gold, omega backs.",
    category: "Earrings",
    metal: "18W",
    stones: "2\u00D71.20ct Ceylon Sapphire + 24 melee",
    reserve: 4200,
    startingBid: 3000,
    currentBid: 4600,
    bidCount: 9,
    status: "closed",
    platform: "onlyjewels.com",
    startDate: "2026-03-20",
    endDate: "2026-03-27",
    source: "stock",
    jewelsStockId: "JW-009",
    bids: [
      { bidder: "Lena K.", flag: "\u{1F1E8}\u{1F1ED}", amount: 4600, time: "17d ago" },
      { bidder: "BlueStar", flag: "\u{1F1EC}\u{1F1E7}", amount: 4400, time: "17d ago" },
      { bidder: "Lena K.", flag: "\u{1F1E8}\u{1F1ED}", amount: 4100, time: "18d ago" },
      { bidder: "BlueStar", flag: "\u{1F1EC}\u{1F1E7}", amount: 3800, time: "19d ago" },
    ],
    settlement: {
      winner: "Lena K.",
      winnerFlag: "\u{1F1E8}\u{1F1ED}",
      hammerPrice: 4600,
      buyerPremium: 15,
      buyerPremiumAmount: 690,
      totalDue: 5290,
      invoiceId: "INV26-0074",
      invoiceDate: "2026-03-28",
      paymentStatus: "paid",
      paymentDate: "2026-03-31",
      shippingStatus: "delivered",
      shippingCarrier: "DHL Express",
      trackingNumber: "1234 5678 9012",
      commissionRate: 0,
      commissionAmount: 0,
      netToOj: 4600,
    },
  },
  {
    id: "AUC-008",
    title: "Pair of Colombian Emerald Drops",
    description: "Matched pair of pear-shaped Colombian emeralds, 3.18ctw total. Minor garden, vivid green. GRS certified with origin report. Ideal for earring conversion.",
    category: "Loose Stones",
    metal: "\u2014",
    stones: "2\u00D71.59ct Colombian Emerald Pear",
    reserve: 8500,
    startingBid: 6000,
    currentBid: 9200,
    bidCount: 16,
    status: "active",
    platform: "onlyjewels.com",
    startDate: "2026-04-09",
    endDate: "2026-04-16",
    timeRemaining: "3d 2h",
    source: "consignment",
    consignor: "Bogot\u00E1 Gem House",
    bids: [
      { bidder: "GemCollector_EU", flag: "\u{1F1E9}\u{1F1EA}", amount: 9200, time: "3h ago" },
      { bidder: "Oleg P.", flag: "\u{1F1E7}\u{1F1EA}", amount: 8800, time: "8h ago" },
      { bidder: "GemCollector_EU", flag: "\u{1F1E9}\u{1F1EA}", amount: 8200, time: "1d ago" },
      { bidder: "SophieAntwerp", flag: "\u{1F1E7}\u{1F1EA}", amount: 7500, time: "2d ago" },
    ],
  },
  {
    id: "AUC-009",
    title: "Platinum Diamond Pendant \u2014 1.50ct",
    description: "Custom Antwerp Ateliers piece. 1.50ct round brilliant E VVS1 set in platinum bezel with 20\u2033 cable chain. Originally from the Essentials collection.",
    category: "Pendant",
    metal: "PT",
    stones: "1.50ct Round E VVS1",
    reserve: 12000,
    startingBid: 9000,
    currentBid: 14800,
    bidCount: 19,
    status: "closed",
    platform: "ajediam.com",
    startDate: "2026-03-15",
    endDate: "2026-03-22",
    source: "collection",
    sourceId: "MDL-003",
    bids: [
      { bidder: "Maria V.", flag: "\u{1F1EE}\u{1F1F9}", amount: 14800, time: "22d ago" },
      { bidder: "DiamondLover", flag: "\u{1F1FA}\u{1F1F8}", amount: 14200, time: "22d ago" },
      { bidder: "Maria V.", flag: "\u{1F1EE}\u{1F1F9}", amount: 13500, time: "23d ago" },
      { bidder: "DiamondLover", flag: "\u{1F1FA}\u{1F1F8}", amount: 12800, time: "23d ago" },
      { bidder: "AntiquesGeneva", flag: "\u{1F1E8}\u{1F1ED}", amount: 11000, time: "25d ago" },
    ],
    settlement: {
      winner: "Maria V.",
      winnerFlag: "\u{1F1EE}\u{1F1F9}",
      hammerPrice: 14800,
      buyerPremium: 15,
      buyerPremiumAmount: 2220,
      totalDue: 17020,
      invoiceId: "INV26-0062",
      invoiceDate: "2026-03-23",
      paymentStatus: "paid",
      paymentDate: "2026-03-26",
      shippingStatus: "delivered",
      shippingCarrier: "Malca-Amit",
      trackingNumber: "MA26-0389",
      commissionRate: 0,
      commissionAmount: 0,
      netToOj: 14800,
    },
  },
];

/* ─── Helpers ─── */

export const activeLots = () => auctionLots.filter((l) => l.status === "active" || l.status === "ending");
export const upcomingLots = () => auctionLots.filter((l) => l.status === "upcoming");
export const closedLots = () => auctionLots.filter((l) => l.status === "closed");
export const totalActiveValue = () => activeLots().reduce((s, l) => s + l.currentBid, 0);

/* ─── Supabase mirror layer (auction_lots table) ───
   Migration: 0027_auction_lots.sql. Lots round-trip through
   auction_lots.data (jsonb) so bids + settlement carry over. */

export function mirrorAuctionLotUpsert(l: AuctionLot, onError?: (err: unknown) => void): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { upsertAuctionLot } = await import("@/lib/supabase/auctionLotsRepo");
      await upsertAuctionLot(l);
    } catch (err) {
      console.warn("[auctions] mirror upsert failed", err);
      onError?.(err);
    }
  })();
}

export function mirrorAuctionLotDelete(id: string, onError?: (err: unknown) => void): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { softDeleteAuctionLot } = await import("@/lib/supabase/auctionLotsRepo");
      await softDeleteAuctionLot(id);
    } catch (err) {
      console.warn("[auctions] mirror delete failed", err);
      onError?.(err);
    }
  })();
}

export async function fetchAuctionLotsFromSupabase(): Promise<AuctionLot[]> {
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return [];
    const { fetchAuctionLots } = await import("@/lib/supabase/auctionLotsRepo");
    return await fetchAuctionLots();
  } catch (err) {
    console.warn("[auctions] fetch failed", err);
    return [];
  }
}

export function subscribeToAuctionLotChanges(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  let unsub: (() => void) | undefined;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { subscribeToAuctionLots } = await import("@/lib/supabase/auctionLotsRepo");
      unsub = subscribeToAuctionLots(onChange);
    } catch {
      /* silent */
    }
  })();
  return () => { if (unsub) unsub(); };
}

export function nextAuctionLotId(extra: AuctionLot[] = []): string {
  /* Scan seed + already-created/live lots, else two creates in one session both
     get the same id (the seed max + 1) and the second clobbers the first. */
  let max = 0;
  for (const l of [...auctionLots, ...extra]) {
    const m = /^AUC-(\d+)$/.exec(l.id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return "AUC-" + String(max + 1).padStart(3, "0");
}

export function emptyAuctionLot(): AuctionLot {
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: "",
    title: "",
    description: "",
    category: "Ring",
    metal: "18W",
    stones: "",
    reserve: 0,
    startingBid: 0,
    currentBid: 0,
    bidCount: 0,
    status: "upcoming",
    platform: "onlyjewels.com",
    startDate: today,
    endDate: today,
    source: "stock",
    bids: [],
  };
}

/* ═══════════════════════════════════════════════════════════════════
   AUCTION FOUNDATION ENTITIES (migration 0144)
   Mihai's Mongoose schemas ported as SPRKS types. Each maps 1:1 to its
   Postgres table's hoisted columns (camelCase); rich fields ride in the
   row's `data` jsonb and the repo merges them on read. Bidders +
   consignors are SPRKS Contacts (contactId), never a parallel record.
   ═══════════════════════════════════════════════════════════════════ */

export type BuyerPremiumTier = { upTo: number | null; rate: number };

export type AuctionSettings = {
  vatPercentage: number;
  invoicePrefix: string;
  paymentDueDays: number;
  buyerPremiumTiers: BuyerPremiumTier[];
  consignerRates?: { individual: number; company: number };
};

/* One bracket of the EDITABLE bid-increment ladder (migration 0145
   auction_increment_tiers). A row applies when price >= minAmount and below
   the next bracket's minAmount. auctionId null = the global default ladder;
   a per-auction row overrides the global one for that auction. Locked decision
   (Ben 2026-06-18): tiered ladder, NOT a flat €100. */
export type BidIncrementTier = {
  id?: string;
  auctionId?: string | null;
  minAmount: number;
  increment: number;
};

export type AuctionCurator = {
  name: string;
  email: string;
  phone?: string;
  specialization?: string;
  image?: string;
};

export type AuctionLocationPeriod = {
  locationId: string;
  fromDate: string;
  toDate: string;
};

export type AuctionEventStatus = "upcoming" | "active" | "ended" | "inactive" | "cancelled";

/* The auction EVENT — parent of every lot. */
export type Auction = {
  id: string;
  legacyId?: string;
  auctionNo?: number;
  name: string;
  slug?: string;
  status: AuctionEventStatus;
  startAt?: string;
  endAt?: string;
  description?: string;
  imageThumbnail?: string;
  imageHero?: string;
  cataloguePdfUrl?: string;
  backgroundColor?: string;
  curator?: AuctionCurator;
  locationSchedule?: AuctionLocationPeriod[];
  settings?: AuctionSettings | null;
  totalLots?: number;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

export type AuctionBidStatus = "active" | "outbid" | "winning" | "won" | "lost" | "setup";

export type AuctionBid = {
  id: string;
  legacyId?: string;
  auctionId?: string;
  lotId: string;
  bidderContactId?: string;
  bidAmount: number;
  status: AuctionBidStatus;
  isAutoBid?: boolean;
  maxAutoBidAmount?: number;
  bidderCountryCode?: string;
  ipAddress?: string;
  expiresAt?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

export type VatTreatment = "b2c" | "b2b_reverse_charge" | "b2b_non_eu" | "b2b_invalid_vat";
export type AuctionPurchaseStatus =
  | "awaiting_funds" | "partially_paid" | "paid" | "expired"
  | "cancelled" | "refunded" | "partially_refunded" | "failed";
export type AuctionInvoiceStatus = "none" | "proforma_generated" | "final_generated";
export type AuctionFulfillmentStatus =
  | "none" | "awaiting_arrangement" | "pickup_pending"
  | "shipping_pending" | "shipped" | "delivered";

/* Won-lots invoice / buyer obligation. Buyer = a Contact. */
export type AuctionPurchase = {
  id: string;
  legacyId?: string;
  purchaseNo?: number;
  auctionId?: string;
  buyerContactId?: string;
  orderId?: string;
  documentId?: string;
  lotIds: string[];
  isSecondChance?: boolean;
  hammerPrice?: number;
  buyerPremium?: number;
  vatRatePercent?: number;
  vatAmount?: number;
  vatTreatment?: VatTreatment;
  buyerType?: "individual" | "company";
  buyerVatNumber?: string;
  totalAmount?: number;
  finalPrice?: number;
  amountReceived?: number;
  amountRemaining?: number;
  currency?: string;
  status: AuctionPurchaseStatus;
  invoiceStatus?: AuctionInvoiceStatus;
  fulfillmentStatus?: AuctionFulfillmentStatus;
  reviewStatus?: "ok" | "needs_review";
  dueAt?: string;
  paidAt?: string;
  expiredAt?: string;
  cancelledAt?: string;
  // How the buyer paid (migration 0157). Null for an as-yet-uncollected lot; "card"
  // for a Stripe collection; the rest are operator-recorded manual receipts.
  paymentMethod?: "card" | "bank_transfer" | "cash" | "cheque" | "other";
  paymentReference?: string;
  // Stripe + booking fields (migration 0145, owned by lane S5 payments).
  stripePaymentIntentId?: string;
  stripeChargeId?: string;
  stripeFee?: number;        // the REAL processing fee (Mihai never fetched it)
  netReceived?: number;
  amountRefunded?: number;
  refundedAt?: string;
  /* In-flight buyer-refund amount — set BEFORE the consignor clawbacks post and
     cleared once the refund is finalised (amountRefunded written). Its presence
     marks a refund that may be PARTIALLY posted: computeRefundClawback reads it
     to allow an idempotent RESUME — re-posting the same lines, pinned to this
     exact amount — instead of dead-ending when an already-clawed settlement has
     flipped to "disputed". Rides in the `data` jsonb blob (no dedicated column). */
  refundSettling?: number | null;
  journalPostedAt?: string;     // buyer-payment booked to the ledger
  feeJournalPostedAt?: string;  // Stripe fee booked to the ledger
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

export type AuctionBidderOfferStatus = "pending" | "accepted" | "expired" | "declined";

/* Second-chance offer to the runner-up. */
export type AuctionBidderOffer = {
  id: string;
  legacyId?: string;
  originalPurchaseId?: string;
  newPurchaseId?: string;
  auctionId?: string;
  bidderContactId?: string;
  lotIds: string[];
  totalAmount: number;
  email?: string;
  offerToken: string;
  status: AuctionBidderOfferStatus;
  expiresAt: string;
  acceptedAt?: string;
  rejectedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

/* The full `iban` is NEVER persisted here once S6's encryption is in play —
   it's stored encrypted at rest (migration 0145) and the app keeps only the
   masked `ibanMasked` hint in this jsonb for display. `iban` stays optional
   for transient/import use. */
export type PayoutBank = { accountHolder?: string; iban?: string; ibanMasked?: string; swift?: string; bankName?: string };
export type ConsignorProfileStatus = "approved" | "suspended";

/* Bank / VAT / default-rate, keyed to a Contact. The consignor IS a Contact. */
export type ConsignorProfile = {
  id: string;
  legacyId?: string;
  contactId: string;
  type?: "individual" | "company";
  status: ConsignorProfileStatus;
  defaultRate?: number;
  vatNumber?: string;
  taxId?: string;
  notes?: string;
  payoutBank?: PayoutBank;             // IBAN encrypted at rest by S6
  /* Display snapshot (also on the Contact) — cached here so the pipeline can
     label rows without a Contact fetch. Rides in data jsonb. */
  fullName?: string;
  companyName?: string;
  email?: string;
  phone?: string;
  city?: string;
  country?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

export type ConsignorSubmissionStatus =
  | "submitted" | "approved" | "rejected" | "edit_requested" | "scheduled" | "listed";

/* One item a consignor submits for an auction; links to the lot it became. */
export type ConsignorSubmission = {
  id: string;
  legacyId?: string;
  consignorContactId?: string;
  consignorProfileId?: string;
  batchId?: string;
  title: string;
  status: ConsignorSubmissionStatus;
  category?: string;
  expectedPrice?: number;
  priceCurrency?: string;
  estimatedMin?: number;
  estimatedMax?: number;
  reservePrice?: number;
  startBid?: number;
  consignerRate?: number;
  auctionId?: string;
  auctionLotId?: string;
  consignmentAgreementId?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

export type ConsignmentAgreementStatus = "draft" | "sent" | "signed" | "cancelled";

/* The signed consignment contract for a batch. PDF → a SPRKS document. */
export type ConsignmentAgreement = {
  id: string;
  legacyId?: string;
  agreementNumber?: string;
  consignorContactId?: string;
  consignorProfileId?: string;
  auctionId?: string;
  documentId?: string;
  batchId?: string;
  submissionIds: string[];
  lotIds: string[];
  consignerRate?: number;
  vatPercentage?: number;
  currency?: string;
  status: ConsignmentAgreementStatus;
  emailSentAt?: string;
  emailSentTo?: string;
  signedAt?: string;
  signedMethod?: string;             // 'e_signature' | 'e_signature_in_person' (was click_accept)
  signedFromIp?: string;
  /* Real e-signature trail (slice S6) — these ride in the row's data jsonb,
     so no schema column is needed; the repo round-trips them. */
  signingToken?: string;             // unguessable token gating the public /sign route
  documentHash?: string;             // SHA-256 of the canonical signable content
  signature?: SignatureTrail;        // the captured signature + audit record
  agreementPayload?: AgreementPayloadSnapshot; // frozen render payload (PDF + re-hash)
  generatedBy?: string;
  generatedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

/* The captured e-signature + its audit trail. Stored on the agreement's data
   jsonb. A real e-signature record: intent (consent), identity (signer +
   email), integrity (documentHash), and audit (ip / userAgent / timestamp). */
export type SignatureTrail = {
  signerName: string;
  signerEmail?: string;
  method: "e_signature" | "e_signature_in_person";
  signatureImage?: string;           // PNG data-URL of the drawn signature
  typedName?: string;                // when typed rather than drawn
  consentText: string;               // the exact consent statement agreed to
  documentHash: string;              // SHA-256 of the signed content (integrity anchor)
  signedAt: string;                  // ISO timestamp (server-stamped)
  ip?: string;                       // server-stamped
  userAgent?: string;                // server-stamped
};

/* Frozen snapshot of what the agreement PDF renders from — kept so the PDF
   re-renders identically and the signable hash is reproducible. Mirrors the
   S3 ConsignmentAgreementPayload field set (kept loose to avoid a hard import
   cycle into the PDF module). */
export type AgreementPayloadSnapshot = {
  agreementNumber: string;
  issuedAt: string;
  auctionName: string;
  auctionStartDate?: string | null;
  auctionEndDate?: string | null;
  currency: "EUR" | "USD" | "GBP" | "AED";
  commissionRate: number;
  vatPercentage: number;
  consignor: { type: string; fullName: string; companyName?: string; addressLines: string[]; email: string; phone?: string };
  auctionHouse: { name: string; addressLines: string[]; email?: string; phone?: string; vatNumber?: string };
  items: Array<{ lotNumber?: number | string | null; title: string; estimatedMin: number; estimatedMax: number; reservePrice: number; startBid: number }>;
  termsText?: string[];
};

export type ConsignorApplicationStatus = "submitted" | "approved" | "rejected";

/* The entry gate — a would-be consignor applies; on approve a Contact (role
   Supplier) + a consignor profile are created. Schema: 0146. */
export type ConsignorApplication = {
  id: string;
  legacyId?: string;
  contactId?: string;                // set on approval
  consignorProfileId?: string;       // set on approval
  type?: "individual" | "company";
  fullName: string;
  email: string;
  phone?: string;
  companyName?: string;
  pitch?: string;                    // free-text "what you'd like to consign" (public intake)
  addressLine1?: string;
  city?: string;
  country?: string;
  status: ConsignorApplicationStatus;
  defaultRate?: number;              // commission % set on approve
  adminNote?: string;
  vatNumber?: string;
  taxId?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

export type ConsignorSettlementStatus = "draft" | "issued" | "paid" | "disputed" | "cancelled";

export type SettlementLotLine = {
  lotId: string;
  submissionId?: string;
  lotNumber?: number;
  title?: string;
  hammer: number;
  commissionRate: number;
  commissionAmount: number;
  extraFees: number;
  netPayout: number;
  purchaseId?: string;
  purchasePaidAt?: string | null;
  resultType?: string;
};

/* Payout statement per consignor per auction. PDF → a SPRKS document. */
export type ConsignorSettlement = {
  id: string;
  legacyId?: string;
  settlementNumber?: string;
  consignorContactId?: string;
  consignorProfileId?: string;
  auctionId?: string;
  documentId?: string;
  currency?: string;
  totalHammer: number;
  totalCommission: number;
  totalExtraFees: number;
  totalVatOnCommission: number;
  totalPayout: number;
  payoutBank?: PayoutBank;             // IBAN encrypted at rest by S6
  status: ConsignorSettlementStatus;
  issuedAt?: string;
  paidAt?: string;
  paidBy?: string;
  paymentReference?: string;
  paymentMethod?: string;
  emailSentAt?: string;
  emailSentTo?: string;
  generatedBy?: string;
  generatedAt?: string;
  notes?: string;
  lots?: SettlementLotLine[];
  excludedLots?: { lotId: string; reason: string }[];
  // Booking flags (migration 0145) — when the issued / paid journal entries posted.
  journalIssuedPostedAt?: string;
  journalPaidPostedAt?: string;
  // Refund-after-payout clawback (Ben 2026-06-18: receivable from consignor).
  clawbackTotal?: number;
  clawbackLastAt?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};
