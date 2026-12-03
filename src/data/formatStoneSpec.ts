/* ═══ formatStoneSpec — compact spec abbreviator ═════════════════════
   One function for white diamonds, colored diamonds, and gems.
   Reads field order + on/off + separators from spec-format-settings.

   Locked defaults (Movements brief, 2026-04-22):
     White diamond  →  GIA RBC 2,01 D VS2 3X N [3920]
     Colored diamond → GIA RBC 1,52 FVY VS1 3X N [4471]
     Gem            →  SSEF SPH OV 2,30 RB N · Sri Lanka [9821]

   Missing fields are skipped silently (the row stays compact). The
   "(incomplete)" tag stays a separate concern of the caller — this
   formatter only handles what's known. */

import type {
  SpecFormatStore,
  WhiteDiamondField,
  ColoredDiamondField,
  GemField,
  DecimalStyle,
  CertFormat,
} from "./spec-format-settings";
import {
  getVarietyAbbrev,
  getTradeCallAbbrev,
  getGemShapeAbbrev,
  type GemVariety,
  type GemShape,
} from "./gems-settings";

/* ─── Stone payloads ─── */

/** Carat input — either a single number (formatted by `decimal` setting),
    a {min,max} range (rendered as "min-max" / "min+" / "≤max"), or a
    pre-formatted string passed through as-is. */
export type CaratInput =
  | number
  | { min?: number; max?: number }
  | string
  | undefined;

export type WhiteDiamondInput = {
  lab?: string;          // GIA / HRD / IGI / NoCert
  shape?: string;        // BR / RBC / OV / CU / EM / ...
  carat?: CaratInput;
  color?: string;        // D-Z
  clarity?: string;      // FL / IF / VVS1 / ...
  cut?: string;          // 3X / EX-EX-VG / ...
  fluo?: string;         // N / F / M / S / VS — single-letter at most
  treatment?: string;    // HPHT / IRR / etc
  cert?: string;         // 10-digit GIA cert number
};

export type ColoredDiamondInput = {
  lab?: string;
  shape?: string;
  carat?: CaratInput;
  /** Pre-built fancy abbreviation (e.g. FVY, FLP, FBnY). The picker
      already produces this — we don't re-build it here. */
  fancyAbbrev?: string;
  clarity?: string;
  cut?: string;
  fluo?: string;
  treatment?: string;
  cert?: string;
};

export type GemInput = {
  lab?: string;             // SSEF / GUB / GRS / ...
  variety?: GemVariety;     // ruby / sapphire / paraiba / ...
  shape?: GemShape;         // round / oval / cushion / ...
  carat?: CaratInput;
  /** Trade colour call code (kebab) — pigeon-blood, royal-blue, etc.
      Or a Munsell code for non-trade colours. */
  tradeCall?: string;
  munsell?: string;
  treatment?: string;       // CIBJO code: N / H / F1 / ...
  origin?: string;          // free-form region/country label
  cert?: string;            // lab cert number
};

/* ─── Internal helpers ─── */

function formatNum(n: number, decimal: DecimalStyle): string {
  const fixed = n.toFixed(2).replace(/\.?0+$/, "");
  /* preserve the .00 stripping but always keep at least 2 decimals when
     non-trivial. e.g. 4.22 → 4,22 ; 4.00 → 4 ; 4.20 → 4,2. */
  return decimal === "comma" ? fixed.replace(".", ",") : fixed;
}

function formatCarat(carat: CaratInput, decimal: DecimalStyle): string | null {
  if (carat === undefined || carat === null) return null;
  if (typeof carat === "string") return carat.trim() || null;
  if (typeof carat === "number") {
    if (Number.isNaN(carat)) return null;
    return formatNum(carat, decimal);
  }
  /* Range object — render as "min-max", "min+", or "≤max". Equal min/max
     collapse to a single value. */
  const { min, max } = carat;
  if (min === undefined && max === undefined) return null;
  if (min !== undefined && max !== undefined) {
    if (min === max) return formatNum(min, decimal);
    return `${formatNum(min, decimal)}-${formatNum(max, decimal)}`;
  }
  if (min !== undefined) return `${formatNum(min, decimal)}+`;
  return `≤${formatNum(max!, decimal)}`;
}

function formatCert(cert: string | undefined, mode: CertFormat): string | null {
  if (mode === "off" || !cert) return null;
  const trimmed = String(cert).trim();
  if (!trimmed) return null;
  if (mode === "full") return `[${trimmed}]`;
  if (mode === "last4") return `[${trimmed.slice(-4)}]`;
  if (mode === "last6") return `[${trimmed.slice(-6)}]`;
  return null;
}

/* ─── White diamond ─── */

export function formatWhiteDiamond(
  input: WhiteDiamondInput,
  config: SpecFormatStore["white"],
): string {
  const parts: string[] = [];
  const certPart = formatCert(input.cert, config.cert);

  for (const entry of config.fields) {
    if (!entry.enabled) continue;
    const v = pickWhiteField(entry.field, input, config.decimal);
    if (v) parts.push(v);
  }

  let out = parts.join(config.separator);
  if (certPart) out = out ? `${out}${config.separator}${certPart}` : certPart;
  return out;
}

function pickWhiteField(
  field: WhiteDiamondField,
  input: WhiteDiamondInput,
  decimal: DecimalStyle,
): string | null {
  switch (field) {
    case "lab":       return input.lab ?? null;
    case "shape":     return input.shape ?? null;
    case "carat":     return formatCarat(input.carat, decimal);
    case "color":     return input.color ?? null;
    case "clarity":   return input.clarity ?? null;
    case "cut":       return input.cut ?? null;
    case "fluo":      return input.fluo ?? null;
    case "treatment": return input.treatment ?? null;
    case "cert":      return null; /* handled separately to enforce [..] suffix */
  }
}

/* ─── Colored diamond ─── */

export function formatColoredDiamond(
  input: ColoredDiamondInput,
  config: SpecFormatStore["colored"],
): string {
  const parts: string[] = [];
  const certPart = formatCert(input.cert, config.cert);

  for (const entry of config.fields) {
    if (!entry.enabled) continue;
    const v = pickColoredField(entry.field, input, config.decimal);
    if (v) parts.push(v);
  }

  let out = parts.join(config.separator);
  if (certPart) out = out ? `${out}${config.separator}${certPart}` : certPart;
  return out;
}

function pickColoredField(
  field: ColoredDiamondField,
  input: ColoredDiamondInput,
  decimal: DecimalStyle,
): string | null {
  switch (field) {
    case "lab":         return input.lab ?? null;
    case "shape":       return input.shape ?? null;
    case "carat":       return formatCarat(input.carat, decimal);
    case "fancyColor":  return input.fancyAbbrev ?? null;
    case "clarity":     return input.clarity ?? null;
    case "cut":         return input.cut ?? null;
    case "fluo":        return input.fluo ?? null;
    case "treatment":   return input.treatment ?? null;
    case "cert":        return null;
  }
}

/* ─── Gem ─── */

export function formatGem(
  input: GemInput,
  config: SpecFormatStore["gem"],
): string {
  const certPart = formatCert(input.cert, config.cert);

  /* Build pre-origin block first — origin gets its own separator. */
  const preOrigin: string[] = [];
  let originPart: string | null = null;

  for (const entry of config.fields) {
    if (!entry.enabled) continue;
    if (entry.field === "origin") {
      originPart = input.origin ?? null;
      continue;
    }
    if (entry.field === "cert") continue; // separately
    const v = pickGemField(entry.field, input, config.decimal);
    if (v) preOrigin.push(v);
  }

  let out = preOrigin.join(config.separator);
  if (originPart) {
    out = out ? `${out}${config.originSeparator}${originPart}` : originPart;
  }
  if (certPart) out = out ? `${out}${config.separator}${certPart}` : certPart;
  return out;
}

function pickGemField(
  field: Exclude<GemField, "cert" | "origin">,
  input: GemInput,
  decimal: DecimalStyle,
): string | null {
  switch (field) {
    case "lab":   return input.lab ?? null;
    case "type":  return input.variety ? getVarietyAbbrev(input.variety) : null;
    case "shape": return input.shape ? getGemShapeAbbrev(input.shape) : null;
    case "carat": return formatCarat(input.carat, decimal);
    case "color": {
      if (input.tradeCall) return getTradeCallAbbrev(input.tradeCall);
      if (input.munsell) return input.munsell;
      return null;
    }
    case "treatment": return input.treatment ?? null;
  }
}

/* ─── Convenience hook for React components ─── */

import { useSyncExternalStore } from "react";
import {
  getSpecFormatSnapshot,
  getSpecFormatServerSnapshot,
  subscribeSpecFormat,
} from "./spec-format-settings";

/** Reactive access to the spec-format settings — re-renders any
    consumer when Settings → Abbreviation changes. */
export function useSpecFormat(): SpecFormatStore {
  return useSyncExternalStore(
    subscribeSpecFormat,
    getSpecFormatSnapshot,
    getSpecFormatServerSnapshot,
  );
}
