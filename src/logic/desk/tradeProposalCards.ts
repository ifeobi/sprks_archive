/* ═══ tradeProposalCards — pure render model for the agent copilot cards ═══
   Brief: src/docs/briefs/trade-cards.md.

   The trading agent writes ai_trade_proposals rows whose payload numbers are
   RAW (a carat can arrive 5-decimal). The card components must render them in
   the house style — comma-decimal carats, the operator's own regional number
   format — so ALL number → string turns happen here, through an INJECTED
   formatter (the component builds it from useFormat(); a test passes a fake).
   Nothing in this module sends, reads, or touches React — it is a pure mapper
   from a jsonb payload to the plain-English strings a card shows.

   Vocabulary lock: Inquiry / Ticket / Candidate — never "Deal", never "request"
   for a ticket. */

/** The number formatters a card needs, injected so this module stays pure and
    the house comma-decimal / regional rules live in ONE place (useFormat). */
export interface CardFmt {
  carat: (n: number | null | undefined) => string;
  money: (n: number | null | undefined, ccy?: string) => string;
  percent: (n: number | null | undefined) => string;
}

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** The worker's specLine strings carry RAW period-decimal carats ("1.52ct").
    House rule is comma decimals — rewrite ONLY the carat token, nothing else
    (cert numbers, prices and ids must never be touched). */
export function commaCaratsInLine(line: string): string {
  return line.replace(/\b(\d+)\.(\d+)(\s*ct)\b/gi, "$1,$2$3");
}

/** "colorMin"/"colorMax" (or clarity) → a compact stated range: "D–F", or the
    single grade when both ends agree / only one is given. */
function gradeSpan(min: unknown, max: unknown): string | null {
  const lo = str(min);
  const hi = str(max);
  if (!lo && !hi) return null;
  if (lo && hi) return lo === hi ? lo : `${lo}–${hi}`;
  return lo ?? hi;
}

/* ─── Shared spec pieces ─── */

/** A carat point or range from raw min/max, comma-formatted. Returns null when
    neither bound is a real number (an honest gap, never "—–— ct"). */
export function formatCaratSpan(
  fmt: CardFmt,
  caratMin: unknown,
  caratMax: unknown,
): string | null {
  const lo = num(caratMin);
  const hi = num(caratMax);
  if (lo == null && hi == null) return null;
  if (lo != null && hi != null) {
    if (Math.abs(lo - hi) < 1e-9) return fmt.carat(lo);
    /* Format each bound WITHOUT its unit, keep one "ct" suffix on the range. */
    return `${fmt.carat(lo).replace(/\s*ct$/, "")}–${fmt.carat(hi)}`;
  }
  return fmt.carat(lo ?? hi);
}

/* ─── want ─── */

export interface WantView {
  /** Card headline copy. */
  headline: string;
  /** Plain-English spec line, comma carats — rebuilt from RAW fields (never the
      worker's period-decimal `want` string). */
  specLine: string;
  /** "No color, clarity, cert or budget given." — honest gaps, or null. */
  gapsLine: string | null;
  /** e.g. "75% sure" or null when confidence is absent. */
  confidenceLine: string | null;
  /** True ⇒ Accept must materialize the ticket (operator-owned inquiry, no
      ticket row yet); false ⇒ the ✦ draft already carries it. */
  requiresTicketAccept: boolean;
  ticketLegacyId: string | null;
  inquiryLegacyId: string | null;
}

const MISSING_LABEL: Record<string, string> = {
  color: "color",
  clarity: "clarity",
  cert: "cert",
  budget: "budget",
  fluorescence: "fluorescence",
  make: "cut",
  cut: "cut",
  origin: "origin",
};

function joinList(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

export function readWant(payload: Record<string, unknown>, fmt: CardFmt): WantView {
  const spec = isRec(payload.spec) ? payload.spec : {};
  const diamond = isRec(spec.diamond) ? spec.diamond : {};
  const stoneType = str(payload.stoneType) ?? str(spec.stoneType);
  const lotType = str(payload.lotType) ?? str(spec.lotType);

  const parts: string[] = [];
  const span = formatCaratSpan(fmt, diamond.caratMin, diamond.caratMax);
  if (span) parts.push(span);
  const shapes = Array.isArray(diamond.shape)
    ? (diamond.shape as unknown[]).map(str).filter((s): s is string => !!s)
    : [];
  if (shapes.length) parts.push(shapes.join("/"));
  /* The want parser stores stated grades as ranges (colorMin/colorMax,
     clarityMin/clarityMax — wantParser toTicketSpecShape); the flat `color`/
     `clarity` fields are the legacy shape. Read BOTH so a stated "D-F VVS1"
     never silently vanishes from the card. */
  const color =
    gradeSpan(diamond.colorMin, diamond.colorMax) ??
    str(diamond.color) ??
    (Array.isArray(diamond.color) ? (diamond.color as string[]).join("–") : null);
  if (color) parts.push(color);
  const clarity =
    gradeSpan(diamond.clarityMin, diamond.clarityMax) ??
    str(diamond.clarity) ??
    (Array.isArray(diamond.clarity) ? (diamond.clarity as string[]).join("–") : null);
  if (clarity) parts.push(clarity);
  const make = str(diamond.makePreset);
  if (make) parts.push(make.toUpperCase());
  const material =
    stoneType === "diamond_lab"
      ? "lab-grown"
      : stoneType === "diamond_nat"
        ? "natural"
        : stoneType === "gem"
          ? "colored stone"
          : null;
  if (material) parts.push(material);
  const specLine =
    parts.join(" · ") ||
    str(payload.summary) ||
    (lotType ? `${lotType} stone` : "stone request");

  const missing = Array.isArray(payload.missing)
    ? (payload.missing as unknown[]).map(str).filter((m): m is string => !!m)
    : [];
  const gapWords = missing.map((m) => MISSING_LABEL[m] ?? m);
  const gapsLine = gapWords.length ? `No ${joinList(gapWords)} given.` : null;

  const conf = num(payload.confidence);
  const confidenceLine =
    conf != null ? `${Math.round(conf * 100)}% sure` : null;

  return {
    headline: "Looks like a stone request — set up the inquiry?",
    specLine,
    gapsLine,
    confidenceLine,
    requiresTicketAccept: payload.requiresTicketAccept === true,
    ticketLegacyId: str(payload.ticketLegacyId),
    inquiryLegacyId: str(payload.inquiryLegacyId),
  };
}

/* ─── stock_match / sighting_match share a matched-line shape ─── */

export interface MatchLine {
  key: string;
  /** Plain spec, comma carats. */
  specLine: string;
  /** 0–100 fit score, or null. */
  score: number | null;
  /** e.g. "$1.234/ct" or "€4.500" — already formatted, or null. */
  priceLine: string | null;
  stoneId: string | null;
  label: string | null;
}

function readMatchLine(raw: unknown, i: number, fmt: CardFmt): MatchLine | null {
  if (!isRec(raw)) return null;
  const rawLine =
    str(raw.specLine) ??
    str(raw.descriptor) ??
    str(raw.label) ??
    buildDescriptor(raw, fmt) ??
    "stone";
  /* Worker specLines carry period-decimal carats — comma-fix at render. */
  const specLine = commaCaratsInLine(rawLine);
  const score = num(raw.score);
  /* The matcher writes stock prices as listedPrice/listedCurrency
     (matchLanes payload); price/pricePerCarat/currency is the legacy shape. */
  const currency = str(raw.listedCurrency) ?? str(raw.currency) ?? undefined;
  const perCt = num(raw.pricePerCarat);
  const total = num(raw.listedPrice) ?? num(raw.price);
  const priceLine =
    perCt != null
      ? `${fmt.money(perCt, currency)}/ct`
      : total != null
        ? fmt.money(total, currency)
        : null;
  return {
    key: str(raw.stoneId) ?? str(raw.stockId) ?? str(raw.sourceRef) ?? `m${i}`,
    specLine,
    score: score != null ? Math.round(score) : null,
    priceLine,
    stoneId: str(raw.stoneId) ?? str(raw.stockId) ?? str(raw.sourceRef),
    label: str(raw.label),
  };
}

/** Build a spec line from raw stone fields (carat comma-formatted). */
export function buildDescriptor(raw: Record<string, unknown>, fmt: CardFmt): string | null {
  const parts: string[] = [];
  const ref = str(raw.sellerRef) ?? str(raw.stoneId) ?? str(raw.sourceRef);
  if (ref) parts.push(ref);
  const carat = num(raw.carat) ?? num(raw.caratWeight);
  if (carat != null) parts.push(fmt.carat(carat));
  const shape = str(raw.shape);
  const color = str(raw.color);
  const clarity = str(raw.clarity);
  const attrs = [shape, color, clarity].filter(Boolean).join(" ");
  if (attrs) parts.push(attrs);
  return parts.length ? parts.join(" · ") : null;
}

export interface StockMatchView {
  headline: string;
  count: number;
  matches: MatchLine[];
  ticketLegacyId: string | null;
  inquiryLegacyId: string | null;
}

export function readStockMatch(
  payload: Record<string, unknown>,
  fmt: CardFmt,
): StockMatchView {
  const raw = Array.isArray(payload.matches) ? payload.matches : [];
  const matches = raw
    .map((m, i) => readMatchLine(m, i, fmt))
    .filter((m): m is MatchLine => m !== null);
  const count = num(payload.matchCount) ?? num(payload.count) ?? matches.length;
  return {
    headline:
      count === 1
        ? "1 of your stones matches — draft the offer?"
        : `${count} of your stones match — draft the offer?`,
    count,
    matches,
    ticketLegacyId: str(payload.ticketLegacyId),
    inquiryLegacyId: str(payload.inquiryLegacyId),
  };
}

/** The composer draft body for a stock offer — real stone lines, no price
    invented (the operator fills any gap). */
export function stockOfferDraft(view: StockMatchView): string {
  const lines = view.matches.map((m) =>
    m.priceLine ? `• ${m.specLine} — ${m.priceLine}` : `• ${m.specLine}`,
  );
  const lead =
    view.matches.length === 1
      ? "I have this available:"
      : "I have these available:";
  return [lead, ...lines].join("\n");
}

/* ─── sighting_match ─── */

export interface SightingView {
  headline: string;
  specLine: string;
  contactName: string | null;
  /** The worker's honest relative phrase ("seen 3 days ago"), or null. */
  seenLine: string | null;
  /** ISO stamp of when it was seen, for the component to render relatively. */
  seenAt: string | null;
  sourceRef: string | null;
  contactId: string | null;
  conversationId: string | null;
  score: number | null;
  /** Every sighted stone on the card (first one mirrors the flat fields). */
  matches: MatchLine[];
  ticketLegacyId: string | null;
  inquiryLegacyId: string | null;
}

export function readSighting(
  payload: Record<string, unknown>,
  fmt: CardFmt,
): SightingView {
  /* The matcher writes sightings as { matches: [{specLine, seen, lastSeenAt,
     supplierContactId, supplierConversationId, score, sourceRef, …}], … } —
     the same set shape as stock. The flat `payload.sighting` object is the
     legacy shape; keep reading it so an old row still renders. */
  const rawMatches = Array.isArray(payload.matches) ? payload.matches : [];
  const first = isRec(rawMatches[0]) ? (rawMatches[0] as Record<string, unknown>) : null;
  const s = first ?? (isRec(payload.sighting) ? payload.sighting : payload);

  const specLine = commaCaratsInLine(
    str(s.specLine) ?? str(s.descriptor) ?? buildDescriptor(s, fmt) ?? "a matching stone",
  );
  const contactName = str(s.contactName) ?? str(s.contact);
  const score = num(s.score) ?? num(payload.score);
  const matches = rawMatches
    .map((m, i) => readMatchLine(m, i, fmt))
    .filter((m): m is MatchLine => m !== null);

  return {
    headline: contactName
      ? `Seen in your inbox — ${contactName} may have this`
      : "Seen in your inbox — a match may be available",
    specLine,
    contactName,
    seenLine: str(s.seen),
    seenAt: str(s.lastSeenAt) ?? str(s.seenAt) ?? str(s.at),
    sourceRef: str(s.sourceRef),
    contactId: str(s.supplierContactId) ?? str(s.contactId),
    conversationId: str(s.supplierConversationId) ?? str(s.conversationId),
    score: score != null ? Math.round(score) : null,
    matches,
    ticketLegacyId: str(payload.ticketLegacyId),
    inquiryLegacyId: str(payload.inquiryLegacyId),
  };
}

/** The composer draft for a sighting availability ask — never sends. */
export function sightingAskDraft(view: SightingView): string {
  return `Hi — do you still have ${view.specLine} available? Could you share a photo/video and your best price? Thanks.`;
}

/* ─── relay ─── */

export type RelayStage = "ask" | "return" | "nudge";

export interface RelaySeller {
  key: string;
  name: string | null;
  company: string | null;
  contactId: string | null;
  phone: string | null;
  email: string | null;
  whatsapp: string | null;
  matchReason: string | null;
}

export interface RelayView {
  stage: RelayStage;
  headline: string;
  /** The stone in plain terms, comma carats. */
  specLine: string;
  /** The drafted message text (the operator edits/sends it — never auto). */
  draftText: string | null;
  /** "video" / "photo" — the media label, VERBATIM from the payload. */
  mediaLabel: string | null;
  /** Honest note shown verbatim (attach note / disclaimer). */
  note: string | null;
  /** Sellers to relay TO (ask/nudge). Ambiguous ⇒ length > 1, operator picks. */
  sellers: RelaySeller[];
  ambiguous: boolean;
  /** The buyer to return TO (return stage). */
  buyer: { name: string | null; company: string | null; contactId: string | null } | null;
  createOnAccept: boolean;
  sourceRef: string | null;
  candidateId: string | null;
  buyerConversationId: string | null;
  sellerConversationId: string | null;
}

function readSeller(raw: unknown, i: number): RelaySeller | null {
  if (!isRec(raw)) return null;
  return {
    key: str(raw.contactId) ?? `s${i}`,
    name: str(raw.name),
    company: str(raw.company),
    contactId: str(raw.contactId),
    phone: str(raw.phone),
    email: str(raw.email),
    whatsapp: str(raw.whatsapp),
    matchReason: str(raw.matchReason),
  };
}

export function readRelay(payload: Record<string, unknown>, fmt: CardFmt): RelayView {
  const stageRaw = str(payload.stage);
  const stage: RelayStage =
    stageRaw === "return" ? "return" : stageRaw === "nudge" ? "nudge" : "ask";

  const stone = isRec(payload.stone) ? payload.stone : {};
  const specLine = commaCaratsInLine(
    buildDescriptor(stone, fmt) ?? str(stone.descriptor) ?? "the stone",
  );

  const sellersRaw = Array.isArray(payload.sellers)
    ? payload.sellers
    : isRec(payload.seller)
      ? [payload.seller]
      : [];
  const sellers = sellersRaw
    .map((s, i) => readSeller(s, i))
    .filter((s): s is RelaySeller => s !== null);
  const ambiguous = payload.ambiguous === true || sellers.length > 1;

  const buyerRaw = isRec(payload.buyer) ? payload.buyer : null;
  const buyer = buyerRaw
    ? {
        name: str(buyerRaw.name),
        company: str(buyerRaw.company),
        contactId: str(buyerRaw.contactId),
      }
    : null;

  const mediaLabel = str(payload.mediaKind); // verbatim
  const attach = isRec(payload.attach) ? payload.attach : {};
  const note = str(attach.note) ?? str(payload.disclaimer);
  const draftBody = isRec(payload.draft) ? str(payload.draft.text) : null;

  const sellerLabel =
    sellers.length === 1
      ? sellers[0].company ?? sellers[0].name ?? "your contact"
      : sellers[0]?.company ?? "your contact";

  const headline =
    stage === "return"
      ? `${mediaLabel ? mediaLabel[0].toUpperCase() + mediaLabel.slice(1) : "Media"} arrived — forward it back to ${buyer?.name ?? buyer?.company ?? "the buyer"}?`
      : stage === "nudge"
        ? `${sellerLabel} has gone quiet — send a gentle follow-up?`
        : ambiguous
          ? `${sellerLabel} is in your contacts — which one should get the ${mediaLabel ?? "media"} request?`
          : `${sellerLabel} is in your contacts — relay the ${mediaLabel ?? "media"} request?`;

  return {
    stage,
    headline,
    specLine,
    draftText: draftBody,
    mediaLabel,
    note,
    sellers,
    ambiguous,
    buyer,
    createOnAccept: isRec(payload.attach) && str(payload.attach.kind) === "createOnAccept",
    sourceRef:
      (isRec(payload.attach) ? str(payload.attach.sourceRef) : null) ??
      str(stone.sellerRef),
    candidateId: str(payload.candidateId),
    buyerConversationId: buyerRaw ? str(buyerRaw.conversationId) : null,
    sellerConversationId:
      sellers.length === 1 ? str(sellersRaw[0] && (sellersRaw[0] as Record<string, unknown>).conversationId) : null,
  };
}
