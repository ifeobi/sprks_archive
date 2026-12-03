/* ═══ archiveTrace — "did we send / offer this before?" from our own records ═══
   Per brief inbox-copilot-briefing decision 8 + CONTRACT INV-6, AUTH-1.

   The reference failure (Ben's 2026-07-08 screenshot): a client sent a
   GIA cert image asking "is this available?" and Ben had to ask the
   CLIENT "did i send it to you? when was that" — a question his own
   archive can answer. This module answers it:

   1. HARVEST — cert numbers from the thread's recent client-visible
      inbounds: the message body, the attachment's OCR text
      (attachment.ai.extractedText) and the reader's structured cert
      fields (attachment.ai.structuredData). Lab-prefixed numbers only
      (GIA/IGI/HRD/AGS/GCAL + generic "cert/certificate/report no.") —
      a bare 8-digit number is NOT treated as a cert (false trace worse
      than none).
   2. TRACE — each token against (a) this contact's offer-ledger rows
      (stoneCert), the authoritative "we offered it" record, and (b) this
      contact's client-visible message history: our outbounds that
      mention it (body or attachment text) = "we sent it"; inbound-only
      mentions = "it came from them".

   Scope is the CONTACT's own history only (AUTH-1) — the caller passes
   messages already scoped to the resolved contact. Cross-contact global
   search is a later slice; the briefing's receipt wording stays honest
   about that scope.

   Pure: no React, no store, no I/O. */

import { formatNumber, type LocaleConfig } from "@/lib/format";

export interface TraceMessage {
  id: string;
  conversationId?: string;
  direction?: string;
  visibility?: string;
  body?: string;
  createdAt?: string;
  attachments?: Array<{
    id?: string;
    name?: string;
    ai?: {
      extractedText?: string;
      structuredData?: Record<string, unknown>;
    };
  }>;
}

/** One offer-ledger row, structurally (mirrors OfferLedgerEntry). */
export interface TraceOfferEntry {
  id: string;
  stoneCert: string;
  offeredAt: string;
  priceTotal?: number;
  pricePerCt?: number;
  currency: string;
  outcome?: string;
  needsConfirm?: boolean;
}

export interface CertToken {
  /** Digits only — the normalized certificate number. */
  value: string;
  /** Lab prefix as harvested (GIA/IGI/…) or "CERT" for generic labels. */
  lab: string;
  /** Where it was harvested (message id) — the receipt anchor. */
  sourceMessageId: string;
}

export type TraceVerdictKind =
  | "offered" /* offer ledger has it for this contact — authoritative */
  | "we-sent" /* our outbound to them mentions it */
  | "from-them"; /* only their inbound(s) mention it — no CONFIRMED
                    record of us (an unconfirmed AI capture may still
                    exist — see unconfirmedLedgerHit) */

export interface TraceFinding {
  token: CertToken;
  kind: TraceVerdictKind;
  /** Receipt anchors — ledger entry id or message id (jump target). */
  offerEntryId?: string;
  messageId?: string;
  /** ISO date of the anchoring event (offer date / message date). */
  at?: string;
  /** Asking-side price label from the ledger row, e.g. "$58,900" —
      never cost. Absent when the row is unpriced. */
  priceLabel?: string;
  outcome?: string;
  /** from-them only: an UNCONFIRMED AI-captured ledger row matches this
      token. It can't be claimed as "offered" (never state unreviewed
      data as fact), but a flat "no record we offered it" would be a
      false negative too — the caller must degrade honestly instead of
      rendering the negative (swarm review, 2026-07-09). */
  unconfirmedLedgerHit?: boolean;
}

/* Lab-prefixed certificate numbers. 5–10 digits covers GIA (7/10),
   IGI (8/9), HRD (8–10) formats; the prefix (or an explicit cert/report
   label) is REQUIRED so invoice numbers and phone fragments never trace. */
const CERT_RE =
  /\b(GIA|IGI|HRD|AGS|GCAL|GSI)[\s#:.\-]{0,3}(\d{5,10})\b|\b(?:cert(?:ificate)?|report)\s*(?:no\.?|number|#)?[\s#:.\-]{0,3}(\d{5,10})\b/gi;

/* structuredData keys the reader writes cert numbers under (observed
   shapes; all optional — guarded reads only). */
const STRUCTURED_CERT_KEYS = [
  "certNo",
  "certNumber",
  "certificateNumber",
  "reportNumber",
  "reportNo",
  "giaNumber",
];

function digitsOf(raw: string): string {
  return raw.replace(/\D+/g, "");
}

function pushToken(
  out: Map<string, CertToken>,
  lab: string,
  digits: string,
  sourceMessageId: string,
): void {
  if (digits.length < 5 || digits.length > 10) return;
  if (!out.has(digits))
    out.set(digits, { value: digits, lab: lab.toUpperCase(), sourceMessageId });
}

function harvestFromText(
  out: Map<string, CertToken>,
  text: string,
  messageId: string,
): void {
  CERT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CERT_RE.exec(text)) !== null) {
    if (m[1] && m[2]) pushToken(out, m[1], m[2], messageId);
    else if (m[3]) pushToken(out, "CERT", m[3], messageId);
  }
}

function attachmentTexts(msg: TraceMessage): string[] {
  const parts: string[] = [];
  for (const a of msg.attachments ?? []) {
    const ai = a?.ai;
    if (!ai || typeof ai !== "object") continue;
    if (typeof ai.extractedText === "string") parts.push(ai.extractedText);
    const sd = ai.structuredData;
    if (sd && typeof sd === "object") {
      for (const k of STRUCTURED_CERT_KEYS) {
        const v = (sd as Record<string, unknown>)[k];
        if (typeof v === "string" || typeof v === "number")
          parts.push(`cert ${String(v)}`);
      }
    }
  }
  return parts;
}

const HARVEST_INBOUND_CAP = 5;
export const TRACE_TOKEN_CAP = 3;

/**
 * Harvest cert tokens from the thread's most recent client-visible
 * INBOUNDS (the live subjects of the conversation), newest first,
 * capped. Malformed rows are skipped, never thrown on (EDGE-2).
 */
export function harvestCertTokens(
  threadMessages: readonly TraceMessage[],
): CertToken[] {
  const out = new Map<string, CertToken>();
  const inbounds = threadMessages
    .filter((m) => m.direction === "in" && m.visibility === "client")
    .slice(-HARVEST_INBOUND_CAP)
    .reverse(); // newest first — newest subjects win the cap
  for (const m of inbounds) {
    if (typeof m.body === "string") harvestFromText(out, m.body, m.id);
    for (const t of attachmentTexts(m)) harvestFromText(out, t, m.id);
    if (out.size >= TRACE_TOKEN_CAP) break;
  }
  return [...out.values()].slice(0, TRACE_TOKEN_CAP);
}

/** Asking-side price label for one ledger row ("$58,900" / "€9,500/ct")
    — exported so the briefing's offers sentence renders the SAME label
    the archive trace does (one formatter, no drift). */
export function entryPriceLabel(
  e: TraceOfferEntry,
  locale: LocaleConfig,
): string | undefined {
  const sym = e.currency === "EUR" ? "€" : "$";
  const n =
    e.priceTotal != null
      ? e.priceTotal
      : e.pricePerCt != null
        ? e.pricePerCt
        : null;
  if (n == null) return undefined;
  /* House formatter WITH the caller's locale — the bare call ignored
     the operator's Regional-format preset (review P2, 2026-07-08). */
  const formatted = formatNumber(Math.round(n), { locale });
  return e.pricePerCt != null && e.priceTotal == null
    ? `${sym}${formatted}/ct`
    : `${sym}${formatted}`;
}

/**
 * Trace each token through the contact's offer ledger + message history.
 *
 * Precedence per token: OFFERED (ledger — authoritative, unconfirmed AI
 * captures excluded) → WE-SENT (our client-visible outbound mentions
 * it) → FROM-THEM (only inbound mentions). A token with no occurrence
 * anywhere (harvested from structured data only, say) still reports
 * FROM-THEM anchored to its harvest message — it factually arrived
 * from them.
 */
export function traceCertTokens(input: {
  tokens: readonly CertToken[];
  contactMessages: readonly TraceMessage[];
  offerEntries: readonly TraceOfferEntry[];
  /** Operator's Regional-format preset for the priceLabel. */
  locale: LocaleConfig;
}): TraceFinding[] {
  const { tokens, contactMessages, offerEntries, locale } = input;
  const out: TraceFinding[] = [];

  for (const token of tokens) {
    /* (a) Offer ledger — match on digit-normalized stoneCert. */
    const ledgerHits = offerEntries
      .filter((e) => !e.needsConfirm && digitsOf(e.stoneCert) === token.value)
      .sort((a, b) => (a.offeredAt < b.offeredAt ? 1 : -1));
    if (ledgerHits.length > 0) {
      const latest = ledgerHits[0];
      out.push({
        token,
        kind: "offered",
        offerEntryId: latest.id,
        at: latest.offeredAt,
        priceLabel: entryPriceLabel(latest, locale),
        outcome: latest.outcome,
      });
      continue;
    }

    /* (b) Message history — our outbounds first. A mention = the token's
       digits appear as a standalone digit run once separators are
       stripped ("GIA 2141 448 823" → "GIA2141448823") — NOT embedded in
       a longer number (an invoice "82141448823x" is no cert mention). */
    const mentionRe = new RegExp(`(?<!\\d)${token.value}(?!\\d)`);
    let sent: TraceMessage | null = null;
    let inboundHit: TraceMessage | null = null;
    for (const m of contactMessages) {
      if (m.visibility !== "client") continue;
      const texts = [
        typeof m.body === "string" ? m.body : "",
        ...attachmentTexts(m),
      ];
      const mentions = texts.some((t) =>
        mentionRe.test(t.replace(/[\s.\-]/g, "")),
      );
      if (!mentions) continue;
      if (m.direction === "out") {
        if (!sent || (m.createdAt ?? "") > (sent.createdAt ?? "")) sent = m;
      } else if (m.direction === "in") {
        if (!inboundHit || (m.createdAt ?? "") > (inboundHit.createdAt ?? ""))
          inboundHit = m;
      }
    }
    if (sent) {
      out.push({
        token,
        kind: "we-sent",
        messageId: sent.id,
        at: sent.createdAt,
      });
    } else {
      const anchor = inboundHit ?? null;
      const unconfirmedHit = offerEntries.some(
        (e) => !!e.needsConfirm && digitsOf(e.stoneCert) === token.value,
      );
      out.push({
        token,
        kind: "from-them",
        messageId: anchor?.id ?? token.sourceMessageId,
        at: anchor?.createdAt,
        ...(unconfirmedHit ? { unconfirmedLedgerHit: true } : {}),
      });
    }
  }
  return out;
}
