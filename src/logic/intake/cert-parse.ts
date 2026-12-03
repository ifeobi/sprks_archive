/* ═══ Certificate number → lab detection ═══
   Given a raw cert number (or a block of text containing one), return
   the best-guess lab and a cleaned-up normalized number. Used by the
   CertLookupInput, the auto-detect toggle, and the AI extraction
   post-processor.

   These regexes are prototype-grade. Before production, verify against
   each lab's current documentation (§12 q5 in the brief). */

import type { LabCode } from "./types";

export type ParsedCertNumber = {
  lab: LabCode;
  number: string;
  confidence: "high" | "medium" | "low";
  /** Other labs that also matched — the caller may prompt the user. */
  alternatives: LabCode[];
};

/* ─── Regex patterns ─── */

/** GIA natural diamond report — 7 to 10 digits. Modern format is
    10 digits; legacy reports from before ~2020 are 7-9 digits. */
const GIA_NATURAL = /^\d{7,10}$/;

/** GIA lab-grown — "LG" prefix + 7 digits. */
const GIA_LABGROWN = /^LG\d{7}$/i;

/** IGI natural diamond — 9 or 10 digits. Overlaps GIA so user picks. */
const IGI_NATURAL = /^\d{9,10}$/;

/** IGI lab-grown — "LG" prefix + 10 digits. */
const IGI_LABGROWN = /^LG\d{10}$/i;

/** HRD modern — 11–12 digits starting with 1 or 2. MEASURED against dev
    cert_results (142 HRD rows): real HRD numbers are 12 digits with year
    prefixes 17–26 (e.g. 240000201990, 170001785490), plus one legacy 11-digit
    prefix 16. The old /^2\d{10}$/ (exactly 11 digits, prefix 2) failed 141 of
    142. A 12-digit number NOT starting 1/2 (e.g. 999999999999) still won't
    match, so it stays "no lab" rather than a false HRD guess. */
const HRD_MODERN = /^[12]\d{10,11}$/;
const HRD_LEGACY = /^\d{7,9}$/;

/** GCAL — 7 to 10 digits, no distinguishing prefix. Always ambiguous. */
const GCAL_ANY = /^\d{7,10}$/;

/** Normalize a raw input: strip whitespace, remove "GIA", "IGI", "HRD"
    prefixes the user may have typed, trim punctuation, uppercase the
    "LG" prefix. */
export function normalizeCertNumber(input: string): string {
  if (!input) return "";
  return input
    .trim()
    .toUpperCase()
    .replace(/^(GIA|IGI|HRD|GCAL)[-\s:#]*/i, "")
    .replace(/[^0-9A-Z]/g, "")
    .replace(/^LG/i, "LG");
}

/** Parse a cert number and return the best-guess lab plus alternatives. */
export function parseCertNumber(raw: string): ParsedCertNumber | null {
  const n = normalizeCertNumber(raw);
  if (!n) return null;

  const alternatives: LabCode[] = [];
  let lab: LabCode | null = null;
  let confidence: ParsedCertNumber["confidence"] = "low";

  /* LG prefix is the single most informative signal */
  if (GIA_LABGROWN.test(n)) {
    return { lab: "GIA", number: n, confidence: "high", alternatives: [] };
  }
  if (IGI_LABGROWN.test(n)) {
    return { lab: "IGI", number: n, confidence: "high", alternatives: [] };
  }
  /* LG with any-digit count — label as lab-grown (IGI default) */
  if (/^LG\d+$/i.test(n)) {
    return { lab: "IGI", number: n, confidence: "medium", alternatives: ["GIA"] };
  }

  /* 11–12 digits starting with 1 or 2 → HRD modern format (year-prefixed) */
  if (HRD_MODERN.test(n)) {
    return { lab: "HRD", number: n, confidence: "high", alternatives: [] };
  }

  /* 10 digits — GIA or IGI most likely (ambiguous) */
  if (/^\d{10}$/.test(n)) {
    lab = "GIA";
    confidence = "medium";
    alternatives.push("IGI", "GCAL");
    return { lab, number: n, confidence, alternatives };
  }

  /* 9 digits — IGI or GIA legacy */
  if (/^\d{9}$/.test(n)) {
    lab = "IGI";
    confidence = "medium";
    alternatives.push("GIA", "GCAL");
    return { lab, number: n, confidence, alternatives };
  }

  /* 7-8 digits — GIA legacy / HRD legacy / GCAL */
  if (/^\d{7,8}$/.test(n)) {
    lab = "GIA";
    confidence = "low";
    alternatives.push("HRD", "GCAL");
    return { lab, number: n, confidence, alternatives };
  }

  /* Fall-through — unrecognised */
  return null;
}

/** Extract every potential cert number from a block of text (e.g. an
    OCR'd WhatsApp message or a pasted dealer list). Deduplicates and
    returns the parsed results in the order they appear. */
export function extractCertNumbersFromText(text: string): ParsedCertNumber[] {
  if (!text) return [];
  // 7–12 digits: HRD modern runs to 12 (year-prefixed); an optional LG prefix
  // for lab-grown. parseCertNumber() below filters out any run with no lab.
  const matches = text.match(/\b(?:LG)?\d{7,12}\b/gi);
  if (!matches) return [];
  const seen = new Set<string>();
  const results: ParsedCertNumber[] = [];
  for (const m of matches) {
    const parsed = parseCertNumber(m);
    if (parsed && !seen.has(parsed.number)) {
      seen.add(parsed.number);
      results.push(parsed);
    }
  }
  return results;
}

/** Human-readable confidence label for the pill shown next to the input. */
export function labConfidenceLabel(p: ParsedCertNumber): string {
  if (p.confidence === "high") return p.lab;
  if (p.alternatives.length > 0) {
    return `${p.lab}?`;
  }
  return p.lab;
}

/** A small test fixture used by unit tests / manual QA. */
export const CERT_PARSE_EXAMPLES: Array<{ input: string; expected: LabCode | null; note?: string }> = [
  { input: "2215089347", expected: "GIA", note: "Modern 10-digit — ambiguous GIA/IGI, GIA default" },
  { input: "GIA 2215089347", expected: "GIA", note: "With prefix" },
  { input: "93020939", expected: "GIA", note: "Legacy 8-digit" },
  { input: "LG6190841273", expected: "IGI", note: "IGI LG + 10 digit" },
  { input: "LG1234567", expected: "GIA", note: "GIA LG + 7 digit (not IGI's LG+10 pattern)" },
  { input: "240000201990", expected: "HRD", note: "12-digit, year prefix 24 — HRD modern (measured)" },
  { input: "170001785490", expected: "HRD", note: "12-digit, year prefix 17 — HRD modern (measured)" },
  { input: "16000178549", expected: "HRD", note: "legacy 11-digit, prefix 16 — HRD modern" },
  { input: "220000053786", expected: "HRD", note: "12-digit, prefix 2 — HRD modern" },
  { input: "999999999999", expected: null, note: "12 digits but starts 9 — no lab (must stay rejected)" },
  { input: "583492147", expected: "IGI", note: "9-digit — IGI natural or GIA legacy" },
  { input: "515209703", expected: "IGI", note: "9-digit" },
  { input: "IGI-583492147", expected: "IGI" },
  { input: "hrd 250003882", expected: "IGI", note: "9-digit, NOT 11–12-digit HRD — falls to IGI default" },
  { input: "", expected: null },
  { input: "xxx", expected: null },
];
