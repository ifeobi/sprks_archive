/* ═══ Buy Quotes — sell_from_client output document ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §3.5 + §6.2.

   When a client offers us goods (sell_from_client ticket), we send
   them a BQ document — our offer to buy at a given price. Two render
   modes:
     - summary  — one line: "We'll purchase all 5 stones for €X total"
     - detailed — per-item breakdown like a Pro Forma

   On accept → converts to PI (Purchase Invoice) + Movement (BR
   inventory).

   Distinct from PS (Purchase Slip): PS is for we→supplier informal
   sourcing; BQ is for we→client-who-brought-us-goods. Different
   counterparty, different next-step doc. */

export type BuyQuoteStatus =
  | "draft"
  | "sent"
  | "viewed"
  | "accepted"
  | "rejected"
  | "expired";

export type BuyQuoteRenderMode = "summary" | "detailed";

export type BuyQuoteLine = {
  id: string;
  inquiryItemId?: string;     // links back to ticket item, if applicable
  description: string;        // compact shorthand of the line
  qty?: number;
  weight?: number;            // total carat
  pricePerCt?: number;
  pricePerPiece?: number;
  totalPrice: number;
  currency: "EUR" | "USD" | "GBP" | "AED";
  notes?: string;
};

export type BuyQuote = {
  id: string;
  inquiryId: string;
  draftedByUserId: string;
  status: BuyQuoteStatus;
  renderMode: BuyQuoteRenderMode;
  lines: BuyQuoteLine[];
  /** For summary mode — overrides line totals. */
  summaryTotal?: number;
  summaryCurrency?: "EUR" | "USD" | "GBP" | "AED";
  /** Client-facing intro text — drafted by seller. */
  text: string;
  expiresAt?: string;
  /** Linked outbound message id once sent. */
  sentViaMessageId?: string;
  /** Linked Document id (subtype = BQ). */
  documentId?: string;
  /** Set when accepted → creates PI + Movement. */
  convertedToPiId?: string;
  convertedAt?: string;
  createdAt: string;
  updatedAt: string;
};

export function newBuyQuote(
  inquiryId: string,
  draftedByUserId: string,
): BuyQuote {
  const now = new Date().toISOString();
  return {
    id: `BQ-${now.slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    inquiryId,
    draftedByUserId,
    status: "draft",
    renderMode: "summary",
    lines: [],
    text: "",
    createdAt: now,
    updatedAt: now,
  };
}

export function bqTotal(bq: BuyQuote): { total: number; currency: "EUR" | "USD" | "GBP" | "AED" } {
  if (bq.renderMode === "summary") {
    return {
      total: bq.summaryTotal ?? 0,
      currency: bq.summaryCurrency ?? "EUR",
    };
  }
  const total = bq.lines.reduce((sum, l) => sum + (l.totalPrice || 0), 0);
  const currency = bq.lines[0]?.currency ?? "EUR";
  return { total, currency };
}
