/* ═══ parseNumberLoose — accept any locale, return a JS number ═══

   The complement to format.ts. Operators paste numbers from external
   sources constantly — Rapnet CSVs (US-style "1,234.56"), GIA cert PDFs
   (mixed), supplier emails (anything). The parser cannot demand the
   caller already-know the locale; instead, it auto-detects.

   Rules:
   1. Strip the currency symbols €, $, £ and any whitespace.
   2. If the string contains BOTH a comma and a period:
        - whichever appears LAST is the decimal
        - the other is the thousands separator
        That works for both "1,234.56" (US) and "1.234,56" (EU).
   3. If only one of comma/period is present:
        - if it has 3+ digits after it → it's a thousands separator
          ("1,234" → 1234, "1.000" → 1000)
        - otherwise → it's the decimal
          ("1,5" → 1.5, "0.93" → 0.93)
        When the result is genuinely ambiguous (e.g. "1,234" in a EU
        context could be either), we lean on the contextLocale hint.
   4. Empty / non-numeric → null. */

import { type LocaleConfig, resolveCustom } from "./locale";

export function parseNumberLoose(
  input: string | null | undefined,
  contextLocale?: LocaleConfig,
): number | null {
  if (input == null) return null;
  const trimmed = String(input).trim();
  if (trimmed === "" || trimmed === "—") return null;

  /* Strip currency symbols, spaces (including NBSP), and other noise. */
  let s = trimmed.replace(/[€$£¥\s ]/g, "");
  if (s === "" || s === "-") return null;

  /* Capture and strip sign. */
  const negative = s.startsWith("-") || s.startsWith("(") && s.endsWith(")");
  s = s.replace(/^[-(]/, "").replace(/\)$/, "");

  const hasComma = s.includes(",");
  const hasPeriod = s.includes(".");

  let normalized: string;

  if (hasComma && hasPeriod) {
    const lastComma = s.lastIndexOf(",");
    const lastPeriod = s.lastIndexOf(".");
    if (lastComma > lastPeriod) {
      /* Comma is decimal (EU style "1.234,56"). */
      normalized = s.replace(/\./g, "").replace(",", ".");
    } else {
      /* Period is decimal (US style "1,234.56"). */
      normalized = s.replace(/,/g, "");
    }
  } else if (hasComma && !hasPeriod) {
    const idx = s.lastIndexOf(",");
    const afterCount = s.length - idx - 1;
    /* If 3 digits after the comma AND there's at least 1 digit before,
       treat as thousands separator UNLESS the context locale uses comma
       as decimal (then prefer decimal interpretation). */
    const ctxUsesCommaDecimal = contextLocale
      ? resolveCustom(contextLocale).decimal === ","
      : true; /* EU is the default */
    if (afterCount === 3 && !ctxUsesCommaDecimal) {
      normalized = s.replace(/,/g, "");
    } else if (afterCount === 3 && ctxUsesCommaDecimal && /^\d{1,3},\d{3}$/.test(s) === false) {
      /* Multiple commas means thousands. */
      normalized = s.replace(/,/g, "");
    } else {
      /* Decimal interpretation. */
      normalized = s.replace(/,/g, ".");
    }
  } else if (hasPeriod && !hasComma) {
    const idx = s.lastIndexOf(".");
    const afterCount = s.length - idx - 1;
    const ctxUsesPeriodDecimal = contextLocale
      ? resolveCustom(contextLocale).decimal === "."
      : false;
    if (afterCount === 3 && !ctxUsesPeriodDecimal) {
      normalized = s.replace(/\./g, "");
    } else if (afterCount === 3 && ctxUsesPeriodDecimal && /^\d{1,3}\.\d{3}$/.test(s) === false) {
      normalized = s.replace(/\./g, "");
    } else {
      normalized = s;
    }
  } else {
    normalized = s;
  }

  const n = Number.parseFloat(normalized);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/* ═══ parseStoredMoney — parse a whole-money TOKEN, separator-aware ═══

   Stored money tokens in this domain are whole amounts (no sub-unit cents
   baked into the display string) and arrive in mixed shapes depending on
   the runtime locale that produced them and the seed convention:
     "$36,216" / "€15,800"   US grouping  (comma = thousands)
     "$36.216" / "€8.500"    EU grouping  (dot  = thousands, prefix symbol)
     "59.598 $" / "12.400 €"  EU grouping  (dot  = thousands, suffix symbol)

   A hardcoded single preset (e.g. always { preset: "european" }) reads the
   OTHER grouping 1000× wrong — "$36,216" becomes 36.216. The reliable signal
   is the SEPARATOR pattern, not the symbol side: a bare number that is purely
   a 1-3-digit head followed by groups of exactly 3 digits is a thousands
   grouping, so pick the preset that reads it as thousands —
     comma groups ("36,216")  → US preset
     dot groups   ("8.500")    → EU preset
   Anything else (a real decimal "1,5" / "0.93", a mixed "1,234.56", or a
   plain integer) gets no preset and falls through to parseNumberLoose's
   default, which is identical to the old European behavior. So the ONLY
   behavior change vs the pinned European preset is the comma-grouped case
   that was previously underflowing — no regression on any other shape.
   Use this for any read-time parse of a stored money string. */
export function parseStoredMoney(
  input: string | null | undefined,
): number | null {
  if (input == null) return null;
  const s = String(input).trim();
  if (s === "" || s === "—") return null;
  const bare = s.replace(/[^\d.,]/g, "");
  const commaGrouped = /^\d{1,3}(,\d{3})+$/.test(bare);
  const dotGrouped = /^\d{1,3}(\.\d{3})+$/.test(bare);
  const preset: "us" | "european" | undefined = commaGrouped
    ? "us"
    : dotGrouped
      ? "european"
      : undefined;
  return parseNumberLoose(s, preset ? { preset } : undefined);
}
