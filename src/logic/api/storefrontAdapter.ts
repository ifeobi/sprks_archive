/* ═══ Storefront adapter — webhook → normalized StorefrontOrder ═══
   Per brief: src/docs/briefs/inbox-pipeline-v2.md §2 decision 9 + §4 Phase 7
   + §5 success criterion 6 ("Simulating a storefront webhook via
   ingestStorefrontOrder({brand: 'HD', ...}) creates a Deal in `confirmed`
   and opens a Conversation with an internal-track order note").

   Three source shapes currently handled:
     - shopify      (Hartenstein HD Shopify store)
     - custom       (SampleJewelryCo configurator — Maria K. path)
     - auction      (OJ Auctions close — treats the winning bid as a sale)

   Each adapter takes the raw payload shape the storefront would POST and
   returns the canonical `StorefrontOrder` shape that DeskStore's
   `ingestStorefrontOrder` consumes. Keeping the adapter purely functional
   means Phase B backend wiring only has to replace the transport layer —
   the normalized type stays identical.

   No I/O in this module. No store access. The module is a pure mapper.
   All store mutation happens in DeskStore.ingestStorefrontOrder. */

import type {
  StorefrontOrder,
  StorefrontLineItem,
  StorefrontContact,
} from "@/data/storefront-orders";
import type { Brand } from "@/ui/tokens";
import { formatMoney } from "@/lib/format";

/* ─── Raw webhook payload shapes ───
   These mirror what the real platforms send. Kept intentionally narrow —
   only the fields we need. Each adapter ignores unknown fields. */

/** Shopify order/create webhook — subset of fields we consume. */
export type ShopifyOrderWebhook = {
  /** Shopify `name` field (e.g. "#1042"). We strip the hash for externalId. */
  name: string;
  created_at: string;
  total_price: string; // decimal string, e.g. "1040.00"
  currency: "EUR" | "USD" | "GBP" | "AED";
  customer: {
    email: string;
    first_name?: string;
    last_name?: string;
    phone?: string;
    default_address?: {
      city?: string;
      country_code?: string;
    };
  };
  line_items: Array<{
    sku: string;
    title: string;
    quantity: number;
    price: string; // decimal string per-unit
    properties?: Array<{ name: string; value: string }>;
  }>;
  note?: string;
  /** Brand lives in the shop identity — we pass it explicitly on adapt
      rather than guess from the domain. */
};

/** SampleJewelryCo configurator submission — web-custom build webhook. */
export type ConfiguratorOrderWebhook = {
  submissionId: string;
  submittedAt: string;
  totalEur: number;
  contact: {
    email: string;
    name?: string;
    phone?: string;
    city?: string;
    country?: string;
    /** Browser `navigator.language` — used for outbound reply language. */
    language?: string;
  };
  /** Configurator spec — every key/value preserved as the line item's
      `spec` blob. The storefront side normalizes common fields (stones,
      metal, size, engraving, finish) but we accept any extras. */
  spec: Record<string, string | number>;
  /** SKU of the configured piece (e.g. "OJ-CFG-ETERNITY-PT"). */
  mountingSku: string;
  /** Human-friendly title shown at checkout. */
  title: string;
};

/** OJ Auctions lot-close webhook — fires when a bid wins. */
export type AuctionWinWebhook = {
  lotId: string;
  bidId: string;
  closedAt: string;
  closingPriceEur: number;
  lot: {
    sku: string;
    title: string;
    cert?: string;
    carat?: string;
    shape?: string;
    color?: string;
    clarity?: string;
  };
  winner: {
    email: string;
    name?: string;
    phone?: string;
    city?: string;
    country?: string;
    language?: string;
  };
  /** Optional internal note — auctions surface a one-liner so the seller
      sees closing context without clicking into the lot. */
  note?: string;
};

/* ─── Shopify adapter ─── */

/** Adapt a Shopify order/create webhook to the normalized order shape.
    `brand` is passed in because the adapter does not own shop identity —
    the webhook router upstream picks the right brand from the shop URL. */
export function adaptShopifyOrder(
  raw: ShopifyOrderWebhook,
  brand: Brand,
): StorefrontOrder {
  const contact: StorefrontContact = {
    email: raw.customer.email,
    name:
      [raw.customer.first_name, raw.customer.last_name]
        .filter(Boolean)
        .join(" ") || undefined,
    phone: raw.customer.phone,
    city: raw.customer.default_address?.city,
    country: raw.customer.default_address?.country_code,
    /* Shopify doesn't surface browser language in the order payload;
       we leave `lang` undefined and let the seller pick on first reply. */
  };

  const items: StorefrontLineItem[] = raw.line_items.map((li) => {
    /* Convert property list → spec blob. Shopify stores configurator-ish
       extras as `properties[]`. If none present, leave spec unset. */
    const spec = li.properties?.length
      ? Object.fromEntries(li.properties.map((p) => [p.name, p.value]))
      : undefined;
    return {
      sku: li.sku,
      title: li.title,
      qty: li.quantity,
      unitPrice: Number(li.price),
      spec,
    };
  });

  return {
    /* Shopify names look like "#1042" — strip the hash so our stable id
       doesn't double-encode the pound. */
    externalId: raw.name.replace(/^#/, ""),
    source: "shopify",
    brand,
    placedAt: raw.created_at,
    totalValue: Number(raw.total_price),
    currency: raw.currency,
    contact,
    items,
    note: raw.note,
  };
}

/* ─── Configurator adapter ─── */

/** Adapt a custom-configurator submission webhook to StorefrontOrder. */
export function adaptConfiguratorOrder(
  raw: ConfiguratorOrderWebhook,
  brand: Brand,
): StorefrontOrder {
  const contact: StorefrontContact = {
    email: raw.contact.email,
    name: raw.contact.name,
    phone: raw.contact.phone,
    city: raw.contact.city,
    country: raw.contact.country,
    lang: raw.contact.language,
  };

  const item: StorefrontLineItem = {
    sku: raw.mountingSku,
    title: raw.title,
    qty: 1,
    unitPrice: raw.totalEur,
    spec: raw.spec,
  };

  return {
    externalId: raw.submissionId,
    source: "custom",
    brand,
    placedAt: raw.submittedAt,
    totalValue: raw.totalEur,
    currency: "EUR",
    contact,
    items: [item],
  };
}

/* ─── Auction adapter ─── */

/** Adapt an OJ Auctions lot-close webhook to StorefrontOrder.
    Auctions behave like a one-item immediate sale: the winning bid is
    the final price, the lot is the line item. */
export function adaptAuctionOrder(
  raw: AuctionWinWebhook,
  brand: Brand,
): StorefrontOrder {
  const contact: StorefrontContact = {
    email: raw.winner.email,
    name: raw.winner.name,
    phone: raw.winner.phone,
    city: raw.winner.city,
    country: raw.winner.country,
    lang: raw.winner.language,
  };

  /* Flatten lot fields → spec. Cert, carat, shape, color, clarity all
     become top-level keys so the internal note can render them inline. */
  const spec: Record<string, string | number> = {};
  if (raw.lot.carat) spec.carat = raw.lot.carat;
  if (raw.lot.shape) spec.shape = raw.lot.shape;
  if (raw.lot.color) spec.color = raw.lot.color;
  if (raw.lot.clarity) spec.clarity = raw.lot.clarity;
  if (raw.lot.cert) spec.cert = raw.lot.cert;

  const item: StorefrontLineItem = {
    sku: raw.lot.sku,
    title: raw.lot.title,
    qty: 1,
    unitPrice: raw.closingPriceEur,
    spec: Object.keys(spec).length > 0 ? spec : undefined,
  };

  return {
    externalId: `${raw.lotId}-BID-${raw.bidId}`,
    source: "auction",
    brand,
    placedAt: raw.closedAt,
    totalValue: raw.closingPriceEur,
    currency: "EUR",
    contact,
    items: [item],
    note: raw.note,
  };
}

/* ─── Dispatcher ───
   Thin switch so webhook handlers don't need to know which adapter to
   call — pass the raw payload + source + brand and get back a
   StorefrontOrder. In Phase B a Nest controller calls this; in Phase A
   the InboxV2 demo trigger calls it via the store. */

export type RawStorefrontWebhook =
  | { source: "shopify"; brand: Brand; payload: ShopifyOrderWebhook }
  | { source: "custom"; brand: Brand; payload: ConfiguratorOrderWebhook }
  | { source: "auction"; brand: Brand; payload: AuctionWinWebhook };

export function adaptStorefrontWebhook(
  raw: RawStorefrontWebhook,
): StorefrontOrder {
  switch (raw.source) {
    case "shopify":
      return adaptShopifyOrder(raw.payload, raw.brand);
    case "custom":
      return adaptConfiguratorOrder(raw.payload, raw.brand);
    case "auction":
      return adaptAuctionOrder(raw.payload, raw.brand);
  }
}

/* ─── Seller-line resolution ───
   Each brand has a default storefront line. The line is what attaches to
   the Conversation — in Phase A we pick a static default per brand; in
   Phase B this becomes a routing rule (shop → line mapping in admin). */

/** Return the sellerLineId to attach to a storefront-sourced Conversation
    for a given brand. HD uses the placeholder line (owner unassigned per
    seller-lines.ts) until the Antwerp HD person is onboarded. */
export function resolveStorefrontSellerLineId(brand: Brand): string {
  switch (brand) {
    case "HD":
      /* HD Shopify → placeholder line; brief flags this as the
         unassigned-owner edge case. The Conversation is still valid —
         Ben picks it up in needs_action until reassignment. */
      return "line-hd-placeholder";
    case "OJ":
    case "AA":
    case "AU":
    case "RG":
    case "AD":
    case "VH":
      /* OJ storefront + configurator + atelier walk-ups all default to
         Asma's line (Senior seller · BR / OJ). Mira/Jun deliver via it. */
      return "line-asma-oj";
    case "AJ":
      /* Ajediam has no dedicated line yet — route to Asma's OJ line since
         Ajediam rolls up to OJ. Phase B adds a dedicated ajediam line. */
      return "line-asma-oj";
    case "BR":
      return "line-ben-br";
    case "GD":
      return "line-laurent-gd";
  }
}

/** Map a Brand to the legal Entity ("br" | "oj" | "gd") used for Deal
    bookkeeping. Mirrors WalkInDialog.brandToEntity but lives here so the
    adapter has no UI-layer imports. AA/AJ/HD all roll up to OJ. */
export function brandToEntity(b: Brand): "br" | "oj" | "gd" {
  switch (b) {
    case "BR":
      return "br";
    case "GD":
      return "gd";
    case "OJ":
    case "AA":
    case "AJ":
    case "HD":
    case "AU":
    case "RG":
    case "AD":
    case "VH":
      return "oj";
  }
}

/** Infer the Deal type for a storefront-ingested order.
    Auctions always sell loose stones → `diamond`.
    BR storefront → `diamond` (trading-floor goods).
    Everything else is finished jewelry. */
export function storefrontToDealType(
  order: StorefrontOrder,
): "diamond" | "jewelry" {
  if (order.source === "auction") return "diamond";
  if (order.brand === "BR") return "diamond";
  return "jewelry";
}

/** Format the money portion of an order as an entity-appropriate string
    (e.g. "€1,040" or "$3,280"). Used in Deal titles / previews; mirrors
    the logic in formatOrderNote so both read identically. */
export function formatOrderMoney(order: StorefrontOrder): string {
  return order.currency === "EUR"
    ? formatMoney(order.totalValue, "EUR")
    : formatMoney(order.totalValue, "USD");
}

/** Short human-friendly label for the source — shown in the Deal title
    and the internal note header. Mirrors formatOrderNote's switch. */
export function sourceLabel(order: StorefrontOrder): string {
  switch (order.source) {
    case "shopify":
      return "Shopify";
    case "custom":
      return "configurator";
    case "auction":
      return "auction";
  }
}
