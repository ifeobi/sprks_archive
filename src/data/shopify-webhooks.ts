/* ═══ Shopify webhook event log — Phase A mock ═══
   Mock data for the Site Dashboard's ShopifyHealthPanel. Represents
   webhook events that Shopify POSTs to our /webhooks/shopify/<shop>
   endpoint. The panel counts delivered vs failed by topic.

   Phase B: replaced by real webhook ingestion table in the SPRKS backend.

   Topic names are exact Shopify Admin API webhook topic strings.
   Reference: https://shopify.dev/docs/api/admin-rest/2025-01/resources/webhook */

export type WebhookStatus = "delivered" | "failed" | "retry";

/** Canonical Shopify webhook topics we subscribe to. */
export const SHOPIFY_WEBHOOK_TOPICS = [
  "orders/create",
  "orders/paid",
  "orders/fulfilled",
  "orders/cancelled",
  "products/create",
  "products/update",
  "inventory_levels/update",
  "customers/create",
] as const;

export type ShopifyWebhookTopic = (typeof SHOPIFY_WEBHOOK_TOPICS)[number];

export type ShopifyWebhookEvent = {
  id: string;
  siteCode: string;
  topic: ShopifyWebhookTopic;
  status: WebhookStatus;
  /** ISO timestamp when Shopify POSTed to our endpoint. */
  receivedAt: string;
  /** ISO timestamp when our handler acknowledged. Undefined for failed. */
  deliveredAt?: string;
  /** Number of delivery attempts. 1 for successful, higher for retries. */
  attempts: number;
  /** ISO timestamp of the next scheduled retry. Only set for "retry". */
  nextRetry?: string;
  /** Short human-readable summary of the event payload. */
  payloadSummary: string;
};

/* ─── Seed: ~30 events per Shopify site over last 24h ─── */

/* Helpers to generate realistic ISO timestamps. */
const now = new Date("2026-04-14T08:30:00Z");
const iso = (minutesAgo: number) =>
  new Date(now.getTime() - minutesAgo * 60_000).toISOString();

/* Hartenstein (HD) — the flagship Shopify example. 32 events, 1 failed. */
export const shopifyWebhookEvents: ShopifyWebhookEvent[] = [
  /* ── Hartenstein recent ── */
  { id: "whk-hd-032", siteCode: "HD", topic: "orders/create",           status: "delivered", receivedAt: iso(2),    deliveredAt: iso(2),    attempts: 1, payloadSummary: "Order #1087 · €840 · E. van der Berg" },
  { id: "whk-hd-031", siteCode: "HD", topic: "orders/paid",             status: "delivered", receivedAt: iso(2),    deliveredAt: iso(2),    attempts: 1, payloadSummary: "Order #1087 · paid · Mollie" },
  { id: "whk-hd-030", siteCode: "HD", topic: "inventory_levels/update", status: "delivered", receivedAt: iso(14),   deliveredAt: iso(14),   attempts: 1, payloadSummary: "MDL-001 · 18W · qty 4 → 3" },
  { id: "whk-hd-029", siteCode: "HD", topic: "orders/fulfilled",        status: "delivered", receivedAt: iso(18),   deliveredAt: iso(18),   attempts: 1, payloadSummary: "Order #1084 · DHL tracking JD014600003" },
  { id: "whk-hd-028", siteCode: "HD", topic: "orders/create",           status: "delivered", receivedAt: iso(47),   deliveredAt: iso(47),   attempts: 1, payloadSummary: "Order #1086 · €490 · L. Wagner" },
  { id: "whk-hd-027", siteCode: "HD", topic: "orders/paid",             status: "delivered", receivedAt: iso(47),   deliveredAt: iso(47),   attempts: 1, payloadSummary: "Order #1086 · paid · Stripe" },
  { id: "whk-hd-026", siteCode: "HD", topic: "inventory_levels/update", status: "delivered", receivedAt: iso(52),   deliveredAt: iso(52),   attempts: 1, payloadSummary: "MDL-003 · 18W · qty 2 → 1" },
  { id: "whk-hd-025", siteCode: "HD", topic: "customers/create",        status: "failed",    receivedAt: iso(58),                          attempts: 3, nextRetry: iso(-33), payloadSummary: "Customer registration · anja.fischer@…" },
  { id: "whk-hd-024", siteCode: "HD", topic: "orders/create",           status: "delivered", receivedAt: iso(82),   deliveredAt: iso(82),   attempts: 1, payloadSummary: "Order #1085 · €1,260 · R. Ortiz" },
  { id: "whk-hd-023", siteCode: "HD", topic: "orders/paid",             status: "delivered", receivedAt: iso(82),   deliveredAt: iso(82),   attempts: 1, payloadSummary: "Order #1085 · paid · Klarna" },
  { id: "whk-hd-022", siteCode: "HD", topic: "products/update",         status: "delivered", receivedAt: iso(124),  deliveredAt: iso(124),  attempts: 1, payloadSummary: "MDL-002 Micro-Pavé Halo · price update" },
  { id: "whk-hd-021", siteCode: "HD", topic: "inventory_levels/update", status: "delivered", receivedAt: iso(145),  deliveredAt: iso(145),  attempts: 1, payloadSummary: "MDL-006 · bulk inventory sync · 12 SKUs" },
  { id: "whk-hd-020", siteCode: "HD", topic: "orders/fulfilled",        status: "delivered", receivedAt: iso(180),  deliveredAt: iso(180),  attempts: 1, payloadSummary: "Order #1083 · DHL tracking JD014600002" },
  { id: "whk-hd-019", siteCode: "HD", topic: "orders/create",           status: "delivered", receivedAt: iso(215),  deliveredAt: iso(215),  attempts: 1, payloadSummary: "Order #1084 · €420 · A. Fischer" },
  { id: "whk-hd-018", siteCode: "HD", topic: "orders/paid",             status: "delivered", receivedAt: iso(215),  deliveredAt: iso(215),  attempts: 1, payloadSummary: "Order #1084 · paid · Mollie" },
  { id: "whk-hd-017", siteCode: "HD", topic: "customers/create",        status: "delivered", receivedAt: iso(300),  deliveredAt: iso(301),  attempts: 1, payloadSummary: "Customer registration · lukas.wagner@…" },
  { id: "whk-hd-016", siteCode: "HD", topic: "inventory_levels/update", status: "delivered", receivedAt: iso(385),  deliveredAt: iso(385),  attempts: 1, payloadSummary: "MDL-007 · 18Y · qty 6 → 5" },
  { id: "whk-hd-015", siteCode: "HD", topic: "products/update",         status: "delivered", receivedAt: iso(420),  deliveredAt: iso(420),  attempts: 1, payloadSummary: "MDL-001 Tiffany Solitaire · description" },
  { id: "whk-hd-014", siteCode: "HD", topic: "orders/cancelled",        status: "delivered", receivedAt: iso(510),  deliveredAt: iso(510),  attempts: 1, payloadSummary: "Order #1082 · customer request · refund €620" },
  { id: "whk-hd-013", siteCode: "HD", topic: "orders/create",           status: "delivered", receivedAt: iso(605),  deliveredAt: iso(606),  attempts: 1, payloadSummary: "Order #1083 · €720 · T. Müller" },
  { id: "whk-hd-012", siteCode: "HD", topic: "orders/paid",             status: "delivered", receivedAt: iso(605),  deliveredAt: iso(606),  attempts: 1, payloadSummary: "Order #1083 · paid · iDEAL" },
  { id: "whk-hd-011", siteCode: "HD", topic: "inventory_levels/update", status: "delivered", receivedAt: iso(700),  deliveredAt: iso(700),  attempts: 1, payloadSummary: "MDL-002 · 18W · qty 3 → 2" },
  { id: "whk-hd-010", siteCode: "HD", topic: "orders/fulfilled",        status: "delivered", receivedAt: iso(815),  deliveredAt: iso(815),  attempts: 1, payloadSummary: "Order #1081 · DHL tracking JD014600001" },
  { id: "whk-hd-009", siteCode: "HD", topic: "products/create",         status: "delivered", receivedAt: iso(900),  deliveredAt: iso(900),  attempts: 1, payloadSummary: "MDL-009 Rose Gold Band · new product" },
  { id: "whk-hd-008", siteCode: "HD", topic: "orders/create",           status: "delivered", receivedAt: iso(1020), deliveredAt: iso(1020), attempts: 1, payloadSummary: "Order #1082 · €620 · anonymous" },
  { id: "whk-hd-007", siteCode: "HD", topic: "orders/paid",             status: "delivered", receivedAt: iso(1020), deliveredAt: iso(1020), attempts: 1, payloadSummary: "Order #1082 · paid · Stripe" },
  { id: "whk-hd-006", siteCode: "HD", topic: "customers/create",        status: "delivered", receivedAt: iso(1150), deliveredAt: iso(1151), attempts: 1, payloadSummary: "Customer registration · emma.vdb@…" },
  { id: "whk-hd-005", siteCode: "HD", topic: "inventory_levels/update", status: "delivered", receivedAt: iso(1210), deliveredAt: iso(1210), attempts: 1, payloadSummary: "MDL-006 · PT · qty 8 → 7" },
  { id: "whk-hd-004", siteCode: "HD", topic: "orders/create",           status: "delivered", receivedAt: iso(1295), deliveredAt: iso(1295), attempts: 1, payloadSummary: "Order #1081 · €780 · S. Hartenstein (staff)" },
  { id: "whk-hd-003", siteCode: "HD", topic: "orders/paid",             status: "delivered", receivedAt: iso(1295), deliveredAt: iso(1295), attempts: 1, payloadSummary: "Order #1081 · paid · internal" },
  { id: "whk-hd-002", siteCode: "HD", topic: "products/update",         status: "delivered", receivedAt: iso(1400), deliveredAt: iso(1400), attempts: 1, payloadSummary: "MDL-004 Signature Eternity · price update" },
  { id: "whk-hd-001", siteCode: "HD", topic: "inventory_levels/update", status: "delivered", receivedAt: iso(1440), deliveredAt: iso(1440), attempts: 1, payloadSummary: "Full catalog inventory sync · 47 SKUs" },
];

/* ─── Helpers ─── */

/** Return all events for a site, newest first. */
export function webhookEventsForSite(siteCode: string): ShopifyWebhookEvent[] {
  return shopifyWebhookEvents
    .filter((e) => e.siteCode === siteCode)
    .sort((a, b) => (a.receivedAt > b.receivedAt ? -1 : 1));
}

/** Count events grouped by topic for a site. Used by the health panel. */
export function webhookCountsByTopic(siteCode: string): Array<{
  topic: ShopifyWebhookTopic;
  delivered: number;
  failed: number;
  total: number;
}> {
  const events = webhookEventsForSite(siteCode);
  return SHOPIFY_WEBHOOK_TOPICS.map((topic) => {
    const topicEvents = events.filter((e) => e.topic === topic);
    const delivered = topicEvents.filter((e) => e.status === "delivered").length;
    const failed = topicEvents.filter((e) => e.status !== "delivered").length;
    return { topic, delivered, failed, total: topicEvents.length };
  });
}

/** Most-recent webhook timestamp for a site — for the header "last webhook" strip. */
export function mostRecentWebhookAt(siteCode: string): string | undefined {
  const events = webhookEventsForSite(siteCode);
  return events[0]?.receivedAt;
}

/** Total failed count (not retried to success yet) for a site. Drives amber state. */
export function failedWebhookCount(siteCode: string): number {
  return shopifyWebhookEvents.filter(
    (e) => e.siteCode === siteCode && e.status !== "delivered",
  ).length;
}

/** Overall webhook health for a site. */
export type WebhookHealth = "healthy" | "degraded" | "failing";
export function webhookHealthForSite(siteCode: string): WebhookHealth {
  const failed = failedWebhookCount(siteCode);
  if (failed === 0) return "healthy";
  if (failed <= 2) return "degraded";
  return "failing";
}
