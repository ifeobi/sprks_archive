/* ═══ Branded numeric types — compile-time guard for the money-string bug ═══

   The bug class: a number gets formatted to a locale display string
   ("1.234,56"), then somewhere code does math on that STRING — Number()
   reads it as 1.234 or NaN and money silently corrupts.

   A branded type is structurally still a `number`, so a Money can be
   passed anywhere a `number` is expected — every existing display
   formatter keeps compiling with ZERO migration. But a plain `number`
   (and certainly a `string`) is NOT assignable TO Money/Carat/etc. So a
   record field, parser output, or function param typed as Money can never
   silently receive a formatted string.

   Enforcement is opt-in BY DESIGN: existing code keeps building green.
   Type a variable / record field / param as Money|Carat to switch the
   guard on where it matters. New input code (NumberField + the parse*
   helpers below) produces branded values, so the write path is sealed
   end to end. Tighten coverage incrementally — never in one repo-wide
   flip (that would brick every commit behind the type-check gate). */

import { type LocaleConfig } from "./locale";
import { parseNumberLoose } from "./parseNumberLoose";

declare const moneyBrand: unique symbol;
declare const caratBrand: unique symbol;
declare const gramsBrand: unique symbol;
declare const percentBrand: unique symbol;

/** A monetary amount in an entity's currency. Structurally a number. */
export type Money = number & { readonly [moneyBrand]: true };
/** A carat weight. Structurally a number. */
export type Carat = number & { readonly [caratBrand]: true };
/** A gram weight. Structurally a number. */
export type Grams = number & { readonly [gramsBrand]: true };
/** A percentage as a plain figure (81.83, not 0.8183). Structurally a number. */
export type Percent = number & { readonly [percentBrand]: true };

/* ─── Brand stampers ──────────────────────────────────────────────
   Assert a raw number is already the underlying value (just parsed, or
   read from a numeric record field). Use ONLY at a boundary where you
   KNOW it's clean — never to launder a string-derived number past the
   guard. */
export const asMoney = (n: number): Money => n as Money;
export const asCarat = (n: number): Carat => n as Carat;
export const asGrams = (n: number): Grams => n as Grams;
export const asPercent = (n: number): Percent => n as Percent;

/* ─── Typed parsers ───────────────────────────────────────────────
   The only sanctioned way a user-entered / pasted string becomes a
   branded number. Delegates to parseNumberLoose (accepts EU or US,
   currency-symbol contamination, mixed thousands separators) and brands
   the result. Returns null on empty/garbage — the caller decides the
   fallback rather than getting a silent 0. */
export const parseMoney = (raw: string | null | undefined, ctx?: LocaleConfig): Money | null => {
  const n = parseNumberLoose(raw, ctx);
  return n == null ? null : (n as Money);
};
export const parseCarat = (raw: string | null | undefined, ctx?: LocaleConfig): Carat | null => {
  const n = parseNumberLoose(raw, ctx);
  return n == null ? null : (n as Carat);
};
export const parseGrams = (raw: string | null | undefined, ctx?: LocaleConfig): Grams | null => {
  const n = parseNumberLoose(raw, ctx);
  return n == null ? null : (n as Grams);
};
export const parsePercent = (raw: string | null | undefined, ctx?: LocaleConfig): Percent | null => {
  const n = parseNumberLoose(raw, ctx);
  return n == null ? null : (n as Percent);
};
