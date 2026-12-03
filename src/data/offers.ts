/* ═══ Offers — ticket-scoped response entity ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §2 decision 4.

   An Offer is what the seller sends back to the client. Multiple per
   ticket (first offer, revised price, alternative stone, counter-
   response). Each Offer carries one or more stone options plus
   attachments + commercial terms + free-form intro text.

   Status lifecycle:
     draft (composing)
       → sent (outbound client message created)
         → accepted | rejected | countered (client response logged)

   `sentViaMessageId` lets us trace an offer back to the actual
   outbound Message that landed in the Conversation. Audit trail +
   future analytics ("which offers converted"). */

export type OfferStatus =
  | "draft"
  | "sent"
  | "accepted"
  | "partial"      // some options accepted, some rejected / still pending
  | "rejected"
  | "countered";

/** Per Ben 2026-04-20 — one shape, two directions.
    - "sell" — outbound to the client (the historical default). Stays in
              the Offers overlay on the Deal screen.
    - "buy"  — inbound from a supplier against a candidate. Logged on
              the candidate card. Same fields, actor flipped. */
export type OfferDirection = "sell" | "buy";

export const OFFER_DIRECTION_LABELS: Record<OfferDirection, string> = {
  sell: "Sell-side",
  buy: "Buy-side",
};

/** Per-option status for partial-accept flows (Inquiry detail v3 §5).
    One offer can contain 3 stone options for 3 line items; the client
    might accept 2 and reject 1. Each option carries its own outcome,
    and the offer-level status aggregates from these. */
export type OfferOptionStatus =
  | "pending"      // sent to client, awaiting response
  | "accepted"
  | "rejected"
  | "countered";

export type StoneOption = {
  /** Free-form id — can be a stone id from stock ("PS25-EAPN") or a
      brand-new line the seller typed manually. */
  stoneRef: string;
  /** Human-readable specs — shown to the client. */
  label: string;
  /** Per-stone attachments (cert + photos + videos). References
      Attachment.id already on the conversation. */
  attachmentIds: string[];
  /** Price for this option, in the offer's currency (`Offer.currency`,
      falling back to the inquiry currency). NOT USD-specific — the figure
      is formatted with whatever currency the offer carries. Optional;
      displayed in the outbound message body. */
  price?: number;
  note?: string;
  /** Link to the line item this option is offering — drives the
      per-line-item stage rollup. Optional for legacy offers that
      were drafted before the line-item link existed. */
  lineItemId?: string;
  /** Link to the specific candidate being offered, if known. */
  candidateId?: string;
  /** Per-option status — defaults to "pending" when the offer is
      sent. Transitions when the client responds per-line. */
  status?: OfferOptionStatus;
};

/** Aggregate a set of per-option statuses into an offer-level status.
    - all accepted       → accepted
    - all rejected       → rejected
    - mix (accepted + rejected + pending) → partial
    - all pending (sent) → pending → offer remains "sent" externally
    - any countered      → countered */
export function aggregateOfferStatus(options: StoneOption[]): OfferStatus | "pending" {
  const withStatus = options.filter((o) => o.status);
  if (withStatus.length === 0) return "pending";
  const statuses = withStatus.map((o) => o.status!);
  if (statuses.some((s) => s === "countered")) return "countered";
  if (statuses.every((s) => s === "accepted")) return "accepted";
  if (statuses.every((s) => s === "rejected")) return "rejected";
  if (statuses.every((s) => s === "pending")) return "pending";
  return "partial";
}

export type Offer = {
  id: string;
  inquiryId: string;
  draftedByUserId: string;
  /** Direction. Undefined ⇒ "sell" for back-compat. */
  direction?: OfferDirection;
  /** Optional — buy-side offers link to the candidate being quoted. */
  candidateId?: string;
  /** Optional — the supplier's name/contact on buy-side offers. */
  supplierName?: string;
  status: OfferStatus;
  options: StoneOption[];
  /** Intro / body text.
      - sell: client-facing intro drafted by seller.
      - buy:  free-form notes about what the supplier said / sent. */
  text: string;
  /** ETA — free-form to accommodate "FedEx pickup tomorrow" as well
      as "Malca-Amit Antwerp → Moscow, 3 days". */
  eta?: string;
  paymentTerms?: string;
  shipping?: string;
  insurance?: string;
  /** Currency for the option prices — defaults to entity-level
      currency in UI when not set. */
  currency?: "EUR" | "USD" | "GBP" | "AED";
  /** The outbound Conversation message created on send. Set once the
      offer moves from draft → sent. */
  sentViaMessageId?: string;
  /** ISO. For drafts, the last edit time; for sent offers, when
      the send hit the wire. */
  createdAt: string;
  updatedAt: string;
};

/** Helper — resolves an offer's effective direction. Back-compat. */
export function getOfferDirection(offer: Offer): OfferDirection {
  return offer.direction ?? "sell";
}

/** The currency a drafted offer should inherit from the sourcing candidate
    it's built from. Mirrors the candidate card's display resolution
    (`cand.currency ?? "USD"`) so the offer always shows the SAME unit the
    operator already saw on the card — a EUR catalog piece stays €, an
    unset/USD Rapnet candidate stays $ (NOT relabelled to the inquiry
    currency). Stamped onto `Offer.currency` at draft time. */
export function offerCurrencyFromCandidate(
  candidateCurrency: "EUR" | "USD" | "GBP" | "AED" | undefined,
): "EUR" | "USD" | "GBP" | "AED" {
  return candidateCurrency ?? "USD";
}

/** Back-compat shim — older persisted offers stored the per-option price
    under `priceUsd` (a misnomer: it was always the offer-currency figure,
    never USD-specific). Map any legacy `priceUsd` onto `price` so renamed
    reads still resolve, and drop the dead key so the next save is clean.
    Applied at the hydration chokepoint (REPLACE_OFFERS) — both the
    Supabase and localStorage paths funnel through it. */
export function normalizeLegacyOffer(offer: Offer): Offer {
  let touched = false;
  const options = offer.options.map((o) => {
    const legacy = o as StoneOption & { priceUsd?: number };
    if (legacy.price === undefined && typeof legacy.priceUsd === "number") {
      touched = true;
      const { priceUsd, ...rest } = legacy;
      return { ...rest, price: priceUsd };
    }
    if (legacy.priceUsd !== undefined) {
      // price already set — just shed the dead legacy key.
      touched = true;
      const { priceUsd, ...rest } = legacy;
      return rest;
    }
    return o;
  });
  return touched ? { ...offer, options } : offer;
}

/* Demo-seed helper — creates an empty draft with one blank option.
   Defaults to sell-direction; pass "buy" for supplier quote drafts. */
export function newDraftOffer(
  inquiryId: string,
  draftedByUserId: string,
  direction: OfferDirection = "sell",
  seed?: { candidateId?: string; supplierName?: string },
): Offer {
  const now = new Date().toISOString();
  return {
    id: `OF-${now.slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    inquiryId,
    draftedByUserId,
    direction,
    candidateId: seed?.candidateId,
    supplierName: seed?.supplierName,
    status: "draft",
    options: [
      { stoneRef: "", label: "", attachmentIds: [] },
    ],
    text: "",
    createdAt: now,
    updatedAt: now,
  };
}
