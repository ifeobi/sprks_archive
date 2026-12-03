/* ═══ Storefront orders — mock webhook feed ═══
   Per brief: src/docs/briefs/inbox-pipeline-v2.md §3 (new files) and
   §7 client stories C8 (Maria K. configurator), C16 (Hartenstein HD
   Shopify), C19 (OJ Auctions close).

   Each entry here represents the normalized payload the storefront
   adapter will produce from a real webhook. The adapter lives in
   src/logic/api/storefrontAdapter.ts. The DeskStore action
   `ingestStorefrontOrder` consumes one of these and produces the
   downstream Deal + Conversation + internal-track order note.

   Sources covered:
     - shopify    → Hartenstein Diamonds (HD Shopify store)
     - custom     → OnlyJewels configurator (OJ web custom build)
     - auction    → OJ Auctions close (behaves like a storefront order)

   No PII scrubbing here because these are fabricated. Real orders will
   come in via POST webhook in Phase B. */

import type { Brand } from "@/ui/tokens";
import { formatMoney } from "@/lib/format";

/* ─── Order source ─── */
export type StorefrontSource = "shopify" | "custom" | "auction";

/* ─── Normalized line item ─── */
export type StorefrontLineItem = {
  /** Stable sku / style code on the storefront side (e.g. HD-R-EB-0200-PT). */
  sku: string;
  /** Human-readable title shown to the client at checkout. */
  title: string;
  qty: number;
  /** Unit price in the order currency. Value + currency live at the top
      of StorefrontOrder because storefronts lock currency per order. */
  unitPrice: number;
  /** Optional configurator spec blob — stone, metal, size, engraving, etc.
      For HD Shopify orders this is empty. For OJ configurator it carries
      the full payload (diamond spec, mounting sku, finger size, etc.). */
  spec?: Record<string, string | number>;
};

/* ─── Normalized contact payload ─── */
export type StorefrontContact = {
  /** Primary matching key. Contacts are matched by email in Phase 7. */
  email: string;
  name?: string;
  phone?: string;
  city?: string;
  country?: string;
  /** Language code from the browser / checkout — used to preselect the
      outbound reply language when the seller first follows up. */
  lang?: string;
};

/* ─── Normalized order payload (what the adapter emits) ─── */
export type StorefrontOrder = {
  /** External id from the storefront (Shopify order number, configurator
      submission id, auction lot+bid id, etc.). Unique per source. */
  externalId: string;
  source: StorefrontSource;
  brand: Brand;
  placedAt: string; // ISO
  /** Total order value (sum of items). Kept as a number for the adapter;
      the Deal-side normalizes to the "€1,040" display string. */
  totalValue: number;
  currency: "EUR" | "USD" | "GBP" | "AED";
  contact: StorefrontContact;
  items: StorefrontLineItem[];
  /** Free-form storefront note (e.g. gift message, allergy note). */
  note?: string;
};

/* ─── Seed feed ───
   Real values: Hartenstein Eternity Band €1,040 (C16), Maria K. eternity
   band configurator €2,740 (C8), OJ Auction close 0.92ct F VS1 €3,280
   (C19). These match the story prompts in the v2 brief. */

const hoursAgo = (n: number): string =>
  new Date(Date.now() - n * 3600000).toISOString();
const daysAgo = (n: number): string =>
  new Date(Date.now() - n * 86400000).toISOString();

export const storefrontOrdersData: StorefrontOrder[] = [
  /* C16 — Hartenstein Diamonds Shopify order */
  {
    externalId: "HD-1042",
    source: "shopify",
    brand: "HD",
    placedAt: hoursAgo(2),
    totalValue: 1040,
    currency: "EUR",
    contact: {
      email: "redacted@example.invalid",
      name: "Elsa Berg",
      city: "Malmö",
      country: "SE",
      lang: "en",
    },
    items: [
      {
        sku: "HD-EB-02-PT",
        title: "Eternity band · 0,20 ct total · platinum · size 54",
        qty: 1,
        unitPrice: 1040,
        spec: { stones: "0,20ct tw", metal: "PT950", size: "54" },
      },
    ],
    note: "Anniversary gift — please ship by Friday.",
  },

  /* C8 — Maria K. configurator order at OJ */
  {
    externalId: "OJ-CFG-2317",
    source: "custom",
    brand: "OJ",
    placedAt: hoursAgo(5),
    totalValue: 2740,
    currency: "EUR",
    contact: {
      email: "redacted@example.invalid",
      name: "Maria K.",
      city: "Düsseldorf",
      country: "DE",
      lang: "de",
    },
    items: [
      {
        sku: "OJ-CFG-ETERNITY-PT",
        title: "Custom eternity band · 0,71 ct tw · platinum · size 52",
        qty: 1,
        unitPrice: 2740,
        spec: {
          stones: "0,71ct tw (round 0,04ct × 18)",
          metal: "PT950",
          size: "52",
          finish: "milgrain",
          engraving: "M & J — 12.06.2026",
        },
      },
    ],
  },

  /* C19 — OJ Auctions lot close */
  {
    externalId: "OJA-LOT-048-BID-914",
    source: "auction",
    brand: "OJ",
    placedAt: daysAgo(1),
    totalValue: 3280,
    currency: "EUR",
    contact: {
      email: "redacted@example.invalid",
      name: "Jo Ferrari",
      city: "Milan",
      country: "IT",
      lang: "it",
    },
    items: [
      {
        sku: "OJA-RBC-092-F-VS1",
        title: "0,92 ct · Round Brilliant · F · VS1 · GIA 2215089347",
        qty: 1,
        unitPrice: 3280,
        spec: {
          carat: "0,92",
          shape: "Round",
          color: "F",
          clarity: "VS1",
          cert: "GIA 2215089347",
        },
      },
    ],
    note: "Auction Lot 048 · closing price €3,280 · winner settled instantly.",
  },
];

/** Pretty-print a single order line for internal-track seeded notes. */
export function formatOrderLine(it: StorefrontLineItem): string {
  const qty = it.qty > 1 ? `${it.qty}× ` : "";
  return `${qty}${it.title}`;
}

/** Build the internal-track note body for a storefront order ingestion.
    Kept here rather than in the reducer so both the adapter and the
    store can emit identical notes when we replay orders in tests. */
export function formatOrderNote(order: StorefrontOrder): string {
  const lines = order.items.map((it) => `  • ${formatOrderLine(it)}`).join("\n");
  const money =
    order.currency === "EUR"
      ? formatMoney(order.totalValue, "EUR")
      : formatMoney(order.totalValue, "USD");
  const src =
    order.source === "shopify"
      ? "Shopify"
      : order.source === "custom"
      ? "configurator"
      : "auction";
  const header = `${order.brand} ${src} order ${order.externalId} — ${money}`;
  const footer = order.note ? `\nNote: ${order.note}` : "";
  return `${header}\n${lines}${footer}`;
}
