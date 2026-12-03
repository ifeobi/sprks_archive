/* ═══ inquiryExtractor — free-text → DiamondInquiry heuristic ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §2 decision 7.

   MOCK. A real backend calls out to Claude Sonnet with the message
   body + contact history + a structured-extraction prompt. Here we
   pattern-match on well-known fragments ("2.51ct", "Oval D VVS2",
   "GIA", "Round brilliant") so the demo wires end-to-end without an
   LLM round-trip.

   Scope:
   - Diamond variant only. Jewel / Repair / Sourcing have terser
     source messages where regex heuristics break down fast; the UI
     surfaces a "Re-run AI" button for all variants but the extractor
     returns `null` for non-diamond — the seller completes manually.

   Limitations the user should know about:
   - Commas as decimals ("2,51ct") are normalized.
   - Ranges ("2-3ct", "D-G", "VS+") parsed.
   - Cyrillic / other scripts bypassed (GIA reports are always Latin).
   - Multiple shapes in a single message unsupported (picks first hit).
   - Does NOT infer pcs for parcels — parcel detection is "carat > 20
     OR explicit 'parcel' word"; the seller fills pcs manually. */

import {
  COLOR_LADDER,
  CLARITY_LADDER,
  type CertLab,
  type DiamondClarity,
  type DiamondColor,
  type DiamondInquiry,
  type DiamondShape,
} from "@/data/inquiries";

/* Phrase → shape code. Longer phrases listed first so "round brilliant"
   doesn't get short-circuited to "round". */
const SHAPE_PHRASES: Array<[RegExp, DiamondShape]> = [
  [/\b(round brilliant|brilliant|rbc|round)\b/i, "BR"],
  [/\boval\b/i, "OV"],
  [/\bpear\b/i, "PS"],
  [/\b(square emerald|asscher)\b/i, "EMS"],
  [/\b(long emerald)\b/i, "EML"],
  [/\bemerald\b/i, "EM"],
  [/\b(radiant long)\b/i, "RDL"],
  [/\bradiant\b/i, "RDS"],
  [/\bcushion\b/i, "CU"],
  [/\bmarquise\b/i, "MQ"],
  [/\bheart\b/i, "HS"],
  [/\bold (cut|mine)\b/i, "PB"],
  [/\bshield\b/i, "SEM"],
];

const CERT_PATTERNS: Array<[RegExp, CertLab]> = [
  [/\bgia\b/i, "GIA"],
  [/\bhrd\b/i, "HRD"],
  [/\bigi\b/i, "IGI"],
  [/\bno\s*cert\b/i, "NoCert"],
];

/** Try to pull one or a range of carats from text. Returns
    [min?, max?] where both are possibly undefined. */
function parseCaratRange(text: string): [number | undefined, number | undefined] {
  /* "2-3ct" / "2.5-3ct" / "2,5-3ct" */
  const rangeMatch = text.match(/\b([\d.,]+)\s*[-–—]\s*([\d.,]+)\s*c?t?\b/);
  if (rangeMatch) {
    const a = parseFloat(rangeMatch[1].replace(",", "."));
    const b = parseFloat(rangeMatch[2].replace(",", "."));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return [Math.min(a, b), Math.max(a, b)];
    }
  }
  /* Single value: "2.51ct" / "2,51ct" / "0,71 ct" — only trigger on
     the trailing `ct` to avoid matching every decimal in the message. */
  const singleMatch = text.match(/\b([\d]+[.,]?\d*)\s*ct\b/i);
  if (singleMatch) {
    const v = parseFloat(singleMatch[1].replace(",", "."));
    if (Number.isFinite(v)) return [v - 0.1, v + 0.1];
  }
  return [undefined, undefined];
}

/** "D" / "D-G" / "DEF" / "G+" → [min, max] on the color ladder. */
function parseColorRange(text: string): [DiamondColor | undefined, DiamondColor | undefined] {
  /* "D-G" pattern — letters separated by dash. */
  const range = text.match(/\b([D-Z])\s*[-–—]\s*([D-Z])\b/i);
  if (range) {
    const a = range[1].toUpperCase() as DiamondColor;
    const b = range[2].toUpperCase() as DiamondColor;
    if (COLOR_LADDER.includes(a) && COLOR_LADDER.includes(b)) return [a, b];
  }
  /* "DEF" / "FGH" — chain of adjacent letters. */
  const chain = text.match(/\b(DEF|EFG|FGH|GHI|HIJ|DE|EF|FG|GH|HI|IJ)\b/);
  if (chain) {
    const letters = chain[1].split("") as DiamondColor[];
    return [letters[0], letters[letters.length - 1]];
  }
  /* "G+" — single letter as minimum (plus = worse is acceptable). */
  const plus = text.match(/\b([D-Z])\+\b/i);
  if (plus) {
    const l = plus[1].toUpperCase() as DiamondColor;
    return [l, undefined];
  }
  /* Single letter ONLY when it's in a clearly-color context: near a
     carat, clarity, or "color" label. Otherwise "D" risks matching
     "VS2 D" or arbitrary text. */
  const contextual = text.match(/\b(?:color|cert|vvs[12]?|vs[12]?|si[12]?)\s+([D-Z])\b/i);
  if (contextual) {
    const l = contextual[1].toUpperCase() as DiamondColor;
    if (COLOR_LADDER.includes(l)) return [l, l];
  }
  const standalone = text.match(/\b([D-K])\b(?=\s+(?:vvs|vs|si|fl|if))/i);
  if (standalone) {
    const l = standalone[1].toUpperCase() as DiamondColor;
    if (COLOR_LADDER.includes(l)) return [l, l];
  }
  return [undefined, undefined];
}

/** "VVS2" / "VS+" / "VS1-VS2" → [min, max] on the clarity ladder. */
function parseClarityRange(text: string): [DiamondClarity | undefined, DiamondClarity | undefined] {
  /* Clarity set letter + digit (FL/IF have no digit). */
  const clarityRe = /\b(FL|IF|VVS[12]?|VS[12]?|SI[123]?|I[123])\b/gi;
  const hits = text.match(clarityRe);
  if (!hits || hits.length === 0) return [undefined, undefined];
  const canonical = (s: string) => s.toUpperCase() as DiamondClarity;
  if (hits.length === 1) {
    const raw = hits[0].toUpperCase();
    /* "VVS" / "VS" / "SI" without digit → treat as a range covering
       both tiers (e.g. "VVS" = VVS1-VVS2). Compare raw against the
       string set because these bare values aren't in DiamondClarity. */
    if (raw === "VVS") return [canonical("VVS1"), canonical("VVS2")];
    if (raw === "VS") return [canonical("VS1"), canonical("VS2")];
    if (raw === "SI") return [canonical("SI1"), canonical("SI2")];
    return [canonical(raw), canonical(raw)];
  }
  const sorted = hits
    .map((h) => canonical(h))
    .sort((a, b) => CLARITY_LADDER.indexOf(a) - CLARITY_LADDER.indexOf(b));
  return [sorted[0], sorted[sorted.length - 1]];
}

/* Pull every cert lab mentioned in the text. */
function parseCerts(text: string): CertLab[] {
  return CERT_PATTERNS.flatMap(([re, lab]) => (re.test(text) ? [lab] : []));
}

/* First matching shape. Returns [] if none so the form shows no chips
   as selected (seller can pick manually). */
function parseShapes(text: string): DiamondShape[] {
  for (const [re, code] of SHAPE_PHRASES) {
    if (re.test(text)) return [code];
  }
  return [];
}

/** Main entry — extract a DiamondInquiry from free text. Returns null
    when there's no meaningful signal (no carat, no shape, no clarity
    hits) so the caller can surface "AI couldn't extract, fill manually".
    Non-diamond intents (jewel / repair) return null too — that routing
    happens upstream. */
export function extractDiamondInquiry(rawText: string): DiamondInquiry | null {
  if (!rawText || !rawText.trim()) return null;
  const text = rawText.replace(/\s+/g, " ");

  const shape = parseShapes(text);
  const [caratMin, caratMax] = parseCaratRange(text);
  const [colorMin, colorMax] = parseColorRange(text);
  const [clarityMin, clarityMax] = parseClarityRange(text);
  const cert = parseCerts(text);

  /* Bail if we got nothing useful — don't pollute the form with an
     empty shell. */
  const signalCount =
    (shape.length > 0 ? 1 : 0) +
    (caratMin !== undefined ? 1 : 0) +
    (colorMin !== undefined ? 1 : 0) +
    (clarityMin !== undefined ? 1 : 0);
  if (signalCount < 2) return null;

  const looksLikeParcel =
    /\bparcel\b/i.test(text) ||
    (caratMin !== undefined && caratMax !== undefined && caratMin > 20);

  return {
    kind: "diamond",
    subKind: looksLikeParcel ? "parcel" : "single",
    cert: cert.length > 0 ? cert : undefined,
    shape: shape.length > 0 ? shape : undefined,
    caratMin,
    caratMax,
    colorMin,
    colorMax,
    clarityMin,
    clarityMax,
    note: undefined,
  };
}

/** Count how many fields got populated — used to surface "AI prefilled
    N of M fields" in the form header. */
export function inquiryFieldCount(spec: DiamondInquiry): { filled: number; total: number } {
  const fields: Array<keyof DiamondInquiry> = [
    "cert",
    "shape",
    "caratMin",
    "caratMax",
    "colorMin",
    "colorMax",
    "fancyPrimaries",
    "fancyIntensityMin",
    "clarityMin",
    "clarityMax",
    "make",
    "flourMin",
    "flourMax",
    "shade",
    "tdMin",
    "tdMax",
    "tbMin",
    "tbMax",
    "mmMin",
    "mmMax",
    "ratioMin",
    "ratioMax",
  ];
  let filled = 0;
  for (const f of fields) {
    const v = spec[f];
    if (v !== undefined && v !== null) {
      if (Array.isArray(v) && v.length === 0) continue;
      filled += 1;
    }
  }
  return { filled, total: fields.length };
}
