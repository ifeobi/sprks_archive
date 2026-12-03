/* ═══ askFacts — real, in-stock grounding for the "They asked" strip ═══
   Per brief inbox-ai-deal-memory (later slices) + CONTRACT INV-4/5,
   FORB-1/4, EDGE-4.

   For an availability- or price-topic ask, surface FACTS the operator
   can answer with — nothing invented:
   - in-stock matches: the SOURCE message's worker-extracted stone specs
     run through the existing matchStones() engine against the
     conversation entity's own stones (AVL-* only — matchStones gates
     that itself). No spec → no matches → no fact row (EDGE-4: honest
     empty, never a fallback recommendation).
   - the linked inquiry's stated value, as a plain reference fact.

   Clicking a stone fact inserts EXACTLY the snippet the composer's
   /stone palette builds (INV-5) — with the ONE deliberate deviation
   that the currency symbol follows the stone's entity ($ BR, € OJ/GD)
   so a euro-booked stone is never presented under a dollar sign
   (FORB-4 outranks byte-parity; for BR stones the bytes match).

   Pure: no React, no store, no I/O. */

import { matchStones } from "@/logic/inventory/stockMatch";
import { stonesForEntity } from "@/data/stones";
import { formatNumber, formatMoney, readLocaleFromStorage } from "@/lib/format";
import type { DiamondInquiry } from "@/data/inquiries";
import type { OutstandingAsk } from "@/logic/desk/outstandingAsks";

/** One insertable in-stock fact. */
export interface StoneFact {
  stoneId: string;
  /** Compact chip label, e.g. "2.01ct OV D VS1 · GIA". */
  label: string;
  /** Price part of the chip, e.g. "$12,300" — or null when unpriced. */
  priceLabel: string | null;
  /** The exact composer insert — /stone palette snippet format. */
  snippet: string;
}

export interface AskFacts {
  stones: StoneFact[];
  /** The linked inquiry's stated value — a display-only reference. */
  inquiryPrice?: { inquiryId: string; valueLabel: string };
}

/** Minimal structural view of the message list (aiExtract untrusted). */
interface FactSourceMessage {
  id: string;
  aiExtract?: unknown;
}

/** Minimal structural view of the linked inquiry card. */
interface LinkedInquiryLike {
  id: string;
  value?: string;
}

/* Worker extract shape-words → canonical DiamondShape codes. Matching
   is exact-set inside matchStones, so an entry here must be CERTAIN;
   anything ambiguous or unknown maps to null and the spec (not the
   whole ask) skips shape. */
const SHAPE_WORD_TO_CODE: Record<string, string[]> = {
  round: ["BR"],
  rbc: ["BR"],
  brilliant: ["BR"],
  br: ["BR"],
  oval: ["OV"],
  ov: ["OV"],
  pear: ["PS"],
  ps: ["PS"],
  emerald: ["EM", "EML", "EMS"],
  em: ["EM"],
  asscher: ["EMS"],
  "square emerald": ["EMS"],
  radiant: ["RDL", "RDS"],
  cushion: ["CU"],
  cu: ["CU"],
  marquise: ["MQ"],
  mq: ["MQ"],
  heart: ["HS"],
  "old mine": ["PB"],
  "old cut": ["PB"],
  shield: ["SEM"],
};

const COLOR_RE = /^[D-Z]$/i;
const CLARITY_SET = new Set([
  "FL", "IF", "VVS1", "VVS2", "VS1", "VS2", "SI1", "SI2", "SI3", "I1", "I2", "I3",
]);

/* Guarded extract-stone → matchStones spec. Returns null unless the
   extract carries at least one STRUCTURAL anchor (shape or carat) —
   color/clarity alone would match half the stock list and read as a
   recommendation, which EDGE-4 forbids. */
export function extractStoneToSpec(raw: unknown): Partial<DiamondInquiry> | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as { shape?: unknown; carat?: unknown; color?: unknown; clarity?: unknown };

  const shapeCodes = (() => {
    if (typeof s.shape !== "string") return null;
    const key = s.shape.trim().toLowerCase();
    return SHAPE_WORD_TO_CODE[key] ?? null;
  })();

  const carat = (() => {
    const v =
      typeof s.carat === "number"
        ? s.carat
        : typeof s.carat === "string"
          ? Number.parseFloat(s.carat.replace(",", "."))
          : NaN;
    return Number.isFinite(v) && v > 0 ? v : null;
  })();

  if (!shapeCodes && carat === null) return null;

  const spec: Record<string, unknown> = {};
  if (shapeCodes) spec.shape = shapeCodes;
  if (carat !== null) {
    /* ±10% window — "a 2ct oval" is a size neighbourhood, not 2.000. */
    spec.caratMin = Math.round(carat * 0.9 * 100) / 100;
    spec.caratMax = Math.round(carat * 1.1 * 100) / 100;
  }
  if (typeof s.color === "string" && COLOR_RE.test(s.color.trim())) {
    const c = s.color.trim().toUpperCase();
    spec.colorMin = c;
    spec.colorMax = c;
  }
  if (typeof s.clarity === "string") {
    const c = s.clarity.trim().toUpperCase();
    if (CLARITY_SET.has(c)) {
      spec.clarityMin = c;
      spec.clarityMax = c;
    }
  }
  return spec as Partial<DiamondInquiry>;
}

/* Guarded read of aiExtract.stones. */
function safeStones(aiExtract: unknown): unknown[] {
  if (!aiExtract || typeof aiExtract !== "object") return [];
  const stones = (aiExtract as { stones?: unknown }).stones;
  return Array.isArray(stones) ? stones : [];
}

/* The /stone palette's snippet, byte-for-byte (ReplyBox
   StoneSearchPalette) — except the currency symbol follows the stone's
   entity so OJ/GD euro stock never shows "$" (FORB-4). */
function stoneSnippet(stone: {
  id?: string;
  ct?: number;
  shape?: string;
  color?: string;
  clar?: string;
  lab?: string;
  total?: number;
  entity?: string;
}): string {
  const loc = readLocaleFromStorage();
  const ccy = (stone.entity ?? "br") === "br" ? "USD" : "EUR";
  return `◆ ${stone.id} · ${formatNumber(stone.ct ?? 0, { maxDecimals: 2, locale: loc })}ct ${stone.shape} ${stone.color} ${stone.clar} ${stone.lab}\nCost ${stone.total ? formatMoney(stone.total, ccy, { decimals: 0, locale: loc }) : "—"}`;
}

const FACT_STONES_CAP = 2;

/**
 * Grounded facts per outstanding ask (keyed by ask.key).
 *
 * - Only availability/price-topic asks get stock matching, and only
 *   from the SAME message's extracted stone specs — an ask never
 *   borrows another message's spec (object discipline, decision 7).
 * - `entity` must be the conversation's LEGAL entity code ("br" | "oj"
 *   | "gd") — stones missing an entity are BR (AUTH-2, stonesForEntity).
 * - Price-topic asks additionally carry the linked inquiry's stated
 *   value verbatim as a display-only reference.
 * - Asks with no facts simply have no entry — the strip renders
 *   nothing extra for them (EDGE-4).
 */
export function deriveAskFacts(input: {
  asks: readonly OutstandingAsk[];
  messages: readonly FactSourceMessage[];
  stones: readonly unknown[];
  entity: "br" | "oj" | "gd";
  linkedInquiry?: LinkedInquiryLike | null;
}): Map<string, AskFacts> {
  const { asks, messages, stones, entity, linkedInquiry } = input;
  const out = new Map<string, AskFacts>();
  if (asks.length === 0) return out;

  const entityStones = stonesForEntity(
    stones as Array<{ entity?: string }>,
    entity,
  );
  const messageById = new Map(messages.map((m) => [m.id, m]));

  for (const ask of asks) {
    if (ask.topic !== "availability" && ask.topic !== "price") continue;

    const facts: AskFacts = { stones: [] };

    const source = messageById.get(ask.messageId);
    if (source) {
      const seen = new Set<string>();
      for (const rawStone of safeStones(source.aiExtract)) {
        const spec = extractStoneToSpec(rawStone);
        if (!spec) continue;
        for (const match of matchStones(spec as DiamondInquiry, entityStones)) {
          const st = match.stone as {
            id?: string;
            ct?: number;
            shape?: string;
            shp?: string;
            color?: string;
            clar?: string;
            lab?: string;
            total?: number;
            entity?: string;
          };
          if (!st.id || seen.has(st.id)) continue;
          seen.add(st.id);
          facts.stones.push({
            stoneId: st.id,
            label: [
              st.ct != null ? `${formatNumber(st.ct, { maxDecimals: 2, locale: readLocaleFromStorage() })}ct` : null,
              st.shp ?? st.shape,
              st.color,
              st.clar,
            ]
              .filter(Boolean)
              .join(" "),
            priceLabel: st.total
              ? formatMoney(st.total, (st.entity ?? "br") === "br" ? "USD" : "EUR", { decimals: 0, locale: readLocaleFromStorage() })
              : null,
            snippet: stoneSnippet(st),
          });
          if (facts.stones.length >= FACT_STONES_CAP) break;
        }
        if (facts.stones.length >= FACT_STONES_CAP) break;
      }
    }

    if (ask.topic === "price" && linkedInquiry?.value) {
      facts.inquiryPrice = {
        inquiryId: linkedInquiry.id,
        valueLabel: linkedInquiry.value,
      };
    }

    if (facts.stones.length > 0 || facts.inquiryPrice) out.set(ask.key, facts);
  }
  return out;
}
